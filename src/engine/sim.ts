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
  VecXZ,
  WeaponId,
} from "../../contracts/v2/realtime.ts";
import { spawnsByEncounter } from "./encounters.ts";
import type { Archetype } from "./encounters.ts";
import { angleGap, gap, insideSector, normalized, yawTo } from "./geometry.ts";
import { anchorsAround, findAnchor } from "./navigation.ts";
import { blocksLine, slideWalk } from "./yard.ts";
import {
  activeWindow,
  bladeShape,
  guardSweepDamage,
  threatDamage,
  threatShapes,
  totalTicks,
  tuning,
  weapons,
} from "./weapons.ts";

export type Strike = Readonly<{
  attackId: string;
  weapon: WeaponId;
  startTick: number;
  yaw: number;
  hitIds: readonly ActorId[];
}>;

export type EnemyState = {
  id: ActorId;
  archetype: Archetype;
  position: VecXZ;
  yaw: number;
  hp: number;
  maxHp: number;
  anchorId: string | null;
  nextAttackAt: number;
};

export type CombatState = Readonly<{
  runId: string;
  tick: number;
  outcome: "running" | "win" | "loss";
  weapons: readonly WeaponId[];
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
  guardOpenUntil: number;
  intents: readonly Intent[];
  seq: number;
  attackSeq: number;
}>;

type Body<T> = T extends unknown ? Omit<T, "id" | "tick" | "actorId"> : never;

function phaseOf(strike: Strike, tick: number): BattleView["attackPhase"] {
  const spec = weapons[strike.weapon];
  const age = tick - strike.startTick;
  if (age < spec.windup) return "windup";
  if (age < spec.windup + spec.active) return "active";
  return "recovery";
}

const standardDuelRules = {
  enemyRecover: tuning.enemyRecover as number,
  threatDamage,
  guardSweepDamage,
  idleDodgeSign: 1,
  dodgeDistance: tuning.dodgeSpeed as number,
  frontalGuardDamage: null as number | null,
};

type CombatRules = typeof standardDuelRules;

export function createCombatEngine(
  rules: CombatRules = standardDuelRules,
): BattleEngine<CombatState> {
  const engine: BattleEngine<CombatState> = {
    start(setup: EncounterSetup): CombatState {
      if (!setup.weapons.length) throw Error("至少携带一件兵器");
      const opening = setup.duelStart;
      const selectedWeapon = opening?.selectedWeapon ?? setup.weapons[0];
      if (!setup.weapons.includes(selectedWeapon))
        throw Error("选定兵器不在携带列表：" + selectedWeapon);
      const spawns = spawnsByEncounter[setup.encounterId];
      if (!spawns) throw Error("未知遭遇：" + setup.encounterId);
      const enemies: EnemyState[] = spawns.map((spawn, index) => {
        const pose = index === 0 && opening ? opening.guard : spawn;
        return {
          id: spawn.id,
          archetype: spawn.archetype,
          position: { x: pose.position.x, z: pose.position.z },
          yaw: pose.yaw,
          hp: tuning.enemyHp,
          maxHp: tuning.enemyHp,
          anchorId: null,
          nextAttackAt: 0,
        };
      });
      const pose = opening?.player ?? { position: { x: 0, z: 0 }, yaw: 0 };
      return {
        runId: setup.encounterId + "-" + setup.seed,
        tick: 0,
        outcome: "running",
        weapons: [...setup.weapons],
        selectedWeapon,
        player: {
          position: { x: pose.position.x, z: pose.position.z },
          yaw: pose.yaw,
          hp: tuning.playerHp,
          maxHp: tuning.playerHp,
          parryUntil: -1,
          dodgeReadyAt: 0,
          dodgeUntil: -1,
          dodgeOrigin: null,
        },
        enemies,
        strike: null,
        bufferedAttackAt: -1,
        guardOpenUntil: -1,
        intents: [],
        seq: 0,
        attackSeq: 0,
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
        })),
        selectedWeapon: state.selectedWeapon,
        shownWeapon:
          strike && phase !== "recovery" ? strike.weapon : state.selectedWeapon,
        dodgeReady: state.tick >= state.player.dodgeReadyAt,
        attackPhase: phase,
        intents: state.intents,
        outcome: state.outcome,
      };
    },

    enemyView(state: CombatState): EnemyThinkView {
      const anchors = anchorsAround(state.player.position);
      const navigation: EnemyNavigation[] = state.enemies.map((enemy) => ({
        actorId: enemy.id,
        seesPlayer: !blocksLine(enemy.position, state.player.position),
        nextAttackAt: enemy.nextAttackAt,
        reachableAnchors: anchors,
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
      let guardOpenUntil = state.guardOpenUntil;
      let strike = state.strike;
      let attackSeq = state.attackSeq;
      const intents: Intent[] = [...state.intents];
      const player = { ...state.player };
      const enemies: EnemyState[] = state.enemies.map((enemy) => ({
        ...enemy,
      }));

      // 1. 先更新选定兵器。换兵器立即出现在已选栏，出招时才冻结。
      for (const edge of input.edges)
        if (edge.kind === "equip" && state.weapons.includes(edge.weapon)) {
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
        const heading = direction ?? {
          x: rules.idleDodgeSign * Math.sin(input.aimYaw),
          z: rules.idleDodgeSign * Math.cos(input.aimYaw),
        };
        player.dodgeReadyAt = tick + tuning.dodgeCooldown;
        player.dodgeUntil = tick + tuning.dodgeTicks;
        player.dodgeOrigin = { ...player.position };
        player.position = slideWalk(player.position, {
          x: heading.x * rules.dodgeDistance,
          z: heading.z * rules.dodgeDistance,
        });
      } else if (direction) {
        player.position = slideWalk(player.position, {
          x: direction.x * tuning.playerSpeed * reach,
          z: direction.z * tuning.playerSpeed * reach,
        });
      }
      player.yaw = input.aimYaw;

      // 3. 消费 C 的提案。失效的落点与过期意图直接忽略。
      for (const decision of decisions) {
        if (decision.kind === "move") {
          const enemy = enemies.find((item) => item.id === decision.actorId);
          if (!enemy || enemy.hp <= 0) continue;
          if (!findAnchor(decision.anchorId, player.position)) continue;
          enemy.anchorId = decision.anchorId;
          continue;
        }
        const intent = decision.intent;
        const enemy = enemies.find((item) => item.id === intent.actorId);
        if (!enemy || enemy.hp <= 0) continue;
        if (
          tick < enemy.nextAttackAt ||
          intent.targetId !== "player" ||
          intent.startsAt !== tick ||
          intent.aimLocksAt < tick ||
          intent.impactAt < intent.aimLocksAt
        )
          continue;
        intents.push(intent);
        enemy.anchorId = null;
        enemy.yaw = intent.aimYaw;
        enemy.nextAttackAt = intent.impactAt + rules.enemyRecover;
        emit(enemy.id, { kind: "intent", intent });
      }

      for (const enemy of enemies) {
        if (!enemy.anchorId || enemy.hp <= 0) continue;
        const anchor = findAnchor(enemy.anchorId, player.position);
        if (!anchor) {
          enemy.anchorId = null;
          continue;
        }
        const distance = gap(enemy.position, anchor.position);
        if (distance <= tuning.enemySpeed) {
          enemy.position = { ...anchor.position };
          enemy.anchorId = null;
        } else {
          enemy.position = slideWalk(enemy.position, {
            x:
              ((anchor.position.x - enemy.position.x) / distance) *
              tuning.enemySpeed,
            z:
              ((anchor.position.z - enemy.position.z) / distance) *
              tuning.enemySpeed,
          });
        }
        enemy.yaw = yawTo(enemy.position, player.position);
      }

      // 4. 玩家出招：收招结束清招，有效窗口做扫掠，同招同目标只结算一次。
      if (strike && tick >= strike.startTick + totalTicks(strike.weapon))
        strike = null;
      if (strike) {
        const spec = weapons[strike.weapon];
        const window = activeWindow(strike.weapon);
        const age = tick - strike.startTick;
        if (age >= window.first && age <= window.last)
          for (const enemy of enemies) {
            if (enemy.hp <= 0 || strike.hitIds.includes(enemy.id)) continue;
            if (
              !insideSector(
                player.position,
                enemy.position,
                strike.yaw,
                bladeShape(strike.weapon),
              )
            )
              continue;
            if (
              spec.kind === "shot" &&
              blocksLine(player.position, enemy.position)
            )
              continue;
            const guardDamage = rules.frontalGuardDamage;
            const guarding =
              guardDamage !== null &&
              enemy.archetype === "spear-guard" &&
              tick > guardOpenUntil &&
              Math.cos(
                angleGap(yawTo(enemy.position, player.position), enemy.yaw),
              ) > 0.48;
            const power = guarding ? guardDamage : spec.damage;
            const damage = Math.min(power, enemy.hp);
            enemy.hp -= damage;
            strike = { ...strike, hitIds: [...strike.hitIds, enemy.id] };
            emit("player", {
              kind: "hit",
              attackId: strike.attackId,
              targetId: enemy.id,
              damage,
            });
          }
        if (age === window.last + 1 && strike.hitIds.length === 0)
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
      if (
        wantsAttack &&
        strike &&
        tick + tuning.bufferTicks >=
          strike.startTick + totalTicks(strike.weapon) &&
        tick + tuning.bufferTicks > bufferedAttackAt
      )
        bufferedAttackAt = tick + tuning.bufferTicks;

      const inHand: WeaponId = strike ? strike.weapon : selectedWeapon;
      const parry =
        pressed("parry") && !wantsDodge && !strike && inHand === "sword";
      if (parry) player.parryUntil = tick + tuning.parryWindow - 1;

      if (
        !wantsDodge &&
        !parry &&
        !strike &&
        (wantsAttack || tick <= bufferedAttackAt)
      ) {
        attackSeq += 1;
        const attackId = "p" + attackSeq;
        strike = {
          attackId,
          weapon: selectedWeapon,
          startTick: tick,
          yaw: input.aimYaw,
          hitIds: [],
        };
        bufferedAttackAt = -1;
        emit("player", {
          kind: "attackStart",
          attackId,
          weapon: selectedWeapon,
        });
      }

      // 6. 结算敌人已经到点的刺击、横扫与箭。
      const pending: Intent[] = [];
      for (const proposed of intents) {
        const source = enemies.find((enemy) => enemy.id === proposed.actorId);
        if (!source || source.hp <= 0) continue;
        let intent = proposed;
        if (proposed.startsAt < tick && tick <= proposed.aimLocksAt) {
          intent = {
            ...proposed,
            aimYaw: yawTo(source.position, player.position),
          };
          source.yaw = intent.aimYaw;
        }
        if (intent.impactAt > tick) {
          pending.push(intent);
          continue;
        }
        const shape = threatShapes[intent.kind];
        const reaches =
          insideSector(
            source.position,
            player.position,
            intent.aimYaw,
            shape,
          ) &&
          !(
            intent.kind === "shot" &&
            blocksLine(source.position, player.position)
          );
        if (!reaches) {
          if (source.archetype === "spear-guard")
            guardOpenUntil = tick + rules.enemyRecover;
          const escaped =
            player.dodgeOrigin !== null &&
            tick <= player.dodgeUntil &&
            insideSector(
              source.position,
              player.dodgeOrigin,
              intent.aimYaw,
              shape,
            );
          if (escaped)
            emit("player", {
              kind: "dodge",
              attackId: intent.id,
              targetId: source.id,
            });
          else
            emit(source.id, {
              kind: "miss",
              attackId: intent.id,
              targetId: "player",
            });
          continue;
        }
        const frontal =
          Math.cos(
            angleGap(yawTo(player.position, source.position), player.yaw),
          ) >= tuning.parryFacing;
        if (intent.kind === "thrust" && tick <= player.parryUntil && frontal) {
          player.parryUntil = -1;
          if (source.archetype === "spear-guard")
            guardOpenUntil = tick + rules.enemyRecover;
          emit("player", {
            kind: "parry",
            attackId: intent.id,
            targetId: source.id,
          });
          continue;
        }
        const power =
          intent.kind === "sweep" && source.archetype === "spear-guard"
            ? rules.guardSweepDamage
            : rules.threatDamage[intent.kind];
        const damage = Math.min(power, player.hp);
        player.hp -= damage;
        emit(source.id, {
          kind: "hit",
          attackId: intent.id,
          targetId: "player",
          damage,
        });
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
          guardOpenUntil,
          intents: pending,
          seq: state.seq + events.length,
          attackSeq,
        },
        events,
      };
    },
  };
  return engine;
}

export const combatEngine = createCombatEngine();
