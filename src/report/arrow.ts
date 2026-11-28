import type { ActorId, BattleEvent, BattleView, VecXZ } from "../../contracts/v2/realtime.ts";
import { gap } from "../engine/geometry.ts";
import { arrowSpeed } from "../engine/projectiles.ts";
import { arrowBlockAt } from "../engine/yard.ts";
import { weapons } from "../engine/weapons.ts";
import { buildTimeline, type TickSample, type Timeline } from "./timeline.ts";

// 远程与箭矢复盘。
// 落空事件本身不带原因，只能拿飞行窗口内的位置变化去反推：
// - 被遮挡：箭路上有高过 1.2 米的柱子/门廊（yard.arrowBlockAt 只读调用，不改地图）
// - 被走位躲开：箭落空，但玩家在飞行期间确实动了
// - 未命中其他：以上都不是（射程耗尽、出界、目标先死等）
// "玩家动了"不等于"因为动才落空"，所以这个分类只是提示，不是因果证明。

export type ArrowCategory = "blocked" | "dodged" | "other";

export type ArrowReview = Readonly<{
  attackId: string;
  shooterId: ActorId;
  targetId: ActorId | null;
  origin: "player" | "enemy";
  launchTick: number | null;
  impactTick: number | null;
  result: "hit" | "miss" | "unknown";
  /** 命中时没有"落空原因"，为 null。 */
  category: ArrowCategory | null;
  categoryNote: string | null;
  /** 只有射向玩家的箭才有意义；打敌人时玩家动没动与本箭无关。 */
  playerMovedDuringFlight: boolean | null;
  /** 首个遮挡物沿箭路的距离（米）；没有遮挡或无快照时为 null。 */
  blockedAt: number | null;
  flightTicks: number | null;
}>;

export type ArrowReport = Readonly<{
  arrows: readonly ArrowReview[];
  counts: Readonly<{
    total: number;
    hit: number;
    blocked: number;
    dodged: number;
    other: number;
    unclassified: number;
  }>;
  notes: readonly string[];
}>;

export type ArrowInput = Readonly<{
  view: BattleView;
  events: readonly BattleEvent[];
  trace?: readonly TickSample[];
  timeline?: Timeline;
}>;

type Candidate = Readonly<{
  attackId: string;
  shooterId: ActorId;
  targetId: ActorId | null;
  origin: "player" | "enemy";
  launchTick: number;
  yaw: number | null;
}>;

// 每支箭的 id 与它的 attackId 同源：玩家是 p<seq>，敌人是 <enemyId>-<tick>。
// 玩家箭在有效窗口第一步（起手 18 步后）离弦；敌人箭在锁向步离弦。
function candidatesOf(events: readonly BattleEvent[]): Candidate[] {
  const rows = new Map<string, Candidate>();
  for (const event of events) {
    if (event.kind === "attackStart" && event.weapon === "bow") {
      rows.set(event.attackId, {
        attackId: event.attackId,
        shooterId: event.actorId,
        targetId: null,
        origin: "player",
        launchTick: event.tick + weapons.bow.windup,
        yaw: null,
      });
      continue;
    }
    if (event.kind === "intent" && event.intent.kind === "shot") {
      rows.set(event.intent.id, {
        attackId: event.intent.id,
        shooterId: event.actorId,
        targetId: event.intent.targetId,
        origin: "enemy",
        launchTick: event.intent.aimLocksAt,
        yaw: event.intent.aimYaw,
      });
    }
  }
  return [...rows.values()];
}

function movedBetween(
  trace: readonly TickSample[] | undefined,
  from: number | null,
  to: number | null,
): boolean | null {
  if (!trace || from === null || to === null) return null;
  const window = trace.filter((sample) => sample.tick >= from && sample.tick <= to);
  if (window.length < 2) return false;
  for (let index = 1; index < window.length; index += 1) {
    const previous = window[index - 1]!;
    const current = window[index]!;
    if (
      Math.abs(current.player.x - previous.player.x) > 1e-9 ||
      Math.abs(current.player.z - previous.player.z) > 1e-9
    )
      return true;
  }
  return false;
}

export function reviewArrows(input: ArrowInput): ArrowReport {
  const { view } = input;
  const timeline = input.timeline ?? buildTimeline(input.events, { view });
  const trace = input.trace;
  const notes: string[] = [];
  const samplesById = new Map<string, TickSample[]>();
  for (const sample of trace ?? []) {
    for (const projectile of sample.projectiles) {
      const rows = samplesById.get(projectile.id);
      if (rows) rows.push(sample);
      else samplesById.set(projectile.id, [sample]);
    }
  }

  const arrows: ArrowReview[] = candidatesOf(timeline.events).map((candidate) => {
    const samples = samplesById.get(candidate.attackId) ?? [];
    const first = samples[0]?.projectiles.find(
      (projectile) => projectile.id === candidate.attackId,
    );

    // 位置与朝向优先用飞行快照；没有快照时退回发射者当步位置，朝向只对敌人箭有记录。
    const launchSample = trace?.find((sample) => sample.tick === candidate.launchTick);
    const launchFrom: VecXZ | null =
      first?.position ??
      (candidate.origin === "enemy"
        ? launchSample?.enemies.find((enemy) => enemy.id === candidate.shooterId)?.position ?? null
        : launchSample?.player ?? null);
    const yaw = first?.yaw ?? candidate.yaw;

    const outcome = timeline.events.find(
      (event) =>
        (event.kind === "hit" || event.kind === "miss") &&
        event.attackId === candidate.attackId,
    );
    const result: ArrowReview["result"] =
      outcome === undefined ? "unknown" : outcome.kind === "hit" ? "hit" : "miss";
    const impactTick = outcome?.tick ?? null;

    let blockedAt: number | null = null;
    if (launchFrom && yaw !== null) {
      const dir = { x: Math.sin(yaw), z: Math.cos(yaw) };
      const far = 12;
      const fraction = arrowBlockAt(launchFrom, {
        x: launchFrom.x + dir.x * far,
        z: launchFrom.z + dir.z * far,
      });
      blockedAt = Number.isFinite(fraction) ? fraction * far : null;
    }

    const flightTicks = samples.length === 0 ? null : samples.length;
    // 箭每步固定飞 arrowSpeed；被挡住的那一步不会再出现在快照里，所以要再加一步。
    const travelledLimit =
      flightTicks === null ? null : (flightTicks + 1) * arrowSpeed + 1e-6;
    const playerMoved =
      candidate.targetId !== "player"
        ? null
        : movedBetween(trace, candidate.launchTick, impactTick);

    let category: ArrowCategory | null = null;
    let note: string | null = null;
    if (result === "miss") {
      if (blockedAt !== null && travelledLimit !== null && blockedAt <= travelledLimit) {
        category = "blocked";
        note = `箭路 ${blockedAt.toFixed(2)} 米处被门廊挡住`;
      } else if (playerMoved === true) {
        category = "dodged";
        note = "飞行期间玩家有位移；位移是否就是落空原因，事件本身不写";
      } else if (blockedAt === null || travelledLimit === null) {
        category = "other";
        note = "没有箭矢快照，无法判断是否被遮挡";
      } else {
        category = "other";
        note =
          blockedAt !== null
            ? `箭路 ${blockedAt.toFixed(2)} 米外才有遮挡，落空原因是射程耗尽或出界`
            : "箭路上没有遮挡，落空原因是射程耗尽、出界或目标已失效";
      }
    } else if (result === "hit") {
      category = null;
      note = "命中，不判落空原因";
    } else {
      category = null;
      note =
        samples.length > 0
          ? "回放结束时这支箭还在飞，事件流里没有它的结算"
          : "既没有飞行快照也没有结算事件：出手时可能没有存活目标，或回放在离弦前就结束了";
    }

    return {
      attackId: candidate.attackId,
      shooterId: candidate.shooterId,
      targetId: candidate.targetId ?? (outcome?.kind === "hit" ? outcome.targetId : null),
      origin: candidate.origin,
      launchTick: candidate.launchTick,
      impactTick,
      result,
      category,
      categoryNote: note,
      playerMovedDuringFlight: playerMoved,
      blockedAt,
      flightTicks,
    };
  });

  const counts = {
    total: arrows.length,
    hit: arrows.filter((arrow) => arrow.result === "hit").length,
    blocked: arrows.filter((arrow) => arrow.category === "blocked").length,
    dodged: arrows.filter((arrow) => arrow.category === "dodged").length,
    other: arrows.filter((arrow) => arrow.category === "other").length,
    unclassified: arrows.filter((arrow) => arrow.result === "unknown").length,
  };

  if (trace === undefined) {
    notes.push("没有逐步快照：遮挡距离与飞行期间的位移都返回 null，箭矢分类不完整。");
  }
  if (arrows.length === 0) {
    notes.push("本局没有箭矢事件：既没有弓的出手，也没有弓手的蓄招。");
  }
  const dodged = arrows.filter((arrow) => arrow.category === "dodged");
  if (dodged.length > 0) {
    notes.push(
      `${dodged.length} 支箭被归到「走位躲开」，依据只是玩家在飞行期间有位移；` +
        "本层不区分「正在走位」与「恰好路过」，界面上可以作为提示，不能当作因果结论。",
    );
  }

  return { arrows, counts, notes };
}

/** 某支箭从离弦到结算之间的玩家位移（米），用于界面上解释"走位躲开"。 */
export function playerTravelDuring(
  trace: readonly TickSample[] | undefined,
  launchTick: number | null,
  impactTick: number | null,
): number | null {
  if (!trace || launchTick === null || impactTick === null) return null;
  const window = trace.filter(
    (sample) => sample.tick >= launchTick && sample.tick <= impactTick,
  );
  if (window.length < 2) return 0;
  return gap(window[0]!.player, window.at(-1)!.player);
}
