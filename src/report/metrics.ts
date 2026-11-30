import type {
  ActorId,
  BattleEvent,
  BattleView,
  WeaponId,
} from "../../contracts/v2/realtime.ts";
import { angleGap, gap } from "../engine/geometry.ts";
import { weapons } from "../engine/weapons.ts";
import { TICKS_PER_SECOND } from "../../contracts/v2/realtime.ts";
import { buildTimeline, type TickSample, type Timeline } from "./timeline.ts";

// 战斗指标。口径按 #28 的约束固定下来：
// - 出手次数 = attackStart 的事件条数（每次出手恰好一条）
// - 命中 / 落空 = 按 attackId 去重后计数（扇面一次命中多个目标只算一次命中）
// - 总伤害 = 命中事件逐条累加（每一段伤害都算）
// 三者混用会把 50% 的命中率算成 59% 这种量级，所以分开放在不同字段里。

export type WeaponMetrics = Readonly<{
  weapon: WeaponId;
  attacks: number;
  hits: number;
  misses: number;
  pending: number;
  /** 命中 / (命中 + 落空)。没有可统计的出手时为 null，并在 note 里写原因。 */
  hitRate: number | null;
  hitRateNote: string | null;
  damage: number;
  /** 命中事件条数，扇面命中会大于 hits。 */
  damageRows: number;
  /** 总伤害 / 命中事件条数，不是每招的伤害。 */
  averageDamagePerHit: number | null;
  /** 该兵器有效距离，来自 weapons 规格，便于界面直接写"剑 0.45–1.55 米"。 */
  min: number;
  max: number;
}>;

export type HurtEntry = Readonly<{
  tick: number;
  sourceId: ActorId;
  damage: number;
  attackId: string;
  eventId: string;
  /** 受伤当步玩家处在起手/有效/收招的哪一段；没有逐步快照时为 null。 */
  playerPhase: BattleView["attackPhase"] | null;
}>;

export type DangerSource = Readonly<{
  actorId: ActorId;
  hits: number;
  damage: number;
}>;

export type ReachSample = Readonly<{
  attackId: string;
  weapon: WeaponId;
  tick: number;
  targetId: ActorId | null;
  distance: number | null;
  withinRange: boolean | null;
  /** 距离用的是命中目标还是最近的活敌；没有快照时为 missing。 */
  basis: "hit-target" | "nearest-enemy" | "missing";
}>;

export type BattleMetrics = Readonly<{
  ticks: number;
  seconds: number;
  outcome: BattleView["outcome"];
  attacks: number;
  hits: number;
  misses: number;
  pending: number;
  hitRate: number | null;
  hitRateNote: string | null;
  /** 出手数 == 命中 + 落空 + 未结算。对不上就是口径错了，不是数据错了。 */
  attackBalance: Readonly<{
    attacks: number;
    hits: number;
    misses: number;
    pending: number;
    consistent: boolean;
  }>;
  dealt: number;
  taken: number;
  hurts: number;
  dodges: number;
  parries: number;
  equips: number;
  noHit: boolean;
  byWeapon: readonly WeaponMetrics[];
  hurtLog: readonly HurtEntry[];
  dangerSources: readonly DangerSource[];
  reach: readonly ReachSample[];
  /** #83 战术行为出现次数：feint=佯攻、flank=侧后夹击、press=错峰连击。standard 档全 0。 */
  tacticCounts: Readonly<{ feint: number; flank: number; press: number }>;
  /** #83 被夹击 tick 数：同时有 ≥2 个来自不同敌人、且瞄向夹角 ≥ π/2 的活跃 intent 的步数。 */
  pinchTicks: number;
  notes: readonly string[];
}>;

export type MetricsInput = Readonly<{
  view: BattleView;
  events: readonly BattleEvent[];
  /** 逐步采集的战场快照；缺了就只能返回 null + 原因，不能拿终点坐标反推。 */
  trace?: readonly TickSample[];
  /** 本局携带的兵器。不传时按事件里出现过的兵器汇总。 */
  weapons?: readonly WeaponId[];
  timeline?: Timeline;
}>;

function rate(hits: number, misses: number): number | null {
  const total = hits + misses;
  return total === 0 ? null : hits / total;
}

export function computeMetrics(input: MetricsInput): BattleMetrics {
  const { view } = input;
  const timeline = input.timeline ?? buildTimeline(input.events, { view });
  const playerId = view.player.id;
  const trace = input.trace;
  const notes: string[] = [];

  const sampleAt = (tick: number | null): TickSample | undefined =>
    tick === null ? undefined : trace?.find((sample) => sample.tick === tick);

  const playerAttacks = timeline.exchanges.filter(
    (exchange) => exchange.origin === "attackStart" && exchange.actorId === playerId,
  );

  const ordered: WeaponId[] = input.weapons
    ? [...input.weapons]
    : [
        ...new Set<WeaponId>([
          ...timeline.exchanges
            .filter((exchange) => exchange.origin === "attackStart")
            .map((exchange) => exchange.weapon)
            .filter((weapon): weapon is WeaponId => weapon !== null),
          ...timeline.events
            .filter((event) => event.kind === "equip")
            .map((event) => (event.kind === "equip" ? event.weapon : null))
            .filter((weapon): weapon is WeaponId => weapon !== null),
        ]),
      ];

  const byWeapon: WeaponMetrics[] = ordered.map((weapon) => {
    const attacks = playerAttacks.filter((exchange) => exchange.weapon === weapon);
    const hits = attacks.filter((exchange) => exchange.result === "hit").length;
    const misses = attacks.filter((exchange) => exchange.result === "miss").length;
    const pending = attacks.filter((exchange) => exchange.result === "pending").length;
    const damage = attacks.reduce((sum, exchange) => sum + exchange.damage, 0);
    const damageRows = attacks.reduce(
      (sum, exchange) =>
        sum +
        timeline.events.filter(
          (event) =>
            event.kind === "hit" &&
            event.attackId === exchange.attackId &&
            event.actorId === playerId,
        ).length,
      0,
    );
    const hitRate = rate(hits, misses);
    return {
      weapon,
      attacks: attacks.length,
      hits,
      misses,
      pending,
      hitRate,
      hitRateNote:
        hitRate === null
          ? `${weapon} 本局没有可统计的出手（命中 0、落空 0），命中率按 null 返回，不写成 0`
          : null,
      damage,
      damageRows,
      averageDamagePerHit: damageRows === 0 ? null : damage / damageRows,
      min: weapons[weapon].min,
      max: weapons[weapon].max,
    };
  });

  const attacks = playerAttacks.length;
  const hits = playerAttacks.filter((exchange) => exchange.result === "hit").length;
  const misses = playerAttacks.filter((exchange) => exchange.result === "miss").length;
  const pending = playerAttacks.filter((exchange) => exchange.result === "pending").length;
  const overallHitRate = rate(hits, misses);

  let dealt = 0;
  let taken = 0;
  let hurts = 0;
  let dodges = 0;
  let parries = 0;
  let equips = 0;
  const hurtLog: HurtEntry[] = [];
  const danger = new Map<ActorId, { hits: number; damage: number }>();

  for (const event of timeline.events) {
    if (event.kind === "hit" && event.actorId === playerId) {
      // 总伤害按事件条数累加：鞭扫到两个敌人就是两段伤害。
      dealt += event.damage;
      continue;
    }
    if (event.kind === "hit" && event.targetId === playerId) {
      taken += event.damage;
      hurts += 1;
      hurtLog.push({
        tick: event.tick,
        sourceId: event.actorId,
        damage: event.damage,
        attackId: event.attackId,
        eventId: event.id,
        playerPhase: sampleAt(event.tick)?.attackPhase ?? null,
      });
      const row = danger.get(event.actorId) ?? { hits: 0, damage: 0 };
      danger.set(event.actorId, { hits: row.hits + 1, damage: row.damage + event.damage });
      continue;
    }
    if (event.kind === "dodge" && event.actorId === playerId) dodges += 1;
    else if (event.kind === "parry" && event.actorId === playerId) parries += 1;
    else if (event.kind === "equip" && event.actorId === playerId) equips += 1;
  }

  const dangerSources: DangerSource[] = [...danger.entries()]
    .map(([actorId, row]) => ({ actorId, hits: row.hits, damage: row.damage }))
    .sort((a, b) => b.damage - a.damage || b.hits - a.hits || a.actorId.localeCompare(b.actorId));

  const reach: ReachSample[] = playerAttacks.map((exchange) => {
    const weapon = exchange.weapon;
    if (weapon === null) throw Error("attackStart 没有兵器：" + exchange.attackId);
    const tick = exchange.startTick;
    const sample = sampleAt(tick);
    if (!sample || tick === null) {
      return {
        attackId: exchange.attackId,
        weapon,
        tick: tick ?? -1,
        targetId: exchange.targetId,
        distance: null,
        withinRange: null,
        basis: "missing",
      };
    }
    // 命中就用被命中的那个；打空时事件不写瞄向，只能取当步最近的活敌，并在 basis 里标明是推算的。
    const targetId =
      exchange.targetId ??
      [...sample.enemies]
        .filter((enemy) => enemy.hp > 0)
        .sort(
          (a, b) =>
            gap(sample.player, a.position) - gap(sample.player, b.position) ||
            a.id.localeCompare(b.id),
        )[0]?.id ??
      null;
    const target = sample.enemies.find((enemy) => enemy.id === targetId);
    const distance = target ? gap(sample.player, target.position) : null;
    return {
      attackId: exchange.attackId,
      weapon,
      tick,
      targetId,
      distance,
      withinRange:
        distance === null
          ? null
          : distance >= weapons[weapon].min && distance <= weapons[weapon].max,
      basis: exchange.targetId === null ? "nearest-enemy" : "hit-target",
    };
  });

  // #83 战术归因：从 intent 事件统计三类新行为出现次数；并逐 tick 扫描活跃 intent，
  // 把「同时被 ≥2 个不同方向（aimYaw 夹角 ≥ π/2）的敌人威胁」的步数记作被夹击 tick 数。
  // standard 档不产生 tactic，tacticCounts 全 0；被夹击读数本身与档位无关，只反映多敌布局。
  const tacticCounts = { feint: 0, flank: 0, press: 0 };
  const intentSpans: { actorId: ActorId; aimYaw: number; startsAt: number; impactAt: number }[] = [];
  for (const event of timeline.events) {
    if (event.kind !== "intent") continue;
    const intent = event.intent;
    if (intent.tactic) tacticCounts[intent.tactic] += 1;
    intentSpans.push({
      actorId: event.actorId,
      aimYaw: intent.aimYaw,
      startsAt: intent.startsAt,
      impactAt: intent.impactAt,
    });
  }
  let pinchTicks = 0;
  if (intentSpans.length > 0) {
    const lastImpact = intentSpans.reduce((max, span) => Math.max(max, span.impactAt), 0);
    for (let t = 0; t <= lastImpact; t += 1) {
      const active = intentSpans.filter((span) => span.startsAt <= t && t < span.impactAt);
      const actors = new Set(active.map((span) => span.actorId));
      if (actors.size < 2) continue;
      let pinched = false;
      for (let i = 0; i < active.length && !pinched; i += 1) {
        for (let j = i + 1; j < active.length && !pinched; j += 1) {
          if (
            active[i].actorId !== active[j].actorId &&
            angleGap(active[i].aimYaw, active[j].aimYaw) >= Math.PI / 2
          ) {
            pinched = true;
          }
        }
      }
      if (pinched) pinchTicks += 1;
    }
  }

  if (trace === undefined) {
    notes.push("没有逐步快照：交手距离与受伤当步的阶段返回 null，不拿终点坐标冒充当步位置。");
  }
  if (overallHitRate === null) {
    notes.push("本局玩家没有可统计的出手（命中 0、落空 0），总命中率返回 null。");
  }
  for (const row of byWeapon) {
    if (row.hitRateNote !== null) notes.push(row.hitRateNote);
  }

  return {
    ticks: view.tick,
    seconds: view.tick / TICKS_PER_SECOND,
    outcome: view.outcome,
    attacks,
    hits,
    misses,
    pending,
    hitRate: overallHitRate,
    hitRateNote:
      overallHitRate === null ? "玩家出手为 0，命中率不可计算" : null,
    attackBalance: {
      attacks,
      hits,
      misses,
      pending,
      consistent: attacks === hits + misses + pending,
    },
    dealt,
    taken,
    hurts,
    dodges,
    parries,
    equips,
    noHit: view.outcome === "win" && hurts === 0,
    byWeapon,
    hurtLog,
    dangerSources,
    reach,
    tacticCounts,
    pinchTicks,
    notes,
  };
}
