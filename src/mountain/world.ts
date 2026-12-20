// 山地模式的世界状态：据点、敌人编组、存档、死亡重生。
//
// 关卡不再「切场景」：整座山是一个坐标系，玩家走到哪、打到哪。
// 六个据点沿上山路布置，清掉一个就地存档；死亡从最后一个已清据点重来。
//
// 存档只写 localStorage：原型阶段不动后端，也不碰仓库里的回放/契约。

import type { WeaponId } from "../../contracts/v2/realtime.ts";
import {
  makeFighter,
  pickTarget,
  launchArrow,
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
} from "./combat.ts";
import {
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

export type EnemyKind = "spear-guard" | "saber-bandit" | "archer" | "shield-bandit" | "swift-bandit";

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
  /** 群战导演只读快照：当前占名额者、上次起手时刻、环位（探针/测试用）。 */
  director: DirectorView;
  setEnemiesEnabled(on: boolean): void;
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

function makeWorldTerrain(scatter: Scatter, outpost: Outpost): CombatWorld {
  return {
    heightAt,
    slopeAt,
    walkableAt,
    waterDepthAt,
    waterLevel: LAKE.level,
    // 树石与寨墙都要挡人：两边的碰撞是同一份数据生成出来的。
    blockedAt: (x, z, radius) => scatter.blockedAt(x, z, radius) || outpost.blockedAt(x, z, radius),
    bounds: { minX: -WORLD_HALF + 6, maxX: WORLD_HALF - 6, minZ: -WORLD_HALF + 6, maxZ: WORLD_HALF - 6 },
    blocksSight(ax, ay, az, bx, by, bz) {
      // 山脊挡刀/挡箭，寨墙与厅堂的木石也挡；门洞按真实几何留空。
      return raycastTerrain(ax, ay, az, bx, by, bz) !== null
        || outpostBlocksSegment(outpost, ax, ay, az, bx, by, bz);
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
  if (kind === "archer") return "bow";
  return "sword";
}

/** 名牌上的名字：匪首单独拎出来，别再和杂兵一样叫「枪手」。 */
function enemyName(spec: EnemySpec) {
  if (spec.boss) return "匪首";
  if (spec.kind === "archer") return "弓手";
  if (spec.kind === "spear-guard") return "枪手";
  if (spec.kind === "shield-bandit") return "盾匪";
  if (spec.kind === "swift-bandit") return "快刀手";
  return "刀匪";
}

/** 按据点编组（受 WP6 开关影响）填满敌人列表；createWorld / respawn / 运行时开关共用。 */
function fillEnemies(out: Fighter[], camps: readonly Camp[], outpost: Outpost, enemiesEnabled: boolean): void {
  out.length = 0;
  let seq = 0;
  for (const camp of camps) {
    if (camp.cleared) continue;
    for (const spec of campEnemies(camp, enemiesEnabled)) {
      const point = spawnPoint(camp, spec, outpost);
      const enemy = makeFighter({
        id: `${camp.id}-${seq++}`,
        kind: spec.kind,
        name: enemyName(spec),
        team: "bandit",
        x: point.x, z: point.z, y: point.y,
        weapon: weaponOf(spec.kind),
        hp: spec.hp ?? 100,
        boss: spec.boss,
        // 驿站原版的敌人一下 18-20 伤：匪首比杂兵重一点，但不能两下打死满血玩家。
        // 快刀手是「攻高血薄」的连斩型：一套三刀（前两刀可弹反/格挡，第三刀红刀收尾）约 96 伤，
        // 站着对砍或拿慢兵器硬拼会死；弹反/翻滚零伤，长兵器（枪）或远程（弓）能抢死它。
        damageScale: spec.boss ? 0.4 : spec.kind === "swift-bandit" ? 1.1 : 0.34,
        aggro: camp.radius + 10,
        // 追出据点 2 m 就回头：玩家退到圈外能脱战回血，而不是被一路追杀到山脚。
        leash: camp.radius + 2,
      });
      enemy.home = { x: camp.x, z: camp.z };
      out.push(enemy);
    }
  }
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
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
  const terrain = makeWorldTerrain(scatter, outpost);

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
  fillEnemies(enemies, camps, outpost, enemiesEnabled);
  const director: Director = createDirector();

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
    quiver: quiverCap,
    shrineInside: new Set<string>(),
  };
  (terrain as CombatWorld & { gongs?: readonly Gong[] }).gongs = gongs;

  // 体力耗尽/撞墙/上岸的提示做节流，避免贴着墙走时每帧弹一条。
  let lastFeedbackAt = -99;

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
            player.hp = Math.max(0, player.hp - event.damage);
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
      for (const enemy of enemies) {
        if (enemy.dead) continue;
        if (Math.hypot(enemy.body.x - player.body.x, enemy.body.z - player.body.z) > 70) continue;
        stepFighter(enemy, fighters, terrain, dt, combat);
        updateAI(enemy, player, fighters, terrain, dt, combat, state.enemiesEnabled ? director : undefined);
      }
      stepFighter(player, fighters, terrain, dt, combat);
      stepArrows(state.arrows, fighters, terrain, dt, combat);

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
        let aim: { x: number; y: number; z: number };
        if (target) {
          aim = { x: target.body.x, y: target.body.y + 1.05, z: target.body.z };
        } else {
          aim = {
            x: owner.body.x + Math.sin(owner.yaw) * 14,
            y: owner.body.y + 1.2,
            z: owner.body.z + Math.cos(owner.yaw) * 14,
          };
        }
        state.arrows.push(launchArrow(`arrow-${state.arrowSeq++}`, owner, aim, 24 * owner.damageScale));
      }
      for (const event of combat) events.push(event);

      // —— 据点触发与清剿 ——
      let nearCamp: Camp | null = null;
      for (const camp of camps) {
        if (camp.cleared) continue;
        const d = Math.hypot(player.body.x - camp.x, player.body.z - camp.z);
        const alive = enemies.some((e) => e.id.startsWith(camp.id + "-") && !e.dead);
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
        if (!alive && d < camp.radius + 6) {
          camp.cleared = true;
          state.engaged = null;
          state.checkpoint = { x: camp.x, z: camp.z };
          player.hp = Math.min(player.maxHp, player.hp + 25);
          events.push({ kind: "camp", camp, state: "cleared" });
          if (api.awardFragment(camp.id)) {
            const f = FRAGMENTS[camp.id];
            if (f) events.push({ kind: "fragment", id: camp.id, title: f.title, text: f.text });
          }
          api.save();
        }
        // 寨门替代通关：破锣后从门洞穿过，不必把寨里人清光。
        if (!camp.cleared && camp.id === "stockade") {
          const gong = state.gongs.find((g) => g.campId === "stockade");
          if (gong?.state === "broken" && Math.abs(player.body.x - camp.x) < 5.5 && player.body.z < camp.z - 4) {
            camp.cleared = true;
            state.engaged = null;
            state.checkpoint = { x: camp.x, z: camp.z };
            player.hp = Math.min(player.maxHp, player.hp + 25);
            events.push({ kind: "camp", camp, state: "cleared" });
            if (api.awardFragment(camp.id)) {
              const f = FRAGMENTS[camp.id];
              if (f) events.push({ kind: "fragment", id: camp.id, title: f.title, text: f.text });
            }
            api.save();
          }
        }
      }
      if (!nearCamp) state.engaged = null;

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
      fillEnemies(enemies, camps, outpost, on);
      state.arrows.length = 0;
      state.engaged = null;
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
      fillEnemies(enemies, camps, outpost, state.enemiesEnabled);
      resetDirector(director);
      state.arrows.length = 0;
      state.engaged = null;
      state.shrineInside.clear();
      state.quiver = quiverCap;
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
      // WP5：重新开始时，路引/笔记/隐藏点/神龛升级/结局与箭袋一并清空。
      state.fragments.length = 0;
      state.notes.length = 0;
      state.hidden.length = 0;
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
