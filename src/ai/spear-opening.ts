import type {
  ActorId,
  DecideEnemies,
  EnemyDecision,
  EnemyNavigation,
  EnemyThinkView,
  Intent,
  NavigationAnchor,
  VecXZ,
} from "../../contracts/v2/realtime.ts";
import { gap, normalized, yawTo } from "../engine/geometry.ts";

// #34：枪手的第二种可读开局——突进-回拉（lunge-pull）。
//
// 引擎给敌人的能力只有两件：提交一次 telegraph（Intent）、提交一个可达落点（move）。
// 所以「突进」= 蓄势期间每步都在逼近，「回拉」= 收势后走到离玩家更远的落点；
// 位移速度仍由引擎的 tuning.enemySpeed 决定，本模块只决定方向与时机，不写命中。
//
// 合同里的 Intent 没有 windupAt / recoverUntil / moveTarget 字段（contracts/v2 冻结），
// 这三个量放在 C 自己的计划记录 SpearPlan 里，通过 onPlan 交给测试和界面读。
//
// 与 PR #24 的关系：#24 正在改 src/ai/opponents.ts 与 package.json，本模块不碰那些文件，
// 以独立 DecideEnemies 的形式先落地；接线时把 createOpponents 的默认实现换成它即可。

export type SpearPhase = "approach" | "lunge" | "recover" | "pull";

export type SpearPlan = Readonly<{
  actorId: ActorId;
  tick: number;
  phase: SpearPhase;
  /** 蓄势起点：这一步提交了蓄招才有值，等于 intent.startsAt。 */
  windupAt: number | null;
  /** 收势结束步：到这一步起可以再次出手。 */
  recoverUntil: number | null;
  /** 本步提交的落点 id；没走时为空。 */
  moveTarget: string | null;
  /** 该落点是否看得见玩家（来自 enemyView，不读镜头）。 */
  moveTargetSeesPlayer: boolean | null;
  /** 本步没有落点时的证据与原因。 */
  hold: string | null;
  /** 本步提交的决策，测试可以直接按序列比对。 */
  decision: EnemyDecision | null;
}>;

export type SpearOpeningOptions = Readonly<{
  /** 蓄势步数（可见预警长度），默认 26；验收要求 ≥ 6。 */
  windup?: number;
  /** 锁向前留多少步，默认 8。 */
  lockLead?: number;
  /** 收势步数，默认 16，与引擎的 enemyRecover 一致。 */
  recover?: number;
  /** 回拉位移下限，默认 1.2 米。 */
  pullMin?: number;
  /** 回拉位移上限，默认 2.0 米。 */
  pullMax?: number;
  /** 每一步的计划都会回调一次，便于测试收集。 */
  onPlan?: (plan: SpearPlan) => void;
}>;

export const spearOpeningDefaults = {
  windup: 26,
  lockLead: 8,
  recover: 16,
  pullMin: 1.2,
  pullMax: 2.0,
  lungeStand: 1.35,
  approachStand: 2.2,
  thrustNear: 1.05,
  thrustFar: 2.95,
} as const;

type Config = Readonly<{
  windup: number;
  lockLead: number;
  recover: number;
  pullMin: number;
  pullMax: number;
  lungeStand: number;
  approachStand: number;
  thrustNear: number;
  thrustFar: number;
}>;

type Memory = {
  phase: SpearPhase;
  intentId: string | null;
  windupAt: number | null;
  impactAt: number | null;
  recoverUntil: number | null;
  pullFrom: VecXZ | null;
  pullTarget: string | null;
  pullUntil: number | null;
};

function freshMemory(): Memory {
  return {
    phase: "approach",
    intentId: null,
    windupAt: null,
    impactAt: null,
    recoverUntil: null,
    pullFrom: null,
    pullTarget: null,
    pullUntil: null,
  };
}

// 落点评分沿用 opponents.ts 的思路：优先站位合适，其次少走路，最后才要视线。
function pickStand(
  anchors: readonly NavigationAnchor[],
  from: VecXZ,
  player: VecXZ,
  targetDistance: number,
): NavigationAnchor | null {
  let best: NavigationAnchor | null = null;
  let bestScore = Infinity;
  for (const anchor of anchors) {
    const score =
      Math.abs(gap(anchor.position, player) - targetDistance) * 2 +
      gap(anchor.position, from) * 0.4 +
      (anchor.seesPlayer ? 0 : 6);
    if (score < bestScore) {
      bestScore = score;
      best = anchor;
    }
  }
  return best;
}

// 回拉落点：位移必须落在 1.2–2.0 米之间（#34 的验收），并且要看得见玩家。
// 同分时选更靠玩家反方向的那个，再按 id 定序，避免读数随敌人数组顺序变。
function pickPull(
  anchors: readonly NavigationAnchor[],
  from: VecXZ,
  player: VecXZ,
  min: number,
  max: number,
): { anchor: NavigationAnchor | null; reason: string | null } {
  if (anchors.length === 0) return { anchor: null, reason: "这一步没有任何可达落点" };
  const visible = anchors.filter((anchor) => anchor.seesPlayer);
  if (visible.length === 0) return { anchor: null, reason: "可达落点都看不见玩家，退过去等于断视线" };
  const inRange = visible.filter((anchor) => {
    const moved = gap(anchor.position, from);
    return moved >= min - 1e-9 && moved <= max + 1e-9;
  });
  if (inRange.length === 0) {
    const moved = visible.map((anchor) => gap(anchor.position, from));
    const low = Math.min(...moved).toFixed(2);
    const high = Math.max(...moved).toFixed(2);
    return {
      anchor: null,
      reason: `可达落点里没有退 ${min}–${max} 米的（最近 ${low} 米、最远 ${high} 米）`,
    };
  }
  const outward = normalized({ x: from.x - player.x, z: from.z - player.z });
  let best = inRange[0]!;
  let bestAway = -Infinity;
  for (const anchor of inRange) {
    const away = outward
      ? (anchor.position.x - from.x) * outward.x + (anchor.position.z - from.z) * outward.z
      : 0;
    if (away > bestAway || (away === bestAway && anchor.id < best.id)) {
      bestAway = away;
      best = anchor;
    }
  }
  return { anchor: best, reason: null };
}

function moveTo(actorId: ActorId, anchor: NavigationAnchor): EnemyDecision {
  return { kind: "move", actorId, anchorId: anchor.id };
}

export function createSpearOpeningOpponent(options: SpearOpeningOptions = {}): DecideEnemies {
  const config: Config = {
    windup: options.windup ?? spearOpeningDefaults.windup,
    lockLead: options.lockLead ?? spearOpeningDefaults.lockLead,
    recover: options.recover ?? spearOpeningDefaults.recover,
    pullMin: options.pullMin ?? spearOpeningDefaults.pullMin,
    pullMax: options.pullMax ?? spearOpeningDefaults.pullMax,
    lungeStand: spearOpeningDefaults.lungeStand,
    approachStand: spearOpeningDefaults.approachStand,
    thrustNear: spearOpeningDefaults.thrustNear,
    thrustFar: spearOpeningDefaults.thrustFar,
  };
  const memories = new Map<ActorId, Memory>();

  function advance(
    world: EnemyThinkView,
    lane: EnemyNavigation,
    memory: Memory,
  ): SpearPlan {
    const tick = world.battle.tick;
    const player = world.battle.player.position;
    const enemy = world.battle.enemies.find((actor) => actor.id === lane.actorId)!;
    const from = enemy.position;
    const anchors = lane.reachableAnchors;
    const distance = gap(from, player);

    let phase: SpearPhase = memory.phase;
    let decision: EnemyDecision | null = null;
    let moveTarget: string | null = null;
    let moveTargetSeesPlayer: boolean | null = null;
    let hold: string | null = null;
    let windupAt: number | null = null;

    // 蓄势中的两种结束：到点结算，或者意图先消失（被打断/提前作废）。
    if (phase === "lunge") {
      const alive =
        memory.intentId !== null &&
        world.battle.intents.some((intent) => intent.id === memory.intentId);
      if (!alive && tick < (memory.impactAt ?? tick)) {
        // 被打断：跳过收势，直接走位（#34 要求出手或被打断后都有一步以上位移意图）。
        phase = "pull";
        memory.pullFrom = { ...from };
        memory.pullUntil = tick + Math.ceil(config.pullMax / 0.05) + 4;
        memory.recoverUntil = tick;
      } else if (tick >= (memory.impactAt ?? Infinity)) {
        phase = "recover";
        memory.recoverUntil = (memory.impactAt ?? tick) + config.recover;
      }
    }

    if (phase === "recover" && tick >= (memory.recoverUntil ?? Infinity)) {
      phase = "pull";
      memory.pullFrom = { ...from };
      // 引擎每步 0.05 米，留 4 步余量，走不满也不会永远停在 pull。
      memory.pullUntil = tick + Math.ceil(config.pullMax / 0.05) + 4;
    }

    if (phase === "pull") {
      if (memory.pullFrom === null) {
        memory.pullFrom = { ...from };
        // 引擎每步 0.05 米，留 6 步余量；走不满也不会永远停在 pull。
        memory.pullUntil = tick + Math.ceil(config.pullMax / 0.05) + 6;
      }
      const pulled = memory.pullFrom ? gap(from, memory.pullFrom) : 0;
      const target =
        memory.pullTarget === null
          ? null
          : anchors.find((anchor) => anchor.id === memory.pullTarget && anchor.seesPlayer) ?? null;
      if (target) {
        const arrived = gap(from, target.position) <= 0.06;
        const done =
          (arrived && pulled >= config.pullMin - 1e-9) || tick >= (memory.pullUntil ?? tick);
        if (done) {
          phase = "approach";
          memory.pullFrom = null;
          memory.pullTarget = null;
        } else {
          decision = moveTo(lane.actorId, target);
          moveTarget = target.id;
          moveTargetSeesPlayer = target.seesPlayer;
        }
      } else {
        // 落点选一次就固定，跟着玩家移动的是「同一圈位」的相对点位；
        // 每步重选会让它来回摇摆，位移反而走不满。
        const { anchor, reason } = pickPull(anchors, from, player, config.pullMin, config.pullMax);
        if (anchor) {
          memory.pullTarget = anchor.id;
          decision = moveTo(lane.actorId, anchor);
          moveTarget = anchor.id;
          moveTargetSeesPlayer = anchor.seesPlayer;
        } else {
          hold = reason;
        }
      }
    }

    if (phase === "approach" && decision === null) {
      const inRange = distance >= config.thrustNear && distance <= config.thrustFar;
      const canAttack = tick >= lane.nextAttackAt && lane.seesPlayer && inRange;
      if (canAttack) {
        const impactAt = tick + config.windup;
        const intent: Intent = {
          id: `${enemy.id}-lunge-${tick}`,
          actorId: enemy.id,
          targetId: "player",
          kind: "thrust",
          aimYaw: yawTo(from, player),
          startsAt: tick,
          aimLocksAt: impactAt - config.lockLead,
          impactAt,
          interruptibleUntil: impactAt - config.lockLead,
        };
        decision = { kind: "telegraph", intent };
        windupAt = tick;
        phase = "lunge";
        memory.intentId = intent.id;
        memory.windupAt = tick;
        memory.impactAt = impactAt;
        memory.recoverUntil = impactAt + config.recover;
      } else {
        const stand = pickStand(anchors, from, player, config.approachStand);
        if (stand) {
          decision = moveTo(lane.actorId, stand);
          moveTarget = stand.id;
          moveTargetSeesPlayer = stand.seesPlayer;
        } else {
          hold = anchors.length === 0 ? "这一步没有任何可达落点" : "可达落点都没有合适的站位";
        }
      }
    }

    // 突进：蓄势期间继续逼近，让「起手—贴近—命中」三件事在同一条时间线上可读。
    if (phase === "lunge" && decision === null) {
      const stand = pickStand(anchors, from, player, config.lungeStand);
      if (stand && gap(stand.position, from) > 0.05) {
        decision = moveTo(lane.actorId, stand);
        moveTarget = stand.id;
        moveTargetSeesPlayer = stand.seesPlayer;
      } else if (!stand) {
        hold = anchors.length === 0 ? "这一步没有任何可达落点" : "没有既可达又适合贴身的路点";
      }
    }

    memory.phase = phase;

    return {
      actorId: lane.actorId,
      tick,
      phase,
      windupAt,
      recoverUntil: memory.recoverUntil,
      moveTarget,
      moveTargetSeesPlayer,
      hold,
      decision,
    };
  }

  return (world: EnemyThinkView) => {
    const decisions: EnemyDecision[] = [];
    for (const lane of world.navigation) {
      const enemy = world.battle.enemies.find((actor) => actor.id === lane.actorId);
      if (!enemy || enemy.hp <= 0) continue;
      // 本单只做单挑枪手；其余原型继续走各自的旧逻辑（这里不接管）。
      if (enemy.archetype !== "spear-guard") continue;
      const memory = memories.get(lane.actorId) ?? freshMemory();
      memories.set(lane.actorId, memory);
      const plan = advance(world, lane, memory);
      if (plan.decision) decisions.push(plan.decision);
      options.onPlan?.(plan);
    }
    return decisions;
  };
}
