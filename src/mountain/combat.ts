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
};

export type CombatWorld = TerrainWorld &
  Readonly<{
    /** 两点之间是否被山体挡视线（胸高）。 */
    blocksSight(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean;
    /** 可被箭射落的铜锣目标（WP3）。 */
    gongs?: readonly Readonly<{ campId: string; x: number; y: number; z: number; r: number }>[];
  }>;

export type CombatEvent =
  | Readonly<{ kind: "swing"; fighter: string; weapon: WeaponId; attackKind: AttackKind }>
  | Readonly<{ kind: "hit"; fighter: string; target: string; damage: number; x: number; y: number; z: number; unblockable?: boolean }>
  | Readonly<{ kind: "block"; fighter: string; target: string; x: number; y: number; z: number }>
  | Readonly<{ kind: "parry"; fighter: string; target: string; x: number; y: number; z: number }>
  | Readonly<{ kind: "guardBreak"; fighter: string; target: string; x: number; y: number; z: number }>
  | Readonly<{ kind: "execute"; fighter: string; target: string; x: number; y: number; z: number }>
  | Readonly<{ kind: "roll"; fighter: string }>
  | Readonly<{ kind: "kill"; target: string; by: string }>
  | Readonly<{ kind: "shot"; owner: string; weapon: WeaponId }>
  | Readonly<{ kind: "arrowHit"; owner: string; target: string; damage: number }>
  | Readonly<{ kind: "arrowMiss"; x: number; y: number; z: number }>
  | Readonly<{ kind: "gongHit"; campId: string }>;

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
}): Fighter {
  const body = makeBody(input.x, input.y, input.z, input.hp ?? 100);
  body.radius = BODY_RADIUS;
  return {
    id: input.id,
    name: input.name ?? input.id,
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
  };
}

export function startAttack(fighter: Fighter, yaw: number, kind: AttackKind = "normal", heavy = false): boolean {
  if (fighter.dead || fighter.stagger > 0 || fighter.rollTimer > 0) return false;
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
  let hits = 0;
  for (const target of fighters) {
    if (target === attacker || target.dead || target.team === attacker.team) continue;
    const dy = (target.body.y + CHEST) - (attacker.body.y + CHEST);
    const dx = target.body.x - ax;
    const dz = target.body.z - az;
    const horizontal = Math.hypot(dx, dz);
    if (horizontal < 0.02) continue;
    const reach = meleeReach(attacker.weapon, dy);
    if (horizontal > reach || horizontal < spec.min * 0.6) continue;
    const yawTo = Math.atan2(dx, dz);
    if (angleGap(yawTo, attacker.yaw) > spec.halfAngle + 0.1) continue;
    // 山脊/树干挡刀：从胸口到胸口连线被地形切断就够不着。
    if (world.blocksSight(ax, attacker.body.y + CHEST, az, target.body.x, target.body.y + CHEST, target.body.z)) {
      continue;
    }
    const falloff = attacker.weapon === "spear" && hits >= 2 ? 0.5 : 1;
    let damage = spec.damage * attacker.damageScale * heightScale(attacker, target) * falloff * (attacker.heavy ? 1.35 : 1) * target.damageTaken;
    // 翻滚无敌帧：这一步攻击直接穿过。
    if (target.invulnerable > 0) continue;
    const facing = angleGap(Math.atan2(-dx, -dz), target.yaw) < 1.25;
    if (target.guard && facing && attacker.attackKind !== "red") {
      // 白招在窗口内按下守 = 完美弹反：攻击者硬直，目标攒破绽。
      if (attacker.attackKind === "normal" && target.guardAge <= target.parryWindow) {
        attacker.stagger = Math.max(attacker.stagger, 0.9);
        attacker.phase = "idle";
        attacker.timer = 0;
        attacker.cooldown = 0.55;
        target.posture = Math.min(target.postureMax, target.posture + 40);
        if (target.posture >= target.postureMax) {
          target.executable = 2.2;
          target.stagger = Math.max(target.stagger, 1.2);
        }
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
      target.hp = Math.max(0, target.hp - Math.round(damage));
      target.stagger = Math.max(target.stagger, 0.28);
      target.posture = Math.min(target.postureMax, target.posture + (attacker.heavy ? 18 : 8));
      if (target.posture >= target.postureMax) {
        target.executable = 2.2;
        target.stagger = Math.max(target.stagger, 1.0);
      }
      events.push({ kind: "block", fighter: attacker.id, target: target.id, x: target.body.x, y: target.body.y + CHEST, z: target.body.z });
    } else {
      target.hp = Math.max(0, target.hp - Math.round(damage));
      target.lastHitAt = 0;
      // 玩家有霸体：挨打不被自己的起手打断，否则两名匪徒轮刀会把玩家锁死。
      target.stagger = Math.max(target.stagger, target.team === "player" ? 0.05 : 0.22);
      events.push({
        kind: "hit", fighter: attacker.id, target: target.id, damage: Math.round(damage),
        x: target.body.x, y: target.body.y + CHEST, z: target.body.z,
        unblockable: attacker.attackKind === "red" ? true : undefined,
      });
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
    // 敌人收招后留出读招窗口：玩家一次挥砍 0.35 s，匪徒若也只歇 0.1 s 会被两人夹死。
    f.cooldown = f.team === "bandit"
      ? (f.weapon === "sword" ? 1.0 : 1.25)
      : (f.weapon === "sword" ? 0.1 : 0.22);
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
  };
}

export function stepArrows(
  arrows: Arrow[],
  fighters: readonly Fighter[],
  world: CombatWorld,
  dt: number,
  events: CombatEvent[],
) {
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
    if (!consumed) {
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
          const damage = arrow.damage * target.damageTaken;
          target.hp = Math.max(0, target.hp - damage);
          target.lastHitAt = 0;
          target.stagger = Math.max(target.stagger, 0.2);
          target.giveUp = 0;
          events.push({ kind: "arrowHit", owner: arrow.owner, target: target.id, damage });
          if (target.hp <= 0) {
            target.dead = true;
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
) {
  if (f.dead || f.team === player.team) return;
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
  // 光看水平距离不够：站在 46° 陡坡上，两人水平只差 2.6 m，2.4 m 的高差却把枪的
  // 有效水平距离压到 2.4 m 以下，于是双方都以为自己够得着，站着互相空挥。
  // 用与 resolveMelee 同一个折算式算 reach，AI 才会真正往上坡/下坡贴过去。
  const reach = meleeReach(f.weapon, (player.body.y + CHEST) - (f.body.y + CHEST));
  const yawTo = Math.atan2(dx, dz);
  turnTo(f, yawTo, dt);

  const blockingSight = world.blocksSight(
    f.body.x, f.body.y + CHEST, f.body.z,
    player.body.x, player.body.y + CHEST, player.body.z,
  );

  if (f.weapon === "bow") {
    if (distance > 7 && distance < 18 && !blockingSight && f.phase === "idle" && f.cooldown <= 0) {
      startAttack(f, yawTo);
    } else if (distance < 7) {
      // 弓手后撤比玩家慢一点（3.4 m/s 对 4.2 m/s），不然它会以同速无限风筝，近战永远追不上。
      walkFighter(f, awayPoint(f, player), world, dt, 0.8);
    }
    return;
  }

  if (distance > reach * 0.8) {
    walkFighter(f, { x: player.body.x, z: player.body.z }, world, dt, f.ai === "chase" ? 1 : 0.7);
  } else if (distance < spec.min * 0.9) {
    walkFighter(f, awayPoint(f, player), world, dt, 0.8);
  } else {
    // 进入射程后横移：给玩家读招窗口，也避免一堆人叠在一条线上。
    const side = f.strafe;
    const tx = f.body.x + Math.cos(yawTo) * side * 0.9;
    const tz = f.body.z - Math.sin(yawTo) * side * 0.9;
    walkFighter(f, { x: tx, z: tz }, world, dt, 0.42);
    if (Math.random() < 0.012) f.strafe = -f.strafe as 1 | -1;
  }

  if (distance < reach * 0.95 && !blockingSight && f.phase === "idle" && f.cooldown <= 0) {
    f.guard = false;
    f.detour = 0;
    f.detourCount = 0;
    f.detourStreak = 0;
    f.chaseBest = Infinity;
    f.chaseNoProgress = 0;
    const nextStrike = (f.strike + 1) % WEAPON_MOVES[f.weapon].length;
    const kind: AttackKind = f.boss && nextStrike % 3 === 0 ? "red" : f.boss && nextStrike % 5 === 0 ? "break" : "normal";
    startAttack(f, yawTo, kind);
  } else if (f.phase === "windup" && distance > reach * 1.05) {
    // 起手后玩家跑出射程：不追着结算，收招。
    f.phase = "idle";
    f.cooldown = 0.3;
  }
}

function awayPoint(f: Fighter, player: Fighter) {
  const dx = f.body.x - player.body.x;
  const dz = f.body.z - player.body.z;
  const d = Math.hypot(dx, dz) || 1;
  return { x: f.body.x + (dx / d) * 3, z: f.body.z + (dz / d) * 3 };
}

function turnTo(f: Fighter, yaw: number, dt: number) {
  let gap = yaw - f.yaw;
  while (gap > Math.PI) gap -= Math.PI * 2;
  while (gap < -Math.PI) gap += Math.PI * 2;
  const step = Math.min(Math.abs(gap), AI_TURN * dt);
  f.yaw += Math.sign(gap) * step;
}

function walkFighter(
  f: Fighter,
  target: Readonly<{ x: number; z: number }>,
  world: CombatWorld,
  dt: number,
  scale: number,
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
  turnTo(f, yaw, dt);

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
};

export function weaponName(weapon: WeaponId) {
  return { sword: "剑", spear: "枪", whip: "鞭", bow: "弓" }[weapon];
}

export function hpBar(f: Fighter) {
  return `${Math.max(0, Math.ceil(f.hp))}`;
}
