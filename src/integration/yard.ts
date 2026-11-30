import type { VecXZ } from "../../contracts/v2/realtime.ts";

// Metres, +Z towards the pass. The renderer and temporary collision use these exact boxes.
// 历史练习替身的固定样例仍按旧院子（13.6 × 12.4）；正式入口的场地以 src/engine/yard.ts 为准（#79）。
export const yard = { halfWidth: 6.8, halfDepth: 6.2 };
export const obstacles = [
  { id: "portico-west", x: -2, z: 3.9, width: 0.46, depth: 0.5, height: 2.85 },
  { id: "portico-east", x: 2, z: 3.9, width: 0.46, depth: 0.5, height: 2.85 },
  { id: "low-wall", x: -3.9, z: 0.6, width: 0.56, depth: 4.2, height: 0.85 },
] as const;

export function walk(from: VecXZ, delta: VecXZ): VecXZ {
  const radius = 0.28;
  function free(x: number, z: number) {
    return (
      Math.abs(x) <= yard.halfWidth - radius &&
      Math.abs(z) <= yard.halfDepth - radius &&
      obstacles.every(
        (o) =>
          Math.abs(x - o.x) >= o.width / 2 + radius ||
          Math.abs(z - o.z) >= o.depth / 2 + radius,
      )
    );
  }
  const x = free(from.x + delta.x, from.z) ? from.x + delta.x : from.x;
  return { x, z: free(x, from.z + delta.z) ? from.z + delta.z : from.z };
}
