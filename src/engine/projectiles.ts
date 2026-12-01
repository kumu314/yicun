import type { ActorId, ProjectileView, VecXZ } from "../../contracts/v2/realtime.ts";
import { arrowBlockAt, yard } from "./yard.ts";

export const arrowSpeed = 0.52;
export const arrowRange = 12;
// #102 F1：弓的真实横向命中半宽。渲染层与判定共用同一常量，避免第二处魔数。
export const arrowHitRadius = 0.34;

export interface Arrow extends ProjectileView {
  readonly power: number;
  readonly remaining: number;
  readonly targetId: ActorId;
  // #102 F3：离弦帧。age===0 只推进一格、不结算，让玩家能看到箭真正飞出去。
  readonly age: number;
}

export function launchArrow(
  id: string, actorId: ActorId, targetId: ActorId, position: VecXZ, yaw: number, power: number,
): Arrow {
  return { id, actorId, targetId, position, yaw, power, remaining: arrowRange, age: 0 };
}

export type ArrowStep =
  | { kind: "hit"; targetId: ActorId; distance: number }
  | { kind: "miss" }
  | { kind: "fly"; arrow: Arrow };

export function advanceArrow(arrow: Arrow, targets: readonly { id: ActorId; position: VecXZ }[]): ArrowStep {
  const x = Math.sin(arrow.yaw);
  const z = Math.cos(arrow.yaw);
  const step = Math.min(arrow.remaining, arrowSpeed);
  const from = arrow.position;
  const to = { x: from.x + x * step, z: from.z + z * step };
  // #102 F3：离弦帧只跳过「目标命中」判定，让 0–1 米从 0 步变 1 步、肉眼可见箭飞出一格。
  // 柱子遮挡与出界仍照常结算——否则离弦这一格的推进会穿过薄柱，制造穿柱 bug。
  const obstruction = arrowBlockAt(from, to) * step;
  if (arrow.age === 0) {
    if (obstruction <= step ||
        to.x < yard.minX || to.x > yard.maxX || to.z < yard.minZ || to.z > yard.maxZ) {
      return { kind: "miss" };
    }
    return {
      kind: "fly",
      arrow: { ...arrow, position: to, remaining: arrow.remaining - step, age: 1 },
    };
  }
  let first = obstruction;
  let hitId: ActorId | undefined;
  for (const target of targets) {
    const dx = target.position.x - from.x;
    const dz = target.position.z - from.z;
    const along = dx * x + dz * z;
    const lateral = dx * z - dz * x;
    if (Math.abs(lateral) > arrowHitRadius) continue;
    const chord = Math.sqrt(arrowHitRadius ** 2 - lateral ** 2);
    const enter = Math.max(0, along - chord);
    if (along + chord >= 0 && enter <= step && enter < first) {
      first = enter;
      hitId = target.id;
    }
  }
  if (hitId) {
    // #102 F2：把发射点到命中点的距离带回 sim，用于贴脸伤害衰减。
    // arrow.remaining 从 arrowRange 起算，已飞距离 = arrowRange - remaining，再加本帧进入量。
    return { kind: "hit", targetId: hitId, distance: arrowRange - arrow.remaining + first };
  }
  if (obstruction <= step || arrow.remaining <= step ||
      to.x < yard.minX || to.x > yard.maxX || to.z < yard.minZ || to.z > yard.maxZ) {
    return { kind: "miss" };
  }
  return { kind: "fly", arrow: { ...arrow, position: to, remaining: arrow.remaining - step, age: arrow.age + 1 } };
}
