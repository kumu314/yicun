// 山地模式的战斗层：在真实坡度上结算近战与箭矢。
//
// 与驿站战斗（engine/sim.ts）的关系：
//   - 数值、招式计时、扇区角度全部沿用 engine/weapons.ts，不另立一套手感；
//   - 但命中改在三维里算：先按「兵器长度」做球面可达，再判水平扇面。
//     所以站在坡上砍坡下的人，够不够得着由高度差自己决定——不是加一个「垂直容差」魔法数。
//   - 箭矢带重力，按抛物线飞；山脊会真的挡住箭（逐段采样地形）。
//
// 这一层同样不依赖 Babylon，可以在 Node 里做确定性回放。

import type { WeaponId } from "../../contracts/v2/realtime.ts";
import { weapons } from "../engine/weapons.ts";
import { WEAPON_MOVES } from "./moves.ts";
import { hashSeed, nextRandom } from "./rng.ts";
import { beginAttack, canStartAttack, ringPoint, type Director } from "./director.ts";
import {
  BODY_RADIUS,
  type Body,
  WALK_SPEED,
  makeBody,
  stepBody,
  type TerrainWorld,
} from "./physics.ts";

export type Team = "player" | "bandit";
export type Phase = "idle" | "windup" | "active" | "recover";
export type AttackKind = "normal" | "red" | "break";
export type AIState = "camp" | "chase" | "strafe" | "return";

export type Fighter = {
  id: string;
  name: string;
  /** 原型种类（spear-guard / saber-bandit / archer / shield-bandit / swift-bandit）；外观染色与规则靠它区分。 */
  kind: string;
  team: Team;
  body: Body;
  yaw: number;
  hp: number;
  maxHp: number;
  weapon: WeaponId;
  phase: Phase;
  timer: number;
  cooldown: number;
  guard: boolean;
  stagger: number;
  dead: boolean;
  boss: boolean;
  damageScale: number;
  aggro: number;
  /** 离老窝的最大距离：追到这个圈就回头，玩家才有拉开距离脱战的可能。 */
  leash: number;
  home: Readonly<{ x: number; z: number }>;
  ai: AIState;
  wander: number;
  strafe: number;
  lastHitAt: number;
  /** 想走却没走动的时间（秒）：攒够就沿等高线绕一段，别在陡坎前原地磨。 */
  stall: number;
  /** 绕行剩余时间（秒）；> 0 时朝向改成切线方向。 */
  detour: number;
  detourSign: 1 | -1;
  detourCount: number;
  /** 连续绕行次数与这一轮追击的最佳距离：长时间没接近就放弃这道坎，不原地磨。 */
  detourStreak: number;
  chaseBest: number;
  /** 这一轮追击连续没更接近目标的秒数：超过阈值就放弃，不绕着崖磨。 */
  chaseNoProgress: number;
  /** 放弃追击后的冷静期（秒），期内不再被同一目标重新拉回墙前。 */
  giveUp: number;
  /** 招式变体序号：按 weapon 在 moves.ts 的招式表里轮换（四种兵器各 4 招）。 */
  strike: number;
  /** 当前这一招的读法：白招 / 红光危招 / 破防招。 */
  attackKind: AttackKind;
  /** 重击（玩家长按斩）标记：破防值更高。 */
  heavy: boolean;
  /** 破绽条 0..postureMax；完美弹反/格挡累积，满了可处决。 */
  posture: number;
  postureMax: number;
  /** 架势崩溃且可处决的剩余时间（秒）。 */
  executable: number;
  /** 按住守之后的秒数；用于完美弹反窗口。 */
  guardAge: number;
  /** 完美弹反窗口（秒）：桌面 0.15，触屏 0.20–0.22。 */
  parryWindow: number;
  /** 翻滚剩余时间（秒）与无敌帧剩余时间（秒）。 */
  rollTimer: number;
  invulnerable: number;
  rollYaw: number;
  /** 输入缓冲：收招前按下的攻击/翻滚/格挡，在恢复后短窗口内兑现。 */
  buffer: "attack" | "roll" | "guard" | null;
  bufferTimer: number;
  guardBuffer: number;
  /** 受到伤害倍率（轻松模式 0.6）。 */
  damageTaken: number;
  /** 敌人自己的种子 PRNG 状态（由 id 播种，判定路径不用 Math.random）。 */
  rngState: number;
  /** WP6 盾匪：是否持盾、盾被破后还要多久才重新举起（秒）。 */
  shield: boolean;
  shieldBroken: number;
  /** WP6 快刀手：连招还剩几次续斩；0 = 当前不是连招中。 */
  comboLeft: number;
  /** 寨门 PROBE：固定在门楼高处只放冷箭、不追不退（siege 开关）。 */
  posted: boolean;
  /** tempo：每次真正起手 +1；滑步/滑步准备状态（默认全零，关时无行为）。 */
  attackSeq: number;
  slipSeen: number;
  slipSeq: number;
  slipStartX: number;
  slipStartZ: number;
  slipMoved: number;
  slipT: number;
  slipDir: 1 | -1;
  slipDirX: number;
  slipDirZ: number;
  slipExposed: number;
  slipReady: boolean;
  /** full/v2：剑弹反后的反击窗口（秒）；窗口内下一记命中加伤并额外削破绽。 */
  riposte: number;
  /** full/v2：被鞭重击缴械的剩余秒数；> 0 时不能起手，近战后撤。 */
  disarmed: number;
};

export type Arrow = {
  id: string;
  team: Team;
  owner: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  ttl: number;
  damage: number;
  /** full/v2：长按重射的箭（更高伤害、更强打断）。 */
  heavy?: boolean;
};

export type CombatWorld = TerrainWorld &
  Readonly<{
    /** 两点之间是否被山体挡视线（胸高）。 */
    blocksSight(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean;
    /** 可被箭射落的铜锣目标（WP3）。 */
    gongs?: readonly Readonly<{ campId: string; x: number; y: number; z: number; r: number }>[];
    /** 读枪·滑步开关（tempo）：缺省/undefined 等价于关，不能靠「有 slopeAt」推断开启。 */
    tempo?: boolean;
    /** 坡地失衡开关（slope）：缺省/undefined 等价于关。 */
    slope?: boolean;
    /** full/v2 战斗重制（武器独有动词/敌人压力/玩家断招）：缺省/undefined 等价于关。 */
    v2?: boolean;
  }>;

export type CombatEvent =
  | Readonly<{ kind: "swing"; fighter: string; weapon: WeaponId; attackKind: AttackKind }>
  | Readonly<{ kind: "hit"; fighter: string; target: string; damage: number; x: number; y: number; z: number; unblockable?: boolean; fromBack?: boolean; riposte?: boolean }>
  | Readonly<{ kind: "block"; fighter: string; target: string; x: number; y: number; z: number; damage?: number }>
  | Readonly<{ kind: "shieldBlock"; fighter: string; target: string; x: number; y: number; z: number }>
  | Readonly<{ kind: "shieldBreak"; fighter: string; target: string; x: number; y: number; z: number }>
  | Readonly<{ kind: "disarm"; fighter: string; target: string; x: number; y: number; z: number }>
  | Readonly<{ kind: "parry"; fighter: string; target: string; x: number; y: number; z: number }>
  | Readonly<{ kind: "guardBreak"; fighter: string; target: string; x: number; y: number; z: number }>
  | Readonly<{ kind: "execute"; fighter: string; target: string; x: number; y: number; z: number }>
  | Readonly<{ kind: "roll"; fighter: string }>
  | Readonly<{ kind: "kill"; target: string; by: string }>
  | Readonly<{ kind: "shot"; owner: string; weapon: WeaponId }>
  | Readonly<{ kind: "arrowHit"; owner: string; target: string; damage: number; interrupt?: boolean }>
  | Readonly<{ kind: "arrowMiss"; x: number; y: number; z: number }>
  | Readonly<{ kind: "gongHit"; campId: string }>
  | Readonly<{ kind: "sidestep"; fighter: string; dir: 1 | -1; attackSeq: number }>;

const TICKS_PER_SECOND = 30;
const CHEST = 1.05;
const HIT_RADIUS = 0.42;
export const PARRY_WINDOW_DESKTOP = 0.15;
export const PARRY_WINDOW_TOUCH = 0.21;
export const ROLL_IFRAMES = 0.24;
export const ROLL_DURATION = 0.42;
export const ROLL_STAMINA = 18;
export const POSTURE_MAX = 100;
export const HEAVY_HOLD = 0.35;
/** WP6 盾匪：正面盾弧半角（约 60°）；正面轻击/箭矢被挡，重击/绕后/鞭扫破防。 */
export const SHIELD_ARC = 1.05;
/** 盾被破后落下的时间（秒），期间正面也能打中；到时重新举起。 */
export const SHIELD_BREAK_TIME = 2.6;
/** 快刀手一套连招的刀数（首斩 + 2 次续斩）与续斩间隔。 */
export const SWIFT_COMBO = 3;
export const SWIFT_CHAIN_GAP = 0.06;
export const SWIFT_COOLDOWN = 1.15;
/** 盾匪举盾时的转身速度（rad/s）：低于玩家冲刺绕圈的角速度，绕后才有窗口。 */
export const SHIELD_TURN = 2.6;

// —— full/v2 战斗重制（缺省/关时不进入任何分支） ——
// 目标：玩家不再是「挨打继续挥刀」的霸体，四件兵器各有一手不可替代的活：
//   剑：弹反后 2.2 s 反击窗（下一击 ×1.6、削破绽 +25），举守可拨箭并反射；
//   枪：重刺破盾更久（盾落 3.4 s）、击退 + 削破绽，长杆拒马；
//   鞭：重扫缴械（非首领近战 3.2 s 不能起手、后撤），横扫大扇面；
//   弓：箭矢打断一切起手（含快刀手连斩与首领红刀），重箭 ×1.55、打断更狠。
export const V2_PLAYER_STAGGER = 0.22;
export const V2_SWIFT_STAGGER = 0.34;
export const V2_PLAYER_INTERRUPT_COOLDOWN = 0.22;
export const V2_RIPOSTE_WINDOW = 2.2;
export const V2_RIPOSTE_DAMAGE = 1.6;
export const V2_RIPOSTE_POSTURE = 25;
export const V2_ARROW_DEFLECT_POSTURE = 20;
export const V2_ARROW_DEFLECT_DAMAGE = 24;
export const V2_DISARM_TIME = 3.2;
export const V2_DISARM_STAGGER = 0.45;
export const V2_SPEAR_BREAK_SCALE = 1.3;
export const V2_SPEAR_POSTURE = 20;
export const V2_SPEAR_SHOVE = 0.9;
export const V2_ARROW_HEAVY_SCALE = 1.55;
export const V2_ARROW_INTERRUPT_STAGGER = 0.45;
export const V2_ARROW_HEAVY_STAGGER = 0.7;
export const V2_ARROW_INTERRUPT_POSTURE = 20;
export const V2_ARROW_HEAVY_POSTURE = 30;
export const V2_ARROW_INTERRUPT_COOLDOWN = 0.5;
export const V2_ENEMY_COOLDOWN_SWORD = 0.65;
export const V2_ENEMY_COOLDOWN_SWIFT = 0.95;
export const V2_ENEMY_COOLDOWN_OTHER = 0.85;

/** v2 枪重刺的击退：沿刺击方向推 dist 米，只推到可走、无水深、没障碍的落点。 */
function shoveTarget(world: CombatWorld, target: Fighter, ux: number, uz: number, dist: number) {
  const bounds = world.bounds ?? { minX: -250, maxX: 250, minZ: -250, maxZ: 250 };
  const free = (x: number, z: number) => {
    if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) return false;
    if (!world.walkableAt(x, z)) return false;
    if (world.waterDepthAt(x, z) > 0.35) return false;
    if (world.blockedAt?.(x, z, 0.42)) return false;
    if (Math.abs(world.heightAt(x, z) - target.body.y) > 0.9) return false;
    return true;
  };
  for (const frac of [1, 0.6, 0.3]) {
    const nx = target.body.x + ux * dist * frac;
    const nz = target.body.z + uz * dist * frac;
    if (free(nx, nz)) {
      target.body.x = nx;
      target.body.z = nz;
      target.body.y = world.heightAt(nx, nz);
      return true;
    }
  }
  return false;
}

// —— tempo：读枪·滑步（Wave 1；默认关不进入任何分支） ——
export const SLIP_RANGE_MIN = 0.9;
export const SLIP_RANGE_MAX = 3.6;
export const SLIP_ARC = 0.9;
export const SLIP_LEN = 1.9;
export const SLIP_MOVE_SEC = 0.30;
export const SLIP_EXPOSED_SEC = 0.30;
export const SLIP_MOVE_MIN = 1.2;
export const SLIP_MAX_SLOPE = 0.35;
export const SLIP_SPEED = 6.8;

// —— T2 坡地失衡（默认关不进入任何分支） ——
// 持枪（kind === "thrust"）站在陡坡上时扇面半角收窄：攻击者脚底坡度 ≤ 0.42 rad 不收窄，
// 0.42→0.68 线性收窄到 ×0.62，≥ 0.68 封顶。只缩放兵器表里的 spec.halfAngle，
// 既有 +0.1 容差保留；处决 tryExecute 不吃这项衰减。
export const SLOPE_START = 0.42;
export const SLOPE_FULL = 0.68;
export const SLOPE_CONE_MIN = 0.62;

/** 坡度对刺击半角的缩放系数：1（平地/缓坡）→ 0.62（陡坡封顶）。 */
export function spearSlopeScale(slopeRad: number): number {
  if (!(slopeRad > SLOPE_START)) return 1;
  if (slopeRad >= SLOPE_FULL) return SLOPE_CONE_MIN;
  const t = (slopeRad - SLOPE_START) / (SLOPE_FULL - SLOPE_START);
  return 1 - (1 - SLOPE_CONE_MIN) * t;
}

export type ReservedSpot = Readonly<{ x: number; z: number }>;

function slipVector(awayX: number, awayZ: number, dir: 1 | -1) {
  // 斜后侧：横向 0.88 + 远离 0.47（约 62°），所以「侧后有没有落脚路径」才决定能否滑。
  const leftX = awayZ;
  const leftZ = -awayX;
  const vx = leftX * dir * 0.88 + awayX * 0.47;
  const vz = leftZ * dir * 0.88 + awayZ * 0.47;
  const len = Math.hypot(vx, vz) || 1;
  return { x: vx / len, z: vz / len };
}

/** 滑步落脚位移（单位向量 × SLIP_LEN）。 */
export function slipOffset(enemyX: number, enemyZ: number, playerX: number, playerZ: number, dir: 1 | -1) {
  const dx = enemyX - playerX;
  const dz = enemyZ - playerZ;
  const dist = Math.hypot(dx, dz) || 1;
  const v = slipVector(dx / dist, dz / dist, dir);
  return { x: v.x * SLIP_LEN, z: v.z * SLIP_LEN, ux: v.x, uz: v.z };
}

/**
 * 滑步准备态判定（纯函数）：敌人自身状态 + 斜后侧扫掠三点是否有落脚路径。
 * 不含「玩家是否持枪/在正面 3.6 m」——那是实际触发与名牌显示的条件。
 */
export function slipReadiness(
  f: Fighter,
  player: Fighter,
  fighters: readonly Fighter[],
  world: CombatWorld,
  reserved: readonly ReservedSpot[] = [],
): { ready: boolean; dirs: (1 | -1)[] } {
  if (f.phase !== "idle" || f.stagger > 0 || f.cooldown > 0 || f.slipT > 0 || f.slipExposed > 0) return { ready: false, dirs: [] };
  if (f.posted || f.weapon === "bow" || f.team === player.team || f.kind.startsWith("training") || f.kind === "gong-ringer") return { ready: false, dirs: [] };
  const dx = f.body.x - player.body.x;
  const dz = f.body.z - player.body.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 1e-4) return { ready: false, dirs: [] };
  const awayX = dx / dist;
  const awayZ = dz / dist;
  const baseY = f.body.y;
  const bounds = world.bounds ?? { minX: -250, maxX: 250, minZ: -250, maxZ: 250 };
  const free = (x: number, z: number, maxRise: number) => {
    if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) return false;
    if (!world.walkableAt(x, z)) return false;
    if ((world.waterDepthAt?.(x, z) ?? 0) > 0) return false;
    if (world.slopeAt(x, z) > SLIP_MAX_SLOPE) return false;
    if (world.blockedAt?.(x, z, 0.42)) return false;
    if (Math.abs(world.heightAt(x, z) - baseY) > maxRise) return false;
    for (const o of fighters) {
      if (o === f || o.dead) continue;
      const ddx = o.body.x - x;
      const ddz = o.body.z - z;
      if (ddx * ddx + ddz * ddz <= 0.75 * 0.75) return false;
    }
    for (const r of reserved) {
      const ddx = r.x - x;
      const ddz = r.z - z;
      if (ddx * ddx + ddz * ddz <= 0.75 * 0.75) return false;
    }
    return true;
  };
  const dirs: (1 | -1)[] = [];
  for (const dir of [1, -1] as const) {
    const v = slipVector(awayX, awayZ, dir);
    const p1x = f.body.x + v.x * SLIP_LEN * 0.25;
    const p1z = f.body.z + v.z * SLIP_LEN * 0.25;
    const p2x = f.body.x + v.x * SLIP_LEN * 0.5;
    const p2z = f.body.z + v.z * SLIP_LEN * 0.5;
    const p3x = f.body.x + v.x * SLIP_LEN;
    const p3z = f.body.z + v.z * SLIP_LEN;
    if (free(p1x, p1z, 0.35) && free(p2x, p2z, 0.35) && free(p3x, p3z, 0.45)) dirs.push(dir);
  }
  return { ready: dirs.length > 0, dirs };
}

export function phaseSeconds(weapon: WeaponId) {
  const spec = weapons[weapon];
  return {
    windup: spec.windup / TICKS_PER_SECOND,
    active: spec.active / TICKS_PER_SECOND,
    recover: spec.recovery / TICKS_PER_SECOND,
  };
}

export function makeFighter(input: {
  id: string;
  name?: string;
  kind?: string;
  team: Team;
  x: number;
  z: number;
  y: number;
  weapon: WeaponId;
  hp?: number;
  boss?: boolean;
  damageScale?: number;
  aggro?: number;
  leash?: number;
  yaw?: number;
  shield?: boolean;
  posted?: boolean;
}): Fighter {
  const body = makeBody(input.x, input.y, input.z, input.hp ?? 100);
  body.radius = BODY_RADIUS;
  return {
    id: input.id,
    name: input.name ?? input.id,
    kind: input.kind ?? input.weapon,
    team: input.team,
    body,
    yaw: input.yaw ?? 0,
    hp: input.hp ?? 100,
    maxHp: input.hp ?? 100,
    weapon: input.weapon,
    phase: "idle",
    timer: 0,
    cooldown: 0,
    guard: false,
    stagger: 0,
    dead: false,
    boss: !!input.boss,
    damageScale: input.damageScale ?? 1,
    aggro: input.aggro ?? 15,
    leash: input.leash ?? input.aggro ?? 15,
    home: { x: input.x, z: input.z },
    ai: "camp",
    wander: 0,
    strafe: input.id.length % 2 === 0 ? 1 : -1,
    lastHitAt: -99,
    stall: 0,
    detour: 0,
    detourSign: 1,
    detourCount: 0,
    detourStreak: 0,
    chaseBest: Infinity,
    chaseNoProgress: 0,
    giveUp: 0,
    // 初始指向招式表末尾：第一次出手 +1 后落在第 0 招（原素材的看家招）。
    strike: WEAPON_MOVES[input.weapon].length - 1,
    attackKind: "normal",
    heavy: false,
    posture: 0,
    postureMax: POSTURE_MAX,
    executable: 0,
    guardAge: 1,
    parryWindow: PARRY_WINDOW_DESKTOP,
    rollTimer: 0,
    invulnerable: 0,
    rollYaw: 0,
    buffer: null,
    bufferTimer: 0,
    guardBuffer: 0,
    damageTaken: 1,
    rngState: hashSeed(input.id, "ai"),
    shield: input.shield ?? input.kind === "shield-bandit",
    shieldBroken: 0,
    comboLeft: 0,
    posted: input.posted ?? false,
    attackSeq: 0,
    slipSeen: 0,
    slipSeq: 0,
    slipStartX: input.x,
    slipStartZ: input.z,
    slipMoved: 0,
    slipT: 0,
    slipDir: 1,
    slipDirX: 0,
    slipDirZ: 0,
    slipExposed: 0,
    slipReady: false,
    riposte: 0,
    disarmed: 0,
  };
}

export function startAttack(fighter: Fighter, yaw: number, kind: AttackKind = "normal", heavy = false): boolean {
  if (fighter.dead || fighter.stagger > 0 || fighter.rollTimer > 0) return false;
  // v2：被鞭缴械期间不能起手（默认值恒 0，旧行为不变）。
  if (fighter.disarmed > 0) return false;
  // tempo：滑步中/露出期不能起手（默认值恒 0，不影响旧行为）。
  if (fighter.slipT > 0 || fighter.slipExposed > 0) return false;
  if (fighter.phase !== "idle" || fighter.cooldown > 0) return false;
  const spec = weapons[fighter.weapon];
  fighter.phase = "windup";
  fighter.timer = spec.windup / TICKS_PER_SECOND;
  fighter.yaw = yaw;
  fighter.attackKind = kind;
  fighter.heavy = heavy;
  // 四兵器各自在招式表里轮换（剑：横扫/下劈/横砍/突刺，枪/鞭/弓同理）；
  // 伤害、射程与计时仍由武器表决定，招式只改变出手动作与兵器指向。
  fighter.strike = (fighter.strike + 1) % WEAPON_MOVES[fighter.weapon].length;
  // tempo：真正进入起手才自增；不碰 rngState/计时/返回（默认关零副作用）。
  fighter.attackSeq += 1;
  // 已起手就不再是「可滑步准备态」，避免同帧稍后的渲染读到陈旧读数。
  fighter.slipReady = false;
  return true;
}

export function startRoll(fighter: Fighter, yaw: number): boolean {
  if (fighter.dead || fighter.phase !== "idle" || fighter.rollTimer > 0) return false;
  if (fighter.body.stamina < ROLL_STAMINA) return false;
  fighter.rollTimer = ROLL_DURATION;
  fighter.invulnerable = Math.max(fighter.invulnerable, ROLL_IFRAMES);
  fighter.rollYaw = yaw;
  fighter.body.stamina -= ROLL_STAMINA;
  fighter.guard = false;
  fighter.guardAge = 0;
  return true;
}

export function angleGap(a: number, b: number) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

function heightScale(attacker: Fighter, target: Fighter) {
  // 高打低略占优、低打高吃亏，但幅度很小；真正决定够不够得着的是下面的球面距离。
  const dy = attacker.body.y - target.body.y;
  return Math.max(0.86, Math.min(1.16, 1 + dy * 0.05));
}

/**
 * 三维可达判定：兵器长度是一个球半径，高度差先从水平可达距离里扣掉。
 * 例：枪 3.15 m，敌人在上方 2 m，则水平只剩 sqrt(3.15²-2²)=2.43 m。
 */
export function meleeReach(weapon: WeaponId, dy: number) {
  const reach = weapons[weapon].max;
  const horizontal = Math.sqrt(Math.max(0.16, reach * reach - dy * dy));
  return horizontal + BODY_RADIUS;
}

export function resolveMelee(
  attacker: Fighter,
  fighters: readonly Fighter[],
  world: CombatWorld,
  events: CombatEvent[],
) {
  const spec = weapons[attacker.weapon];
  const ax = attacker.body.x;
  const az = attacker.body.z;
  // T2 坡地失衡：只收窄刺击类（枪）的扇面半角，按攻击者脚底坡度连续衰减；
  // 敌我枪手同一规则（startAttack 已把 yaw 对准目标，这里统一按结算瞬间的扇面判）。
  const slopeScale = world.slope && spec.kind === "thrust" ? spearSlopeScale(world.slopeAt(ax, az)) : 1;
  const halfAngle = spec.halfAngle * slopeScale;
  const v2 = !!world.v2;
  let hits = 0;
  for (const target of fighters) {
    if (target === attacker || target.dead || target.team === attacker.team) continue;
    // tempo：只对触发它的那一次枪击生效，且必须真的侧移够远（被挡/没滑走则照常命中）。
    if (target.slipSeq > 0 && target.slipSeq === attacker.attackSeq && target.slipMoved >= SLIP_MOVE_MIN) continue;
    const dy = (target.body.y + CHEST) - (attacker.body.y + CHEST);
    const dx = target.body.x - ax;
    const dz = target.body.z - az;
    const horizontal = Math.hypot(dx, dz);
    if (horizontal < 0.02) continue;
    const reach = meleeReach(attacker.weapon, dy);
    if (horizontal > reach || horizontal < spec.min * 0.6) continue;
    const yawTo = Math.atan2(dx, dz);
    if (angleGap(yawTo, attacker.yaw) > halfAngle + 0.1) continue;
    // 山脊/树干挡刀：从胸口到胸口连线被地形切断就够不着。
    if (world.blocksSight(ax, attacker.body.y + CHEST, az, target.body.x, target.body.y + CHEST, target.body.z)) {
      continue;
    }
    const falloff = attacker.weapon === "spear" && hits >= 2 ? 0.5 : 1;
    let damage = spec.damage * attacker.damageScale * heightScale(attacker, target) * falloff * (attacker.heavy ? 1.35 : 1) * target.damageTaken;
    // 翻滚无敌帧：这一步攻击直接穿过。
    if (target.invulnerable > 0) continue;
    const toAttackerYaw = Math.atan2(-dx, -dz);
    const facing = angleGap(toAttackerYaw, target.yaw) < 1.25;
    // 真后锥（约背后 ±54°）：只用于死亡复盘证据；侧面不算背后。
    const fromBack = angleGap(toAttackerYaw, target.yaw) > 2.2;
    // v2：剑弹反后的反击窗——窗口内下一记命中 ×1.6 并额外削破绽（只在真正打中时消耗）。
    const riposteHit = v2 && attacker.weapon === "sword" && attacker.riposte > 0;
    if (riposteHit) damage *= V2_RIPOSTE_DAMAGE;
    // 盾匪（WP6）：盾还举着、且攻击者在其正面盾弧内时——
    //   轻击（非重击/非破防招/非鞭）被完全挡下，攻击者反震顿一下；
    //   重击（长按斩，heavy 或 attackKind=break）与鞭扫破防：盾落下 SHIELD_BREAK_TIME 秒，伤害照常结算；
    //   绕到侧面/背后（fromFront 为假）直接命中，盾不起作用；破绽满可处决（处决绕开盾）。
    // 弹反/打崩只会让盾匪硬直，盾本身仍然护着正面——想正面破盾必须换招，而不是靠运气弹反后连砍。
    if (target.shield && target.shieldBroken <= 0) {
      const fromFront = facing && angleGap(Math.atan2(-dx, -dz), target.yaw) < SHIELD_ARC;
      if (fromFront) {
        const breaker = attacker.heavy || attacker.attackKind === "break";
        const whip = attacker.weapon === "whip";
        if (!breaker && !whip) {
          attacker.stagger = Math.max(attacker.stagger, 0.16);
          events.push({ kind: "shieldBlock", fighter: attacker.id, target: target.id, x: target.body.x, y: target.body.y + CHEST, z: target.body.z });
          hits++;
          continue;
        }
        const spearBreak = v2 && breaker && attacker.weapon === "spear";
        target.shieldBroken = SHIELD_BREAK_TIME * (spearBreak ? V2_SPEAR_BREAK_SCALE : 1);
        target.stagger = Math.max(target.stagger, breaker ? (spearBreak ? 0.75 : 0.5) : 0.32);
        if (spearBreak) target.posture = Math.min(target.postureMax, target.posture + V2_SPEAR_POSTURE);
        events.push({ kind: "shieldBreak", fighter: attacker.id, target: target.id, x: target.body.x, y: target.body.y + CHEST, z: target.body.z });
      }
    }
    if (target.guard && facing && attacker.attackKind !== "red") {
      // 白招在窗口内按下守 = 完美弹反：攻击者硬直，目标攒破绽；快刀手连招被打断。
      if (attacker.attackKind === "normal" && target.guardAge <= target.parryWindow) {
        attacker.stagger = Math.max(attacker.stagger, 0.9);
        attacker.phase = "idle";
        attacker.timer = 0;
        attacker.cooldown = 0.55;
        attacker.comboLeft = 0;
        target.posture = Math.min(target.postureMax, target.posture + 40);
        if (target.posture >= target.postureMax) {
          target.executable = 2.2;
          target.stagger = Math.max(target.stagger, 1.2);
        }
        if (v2 && target.weapon === "sword") target.riposte = V2_RIPOSTE_WINDOW;
        events.push({ kind: "parry", fighter: target.id, target: attacker.id, x: target.body.x, y: target.body.y + CHEST, z: target.body.z });
        hits++;
        continue;
      }
      // 破防招：格挡会崩架势，不造成正常伤害。
      if (attacker.attackKind === "break") {
        target.guard = false;
        target.guardAge = 0;
        target.stagger = Math.max(target.stagger, 0.9);
        target.posture = Math.min(target.postureMax, target.posture + 25);
        if (target.posture >= target.postureMax) target.executable = 2.2;
        events.push({ kind: "guardBreak", fighter: attacker.id, target: target.id, x: target.body.x, y: target.body.y + CHEST, z: target.body.z });
        hits++;
        continue;
      }
      damage *= 0.2;
      const blockedDamage = Math.round(damage);
      target.hp = Math.max(0, target.hp - blockedDamage);
      target.stagger = Math.max(target.stagger, 0.28);
      target.posture = Math.min(target.postureMax, target.posture + (attacker.heavy ? 18 : 8));
      if (target.posture >= target.postureMax) {
        target.executable = 2.2;
        target.stagger = Math.max(target.stagger, 1.0);
      }
      events.push({ kind: "block", fighter: attacker.id, target: target.id, x: target.body.x, y: target.body.y + CHEST, z: target.body.z, damage: blockedDamage });
    } else {
      target.hp = Math.max(0, target.hp - Math.round(damage));
      target.lastHitAt = 0;
      // 旧版（v2 关）玩家有 0.05 s 霸体；v2 开时改为 0.22 s 硬直 + 起手中被打断招（轻松模式仍保留旧霸体）。
      // 快刀手连斩中仍有霸体：轻击命中不会打断连斩，断连要靠弹反、翻滚或拉开距离（failure case：无脑连打）。
      // 快刀手每一刀都会把玩家打出 0.34 s 硬直（压制慢兵器/无脑连打）；弹反和翻滚则完全不吃这一下。
      const swiftPoise = target.kind === "swift-bandit" && (target.comboLeft > 0 || target.phase !== "idle");
      const swiftHit = attacker.kind === "swift-bandit" && target.team === "player";
      if (v2) {
        if (target.team === "player") {
          // v2：玩家不再有霸体——轻击 0.22 s、快刀手 0.34 s 硬直；正在起手时还会被断招（轻松模式保持旧霸体）。
          const easy = target.damageTaken < 1;
          target.stagger = Math.max(target.stagger, easy ? (swiftHit ? 0.3 : 0.05) : swiftHit ? V2_SWIFT_STAGGER : V2_PLAYER_STAGGER);
          if (!easy && target.phase === "windup") {
            target.phase = "idle";
            target.timer = 0;
            target.cooldown = Math.max(target.cooldown, V2_PLAYER_INTERRUPT_COOLDOWN);
            target.heavy = false;
            target.attackKind = "normal";
          }
        } else {
          target.stagger = Math.max(target.stagger, swiftPoise ? 0 : attacker.heavy ? 0.36 : 0.24);
        }
      } else {
        target.stagger = Math.max(target.stagger, target.team === "player" ? (swiftHit ? 0.3 : 0.05) : swiftPoise ? 0 : 0.22);
      }
      if (riposteHit) {
        attacker.riposte = 0;
        target.posture = Math.min(target.postureMax, target.posture + V2_RIPOSTE_POSTURE);
        if (target.posture >= target.postureMax) {
          target.executable = 2.2;
          target.stagger = Math.max(target.stagger, 1.0);
        }
      }
      events.push({
        kind: "hit", fighter: attacker.id, target: target.id, damage: Math.round(damage),
        x: target.body.x, y: target.body.y + CHEST, z: target.body.z,
        unblockable: attacker.attackKind === "red" ? true : undefined,
        fromBack: fromBack ? true : undefined,
        riposte: riposteHit ? true : undefined,
      });
      if (v2 && target.team !== "player" && !target.dead) {
        // v2 枪重刺：击退 + 削破绽（长杆拒马，把贴身敌人推回枪尖）。
        if (attacker.weapon === "spear" && (attacker.heavy || attacker.attackKind === "break")) {
          target.posture = Math.min(target.postureMax, target.posture + V2_SPEAR_POSTURE);
          target.stagger = Math.max(target.stagger, 0.5);
          shoveTarget(world, target, dx / horizontal, dz / horizontal, V2_SPEAR_SHOVE);
        }
        // v2 鞭：重扫缴械非首领近战；轻扫抽中正在起手/出招的敌人也能打落兵器。
        const canDisarmKind = !target.boss && target.kind !== "gong-ringer" && target.kind !== "posted-archer" && target.weapon !== "bow";
        if (attacker.weapon === "whip" && canDisarmKind && (attacker.heavy || target.phase === "windup" || target.phase === "active")) {
          target.disarmed = Math.max(target.disarmed, V2_DISARM_TIME);
          target.phase = "idle";
          target.timer = 0;
          target.comboLeft = 0;
          target.cooldown = Math.max(target.cooldown, 0.6);
          target.stagger = Math.max(target.stagger, V2_DISARM_STAGGER);
          events.push({ kind: "disarm", fighter: attacker.id, target: target.id, x: target.body.x, y: target.body.y + CHEST, z: target.body.z });
        }
      }
    }
    if (target.hp <= 0) {
      target.dead = true;
      target.phase = "idle";
      events.push({ kind: "kill", target: target.id, by: attacker.id });
    }
    target.giveUp = 0;
    hits++;
  }
}

/** 处决：目标破绽满、处于硬直且在兵器可达范围内，一刀带走。 */
export function tryExecute(attacker: Fighter, fighters: readonly Fighter[], world: CombatWorld, events: CombatEvent[]): boolean {
  if (attacker.dead || attacker.phase !== "idle" || attacker.stagger > 0) return false;
  const spec = weapons[attacker.weapon];
  const ax = attacker.body.x;
  const az = attacker.body.z;
  for (const target of fighters) {
    if (target === attacker || target.dead || target.team === attacker.team) continue;
    if (target.executable <= 0 || target.stagger <= 0) continue;
    const dx = target.body.x - ax;
    const dz = target.body.z - az;
    const horizontal = Math.hypot(dx, dz);
    const dy = target.body.y - attacker.body.y;
    if (horizontal > meleeReach(attacker.weapon, dy) + 0.2) continue;
    if (angleGap(Math.atan2(dx, dz), attacker.yaw) > spec.halfAngle + 0.25) continue;
    if (world.blocksSight(ax, attacker.body.y + CHEST, az, target.body.x, target.body.y + CHEST, target.body.z)) continue;
    target.hp = 0;
    target.dead = true;
    target.phase = "idle";
    target.executable = 0;
    target.posture = 0;
    target.stagger = 0;
    events.push({ kind: "execute", fighter: attacker.id, target: target.id, x: target.body.x, y: target.body.y + CHEST, z: target.body.z });
    events.push({ kind: "kill", target: target.id, by: attacker.id });
    return true;
  }
  return false;
}

/** 推进一个战斗者的招式计时；命中在 windup → active 的那一帧一次性结算。 */
export function stepFighter(
  f: Fighter,
  fighters: readonly Fighter[],
  world: CombatWorld,
  dt: number,
  events: CombatEvent[],
) {
  if (f.dead) return;
  f.lastHitAt += dt;
  f.stagger = Math.max(0, f.stagger - dt);
  f.cooldown = Math.max(0, f.cooldown - dt);
  f.guardAge = f.guard ? f.guardAge + dt : 0;
  f.executable = Math.max(0, f.executable - dt);
  f.invulnerable = Math.max(0, f.invulnerable - dt);
  f.rollTimer = Math.max(0, f.rollTimer - dt);
  f.shieldBroken = Math.max(0, f.shieldBroken - dt);
  // v2 状态计时（旧版默认恒 0，无副作用）。
  f.riposte = Math.max(0, f.riposte - dt);
  f.disarmed = Math.max(0, f.disarmed - dt);
  f.bufferTimer = Math.max(0, f.bufferTimer - dt);
  if (f.bufferTimer <= 0) f.buffer = null;
  f.guardBuffer = Math.max(0, f.guardBuffer - dt);
  if (f.executable <= 0 && f.posture >= f.postureMax) f.posture = 0;

  if (f.phase === "idle") return;
  if (f.stagger > 0) return;
  f.timer -= dt;
  if (f.timer > 0) return;
  const timing = phaseSeconds(f.weapon);

  if (f.phase === "windup") {
    if (f.weapon === "bow") {
      events.push({ kind: "shot", owner: f.id, weapon: "bow" });
      // 放箭由外部生成投射物（需要目标选择），这里只推进计时。
      f.phase = "recover";
      f.timer = timing.recover;
      f.cooldown = 0.12;
      return;
    }
    f.phase = "active";
    f.timer = timing.active;
    events.push({ kind: "swing", fighter: f.id, weapon: f.weapon, attackKind: f.attackKind });
    resolveMelee(f, fighters, world, events);
  } else if (f.phase === "active") {
    f.phase = "recover";
    f.timer = timing.recover;
  } else {
    f.phase = "idle";
    if (f.kind === "swift-bandit" && f.comboLeft > 0) {
      // 快刀手连斩：收招后只顿一下立刻续下一刀；整套连斩沿用同一个出手名额。
      f.cooldown = SWIFT_CHAIN_GAP;
    } else {
      // 敌人收招后留出读招窗口：玩家一次挥砍 0.35 s，匪徒若也只歇 0.1 s 会被两人夹死。
      // v2：敌人收招更短（剑 0.65、快刀 0.95、其他 0.85），配合导演 3 人 / 0.45 s，逼玩家弹反、断招、缴械。
      f.cooldown = f.team === "bandit"
        ? (world.v2
          ? (f.weapon === "sword" ? (f.kind === "swift-bandit" ? V2_ENEMY_COOLDOWN_SWIFT : V2_ENEMY_COOLDOWN_SWORD) : V2_ENEMY_COOLDOWN_OTHER)
          : (f.weapon === "sword" ? (f.kind === "swift-bandit" ? SWIFT_COOLDOWN : 1.0) : 1.25))
        : (f.weapon === "sword" ? 0.1 : 0.22);
    }
  }
}

// —— 箭矢 ——
const ARROW_SPEED = 38;
const ARROW_GRAVITY = 9.81;
const ARROW_TTL = 2.6;

/**
 * 弹道解算：给定水平距离 d 与高差 h，求低伸弹道的仰角。
 * 无解（射程不够）返回 null，调用方回落到朝天 12° 的直射。
 */
export function ballisticPitch(distance: number, rise: number, speed = ARROW_SPEED): number | null {
  const g = ARROW_GRAVITY;
  const v2 = speed * speed;
  const disc = v2 * v2 - g * (g * distance * distance + 2 * rise * v2);
  if (disc < 0) return null;
  return Math.atan((v2 - Math.sqrt(disc)) / (g * distance));
}

export function launchArrow(
  id: string,
  owner: Fighter,
  target: Readonly<{ x: number; y: number; z: number }>,
  damage: number,
  heavy = false,
): Arrow {
  const ox = owner.body.x;
  const oy = owner.body.y + CHEST + 0.25;
  const oz = owner.body.z;
  const dx = target.x - ox;
  const dz = target.z - oz;
  const distance = Math.hypot(dx, dz);
  const rise = target.y - oy;
  const pitch = ballisticPitch(distance, rise) ?? (12 * Math.PI) / 180;
  const yaw = Math.atan2(dx, dz);
  const horizontal = Math.cos(pitch) * ARROW_SPEED;
  return {
    id,
    team: owner.team,
    owner: owner.id,
    x: ox,
    y: oy,
    z: oz,
    vx: Math.sin(yaw) * horizontal,
    vy: Math.sin(pitch) * ARROW_SPEED,
    vz: Math.cos(yaw) * horizontal,
    ttl: ARROW_TTL,
    damage,
    heavy: heavy || undefined,
  };
}

export function stepArrows(
  arrows: Arrow[],
  fighters: readonly Fighter[],
  world: CombatWorld,
  dt: number,
  events: CombatEvent[],
) {
  const v2 = !!world.v2;
  for (let i = arrows.length - 1; i >= 0; i--) {
    const arrow = arrows[i];
    arrow.ttl -= dt;
    const px = arrow.x;
    const py = arrow.y;
    const pz = arrow.z;
    arrow.vy -= ARROW_GRAVITY * dt;
    arrow.x += arrow.vx * dt;
    arrow.y += arrow.vy * dt;
    arrow.z += arrow.vz * dt;

    let consumed = arrow.ttl <= 0;
    if (arrow.y <= world.heightAt(arrow.x, arrow.z)) {
      events.push({ kind: "arrowMiss", x: arrow.x, y: arrow.y, z: arrow.z });
      consumed = true;
    }
    // 这一步跨过寨墙/厅堂就钉在墙上，不能再隔栅栏射人（门洞处没有木桩，照常穿过）。
    if (!consumed && world.blocksSight(px, py, pz, arrow.x, arrow.y, arrow.z)) {
      events.push({ kind: "arrowMiss", x: arrow.x, y: arrow.y, z: arrow.z });
      consumed = true;
    }
    // 只有玩家的箭能射落铜锣：守军自己的箭从锣旁飞过不会替玩家“破锣”。
    if (!consumed && arrow.team === "player") {
      for (const gong of world.gongs ?? []) {
        const sx = gong.x;
        const sy = gong.y;
        const sz = gong.z;
        const abx = arrow.x - px;
        const aby = arrow.y - py;
        const abz = arrow.z - pz;
        const apx = sx - px;
        const apy = sy - py;
        const apz = sz - pz;
        const len2 = abx * abx + aby * aby + abz * abz;
        const t = len2 > 0 ? Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / len2)) : 0;
        const cx = px + abx * t - sx;
        const cy = py + aby * t - sy;
        const cz = pz + abz * t - sz;
        if (cx * cx + cy * cy + cz * cz <= gong.r * gong.r) {
          events.push({ kind: "gongHit", campId: gong.campId });
          consumed = true;
          break;
        }
      }
    }
    if (!consumed) {
      for (const target of fighters) {
        if (target.dead || target.team === arrow.team) continue;
        // 线段-球体：一步 2–4 m，直接对球心做点线距离即可，不必求根。
        const sx = target.body.x;
        const sy = target.body.y + CHEST;
        const sz = target.body.z;
        const abx = arrow.x - px;
        const aby = arrow.y - py;
        const abz = arrow.z - pz;
        const apx = sx - px;
        const apy = sy - py;
        const apz = sz - pz;
        const len2 = abx * abx + aby * aby + abz * abz;
        const t = len2 > 0 ? Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / len2)) : 0;
        const cx = px + abx * t - sx;
        const cy = py + aby * t - sy;
        const cz = pz + abz * t - sz;
        if (cx * cx + cy * cy + cz * cz <= HIT_RADIUS * HIT_RADIUS) {
          // 盾匪正面挡箭：从正面飞来的箭被盾挡下（绕侧、背后或盾破后才射得中）。
          if (target.shield && target.shieldBroken <= 0 && angleGap(Math.atan2(px - sx, pz - sz), target.yaw) < SHIELD_ARC) {
            events.push({ kind: "shieldBlock", fighter: arrow.owner, target: target.id, x: sx, y: sy, z: sz });
            consumed = true;
            break;
          }
          const incomingYaw = Math.atan2(px - sx, pz - sz);
          // v2 剑：面朝来箭举守可拨箭——窗口内 = 完美拨箭（攒破绽 + 开反击窗，箭原路弹回）；否则只是挡下。
          if (v2 && target.weapon === "sword" && target.guard && angleGap(incomingYaw, target.yaw) < 1.15) {
            if (target.guardAge <= target.parryWindow) {
              target.posture = Math.min(target.postureMax, target.posture + V2_ARROW_DEFLECT_POSTURE);
              if (target.team === "player") target.riposte = V2_RIPOSTE_WINDOW;
              events.push({ kind: "parry", fighter: target.id, target: arrow.owner, x: sx, y: sy, z: sz });
              // 箭弹回：改换阵营、原路折返，飞得稳一点。
              arrow.team = target.team;
              arrow.owner = target.id;
              arrow.damage = target.team === "player" ? V2_ARROW_DEFLECT_DAMAGE : arrow.damage;
              arrow.heavy = undefined;
              arrow.vx = -arrow.vx * 0.9;
              arrow.vz = -arrow.vz * 0.9;
              arrow.vy = 2.4;
              arrow.ttl = Math.max(arrow.ttl, 1.2);
              // 从脚下挪开一小步，免得下一帧又撞回自己（已同队，仅防卡在墙里）。
              arrow.x = px;
              arrow.y = py;
              arrow.z = pz;
            } else {
              events.push({ kind: "block", fighter: arrow.owner, target: target.id, x: sx, y: sy, z: sz, damage: 0 });
              consumed = true;
              break;
            }
            continue;
          }
          const damage = arrow.damage * target.damageTaken;
          target.hp = Math.max(0, target.hp - damage);
          target.lastHitAt = 0;
          const swiftPoise = target.kind === "swift-bandit" && (target.comboLeft > 0 || target.phase !== "idle");
          let interrupt = false;
          if (v2) {
            // v2 弓：箭矢打断起手——快刀手连斩、首领红刀、锣手读条都怕这一箭（重箭打断更久、破绽更多）。
            if (target.phase === "windup" || target.phase === "active") {
              interrupt = true;
              target.phase = "idle";
              target.timer = 0;
              target.comboLeft = 0;
              target.cooldown = Math.max(target.cooldown, V2_ARROW_INTERRUPT_COOLDOWN);
              target.stagger = Math.max(target.stagger, arrow.heavy ? V2_ARROW_HEAVY_STAGGER : V2_ARROW_INTERRUPT_STAGGER);
              target.posture = Math.min(target.postureMax, target.posture + (arrow.heavy ? V2_ARROW_HEAVY_POSTURE : V2_ARROW_INTERRUPT_POSTURE));
              if (target.posture >= target.postureMax) target.executable = 2.2;
            } else if (!swiftPoise) {
              target.stagger = Math.max(target.stagger, arrow.heavy ? 0.35 : 0.2);
            }
          } else if (!swiftPoise) {
            target.stagger = Math.max(target.stagger, 0.2);
          }
          target.giveUp = 0;
          events.push({ kind: "arrowHit", owner: arrow.owner, target: target.id, damage, interrupt: interrupt ? true : undefined });
          if (target.hp <= 0) {
            target.dead = true;
            target.phase = "idle";
            events.push({ kind: "kill", target: target.id, by: arrow.owner });
          }
          consumed = true;
          break;
        }
      }
    }
    if (consumed) arrows.splice(i, 1);
  }
}

/** 挑选弓箭目标：优先正前方 18 m 内、视线可达的敌人。 */
export function pickTarget(
  owner: Fighter,
  fighters: readonly Fighter[],
  world: CombatWorld,
  maxRange = 22,
): Fighter | null {
  let best: Fighter | null = null;
  let bestScore = Infinity;
  for (const target of fighters) {
    if (target.dead || target.team === owner.team) continue;
    const dx = target.body.x - owner.body.x;
    const dz = target.body.z - owner.body.z;
    const distance = Math.hypot(dx, dz);
    if (distance > maxRange) continue;
    const gap = angleGap(Math.atan2(dx, dz), owner.yaw);
    if (gap > 0.75) continue;
    if (world.blocksSight(owner.body.x, owner.body.y + CHEST, owner.body.z, target.body.x, target.body.y + CHEST, target.body.z)) continue;
    const score = distance + gap * 8;
    if (score < bestScore) {
      bestScore = score;
      best = target;
    }
  }
  return best;
}

// —— 敌人 AI ——
const AI_TURN = 4.5; // 弧度/秒
/** 卡住时的绕行夹角（约 66°）：贴着障碍物侧移，而不是掉头往回走。 */
const DETOUR_ANGLE = 1.15;

export function updateAI(
  f: Fighter,
  player: Fighter,
  fighters: readonly Fighter[],
  world: CombatWorld,
  dt: number,
  events: CombatEvent[],
  director?: Director,
  tempo = false,
) {
  if (f.dead || f.team === player.team) return;
  if (tempo) {
    // 滑步状态机放在最前部：giveUp/无进展/脱战/弓手等早退分支都打断不了它。
    if (f.slipT > 0) {
      stepBody(f.body, { forward: 1, right: 0, yaw: Math.atan2(f.slipDirX, f.slipDirZ), jump: false, climb: false, sprint: true }, world, dt);
      f.slipMoved = Math.max(f.slipMoved, Math.hypot(f.body.x - f.slipStartX, f.body.z - f.slipStartZ));
      turnTo(f, Math.atan2(player.body.x - f.body.x, player.body.z - f.body.z), dt, 8);
      f.slipT = Math.max(0, f.slipT - dt);
      f.slipReady = false;
      f.guard = false;
      if (f.slipT <= 1e-9) {
        f.slipT = 0;
        f.slipExposed = SLIP_EXPOSED_SEC;
      }
      return;
    }
    if (f.slipExposed > 0) {
      f.slipExposed = Math.max(0, f.slipExposed - dt);
      f.slipReady = false;
      f.guard = false;
      return;
    }
    f.slipReady = slipReadiness(f, player, fighters, world).ready;
  } else if (f.slipReady) {
    f.slipReady = false;
  }
  // v2：被鞭缴械期间不能起手，靠近了就后撤拉开（缴械给的是「安全窗口」而不是白送击杀）。
  if (f.disarmed > 0) {
    f.guard = false;
    const pdx = player.body.x - f.body.x;
    const pdz = player.body.z - f.body.z;
    const pdist = Math.hypot(pdx, pdz);
    turnTo(f, Math.atan2(pdx, pdz), dt, AI_TURN);
    if (!player.dead && pdist < 4.6) walkFighter(f, awayPoint(f, player), world, dt, 0.85);
    return;
  }
  const dx = player.body.x - f.body.x;
  const dz = player.body.z - f.body.z;
  const distance = Math.hypot(dx, dz);
  const homeDistance = Math.hypot(f.home.x - f.body.x, f.home.z - f.body.z);
  const playerAlive = !player.dead;

  // 放弃追击后的冷静期：回老窝待着，直到玩家真的打上来或冷静期结束。
  if (f.giveUp > 0) {
    f.giveUp = Math.max(0, f.giveUp - dt);
    f.ai = "return";
    if (Math.hypot(f.home.x - f.body.x, f.home.z - f.body.z) > 1.6) {
      walkFighter(f, f.home, world, dt, 0.55);
    } else {
      f.detour = 0;
      f.detourCount = 0;
    }
    f.guard = false;
    return;
  }

  // 脱战回血：让玩家可以换一个据点再打，而不是被残血敌人一路追杀。
  // 但必须真的脱战——玩家就在旁边游走时不能边打边回，否则会在原地变成无解的拉锯。
  if (f.lastHitAt > 7 && f.phase === "idle" && f.ai !== "chase" && distance > 14) {
    f.hp = Math.min(f.maxHp, f.hp + 4 * dt);
  }

  // 同一道坎连续绕了三次，或连续 5.5 s 没更接近目标：放弃这一轮追击回老窝，
  // 不在崖下/栅栏前来回顶墙。已经贴身开打时不用这个判据。
  if (playerAlive && distance < f.chaseBest - 1.2) {
    f.chaseBest = distance;
    f.detourStreak = 0;
    f.chaseNoProgress = 0;
  } else if (playerAlive && distance > 3 && f.phase === "idle") {
    f.chaseNoProgress += dt;
  }
  if (f.chaseNoProgress > 10.5 || f.detourStreak >= 6) {
    f.ai = "return";
    f.detourStreak = 0;
    f.detourCount = 0;
    f.chaseBest = Infinity;
    f.chaseNoProgress = 0;
    f.detour = 0;
    f.stall = 0;
    f.giveUp = 8;
    if (Math.hypot(f.home.x - f.body.x, f.home.z - f.body.z) > 1.6) {
      walkFighter(f, f.home, world, dt, 0.55);
    }
    return;
  }

  if (!playerAlive || distance > f.aggro || homeDistance > f.leash) {
    f.ai = "return";
    if (Math.hypot(f.home.x - f.body.x, f.home.z - f.body.z) > 1.6) {
      walkFighter(f, f.home, world, dt, 0.55);
    } else {
      f.detour = 0;
      f.detourCount = 0;
      f.detourStreak = 0;
      f.chaseBest = Infinity;
      f.chaseNoProgress = 0;
    }
    f.guard = false;
    return;
  }

  if (distance > f.aggro * 0.55) f.ai = "chase";
  else if (distance < f.aggro * 0.32) f.ai = "strafe";

  const spec = weapons[f.weapon];
  // 盾匪举盾时转身慢（2.6 rad/s < 玩家冲刺绕圈的角速度 4.5 rad/s）：正面硬砍会被挡，
  // 但绕到侧后能打到；破盾后转身恢复常速。举盾移动时也保持面向玩家（keepFacing）。
  const turnRate = f.kind === "shield-bandit" && f.shieldBroken <= 0 ? SHIELD_TURN : AI_TURN;
  // 光看水平距离不够：站在 46° 陡坡上，两人水平只差 2.6 m，2.4 m 的高差却把枪的
  // 有效水平距离压到 2.4 m 以下，于是双方都以为自己够得着，站着互相空挥。
  // 用与 resolveMelee 同一个折算式算 reach，AI 才会真正往上坡/下坡贴过去。
  const reach = meleeReach(f.weapon, (player.body.y + CHEST) - (f.body.y + CHEST));
  const yawTo = Math.atan2(dx, dz);
  turnTo(f, yawTo, dt, turnRate);
  const keepFacing = f.kind === "shield-bandit";

  const blockingSight = world.blocksSight(
    f.body.x, f.body.y + CHEST, f.body.z,
    player.body.x, player.body.y + CHEST, player.body.z,
  );

  if (f.weapon === "bow") {
    if (distance > 7 && distance < 18 && !blockingSight && f.phase === "idle" && f.cooldown <= 0) {
      // 群战导演：弓手也占出手名额，两个近战在打时弓手先等着放冷箭。
      if ((!director || canStartAttack(director, f)) && startAttack(f, yawTo) && director) {
        beginAttack(director, f);
      }
    } else if (distance < 7) {
      // 弓手后撤比玩家慢一点（3.4 m/s 对 4.2 m/s），不然它会以同速无限风筝，近战永远追不上。
      walkFighter(f, awayPoint(f, player), world, dt, 0.8);
    }
    return;
  }

  // 群战导演：先站到自己的环位再出手；环位把同一侧的敌人岔开，不叠在一条线上。
  const ring = director ? ringPoint(director, f, player) : null;
  const ringDist = ring ? Math.hypot(f.body.x - ring.x, f.body.z - ring.z) : 0;
  // 盾匪举盾走得慢一点（给绕后留窗口）；快刀手步子快。
  const pace = f.kind === "shield-bandit" ? 0.82 : f.kind === "swift-bandit" ? 1.12 : 1;
  const chaining = f.kind === "swift-bandit" && f.comboLeft > 0;
  if (chaining) {
    // 快刀手连招中：直取玩家、不横移，三刀才会真的连在一起；断连靠弹反/翻滚/跑出射程。
    if (distance > reach * 0.8) walkFighter(f, { x: player.body.x, z: player.body.z }, world, dt, 0.8 * pace);
  } else if (distance > reach * 0.8) {
    const approach = ring && distance < 12 ? ring : { x: player.body.x, z: player.body.z };
    walkFighter(f, approach, world, dt, (f.ai === "chase" ? 1 : 0.7) * pace, keepFacing);
  } else if (distance < spec.min * 0.9) {
    walkFighter(f, awayPoint(f, player), world, dt, 0.8, keepFacing);
  } else if (ring && ringDist > 0.4) {
    // 已在射程附近但还没站到自己的环位：沿环横移过去。
    walkFighter(f, ring, world, dt, 0.5, keepFacing);
  } else {
    // 进入射程后横移：给玩家读招窗口，也避免一堆人叠在一条线上。
    const side = f.strafe;
    const tx = f.body.x + Math.cos(yawTo) * side * 0.9;
    const tz = f.body.z - Math.sin(yawTo) * side * 0.9;
    walkFighter(f, { x: tx, z: tz }, world, dt, 0.42, keepFacing);
    // 种子 PRNG：同一 id 的同一帧序列结果一致（判定路径不再用 Math.random）。
    const roll = nextRandom(f.rngState);
    f.rngState = roll.state;
    if (roll.value < 0.012) f.strafe = -f.strafe as 1 | -1;
  }

  if (distance < reach * 0.95 && !blockingSight && f.phase === "idle" && f.cooldown <= 0) {
    // 群战导演：名额未满且距上次起手 ≥ 0.7 s 才允许起手；占着名额的快刀手可续斩。
    if (!director || canStartAttack(director, f)) {
      f.guard = false;
      f.detour = 0;
      f.detourCount = 0;
      f.detourStreak = 0;
      f.chaseBest = Infinity;
      f.chaseNoProgress = 0;
      const nextStrike = (f.strike + 1) % WEAPON_MOVES[f.weapon].length;
      let kind: AttackKind = f.boss && nextStrike % 3 === 0 ? "red" : f.boss && nextStrike % 5 === 0 ? "break" : "normal";
      // 快刀手第三刀收尾是红刀（不可格挡/弹反，只能翻滚或跑开），并吃重击倍率；前两刀白招可弹反。
      const swiftFinisher = f.kind === "swift-bandit" && f.comboLeft === 1;
      if (swiftFinisher) kind = "red";
      if (startAttack(f, yawTo, kind, swiftFinisher)) {
        if (director) beginAttack(director, f);
        if (f.kind === "swift-bandit") {
          // 首斩发一套连招；续斩消耗剩余刀数（comboLeft 归零后收招进入长冷却）。
          if (f.comboLeft > 0) f.comboLeft -= 1;
          else f.comboLeft = SWIFT_COMBO - 1;
        }
      }
    }
  } else if (f.phase === "windup" && distance > reach * 1.05) {
    // 起手后玩家跑出射程：不追着结算，收招；快刀手连招也断。
    f.phase = "idle";
    f.cooldown = 0.3;
    f.comboLeft = 0;
  }
}

function awayPoint(f: Fighter, player: Fighter) {
  const dx = f.body.x - player.body.x;
  const dz = f.body.z - player.body.z;
  const d = Math.hypot(dx, dz) || 1;
  return { x: f.body.x + (dx / d) * 3, z: f.body.z + (dz / d) * 3 };
}

function turnTo(f: Fighter, yaw: number, dt: number, rate: number = AI_TURN) {
  let gap = yaw - f.yaw;
  while (gap > Math.PI) gap -= Math.PI * 2;
  while (gap < -Math.PI) gap += Math.PI * 2;
  const step = Math.min(Math.abs(gap), rate * dt);
  f.yaw += Math.sign(gap) * step;
}

function walkFighter(
  f: Fighter,
  target: Readonly<{ x: number; z: number }>,
  world: CombatWorld,
  dt: number,
  scale: number,
  keepFacing = false,
) {
  const dx = target.x - f.body.x;
  const dz = target.z - f.body.z;
  const d = Math.hypot(dx, dz);
  if (d < 0.08) return;
  const desired = Math.atan2(dx, dz);

  let yaw = desired;
  if (f.detour > 0) {
    f.detour = Math.max(0, f.detour - dt);
    yaw = desired + f.detourSign * DETOUR_ANGLE;
  }

  const bx = f.body.x;
  const bz = f.body.z;
  const input = {
    forward: Math.min(1, scale),
    right: 0,
    yaw,
    jump: false,
    climb: false,
    sprint: scale > 1,
  };
  stepBody(f.body, input, world, dt);
  // keepFacing：侧移/后退时不把脸转向移动方向（盾匪要一直用正面的盾对着玩家）。
  if (!keepFacing) turnTo(f, yaw, dt);

  // 卡住判定：想走却没走出去。陡坎、树干、木栅都会这样顶住。
  // 攒够 0.28 s 就沿切线绕 0.85 s，而不是继续拿胸口顶石头。
  const moved = Math.hypot(f.body.x - bx, f.body.z - bz);
  const want = Math.min(1, scale) * WALK_SPEED * dt;
  if (moved < want * 0.35) f.stall += dt;
  else f.stall = Math.max(0, f.stall - dt * 2);
  if (f.stall > 0.28 && f.detour <= 0) {
    f.detourSign = f.detourCount === 0 ? detourSide(f, desired, world) : (-f.detourSign as 1 | -1);
    f.detourCount++;
    f.detourStreak++;
    f.detour = 0.85;
    f.stall = 0;
  }
}

/** 往哪边绕：先按地形挑（能走、下坡优先），走不通再换边。 */
function detourSide(f: Fighter, desired: number, world: CombatWorld) {
  let best: 1 | -1 = 1;
  let bestScore = -Infinity;
  for (const sign of [1, -1] as const) {
    const a = desired + sign * DETOUR_ANGLE;
    const px = f.body.x + Math.sin(a) * 2.4;
    const pz = f.body.z + Math.cos(a) * 2.4;
    // 能走 +10；有树/石头 −40；上坡每米扣 2.4（下山绕路比爬坎快）。
    let score = world.walkableAt(px, pz) ? 10 : 0;
    if (world.blockedAt?.(px, pz, BODY_RADIUS)) score -= 40;
    score -= (world.heightAt(px, pz) - f.body.y) * 2.4;
    if (score > bestScore) {
      bestScore = score;
      best = sign;
    }
  }
  return best;
}

// —— 供 UI 用的伤害/名字表 ——
export const enemyNames: Record<string, string> = {
  "spear-guard": "枪手",
  "saber-bandit": "刀匪",
  archer: "弓手",
  "shield-bandit": "盾匪",
  "swift-bandit": "快刀手",
};

export function weaponName(weapon: WeaponId) {
  return { sword: "剑", spear: "枪", whip: "鞭", bow: "弓" }[weapon];
}

export function hpBar(f: Fighter) {
  return `${Math.max(0, Math.ceil(f.hp))}`;
}
