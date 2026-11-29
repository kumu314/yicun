import type { ActorId, BattleEvent, BattleView, WeaponId } from "../../contracts/v2/realtime.ts";
import { gap } from "../engine/geometry.ts";
import { weapons } from "../engine/weapons.ts";
import { buildTimeline, type Exchange, type TickSample, type Timeline } from "./timeline.ts";

// 失手诊断。只产出给玩家看的提示，不参与判定、不改战斗。
// 每条都带 eventIds，界面上点开能回到原始事件；措辞只描述事实，不评价操作。

export type DiagnosisCode = "distance" | "unanswered" | "equip-miss" | "repeat-intent";

export type Diagnosis = Readonly<{
  code: DiagnosisCode;
  title: string;
  detail: string;
  eventIds: readonly string[];
  ticks: readonly number[];
}>;

export type DiagnosisReport = Readonly<{
  items: readonly Diagnosis[];
  notes: readonly string[];
}>;

export type DiagnosisInput = Readonly<{
  view: BattleView;
  events: readonly BattleEvent[];
  trace?: readonly TickSample[];
  timeline?: Timeline;
}>;

const PLAYER = "player";

function distanceAt(
  trace: readonly TickSample[] | undefined,
  tick: number | null,
  targetId: ActorId | null,
): number | null {
  if (!trace || tick === null) return null;
  const sample = trace.find((row) => row.tick === tick);
  if (!sample) return null;
  const target = targetId
    ? sample.enemies.find((enemy) => enemy.id === targetId)
    : [...sample.enemies]
        .filter((enemy) => enemy.hp > 0)
        .sort(
          (a, b) =>
            gap(sample.player, a.position) - gap(sample.player, b.position) ||
            a.id.localeCompare(b.id),
        )[0];
  return target ? gap(sample.player, target.position) : null;
}

/** 按顺序把连续满足 keep 的项切成段；不满足的一项就断一次。 */
function streaks<T>(items: readonly T[], keep: (item: T) => boolean): T[][] {
  const runs: T[][] = [];
  let current: T[] = [];
  for (const item of items) {
    if (keep(item)) {
      current.push(item);
      continue;
    }
    if (current.length > 0) runs.push(current);
    current = [];
  }
  if (current.length > 0) runs.push(current);
  return runs;
}

function rangeLabel(min: number, max: number): string {
  return `${min}–${max} 米`;
}

export function diagnoseBattle(input: DiagnosisInput): DiagnosisReport {
  const { view } = input;
  const timeline = input.timeline ?? buildTimeline(input.events, { view });
  const trace = input.trace;
  const items: Diagnosis[] = [];
  const notes: string[] = [];

  const playerAttacks: Exchange[] = timeline.exchanges
    .filter((exchange) => exchange.origin === "attackStart" && exchange.actorId === PLAYER)
    .sort((a, b) => (a.startTick ?? 0) - (b.startTick ?? 0));

  // C-04-1 距离不足：同一兵器连续 ≥3 次出手落空，且每次出手都在该兵器有效距离外。
  // 中间夹一次命中或一次在有效距离内的落空，都算打断，不合并成一段。
  if (trace === undefined) {
    notes.push("没有逐步快照：距离不足这条需要出手当步的坐标，本次不判。");
  } else {
    const byWeapon = new Map<WeaponId, Exchange[]>();
    for (const exchange of playerAttacks) {
      if (exchange.weapon === null) continue;
      const rows = byWeapon.get(exchange.weapon);
      if (rows) rows.push(exchange);
      else byWeapon.set(exchange.weapon, [exchange]);
    }
    for (const [weapon, attacks] of byWeapon) {
      const spec = weapons[weapon];
      const outside = (exchange: Exchange): boolean => {
        const distance = distanceAt(trace, exchange.startTick, exchange.targetId);
        return distance !== null && (distance < spec.min || distance > spec.max);
      };
      for (const run of streaks(attacks, (exchange) => exchange.result === "miss" && outside(exchange))) {
        if (run.length < 3) continue;
        const distances = run
          .map((exchange) => distanceAt(trace, exchange.startTick, exchange.targetId))
          .filter((value): value is number => value !== null);
        if (distances.length !== run.length) continue;
        const low = Math.min(...distances);
        const high = Math.max(...distances);
        const span = Math.abs(high - low) < 0.005 ? `${low.toFixed(2)} 米` : `${low.toFixed(2)}–${high.toFixed(2)} 米`;
        items.push({
          code: "distance",
          title: "距离不足",
          detail:
            `${weapon} 连续 ${run.length} 次出手都在 ${span}，` +
            `这把兵器的有效距离是 ${rangeLabel(spec.min, spec.max)}，这 ${run.length} 次都没有够到。`,
          eventIds: run.flatMap((exchange) => [...exchange.eventIds]),
          ticks: run.map((exchange) => exchange.startTick ?? -1),
        });
      }
    }
  }

  // C-04-2 未应对：受伤前 20 步时该危险源已经预告，且从预告到命中玩家没有拨挡或闪避。
  // 敌人真实的蓄招是 23–42 步（opponents.ts 的 windup），所以 20 步只能当"至少提前了这么多"的下限；
  // 当上限用的话所有真实预告都会落在窗口外，规则永远不会触发。
  const intentsById = new Map<string, { tick: number; eventId: string; actorId: ActorId }>();
  for (const event of timeline.events) {
    if (event.kind !== "intent") continue;
    intentsById.set(event.intent.id, {
      tick: event.tick,
      eventId: event.id,
      actorId: event.actorId,
    });
  }
  const defended = timeline.events.filter(
    (event) => (event.kind === "dodge" || event.kind === "parry") && event.actorId === PLAYER,
  );
  for (const event of timeline.events) {
    if (event.kind !== "hit" || event.targetId !== PLAYER) continue;
    const intent = intentsById.get(event.attackId);
    if (!intent) continue;
    const warning = event.tick - intent.tick;
    if (warning < 20) continue;
    if (defended.some((row) => row.tick > intent.tick && row.tick <= event.tick)) continue;
    items.push({
      code: "unanswered",
      title: "未应对",
      detail:
        `${intent.actorId} 在第 ${intent.tick} 步就预告了这次出手，比命中早 ${warning} 步，` +
        `第 ${event.tick} 步命中之前没有拨挡或闪避。`,
      eventIds: [intent.eventId, event.id],
      ticks: [intent.tick, event.tick],
    });
  }

  // C-04-3 换武器后落空：换兵器后 6 步内出手，且这一下落空。只报事实，不推断原因。
  const seen = new Set<string>();
  for (const equip of timeline.events) {
    if (equip.kind !== "equip" || equip.actorId !== PLAYER) continue;
    const windowEnd = equip.tick + 6;
    for (const exchange of playerAttacks) {
      if (exchange.result !== "miss") continue;
      if (exchange.startTick === null) continue;
      if (exchange.startTick < equip.tick || exchange.startTick > windowEnd) continue;
      if (seen.has(exchange.attackId)) continue;
      seen.add(exchange.attackId);
      items.push({
        code: "equip-miss",
        title: "换武器后落空",
        // 只说两件事挨得近、这一下落空；不断言是换兵器或收招造成的。
        detail:
          `第 ${equip.tick} 步换了兵器，第 ${exchange.startTick} 步出手，` +
          `中间隔 ${exchange.startTick - equip.tick} 步，这一下落空了。`,
        eventIds: [equip.id, ...exchange.eventIds],
        ticks: [equip.tick, exchange.startTick],
      });
    }
  }

  // C-04-4 同招重复被吃：同一种 intent.kind 连续造成 ≥2 次伤害。
  const hurtRows: { tick: number; attackId: string; eventId: string }[] = [];
  for (const event of timeline.events) {
    if (event.kind !== "hit" || event.targetId !== PLAYER) continue;
    hurtRows.push({ tick: event.tick, attackId: event.attackId, eventId: event.id });
  }
  const hurts = hurtRows.sort((a, b) => a.tick - b.tick);
  const kindOf = new Map<string, "thrust" | "sweep" | "shot">();
  const intentEventOf = new Map<string, string>();
  for (const event of timeline.events) {
    if (event.kind !== "intent") continue;
    kindOf.set(event.intent.id, event.intent.kind);
    intentEventOf.set(event.intent.id, event.id);
  }
  const label = { thrust: "直刺", sweep: "横扫", shot: "远程" } as const;
  let runStart = 0;
  for (let index = 1; index <= hurts.length; index += 1) {
    const current = hurts[runStart];
    const next = hurts[index];
    const sameKind =
      current !== undefined &&
      next !== undefined &&
      kindOf.get(current.attackId) !== undefined &&
      kindOf.get(current.attackId) === kindOf.get(next.attackId);
    if (sameKind) continue;
    if (current !== undefined && index - runStart >= 2) {
      const slice = hurts.slice(runStart, index);
      const kind = kindOf.get(current.attackId);
      if (kind !== undefined) {
        items.push({
          code: "repeat-intent",
          title: "同招重复被吃",
          detail:
            `同一种${label[kind]}连续 ${slice.length} 次造成伤害` +
            `（第 ${slice.map((row) => row.tick).join("、")} 步）。`,
          eventIds: slice.flatMap((row) => {
            const intentId = intentEventOf.get(row.attackId);
            return intentId ? [intentId, row.eventId] : [row.eventId];
          }),
          ticks: slice.map((row) => row.tick),
        });
      }
    }
    runStart = index;
  }

  if (items.length === 0) notes.push("本局没有触发任何诊断条目。");
  notes.push("诊断只描述事件里发生过什么，不改判定，也不评价操作。");

  return { items, notes };
}
