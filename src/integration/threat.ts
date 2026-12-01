import type { Sector } from "../engine/geometry.ts";

// Local practice guard only. Coordinates use metres from the guard, zero yaw along +Z.
export const threats = {
  thrust: { near: 0.72, far: 3.15, halfAngle: 0.28 },
  sweep: { near: 0, far: 2.6, halfAngle: 1.65 },
} as const;
export function sectorMesh({
  near,
  far,
  halfAngle,
}: Sector) {
  const positions: number[] = [],
    indices: number[] = [];
  const segments = 64;
  for (let n = 0; n <= segments; n++) {
    const angle = -halfAngle + (2 * halfAngle * n) / segments;
    for (const radius of [near, far])
      positions.push(radius * Math.sin(angle), 0, radius * Math.cos(angle));
    if (n > 0) {
      const k = 2 * n;
      indices.push(k - 2, k - 1, k, k, k - 1, k + 1);
    }
  }
  return { positions, indices };
}

// #102 F1：弓的瞄准带画「真实命中走廊」而不是扇形——扇形半角 0.12 rad 在 12 m 处
// 半宽达 1.44 m，远超箭的实际横向容差 0.34 m，越远越误导。走廊是贴地矩形 + 远端半圆，
// 半圆只是视觉收尾，不计入判定宽度；宽度直接取 projectiles 的 arrowHitRadius。
export function corridorMesh({
  halfWidth,
  near,
  far,
}: { halfWidth: number; near: number; far: number }) {
  const positions: number[] = [],
    indices: number[] = [];
  const capSegments = 24;
  // 顶点序列（俯视 XZ，+Z 为前方）：近端左角 → 近端右角 → 远端半圆（θ: 0→π）。
  positions.push(-halfWidth, 0, near, halfWidth, 0, near);
  for (let n = 0; n <= capSegments; n++) {
    const theta = (Math.PI * n) / capSegments;
    positions.push(halfWidth * Math.cos(theta), 0, far + halfWidth * Math.sin(theta));
  }
  // 走廊整体为凸形，取几何中心做扇形三角化即可覆盖全部区域。
  const center = positions.length / 3;
  positions.push(0, 0, (near + far) / 2);
  const ring = center - 1;
  for (let i = 0; i < ring; i++) indices.push(center, i, (i + 1) % ring);
  return { positions, indices };
}
