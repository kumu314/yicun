import { Color3 } from "@babylonjs/core/Maths/math.color";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { Scene } from "@babylonjs/core/scene";

// 战斗背景只做视觉与叙事层：所有装饰都在 yard 之外，或贴着地面做非碰撞贴片，
// 不改 yard / obstacles / 扇区，也不进 contracts。A 的地图与碰撞仍是唯一依据。
//
// 两个主题都用程序化几何，不引入外部 GLB：
//   bridge-snow  断桥残雪——石拱桥、断口、残雪、冷色雾
//   mountain-road 崎岖山道——多层锯齿山脊、松林、乱石、土路
// 选择 station 时恢复原驿站配置，保证零回归。

export const backdropIds = ["station", "bridge-snow", "mountain-road"] as const;
export type BackdropId = (typeof backdropIds)[number];

export const backdropNames: Record<BackdropId, string> = {
  station: "驿站",
  "bridge-snow": "断桥残雪",
  "mountain-road": "崎岖山道",
};

export function backdropOf(value: string | null | undefined): BackdropId {
  return (backdropIds as readonly string[]).includes(value ?? "")
    ? (value as BackdropId)
    : "station";
}

type Atmosphere = {
  clear: string;
  fog: string;
  fogStart: number;
  fogEnd: number;
  sky: string;
  skyGround: string;
  skyIntensity: number;
  sun: string;
  sunIntensity: number;
};

const atmospheres: Record<BackdropId, Atmosphere> = {
  station: {
    clear: "#cfd6cc",
    fog: "#c7d4c9",
    fogStart: 14,
    fogEnd: 52,
    sky: "#ffffff",
    skyGround: "#000000",
    skyIntensity: 1.18,
    sun: "#ffffff",
    sunIntensity: 0.85,
  },
  "bridge-snow": {
    clear: "#e6eceb",
    fog: "#dce6e5",
    fogStart: 13,
    fogEnd: 70,
    sky: "#e8f0f1",
    skyGround: "#94a2a3",
    skyIntensity: 1.06,
    sun: "#eef4f4",
    sunIntensity: 0.55,
  },
  "mountain-road": {
    clear: "#d6dcd1",
    fog: "#c8d0c5",
    fogStart: 14,
    fogEnd: 90,
    sky: "#eef0e4",
    skyGround: "#8b907f",
    skyIntensity: 1.02,
    sun: "#f2f0df",
    sunIntensity: 0.8,
  },
};

type Owned = {
  meshes: Mesh[];
  materials: StandardMaterial[];
};

function lit(scene: Scene, owned: Owned, name: string, hex: string, alpha = 1) {
  const material = new StandardMaterial(name, scene);
  material.diffuseColor = Color3.FromHexString(hex);
  material.specularColor = Color3.Black();
  material.alpha = alpha;
  owned.materials.push(material);
  return material;
}

function flat(scene: Scene, owned: Owned, name: string, hex: string, alpha = 1) {
  const material = new StandardMaterial(name, scene);
  // 远山、树冠用平涂墨色：不吃光照，只交给雾去分层，读起来像水墨剪影。
  material.disableLighting = true;
  material.emissiveColor = Color3.FromHexString(hex);
  material.diffuseColor = Color3.Black();
  material.specularColor = Color3.Black();
  material.backFaceCulling = false;
  material.alpha = alpha;
  owned.materials.push(material);
  return material;
}

function add(owned: Owned, root: TransformNode, mesh: Mesh, material: StandardMaterial) {
  mesh.parent = root;
  mesh.material = material;
  mesh.isPickable = false;
  owned.meshes.push(mesh);
  return mesh;
}

function snowPatch(
  scene: Scene,
  owned: Owned,
  root: TransformNode,
  material: StandardMaterial,
  x: number,
  z: number,
  width: number,
  depth: number,
  y = 0.018,
) {
  const patch = CreateSphere("snow-patch", { diameter: 1, segments: 5 }, scene);
  patch.scaling.set(width, 0.012, depth);
  patch.position.set(x, y, z);
  return add(owned, root, patch, material);
}

function ridge(
  scene: Scene,
  owned: Owned,
  root: TransformNode,
  material: StandardMaterial,
  z: number,
  span: number,
  peaks: readonly number[],
) {
  const mesh = new Mesh("ink-ridge", scene);
  const positions: number[] = [];
  const indices: number[] = [];
  for (let index = 0; index < peaks.length; index++) {
    const x = -span / 2 + (span * index) / (peaks.length - 1);
    positions.push(x, -1, z, x, peaks[index], z);
  }
  for (let index = 0; index < peaks.length - 1; index++) {
    const bottom = index * 2;
    const top = bottom + 1;
    const nextBottom = bottom + 2;
    const nextTop = bottom + 3;
    indices.push(bottom, top, nextBottom, top, nextTop, nextBottom);
  }
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = positions.map((_, index) => (index % 3 === 2 ? -1 : 0));
  data.applyToMesh(mesh);
  return add(owned, root, mesh, material);
}

function archBridge(scene: Scene, owned: Owned, root: TransformNode) {
  const stone = lit(scene, owned, "backdrop-stone", "#7d847e");
  const darkStone = lit(scene, owned, "backdrop-stone-dark", "#5f665f");
  const snow = lit(scene, owned, "backdrop-snow", "#f2f5f1");
  const water = lit(scene, owned, "backdrop-water", "#b6c7c8", 0.62);

  // 桥整体偏到 +X 侧：驿站牌坊占 x ∈ [-3.13, 3.13]、高到 y=3.6，正立在默认镜头中央。
  // 断桥原本贴在 x=0 的 +Z 正后方，第三人称里被牌坊整片挡住；按视线相似三角形，
  // 桥心要越过 x≈5.9 才看得到断口，取 7 留一点余量。桥台/雪坡/冰面全部跟着走。
  const offset = 7;

  // 桥下的冰面/水面只铺在 yard 之外（z > 6.2），不覆盖场地地台。
  const river = CreateBox("frozen-river", { width: 5, height: 0.01, depth: 8 }, scene);
  river.position.set(offset, 0.004, 10.5);
  add(owned, root, river, water);

  // 断桥是远景，不是头顶的拱顶：压低拱高、收窄跨度，让默认第三人称能看全桥面。
  // 固定全景（相机 0,15,-11、fov 0.85）在 z=11.5 以后把桥拱切在上缘，
  // 收到 z=8.5 后桥顶（bankY + arch + 栏杆 1.04 = 2.64）落进画面；
  // 跨度同步收到 8，右端才不会滑出第三人称的水平视野。
  const z = 8.5;
  const span = 8;
  const bankY = 0.7;
  const arch = 0.9;
  const depth = 2.4;
  const count = 14;
  const segment = span / count;
  const gap = { from: 0.44, to: 0.78 };
  let inGap = false;
  for (let index = 0; index < count; index++) {
    const t = -1 + (index + 0.5) * (2 / count);
    // 断口：中偏右缺两段，桥面从缺口处断开。
    if (t > gap.from && t < gap.to) {
      if (!inGap) {
        // 断口左缘：外侧高、缺口侧低。
        const edgeT = gap.from;
        const shard = CreateBox("bridge-shard", { width: 0.9, height: 0.26, depth }, scene);
        shard.position.set(offset + edgeT * (span / 2) + 0.3, bankY + arch * (1 - edgeT * edgeT) - 0.14, z);
        shard.rotation.z = -0.55;
        add(owned, root, shard, darkStone);
        inGap = true;
      }
      continue;
    }
    const x = offset + t * (span / 2);
    const y = bankY + arch * (1 - t * t);
    if (inGap) {
      // 断口右缘：缺口侧低、外侧高。
      const edgeT = gap.to;
      const shard = CreateBox("bridge-shard", { width: 0.9, height: 0.26, depth }, scene);
      shard.position.set(offset + edgeT * (span / 2) - 0.3, bankY + arch * (1 - edgeT * edgeT) - 0.14, z);
      shard.rotation.z = 0.55;
      add(owned, root, shard, darkStone);
      inGap = false;
    }
    const slope = (-2 * arch * t) / (span / 2);
    const angle = Math.atan(slope);
    const length = segment / Math.cos(angle) + 0.04;
    const deck = CreateBox("bridge-deck", { width: length, height: 0.42, depth }, scene);
    deck.position.set(x, y, z);
    deck.rotation.z = angle;
    add(owned, root, deck, stone);

    const cap = CreateBox("bridge-snow", { width: length * 0.94, height: 0.06, depth: depth * 0.9 }, scene);
    cap.position.set(x, y + 0.24, z);
    cap.rotation.z = angle;
    add(owned, root, cap, snow);

    for (const side of [-1, 1]) {
      const rail = CreateBox("bridge-parapet", { width: length, height: 0.8, depth: 0.2 }, scene);
      rail.position.set(x, y + 0.61, z + side * (depth / 2 - 0.1));
      rail.rotation.z = angle;
      add(owned, root, rail, stone);
      const railSnow = CreateBox("bridge-rail-snow", { width: length * 0.92, height: 0.06, depth: 0.24 }, scene);
      railSnow.position.set(x, y + 1.04, z + side * (depth / 2 - 0.1));
      railSnow.rotation.z = angle;
      add(owned, root, railSnow, snow);
    }
  }

  // 两端桥台与雪坡。
  for (const side of [-1, 1]) {
    const abutment = CreateBox("bridge-abutment", { width: 2.2, height: 1.2, depth: 2.9 }, scene);
    abutment.position.set(offset + side * 2.2, 0.6, z);
    add(owned, root, abutment, darkStone);
    const cap = CreateBox("bridge-abutment-snow", { width: 2.3, height: 0.06, depth: 3.0 }, scene);
    cap.position.set(offset + side * 2.2, 1.2, z);
    add(owned, root, cap, snow);
    // 雪坡再往后推 1.5 米，避免球体前缘探进 yard（yard.maxZ = 6.2）。
    const bank = CreateSphere("snow-bank", { diameter: 1, segments: 10 }, scene);
    bank.scaling.set(4.4, 0.8, 3.0);
    bank.position.set(offset + side * 4.0, 0.1, z + 1.0);
    add(owned, root, bank, snow);
  }

  // 远山：两层淡墨，压在雾里，给断桥一个纵深。
  ridge(scene, owned, root, flat(scene, owned, "ridge-far", "#9fa8a2"), 30, 120,
    [-1, 7, 4, 10, 6, 13, 5, 9, 3, 8, -1]);
  ridge(scene, owned, root, flat(scene, owned, "ridge-near", "#87928b"), 21, 96,
    [0, 5, 8, 4, 7, 3, 6, 4, 7, 2]);

  // 场内残雪只做贴片，贴着地台，不参与碰撞。用低面数球压扁成不规则雪堆，
  // 再错开朝向，避免一排纯白圆点像地标。
  const patches: readonly [number, number, number, number, number][] = [
    [-7.2, 3.9, 1.5, 0.8, 0.8], [-4.6, 5.5, 1.2, 0.6, 0.5],
    [4.4, 5.4, 1.5, 0.7, -0.7], [7.1, 4.3, 1.4, 0.7, -0.2],
  ];
  for (const [x, z2, width, depth2, turn] of patches) {
    snowPatch(scene, owned, root, snow, x, z2, width, depth2).rotation.y = turn;
  }
  const wallSnow = CreateBox("low-wall-snow", { width: 0.62, height: 0.04, depth: 4.3 }, scene);
  wallSnow.position.set(-3.9, 0.87, 0.6);
  add(owned, root, wallSnow, snow);
}

function pine(
  scene: Scene,
  owned: Owned,
  root: TransformNode,
  trunk: StandardMaterial,
  needles: StandardMaterial,
  x: number,
  z: number,
  height: number,
) {
  const log = CreateCylinder("pine-trunk", { height: height * 0.42, diameterTop: 0.14, diameterBottom: 0.22, tessellation: 6 }, scene);
  log.position.set(x, height * 0.21, z);
  add(owned, root, log, trunk);
  for (let tier = 0; tier < 3; tier++) {
    const bottom = height * (0.3 + tier * 0.19);
    const cone = CreateCylinder("pine-canopy", {
      height: height * 0.42,
      diameterTop: 0,
      diameterBottom: height * (0.46 - tier * 0.09),
      tessellation: 7,
    }, scene);
    cone.position.set(x, bottom + height * 0.2, z);
    add(owned, root, cone, needles);
  }
}

function mountainRoad(scene: Scene, owned: Owned, root: TransformNode) {
  const earth = lit(scene, owned, "backdrop-earth", "#55503f");
  const road = lit(scene, owned, "backdrop-road", "#464032");
  const rock = lit(scene, owned, "backdrop-rock", "#4a4e46");
  const grass = flat(scene, owned, "backdrop-grass", "#5f6759");
  const trunk = lit(scene, owned, "pine-trunk", "#2f2b24");
  const needles = flat(scene, owned, "pine-needles", "#435046");

  const ground = CreateGround("outer-terrain", { width: 180, height: 180, subdivisions: 1 }, scene);
  ground.position.y = -0.024;
  add(owned, root, ground, earth);

  // 山道从场地 +Z 边缘接出去，宽度比院子窄，暗示越走越窄。
  const path = CreateBox("mountain-path", { width: 3.3, height: 0.02, depth: 24 }, scene);
  path.position.set(0, 0.002, 18.2);
  add(owned, root, path, road);

  ridge(scene, owned, root, flat(scene, owned, "ridge-far", "#a3aaa1"), 50, 150,
    [-1, 8, 5, 12, 7, 15, 6, 11, 4, 9, 2, 10, -1]);
  ridge(scene, owned, root, flat(scene, owned, "ridge-mid", "#8d948a"), 38, 130,
    [0, 6, 10, 5, 9, 4, 11, 6, 8, 3, 7, 2]);
  ridge(scene, owned, root, flat(scene, owned, "ridge-near", "#6f7a70"), 27, 112,
    [0, 5, 8, 4, 7, 3, 9, 5, 6, 2, 5, 1]);

  // 松林分列两侧，避开院子与相机后撤区（|x| < 11 / z > -14 的低空留空）。
  const trees: readonly [number, number, number][] = [
    [-13.2, 2.4, 3.6], [-15.6, 5.2, 4.2], [-12.4, 8.4, 3.3], [-16.2, 10.8, 4.0],
    [-13.8, 14.0, 3.4], [13.0, 2.6, 3.5], [15.4, 5.4, 4.1], [12.2, 8.2, 3.2],
    [16.0, 10.6, 3.9], [14.2, 13.8, 3.5], [-7.8, 19.2, 3.1], [7.6, 19.6, 3.2],
    [-10.6, 21.4, 3.6], [10.8, 21.0, 3.7],
  ];
  for (const [x, z, height] of trees) pine(scene, owned, root, trunk, needles, x, z, height);

  // 乱石压低前景，补足「崎岖」。
  const rocks: readonly [number, number, number, number, number][] = [
    [-10.8, 1.2, 1.7, 0.7, 1.2], [11.2, 0.8, 1.5, 0.55, 1.0],
    [-9.6, 12.2, 2.0, 0.8, 1.4], [9.8, 13.0, 1.8, 0.7, 1.2],
    [-2.3, 20.2, 1.4, 0.5, 1.0], [2.1, 21.4, 1.6, 0.6, 1.1],
    [-18.0, 7.4, 2.6, 1.1, 1.8], [18.2, 8.2, 2.4, 1.0, 1.7],
  ];
  for (const [x, z, width, height, depth] of rocks) {
    const stone = CreateSphere("mountain-rock", { diameter: 1, segments: 6 }, scene);
    stone.scaling.set(width, height, depth);
    stone.position.set(x, height * 0.42, z);
    stone.rotation.y = (x * 1.7 + z) % Math.PI;
    add(owned, root, stone, rock);
  }

  // 路边枯草与碎石，只铺在场地外。
  for (let index = 0; index < 18; index++) {
    const spread = index % 2 === 0 ? -1 : 1;
    const x = spread * (2.4 + (index % 5) * 0.7);
    const z = 7.4 + Math.floor(index / 2) * 1.6;
    snowPatch(scene, owned, root, grass, x, z, 0.5 + (index % 3) * 0.16, 0.34, 0.016);
  }
}

function findLights(scene: Scene) {
  const sky = scene.getLightByName("sky");
  const sun = scene.getLightByName("sun");
  return {
    sky: sky instanceof HemisphericLight ? sky : null,
    sun: sun instanceof DirectionalLight ? sun : null,
  };
}

function atmosphere(scene: Scene, id: BackdropId) {
  const theme = atmospheres[id];
  scene.clearColor = Color3.FromHexString(theme.clear).toColor4(1);
  scene.fogColor = Color3.FromHexString(theme.fog);
  scene.fogStart = theme.fogStart;
  scene.fogEnd = theme.fogEnd;
  const { sky, sun } = findLights(scene);
  if (sky) {
    sky.diffuse = Color3.FromHexString(theme.sky);
    sky.groundColor = Color3.FromHexString(theme.skyGround);
    sky.intensity = theme.skyIntensity;
  }
  if (sun) {
    sun.diffuse = Color3.FromHexString(theme.sun);
    sun.intensity = theme.sunIntensity;
  }
}

export type Backdrop = Readonly<{
  id: BackdropId;
  dispose: () => void;
}>;

export function applyBackdrop(scene: Scene, id: BackdropId): Backdrop {
  atmosphere(scene, id);
  const owned: Owned = { meshes: [], materials: [] };
  const root = new TransformNode("backdrop-" + id, scene);
  if (id === "bridge-snow") archBridge(scene, owned, root);
  if (id === "mountain-road") mountainRoad(scene, owned, root);
  // 相机后撤到 z ≈ -12 时旁侧松石不应穿进镜头：装饰集本身留了这个空档。
  root.position.set(0, 0, 0);
  return {
    id,
    dispose() {
      for (const mesh of owned.meshes) mesh.dispose();
      for (const material of owned.materials) material.dispose();
      root.dispose();
    },
  };
}

// 供调试与验收脚本读取当前主题的雾/光线，不参与战斗逻辑。
export function atmosphereOf(id: BackdropId) {
  return atmospheres[id];
}

