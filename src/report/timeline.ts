import type {
  ActorId,
  BattleEvent,
  BattleView,
  VecXZ,
  WeaponId,
} from "../../contracts/v2/realtime.ts";

// 复盘用的只读事件索引。这一层不改事件，只把扁平的 BattleEvent[] 变成可查询结构：
// 同一步发生了什么、谁做了什么、一次交锋从哪一步起手到哪一步见结果。
// 所有指向原始事件的字段都是 event.id，界面上点任何一条判读都能回到原始事件。

export type ExchangeResult = "hit" | "miss" | "parry" | "dodge" | "interrupt" | "pending";

export type IntentKind = "thrust" | "sweep" | "shot";

export type Exchange = Readonly<{
  /** 玩家出招是 attackId，敌人蓄招是 intent.id，两者共用同一个键。 */
  attackId: string;
  /** 这一次交锋是玩家主动出招（attackStart）还是敌人蓄招（intent）发起的。 */
  origin: "attackStart" | "intent";
  /** 出招方。敌人的拨开/闪避由玩家产生，仍归到敌人的这一次攻势下。 */
  actorId: ActorId;
  /**
   * 有证据的目标：敌人是 intent 里写的目标，玩家是实际命中的那个。
   * 玩家打空时事件不写瞄向（`sim.ts` 会对每个存活敌人各发一条 miss），所以这里是 null，
   * 下游要显示距离只能自己选"最近的活敌"，并标明依据。
   */
  targetId: ActorId | null;
  /** 本次交锋涉及的全部目标：扇面命中会有多个。 */
  targetIds: readonly ActorId[];
  weapon: WeaponId | null;
  intentKind: IntentKind | null;
  startTick: number | null;
  impactTick: number | null;
  result: ExchangeResult;
  damage: number;
  eventIds: readonly string[];
}>;

// 逐步采集的战场快照。位置、阶段这类信息只有引擎 view 里有，
// 复盘层要判"出手时离得多远""受伤当步在收招还是起手"，只能靠调用方按步喂进来，不能事后从最终 view 反推。
export type TickSample = Readonly<{
  tick: number;
  player: VecXZ;
  attackPhase: BattleView["attackPhase"];
  enemies: readonly Readonly<{ id: ActorId; position: VecXZ; hp: number }>[];
  projectiles: readonly Readonly<{
    id: string;
    actorId: ActorId;
    position: VecXZ;
    yaw: number;
  }>[];
}>;

export type Timeline = Readonly<{
  events: readonly BattleEvent[];
  eventById: ReadonlyMap<string, BattleEvent>;
  byTick: ReadonlyMap<number, readonly BattleEvent[]>;
  byActor: ReadonlyMap<ActorId, readonly BattleEvent[]>;
  exchanges: readonly Exchange[];
  exchangeByAttackId: ReadonlyMap<string, Exchange>;
  exchangeOfEvent: ReadonlyMap<string, Exchange>;
}>;

const outcomeRank: Record<Exclude<ExchangeResult, "pending">, number> = {
  interrupt: 1,
  miss: 2,
  dodge: 3,
  parry: 4,
  hit: 5,
};

function attackKeyOf(event: BattleEvent): string | null {
  switch (event.kind) {
    case "intent":
      return event.intent.id;
    case "equip":
    case "end":
      return null;
    default:
      return event.attackId;
  }
}

// 敌人的意图只声明 thrust/sweep/shot，碰撞体不声明兵器。
// 能查到原型时才按原型给兵器名，查不到就留 null，不猜。
function weaponOfArchetype(
  view: BattleView | undefined,
  actorId: ActorId,
): WeaponId | null {
  const archetype = view?.enemies.find((enemy) => enemy.id === actorId)?.archetype;
  if (archetype === "spear-guard") return "spear";
  if (archetype === "saber-bandit") return "sword";
  if (archetype === "archer") return "bow";
  return null;
}

function buildExchange(
  attackId: string,
  group: readonly BattleEvent[],
  view: BattleView | undefined,
): Exchange {
  let intentActor: ActorId | null = null;
  let intentKind: IntentKind | null = null;
  let intentTarget: ActorId | null = null;
  let intentTick: number | null = null;
  let intentImpact: number | null = null;
  let startActor: ActorId | null = null;
  let startWeapon: WeaponId | null = null;
  let startTick: number | null = null;
  const eventIds: string[] = [];
  let damage = 0;
  let result: ExchangeResult = "pending";
  let impactTick: number | null = null;
  const hitTargets: ActorId[] = [];

  for (const event of group) {
    eventIds.push(event.id);
    if (event.kind === "intent") {
      intentActor = event.actorId;
      intentKind = event.intent.kind;
      intentTarget = event.intent.targetId;
      intentTick = event.tick;
      intentImpact = event.intent.impactAt;
      continue;
    }
    if (event.kind === "attackStart") {
      startActor = event.actorId;
      startWeapon = event.weapon;
      startTick = event.tick;
      continue;
    }
    if (event.kind === "equip" || event.kind === "end") continue;
    if (event.kind === "hit") {
      damage += event.damage;
      // 只有命中才在事件里留下"打到了谁"；miss 会给每个存活敌人各发一条，不能拿来当目标。
      if (!hitTargets.includes(event.targetId)) hitTargets.push(event.targetId);
    }
    if (impactTick === null || event.tick < impactTick) impactTick = event.tick;
    // 结果按优先级取"最强"的那个：一次扇面命中可能有多条 hit，仍是同一次命中。
    if (result === "pending" || outcomeRank[event.kind] > outcomeRank[result]) {
      result = event.kind;
    }
  }

  return {
    attackId,
    origin: intentActor !== null ? "intent" : "attackStart",
    actorId: intentActor ?? startActor ?? group[0]?.actorId ?? "unknown",
    targetId: intentTarget ?? hitTargets[0] ?? null,
    targetIds: intentTarget !== null ? [intentTarget, ...hitTargets.filter((id) => id !== intentTarget)] : hitTargets,
    weapon:
      startWeapon ?? (intentActor ? weaponOfArchetype(view, intentActor) : null),
    intentKind,
    startTick: startTick ?? intentTick,
    // 敌人蓄招即使还没结算，也已经知道预计命中步；玩家的招没有预告，只能等结果事件。
    impactTick: impactTick ?? intentImpact,
    result,
    damage,
    eventIds,
  };
}

export function buildTimeline(
  events: readonly BattleEvent[],
  options: Readonly<{ view?: BattleView }> = {},
): Timeline {
  const eventById = new Map<string, BattleEvent>();
  const byTick = new Map<number, BattleEvent[]>();
  const byActor = new Map<ActorId, BattleEvent[]>();
  const ordered: BattleEvent[] = [];

  for (const event of events) {
    // 同一事件被喂两次（拼接上一局、重复消费）只算一次。
    if (eventById.has(event.id)) continue;
    eventById.set(event.id, event);
    ordered.push(event);
    const tickEvents = byTick.get(event.tick);
    if (tickEvents) tickEvents.push(event);
    else byTick.set(event.tick, [event]);
    const actorEvents = byActor.get(event.actorId);
    if (actorEvents) actorEvents.push(event);
    else byActor.set(event.actorId, [event]);
  }

  const groups = new Map<string, BattleEvent[]>();
  for (const event of ordered) {
    const key = attackKeyOf(event);
    if (key === null) continue;
    const group = groups.get(key);
    if (group) group.push(event);
    else groups.set(key, [event]);
  }

  const exchanges: Exchange[] = [];
  for (const [attackId, group] of groups) {
    exchanges.push(buildExchange(attackId, group, options.view));
  }

  const exchangeByAttackId = new Map<string, Exchange>();
  const exchangeOfEvent = new Map<string, Exchange>();
  for (const exchange of exchanges) {
    exchangeByAttackId.set(exchange.attackId, exchange);
    for (const id of exchange.eventIds) exchangeOfEvent.set(id, exchange);
  }

  return {
    events: ordered,
    eventById,
    byTick,
    byActor,
    exchanges,
    exchangeByAttackId,
    exchangeOfEvent,
  };
}

export function eventsAt(timeline: Timeline, tick: number): readonly BattleEvent[] {
  return timeline.byTick.get(tick) ?? [];
}

export function eventsOf(timeline: Timeline, actorId: ActorId): readonly BattleEvent[] {
  return timeline.byActor.get(actorId) ?? [];
}

/** 任意事件 ID 所归属的交锋；换兵器与结束事件不属于任何交锋。 */
export function exchangeOf(timeline: Timeline, eventId: string): Exchange | undefined {
  return timeline.exchangeOfEvent.get(eventId);
}

/** 某一次交锋的全部事件 ID，用来把判读整段回指到原始事件。 */
export function eventIdsOf(timeline: Timeline, attackId: string): readonly string[] {
  return timeline.exchangeByAttackId.get(attackId)?.eventIds ?? [];
}
