import type { VecXZ } from "../../contracts/v2/realtime.ts";

// 米制，+Z 指向山道。A 的地图与碰撞是唯一依据，渲染层只做呈现。
export const yard = { halfWidth: 6.8, halfDepth: 6.2, bodyRadius: 0.28 } as const;

export type Box = Readonly<{
  id: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
}>;

export const obstacles: readonly Box[] = [
  { id: "portico-west", x: -2, z: 3.9, width: 0.46, depth: 0.5, height: 2.85 },
  { id: "portico-east", x: 2, z: 3.9, width: 0.46, depth: 0.5, height: 2.85 },
  { id: "low-wall", x: -3.9, z: 0.6, width: 0.56, depth: 4.2, height: 0.85 },
];

// 挡视线与箭矢的最低高度。矮墙只拦脚步，不挡射线。
export const sightHeight = 1.2;

export function freeAt(point: VecXZ, radius = yard.bodyRadius): boolean {
  if (
    Math.abs(point.x) > yard.halfWidth - radius ||
    Math.abs(point.z) > yard.halfDepth - radius
  )
    return false;
  return obstacles.every(
    (box) =>
      Math.abs(point.x - box.x) >= box.width / 2 + radius ||
      Math.abs(point.z - box.z) >= box.depth / 2 + radius,
  );
}

// 逐轴推进：贴墙时保留切向位移，转向和起手不清零速度。
export function slideWalk(
  from: VecXZ,
  delta: VecXZ,
  radius = yard.bodyRadius,
): VecXZ {
  const x = freeAt({ x: from.x + delta.x, z: from.z }, radius)
    ? from.x + delta.x
    : from.x;
  const z = freeAt({ x, z: from.z + delta.z }, radius) ? from.z + delta.z : from.z;
  return { x, z };
}

function segmentHitsBox(
  a: VecXZ,
  b: VecXZ,
  box: Box,
  pad: number,
): boolean {
  const minX = box.x - box.width / 2 - pad;
  const maxX = box.x + box.width / 2 + pad;
  const minZ = box.z - box.depth / 2 - pad;
  const maxZ = box.z + box.depth / 2 + pad;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  let near = 0;
  let far = 1;
  const slabs: readonly [number, number, number, number][] = [
    [a.x, dx, minX, maxX],
    [a.z, dz, minZ, maxZ],
  ];
  for (const [origin, delta, low, high] of slabs) {
    if (Math.abs(delta) < 1e-9) {
      if (origin < low || origin > high) return false;
      continue;
    }
    let enter = (low - origin) / delta;
    let exit = (high - origin) / delta;
    if (enter > exit) {
      const swap = enter;
      enter = exit;
      exit = swap;
    }
    near = Math.max(near, enter);
    far = Math.min(far, exit);
    if (near > far) return false;
  }
  return true;
}

export function blocksLine(a: VecXZ, b: VecXZ, pad = 0): boolean {
  return obstacles.some(
    (box) =>
      box.height >= sightHeight && segmentHitsBox(a, b, box, pad),
  );
}

// 直线走廊是否可走。移动只做直线推进，所以有障碍横在中间的点不能当作可达。
export function clearWalk(
  a: VecXZ,
  b: VecXZ,
  radius = yard.bodyRadius,
): boolean {
  if (!freeAt(b, radius)) return false;
  return obstacles.every((box) => !segmentHitsBox(a, b, box, radius));
}
