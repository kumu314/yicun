import type {
  ActorId,
  BattleEngine,
  BattleEvent,
  BattleView,
  EncounterSetup,
  EnemyDecision,
  EnemyNavigation,
  EnemyThinkView,
  InputFrame,
  Intent,
  MoveId,
  VecXZ,
  WeaponId,
} from "../../contracts/v2/realtime.ts";
import { spawnsByEncounter } from "./encounters.ts";
import type { Archetype } from "./encounters.ts";
import { angleGap, gap, insideSector, normalized, yawTo } from "./geometry.ts";
import { anchorsAround, findAnchor } from "./navigation.ts";
import { blocksLine, clearWalk, slideWalk, yard } from "./yard.ts";
import { advanceArrow, launchArrow, type Arrow } from "./projectiles.ts";
import {
  guardSweepDamage,
  MULTI_HIT_FALLOFF,
  shotFalloff,
  stationaryThrust,
  threatDamage,
  threatShapes,
  tuning,
  weapons,
} from "./weapons.ts";
import { moveOf, moveShape, profileOf } from "./moves.ts";

export type Strike = Readonly<{
  attackId: string;
  weapon: WeaponId;
  moveId: MoveId | null;
  startTick: number;
  yaw: number;
  hitIds: readonly ActorId[];
  // 起手步冻结的「原地刺」标记：与 yaw 一样，之后移动不改变这一刺的伤害口径。
  still: boolean;
}>;

export type EnemyState = {
  id: ActorId;
  archetype: Archetype;
  position: VecXZ;
  yaw: number;
  hp: number;
  maxHp: number;
  // 闯关 boss：只作标记，AI 与判定完全按 archetype 走。
  boss: boolean;
  anchorId: string | null;
  nextAttackAt: number;
  interruptResistUntil: number;
};

export type CombatState = Readonly<{
  runId: string;
  tick: number;
  outcome: "running" | "win" | "loss";
  weapons: readonly WeaponId[];
  moves: Readonly<Partial<Record<WeaponId, MoveId>>>;
  selectedWeapon: WeaponId;
  player: {
    position: VecXZ;
    yaw: number;
    hp: number;
    maxHp: number;
    parryUntil: number;
    dodgeReadyAt: number;
    dodgeUntil: number;
    dodgeOrigin: VecXZ | null;
  };
  enemies: readonly EnemyState[];
  strike: Strike | null;
  bufferedAttackAt: number;
  intents: readonly Intent[];
  spentIntents: readonly string[];
  projectiles: readonly Arrow[];
  seq: number;
  attackSeq: number;
  // 最近 stationaryThrust.window + 1 步的落点，用于判「原地刺」。
  trail: readonly VecXZ[];
}>;

type Body<T> = T extends unknown ? Omit<T, "id" | "tick" | "actorId"> : never;

function phaseOf(strike: Strike, tick: number): BattleView["attackPhase"] {
  const spec = profileOf(strike.weapon, strike.moveId);
  const age = tick - strike.startTick;
  if (age < spec.windup) return "windup";
  if (age < spec.windup + spec.active) return "active";
  return "recovery";
}

// 柱体遮挡近战：中心线与身体两侧都过不去才算真的够不着，
// 柱角只擦到中心线时，目标身体仍有露出的一侧。
function obscured(from: VecXZ, to: VecXZ): boolean {
  if (!blocksLine(from, to)) return false;
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const length = Math.hypot(dx, dz);
  if (length < 1e-9) return true;
  const px = (-dz / length) * yard.bodyRadius;
  const pz = (dx / length) * yard.bodyRadius;
  return (
    blocksLine(from, { x: to.x + px, z: to.z + pz }) &&
    blocksLine(from, { x: to.x - px, z: to.z - pz })
  );
}

// 可注入规则：默认值全部取自当前常量，因此 createCombatEngine() 的产物与既有单例逐事件等价。
// 只覆盖引擎侧可安全注入的 5 项；核心物理（速度/冷却/窗口/血量）与判定语义不开放注入，
// 避免碰共享契约、AI 与冻结回放（#24/#27 的堆叠冲突正源于此）。
export type CombatRules = Readonly<{
  enemyRecover: number;
  dodgeDistance: number;
  idleDodgeSign: 1 | -1;
  threatDamage: typeof threatDamage;
  guardSweepDamage: number;
  /** 原地直刺的伤害倍率；1 = 关闭衰减（#68 的对照开关）。 */
  stationaryThrustScale: number;
  /** 玩家直刺的基础伤害倍率；1 = 与兵器表一致（#68 难度档用 34/52）。 */
  playerThrustScale: number;
  /** 闪步冷却（步）。缺省沿用 tuning.dodgeCooldown；#76 手机档位把它压短，
      否则 tick 率降到 30 后一次闪要等 1 秒，玩家会觉得「闪不动」。 */
  dodgeCooldown?: number;
}>;

export const standardRules: CombatRules = {
  enemyRecover: tuning.enemyRecover,
  dodgeDistance: tuning.dodgeSpeed,
  idleDodgeSign: 1,
  threatDamage,
  guardSweepDamage,
  stationaryThrustScale: stationaryThrust.scale,
  playerThrustScale: 1,
  dodgeCooldown: tuning.dodgeCooldown,
};

export function createCombatEngine(
  rules: CombatRules = standardRules,
): BattleEngine<CombatState> {
  const enemyRecover = rules.enemyRecover;
  const dodgeDistance = rules.dodgeDistance;
  const idleDodgeSign = rules.idleDodgeSign;
  const threat = rules.threatDamage;
  const guardSweep = rules.guardSweepDamage;
  const thrustScale = rules.stationaryThrustScale;
  const playerThrust = rules.playerThrustScale;
  const dodgeCooldown = rules.dodgeCooldown ?? tuning.dodgeCooldown;
  const stillWindow = stationaryThrust.window;
  const engine: BattleEngine<CombatState> = {
    start(setup: EncounterSetup): CombatState {
      if (!setup.weapons.length) throw Error("至少携带一件兵器");
      const opening = setup.duelStart;
      const selectedWeapon = opening?.selectedWeapon ?? setup.weapons[0];
      if (!setup.weapons.includes(selectedWeapon))
        throw Error("选定兵器不在携带列表：" + selectedWeapon);
      // 闯关用显式 spawns 覆盖默认站位；不传时走原有遭遇表，行为逐字节不变。
      const spawns = setup.spawns ?? spawnsByEncounter[setup.encounterId];
      if (!spawns?.length) throw Error("未知遭遇：" + setup.encounterId);
      const moves: Partial<Record<WeaponId, MoveId>> = { ...setup.moves };
      for (const [weapon, moveId] of Object.entries(moves) as [WeaponId, MoveId][]) {
        if (!setup.weapons.includes(weapon))
          throw Error("招式所属兵器不在携带列表：" + weapon);
        moveOf(weapon, moveId);
      }
      const enemies: EnemyState[] = spawns.map((spawn, index) => {
        const pose = index === 0 && opening ? opening.guard : spawn;
        return {
          id: spawn.id,
          archetype: spawn.archetype,
          position: { x: pose.position.x, z: pose.position.z },
          yaw: pose.yaw,
          hp: spawn.hp ?? tuning.enemyHp,
          maxHp: spawn.hp ?? tuning.enemyHp,
          boss: spawn.boss ?? false,
          anchorId: null,
          nextAttackAt: 0,
          interruptResistUntil: 0,
        };
      });
      const pose = opening?.player ?? { position: { x: 0, z: 0 }, yaw: 0 };
      return {
        runId: setup.encounterId + "-" + setup.seed,
        tick: 0,
        outcome: "running",
        weapons: [...setup.weapons],
        moves,
        selectedWeapon,
        player: {
          position: { x: pose.position.x, z: pose.position.z },
          yaw: pose.yaw,
          // 闯关跨关延续气血：hp 可低于满值；maxHp 取「兵器表满血」与「带入血量」的较大者，
          // 避免带入值高于满值时血条出现 hp > maxHp。不传 playerHp 时两者都等于 tuning.playerHp，
          // 既有回放基线逐字节不变。
          hp: setup.playerHp ?? tuning.playerHp,
          maxHp: Math.max(tuning.playerHp, setup.playerHp ?? 0),
          parryUntil: -1,
          dodgeReadyAt: 0,
          dodgeUntil: -1,
          dodgeOrigin: null,
        },
        enemies,
        strike: null,
        bufferedAttackAt: -1,
        intents: [],
        spentIntents: [],
        projectiles: [],
        seq: 0,
        attackSeq: 0,
        trail: [{ ...pose.position }],
      };
    },

    view(state: CombatState): BattleView {
      const strike = state.strike;
      const phase = strike ? phaseOf(strike, state.tick - 1) : "idle";
      return {
        tick: state.tick,
        runId: state.runId,
        player: {
          id: "player",
          position: state.player.position,
          yaw: state.player.yaw,
          hp: state.player.hp,
          maxHp: state.player.maxHp,
        },
        enemies: state.enemies.map((enemy) => ({
          id: enemy.id,
          position: enemy.position,
          yaw: enemy.yaw,
          hp: enemy.hp,
          maxHp: enemy.maxHp,
          archetype: enemy.archetype,
          boss: enemy.boss,
        })),
        selectedWeapon: state.selectedWeapon,
        shownWeapon:
          strike && phase !== "recovery" ? strike.weapon : state.selectedWeapon,
        dodgeReady: state.tick >= state.player.dodgeReadyAt,
        attackPhase: phase,
        intents: state.intents,
        projectiles: state.projectiles.map(({ id, actorId, position, yaw }) => ({ id, actorId, position, yaw })),
        outcome: state.outcome,
      };
    },

    enemyView(state: CombatState): EnemyThinkView {
      const anchors = anchorsAround(state.player.position);
      const navigation: EnemyNavigation[] = state.enemies.map((enemy) => ({
        actorId: enemy.id,
        seesPlayer: !blocksLine(enemy.position, state.player.position),
        nextAttackAt: enemy.nextAttackAt,
        // 只承诺从该敌人当前位置能直线走到的落点，墙另一侧的点不算可达。
        reachableAnchors: anchors.filter((anchor) =>
          clearWalk(enemy.position, anchor.position),
        ),
      }));
      return { battle: engine.view(state), navigation };
    },

    step(
      state: CombatState,
      input: InputFrame,
      decisions: readonly EnemyDecision[],
    ): Readonly<{ state: CombatState; events: readonly BattleEvent[] }> {
      if (input.tick !== state.tick)
        throw Error("输入步与模拟步不一致：" + input.tick + " ≠ " + state.tick);
      if (state.outcome !== "running")
        return { state: { ...state, tick: state.tick + 1 }, events: [] };

      const tick = state.tick;
      const events: BattleEvent[] = [];
      const emit = (actorId: ActorId, body: Body<BattleEvent>): void => {
        events.push({
          ...body,
          id: state.runId + ":" + (state.seq + events.length),
          tick,
          actorId,
        } as BattleEvent);
      };

      let selectedWeapon = state.selectedWeapon;
      let bufferedAttackAt = state.bufferedAttackAt;
      let strike = state.strike;
      let attackSeq = state.attackSeq;
      let intents: Intent[] = [...state.intents];
      const projectiles = [...state.projectiles];
      const interrupted = new Set<string>();
      const player = { ...state.player };
      const enemies: EnemyState[] = state.enemies.map((enemy) => ({ ...enemy }));

      // 1. 先更新选定兵器。换兵器立即出现在已选栏，出招时才冻结。
      for (const edge of input.edges)
        if (edge.kind === "equip" && state.weapons.includes(edge.weapon)) {
          if (edge.weapon === selectedWeapon) continue;
          selectedWeapon = edge.weapon;
          emit("player", { kind: "equip", weapon: edge.weapon });
        }

      const pressed = (kind: "attack" | "dodge" | "parry"): boolean =>
        input.edges.some((edge) => edge.kind === kind);

      // 2. 移动每步都在跑，出招与换兵器不清零速度；斜向单位圆限幅。
      const direction = normalized(input.move);
      const reach = Math.min(1, Math.hypot(input.move.x, input.move.z));
      const wantsDodge = pressed("dodge") && tick >= player.dodgeReadyAt;
      if (wantsDodge) {
        const heading =
          direction ?? {
            x: idleDodgeSign * Math.sin(input.aimYaw),
            z: idleDodgeSign * Math.cos(input.aimYaw),
          };
        player.dodgeReadyAt = tick + dodgeCooldown;
        player.dodgeUntil = tick + tuning.dodgeTicks;
        player.dodgeOrigin = { ...player.position };
        player.position = slideWalk(player.position, {
          x: heading.x * dodgeDistance,
          z: heading.z * dodgeDistance,
        });
      } else if (direction) {
        const drawing = strike?.weapon === "bow" && tick < strike.startTick + weapons.bow.windup;
        const speed = tuning.playerSpeed * (drawing ? 0.6 : 1);
        player.position = slideWalk(player.position, {
          x: direction.x * speed * reach,
          z: direction.z * speed * reach,
        });
      }
      player.yaw = input.aimYaw;
      // 起手前 stillWindow 步的净位移；历史不足 3 步时不判「原地刺」，避免首次出手被误伤。
      const trail = [...state.trail, { ...player.position }].slice(-(stillWindow + 1));
      const past = trail[Math.max(0, trail.length - 1 - stillWindow)];
      const standingStill =
        trail.length >= 4 &&
        Math.hypot(player.position.x - past.x, player.position.z - past.z) <
          stationaryThrust.epsilon;

      // 3. 消费 C 的提案。失效的落点与过期意图直接忽略。
      const spent: string[] = [...state.spentIntents];
      for (const decision of decisions) {
        if (decision.kind === "move") {
          const enemy = enemies.find((item) => item.id === decision.actorId);
          if (!enemy || enemy.hp <= 0) continue;
          const anchor = findAnchor(decision.anchorId, player.position);
          if (!anchor || !clearWalk(enemy.position, anchor.position)) continue;
          enemy.anchorId = decision.anchorId;
          continue;
        }
        const intent = decision.intent;
        const enemy = enemies.find((item) => item.id === intent.actorId);
        if (!enemy || enemy.hp <= 0) continue;
        if (tick < enemy.nextAttackAt) continue;
        if (intent.targetId !== "player") continue;
        // 只接受在本步启动的提案：迟到提案不预告、不占冷却。
        if (intent.startsAt !== tick || intent.impactAt <= tick) continue;
        if (intent.aimLocksAt < intent.startsAt || intent.impactAt <= intent.aimLocksAt)
          continue;
        // 同一攻击 ID 只允许提交一次，重复提案不得再次命中。
        if (
          state.spentIntents.includes(intent.id) ||
          intents.some((pending) => pending.id === intent.id)
        )
          continue;
        intents.push(intent);
        // 箭的 ID 在受理时就记账：离弦前被打断也不能换一步再提一次。
        if (intent.kind === "shot") spent.push(intent.id);
        enemy.anchorId = null;
        enemy.yaw = intent.aimYaw;
        enemy.nextAttackAt = intent.impactAt + enemyRecover;
        emit(enemy.id, { kind: "intent", intent });
      }

      for (const enemy of enemies) {
        if (!enemy.anchorId || enemy.hp <= 0) continue;
        const anchor = findAnchor(enemy.anchorId, player.position);
        if (!anchor || !clearWalk(enemy.position, anchor.position)) {
          enemy.anchorId = null;
          continue;
        }
        const distance = gap(enemy.position, anchor.position);
        if (distance <= tuning.enemySpeed) {
          enemy.position = { ...anchor.position };
          enemy.anchorId = null;
        } else {
          enemy.position = slideWalk(enemy.position, {
            x: ((anchor.position.x - enemy.position.x) / distance) * tuning.enemySpeed,
            z: ((anchor.position.z - enemy.position.z) / distance) * tuning.enemySpeed,
          });
        }
        enemy.yaw = yawTo(enemy.position, player.position);
      }

      // 4. 玩家出招：收招结束清招，有效窗口做扫掠，同招同目标只结算一次。
      //    招式的计时与空间在起手步冻结，之后换兵器不改变这一招。
      if (strike) {
        const spec = profileOf(strike.weapon, strike.moveId);
        if (tick >= strike.startTick + spec.windup + spec.active + spec.recovery)
          strike = null;
      }
      if (strike) {
        const spec = profileOf(strike.weapon, strike.moveId);
        const first = spec.windup;
        const last = spec.windup + spec.active - 1;
        const age = tick - strike.startTick;
        if (spec.kind === "shot" && age === first) {
          const target = enemies.find((enemy) => enemy.hp > 0);
          if (target) projectiles.push(launchArrow(
            strike.attackId, "player", target.id, player.position, strike.yaw, spec.damage,
          ));
        }
        if (spec.kind !== "shot" && age >= first && age <= last)
          for (const enemy of enemies) {
            if (enemy.hp <= 0 || strike.hitIds.includes(enemy.id)) continue;
            if (!insideSector(player.position, enemy.position, strike.yaw, moveShape(spec)))
              continue;
            // 实体柱挡住的近战同样落空：命中与箭矢共用同一条视线判断。
            if (obscured(player.position, enemy.position)) continue;
            // 难度档先压基础直刺伤害，再叠原地刺衰减；两档都是 1 时与兵器表逐事件一致。
            // hit 事件的形状与语义不变，只是 damage 更小。
            const base =
              playerThrust !== 1 && spec.kind === "thrust"
                ? Math.round(spec.damage * playerThrust)
                : spec.damage;
            const scaled =
              thrustScale < 1 && strike.still && spec.kind === "thrust"
                ? Math.round(base * thrustScale)
                : base;
            // 同招多目标递减：第 2/3+ 目标打折，压掉「三敌聚堆一枪全中」的群战收益。
            // hitIds 是本招已命中数，先命中先享受满伤；命中事件数量与语义保持不变。
            const falloff =
              spec.kind === "thrust"
                ? MULTI_HIT_FALLOFF[Math.min(strike.hitIds.length, MULTI_HIT_FALLOFF.length - 1)]
                : 1;
            const damage = Math.min(Math.round(scaled * falloff), enemy.hp);
            enemy.hp -= damage;
            strike = { ...strike, hitIds: [...strike.hitIds, enemy.id] };
            emit("player", {
              kind: "hit",
              attackId: strike.attackId,
              targetId: enemy.id,
              damage,
            });
            if (strike.weapon === "whip" && enemy.hp > 0 && tick >= enemy.interruptResistUntil) {
              const windup = intents.find((intent) =>
                intent.actorId === enemy.id && intent.interruptibleUntil !== null && tick <= intent.interruptibleUntil,
              );
              if (windup) {
                interrupted.add(windup.id);
                enemy.interruptResistUntil = tick + 90;
                enemy.nextAttackAt = tick + enemyRecover;
                emit("player", { kind: "interrupt", attackId: windup.id, targetId: enemy.id });
              }
            }
          }
        if (spec.kind !== "shot" && age === last + 1 && strike.hitIds.length === 0)
          for (const enemy of enemies)
            if (enemy.hp > 0)
              emit("player", {
                kind: "miss",
                attackId: strike.attackId,
                targetId: enemy.id,
              });
      }

      // 5. 闪步 > 拨枪 > 出招，同一步最多提交一个新动作。
      const wantsAttack = pressed("attack");
      const inHandSpec = strike ? profileOf(strike.weapon, strike.moveId) : null;
      if (
        wantsAttack &&
        strike &&
        inHandSpec &&
        tick + tuning.bufferTicks >=
          strike.startTick + inHandSpec.windup + inHandSpec.active + inHandSpec.recovery &&
        tick + tuning.bufferTicks > bufferedAttackAt
      )
        bufferedAttackAt = tick + tuning.bufferTicks;

      const inHand: WeaponId = strike ? strike.weapon : selectedWeapon;
      // #76：拨不再绑定剑。四种兵器都能拨 —— 否则拿枪/鞭/弓时按「拨」完全无效，
      // 玩家会误判成「有延迟」。差异改由「能拨掉什么」表达（见结算段）。
      const parry = pressed("parry") && !wantsDodge && !strike;
      if (parry) player.parryUntil = tick + tuning.parryWindow - 1;

      if (!wantsDodge && !parry && !strike && (wantsAttack || tick <= bufferedAttackAt)) {
        attackSeq += 1;
        const attackId = "p" + attackSeq;
        const moveId = state.moves[selectedWeapon] ?? null;
        strike = {
          attackId,
          weapon: selectedWeapon,
          moveId,
          startTick: tick,
          yaw: input.aimYaw,
          hitIds: [],
          still: standingStill,
        };
        bufferedAttackAt = -1;
        if (moveId)
          emit("player", { kind: "attackStart", attackId, weapon: selectedWeapon, moveId });
        else emit("player", { kind: "attackStart", attackId, weapon: selectedWeapon });
      }

      // 6. 结算敌人已经到点的刺击、横扫与箭。死亡敌人的未发意图直接作废。
      intents = intents.filter((intent) =>
        enemies.some((enemy) => enemy.id === intent.actorId && enemy.hp > 0),
      );
      const pending: Intent[] = [];
      for (const proposed of intents) {
        const source = enemies.find((enemy) => enemy.id === proposed.actorId);
        if (!source || source.hp <= 0 || interrupted.has(proposed.id)) continue;
        let intent = proposed;
        // 蓄招期间继续贴脸：锁定步之前重算瞄向，锁定后保持预警与结算一致。
        if (intent.startsAt < tick && tick <= intent.aimLocksAt) {
          intent = { ...intent, aimYaw: yawTo(source.position, player.position) };
          source.yaw = intent.aimYaw;
        }
        if (intent.kind === "shot") {
          if (tick === intent.aimLocksAt) {
            projectiles.push(launchArrow(
              intent.id, source.id, intent.targetId, source.position, intent.aimYaw, threat.shot,
            ));
          }
          pending.push(intent);
          continue;
        }
        if (intent.impactAt > tick) {
          pending.push(intent);
          continue;
        }
        // 已过结算步的残留意图作废：不补结算，也不重复命中。
        if (intent.impactAt !== tick) continue;
        spent.push(intent.id);
        const shape = threatShapes[intent.kind];
        const frontal =
          Math.cos(angleGap(yawTo(player.position, source.position), player.yaw)) >=
          tuning.parryFacing;
        // shot 已在上面转成实飞箭矢，这里只剩近战刺击与横扫。
        const reaches =
          !obscured(source.position, player.position) &&
          insideSector(source.position, player.position, intent.aimYaw, shape);
        // 先判枪刺确实进了玩家，才允许拨；刺空时按 F 仍是空刺。
        // #76：拨的覆盖从「只有枪刺」扩到「刺与横扫」。
        //   刺：完全消解、不掉血（原语义，回放事件流不变）；
        //   横扫：能挡但仍吃四成残伤 —— 挡住不等于白嫖，一打多时靠挡换位而不是靠挡免伤。
        const parried = reaches && tick <= player.parryUntil && frontal;
        if (parried) {
          player.parryUntil = -1;
          if (intent.kind === "thrust") {
            emit("player", { kind: "parry", attackId: intent.id, targetId: source.id });
            continue;
          }
          const parryPower =
            intent.kind === "sweep" && source.archetype === "spear-guard"
              ? guardSweep
              : threat[intent.kind];
          const chip = Math.max(1, Math.round(parryPower * 0.4));
          const chipDamage = Math.min(chip, player.hp);
          player.hp -= chipDamage;
          emit("player", { kind: "parry", attackId: intent.id, targetId: source.id });
          emit(source.id, { kind: "hit", attackId: intent.id, targetId: "player", damage: chipDamage });
          continue;
        }
        if (!reaches) {
          const escaped =
            player.dodgeOrigin !== null &&
            tick <= player.dodgeUntil &&
            insideSector(source.position, player.dodgeOrigin, intent.aimYaw, shape);
          if (escaped)
            emit("player", { kind: "dodge", attackId: intent.id, targetId: source.id });
          else emit(source.id, { kind: "miss", attackId: intent.id, targetId: "player" });
          continue;
        }
        const power = intent.kind === "sweep" && source.archetype === "spear-guard"
          ? guardSweep : threat[intent.kind];
        const damage = Math.min(power, player.hp);
        player.hp -= damage;
        emit(source.id, {
          kind: "hit",
          attackId: intent.id,
          targetId: "player",
          damage,
        });
      }

      const flying: Arrow[] = [];
      for (const arrow of projectiles) {
        const targets = arrow.actorId === "player"
          ? enemies.filter((enemy) => enemy.hp > 0)
          : player.hp > 0 ? [{ id: "player", ...player }] : [];
        const moved = advanceArrow(arrow, targets);
        if (moved.kind === "fly") {
          flying.push(moved.arrow);
        } else if (moved.kind === "miss") {
          emit(arrow.actorId, { kind: "miss", attackId: arrow.id, targetId: arrow.targetId });
        } else {
          const target = moved.targetId === "player" ? player : enemies.find((enemy) => enemy.id === moved.targetId)!;
          // #102 F2：贴脸衰减，发射点到命中点 < 1.5 m 时降伤；远距与 2.1 m 开局保持满伤。
          const damage = Math.max(1, Math.min(Math.round(arrow.power * shotFalloff(moved.distance)), target.hp));
          target.hp -= damage;
          emit(arrow.actorId, { kind: "hit", attackId: arrow.id, targetId: moved.targetId, damage });
        }
      }

      const outcome: CombatState["outcome"] =
        player.hp <= 0
          ? "loss"
          : enemies.every((enemy) => enemy.hp <= 0)
            ? "win"
            : "running";
      if (outcome !== "running") emit("player", { kind: "end", outcome });

      return {
        state: {
          ...state,
          tick: tick + 1,
          outcome,
          player,
          enemies,
          selectedWeapon,
          strike,
          bufferedAttackAt,
          // 箭矢离弦后由 projectiles 结算，对应的 shot 意图只留到箭还在飞。
          // 所有伤害（近战与箭矢）结算完再清一次死亡敌人的未发预告，已离弦的箭照常保留。
          intents: pending.filter(
            (intent) =>
              enemies.some((enemy) => enemy.id === intent.actorId && enemy.hp > 0) &&
              (intent.kind !== "shot" ||
                tick < intent.aimLocksAt ||
                flying.some((arrow) => arrow.id === intent.id)),
          ),
          spentIntents: spent,
          projectiles: flying,
          seq: state.seq + events.length,
          attackSeq,
          trail,
        },
        events,
      };
    },

  };
  return engine;
}

// 默认单例：既有 import 与全部回放零改动、零回归。
export const combatEngine: BattleEngine<CombatState> = createCombatEngine();
