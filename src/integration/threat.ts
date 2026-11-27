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
