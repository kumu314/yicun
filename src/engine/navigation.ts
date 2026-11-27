import type { VecXZ } from "../../contracts/v2/realtime.ts";
import { blocksLine, freeAt } from "./yard.ts";

export type Anchor = Readonly<{
  id: string;
  position: VecXZ;
  seesPlayer: boolean;
}>;

const rings = [1.4, 2.2, 3.0, 4.4, 5.6] as const;
const headings = 8;

// 由 A 的地图与碰撞枚举出的落点。C 只提议 id，实际位移与碰撞仍由引擎结算。
export function anchorsAround(player: VecXZ): readonly Anchor[] {
  const anchors: Anchor[] = [];
  rings.forEach((ring, ringIndex) => {
    for (let heading = 0; heading < headings; heading++) {
      const angle = (2 * Math.PI * heading) / headings;
      const position = {
        x: player.x + Math.sin(angle) * ring,
        z: player.z + Math.cos(angle) * ring,
      };
      if (!freeAt(position)) continue;
      anchors.push({
        id: "a" + ringIndex + "-" + heading,
        position,
        seesPlayer: !blocksLine(position, player),
      });
    }
  });
  return anchors;
}

export function findAnchor(id: string, player: VecXZ): Anchor | null {
  return anchorsAround(player).find((anchor) => anchor.id === id) ?? null;
}
