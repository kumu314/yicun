// 山地模式的世界状态：据点、敌人编组、存档、死亡重生。
//
// 关卡不再「切场景」：整座山是一个坐标系，玩家走到哪、打到哪。
// 六个据点沿上山路布置，清掉一个就地存档；死亡从最后一个已清据点重来。
//
// 存档只写 localStorage：原型阶段不动后端，也不碰仓库里的回放/契约。

import type { WeaponId } from "../../contracts/v2/realtime.ts";
import {
  angleGap,
  makeFighter,
  meleeReach,
  pickTarget,
  launchArrow,
  SLIP_ARC,
  SLIP_EXPOSED_SEC,
  SLIP_LEN,
  SLIP_MOVE_MIN,
  SLIP_MOVE_SEC,
  SLIP_RANGE_MAX,
  SLIP_RANGE_MIN,
  SLIP_SPEED,
  V2_ARROW_HEAVY_SCALE,
  slipOffset,
  slipReadiness,
  stepArrows,
  stepFighter,
  startAttack,
  startRoll,
  tryExecute,
  updateAI,
  type Arrow,
  type CombatEvent,
  type CombatWorld,
  type Fighter,
  type ReservedSpot,
} from "./combat.ts";
import { hashSeed } from "./rng.ts";
import { weapons } from "../engine/weapons.ts";
import {
  beginAttack,
  canStartAttack,
  createDirector,
  resetDirector,
  snapshotDirector,
  tickDirector,
  updateRing,
  type Director,
  type DirectorView,
} from "./director.ts";
import { makeBody, stepBody, MAX_STAMINA } from "./physics.ts";
import { FRAGMENTS } from "./story.ts";
import { diagnoseDeath, type DeathLessonId, type FatalEvidence } from "./lessons.ts";
import { WEAPON_MOVES } from "./moves.ts";
import { flags } from "./features.ts";
import {
  BASE_QUIVER,
  QUIVER_REGEN_PER_SEC,
  SECRETS,
  SHRINE_STAT_CODE,
  isShrineStat,
  sanitizeHidden,
  sanitizeShrine,
  secretById,
  shrineBonuses,
  type RelicKind,
  type ShrineStat,
} from "./secrets.ts";
import { SUMMIT_OUTPOST, outpostBlocksSegment, type Outpost } from "./outpost.ts";
import { scatterProps, type Scatter } from "./scatter.ts";
import {
  heightAt,
  inWater,
  LAKE,
  raycastTerrain,
  slopeAt,
  START,
  walkableAt,
  waterDepthAt,
  WORLD_HALF,
} from "./terrain.ts";

export const SAVE_KEY = "yicun.mountain.save.v3";
export const SAVE_KEY_V2 = "yicun.mountain.save.v2";
const SAVE_VERSION = 3;
export const ENDINGS = ["give", "burn", "read"] as const;
export type Ending = (typeof ENDINGS)[number];

export type EnemyKind = "spear-guard" | "saber-bandit" | "archer" | "shield-bandit" | "swift-bandit" | "gong-ringer" | "posted-archer";

/** WP3：寨门打开的方式——破门闩 / 破锣 / 侧路潜入 / 清光守军后自行开门。 */
export type GateReason = "bar" | "gong" | "stealth" | "cleared";

export type SiegeGateView = Readonly<{
  campId: "stockade";
  x: number;
  z: number;
  halfWidth: number;
  hp: number;
  maxHp: number;
  barBroken: boolean;
  open: boolean;
  openReason: GateReason | null;
  openAt: number | null;
}>;

export type SiegeReinforceView = Readonly<{
  campId: "stockade" | "summit";
  state: "idle" | "pending" | "arrived" | "cancelled";
  remaining: number;
  delay: number;
  count: number;
  arrived: number;
}>;

/** WP3/WP4 只读快照：寨门/门闩、锣手读条、援兵、侧路潜行与逃散计数（探针与测试用）。 */
export type SiegeView = Readonly<{
  enabled: boolean;
  gate: SiegeGateView;
  ringer: Readonly<{ id: string; alive: boolean; channel: number; ringDelay: number }> | null;
  reinforcements: readonly SiegeReinforceView[];
  stealth: Readonly<{
    xMin: number;
    zMin: number;
    zMax: number;
    zoneX: number;
    zoneZ: number;
    zoneR: number;
    hidden: boolean;
    hintShown: boolean;
  }>;
  flee: Readonly<{ fleeing: number; despawned: number }>;
  /** 寨门 PROBE：门楼高处弓手的只读快照（默认关为 null）。 */
  posted: Readonly<{ id: string; alive: boolean; hp: number; x: number; y: number; z: number; shots: number }> | null;
}>;

/** 寨门门闩耐久与伤害：轻击 4 下、重击 2 下破闩。 */
export const SIEGE_BAR_MAX_HP = 80;
export const SIEGE_BAR_LIGHT = 20;
export const SIEGE_BAR_HEAVY = 45;
/** 锣手读条：3.2 s 内杀死/射伤锣手或射落铜锣都能打断（留出两箭/两刀的补刀窗口）。 */
export const SIEGE_RING_DELAY = 3.2;
/** 锣响后援兵到场时间与人数；锣破即取消未到场的援兵。 */
export const SIEGE_REINFORCE_DELAY = 7;
export const SIEGE_REINFORCE_COUNT = 2;
/** 清寨后逃散敌跑多远/多久消失。 */
export const SIEGE_FLEE_SECONDS = 5;
export const SIEGE_GATE_HALF_WIDTH = 2.1;

export type EnemySpec = Readonly<{
  kind: EnemyKind;
  dx: number;
  dz: number;
  hp?: number;
  boss?: boolean;
}>;

export type Camp = {
  id: string;
  name: string;
  story: string;
  x: number;
  z: number;
  radius: number;
  enemies: readonly EnemySpec[];
  cleared: boolean;
};

export const CAMPS: readonly Omit<Camp, "cleared">[] = [
  {
    id: "foothill",
    name: "山脚哨卡",
    story: "两个刀匪把着上山的唯一路口。",
    x: 0, z: 156, radius: 16,
    enemies: [
      { kind: "saber-bandit", dx: 2.4, dz: 1.6 },
      { kind: "saber-bandit", dx: -2.6, dz: -1.2 },
    ],
  },
  {
    id: "pine-ambush",
    name: "松林伏击",
    story: "松林里埋了绊索，弓手藏在坡上。",
    x: 24, z: 84, radius: 19,
    enemies: [
      { kind: "spear-guard", dx: 3.5, dz: 0.5 },
      { kind: "spear-guard", dx: -3.2, dz: 2.4 },
      { kind: "archer", dx: 1.2, dz: -4.2, hp: 70 },
    ],
  },
  {
    id: "creek-ford",
    name: "溪谷渡口",
    story: "过溪只有一条石梁，对岸有人守着。",
    x: -12, z: 2, radius: 19,
    enemies: [
      { kind: "archer", dx: 3.8, dz: -2.4, hp: 70 },
      { kind: "saber-bandit", dx: -2.2, dz: 2.2 },
      { kind: "saber-bandit", dx: -4.4, dz: -2.6 },
    ],
  },
  {
    id: "cliff-pass",
    name: "断崖隘口",
    story: "风从崖口灌上来，枪手占了上坡。",
    x: -32, z: -42, radius: 20,
    enemies: [
      { kind: "spear-guard", dx: 2.8, dz: -1.4 },
      { kind: "spear-guard", dx: -2.4, dz: 2.6 },
      { kind: "saber-bandit", dx: 4.6, dz: 3.2 },
    ],
  },
  {
    id: "stockade",
    name: "寨门",
    story: "木栅拦住了最后一段路，三个匪徒轮班。",
    x: 18, z: -92, radius: 22,
    enemies: [
      { kind: "spear-guard", dx: 3.2, dz: 2.2, hp: 100 },
      { kind: "saber-bandit", dx: -3.4, dz: 1.4, hp: 100 },
      { kind: "archer", dx: 1.4, dz: -4.4, hp: 70 },
    ],
  },
  {
    id: "summit",
    name: "山顶寨",
    story: "匪首在山顶等着，最后一战没有退路。",
    x: 0, z: -148, radius: 32,
    enemies: [
      // 最后一战是决斗：匪首一人守顶，弓手在寨墙上放冷箭。
      { kind: "spear-guard", dx: 0.4, dz: -1.4, hp: 160, boss: true },
      { kind: "archer", dx: 3.6, dz: -7.2, hp: 60 },
    ],
  },
];

/**
 * WP6 敌人变体（默认关，?flags=enemies / ?wp6=1 开启）：
 *   溪谷渡口把一名刀匪换成盾匪（正面挡轻击，重击/绕后/鞭扫破防）；
 *   断崖隘口把一名刀匪换成快刀手（连斩，弹反/翻滚应对）。
 * 只换种类、不改人数；关闭时 CAMPS 原样生效（16 人、六据点、既有探针基线不变）。
 */
const WP6_VARIANTS: Readonly<Record<string, Readonly<Record<number, EnemySpec>>>> = {
  "creek-ford": { 1: { kind: "shield-bandit", dx: -2.2, dz: 2.2, hp: 110 } },
  "cliff-pass": { 2: { kind: "swift-bandit", dx: 4.6, dz: 3.2, hp: 85 } },
};

export function campEnemies(camp: Pick<Camp, "id" | "enemies">, enemiesEnabled: boolean): readonly EnemySpec[] {
  if (!enemiesEnabled) return camp.enemies;
  const swap = WP6_VARIANTS[camp.id];
  if (!swap) return camp.enemies;
  return camp.enemies.map((spec, index) => swap[index] ?? spec);
}

export type Control = Readonly<{
  forward: number;
  right: number;
  sprint: boolean;
  jump: boolean;
  climb: boolean;
  attack: boolean;
  /** 长按蓄力：≥0.35 s 后由主循环置 true，出重击。 */
  heavy?: boolean;
  /** 翻滚（方向取 aimYaw）。 */
  roll?: boolean;
  /** 由输入事件时间戳算出的按住守时长（秒），用于完美弹反窗口。 */
  guardAge?: number;
  guard: boolean;
  aimYaw: number;
  weapon: WeaponId | null;
}>;

export type WorldEvent =
  | CombatEvent
  | Readonly<{ kind: "camp"; camp: Camp; state: "engaged" | "cleared" }>
  | Readonly<{ kind: "died" }>
  | Readonly<{ kind: "respawn" }>
  | Readonly<{ kind: "saved"; at: number }>
  | Readonly<{ kind: "message"; text: string }>
  | Readonly<{ kind: "fragment"; id: string; title: string; text: string }>
  | Readonly<{ kind: "gong"; campId: string; state: GongState }>
  | Readonly<{ kind: "gongChannel"; campId: "stockade"; id: string; seconds: number }>
  | Readonly<{ kind: "gongDefused"; campId: "stockade" }>
  | Readonly<{ kind: "gate"; campId: "stockade"; reason: GateReason }>
  | Readonly<{ kind: "bar"; campId: "stockade"; hp: number; maxHp: number }>
  | Readonly<{ kind: "reinforce"; campId: string; count: number }>
  | Readonly<{ kind: "assaultRally"; campId: string; count: number }>
  | Readonly<{ kind: "assaultRout"; campId: string }>
  | Readonly<{ kind: "assaultAmbush"; campId: string; variant: string; count: number }>
  | Readonly<{ kind: "assaultGeneralDown"; campId: string }>
  | Readonly<{ kind: "bossPhase"; phase: number }>
  | Readonly<{ kind: "sidepath" }>
  | Readonly<{ kind: "deathLesson"; lessonId: DeathLessonId }>
  | Readonly<{ kind: "weapon"; weapon: WeaponId }>
  | Readonly<{ kind: "relic"; id: string; name: string; relicKind: RelicKind; lines: readonly string[] }>
  | Readonly<{ kind: "shrine"; id: string; name: string; first: boolean; pending: boolean }>;

export type GongState = "silent" | "alerted" | "broken";
export type Gong = { campId: string; x: number; y: number; z: number; r: number; state: GongState };

export type SaveData = Readonly<{
  version: number;
  x: number;
  z: number;
  hp: number;
  weapon: WeaponId;
  cleared: readonly string[];
  checkpoint: Readonly<{ x: number; z: number }>;
  playSeconds: number;
  /** v3：六片路引、碑文/遗物、隐藏点、神龛升级、结局。 */
  fragments: readonly string[];
  notes: readonly string[];
  hidden: readonly string[];
  shrine: Readonly<Record<string, number>>;
  ending: Ending | null;
  /** learning（v3 加法字段）：已展示过的寨志/心得 id；Wave 1 只建字段不写入。 */
  learned: readonly string[];
}>;

export type World = Readonly<{
  player: Fighter;
  enemies: Fighter[];
  /** 山脚寨门外的练习木人：可反复打，不计入据点清剿与存档。 */
  training: Fighter | null;
  arrows: Arrow[];
  camps: Camp[];
  scatter: Scatter;
  world: CombatWorld;
  time: number;
  checkpoint: Readonly<{ x: number; z: number }>;
  weapon: WeaponId;
  /** 当前已进入战斗的据点（用于顶部横幅与音乐）。 */
  engaged: Camp | null;
  lastEventText: string;
  fragments: readonly string[];
  notes: readonly string[];
  hidden: readonly string[];
  shrine: Readonly<Record<string, number>>;
  ending: Ending | null;
  gongs: readonly Gong[];
  /** WP5：隐藏点/神龛玩法（feature flag）；关时 update 不触发发现也不改检查点。 */
  secretsEnabled: boolean;
  /** WP6：盾匪/快刀手与群战导演（feature flag）；关时编组/行为与旧版一致。 */
  enemiesEnabled: boolean;
  /** WP3/WP4：寨门门闩/侧路/锣手/援兵/逃散（feature flag）；关时寨门、铜锣、清寨与旧版一致。 */
  siegeEnabled: boolean;
  /** tempo：读枪·滑步（Wave 1）；关时判定/表现与旧版一致。 */
  tempoEnabled: boolean;
  /** learning：死亡余韵复盘（Wave 1）；关时不发 deathLesson、不显示复盘。 */
  learningEnabled: boolean;
  /** slope：T2 坡地失衡；关时枪的扇面半角不按坡度收窄、HUD 不显示「坡」小标。 */
  slopeEnabled: boolean;
  /** full：v2 战斗重制（四兵器独有动词、玩家受击断招、敌人收招更短、导演 3 人 / 0.45 s、伤害系数上调）。 */
  fullEnabled: boolean;
  /** war：战争模式——六寨按战时编制增派守军（每寨 +4 人混编），全山成为会战战场。 */
  warEnabled: boolean;
  /** assault：攻坚模式——据点守军士气、一次援兵回扑后回头反打、再次跌破则溃退。 */
  assaultEnabled: boolean;
  assaultState: Readonly<{
    engaged: string | null;
    camps: Readonly<Record<string, { initial: number; rallied: boolean; routed: boolean; morale: number; ambush: string | null; ambushDone: boolean; generalDead: boolean }>>;
    order: string;
    focus: string | null;
    allies: readonly { id: string; name: string; hp: number; maxHp: number; x: number; z: number; down: number }[];
  }>;
  setAssaultOrder(order: string): void;
  focusAssault(id: string | null): void;
  bossPhase: number;
  /** 已展示/学过的 id（取档恢复；Wave 1 恒为空）。 */
  learned: readonly string[];
  /** 群战导演只读快照：当前占名额者、上次起手时刻、环位（探针/测试用）。 */
  director: DirectorView;
  /** 寨门/铜锣/援兵只读快照（探针/测试用）。 */
  siege: SiegeView;
  setEnemiesEnabled(on: boolean): void;
  setSiegeEnabled(on: boolean): void;
  setTempoEnabled(on: boolean): void;
  setLearningEnabled(on: boolean): void;
  setSlopeEnabled(on: boolean): void;
  setFullEnabled(on: boolean): void;
  setWarEnabled(on: boolean): void;
  setAssaultEnabled(on: boolean): void;
  /** 玩家箭袋：当前可发箭数与上限（神龛「箭袋」升级抬高上限）。 */
  quiver: Readonly<{ count: number; cap: number }>;
  update(dt: number, control: Control): WorldEvent[];
  setSecretsEnabled(on: boolean): void;
  /** 神龛一次性升级：仅已到过且未选过的神龛；stat 只能是 hp/stamina/quiver。 */
  upgradeShrine(id: string, stat: ShrineStat): boolean;
  setWeapon(weapon: WeaponId): void;
  /** 轻松模式：受伤降低、检查点更密（不改弹反窗口，窗口由 main 按设备设置）。 */
  setEasy(on: boolean): void;
  easy: boolean;
  /** 路引：每个据点清/过时调用；已拿过返回 false。 */
  awardFragment(id: string): boolean;
  /** 三结局：写入存档；未知结局返回 false。 */
  setEnding(ending: Ending): boolean;
  /** 铜锣：响一次/射落；返回是否改变状态。 */
  ringGong(campId: string): boolean;
  strikeGong(campId: string): boolean;
  save(): boolean;
  respawn(): void;
  reset(): void;
}>;

type TerrainGate = Readonly<{
  blocked(x: number, z: number, radius: number): boolean;
  blocksSight(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean;
}>;

function makeWorldTerrain(scatter: Scatter, outpost: Outpost, gate?: TerrainGate): CombatWorld {
  return {
    heightAt,
    slopeAt,
    walkableAt,
    waterDepthAt,
    waterLevel: LAKE.level,
    // 树石与寨墙都要挡人：两边的碰撞是同一份数据生成出来的。寨门（siege）关着时也挡人。
    blockedAt: (x, z, radius) => scatter.blockedAt(x, z, radius) || outpost.blockedAt(x, z, radius) || !!gate?.blocked(x, z, radius),
    bounds: { minX: -WORLD_HALF + 6, maxX: WORLD_HALF - 6, minZ: -WORLD_HALF + 6, maxZ: WORLD_HALF - 6 },
    blocksSight(ax, ay, az, bx, by, bz) {
      // 山脊挡刀/挡箭，寨墙与厅堂的木石也挡；门洞按真实几何留空（寨门关着时门板挡低处箭矢，锣位仍可射）。
      return raycastTerrain(ax, ay, az, bx, by, bz) !== null
        || outpostBlocksSegment(outpost, ax, ay, az, bx, by, bz)
        || !!gate?.blocksSight(ax, ay, az, bx, by, bz);
    },
  };
}

function spawnPoint(camp: Omit<Camp, "cleared">, spec: EnemySpec, outpost: Outpost) {
  const baseX = camp.x + spec.dx;
  const baseZ = camp.z + spec.dz;
  const candidates = [
    [baseX, baseZ],
    [baseX + 2, baseZ],
    [baseX - 2, baseZ],
    [baseX, baseZ + 2],
    [baseX, baseZ - 2],
    [baseX + 3, baseZ + 2],
    [baseX - 3, baseZ - 2],
  ];
  for (const [x, z] of candidates) {
    if (Math.abs(x) > WORLD_HALF - 8 || Math.abs(z) > WORLD_HALF - 8) continue;
    // 别把人生在寨墙里或屋角上：出生就被自己的墙卡住，比不刷怪更糟。
    if (outpost.blockedAt(x, z, 0.42)) continue;
    if (walkableAt(x, z) && !inWater(x, z)) return { x, z, y: heightAt(x, z) };
  }
  return { x: baseX, z: baseZ, y: heightAt(baseX, baseZ) };
}

function weaponOf(kind: EnemySpec["kind"]): WeaponId {
  if (kind === "spear-guard") return "spear";
  if (kind === "archer" || kind === "posted-archer") return "bow";
  return "sword";
}

/** 名牌上的名字：匪首单独拎出来，别再和杂兵一样叫「枪手」。 */
function enemyName(spec: EnemySpec) {
  if (spec.boss) return "匪首";
  if (spec.kind === "archer") return "弓手";
  if (spec.kind === "spear-guard") return "枪手";
  if (spec.kind === "shield-bandit") return "盾匪";
  if (spec.kind === "swift-bandit") return "快刀手";
  if (spec.kind === "gong-ringer") return "锣手";
  if (spec.kind === "posted-archer") return "墙上弓手";
  return "刀匪";
}

/** WP3 锣手站位（相对寨门据点中心）：在门内一侧、铜锣正下方附近；出生前仍走 spawnPoint 的可走校验。 */
const RINGER_SPEC: EnemySpec = { kind: "gong-ringer", dx: 1.0, dz: 4.3, hp: 40 };

/** 寨门 PROBE：门楼高处弓手（PROBE 固定位，不追不退，只放冷箭）。 */
const POSTED_SPEC: EnemySpec = { kind: "posted-archer", dx: -1.45, dz: 5.85, hp: 60 };

function postedArcherPoint(camp: Pick<Camp, "x" | "z">) {
  const gx = camp.x;
  const gz = camp.z + 6.2;
  const top = Math.max(heightAt(gx - 2.1, gz), heightAt(gx + 2.1, gz)) + 3.55;
  return { x: camp.x + POSTED_SPEC.dx, z: camp.z + POSTED_SPEC.dz, y: top + 0.15 };
}

/** WP3 援兵到场位置（相对据点中心）与兵种：从上山方向赶到，锣破即取消。 */
const REINFORCE_SPOTS: Readonly<Record<"stockade" | "summit", readonly { dx: number; dz: number; kind: EnemyKind; hp: number }[]>> = {
  stockade: [
    { dx: 2, dz: 18, kind: "saber-bandit", hp: 90 },
    { dx: -2, dz: 14, kind: "saber-bandit", hp: 90 },
  ],
  summit: [
    { dx: 0, dz: 30, kind: "spear-guard", hp: 90 },
    { dx: 4, dz: 28, kind: "archer", hp: 60 },
  ],
};

/** 战争模式：每处未清据点额外增派的混编守军（四向散开，避免挤在同一点）。 */
const WAR_SPECS: readonly EnemySpec[] = [
  { kind: "saber-bandit", dx: -3.4, dz: 2.6, hp: 100 },
  { kind: "spear-guard", dx: 2.8, dz: 3.4, hp: 100 },
  { kind: "shield-bandit", dx: 3.8, dz: -2.2, hp: 110 },
  { kind: "archer", dx: -4.4, dz: -2.0, hp: 70 },
  { kind: "swift-bandit", dx: -2.8, dz: -3.4, hp: 80 },
];

/** 按据点编组（受 WP6 开关影响）填满敌人列表；createWorld / respawn / 运行时开关共用。 */
function fillEnemies(out: Fighter[], camps: readonly Camp[], outpost: Outpost, enemiesEnabled: boolean, siegeEnabled = false, v2 = false, war = false): void {
  // 攻坚义军（team=player）不随敌军重填清掉。
  const allies = out.filter((e) => e.team === "player" && e.id.startsWith("ally-"));
  out.length = 0;
  for (const a of allies) out.push(a);
  let seq = 0;
  for (const camp of camps) {
    if (camp.cleared) continue;
    const specs: EnemySpec[] = [...campEnemies(camp, enemiesEnabled)];
    // WP3：寨门多一名锣手；默认关时编组保持原样。
    if (siegeEnabled && camp.id === "stockade") specs.push(RINGER_SPEC, POSTED_SPEC);
    // 战争模式：每寨 +4 名混编守军。
    if (war && enemiesEnabled) specs.push(...WAR_SPECS);
    for (const spec of specs) {
      const posted = spec.kind === "posted-archer";
      const point = posted ? postedArcherPoint(camp) : spawnPoint(camp, spec, outpost);
      const ringer = spec.kind === "gong-ringer";
      const enemy = makeFighter({
        id: `${camp.id}-${seq++}`,
        kind: spec.kind,
        name: enemyName(spec),
        team: "bandit",
        x: point.x, z: point.z, y: point.y,
        weapon: weaponOf(spec.kind),
        hp: spec.hp ?? 100,
        boss: spec.boss,
        // v2：杂兵 0.34 → 0.42、首领 0.40 → 0.50；快刀手 1.1 与锣手 0.2 不动。
        damageScale: spec.boss ? (v2 ? 0.5 : 0.4) : spec.kind === "swift-bandit" ? 1.1 : ringer ? 0.2 : v2 ? 0.42 : 0.34,
        aggro: camp.radius + 10,
        // 追出据点 2 m 就回头：玩家退到圈外能脱战回血，而不是被一路追杀到山脚。
        leash: camp.radius + 2,
        posted,
      });
      enemy.home = { x: camp.x, z: camp.z };
      out.push(enemy);
    }
  }
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/** 去重且只留非空字符串（learned 等加法字段用；未知 id 在 Wave 1 不参与判定）。 */
function uniqueStrings(value: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const s of stringArray(value)) {
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

/** 纯迁移：v2 旧档补默认字段，v3 校验；未知/损坏返回 null。 */
export function migrateSave(raw: unknown): SaveData | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Record<string, unknown>;
  if (d.version !== 2 && d.version !== 3) return null;
  if (typeof d.x !== "number" || !Number.isFinite(d.x)) return null;
  if (typeof d.z !== "number" || !Number.isFinite(d.z)) return null;
  const cp = d.checkpoint as Record<string, unknown> | undefined;
  if (!cp || typeof cp.x !== "number" || typeof cp.z !== "number" || !Number.isFinite(cp.x) || !Number.isFinite(cp.z)) return null;
  const weapon = d.weapon;
  if (weapon !== "sword" && weapon !== "spear" && weapon !== "whip" && weapon !== "bow") return null;
  const shrine: Record<string, number> = {};
  if (d.shrine && typeof d.shrine === "object") {
    for (const [k, v] of Object.entries(d.shrine as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v)) shrine[k] = v;
    }
  }
  const ending = d.ending === "give" || d.ending === "burn" || d.ending === "read" ? d.ending : null;
  return {
    version: SAVE_VERSION,
    x: d.x,
    z: d.z,
    hp: typeof d.hp === "number" && Number.isFinite(d.hp) ? Math.max(0, d.hp) : 100,
    weapon,
    cleared: stringArray(d.cleared),
    checkpoint: { x: cp.x, z: cp.z },
    playSeconds: typeof d.playSeconds === "number" && Number.isFinite(d.playSeconds) ? d.playSeconds : 0,
    fragments: stringArray(d.fragments),
    notes: stringArray(d.notes),
    hidden: stringArray(d.hidden),
    shrine,
    ending,
    learned: uniqueStrings(d.learned),
  };
}

function readSave(): SaveData | null {
  try {
    if (typeof localStorage === "undefined") return null;
    // 先读 v3；没有就回退旧 v2 键，迁移后由下次保存写回 v3。
    const raw = localStorage.getItem(SAVE_KEY) ?? localStorage.getItem(SAVE_KEY_V2);
    if (!raw) return null;
    return migrateSave(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function loadSave(): SaveData | null {
  return readSave();
}

export function createWorld(
  save: SaveData | null = readSave(),
  secretsEnabled: boolean = flags.secrets,
  enemiesEnabled: boolean = flags.enemies,
  siegeEnabled: boolean = flags.siege,
  tempoEnabled: boolean = flags.tempo,
  learningEnabled: boolean = flags.learning,
  slopeEnabled: boolean = flags.slope,
  fullEnabled: boolean = flags.full,
  warEnabled: boolean = flags.war,
  assaultEnabled: boolean = flags.assault,
): World {
  const camps: Camp[] = CAMPS.map((camp) => ({
    ...camp,
    cleared: save ? save.cleared.includes(camp.id) : false,
  }));
  const outpost = SUMMIT_OUTPOST;
  // WP3：只给寨门与山顶望楼两处铜锣；其余据点不响锣。
  const gongs: Gong[] = [];
  {
    const stockade = camps.find((c) => c.id === "stockade");
    if (stockade) {
      const gx = stockade.x;
      const gz = stockade.z + 6.2;
      gongs.push({ campId: "stockade", x: gx, y: heightAt(gx, gz) + 3.05, z: gz, r: 0.72, state: "silent" });
    }
    const tw = outpost.tower;
    gongs.push({ campId: "summit", x: tw.x, y: tw.deck + 1.5, z: tw.z + 1.0, r: 0.72, state: "silent" });
  }
  const stockadeCamp = camps.find((c) => c.id === "stockade")!;
  const stockadeGong = gongs.find((g) => g.campId === "stockade")!;
  // —— WP3 寨门状态：门闩耐久、开/关、开门原因与时刻（渲染层据此推门板与门闩动画） ——
  const gate = {
    x: stockadeCamp.x,
    z: stockadeCamp.z + 6.2,
    halfWidth: SIEGE_GATE_HALF_WIDTH,
    hp: SIEGE_BAR_MAX_HP,
    maxHp: SIEGE_BAR_MAX_HP,
    barBroken: false,
    open: false,
    openReason: null as GateReason | null,
    openAt: null as number | null,
    announced: false,
  };
  // 侧路：东侧山岩外的走廊（x ≥ 寨心 + 11.5）通到寨后；寨后这块圈是“从里侧开门”的落点。
  const stealthCorridor = { xMin: gate.x + 11.5, zMin: stockadeCamp.z - 20, zMax: stockadeCamp.z + 16 };
  const stealthZone = { x: gate.x + 12.5, z: stockadeCamp.z - 9.5, r: 3.0 };
  const inCorridor = (x: number, z: number) => x >= stealthCorridor.xMin && z >= stealthCorridor.zMin && z <= stealthCorridor.zMax;
  // 寨门关着时：门洞挡人；低处（胸口以下）的箭与视线被门板挡住，锣位（门楼上）仍可射。
  let siegeActive = siegeEnabled;
  const gateSightTop = stockadeGong.y - 0.8;
  const terrainGate: TerrainGate = {
    blocked(x, z, radius) {
      if (!siegeActive) return false;
      const dx = Math.abs(x - gate.x);
      const dz = Math.abs(z - gate.z);
      // 门柱两侧的短栅翼（静态，始终挡人）：把守军和玩家都收在门洞与侧路两个入口里。
      if (dx >= gate.halfWidth - 0.05 && dx <= 5.55 + radius * 0.5 && dz <= 0.42 + radius) return true;
      // 门洞：门关着时门板挡人，开门后放行。
      if (!gate.open && dx <= gate.halfWidth + radius * 0.5 && dz <= 0.45 + radius) return true;
      return false;
    },
    blocksSight(ax, ay, az, bx, by, bz) {
      if (!siegeActive || gate.open) return false;
      const sa = az - gate.z;
      const sb = bz - gate.z;
      if (sa * sb >= 0) return false;
      const t = sa / (sa - sb);
      const x = ax + (bx - ax) * t;
      if (Math.abs(x - gate.x) > gate.halfWidth) return false;
      const y = ay + (by - ay) * t;
      return y < gateSightTop;
    },
  };
  // 出生点留一块空地：一睁眼先看见主峰，而不是先撞上一堵树墙。
  // 山顶寨要留出整个寨子加院子的空地，否则树会从栅栏里长出来。
  const clearings = [
    ...CAMPS.map((camp) => ({
      x: camp.x,
      z: camp.z,
      radius: camp.id === outpost.id ? outpost.radius + 6 : camp.radius * 0.42,
    })),
    { x: START.x, z: START.z, radius: 13 },
  ];
  const scatter = scatterProps(clearings);
  const terrain = makeWorldTerrain(scatter, outpost, terrainGate);

  const startX = save?.x ?? START.x;
  const startZ = save?.z ?? START.z;
  const startY = heightAt(startX, startZ);
  const player = makeFighter({
    id: "player",
    name: "旅人",
    team: "player",
    x: startX, z: startZ, y: startY,
    weapon: save?.weapon ?? "sword",
    hp: 100,
    aggro: 999,
    yaw: Math.PI,
  });
  player.body = makeBody(startX, startY, startZ, 100);
  // 神龛升级从存档里的 shrine 记录重新推导：换机器/刷新后加成不丢。
  const loadedShrine = sanitizeShrine(save?.shrine ?? {});
  let bonuses = shrineBonuses(loadedShrine);
  let quiverCap = bonuses.quiverCap;
  player.maxHp = bonuses.maxHp;
  player.hp = save ? Math.min(player.maxHp, Math.max(20, save.hp)) : player.maxHp;
  player.body.hp = player.hp;
  player.body.maxHp = player.maxHp;
  player.body.maxStamina = bonuses.maxStamina;
  player.body.stamina = bonuses.maxStamina;

  const enemies: Fighter[] = [];
  fillEnemies(enemies, camps, outpost, enemiesEnabled, siegeEnabled, fullEnabled, warEnabled || assaultEnabled);
  // v2：群战导演放宽到 3 人同时进攻、起手间隔 0.45 s；旧版仍是 2 人 / 0.7 s。
  const director: Director = fullEnabled ? createDirector(3, 0.45) : createDirector();

  // 山脚寨门外的练习木人：只给玩家试招，不进据点清剿/存档，也打不死。
  const trainX = 4;
  const trainZ = 184;
  const training = makeFighter({
    id: "training-dummy",
    kind: "training",
    name: "木人",
    team: "bandit",
    x: trainX, z: trainZ, y: heightAt(trainX, trainZ),
    weapon: "sword",
    hp: 999999,
    aggro: 0,
    leash: 0,
  });
  training.ai = "camp";

  type Reinforce = {
    campId: "stockade" | "summit";
    state: "idle" | "pending" | "arrived" | "cancelled";
    timer: number;
    delay: number;
    count: number;
    arrived: number;
  };
  type FleeState = { t: number; dirX: number; dirZ: number; gone: boolean };
  const reinforce: Reinforce[] = [
    { campId: "stockade", state: "idle", timer: 0, delay: SIEGE_REINFORCE_DELAY, count: SIEGE_REINFORCE_COUNT, arrived: 0 },
    { campId: "summit", state: "idle", timer: 0, delay: SIEGE_REINFORCE_DELAY, count: SIEGE_REINFORCE_COUNT, arrived: 0 },
  ];
  if (siegeEnabled && stockadeCamp.cleared) {
    // 读档时寨门已通：门保持打开，避免玩家读档后被关在寨门外。
    gate.open = true;
    gate.openReason = "cleared";
    gate.openAt = 0;
    gate.barBroken = true;
    gate.hp = 0;
    gate.announced = true;
  }

  const state = {
    player,
    enemies,
    training,
    arrows: [] as Arrow[],
    camps,
    scatter,
    world: terrain,
    time: 0,
    checkpoint: save?.checkpoint ?? { x: START.x, z: START.z },
    weapon: (save?.weapon ?? "sword") as WeaponId,
    engaged: null as Camp | null,
    lastEventText: "",
    saveTimer: 0,
    arrowSeq: 0,
    died: false,
    diedAt: undefined as number | undefined,
    easy: false,
    fragments: [...(save?.fragments ?? [])] as string[],
    notes: [...(save?.notes ?? [])] as string[],
    hidden: sanitizeHidden(save?.hidden ?? []),
    shrine: loadedShrine,
    ending: (save?.ending ?? null) as Ending | null,
    gongs,
    secretsEnabled,
    enemiesEnabled,
    siegeEnabled,
    tempoEnabled,
    learningEnabled,
    slopeEnabled,
    fullEnabled,
    warEnabled,
    assaultEnabled,
    assault: {} as Record<string, { initial: number; rallied: boolean; routed: boolean; morale: number; ambush: string | null; ambushDone: boolean; generalDead: boolean }>,
    generalGuard: {} as Record<string, boolean>,
    bossPhase: 1,
    bossArchers: false,
    assaultOrder: "follow" as string,
    assaultFocus: null as string | null,
    alliesSpawned: false,
    allyDown: {} as Record<string, number>,
    learned: uniqueStrings(save?.learned ?? []),
    quiver: quiverCap,
    shrineInside: new Set<string>(),
    ringerChannel: 0,
    postedShots: 0,
    fatal: null as FatalEvidence | null,
    reinforce,
    flee: new Map<string, FleeState>(),
    stealthHidden: false,
    stealthHintShown: false,
  };
  (terrain as CombatWorld & { gongs?: readonly Gong[] }).gongs = gongs;
  (terrain as { tempo?: boolean }).tempo = tempoEnabled;
  (terrain as { slope?: boolean }).slope = slopeEnabled;
  (terrain as { v2?: boolean }).v2 = fullEnabled;

  // 体力耗尽/撞墙/上岸的提示做节流，避免贴着墙走时每帧弹一条。
  let lastFeedbackAt = -99;

  // —— WP3 寨门/援兵/逃散：共用小工具 ——
  function openGate(reason: GateReason): boolean {
    if (gate.open) return false;
    gate.open = true;
    gate.openReason = reason;
    gate.openAt = state.time;
    if (reason === "bar" || reason === "cleared") {
      gate.barBroken = true;
      gate.hp = 0;
    }
    return true;
  }

  function cancelReinforce(campId: string) {
    for (const r of reinforce) {
      if (r.campId === campId && r.state === "pending") {
        r.state = "cancelled";
        r.timer = 0;
      }
    }
  }

  function resetSiegeRuntime(keepOpen: boolean) {
    state.ringerChannel = 0;
    state.postedShots = 0;
    state.flee.clear();
    state.stealthHidden = false;
    state.stealthHintShown = false;
    for (const r of reinforce) {
      r.state = "idle";
      r.timer = 0;
      r.arrived = 0;
    }
    if (!keepOpen) {
      gate.hp = gate.maxHp;
      gate.barBroken = false;
      gate.open = false;
      gate.openReason = null;
      gate.openAt = null;
      gate.announced = false;
    }
  }

  function clearCamp(camp: Camp, events: WorldEvent[]) {
    if (camp.cleared) return;
    camp.cleared = true;
    if (state.engaged === camp) state.engaged = null;
    state.checkpoint = { x: camp.x, z: camp.z };
    player.hp = Math.min(player.maxHp, player.hp + 25);
    cancelReinforce(camp.id);
    // 清光守军也是寨门的开门方式之一：门开了，没倒下的敌人才谈得上“逃散”。
    if (state.siegeEnabled && camp.id === "stockade" && !gate.open) {
      gate.open = true;
      gate.openReason = "cleared";
      gate.openAt = state.time;
      gate.barBroken = true;
      gate.hp = 0;
    }
    if (state.siegeEnabled) {
      for (const e of enemies) {
        if (e.dead || !e.id.startsWith(camp.id + "-")) continue;
        let dx = e.body.x - player.body.x;
        let dz = e.body.z - player.body.z;
        if (Math.hypot(dx, dz) < 0.2) {
          dx = e.body.x - camp.x;
          dz = e.body.z - camp.z;
        }
        const len = Math.hypot(dx, dz) || 1;
        state.flee.set(e.id, { t: 0, dirX: dx / len, dirZ: dz / len, gone: false });
      }
    }
    events.push({ kind: "camp", camp, state: "cleared" });
    if (api.awardFragment(camp.id)) {
      const f = FRAGMENTS[camp.id];
      if (f) events.push({ kind: "fragment", id: camp.id, title: f.title, text: f.text });
    }
    api.save();
  }

  /** tempo：玩家持枪起手时，对即将走 updateAI 的近战敌人做一次滑步规划（同一次起手只评估一次）。 */
  function planSlipFor(
    enemy: Fighter,
    player: Fighter,
    enemies: readonly Fighter[],
    terrain: CombatWorld,
    reserved: ReservedSpot[],
    combat: CombatEvent[],
  ) {
    if (!state.tempoEnabled || state.died || player.dead || player.hp <= 0) return;
    if (player.phase !== "windup" || player.weapon !== "spear") return;
    const dx = enemy.body.x - player.body.x;
    const dz = enemy.body.z - player.body.z;
    const dist = Math.hypot(dx, dz);
    if (dist < SLIP_RANGE_MIN || dist > SLIP_RANGE_MAX) return;
    if (angleGap(Math.atan2(dx, dz), player.yaw) > SLIP_ARC) return;
    if (enemy.slipSeen === player.attackSeq) return;
    enemy.slipSeen = player.attackSeq;
    const read = slipReadiness(enemy, player, [player, ...enemies], terrain, reserved);
    if (!read.ready) return;
    const dir: 1 | -1 = read.dirs.length === 1 ? read.dirs[0] : (hashSeed(enemy.id, "slip", player.attackSeq) & 1) ? 1 : -1;
    const off = slipOffset(enemy.body.x, enemy.body.z, player.body.x, player.body.z, dir);
    enemy.slipSeq = player.attackSeq;
    enemy.slipStartX = enemy.body.x;
    enemy.slipStartZ = enemy.body.z;
    enemy.slipMoved = 0;
    enemy.slipT = SLIP_MOVE_SEC;
    enemy.slipDir = dir;
    enemy.slipDirX = off.ux;
    enemy.slipDirZ = off.uz;
    enemy.body.vx = off.ux * SLIP_SPEED;
    enemy.body.vz = off.uz * SLIP_SPEED;
    // 顺序预留：后面的敌人不能落进同一格/中点。
    reserved.push({ x: enemy.body.x + off.x * 0.5, z: enemy.body.z + off.z * 0.5 }, { x: enemy.body.x + off.x, z: enemy.body.z + off.z });
    combat.push({ kind: "sidestep", fighter: enemy.id, dir, attackSeq: player.attackSeq });
  }

  const api: World = {
    get player() {
      return player;
    },
    get enemies() {
      return enemies;
    },
    get arrows() {
      return state.arrows;
    },
    get camps() {
      return camps;
    },
    get scatter() {
      return scatter;
    },
    get training() {
      return state.training;
    },
    get world() {
      return terrain;
    },
    get time() {
      return state.time;
    },
    get checkpoint() {
      return state.checkpoint;
    },
    get weapon() {
      return state.weapon;
    },
    get engaged() {
      return state.engaged;
    },
    get lastEventText() {
      return state.lastEventText;
    },
    get fragments() {
      return state.fragments;
    },
    get notes() {
      return state.notes;
    },
    get hidden() {
      return state.hidden;
    },
    get shrine() {
      return state.shrine;
    },
    get ending() {
      return state.ending;
    },
    get gongs() {
      return state.gongs;
    },
    get secretsEnabled() {
      return state.secretsEnabled;
    },
    get enemiesEnabled() {
      return state.enemiesEnabled;
    },
    get siegeEnabled() {
      return state.siegeEnabled;
    },
    get tempoEnabled() {
      return state.tempoEnabled;
    },
    get learningEnabled() {
      return state.learningEnabled;
    },
    get slopeEnabled() {
      return state.slopeEnabled;
    },
    get warEnabled() {
      return state.warEnabled;
    },
    get assaultEnabled() {
      return state.assaultEnabled;
    },
    get bossPhase() {
      return state.bossPhase;
    },
    get assaultState() {
      return {
        engaged: state.engaged?.id ?? null,
        camps: state.assault,
        order: state.assaultOrder,
        focus: state.assaultFocus,
        allies: enemies.filter((e) => e.team === "player" && e.id.startsWith("ally-")).map((e) => ({
          id: e.id, name: e.name, hp: Math.round(e.hp), maxHp: e.maxHp, x: e.body.x, z: e.body.z, down: state.allyDown[e.id] ?? 0,
        })),
      };
    },
    setAssaultOrder(order) {
      if (["follow", "charge", "hold", "focus"].includes(order)) state.assaultOrder = order;
    },
    focusAssault(id) {
      state.assaultFocus = id;
    },
    get fullEnabled() {
      return state.fullEnabled;
    },
    get learned() {
      return state.learned;
    },
    get siege() {
      const ringer = enemies.find((e) => e.kind === "gong-ringer" && e.id.startsWith("stockade-")) ?? null;
      let fleeing = 0;
      let despawned = 0;
      for (const [id, fl] of state.flee) {
        if (fl.gone) {
          despawned++;
        } else {
          const e = enemies.find((x) => x.id === id);
          if (e && !e.dead) fleeing++;
        }
      }
      return {
        enabled: state.siegeEnabled,
        gate: {
          campId: "stockade" as const,
          x: gate.x,
          z: gate.z,
          halfWidth: gate.halfWidth,
          hp: gate.hp,
          maxHp: gate.maxHp,
          barBroken: gate.barBroken,
          open: gate.open,
          openReason: gate.openReason,
          openAt: gate.openAt,
        },
        ringer: ringer
          ? { id: ringer.id, alive: !ringer.dead, channel: state.ringerChannel, ringDelay: SIEGE_RING_DELAY }
          : null,
        posted: (() => {
          const p = enemies.find((e) => e.kind === "posted-archer" && e.id.startsWith("stockade-"));
          return p ? { id: p.id, alive: !p.dead, hp: p.hp, x: p.body.x, y: p.body.y, z: p.body.z, shots: state.postedShots } : null;
        })(),
        reinforcements: reinforce.map((r) => ({
          campId: r.campId,
          state: r.state,
          remaining: Math.max(0, r.timer),
          delay: r.delay,
          count: r.count,
          arrived: r.arrived,
        })),
        stealth: {
          xMin: stealthCorridor.xMin,
          zMin: stealthCorridor.zMin,
          zMax: stealthCorridor.zMax,
          zoneX: stealthZone.x,
          zoneZ: stealthZone.z,
          zoneR: stealthZone.r,
          hidden: state.stealthHidden,
          hintShown: state.stealthHintShown,
        },
        flee: { fleeing, despawned },
      };
    },
    get director() {
      return snapshotDirector(director);
    },
    get quiver() {
      return { count: Math.floor(state.quiver + 1e-6), cap: quiverCap };
    },
    update(dt, control) {
      const events: WorldEvent[] = [];
      const combat: CombatEvent[] = [];
      if (state.training) {
        state.training.hp = state.training.maxHp;
        state.training.dead = false;
        state.training.stagger = Math.min(state.training.stagger, 0.6);
      }
      // —— 攻坚义军：三兵种（刀勇/枪勇/旗手），只在本模式第一帧生成一次 ——
      if (state.assaultEnabled && !state.alliesSpawned) {
        state.alliesSpawned = true;
        // 义军小队 8 人：4 刀勇 + 2 枪勇 + 1 弓勇 + 1 旗手（两排散开，不再只是 3 个同款兵）。
        const defs: readonly [string, string, "sword" | "spear" | "bow", number][] = [
          ["ally-0", "刀勇", "sword", 90],
          ["ally-1", "刀勇", "sword", 90],
          ["ally-2", "刀勇", "sword", 90],
          ["ally-3", "刀勇", "sword", 90],
          ["ally-4", "枪勇", "spear", 80],
          ["ally-5", "枪勇", "spear", 80],
          ["ally-6", "弓勇", "bow", 65],
          ["ally-7", "旗手", "sword", 70],
        ];
        defs.forEach(([id, name, wpn, hp], k) => {
          if (enemies.some((e) => e.id === id)) return;
          const col = (k % 4) - 1.5;
          const row = Math.floor(k / 4);
          const ax = player.body.x + col * 1.45 - 0.8;
          const az = player.body.z - 2.2 - row * 1.5;
          const ok = walkableAt(ax, az) && !inWater(ax, az);
          const x = ok ? ax : player.body.x;
          const z = ok ? az : player.body.z;
          const kind = wpn === "spear" ? "spear-guard" : wpn === "bow" ? "archer" : "saber-bandit";
          const a = makeFighter({ id, kind, name, team: "player", x, z, y: heightAt(x, z), weapon: wpn, hp });
          a.home = { x, z };
          enemies.push(a);
        });
        // 阶段 D：每处未清据点驻一名「将军」（180 血、高伤，红光横斩 + 半血召亲卫）。
        for (const camp of camps) {
          if (camp.cleared) continue;
          const spec: EnemySpec = { kind: "saber-bandit", dx: 0.5, dz: 2.6, hp: 150 };
          const pt = spawnPoint(camp, spec, outpost);
          const gen = makeFighter({
            id: `${camp.id}-g0`, kind: "saber-bandit", name: "将军", team: "bandit",
            x: pt.x, z: pt.z, y: pt.y, weapon: "sword", hp: 150,
            damageScale: state.fullEnabled ? 0.5 : 0.4, aggro: camp.radius + 12, leash: camp.radius + 4,
          });
          gen.home = { x: camp.x, z: camp.z };
          enemies.push(gen);
        }
      }
      const fighters: Fighter[] = [player, ...enemies, ...(state.training ? [state.training] : [])];
      const feedback = (text: string, gap = 2.4) => {
        if (state.time - lastFeedbackAt < gap) return;
        lastFeedbackAt = state.time;
        events.push({ kind: "message", text });
      };
      state.time += dt;
      state.saveTimer += dt;
      // 箭袋回箭（只在 WP5 开关打开时生效：关着时弓仍是原来的无限箭，行为不变）。
      if (state.secretsEnabled && state.quiver < quiverCap) {
        state.quiver = Math.min(quiverCap, state.quiver + QUIVER_REGEN_PER_SEC * dt);
      }

      if (control.weapon && control.weapon !== state.weapon) {
        state.weapon = control.weapon;
        player.weapon = control.weapon;
        player.phase = "idle";
        player.timer = 0;
        player.cooldown = 0.2;
        // 换兵器从新兵器的第一招（原素材看家招）重新起手。
        player.strike = WEAPON_MOVES[control.weapon].length - 1;
        events.push({ kind: "weapon", weapon: control.weapon });
      }

      // —— 玩家移动 ——
      if (!player.dead) {
        const wasGuard = player.guard;
        // 输入缓冲：收招/翻滚期间按下的攻击、翻滚、格挡，在恢复后短窗口内兑现。
        if (player.phase !== "idle" || player.rollTimer > 0) {
          if (control.roll) { player.buffer = "roll"; player.bufferTimer = 0.18; }
          if (control.attack) { player.buffer = "attack"; player.bufferTimer = 0.18; }
          if (control.guard && !wasGuard) { player.buffer = "guard"; player.bufferTimer = 0.18; }
        }
        if (player.bufferTimer > 0 && player.phase === "idle" && player.rollTimer <= 0 && player.cooldown <= 0) {
          const act = player.buffer;
          player.buffer = null;
          player.bufferTimer = 0;
          if (act === "roll") {
            if (startRoll(player, control.aimYaw)) events.push({ kind: "roll", fighter: player.id });
          } else if (act === "guard") {
            player.guardBuffer = 0.2;
          } else if (act === "attack") {
            if (!tryExecute(player, fighters, terrain, combat)) {
              startAttack(player, control.aimYaw, control.heavy ? "break" : "normal", !!control.heavy);
            }
          }
        }
        if (control.roll && player.phase === "idle" && player.rollTimer <= 0) {
          if (startRoll(player, control.aimYaw)) events.push({ kind: "roll", fighter: player.id });
        }
        const rolling = player.rollTimer > 0;
        const input = {
          forward: rolling ? 1 : control.forward,
          right: rolling ? 0 : control.right,
          yaw: rolling ? player.rollYaw : control.aimYaw,
          jump: !rolling && control.jump,
          climb: !rolling && control.climb,
          sprint: rolling ? true : control.sprint,
        };
        const bodyEvents = stepBody(player.body, input, terrain, dt);
        for (const event of bodyEvents) {
          if (event.kind === "landed" && event.damage > 0) {
            const beforeHp = player.hp;
            player.hp = Math.max(0, player.hp - event.damage);
            if (state.learningEnabled && !state.died && !state.fatal && beforeHp > 0 && player.hp <= 0) {
              state.fatal = { kind: "fall", attacker: null };
            }
            events.push({ kind: "message", text: `坠落 ${event.drop.toFixed(1)} m，伤 ${Math.round(event.damage)}` });
          }
          if (event.kind === "entered-water") events.push({ kind: "message", text: "入水：WASD 游泳，空格可扒岸" });
          if (event.kind === "left-water") feedback("上岸了", 1.5);
          if (event.kind === "exhausted") feedback("体力耗尽，松手回气再攀");
          if (event.kind === "blocked") feedback("前面过不去：找坡或绕开");
        }

        const moving = Math.hypot(player.body.vx, player.body.vz) > 0.4;
        if (control.attack || control.guard || player.phase !== "idle" || rolling) {
          player.yaw = rolling ? player.rollYaw : control.aimYaw;
        } else if (moving) {
          const target = Math.atan2(player.body.vx, player.body.vz);
          player.yaw = turn(player.yaw, target, 10 * dt);
        }
        player.guard = (control.guard || player.guardBuffer > 0) && player.phase === "idle" && !rolling;
        if (!player.guard) player.guardAge = 0;
        else if (!wasGuard) player.guardAge = 0;
        if (player.guard && control.guardAge != null && control.guard) player.guardAge = control.guardAge;

        if (control.attack && player.phase === "idle" && !rolling && player.cooldown <= 0) {
          // 破绽满且硬直的目标优先处决；否则按是否长按出白招/重击。
          if (!tryExecute(player, fighters, terrain, combat)) {
            startAttack(player, control.aimYaw, control.heavy ? "break" : "normal", !!control.heavy);
          }
        }
      }
      player.body.hp = player.hp;

      // —— 战斗者与箭矢 ——
      if (state.enemiesEnabled) {
        tickDirector(director, dt);
        updateRing(director, enemies, player);
      }
      // WP3 侧路：玩家藏在东侧走廊里且铜锣未响、守军未惊动时，寨门守军看不见也听不见。
      state.stealthHidden = state.siegeEnabled
        && !stockadeCamp.cleared
        && stockadeGong.state === "silent"
        && state.engaged !== stockadeCamp
        && inCorridor(player.body.x, player.body.z);
      // 致命证据：以本帧战斗开始前的气血为基准，逐条伤害事件回放，锁存把气血打到 ≤0 的那一条。
      const hpBeforeCombat = player.hp;
      const slipReserved: ReservedSpot[] = [];
      for (const enemy of enemies) {
        if (enemy.dead) continue;
        // —— 攻坚义军：跟随/接敌/姿态指令/倒地与拉起（不走敌军 AI） ——
        if (enemy.team === "player") {
          stepFighter(enemy, fighters, terrain, dt, combat);
          const down = state.allyDown[enemy.id];
          if (enemy.hp <= 0 || down !== undefined) {
            if (down === undefined) state.allyDown[enemy.id] = 20;
            const px = player.body.x - enemy.body.x;
            const pz = player.body.z - enemy.body.z;
            if (Math.hypot(px, pz) < 1.7) {
              state.allyDown[enemy.id] = (state.allyDown[enemy.id] ?? 20) - dt;
              if (state.allyDown[enemy.id] <= 0) {
                delete state.allyDown[enemy.id];
                enemy.hp = Math.round(enemy.maxHp * 0.5);
                enemy.stagger = 0;
              }
            }
            continue;
          }
          // 选目标：集火优先 → 最近存活敌兵。
          let target: Fighter | null = null;
          if (state.assaultOrder === "focus" && state.assaultFocus) {
            const f = enemies.find((e) => e.id === state.assaultFocus && e.team === "bandit" && !e.dead);
            if (f) target = f;
          }
          if (!target) {
            let best = 9999;
            for (const e of enemies) {
              if (e.team !== "bandit" || e.dead) continue;
              const d = Math.hypot(e.body.x - enemy.body.x, e.body.z - enemy.body.z);
              if (d < best) { best = d; target = e; }
            }
            if (best > 42) target = null;
          }
          const pd = Math.hypot(player.body.x - enemy.body.x, player.body.z - enemy.body.z);
          let goX = player.body.x;
          let goZ = player.body.z;
          let engage = false;
          if (state.assaultOrder === "hold") {
            engage = !!target && Math.hypot(target.body.x - enemy.body.x, target.body.z - enemy.body.z) <= meleeReach(enemy.weapon, target.body.y - enemy.body.y) + 0.2;
            goX = enemy.body.x; goZ = enemy.body.z;
          } else if (state.assaultOrder === "follow") {
            if (target && Math.hypot(target.body.x - enemy.body.x, target.body.z - enemy.body.z) < 7.5) { goX = target.body.x; goZ = target.body.z; engage = true; }
            else if (pd > 4.2) { goX = player.body.x; goZ = player.body.z; }
            else { goX = enemy.body.x; goZ = enemy.body.z; }
          } else if (target) {
            goX = target.body.x; goZ = target.body.z; engage = true;
          } else if (pd > 4.2) {
            goX = player.body.x; goZ = player.body.z;
          } else { goX = enemy.body.x; goZ = enemy.body.z; }
          const dx = goX - enemy.body.x;
          const dz = goZ - enemy.body.z;
          const dist = Math.hypot(dx, dz);
          if (dist > (target && engage ? meleeReach(enemy.weapon, target.body.y - enemy.body.y) * 0.75 : 0.5)) {
            const yaw = Math.atan2(dx, dz);
            enemy.yaw = yaw;
            stepBody(enemy.body, { forward: 0.62, right: 0, yaw, jump: false, climb: false, sprint: false }, terrain, dt);
          }
          if (target && engage) {
            const tdx = target.body.x - enemy.body.x;
            const tdz = target.body.z - enemy.body.z;
            const td = Math.hypot(tdx, tdz);
            if (td <= meleeReach(enemy.weapon, target.body.y - enemy.body.y) + 0.15) {
              enemy.yaw = Math.atan2(tdx, tdz);
              if (enemy.phase === "idle" && enemy.cooldown <= 0 && enemy.stagger <= 0) startAttack(enemy, enemy.yaw);
            }
          }
          continue;
        }
        if (Math.hypot(enemy.body.x - player.body.x, enemy.body.z - player.body.z) > 70) continue;
        const flee = state.flee.get(enemy.id);
        if (flee) {
          // WP4：清寨后残敌逃散——不还手，朝远离玩家的方向跑，出圈或超时后消失。
          stepFighter(enemy, fighters, terrain, dt, combat);
          enemy.phase = "idle";
          enemy.timer = 0;
          enemy.guard = false;
          if (!flee.gone) {
            flee.t += dt;
            const beforeX = enemy.body.x;
            const beforeZ = enemy.body.z;
            const yaw = Math.atan2(flee.dirX, flee.dirZ);
            stepBody(enemy.body, { forward: 0.62, right: 0, yaw, jump: false, climb: false, sprint: false }, terrain, dt);
            enemy.yaw = yaw;
            const moved = Math.hypot(enemy.body.x - beforeX, enemy.body.z - beforeZ);
            if (moved < 0.62 * 4.2 * dt * 0.3) {
              // 撞树/撞岩：偏转一个角度继续逃。
              const a = yaw + (enemy.id.length % 2 ? 1.05 : -1.05);
              flee.dirX = Math.sin(a);
              flee.dirZ = Math.cos(a);
            }
            const camp = camps.find((c) => enemy.id.startsWith(c.id + "-"));
            const cx = camp ? camp.x : enemy.home.x;
            const cz = camp ? camp.z : enemy.home.z;
            const away = Math.hypot(enemy.body.x - cx, enemy.body.z - cz);
            const limit = camp ? camp.radius + 24 : 30;
            if (flee.t >= SIEGE_FLEE_SECONDS || away > limit) {
              flee.gone = true;
              enemy.dead = true;
              enemy.hp = 0;
            }
          }
          continue;
        }
        // 寨门 PROBE：门楼高处弓手——固定不追不退、只放冷箭；潜行中不反应。
        if (state.siegeEnabled && enemy.posted) {
          stepFighter(enemy, fighters, terrain, dt, combat);
          const hiddenHere = state.stealthHidden && enemy.id.startsWith("stockade-");
          const dx = player.body.x - enemy.body.x;
          const dz = player.body.z - enemy.body.z;
          const distance = Math.hypot(dx, dz);
          const yaw = Math.atan2(dx, dz);
          enemy.yaw = yaw;
          const sight = terrain.blocksSight(
            enemy.body.x, enemy.body.y + 1.05, enemy.body.z,
            player.body.x, player.body.y + 1.05, player.body.z,
          );
          if (!hiddenHere && !player.dead && distance >= 3.5 && distance <= 22 && !sight
            && enemy.phase === "idle" && enemy.cooldown <= 0 && (!state.enemiesEnabled || canStartAttack(director, enemy))) {
            if (startAttack(enemy, yaw)) {
              if (state.enemiesEnabled) beginAttack(director, enemy);
              state.postedShots++;
            }
          }
          continue;
        }
        // WP3 锣手：守在锣下不追人，只负责读条；被打断/击杀由下面的据点逻辑结算。
        if (state.siegeEnabled && enemy.kind === "gong-ringer") {
          stepFighter(enemy, fighters, terrain, dt, combat);
          enemy.phase = "idle";
          enemy.timer = 0;
          enemy.cooldown = 0;
          enemy.guard = false;
          continue;
        }
        stepFighter(enemy, fighters, terrain, dt, combat);
        // 阶段 D 将军技能：半血召 2 名亲卫；每两刀一次红光横斩（可翻滚不可格挡）。
        if (enemy.id.endsWith("-g0") && enemy.team === "bandit") {
          const cid = enemy.id.slice(0, -3);
          if (enemy.hp <= 60 && !state.generalGuard[cid]) {
            state.generalGuard[cid] = true;
            for (let g = 0; g < 2; g++) {
              const gx = enemy.body.x + (g === 0 ? 1.3 : -1.3);
              const gz = enemy.body.z + 1.2;
              const guard = makeFighter({
                id: `${cid}-g${g + 1}`, kind: g === 0 ? "shield-bandit" : "saber-bandit", name: "亲卫",
                team: "bandit", x: gx, z: gz, y: heightAt(gx, gz), weapon: "sword", hp: 70,
                damageScale: state.fullEnabled ? 0.42 : 0.34, aggro: 30, leash: 20,
              });
              guard.home = { x: enemy.body.x, z: enemy.body.z };
              enemies.push(guard);
            }
          }
          if (enemy.phase === "idle" && enemy.cooldown <= 0 && enemy.stagger <= 0) {
            const dxp = player.body.x - enemy.body.x;
            const dzp = player.body.z - enemy.body.z;
            if (Math.hypot(dxp, dzp) < 4.2 && enemy.attackSeq % 2 === 0) startAttack(enemy, Math.atan2(dxp, dzp), "red");
          }
        }
        // 阶段 E：攻坚模式 Boss 三阶段（66% → 唤弓压阵；33% → 死战提速+更多红光）。
        if (enemy.boss && state.assaultEnabled) {
          const frac = enemy.maxHp > 0 ? enemy.hp / enemy.maxHp : 1;
          const want = frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3;
          if (want > state.bossPhase) {
            state.bossPhase = want;
            events.push({ kind: "bossPhase", phase: want });
            if (want >= 2 && !state.bossArchers) {
              state.bossArchers = true;
              for (let k = 0; k < 2; k++) {
                const ax = enemy.body.x + (k === 0 ? 2.2 : -2.2);
                const az = enemy.body.z + 1.5;
                const ar = makeFighter({
                  id: `summit-b${k}`, kind: "archer", name: "弓手", team: "bandit", x: ax, z: az, y: heightAt(ax, az),
                  weapon: "bow", hp: 60, damageScale: state.fullEnabled ? 0.42 : 0.34, aggro: 34, leash: 24,
                });
                ar.home = { x: enemy.body.x, z: enemy.body.z };
                enemies.push(ar);
              }
            }
          }
          if (state.bossPhase >= 3 && enemy.phase === "idle" && enemy.cooldown > 0) enemy.cooldown *= 0.55;
          if (enemy.phase === "idle" && enemy.cooldown <= 0 && enemy.stagger <= 0) {
            const dxp = player.body.x - enemy.body.x;
            const dzp = player.body.z - enemy.body.z;
            const dp = Math.hypot(dxp, dzp);
            const red = state.bossPhase >= 3 ? enemy.attackSeq % 2 === 0 : enemy.attackSeq % 3 === 0;
            if (dp < 4.2 && red) startAttack(enemy, Math.atan2(dxp, dzp), "red");
          }
        }
        // 潜行中寨门守军不追不看；被看见/打出声响后 engaged 置位，立刻恢复追击。
        const skipAI = state.siegeEnabled && state.stealthHidden && enemy.id.startsWith("stockade-");
        if (!skipAI) {
          // tempo：只对即将走 updateAI 的近战敌人规划滑步；状态机在 updateAI 最前部。
          planSlipFor(enemy, player, enemies, terrain, slipReserved, combat);
          updateAI(enemy, player, fighters, terrain, dt, combat, state.enemiesEnabled ? director : undefined, state.tempoEnabled);
        }
      }
      stepFighter(player, fighters, terrain, dt, combat);
      stepArrows(state.arrows, fighters, terrain, dt, combat);

      if (state.learningEnabled && !state.died && !state.fatal && hpBeforeCombat > 0 && player.hp <= 0) {
        let hp = hpBeforeCombat;
        let found: FatalEvidence | null = null;
        for (const ev of combat) {
          if (ev.kind !== "hit" && ev.kind !== "arrowHit" && ev.kind !== "block") continue;
          if (ev.target !== player.id) continue;
          if (ev.kind === "hit") {
            hp -= ev.damage;
            if (hp <= 0) {
              found = { kind: "melee", unblockable: !!ev.unblockable, fromBack: !!ev.fromBack, attacker: ev.fighter };
              break;
            }
          } else if (ev.kind === "arrowHit") {
            hp -= ev.damage;
            if (hp <= 0) {
              found = { kind: "arrow", attacker: ev.owner };
              break;
            }
          } else {
            hp -= ev.damage ?? 0;
            if (hp <= 0) {
              found = { kind: "blocked", attacker: ev.fighter };
              break;
            }
          }
        }
        state.fatal = found;
      }

      // 脱战回血：上山一趟要几分钟，蹭伤不该一路背到峰顶。
      // 比敌人慢（3/s 对 4/s），也比敌人晚一刻（6 s），拉开距离再喘气才有意义。
      if (!player.dead && player.lastHitAt > 6 && player.hp < player.maxHp) {
        player.hp = Math.min(player.maxHp, player.hp + 3 * dt);
      }

      for (const event of combat) {
        if (event.kind === "gongHit" && api.strikeGong(event.campId)) {
          events.push({ kind: "gong", campId: event.campId, state: "broken" });
        }
      }
      for (const event of combat) {
        if (event.kind !== "shot") continue;
        const owner = event.owner === player.id ? player : enemies.find((e) => e.id === event.owner);
        if (!owner) continue;
        if (owner === player && state.secretsEnabled) {
          // 玩家自己的弓要耗箭：箭袋空了这一箭不发（稍候自动回箭，不会卡死）。
          if (state.quiver < 1) {
            feedback("箭袋空了：稍候回箭", 1.6);
            continue;
          }
          state.quiver -= 1;
        }
        const target = pickTarget(owner, [player, ...enemies], terrain);
        // WP3：玩家瞄准铜锣时优先射锣——按距离+偏角打分，比最近的敌人更靠前就射锣。
        let gongAim: Gong | null = null;
        let gongScore = Infinity;
        if (owner === player) {
          for (const g of state.gongs) {
            if (g.state === "broken") continue;
            const dx = g.x - owner.body.x;
            const dz = g.z - owner.body.z;
            const dist = Math.hypot(dx, dz);
            if (dist > 22) continue;
            const gap = angleGap(Math.atan2(dx, dz), owner.yaw);
            if (gap > 0.75) continue;
            if (terrain.blocksSight(owner.body.x, owner.body.y + 1.05, owner.body.z, g.x, g.y, g.z)) continue;
            const score = dist + gap * 8;
            if (score < gongScore) {
              gongScore = score;
              gongAim = g;
            }
          }
        }
        let targetScore = Infinity;
        if (target) {
          const dx = target.body.x - owner.body.x;
          const dz = target.body.z - owner.body.z;
          targetScore = Math.hypot(dx, dz) + angleGap(Math.atan2(dx, dz), owner.yaw) * 8;
        }
        let aim: { x: number; y: number; z: number };
        if (gongAim && gongScore <= targetScore) {
          aim = { x: gongAim.x, y: gongAim.y, z: gongAim.z };
        } else if (target) {
          aim = { x: target.body.x, y: target.body.y + 1.05, z: target.body.z };
        } else {
          aim = {
            x: owner.body.x + Math.sin(owner.yaw) * 14,
            y: owner.body.y + 1.2,
            z: owner.body.z + Math.cos(owner.yaw) * 14,
          };
        }
        // v2 重箭：玩家长按（heavy）射出的箭 ×1.55 伤害，并带 heavy 标记（打断更久、削破绽更多）。
        const heavyArrow = state.fullEnabled && owner === player && owner.heavy;
        const arrowDamage = 24 * owner.damageScale * (heavyArrow ? V2_ARROW_HEAVY_SCALE : 1);
        state.arrows.push(launchArrow(`arrow-${state.arrowSeq++}`, owner, aim, arrowDamage, heavyArrow));
      }
      for (const event of combat) events.push(event);

      // —— 攻坚模式：士气 / 一次援兵回扑 / 溃退（每寨只回扑一次，不循环） ——
      if (state.assaultEnabled && state.engaged) {
        const camp = state.engaged;
        const prefix = camp.id + "-";
        let alive = 0;
        for (const e of enemies) if (!e.dead && e.id.startsWith(prefix)) alive++;
        let rec = state.assault[camp.id];
        if (!rec) rec = state.assault[camp.id] = { initial: alive, rallied: false, routed: false, morale: 100, ambush: null, ambushDone: false, generalDead: false };
        if (rec.initial < 1) rec.initial = alive;
        // 阶段 D：斩杀将军 → 本段士气 −45，并立即评估是否溃退。
        if (!rec.generalDead) {
          const gen = enemies.find((e) => e.id === camp.id + "-g0");
          if (gen && gen.dead) {
            rec.generalDead = true;
            events.push({ kind: "assaultGeneralDown", campId: camp.id });
          }
        }
        // —— 阶段 B：首次接敌按寨名确定性抽一类变局（不消费随机数、不靠 Math.random） ——
        if (!rec.ambushDone && alive > 0 && alive === rec.initial) {
          rec.ambushDone = true;
          const variants = ["pincer", "forest", "engineer"] as const;
          let h = 0;
          for (let i = 0; i < camp.id.length; i++) h = (h * 31 + camp.id.charCodeAt(i)) >>> 0;
          const variant = variants[h % 3];
          rec.ambush = variant;
          // 每类变局只加 1 名伏兵：保留「有伏击」的体验，同时不让单寨敌数失控（试玩反馈：pine/creek 难度陡增）。
          const amb: EnemySpec[] =
            variant === "pincer"
              ? [{ kind: "saber-bandit", dx: camp.radius + 1, dz: 1, hp: 90 }]
              : variant === "forest"
                ? [{ kind: "swift-bandit", dx: 2, dz: -(camp.radius + 1), hp: 60 }]
                : [{ kind: "archer", dx: 0, dz: -(camp.radius + 8), hp: 70 }];
          for (let k = 0; k < amb.length; k++) {
            const pt = spawnPoint(camp, amb[k], outpost);
            const foe = makeFighter({
              id: `${camp.id}-a${k}`, kind: amb[k].kind, name: enemyName(amb[k]), team: "bandit",
              x: pt.x, z: pt.z, y: pt.y, weapon: weaponOf(amb[k].kind), hp: amb[k].hp ?? 100,
              damageScale: state.fullEnabled ? 0.42 : 0.34, aggro: camp.radius + 16, leash: camp.radius + 6,
            });
            foe.home = { x: camp.x, z: camp.z };
            enemies.push(foe);
          }
          rec.initial += amb.length;
          alive += amb.length;
          events.push({ kind: "assaultAmbush", campId: camp.id, variant, count: amb.length });
        }
        rec.morale = alive <= 0 ? 0 : Math.max(0, Math.round((alive / Math.max(1, rec.initial)) * 100) - (rec.generalDead ? 45 : 0));
        // 向下取整：小据点（3 人）要掉到 1 人才算跌破四成，避免刚接敌就触发回扑。
        const line = Math.max(1, Math.floor(rec.initial * 0.4));
        if (alive > 0 && !rec.rallied && !rec.routed && alive <= line) {
          const spawns: EnemySpec[] = [
            { kind: "saber-bandit", dx: camp.radius * 0.9, dz: -3, hp: 100 },
            { kind: "archer", dx: -camp.radius * 0.9, dz: -3, hp: 80 },
          ];
          for (let k = 0; k < spawns.length; k++) {
            const pt = spawnPoint(camp, spawns[k], outpost);
            const foe = makeFighter({
              id: `${camp.id}-r${k}`, kind: spawns[k].kind, name: enemyName(spawns[k]), team: "bandit",
              x: pt.x, z: pt.z, y: pt.y, weapon: weaponOf(spawns[k].kind), hp: spawns[k].hp ?? 100,
              damageScale: state.fullEnabled ? 0.42 : 0.34, aggro: camp.radius + 14, leash: camp.radius + 4,
            });
            foe.home = { x: camp.x, z: camp.z };
            enemies.push(foe);
          }
          rec.rallied = true;
          rec.initial = alive + spawns.length;
          rec.morale = 100;
          events.push({ kind: "assaultRally", campId: camp.id, count: spawns.length });
        } else if (alive > 0 && !rec.routed && ((rec.rallied && alive <= line) || (rec.generalDead && rec.morale <= 20))) {
          for (const e of enemies) {
            if (!e.dead && e.id.startsWith(prefix)) { e.aggro = 0.01; e.leash = 0.01; e.giveUp = 0; }
          }
          rec.routed = true;
          events.push({ kind: "assaultRout", campId: camp.id });
        }
      }

      // —— WP3 寨门：门闩近战（面朝寨门、兵器够得着才砍得到；轻击 20 / 重击 45） ——
      if (state.siegeEnabled && !gate.open && !gate.barBroken) {
        for (const event of combat) {
          if (event.kind !== "swing" || event.fighter !== player.id || player.weapon === "bow") continue;
          const bx = gate.x;
          const bz = gate.z - 0.15;
          const dx = bx - player.body.x;
          const dz = bz - player.body.z;
          const horizontal = Math.hypot(dx, dz);
          const barY = heightAt(gate.x, gate.z) + 1.35;
          const reach = meleeReach(player.weapon, barY - (player.body.y + 1.05)) + 0.65;
          const spec = weapons[player.weapon];
          if (horizontal > reach || angleGap(Math.atan2(dx, dz), player.yaw) > spec.halfAngle + 0.25) continue;
          const damage = event.attackKind === "normal" ? SIEGE_BAR_LIGHT : SIEGE_BAR_HEAVY;
          gate.hp = Math.max(0, gate.hp - damage);
          events.push({ kind: "bar", campId: "stockade", hp: gate.hp, maxHp: gate.maxHp });
          if (gate.hp <= 0) openGate("bar");
        }
      }

      // 寨门被惊动的来源：打中寨门守军；一击没打死锣手 = 偷锣失败，锣手挨打会重读条。
      let siegeNoise = false;
      if (state.siegeEnabled) {
        for (const event of combat) {
          if (event.kind !== "hit" && event.kind !== "arrowHit") continue;
          if (!event.target.startsWith("stockade-")) continue;
          const target = enemies.find((e) => e.id === event.target);
          if (!target) continue;
          if (target.kind === "gong-ringer") {
            // 锣手挨打（没死）：他会立刻扑向铜锣读条；不直接惊动全寨，给“偷锣”留 3.2 s 补刀窗口。
            if (!target.dead) state.ringerChannel = SIEGE_RING_DELAY;
          } else {
            siegeNoise = true;
          }
        }
        for (const event of combat) {
          if (event.kind !== "kill") continue;
          const target = enemies.find((e) => e.id === event.target);
          if (target?.kind === "gong-ringer" && stockadeGong.state === "silent") {
            events.push({ kind: "gongDefused", campId: "stockade" });
          }
        }
      }

      // —— 据点触发与清剿 ——
      let nearCamp: Camp | null = null;
      const zoneDist = Math.hypot(player.body.x - stealthZone.x, player.body.z - stealthZone.z);
      for (const camp of camps) {
        if (camp.cleared) continue;
        const d = Math.hypot(player.body.x - camp.x, player.body.z - camp.z);
        const alive = enemies.some((e) => e.id.startsWith(camp.id + "-") && !e.dead);
        const siegeStockade = state.siegeEnabled && camp.id === "stockade";
        if (siegeStockade) {
          const hidden = state.stealthHidden;
          if (d < camp.radius && (!hidden || state.engaged === camp)) nearCamp = camp;
          // 侧路：藏在东侧走廊里绕到寨后，不惊动守军就从里侧把门打开。
          if (!gate.open && stockadeGong.state === "silent" && state.engaged !== camp && !siegeNoise && hidden && zoneDist <= stealthZone.r) {
            openGate("stealth");
          }
          // 被看见或打出声响 → 惊动守军；锣手开始读条（没锣手则没人敲锣）。
          if (!gate.open && state.engaged !== camp) {
            const detected = siegeNoise || (d < camp.radius && !hidden);
            if (detected) {
              state.engaged = camp;
              events.push({ kind: "camp", camp, state: "engaged" });
              if (stockadeGong.state === "silent") {
                const ringer = enemies.find((e) => e.kind === "gong-ringer" && e.id.startsWith("stockade-") && !e.dead);
                if (ringer) {
                  state.ringerChannel = SIEGE_RING_DELAY;
                  events.push({ kind: "gongChannel", campId: "stockade", id: ringer.id, seconds: SIEGE_RING_DELAY });
                } else {
                  feedback("锣手已倒：铜锣没人敲了", 3);
                }
              }
            }
          }
          // 门开即通关（破门闩/破锣/侧路/清光开门）；清光守军也通关（可选）。
          if (gate.open || (!alive && d < camp.radius + 6)) clearCamp(camp, events);
          // 侧路提示只弹一次。
          if (!camp.cleared && !state.engaged && stockadeGong.state === "silent" && hidden && !state.stealthHintShown) {
            state.stealthHintShown = true;
            events.push({ kind: "sidepath" });
          }
          continue;
        }
        if (d < camp.radius) {
          nearCamp = camp;
          if (alive && state.engaged !== camp) {
            state.engaged = camp;
            events.push({ kind: "camp", camp, state: "engaged" });
            if ((camp.id === "stockade" || camp.id === "summit") && api.ringGong(camp.id)) {
              events.push({ kind: "gong", campId: camp.id, state: "alerted" });
            }
          }
        }
        // 收官判定比触发放宽 6 m：最后一刀常常把敌人推倒在圈外，不该因为差半步就白打。
        if (!alive && d < camp.radius + 6) clearCamp(camp, events);
        // 寨门替代通关（仅 siege 关闭时保留旧行为）：破锣后从门洞穿过，不必把寨里人清光。
        if (!camp.cleared && camp.id === "stockade") {
          if (stockadeGong.state === "broken" && Math.abs(player.body.x - camp.x) < 5.5 && player.body.z < camp.z - 4) {
            clearCamp(camp, events);
          }
        }
      }
      if (!nearCamp) state.engaged = null;

      // —— WP3 锣手读条 / 援兵到场 / 寨门开启事件（每 tick 一次） ——
      if (state.siegeEnabled) {
        if (state.ringerChannel > 0) {
          const ringer = enemies.find((e) => e.kind === "gong-ringer" && e.id.startsWith("stockade-") && !e.dead);
          if (stockadeGong.state !== "silent" || !ringer || stockadeCamp.cleared) {
            state.ringerChannel = 0;
          } else if ((ringer.lastHitAt >= 0 && ringer.lastHitAt < 0.45) || ringer.stagger > 0) {
            // 挨打/硬直：读条暂停（命中处理里已把读条重置为满条）。
          } else {
            state.ringerChannel = Math.max(0, state.ringerChannel - dt);
            if (state.ringerChannel <= 0) {
              if (api.ringGong("stockade")) events.push({ kind: "gong", campId: "stockade", state: "alerted" });
            }
          }
        }
        for (const r of reinforce) {
          if (r.state !== "pending") continue;
          r.timer -= dt;
          if (r.timer > 0) continue;
          const camp = camps.find((c) => c.id === r.campId);
          if (!camp || camp.cleared) {
            r.state = "cancelled";
            r.timer = 0;
            continue;
          }
          r.state = "arrived";
          r.timer = 0;
          let added = 0;
          for (const spot of REINFORCE_SPOTS[r.campId]) {
            if (added >= r.count - r.arrived) break;
            const x = camp.x + spot.dx;
            const z = camp.z + spot.dz;
            const enemy = makeFighter({
              id: `${camp.id}-rein-${r.arrived + added}`,
              kind: spot.kind,
              name: spot.kind === "archer" ? "弓手" : spot.kind === "spear-guard" ? "枪手" : "刀匪",
              team: "bandit",
              x, z, y: heightAt(x, z),
              weapon: weaponOf(spot.kind),
              hp: spot.hp,
              damageScale: 0.34,
              aggro: camp.radius + 18,
              leash: camp.radius + 18,
            });
            enemy.home = { x: camp.x, z: camp.z };
            enemies.push(enemy);
            added++;
          }
          r.arrived += added;
          events.push({ kind: "reinforce", campId: r.campId, count: added });
        }
        if (gate.open && !gate.announced) {
          gate.announced = true;
          events.push({ kind: "gate", campId: "stockade", reason: gate.openReason ?? "bar" });
        }
      }

      // —— WP5 隐藏点/神龛（开关打开时；main 不依赖这里，主线不要求发现任何隐藏点） ——
      if (state.secretsEnabled && !player.dead) {
        for (const secret of SECRETS) {
          const dx = player.body.x - secret.x;
          const dz = player.body.z - secret.z;
          if (dx * dx + dz * dz > secret.radius * secret.radius) {
            if (secret.kind === "shrine") state.shrineInside.delete(secret.id);
            continue;
          }
          if (secret.kind === "shrine") {
            // 进圈只触发一次；离开再进才会再次回气/存档。
            if (state.shrineInside.has(secret.id)) continue;
            state.shrineInside.add(secret.id);
            const first = state.shrine[secret.id] === undefined;
            if (first) state.shrine[secret.id] = 0; // 已到过、升级待选
            state.checkpoint = { x: secret.x, z: secret.z };
            player.hp = player.maxHp;
            player.body.hp = player.maxHp;
            player.body.stamina = player.body.maxStamina ?? MAX_STAMINA;
            events.push({ kind: "shrine", id: secret.id, name: secret.name, first, pending: state.shrine[secret.id] === 0 });
            api.save();
          } else if (!state.hidden.includes(secret.id)) {
            state.hidden.push(secret.id);
            if (!state.notes.includes(secret.id)) state.notes.push(secret.id);
            events.push({ kind: "relic", id: secret.id, name: secret.name, relicKind: secret.kind, lines: secret.lines });
            api.save();
          }
        }
      }

      // —— 死亡与重生 ——
      if (player.hp <= 0 && !state.died) {
        state.died = true;
        if (state.learningEnabled) {
          const lessonId = diagnoseDeath(state.fatal);
          if (lessonId) events.push({ kind: "deathLesson", lessonId });
        }
        events.push({ kind: "died" });
      }
      if (state.died) {
        // 保持镜头 0.8 s，然后回到检查点。
        if (state.diedAt === undefined) state.diedAt = state.time;
        if (state.time - state.diedAt > 0.9) {
          api.respawn();
          state.died = false;
          state.diedAt = undefined;
          events.push({ kind: "respawn" });
        }
      }

      // —— 自动存档 ——
      if (state.saveTimer > (state.easy ? 10 : 20)) {
        state.saveTimer = 0;
        // 轻松模式：脱战时把当前站位也记成检查点，山路上的失败更便宜。
        if (state.easy && !state.engaged && !player.dead) {
          state.checkpoint = { x: player.body.x, z: player.body.z };
        }
        if (api.save()) events.push({ kind: "saved", at: state.time });
      }

      if (events.length) {
        const last = events[events.length - 1];
        if (last.kind === "message") state.lastEventText = last.text;
      }
      return events;
    },
    setWeapon(weapon) {
      state.weapon = weapon;
      player.weapon = weapon;
      player.strike = WEAPON_MOVES[weapon].length - 1;
    },
    setEasy(on) {
      state.easy = on;
      player.damageTaken = on ? 0.6 : 1;
    },
    get easy() {
      return state.easy;
    },
    setSecretsEnabled(on) {
      state.secretsEnabled = on;
      state.shrineInside.clear();
      if (on) state.quiver = quiverCap;
    },
    setEnemiesEnabled(on) {
      if (state.enemiesEnabled === on) return;
      state.enemiesEnabled = on;
      resetDirector(director);
      fillEnemies(enemies, camps, outpost, on, state.siegeEnabled, state.fullEnabled, state.warEnabled || state.assaultEnabled);
      state.arrows.length = 0;
      state.engaged = null;
      state.flee.clear();
      state.ringerChannel = 0;
    },
    setSiegeEnabled(on) {
      if (state.siegeEnabled === on) return;
      state.siegeEnabled = on;
      siegeActive = on;
      resetSiegeRuntime(false);
      if (on) {
        for (const g of gongs) g.state = "silent";
        if (stockadeCamp.cleared) {
          gate.open = true;
          gate.openReason = "cleared";
          gate.openAt = state.time;
          gate.barBroken = true;
          gate.hp = 0;
          gate.announced = true;
        }
      }
      resetDirector(director);
      fillEnemies(enemies, camps, outpost, state.enemiesEnabled, on, state.fullEnabled, state.warEnabled || state.assaultEnabled);
      state.arrows.length = 0;
      state.engaged = null;
    },
    setTempoEnabled(on) {
      if (state.tempoEnabled === on) return;
      state.tempoEnabled = on;
      // 运行时切换只改判定开关；不重填敌人、不清 learned、不消费随机。
      (terrain as { tempo?: boolean }).tempo = on;
      if (!on) {
        // 关掉时清掉进行中的滑步/露出/准备态（含旧 slipSeq，避免残留落空）。
        for (const f of [player, ...enemies]) {
          f.slipT = 0;
          f.slipExposed = 0;
          f.slipReady = false;
          f.slipSeq = 0;
          f.slipSeen = 0;
          f.slipMoved = 0;
        }
      }
    },
    setLearningEnabled(on) {
      state.learningEnabled = on;
    },
    setSlopeEnabled(on) {
      if (state.slopeEnabled === on) return;
      state.slopeEnabled = on;
      // 运行时切换只改判定开关；不重填敌人、不消费随机。
      (terrain as { slope?: boolean }).slope = on;
    },
    setFullEnabled(on) {
      if (state.fullEnabled === on) return;
      state.fullEnabled = on;
      (terrain as { v2?: boolean }).v2 = on;
      // 导演名额/间隔与敌人伤害系数随 v2 切换；同时清空 v2 临时状态，重填未清据点守军。
      director.maxAttackers = on ? 3 : 2;
      director.gap = on ? 0.45 : 0.7;
      resetDirector(director);
      fillEnemies(enemies, camps, outpost, state.enemiesEnabled, state.siegeEnabled, on, state.warEnabled || state.assaultEnabled);
      for (const f of [player, ...enemies, ...(state.training ? [state.training] : [])]) {
        f.riposte = 0;
        f.disarmed = 0;
      }
      state.arrows.length = 0;
      state.engaged = null;
      state.flee.clear();
      state.ringerChannel = 0;
    },
    setWarEnabled(on) {
      if (state.warEnabled === on) return;
      state.warEnabled = on;
      resetDirector(director);
      fillEnemies(enemies, camps, outpost, state.enemiesEnabled, state.siegeEnabled, state.fullEnabled, on || state.assaultEnabled);
      state.arrows.length = 0;
      state.engaged = null;
      state.flee.clear();
      state.ringerChannel = 0;
    },
    setAssaultEnabled(on) {
      if (state.assaultEnabled === on) return;
      state.assaultEnabled = on;
      state.assault = {};
      state.alliesSpawned = false;
      state.allyDown = {};
      state.generalGuard = {};
      state.bossPhase = 1;
      state.bossArchers = false;
      for (let i = enemies.length - 1; i >= 0; i--) {
        if (enemies[i].team === "player" && enemies[i].id.startsWith("ally-")) enemies.splice(i, 1);
      }
      resetDirector(director);
      fillEnemies(enemies, camps, outpost, state.enemiesEnabled, state.siegeEnabled, state.fullEnabled, state.warEnabled || state.assaultEnabled);
      state.arrows.length = 0;
      state.engaged = null;
      state.flee.clear();
      state.ringerChannel = 0;
    },
    upgradeShrine(id, stat) {
      const secret = secretById(id);
      if (!secret || secret.kind !== "shrine") return false;
      // 只有「已到过（0）且还没选过」的神龛能升级一次。
      if (state.shrine[id] !== 0) return false;
      if (!isShrineStat(stat)) return false;
      const before = bonuses;
      state.shrine[id] = SHRINE_STAT_CODE[stat];
      bonuses = shrineBonuses(state.shrine);
      const gainedHp = bonuses.maxHp - before.maxHp;
      player.maxHp = bonuses.maxHp;
      if (gainedHp > 0) player.hp = Math.min(player.maxHp, player.hp + gainedHp);
      player.body.maxHp = player.maxHp;
      player.body.hp = player.hp;
      player.body.maxStamina = bonuses.maxStamina;
      if (stat === "stamina") player.body.stamina = bonuses.maxStamina;
      const gainedQuiver = bonuses.quiverCap - before.quiverCap;
      quiverCap = bonuses.quiverCap;
      if (gainedQuiver > 0) state.quiver = Math.min(quiverCap, state.quiver + gainedQuiver);
      api.save();
      return true;
    },
    awardFragment(id) {
      if (!FRAGMENTS[id] || state.fragments.includes(id)) return false;
      state.fragments.push(id);
      return true;
    },
    setEnding(ending) {
      if (ending !== "give" && ending !== "burn" && ending !== "read") return false;
      state.ending = ending;
      api.save();
      return true;
    },
    ringGong(campId) {
      const gong = state.gongs.find((g) => g.campId === campId);
      if (!gong || gong.state !== "silent") return false;
      gong.state = "alerted";
      const camp = camps.find((c) => c.id === campId);
      if (camp) {
        for (const e of enemies) {
          if (!e.dead && e.id.startsWith(campId + "-")) {
            e.aggro = camp.radius + 18;
            e.leash = camp.radius + 18;
          }
        }
      }
      if (state.siegeEnabled) {
        if (campId === "stockade") state.ringerChannel = 0;
        // 锣响 → 援兵 7 s 后到场；这 7 s 内射落铜锣即取消（strikeGong 里处理）。
        const r = reinforce.find((x) => x.campId === campId);
        if (r) {
          r.state = "pending";
          r.timer = r.delay;
          r.arrived = 0;
        }
      }
      return true;
    },
    strikeGong(campId) {
      const gong = state.gongs.find((g) => g.campId === campId);
      if (!gong || gong.state === "broken") return false;
      gong.state = "broken";
      const camp = camps.find((c) => c.id === campId);
      if (camp) {
        for (const e of enemies) {
          if (!e.dead && e.id.startsWith(campId + "-")) {
            e.aggro = camp.radius + 4;
            e.leash = camp.radius + 4;
            e.giveUp = Math.max(e.giveUp, 3);
          }
        }
      }
      if (state.siegeEnabled) {
        if (campId === "stockade") state.ringerChannel = 0;
        cancelReinforce(campId);
        // 破锣即开寨门（三选一里的“破锣”）；门开后的通关与逃散在下一帧据点逻辑里结算。
        if (campId === "stockade") openGate("gong");
      }
      return true;
    },
    save() {
      if (typeof localStorage === "undefined") return false;
      if (player.dead || player.hp <= 0) return false;
      const data: SaveData = {
        version: SAVE_VERSION,
        x: player.body.x,
        z: player.body.z,
        hp: Math.round(player.hp),
        weapon: state.weapon,
        cleared: camps.filter((c) => c.cleared).map((c) => c.id),
        checkpoint: state.checkpoint,
        playSeconds: Math.round(state.time),
        fragments: state.fragments,
        notes: state.notes,
        hidden: state.hidden,
        shrine: state.shrine,
        ending: state.ending,
        learned: [...state.learned],
      };
      try {
        localStorage.setItem(SAVE_KEY, JSON.stringify(data));
        return true;
      } catch {
        return false;
      }
    },
    respawn() {
      const x = state.checkpoint.x;
      const z = state.checkpoint.z;
      player.hp = player.maxHp;
      player.dead = false;
      player.phase = "idle";
      player.timer = 0;
      player.cooldown = 0;
      player.body = makeBody(x, heightAt(x, z), z, player.maxHp);
      player.body.radius = 0.3;
      // 未清掉的据点全部复原：死亡要有代价，但不能把已清的战果清零。
      fillEnemies(enemies, camps, outpost, state.enemiesEnabled, state.siegeEnabled, state.fullEnabled, state.warEnabled || state.assaultEnabled);
      resetDirector(director);
      state.arrows.length = 0;
      state.engaged = null;
      state.fatal = null;
      // 攻坚模式：死亡后本段攻坚状态归零（将军/亲卫/伏兵/援兵/士气重新开始），义军复活并在检查点旁重整。
      if (state.assaultEnabled) {
        state.assault = {};
        state.generalGuard = {};
        state.bossPhase = 1;
        state.bossArchers = false;
        state.allyDown = {};
        let ak = 0;
        for (const e of enemies) {
          if (e.team !== "player" || !e.id.startsWith("ally-")) continue;
          e.hp = e.maxHp;
          e.dead = false;
          e.stagger = 0;
          e.phase = "idle";
          e.timer = 0;
          const ax = x + (ak === 1 ? 1.5 : -1.5);
          const az = z - 1.5 - ak * 0.9;
          e.body.x = ax;
          e.body.z = az;
          e.body.y = heightAt(ax, az);
          ak++;
        }
      }
      state.shrineInside.clear();
      state.quiver = quiverCap;
      if (state.siegeEnabled) {
        // 寨门未开时重来：门闩复原、铜锣回静音；已开的寨门保持打开。
        resetSiegeRuntime(stockadeCamp.cleared);
        if (!stockadeCamp.cleared) stockadeGong.state = "silent";
      }
      const respawnBonuses = shrineBonuses(state.shrine);
      player.body.maxStamina = respawnBonuses.maxStamina;
      player.body.stamina = respawnBonuses.maxStamina;
    },
    reset() {
      try {
        localStorage.removeItem(SAVE_KEY);
        localStorage.removeItem(SAVE_KEY_V2);
      } catch {
        // 忽略：隐私模式下 localStorage 会抛错，重置内存状态仍然有效。
      }
      const x = START.x;
      const z = START.z;
      state.checkpoint = { x, z };
      // WP3/WP4：重新开始时寨门、门闩、铜锣、援兵、逃散一并复原。
      resetSiegeRuntime(false);
      for (const g of gongs) g.state = "silent";
      // WP5：重新开始时，路引/笔记/隐藏点/神龛升级/结局与箭袋一并清空。
      state.fragments.length = 0;
      state.notes.length = 0;
      state.hidden.length = 0;
      state.learned.length = 0;
      for (const key of Object.keys(state.shrine)) delete state.shrine[key];
      state.ending = null;
      state.shrineInside.clear();
      bonuses = shrineBonuses(state.shrine);
      quiverCap = bonuses.quiverCap;
      state.quiver = quiverCap;
      player.maxHp = bonuses.maxHp;
      player.hp = player.maxHp;
      player.dead = false;
      player.body = makeBody(x, heightAt(x, z), z, player.maxHp);
      player.body.maxStamina = bonuses.maxStamina;
      player.body.stamina = bonuses.maxStamina;
      for (const camp of camps) camp.cleared = false;
      state.weapon = "sword";
      player.weapon = "sword";
      api.respawn();
    },
  };
  return api;
}

function turn(from: number, to: number, maxStep: number) {
  let gap = to - from;
  while (gap > Math.PI) gap -= Math.PI * 2;
  while (gap < -Math.PI) gap += Math.PI * 2;
  return from + Math.sign(gap) * Math.min(Math.abs(gap), maxStep);
}
