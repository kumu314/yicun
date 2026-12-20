// 群战导演（v3 §10 / 质量计划 3.1）：同时进攻名额 2、两次起手间隔 ≈ 0.7 s、环位分配。
//
// 口径参考长风 Coordinator(2, 0.7) 的设计意图（仅思路，无代码/资产复制）：
//   - 每个敌人在「起手成功」时占一个出手名额；收招回到待机（且没有连招待续）就释放；
//   - 新起手必须满足：名额未满 + 距上一次【新起手】≥ gap；快刀手连招续斩沿用已占名额；
//   - 环位把玩家周围 8 个方位固定分给接近的敌人，各走各的方位而不是踩同一条线；
//     玩家不动时同侧敌人会自然分开，从侧面绕后也更容易被玩家读出来。
//
// 纯逻辑、无随机、无 Babylon：世界每帧 tickDirector → updateRing → updateAI(…, director)。

import { weapons } from "../engine/weapons.ts";
import type { Fighter } from "./combat.ts";

export const DIRECTOR_MAX_ATTACKERS = 2;
export const DIRECTOR_ATTACK_GAP = 0.7;
export const RING_SLOTS = 8;
/** 只有离玩家这么近的敌人才分配环位；回营/脱战的敌人不占位。 */
export const RING_RANGE = 34;
const BODY_RADIUS = 0.42;

export type Director = {
  /** 导演自己的时钟（秒）：由 tickDirector 推进，不用调用方传时间戳。 */
  time: number;
  /** 上一次【新起手】的时刻；连招续斩不刷新它。 */
  lastStart: number;
  maxAttackers: number;
  gap: number;
  /** 当前占着出手名额的战斗者，按领取顺序排列（确定性）。 */
  slots: Fighter[];
  /** 环位：敌人 id → 槽序号 0..RING_SLOTS-1，稳定保留到敌人离开/倒下。 */
  ring: Map<string, number>;
};

export type DirectorView = Readonly<{
  maxAttackers: number;
  gap: number;
  time: number;
  lastStart: number;
  attackers: readonly string[];
  ring: Readonly<Record<string, number>>;
}>;

export function createDirector(
  maxAttackers: number = DIRECTOR_MAX_ATTACKERS,
  gap: number = DIRECTOR_ATTACK_GAP,
): Director {
  return { time: 0, lastStart: -Infinity, maxAttackers, gap, slots: [], ring: new Map() };
}

export function resetDirector(d: Director): void {
  d.time = 0;
  d.lastStart = -Infinity;
  d.slots.length = 0;
  d.ring.clear();
}

export function tickDirector(d: Director, dt: number): void {
  d.time += dt;
}

/** 收招回到待机且没有连招待续 → 释放出手名额。 */
function releaseIdle(d: Director): void {
  for (let i = d.slots.length - 1; i >= 0; i--) {
    const f = d.slots[i];
    if (f.dead || (f.phase === "idle" && f.comboLeft <= 0)) d.slots.splice(i, 1);
  }
}

/**
 * 此刻能否起手：
 *   - 已经占着名额（快刀手连招续斩）→ 直接允许，不重复检查间隔；
 *   - 新起手 → 名额未满，且距上次新起手 ≥ gap（留 1e-6 给 1/60 步长累计误差）。
 */
export function canStartAttack(d: Director, f: Fighter): boolean {
  releaseIdle(d);
  if (d.slots.includes(f)) return true;
  if (d.slots.length >= d.maxAttackers) return false;
  if (d.time - d.lastStart < d.gap - 1e-6) return false;
  return true;
}

/** startAttack 成功后登记：新占名额的起手刷新全局间隔；续斩只续名额。 */
export function beginAttack(d: Director, f: Fighter): void {
  releaseIdle(d);
  if (d.slots.includes(f)) return;
  if (d.slots.length >= d.maxAttackers) return;
  d.slots.push(f);
  d.lastStart = d.time;
}

function gapAngle(a: number, b: number): number {
  let diff = a - b;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return Math.abs(diff);
}

export function ringAngle(slot: number): number {
  return (slot * Math.PI * 2) / RING_SLOTS;
}

/** 环位半径：兵器够得着的距离（略小于 0.95×reach），近战都在自己的环位上就能出手。 */
export function ringRadius(f: Fighter): number {
  const reach = weapons[f.weapon].max + BODY_RADIUS;
  return Math.max(1.55, Math.min(2.6, reach * 0.56));
}

/**
 * 每帧刷新环位归属（确定性，不随帧顺序漂移）：
 *   - 离玩家 RING_RANGE 内、非弓手、非回营的敌人参与；
 *   - 老成员保留原槽位；新成员挑一个空槽里角度最接近自己当前方位的；
 *   - 槽位满了（理论上 >8 人围攻才会发生）就复用角度最近的槽位。
 */
export function updateRing(d: Director, enemies: readonly Fighter[], player: Fighter): void {
  const near: Fighter[] = [];
  for (const f of enemies) {
    if (f.dead || f.weapon === "bow" || f.ai === "return") continue;
    if (Math.hypot(f.body.x - player.body.x, f.body.z - player.body.z) > RING_RANGE) continue;
    near.push(f);
  }
  const present = new Set(near.map((f) => f.id));
  for (const id of [...d.ring.keys()]) {
    if (!present.has(id)) d.ring.delete(id);
  }
  const taken = new Set<number>();
  for (const f of near) {
    const slot = d.ring.get(f.id);
    if (slot !== undefined) taken.add(slot);
  }
  for (const f of near) {
    if (d.ring.has(f.id)) continue;
    const angle = Math.atan2(f.body.x - player.body.x, f.body.z - player.body.z);
    let free = -1;
    let freeGap = Infinity;
    let anywhere = 0;
    let anywhereGap = Infinity;
    for (let slot = 0; slot < RING_SLOTS; slot++) {
      const gap = gapAngle(angle, ringAngle(slot));
      if (!taken.has(slot) && gap < freeGap) {
        free = slot;
        freeGap = gap;
      }
      if (gap < anywhereGap) {
        anywhere = slot;
        anywhereGap = gap;
      }
    }
    const chosen = free >= 0 ? free : anywhere;
    d.ring.set(f.id, chosen);
    if (free >= 0) taken.add(chosen);
  }
}

/** 该敌人环位上的落脚点；没有环位返回 null（远距离/回营，直接追玩家）。 */
export function ringPoint(d: Director, f: Fighter, player: Fighter): { x: number; z: number } | null {
  const slot = d.ring.get(f.id);
  if (slot === undefined) return null;
  const a = ringAngle(slot);
  const r = ringRadius(f);
  return { x: player.body.x + Math.sin(a) * r, z: player.body.z + Math.cos(a) * r };
}

/** 只读快照（探针/测试用）。 */
export function snapshotDirector(d: Director): DirectorView {
  releaseIdle(d);
  return {
    maxAttackers: d.maxAttackers,
    gap: d.gap,
    time: d.time,
    lastStart: d.lastStart,
    attackers: d.slots.map((f) => f.id),
    ring: Object.fromEntries(d.ring),
  };
}
