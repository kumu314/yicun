// 攻坚模式（assault）的确定性状态机与纯决策函数。
//
// 这一层不碰 Fighter / 场景 / 时间：所有「变局抽哪一类、伏兵/援兵/亲卫/压阵弓手是什么数值、
// 士气怎么算、何时回扑或溃退、Boss 进哪一阶段、义军该跟/冲/守/集火哪里、倒地与拉起怎么计时」
// 都是纯函数；world.ts 只按返回的 spawn / events 做最薄的副作用（生成敌人、改 aggro/leash、发事件）。
// 不消费随机数：同一输入必得同一输出。

import { meleeReach } from "./combat.ts";

// —— 基础类型 ——

/** 攻坚模式会生成的敌方兵种（与 world.ts 的 EnemyKind 子集一致）。 */
export type AssaultEnemyKind = "spear-guard" | "saber-bandit" | "archer" | "shield-bandit" | "swift-bandit";
/** 与 WeaponId 同形；攻坚生成的单位只用 sword / spear / bow。 */
export type AssaultWeapon = "sword" | "spear" | "whip" | "bow";

/** 义军指令（Q 轮换）：随行 / 突击 / 结阵 / 集火。 */
export type AssaultOrder = "follow" | "charge" | "hold" | "focus";
export const ASSAULT_ORDERS: readonly AssaultOrder[] = ["follow", "charge", "hold", "focus"];
export const ASSAULT_ORDER_DEFAULT: AssaultOrder = "follow";

export function isAssaultOrder(order: string): order is AssaultOrder {
  return (ASSAULT_ORDERS as readonly string[]).includes(order);
}

/** 首次接敌按寨名确定性抽出的变局类型。 */
export type AmbushVariant = "pincer" | "forest" | "engineer";
export const AMBUSH_VARIANTS: readonly AmbushVariant[] = ["pincer", "forest", "engineer"];

/**
 * 一个待生成的攻坚单位。dx/dz 相对锚点（据点中心 / 将军或 Boss 的站位），
 * 其余字段原样交给 world.ts 的 makeFighter。
 */
export type AssaultSpawn = Readonly<{
  id: string;
  kind: AssaultEnemyKind;
  name: string;
  weapon: AssaultWeapon;
  dx: number;
  dz: number;
  hp: number;
  damageScale: number;
  aggro: number;
  leash: number;
}>;

/** v2（full）下的攻坚杂兵伤害系数：0.42；旧版 0.34。 */
export const ASSAULT_DAMAGE_SCALE_FULL = 0.42;
export const ASSAULT_DAMAGE_SCALE_BASE = 0.34;
export function assaultDamageScale(full: boolean): number {
  return full ? ASSAULT_DAMAGE_SCALE_FULL : ASSAULT_DAMAGE_SCALE_BASE;
}

// —— 变局（ambush）：每类只加 1 名伏兵 ——

export const AMBUSH_COUNT_PER_VARIANT = 1;
export const AMBUSH_PINCER_HP = 90;
export const AMBUSH_FOREST_HP = 60;
export const AMBUSH_ENGINEER_HP = 70;
/** 夹击：刀匪在据点侧面（dx = 半径 + 1，dz = 1）。 */
export const AMBUSH_PINCER_DX_EXTRA = 1;
export const AMBUSH_PINCER_DZ = 1;
/** 林中伏兵：快刀手在据点背面（dx = 2，dz = -(半径 + 1)）。 */
export const AMBUSH_FOREST_DX = 2;
export const AMBUSH_FOREST_DZ_EXTRA = 1;
/** 工兵队：弓手在更远的背面（dx = 0，dz = -(半径 + 8)）。 */
export const AMBUSH_ENGINEER_DX = 0;
export const AMBUSH_ENGINEER_DZ_EXTRA = 8;
export const AMBUSH_AGGRO_EXTRA = 16;
export const AMBUSH_LEASH_EXTRA = 6;
export const AMBUSH_ID_TAG = "a";

/**
 * 首次接敌抽哪一类变局：只按寨名做整数哈希，不消费随机数、不靠 Math.random。
 * 六个据点覆盖全部三类（见 logic.mjs）。
 */
export function chooseAmbush(campId: string): AmbushVariant {
  let h = 0;
  for (let i = 0; i < campId.length; i++) h = (h * 31 + campId.charCodeAt(i)) >>> 0;
  return AMBUSH_VARIANTS[h % AMBUSH_VARIANTS.length];
}

/** 指定变局的伏兵编组（id `${campId}-a0`，相对据点中心）。 */
export function ambushSpawns(
  campId: string,
  campRadius: number,
  variant: AmbushVariant,
  full: boolean,
): readonly AssaultSpawn[] {
  const damageScale = assaultDamageScale(full);
  const aggro = campRadius + AMBUSH_AGGRO_EXTRA;
  const leash = campRadius + AMBUSH_LEASH_EXTRA;
  if (variant === "pincer") {
    return [{
      id: `${campId}-${AMBUSH_ID_TAG}0`,
      kind: "saber-bandit",
      name: "刀匪",
      weapon: "sword",
      dx: campRadius + AMBUSH_PINCER_DX_EXTRA,
      dz: AMBUSH_PINCER_DZ,
      hp: AMBUSH_PINCER_HP,
      damageScale,
      aggro,
      leash,
    }];
  }
  if (variant === "forest") {
    return [{
      id: `${campId}-${AMBUSH_ID_TAG}0`,
      kind: "swift-bandit",
      name: "快刀手",
      weapon: "sword",
      dx: AMBUSH_FOREST_DX,
      dz: -(campRadius + AMBUSH_FOREST_DZ_EXTRA),
      hp: AMBUSH_FOREST_HP,
      damageScale,
      aggro,
      leash,
    }];
  }
  return [{
    id: `${campId}-${AMBUSH_ID_TAG}0`,
    kind: "archer",
    name: "弓手",
    weapon: "bow",
    dx: AMBUSH_ENGINEER_DX,
    dz: -(campRadius + AMBUSH_ENGINEER_DZ_EXTRA),
    hp: AMBUSH_ENGINEER_HP,
    damageScale,
    aggro,
    leash,
  }];
}

// —— 士气 / 回扑 / 溃退 ——

export const MORALE_MAX = 100;
export const MORALE_INITIAL = MORALE_MAX;
/** 斩将：本段士气直接 −45。 */
export const GENERAL_MORALE_PENALTY = 45;
/** 斩将后士气 ≤ 20 立即溃退。 */
export const GENERAL_ROUT_MORALE = 20;
/** 回扑/溃退线：initial × 0.4 向下取整，至少 1（小据点 3 人掉到 1 人才触发）。 */
export const ROUT_THRESHOLD_RATIO = 0.4;
export const ROUT_MIN_LINE = 1;
/** 溃退：存活守军不再主动进攻（aggro/leash 归零）。 */
export const ROUT_AGGRO = 0.01;
export const ROUT_LEASH = 0.01;
export const ROUT_GIVE_UP = 0;

/** 士气 = 存活比百分比（四舍五入），斩将再减 45，最低 0；全灭为 0。 */
export function assaultMorale(alive: number, initial: number, generalDead: boolean): number {
  if (alive <= 0) return 0;
  const pct = Math.round((alive / Math.max(1, initial)) * 100);
  return Math.max(0, pct - (generalDead ? GENERAL_MORALE_PENALTY : 0));
}

/** 回扑/溃退触发线：max(1, floor(initial × 0.4))。 */
export function routLine(initial: number): number {
  return Math.max(ROUT_MIN_LINE, Math.floor(initial * ROUT_THRESHOLD_RATIO));
}

/** 回扑援兵：100 血刀匪 + 80 血弓手（各 1），每寨只回扑一次。 */
export const RALLY_SABER_HP = 100;
export const RALLY_ARCHER_HP = 80;
export const RALLY_RADIUS_FACTOR = 0.9;
export const RALLY_SPAWN_DZ = -3;
export const RALLY_AGGRO_EXTRA = 14;
export const RALLY_LEASH_EXTRA = 4;
export const RALLY_MORALE = MORALE_MAX;
export const RALLY_ID_TAG = "r";

export function rallySpawns(campId: string, campRadius: number, full: boolean): readonly AssaultSpawn[] {
  const damageScale = assaultDamageScale(full);
  const aggro = campRadius + RALLY_AGGRO_EXTRA;
  const leash = campRadius + RALLY_LEASH_EXTRA;
  return [
    {
      id: `${campId}-${RALLY_ID_TAG}0`,
      kind: "saber-bandit",
      name: "刀匪",
      weapon: "sword",
      dx: campRadius * RALLY_RADIUS_FACTOR,
      dz: RALLY_SPAWN_DZ,
      hp: RALLY_SABER_HP,
      damageScale,
      aggro,
      leash,
    },
    {
      id: `${campId}-${RALLY_ID_TAG}1`,
      kind: "archer",
      name: "弓手",
      weapon: "bow",
      dx: -campRadius * RALLY_RADIUS_FACTOR,
      dz: RALLY_SPAWN_DZ,
      hp: RALLY_ARCHER_HP,
      damageScale,
      aggro,
      leash,
    },
  ];
}

// —— 每寨的攻坚记录 ——

export type AssaultRecord = {
  initial: number;
  rallied: boolean;
  routed: boolean;
  morale: number;
  ambush: AmbushVariant | null;
  ambushDone: boolean;
  generalDead: boolean;
};

export function newAssaultRecord(initial: number): AssaultRecord {
  return {
    initial,
    rallied: false,
    routed: false,
    morale: MORALE_INITIAL,
    ambush: null,
    ambushDone: false,
    generalDead: false,
  };
}

export type AssaultEvent =
  | Readonly<{ kind: "assaultGeneralDown"; campId: string }>
  | Readonly<{ kind: "assaultAmbush"; campId: string; variant: AmbushVariant; count: number }>
  | Readonly<{ kind: "assaultRally"; campId: string; count: number }>
  | Readonly<{ kind: "assaultRout"; campId: string }>;

export type AssaultTickInput = Readonly<{
  campId: string;
  campRadius: number;
  /** 当前存活、且 id 以 `${campId}-` 开头的守军 id（按世界里的顺序）。 */
  aliveIds: readonly string[];
  /** 已有记录；首次接敌传 null。 */
  record: AssaultRecord | null;
  /** 该寨 -g0 存在且已阵亡。 */
  generalDead: boolean;
  /** v2（full）伤害系数开关。 */
  full: boolean;
}>;

export type AssaultTickResult = Readonly<{
  /** 本帧之后的记录（输入为 null 时是新建的）。 */
  record: AssaultRecord;
  created: boolean;
  /** 顺序与原实现一致：assaultGeneralDown → assaultAmbush → assaultRally → assaultRout。 */
  events: readonly AssaultEvent[];
  /** 待生成的伏兵 / 回扑援兵（先伏兵后援兵；同帧互斥时只有其一）。 */
  spawns: readonly AssaultSpawn[];
  /** 触发溃退时要设成 aggro/leash=0.01、giveUp=0 的守军 id；未溃退为空。 */
  routIds: readonly string[];
  routed: boolean;
}>;

/**
 * 攻坚模式每帧的纯状态转移：与旧 world.ts 内联逻辑逐条对应。
 *  1. 首次接敌建档（initial = 存活数；initial < 1 时补正）。
 *  2. 斩将：-g0 阵亡 → generalDead = true + assaultGeneralDown（只发一次）。
 *  3. 首次接敌且人数没变 → 确定性抽变局、加 1 名伏兵、assaultAmbush。
 *  4. 重算士气（斩将 −45）。
 *  5. 存活 ≤ floor(initial × 0.4) 且未回扑未溃退 → 一次性回扑 +2 人、assaultRally、士气回满。
 *  6. 否则若已回扑后再次跌破，或斩将后士气 ≤ 20 → 溃退 assaultRout（每寨一次）。
 */
export function assaultTick(input: AssaultTickInput): AssaultTickResult {
  const aliveIds = input.aliveIds;
  let alive = aliveIds.length;
  const created = input.record === null;
  const rec: AssaultRecord = input.record === null ? newAssaultRecord(alive) : { ...input.record };
  if (rec.initial < 1) rec.initial = alive;

  const events: AssaultEvent[] = [];
  const spawns: AssaultSpawn[] = [];

  if (!rec.generalDead && input.generalDead) {
    rec.generalDead = true;
    events.push({ kind: "assaultGeneralDown", campId: input.campId });
  }

  if (!rec.ambushDone && alive > 0 && alive === rec.initial) {
    rec.ambushDone = true;
    const variant = chooseAmbush(input.campId);
    rec.ambush = variant;
    const amb = ambushSpawns(input.campId, input.campRadius, variant, input.full);
    for (const s of amb) spawns.push(s);
    rec.initial += amb.length;
    alive += amb.length;
    events.push({ kind: "assaultAmbush", campId: input.campId, variant, count: amb.length });
  }

  rec.morale = assaultMorale(alive, rec.initial, rec.generalDead);
  // 向下取整：小据点（3 人）要掉到 1 人才算跌破四成，避免刚接敌就触发回扑。
  const line = routLine(rec.initial);

  let routIds: readonly string[] = [];
  let routed = false;
  if (alive > 0 && !rec.rallied && !rec.routed && alive <= line) {
    const rally = rallySpawns(input.campId, input.campRadius, input.full);
    for (const s of rally) spawns.push(s);
    rec.rallied = true;
    rec.initial = alive + rally.length;
    rec.morale = RALLY_MORALE;
    events.push({ kind: "assaultRally", campId: input.campId, count: rally.length });
  } else if (
    alive > 0
    && !rec.routed
    && ((rec.rallied && alive <= line) || (rec.generalDead && rec.morale <= GENERAL_ROUT_MORALE))
  ) {
    rec.routed = true;
    routIds = aliveIds;
    routed = true;
    events.push({ kind: "assaultRout", campId: input.campId });
  }

  return { record: rec, created, events, spawns, routIds, routed };
}

// —— 阶段 D：每寨驻一名将军（150 血、名「将军」、高伤；半血召 2 亲卫；每两刀一次红光横斩） ——

export const GENERAL_ID_SUFFIX = "-g0";
export const GENERAL_KIND: AssaultEnemyKind = "saber-bandit";
export const GENERAL_NAME = "将军";
export const GENERAL_HP = 150;
export const GENERAL_DX = 0.5;
export const GENERAL_DZ = 2.6;
export const GENERAL_AGGRO_EXTRA = 12;
export const GENERAL_LEASH_EXTRA = 4;
export const GENERAL_DAMAGE_SCALE_FULL = 0.5;
export const GENERAL_DAMAGE_SCALE_BASE = 0.4;

export function generalSpawn(campId: string, campRadius: number, full: boolean): AssaultSpawn {
  return {
    id: `${campId}${GENERAL_ID_SUFFIX}`,
    kind: GENERAL_KIND,
    name: GENERAL_NAME,
    weapon: "sword",
    dx: GENERAL_DX,
    dz: GENERAL_DZ,
    hp: GENERAL_HP,
    damageScale: full ? GENERAL_DAMAGE_SCALE_FULL : GENERAL_DAMAGE_SCALE_BASE,
    aggro: campRadius + GENERAL_AGGRO_EXTRA,
    leash: campRadius + GENERAL_LEASH_EXTRA,
  };
}

/** 将军半血（hp ≤ 60）且本寨还没召过亲卫 → 召 2 名亲卫（每寨一次）。 */
export const GENERAL_GUARD_TRIGGER_HP = 60;
export const GENERAL_GUARD_HP = 70;
export const GENERAL_GUARD_COUNT = 2;
export const GENERAL_GUARD_DX = 1.3;
export const GENERAL_GUARD_DZ = 1.2;
export const GENERAL_GUARD_AGGRO = 30;
export const GENERAL_GUARD_LEASH = 20;
export const GENERAL_GUARD_NAME = "亲卫";

export function generalGuardSpawnCondition(hp: number, summoned: boolean): boolean {
  return hp <= GENERAL_GUARD_TRIGGER_HP && !summoned;
}

/** 亲卫编组：`${cid}-g1` 盾匪（+1.3, +1.2）、`${cid}-g2` 刀匪（-1.3, +1.2），均 70 血、名「亲卫」。 */
export function generalGuardSpawns(campId: string, full: boolean): readonly AssaultSpawn[] {
  const damageScale = assaultDamageScale(full);
  return [
    {
      id: `${campId}-g1`,
      kind: "shield-bandit",
      name: GENERAL_GUARD_NAME,
      weapon: "sword",
      dx: GENERAL_GUARD_DX,
      dz: GENERAL_GUARD_DZ,
      hp: GENERAL_GUARD_HP,
      damageScale,
      aggro: GENERAL_GUARD_AGGRO,
      leash: GENERAL_GUARD_LEASH,
    },
    {
      id: `${campId}-g2`,
      kind: "saber-bandit",
      name: GENERAL_GUARD_NAME,
      weapon: "sword",
      dx: -GENERAL_GUARD_DX,
      dz: GENERAL_GUARD_DZ,
      hp: GENERAL_GUARD_HP,
      damageScale,
      aggro: GENERAL_GUARD_AGGRO,
      leash: GENERAL_GUARD_LEASH,
    },
  ];
}

/** 将军红光横斩：距离 < 4.2 且每隔一刀（attackSeq % 2 === 0）。 */
export const GENERAL_RED_SLASH_RANGE = 4.2;
export const GENERAL_RED_SLASH_EVERY = 2;
export const GENERAL_RED_SLASH_KIND = "red";

export function generalRedSlashWanted(attackSeq: number, distance: number): boolean {
  return distance < GENERAL_RED_SLASH_RANGE && attackSeq % GENERAL_RED_SLASH_EVERY === 0;
}

// —— 阶段 E：Boss 三阶段（66% → 唤 2 弓手压阵；33% → 死战：冷却 ×0.55、每 2 刀一次红光） ——

export const BOSS_PHASE_INITIAL = 1;
/** frac > 0.66 → 1；frac > 0.33 → 2；否则 3。 */
export const BOSS_PHASE2_FRAC = 0.66;
export const BOSS_PHASE3_FRAC = 0.33;
export const BOSS_ARCHER_COUNT = 2;
export const BOSS_ARCHER_HP = 60;
export const BOSS_ARCHER_DX = 2.2;
export const BOSS_ARCHER_DZ = 1.5;
export const BOSS_ARCHER_AGGRO = 34;
export const BOSS_ARCHER_LEASH = 24;
export const BOSS_ARCHER_NAME = "弓手";
export const BOSS_ARCHER_IDS = ["summit-b0", "summit-b1"] as const;
export const BOSS_PHASE3_COOLDOWN_SCALE = 0.55;
export const BOSS_RED_SLASH_RANGE = 4.2;
export const BOSS_RED_EVERY_DEFAULT = 3;
export const BOSS_RED_EVERY_PHASE3 = 2;
export const BOSS_RED_SLASH_KIND = "red";

export type BossPhase = 1 | 2 | 3;

export function bossPhaseFor(hp: number, maxHp: number): BossPhase {
  const frac = maxHp > 0 ? hp / maxHp : 1;
  return frac > BOSS_PHASE2_FRAC ? 1 : frac > BOSS_PHASE3_FRAC ? 2 : 3;
}

/** 压阵弓手：`summit-b0`（+2.2, +1.5）与 `summit-b1`（-2.2, +1.5），各 60 血、名「弓手」。 */
export function bossArcherSpawns(full: boolean): readonly AssaultSpawn[] {
  const damageScale = assaultDamageScale(full);
  return BOSS_ARCHER_IDS.map((id, k) => ({
    id,
    kind: "archer" as const,
    name: BOSS_ARCHER_NAME,
    weapon: "bow" as const,
    dx: k === 0 ? BOSS_ARCHER_DX : -BOSS_ARCHER_DX,
    dz: BOSS_ARCHER_DZ,
    hp: BOSS_ARCHER_HP,
    damageScale,
    aggro: BOSS_ARCHER_AGGRO,
    leash: BOSS_ARCHER_LEASH,
  }));
}

/** 三阶段死战：冷却 ×0.55（其余阶段 ×1）。 */
export function bossCooldownScale(phase: number): number {
  return phase >= 3 ? BOSS_PHASE3_COOLDOWN_SCALE : 1;
}

/** Boss 红光：距离 < 4.2；三阶段每 2 刀一次，之前每 3 刀一次。 */
export function bossRedSlashWanted(phase: number, attackSeq: number, distance: number): boolean {
  if (distance >= BOSS_RED_SLASH_RANGE) return false;
  return phase >= 3 ? attackSeq % BOSS_RED_EVERY_PHASE3 === 0 : attackSeq % BOSS_RED_EVERY_DEFAULT === 0;
}

export type BossTickInput = Readonly<{
  phase: number;
  hp: number;
  maxHp: number;
  archersSpawned: boolean;
  full: boolean;
}>;

export type BossTickResult = Readonly<{
  phase: number;
  /** 本帧阶段跃迁到的新阶段（发 bossPhase 事件）；无跃迁为 null。 */
  advancedTo: number | null;
  archersSpawned: boolean;
  spawns: readonly AssaultSpawn[];
}>;

/** Boss 阶段推进：只升不降；首次进入 ≥2 阶段时生成压阵弓手（只生成一次，即使 1 → 3 跳级）。 */
export function bossTick(input: BossTickInput): BossTickResult {
  const want = bossPhaseFor(input.hp, input.maxHp);
  if (want <= input.phase) {
    return { phase: input.phase, advancedTo: null, archersSpawned: input.archersSpawned, spawns: [] };
  }
  let archersSpawned = input.archersSpawned;
  let spawns: readonly AssaultSpawn[] = [];
  if (want >= 2 && !archersSpawned) {
    archersSpawned = true;
    spawns = bossArcherSpawns(input.full);
  }
  return { phase: want, advancedTo: want, archersSpawned, spawns };
}

// —— 阶段 C：攻坚义军（8 人：4 刀勇 + 2 枪勇 + 1 弓勇 + 1 旗手） ——

export const ALLY_ID_PREFIX = "ally-";
export const ALLY_COUNT = 8;

export type AllyDef = Readonly<{
  id: string;
  name: string;
  weapon: AssaultWeapon;
  kind: AssaultEnemyKind;
  hp: number;
}>;

export const ALLY_DEFS: readonly AllyDef[] = [
  { id: "ally-0", name: "刀勇", weapon: "sword", kind: "saber-bandit", hp: 90 },
  { id: "ally-1", name: "刀勇", weapon: "sword", kind: "saber-bandit", hp: 90 },
  { id: "ally-2", name: "刀勇", weapon: "sword", kind: "saber-bandit", hp: 90 },
  { id: "ally-3", name: "刀勇", weapon: "sword", kind: "saber-bandit", hp: 90 },
  { id: "ally-4", name: "枪勇", weapon: "spear", kind: "spear-guard", hp: 80 },
  { id: "ally-5", name: "枪勇", weapon: "spear", kind: "spear-guard", hp: 80 },
  { id: "ally-6", name: "弓勇", weapon: "bow", kind: "archer", hp: 65 },
  { id: "ally-7", name: "旗手", weapon: "sword", kind: "saber-bandit", hp: 70 },
];

/** 义军出生阵型（两排四列，站在玩家身后）：col = (k % 4) − 1.5，row = floor(k / 4)。 */
export const ALLY_COLS_PER_ROW = 4;
export const ALLY_COL_SPACING = 1.45;
export const ALLY_COL_CENTER = 1.5;
export const ALLY_COL_OFFSET = 0.8;
export const ALLY_ROW_FIRST_BACK = 2.2;
export const ALLY_ROW_SPACING = 1.5;

export function allyFormationPoint(k: number, playerX: number, playerZ: number): { x: number; z: number } {
  const col = (k % ALLY_COLS_PER_ROW) - ALLY_COL_CENTER;
  const row = Math.floor(k / ALLY_COLS_PER_ROW);
  return {
    x: playerX + col * ALLY_COL_SPACING - ALLY_COL_OFFSET,
    z: playerZ - ALLY_ROW_FIRST_BACK - row * ALLY_ROW_SPACING,
  };
}

/** 重生后义军在检查点旁重整的站位（按 enemies 中的 ally 顺序编号 ak）。 */
export const ALLY_RESPAWN_SIDE = 1.5;
export const ALLY_RESPAWN_BACK = 1.5;
export const ALLY_RESPAWN_SPACING = 0.9;

export function allyRespawnPoint(index: number, x: number, z: number): { x: number; z: number } {
  return {
    x: x + (index === 1 ? ALLY_RESPAWN_SIDE : -ALLY_RESPAWN_SIDE),
    z: z - ALLY_RESPAWN_BACK - index * ALLY_RESPAWN_SPACING,
  };
}

// —— 义军指令与决策（follow / charge / hold / focus） ——

export const ALLY_NEAREST_SENTINEL = 9999;
/** 非集火时只打 42 m 内最近的敌兵，超出视为无目标。 */
export const ALLY_NEAREST_RANGE = 42;
/** 随行：敌兵进入 7.5 m 才脱离玩家上去接敌。 */
export const ALLY_FOLLOW_ENGAGE_RANGE = 7.5;
/** 无接敌目标时，离玩家超过 4.2 m 就跑回去跟队，否则原地待命。 */
export const ALLY_FOLLOW_PLAYER_RANGE = 4.2;
/** 结阵：原地不动，只打「近战距离 + 0.2 m」内的目标。 */
export const ALLY_HOLD_REACH_BONUS = 0.2;
/** 非接敌移动的停步距离（0.5 m）。 */
export const ALLY_STOP_RANGE = 0.5;
/** 接敌时走到「近战距离 × 0.75」就停。 */
export const ALLY_ENGAGE_STOP_FACTOR = 0.75;
/** 出手判定：目标在「近战距离 + 0.15 m」内。 */
export const ALLY_STRIKE_REACH_BONUS = 0.15;
/** 义军推进速度（stepBody forward 0.62）。 */
export const ALLY_MOVE_FORWARD = 0.62;

export type AllyEnemyView = Readonly<{
  id: string;
  team: string;
  dead: boolean;
  x: number;
  y: number;
  z: number;
}>;

export type AllyDecisionInput = Readonly<{
  order: string;
  focusId: string | null;
  ally: Readonly<{ x: number; y: number; z: number; weapon: AssaultWeapon }>;
  player: Readonly<{ x: number; y: number; z: number }>;
  enemies: readonly AllyEnemyView[];
}>;

export type AllyDecision = Readonly<{
  targetId: string | null;
  /** 是否要 stepBody 移动（移动目标为 moveX/moveZ，朝向为 yaw）。 */
  move: boolean;
  moveX: number;
  moveZ: number;
  yaw: number | null;
  /** 是否把目标当作接敌对象（决定停步阈值与出手）。 */
  engage: boolean;
  /** 目标在出手距离内（近战距离 + 0.15）时为 true，此时 strikeYaw 非空。 */
  inStrikeRange: boolean;
  strikeYaw: number | null;
}>;

/**
 * 选目标：集火指令且集火目标存活（team=bandit）时直接锁定它；
 * 否则选最近的存活敌兵（严格小于，先到先得），超过 42 m 视为无目标。
 */
export function allyTarget(
  order: string,
  focusId: string | null,
  ally: Readonly<{ x: number; z: number }>,
  enemies: readonly AllyEnemyView[],
): AllyEnemyView | null {
  if (order === "focus" && focusId) {
    const f = enemies.find((e) => e.id === focusId && e.team === "bandit" && !e.dead);
    if (f) return f;
  }
  let best = ALLY_NEAREST_SENTINEL;
  let target: AllyEnemyView | null = null;
  for (const e of enemies) {
    if (e.team !== "bandit" || e.dead) continue;
    const d = Math.hypot(e.x - ally.x, e.z - ally.z);
    if (d < best) {
      best = d;
      target = e;
    }
  }
  if (best > ALLY_NEAREST_RANGE) target = null;
  return target;
}

/**
 * 单个义军每帧的纯决策：选目标 → 按指令定移动目标与是否接敌 → 决定走/停/出手。
 * 与原 world.ts 内联分支逐条对应（包括结阵/随行/突击/集火的阈值与顺序）。
 */
export function allyDecision(input: AllyDecisionInput): AllyDecision {
  const { ally, player, enemies } = input;
  const target = allyTarget(input.order, input.focusId, ally, enemies);
  const pd = Math.hypot(player.x - ally.x, player.z - ally.z);
  let goX = player.x;
  let goZ = player.z;
  let engage = false;

  if (input.order === "hold") {
    engage = !!target
      && Math.hypot(target.x - ally.x, target.z - ally.z) <= meleeReach(ally.weapon, target.y - ally.y) + ALLY_HOLD_REACH_BONUS;
    goX = ally.x;
    goZ = ally.z;
  } else if (input.order === "follow") {
    if (target && Math.hypot(target.x - ally.x, target.z - ally.z) < ALLY_FOLLOW_ENGAGE_RANGE) {
      goX = target.x;
      goZ = target.z;
      engage = true;
    } else if (pd > ALLY_FOLLOW_PLAYER_RANGE) {
      goX = player.x;
      goZ = player.z;
    } else {
      goX = ally.x;
      goZ = ally.z;
    }
  } else if (target) {
    goX = target.x;
    goZ = target.z;
    engage = true;
  } else if (pd > ALLY_FOLLOW_PLAYER_RANGE) {
    goX = player.x;
    goZ = player.z;
  } else {
    goX = ally.x;
    goZ = ally.z;
  }

  const dx = goX - ally.x;
  const dz = goZ - ally.z;
  const dist = Math.hypot(dx, dz);
  const stopRange = target && engage
    ? meleeReach(ally.weapon, target.y - ally.y) * ALLY_ENGAGE_STOP_FACTOR
    : ALLY_STOP_RANGE;
  const move = dist > stopRange;
  const yaw = move ? Math.atan2(dx, dz) : null;

  let inStrikeRange = false;
  let strikeYaw: number | null = null;
  if (target && engage) {
    const tdx = target.x - ally.x;
    const tdz = target.z - ally.z;
    const td = Math.hypot(tdx, tdz);
    if (td <= meleeReach(ally.weapon, target.y - ally.y) + ALLY_STRIKE_REACH_BONUS) {
      inStrikeRange = true;
      strikeYaw = Math.atan2(tdx, tdz);
    }
  }

  return {
    targetId: target ? target.id : null,
    move,
    moveX: goX,
    moveZ: goZ,
    yaw,
    engage,
    inStrikeRange,
    strikeYaw,
  };
}

// —— 义军倒地 / 拉起 ——

/** 倒地计时 20 s；玩家在 1.7 m 内才扣计时；归零后以 50% 气血起身。 */
export const ALLY_DOWN_SECONDS = 20;
export const ALLY_REVIVE_RANGE = 1.7;
export const ALLY_REVIVE_HP_FRACTION = 0.5;

export type AllyDownInput = Readonly<{
  hp: number;
  maxHp: number;
  /** 当前倒地剩余秒数（未倒地传 undefined）。 */
  down: number | undefined;
  /** 与玩家的水平距离。 */
  distanceToPlayer: number;
  dt: number;
}>;

export type AllyDownResult = Readonly<{
  /** 下帧的倒地计时；undefined 表示未倒地（含刚被拉起）。 */
  down: number | undefined;
  revived: boolean;
  /** 被拉起时的气血（Math.round(maxHp × 0.5)）；未拉起时原样返回输入气血。 */
  revivedHp: number;
}>;

export function allyDownTick(input: AllyDownInput): AllyDownResult {
  if (input.hp > 0 && input.down === undefined) {
    return { down: undefined, revived: false, revivedHp: input.hp };
  }
  let down = input.down ?? ALLY_DOWN_SECONDS;
  if (input.distanceToPlayer < ALLY_REVIVE_RANGE) {
    down -= input.dt;
    if (down <= 0) {
      return {
        down: undefined,
        revived: true,
        revivedHp: Math.round(input.maxHp * ALLY_REVIVE_HP_FRACTION),
      };
    }
  }
  return { down, revived: false, revivedHp: input.hp };
}

// —— 与战争模式的编制联动 ——

/**
 * 攻坚模式隐含战时编制：fillEnemies 增派 WAR_SPECS 的条件是 war || assault。
 * 抽成函数只为一处口径、可测试，不改变数值。
 */
export function warGarrisonActive(warEnabled: boolean, assaultEnabled: boolean): boolean {
  return warEnabled || assaultEnabled;
}
