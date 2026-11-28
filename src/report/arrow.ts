import type { ActorId, BattleEvent, BattleView, VecXZ } from "../../contracts/v2/realtime.ts";
import { gap } from "../engine/geometry.ts";
import { arrowSpeed } from "../engine/projectiles.ts";
import { arrowBlockAt } from "../engine/yard.ts";
import { weapons } from "../engine/weapons.ts";
import { buildTimeline, type TickSample, type Timeline } from "./timeline.ts";

// 远程与箭矢复盘。
//
// 归因只写有证据的部分（#28 补充验收）：
// - 被遮挡：箭路上有高过 1.2 米的柱子/门廊（yard.arrowBlockAt 只读调用，不改地图），
//   且遮挡距离不超过这支箭实际能飞到的距离。离弦当步就撞柱也算——那一步不会留下飞行快照。
// - 其余落空一律 unresolved：`miss` 事件不写原因，玩家动过也只是"事实"，不是"因为动才落空"。
//   `playerMovedDuringFlight` / `playerTravel` 是可展示的事实，界面想给提示请自行措辞。
// - 被打断的蓄招（interrupt）与回放结束时还在飞的箭（pending）分开统计，不混进落空。

export type ArrowStatus =
  | "hit"
  | "blocked"
  | "unresolved"
  | "pending"
  | "interrupted"
  | "not-launched";

export type ArrowReview = Readonly<{
  attackId: string;
  shooterId: ActorId;
  targetId: ActorId | null;
  origin: "player" | "enemy";
  launchTick: number | null;
  impactTick: number | null;
  status: ArrowStatus;
  /** 只有"撞柱"和"落空但无证据"两种归因；命中与未结算没有归因。 */
  attribution: "blocked" | "unknown" | null;
  /** 事实：飞行窗口内玩家坐标变过。不是因果。 */
  playerMovedDuringFlight: boolean | null;
  /** 事实：飞行窗口内玩家的位移距离（米）。 */
  playerTravel: number | null;
  /** 首个遮挡物沿箭路的距离（米）；无遮挡或无发射点时为 null。 */
  blockedAt: number | null;
  /** 飞行快照的步数；0 表示这支箭一步都没被记录（例如离弦当步就撞柱）。 */
  flightTicks: number | null;
  note: string;
}>;

export type ArrowReport = Readonly<{
  arrows: readonly ArrowReview[];
  counts: Readonly<{
    total: number;
    hit: number;
    blocked: number;
    unresolved: number;
    pending: number;
    interrupted: number;
    notLaunched: number;
    /** 落空里"玩家动过"的支数，只是事实计数，不表示是走位躲开的。 */
    unresolvedWithMovement: number;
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

function windowOf(
  trace: readonly TickSample[] | undefined,
  from: number | null,
  to: number | null,
): readonly TickSample[] {
  if (!trace || from === null || to === null || to <= from) return [];
  return trace.filter((sample) => sample.tick >= from && sample.tick <= to);
}

function movedDuring(
  trace: readonly TickSample[] | undefined,
  from: number | null,
  to: number | null,
): boolean | null {
  if (from === null || to === null || to <= from) return null;
  const window = windowOf(trace, from, to);
  if (window.length < 2) return null;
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

function travelDuring(
  trace: readonly TickSample[] | undefined,
  from: number | null,
  to: number | null,
): number | null {
  const window = windowOf(trace, from, to);
  if (window.length < 2) return null;
  return gap(window[0]!.player, window.at(-1)!.player);
}

export function reviewArrows(input: ArrowInput): ArrowReport {
  const { view } = input;
  const timeline = input.timeline ?? buildTimeline(input.events, { view });
  const trace = input.trace;
  const lastTick = trace && trace.length > 0 ? trace.at(-1)!.tick : null;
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
    const interrupted = timeline.events.find(
      (event) => event.kind === "interrupt" && event.attackId === candidate.attackId,
    );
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

    // 箭每步飞 arrowSpeed。被挡住的那一步不会出现在快照里，所以能飞到的距离要再加一步；
    // 一步都没记录（flightTicks=0）时，这一步距离同样成立——离弦当步撞柱就是这种。
    const flightTicks = samples.length;
    const reachable = (flightTicks + 1) * arrowSpeed + 1e-6;

    const launched =
      outcome !== undefined ||
      samples.length > 0 ||
      (interrupted === undefined && lastTick !== null && lastTick >= candidate.launchTick);

    let status: ArrowStatus;
    if (interrupted !== undefined) status = "interrupted";
    else if (outcome !== undefined) {
      status =
        outcome.kind === "hit"
          ? "hit"
          : blockedAt !== null && blockedAt <= reachable
            ? "blocked"
            : "unresolved";
    } else if (samples.length > 0) status = "pending";
    else status = "not-launched";

    const attribution: ArrowReview["attribution"] =
      status === "blocked" ? "blocked" : status === "unresolved" ? "unknown" : null;
    const playerMoved =
      candidate.targetId === "player" ? movedDuring(trace, candidate.launchTick, impactTick) : null;
    const playerTravel =
      candidate.targetId === "player" ? travelDuring(trace, candidate.launchTick, impactTick) : null;

    // 箭没射出去时，区分"射手先倒下"和"回放先结束"。
    let shooterDown = false;
    if (status === "not-launched" && candidate.origin === "enemy" && trace && trace.length > 0) {
      const sample =
        trace.find((row) => row.tick >= candidate.launchTick) ?? trace.at(-1)!;
      const shooter = sample.enemies.find((enemy) => enemy.id === candidate.shooterId);
      shooterDown = shooter !== undefined && shooter.hp <= 0;
    }

    let note: string;
    switch (status) {
      case "hit":
        note = "命中，不判落空原因";
        break;
      case "blocked":
        note = `箭路 ${blockedAt!.toFixed(2)} 米处被门廊挡住`;
        break;
      case "unresolved":
        note =
          blockedAt === null
            ? "落空，箭路上没有遮挡；事件不写落空原因"
            : `落空，最近的遮挡在 ${blockedAt.toFixed(2)} 米外，超出这支箭飞到的距离；事件不写落空原因`;
        break;
      case "pending":
        note = "回放结束时这支箭还在飞，没有结算事件";
        break;
      case "interrupted":
        note = "蓄招在离弦前被打断，这支箭没有射出去";
        break;
      default:
        note = shooterDown
          ? "蓄招的射手在离弦前倒下了，这支箭没有射出去"
          : launched
            ? "没有结算事件，也没有飞行快照：出手时可能没有存活目标"
            : "回放在这支箭离弦前就结束了";
        break;
    }

    return {
      attackId: candidate.attackId,
      shooterId: candidate.shooterId,
      targetId: candidate.targetId ?? (outcome?.kind === "hit" ? outcome.targetId : null),
      origin: candidate.origin,
      launchTick: candidate.launchTick,
      impactTick,
      status,
      attribution,
      playerMovedDuringFlight: playerMoved,
      playerTravel,
      blockedAt,
      flightTicks,
      note,
    };
  });

  const count = (predicate: (arrow: ArrowReview) => boolean): number =>
    arrows.filter(predicate).length;

  const counts = {
    total: arrows.length,
    hit: count((arrow) => arrow.status === "hit"),
    blocked: count((arrow) => arrow.status === "blocked"),
    unresolved: count((arrow) => arrow.status === "unresolved"),
    pending: count((arrow) => arrow.status === "pending"),
    interrupted: count((arrow) => arrow.status === "interrupted"),
    notLaunched: count((arrow) => arrow.status === "not-launched"),
    unresolvedWithMovement: count(
      (arrow) => arrow.status === "unresolved" && arrow.playerMovedDuringFlight === true,
    ),
  };

  if (trace === undefined) {
    notes.push("没有逐步快照：遮挡距离与飞行期间的位移都返回 null，箭矢状态只剩命中/未结算能判。");
  }
  if (arrows.length === 0) {
    notes.push("本局没有箭矢事件：既没有弓的出手，也没有弓手的蓄招。");
  }
  if (counts.unresolvedWithMovement > 0) {
    notes.push(
      `${counts.unresolvedWithMovement} 支落空的箭在飞行期间玩家有位移；` +
        "这只是记录下来的事实，没有证据说明落空是这次位移造成的，所以不归因。",
    );
  }

  return { arrows, counts, notes };
}

/** 某支箭从离弦到结算之间的玩家位移（米）。只是距离，不解释原因。 */
export function playerTravelDuring(
  trace: readonly TickSample[] | undefined,
  launchTick: number | null,
  impactTick: number | null,
): number | null {
  return travelDuring(trace, launchTick, impactTick);
}
