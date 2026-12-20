// 1.4+ 关卡道具的最小程序化资产库。
//
// 只负责“搭形状”：路牌、铜锣、神龛、石碑、葫芦/遗骨、门旗。
// 全部复用 parts.ts 的几何原语与 materials.ts 的材质，不引入外部 GLB/贴图。
// 静态道具按材质合并；需要独立动画/射落的物件（铜锣）后续再拆独立 mesh。

import { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { makePartBatch, boxPart, cylPart, spherePart } from "./parts.ts";
import type { Materials } from "./materials.ts";

export type PropKind = "signpost" | "gong" | "shrine" | "stele" | "gourd" | "bones" | "gate-flag";

function at(part: ReturnType<typeof boxPart>, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
  part.position.set(x, y, z);
  part.rotation.set(rx, ry, rz);
  return part;
}

export function createProp(scene: Scene, M: Materials, kind: PropKind, x = 0, y = 0, z = 0): Mesh[] {
  const B = makePartBatch(scene);
  switch (kind) {
    case "signpost": {
      B.keep(M.bark, at(cylPart(1.7, 0.1, 0.14, 7), x, y + 0.85, z));
      B.keep(M.pale, at(boxPart(0.9, 0.5, 0.08), x, y + 1.5, z));
      B.keep(M.pale, at(boxPart(0.82, 0.08, 0.1), x, y + 1.2, z));
      break;
    }
    case "gong": {
      B.keep(M.bark, at(cylPart(2.1, 0.12, 0.16, 7), x - 0.75, y + 1.05, z));
      B.keep(M.bark, at(cylPart(2.1, 0.12, 0.16, 7), x + 0.75, y + 1.05, z));
      B.keep(M.bark, at(boxPart(1.8, 0.12, 0.12), x, y + 2.05, z));
      B.keep(M.iron, at(cylPart(0.08, 1.2, 1.2, 20), x, y + 1.55, z, Math.PI / 2));
      B.keep(M.gold, at(spherePart(0.16, 0.16, 0.16, 8), x, y + 1.55, z + 0.04));
      B.keep(M.rope, at(cylPart(0.45, 0.03, 0.03, 5), x, y + 1.98, z));
      break;
    }
    case "shrine": {
      B.keep(M.stone, at(boxPart(1.5, 0.3, 1.1), x, y + 0.15, z));
      B.keep(M.pale, at(boxPart(1.1, 0.9, 0.8), x, y + 0.75, z));
      B.keep(M.thatch, at(boxPart(1.5, 0.18, 1.2), x, y + 1.3, z, 0, 0, 0.06));
      B.keep(M.iron, at(cylPart(0.18, 0.42, 0.32, 10), x, y + 1.45, z));
      break;
    }
    case "stele": {
      B.keep(M.stone, at(boxPart(0.9, 0.22, 0.6), x, y + 0.11, z));
      B.keep(M.pale, at(boxPart(0.56, 1.2, 0.18), x, y + 0.82, z));
      B.keep(M.stone, at(boxPart(0.7, 0.16, 0.3), x, y + 1.46, z));
      break;
    }
    case "gourd": {
      B.keep(M.pale, at(spherePart(0.34, 0.3, 0.34, 10), x, y + 0.2, z));
      B.keep(M.pale, at(spherePart(0.2, 0.18, 0.2, 8), x, y + 0.46, z));
      B.keep(M.rope, at(cylPart(0.1, 0.1, 0.1, 6), x, y + 0.58, z));
      break;
    }
    case "bones": {
      B.keep(M.paper, at(cylPart(0.55, 0.05, 0.06, 5), x - 0.15, y + 0.08, z, 0, 0, 1.2));
      B.keep(M.paper, at(cylPart(0.45, 0.05, 0.06, 5), x + 0.15, y + 0.1, z, 0, 0.5, -0.9));
      B.keep(M.paper, at(spherePart(0.22, 0.2, 0.22, 8), x, y + 0.18, z));
      break;
    }
    case "gate-flag": {
      B.keep(M.bark, at(cylPart(4.4, 0.08, 0.14, 7), x, y + 2.2, z));
      B.keep(M.banner("prop-gate", "#8f2f22", "#e0b45a", "义", "flame", 256, 192), at(boxPart(1.15, 0.8, 0.03), x + 0.6, y + 3.6, z));
      break;
    }
  }
  return B.merge(`prop-${kind}`);
}
