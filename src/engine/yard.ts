import type { VecXZ } from "../../contracts/v2/realtime.ts";

// 米制，+Z 指向山道。A 的地图与碰撞是唯一依据，渲染层只做呈现。
// 四边分别给值：两翼可单独放宽，正面（+Z 柱廊）与身后（-Z）保持不变。
// #79 实测的敏感轴是深度——哪怕只把 -Z 放宽 1 米，four-bow-whip 也会在
// 第 301 步被 bandit-b 打中；只放宽 ±X 则三条无伤路线全部保持零受伤。
export const yard = {
  minX: -9,
  maxX: 9,
  minZ: -6.2,
  maxZ: 6.2,
  bodyRadius: 0.28,
} as const;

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
    point.x < yard.minX + radius ||
    point.x > yard.maxX - radius ||
    point.z < yard.minZ + radius ||
    point.z > yard.maxZ - radius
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

// 线段与膨胀盒的重叠区间。纯擦边（区间长度为 0）不算进入，贴墙向外走才不会被误拒。
type Span = Readonly<{ near: number; far: number }>;
const touchEpsilon = 1e-9;

function segmentBoxSpan(
  a: VecXZ,
  b: VecXZ,
  box: Box,
  pad: number,
): Span | null {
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
      if (origin < low || origin > high) return null;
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
    if (near > far) return null;
  }
  return { near, far };
}

function overlaps(span: Span): boolean {
  return span.far - span.near > touchEpsilon;
}

export function blocksLine(a: VecXZ, b: VecXZ, pad = 0): boolean {
  return obstacles.some((box) => {
    if (box.height < sightHeight) return false;
    const span = segmentBoxSpan(a, b, box, pad);
    return span !== null && overlaps(span);
  });
}

// 直线走廊是否可走。移动只做直线推进，所以有障碍横在中间的点不能当作可达。
export function clearWalk(
  a: VecXZ,
  b: VecXZ,
  radius = yard.bodyRadius,
): boolean {
  if (!freeAt(b, radius)) return false;
  return obstacles.every((box) => {
    const span = segmentBoxSpan(a, b, box, radius);
    return span === null || !overlaps(span);
  });
}

// 箭矢沿直线飞行，返回首个挡箭遮挡物的距离；无遮挡为 Infinity。
// 箭只要在本步触到柱面就算拦下（含纯擦边），与贴墙行走的判定刻意分开。
export function arrowBlockAt(a: VecXZ, b: VecXZ): number {
  let first = Infinity;
  for (const box of obstacles) {
    if (box.height < sightHeight) continue;
    const span = segmentBoxSpan(a, b, box, 0);
    if (span !== null) first = Math.min(first, Math.max(0, span.near));
  }
  return first;
}
