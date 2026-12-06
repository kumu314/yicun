import type { ActorId, DecideEnemies, EnemyDecision, Intent } from "../../contracts/v2/realtime.ts";
import { gap, yawTo } from "../engine/geometry.ts";
import { arrowSpeed } from "../engine/projectiles.ts";
import { tierOf, type DifficultyId, type DifficultyTier } from "./difficulty.ts";
import {
  FEINT_COOLDOWN,
  FEINT_YAW_OFFSET,
  FLANK_REAR_BIAS,
  PRESS_MIN_GAP,
  RETREAT_PREFERRED_DISTANCE,
  STANDARD_IMPACT_GAP,
  isRearSource,
  type TacticId,
} from "./tactics.ts";

const attacks = {
  thrust: { near: 1.1, far: 2.95, preferred: 2.2, windup: 32, lockLead: 10 },
  sweep: { near: 0, far: 2.5, preferred: 1.4, windup: 23, lockLead: 12 },
  shot: { near: 3.5, far: 9, preferred: 4.4, windup: 42, lockLead: 14 },
};

export type AttackKind = keyof typeof attacks;

/**
 * 站位偏好距离 = 招式基准 + 档位外推。
 * 单独导出是为了让测试能直接盯住 standOff：只观察锚点选择的话，
 * 圈位是 1.4/2.2/3.0/4.4/5.6 这些粗刻度，standOff 改 0 或改 9 都可能挑中同一个圈而看不出来。
 */
export function preferredDistance(kind: AttackKind, tier: DifficultyTier): number {
  return attacks[kind].preferred + tier.standOff;
}

/**
 * 蓄势步数。standard 档（倍率 1）直接返回原值，不经过取整：
 * 招式表以后要是出现 32.5 这类小数，恒等档必须原样保留，否则 #50 的零差值承诺就破了。
 */
export function windupTicks(kind: AttackKind, tier: DifficultyTier): number {
  const base = attacks[kind].windup;
  return tier.windupScale === 1 ? base : Math.round(base * tier.windupScale);
}

export function createOpponents(
  firstGuardAttack: "thrust" | "sweep" = "thrust",
  difficulty: DifficultyId = "standard",
): DecideEnemies {
  const nextGuardAttack = new Map<ActorId, "thrust" | "sweep">();
  const nextAllowed = new Map<ActorId, number>();
  // #83：佯攻冷却记账。standard 档 tactics=false 不会读它，仅 origin 档多敌局使用。
  const nextFeintAt = new Map<ActorId, number>();
  const tier = tierOf(difficulty);
  const tactics = tier.tactics;

  return ({ battle, navigation }) => {
    const { player, tick } = battle;
    const decisions: EnemyDecision[] = [];
    const claimedImpacts = battle.intents.map((intent) => intent.impactAt);
    const busy = new Set(battle.intents.map((intent) => intent.actorId));
    // #83：origin 档把 impact 间隔下限从 15 压到 PRESS_MIN_GAP，让多敌形成错峰连击；
    // 其余档保持 15，与 #28 起的回放逐 tick 一致。
    const minImpactGap = tactics ? PRESS_MIN_GAP : STANDARD_IMPACT_GAP;

    // 复盘常常把同一个 decide 实例喂给第二局；不清掉上一局记下的出手间隔，
    // 第二局第 0 步会整段被判超时而一个决策都不提。首局调用时两张表本来就是空的，清了也不改行为。
    if (tick === 0) {
      nextAllowed.clear();
      nextGuardAttack.clear();
      nextFeintAt.clear();
    }

    for (const lane of [...navigation].sort((a, b) => a.nextAttackAt - b.nextAttackAt)) {
      const enemy = battle.enemies.find((actor) => actor.id === lane.actorId);
      if (!enemy || enemy.hp <= 0 || busy.has(enemy.id) || tick < lane.nextAttackAt) continue;
      // 难度档的额外间隔只约束 AI 自己的提案，实际冷却仍由引擎的 nextAttackAt 结算。
      // standard 档的额外间隔是 0，整段跳过：否则"提案过"与"被引擎受理"的差别会在
      // 战斗结束后显形（引擎不再受理，standard 却记住了提案步），零差值就不再是逐 tick 的。
      if (tier.cooldownBonus > 0 && tick < (nextAllowed.get(lane.actorId) ?? 0)) continue;

      const kind = enemy.archetype === "spear-guard"
        ? nextGuardAttack.get(enemy.id) ?? firstGuardAttack
        : enemy.archetype === "archer" ? "shot" : "sweep";
      const attack = attacks[kind];
      const range = gap(enemy.position, player.position);
      if (lane.seesPlayer && range >= attack.near && range <= attack.far) {
        const lockLead =
          (kind === "shot" ? Math.ceil(range / arrowSpeed) : attack.lockLead) + tier.lockLeadBonus;
        const impactAt = tick + windupTicks(kind, tier);
        // Keep enough space between expected impacts for a second evasion.
        if (claimedImpacts.some((other) => Math.abs(other - impactAt) < minImpactGap)) continue;

        // #83 战术标记：origin 档（tactics）在多敌局给 intent 打 tactic 供战报归因。
        //   feint  = 佯攻，偏航使 thrust 落在扇面外（看得见、打不中），诱玩家闪/拨；
        //   flank  = 从玩家侧后发起的协同突进；
        //   press  = 紧跟前一记 impact（间隔 < 15）的错峰连击。
        // 三者互斥，按 feint > flank > press 取一个；standard 档 tactic 恒为 undefined，
        // 且通过条件展开保证 intent 对象上不出现 tactic 字段，事件流与 legacy 逐 tick 一致。
        let tactic: TacticId | undefined;
        let aimYaw = yawTo(enemy.position, player.position);
        // aimLocksAt 默认与 interruptibleUntil 同步：锁定步之前引擎会重算瞄向跟踪玩家（sim.ts）。
        // feint 起手即锁定偏航（aimLocksAt = startsAt），跳过那段重算，让佯攻偏移贯穿整个蓄势到结算，
        // impact 当步 insideSector 判 false——「看得见、打不中」才真正落地，而不只是计数标签。
        let aimLocksAt = impactAt - lockLead;
        if (
          tactics &&
          kind === "thrust" &&
          battle.enemies.length >= 2 &&
          tick >= (nextFeintAt.get(enemy.id) ?? 0)
        ) {
          // 佯攻：偏航使刺落在扇面外（threatShapes.thrust.halfAngle=0.28 < 0.55），诱玩家闪/拨。
          // 只在多敌局（pair/four）启用——单挑没有夹击同伴，佯攻只会让枪手无害化、破坏单挑读数。
          aimYaw = aimYaw + FEINT_YAW_OFFSET;
          tactic = "feint";
          aimLocksAt = tick;
          nextFeintAt.set(enemy.id, tick + FEINT_COOLDOWN);
        } else if (tactics && isRearSource(enemy.position, player.position, player.yaw)) {
          tactic = "flank";
        } else if (tactics && claimedImpacts.length > 0) {
          const nearest = claimedImpacts.reduce((best, other) =>
            Math.abs(other - impactAt) < Math.abs(best - impactAt) ? other : best,
          );
          if (Math.abs(nearest - impactAt) < STANDARD_IMPACT_GAP) tactic = "press";
        }

        const intent: Intent = {
          id: enemy.id + "-" + tick,
          actorId: enemy.id,
          targetId: player.id,
          kind,
          startsAt: tick,
          aimYaw,
          aimLocksAt,
          impactAt,
          interruptibleUntil: impactAt - lockLead,
          ...(tactic ? { tactic } : {}),
        };
        claimedImpacts.push(impactAt);
        decisions.push({ kind: "telegraph", intent });
        nextAllowed.set(lane.actorId, impactAt + tier.cooldownBonus);
        if (enemy.archetype === "spear-guard") {
          nextGuardAttack.set(enemy.id, kind === "thrust" ? "sweep" : "thrust");
        }
        continue;
      }

      let best = Infinity;
      let anchorId: string | undefined;
      // #下一轮：origin 档弓手被贴脸（range < shot.near）时主动后撤到最远环。
      // 只挂在 tactics 分支——standard/intro/guarded 的 preferred 与回放逐 tick 完全一致。
      const retreating = tactics && kind === "shot" && range < attacks.shot.near;
      const preferred = retreating ? RETREAT_PREFERRED_DISTANCE : preferredDistance(kind, tier);
      for (const anchor of lane.reachableAnchors) {
        const crowded = battle.enemies.some((other) =>
          other.id !== enemy.id && other.hp > 0 && gap(other.position, anchor.position) < 0.8,
        );
        // #83：origin 档偏好侧后 anchor，让多敌环绕到玩家身后形成夹击；
        // standard 档不加这一项，anchor 评分与 #28 起的回放逐 tick 一致。
        const rearBias =
          tactics && anchor.seesPlayer && isRearSource(anchor.position, player.position, player.yaw)
            ? FLANK_REAR_BIAS
            : 0;
        const score = Math.abs(gap(anchor.position, player.position) - preferred) * 2
          + gap(anchor.position, enemy.position) * 0.4
          + (anchor.seesPlayer ? 0 : 6)
          + (crowded ? 3 : 0)
          + rearBias;
        if (score < best) {
          best = score;
          anchorId = anchor.id;
        }
      }
      if (anchorId) decisions.push({ kind: "move", actorId: enemy.id, anchorId });
    }
    return decisions;
  };
}
