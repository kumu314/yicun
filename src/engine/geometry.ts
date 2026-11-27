import type { VecXZ } from "../../contracts/v2/realtime.ts";

// 水平面几何。角度用弧度，零朝向 +Z，正值向 +X 旋转。
export function yawTo(from: VecXZ, to: VecXZ): number {
  return Math.atan2(to.x - from.x, to.z - from.z);
}

export function gap(a: VecXZ, b: VecXZ): number {
  return Math.hypot(b.x - a.x, b.z - a.z);
}

export function angleGap(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

export type Sector = Readonly<{ near: number; far: number; halfAngle: number }>;

export function insideSector(
  from: VecXZ,
  to: VecXZ,
  yaw: number,
  shape: Sector,
): boolean {
  const d = gap(from, to);
  if (d < shape.near || d > shape.far) return false;
  return Math.abs(angleGap(yawTo(from, to), yaw)) <= shape.halfAngle;
}

export function normalized(move: VecXZ): VecXZ | null {
  const length = Math.hypot(move.x, move.z);
  if (length < 1e-9) return null;
  return { x: move.x / length, z: move.z / length };
}
