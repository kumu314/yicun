// 山地模式的渲染层。
//
// 只做呈现：地形网格、水面、植被 thin instance、人物与兵器、跟随镜头。
// 位置、碰撞、命中全部来自 terrain / physics / combat；这里不重新解释规则。
//
// 绘制顺序与预算：
//   - 地形按 64 m 分块（8×8），视锥剔除后通常只画 3–6 块；
//   - 松树/岩石按同一分块做 thin instance，一次 draw call 画一整片林子；
//   - 人物用现成的 traveller.glb（与驿站同一套资产），不引入新 GLB。

import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { CreatePolyhedron } from "@babylonjs/core/Meshes/Builders/polyhedronBuilder";
import type { Scene as BabylonScene } from "@babylonjs/core/scene";
import { loadActors, mountArms, mountFigure } from "../integration/artwork.ts";
import type { WeaponId } from "../../contracts/v2/realtime.ts";
import { phaseSeconds, type Fighter } from "./combat.ts";
import type { World } from "./world.ts";
import type { Prop } from "./scatter.ts";
import { SUMMIT_OUTPOST, type Hut, type Outpost } from "./outpost.ts";
import {
  GRID_STEP,
  heights,
  LAKE,
  WORLD_HALF,
  heightAt,
  normalAt,
  pathDistanceAt,
  slopeAt,
  VERTS,
  waterDepthAt,
} from "./terrain.ts";

export type View = Readonly<{
  yaw: number;
  pitch: number;
  distance: number;
  moving: boolean;
}>;

export type Renderer = Readonly<{
  scene: Scene;
  engine: Engine;
  camera: FreeCamera;
  render(world: World, view: View, dt: number): void;
  /** 世界坐标 → 屏幕像素；给 HUD 的准星与目标指示用。 */
  project(x: number, y: number, z: number): { x: number; y: number; visible: boolean };
  resize(): void;
  /** 调试用：设定后跳过跟随镜头，直接摆相机（截图验收/排查）。 */
  debugCamera(position: Readonly<{ x: number; y: number; z: number }> | null, target?: Readonly<{ x: number; y: number; z: number }>): void;
}>;

const CHUNK = 64;
const chunkCount = Math.ceil((WORLD_HALF * 2) / CHUNK);

function clamp(v: number, lo: number, hi: number) {
  return v < lo ? lo : v > hi ? hi : v;
}

function mix(a: number[], b: number[], t: number) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function hash2(ix: number, iz: number, salt: number) {
  let h = Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263) + Math.imul(salt, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const GRASS = [0.3, 0.38, 0.24];
const GRASS_DRY = [0.45, 0.42, 0.27];
const ROCK = [0.4, 0.39, 0.35];
const SNOW = [0.88, 0.9, 0.92];
const DIRT = [0.48, 0.4, 0.29];
const SHORE = [0.47, 0.45, 0.36];

function terrainColor(x: number, z: number) {
  const h = heightAt(x, z);
  const slope = slopeAt(x, z);
  const path = pathDistanceAt(x, z);
  const tint = hash2(Math.floor(x / 3), Math.floor(z / 3), 7);
  const grain = hash2(Math.floor(x * 1.7), Math.floor(z * 1.7), 23);
  let c = mix(GRASS, GRASS_DRY, tint * 0.7);
  c = mix(c, ROCK, clamp((slope - 0.5) / 0.32, 0, 1));
  c = mix(c, SNOW, clamp((h - 100) / 22 + (tint - 0.5) * 0.18, 0, 1));
  c = mix(c, SHORE, h < LAKE.level + 2.2 && Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.radius + 10 ? 0.75 : 0);
  c = mix(c, DIRT, 1 - clamp((path - 1.6) / 2.4, 0, 1));
  // 逐顶点明暗颗粒：让 2 m 网格读得出起伏，而不是一片糊。
  const shade = 0.86 + grain * 0.28;
  return [c[0] * shade, c[1] * shade, c[2] * shade];
}

// —— 地面细节贴图：中性灰，只负责明暗颗粒；颜色仍由顶点色决定 ——
function groundTexture(scene: BabylonScene) {
  const size = 512;
  const tex = new DynamicTexture("ground-tex", { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = "#c8c8c8";
  ctx.fillRect(0, 0, size, size);

  const blob = (x: number, y: number, r: number, color: string) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  };

  // 大斑块：明暗草地与裸土，跨接缝重复绘制以保证 12 m 平铺无缝。
  for (let i = 0; i < 110; i++) {
    const x = hash2(i, 3, 11) * size;
    const y = hash2(i + 71, 5, 13) * size;
    const r = 20 + hash2(i + 17, 7, 17) * 74;
    const light = hash2(i + 41, 9, 19) > 0.45;
    const color = light ? "rgba(255,255,252,0.17)" : "rgba(58,56,48,0.15)";
    for (const dx of [-size, 0, size]) {
      for (const dy of [-size, 0, size]) {
        if (x + dx + r < 0 || x + dx - r > size || y + dy + r < 0 || y + dy - r > size) continue;
        blob(x + dx, y + dy, r, color);
      }
    }
  }

  // 细颗粒。
  for (let i = 0; i < 11000; i++) {
    const x = hash2(i, 31, 3) * size;
    const y = hash2(i + 7, 37, 5) * size;
    const v = hash2(i + 13, 41, 9);
    ctx.fillStyle = v > 0.5 ? "rgba(255,255,255,0.12)" : "rgba(30,30,26,0.1)";
    ctx.fillRect(x, y, 1.4, 1.4);
  }

  // 草叶短线：近看才知道是草地。
  for (let i = 0; i < 3200; i++) {
    const x = hash2(i, 53, 2) * size;
    const y = hash2(i + 3, 59, 6) * size;
    const len = 2 + hash2(i + 9, 61, 8) * 4;
    const tilt = (hash2(i + 11, 67, 4) - 0.5) * 1.1;
    ctx.strokeStyle = hash2(i + 21, 71, 12) > 0.5 ? "rgba(255,255,250,0.13)" : "rgba(26,32,20,0.12)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.sin(tilt) * len, y - Math.cos(tilt) * len);
    ctx.stroke();
  }

  tex.update(false);
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.anisotropicFilteringLevel = 8;
  return tex;
}

function chunkMesh(scene: BabylonScene, cx: number, cz: number, material: StandardMaterial) {
  const cells = CHUNK / GRID_STEP;
  const x0 = -WORLD_HALF + cx * CHUNK;
  const z0 = -WORLD_HALF + cz * CHUNK;
  const ix0 = Math.round((x0 + WORLD_HALF) / GRID_STEP);
  const iz0 = Math.round((z0 + WORLD_HALF) / GRID_STEP);
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const normals: number[] = [];

  for (let iz = 0; iz <= cells; iz++) {
    for (let ix = 0; ix <= cells; ix++) {
      const gx = ix0 + ix;
      const gz = iz0 + iz;
      const x = -WORLD_HALF + gx * GRID_STEP;
      const z = -WORLD_HALF + gz * GRID_STEP;
      const y = heights[gz * VERTS + gx];
      positions.push(x, y, z);
      uvs.push(x / 12, z / 12);
      const n = normalAt(x, z);
      normals.push(n.x, n.y, n.z);
      const c = terrainColor(x, z);
      colors.push(c[0], c[1], c[2], 1);
    }
  }
  const row = cells + 1;
  for (let iz = 0; iz < cells; iz++) {
    for (let ix = 0; ix < cells; ix++) {
      const a = iz * row + ix;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const mesh = new Mesh(`terrain-${cx}-${cz}`, scene);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;
  data.colors = colors;
  data.uvs = uvs;
  data.applyToMesh(mesh);
  mesh.material = material;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = false;
  mesh.freezeWorldMatrix();
  return mesh;
}

// —— 低多边形松树：树干 + 三层锥冠，顶点色直接写进几何 ——
function pineTemplate(scene: BabylonScene) {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const trunk = [0.3, 0.23, 0.17];
  const needles = [0.22, 0.34, 0.24];

  // 锥冠：apex 在 cy + height，裙边在 cy。
  function cone(cx: number, cy: number, cz: number, radius: number, height: number, sides: number, color: number[], shade: number) {
    const base = positions.length / 3;
    positions.push(cx, cy + height, cz);
    colors.push(color[0], color[1], color[2], 1);
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      positions.push(cx + Math.cos(a) * radius, cy, cz + Math.sin(a) * radius);
      colors.push(color[0] * shade, color[1] * shade, color[2] * shade, 1);
    }
    for (let i = 0; i < sides; i++) {
      const p = base + 1 + i;
      const q = base + 1 + ((i + 1) % sides);
      indices.push(base, p, q);
    }
  }

  const trunkBase = positions.length / 3;
  const sides = 5;
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    positions.push(Math.cos(a) * 0.13, 0, Math.sin(a) * 0.13);
    colors.push(trunk[0], trunk[1], trunk[2], 1);
  }
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    positions.push(Math.cos(a) * 0.08, 1.5, Math.sin(a) * 0.08);
    colors.push(trunk[0], trunk[1], trunk[2], 1);
  }
  for (let i = 0; i < sides; i++) {
    const p = trunkBase + i;
    const q = trunkBase + ((i + 1) % sides);
    indices.push(p, q, trunkBase + sides + i, q, trunkBase + sides + ((i + 1) % sides), trunkBase + sides + i);
  }
  cone(0, 1.15, 0, 1.55, 2.5, 6, needles, 0.72);
  cone(0, 2.55, 0, 1.15, 2.3, 6, needles, 0.88);
  cone(0, 3.8, 0, 0.72, 2.1, 6, needles, 1.02);

  const mesh = new Mesh("pine", scene);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.colors = colors;
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  data.normals = normals;
  data.applyToMesh(mesh);
  mesh.isPickable = false;
  return mesh;
}

function instances(scene: BabylonScene, name: string, props: readonly Prop[], template: Mesh) {
  if (!props.length) return null;
  const mesh = template.clone(name, null, true);
  // 克隆共享 geometry，而 thin instance 的世界矩阵是写进 geometry 的顶点缓冲的：
  // 不拆开的话，64 个区块会互相覆盖同一份 buffer，最后只有一块树的矩阵生效。
  mesh.makeGeometryUnique();
  mesh.setEnabled(true);
  const matrices = new Float32Array(props.length * 16);
  let i = 0;
  for (const prop of props) {
    const scale = new Vector3(prop.scale, prop.scale, prop.scale);
    const rotation = Quaternion.RotationYawPitchRoll(prop.rotation, 0, 0);
    const position = new Vector3(prop.x, prop.y, prop.z);
    Matrix.Compose(scale, rotation, position).copyToArray(matrices, i * 16);
    i++;
  }
  mesh.thinInstanceSetBuffer("matrix", matrices, 16, true);
  mesh.thinInstanceRefreshBoundingInfo();
  mesh.freezeWorldMatrix();
  return mesh;
}

type Actor = {
  fighter: Fighter;
  root: TransformNode;
  model: ReturnType<typeof mountFigure>;
  hand: TransformNode;
  handL: TransformNode;
  weaponNodes: Record<WeaponId, TransformNode>;
  shadow: Mesh;
  lastX: number;
  lastZ: number;
  walk: number;
  hitFlash: number;
  lastHp: number;
  tag: HTMLDivElement | null;
};

export async function createRenderer(canvas: HTMLCanvasElement, tagLayer: HTMLElement): Promise<Renderer> {
  const engine = new Engine(canvas, true, { stencil: true, preserveDrawingBuffer: true, powerPreference: "high-performance" });
  engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio, 1.5));
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0.62, 0.69, 0.71, 1);
  scene.fogMode = Scene.FOGMODE_LINEAR;
  scene.fogStart = 110;
  scene.fogEnd = 620;
  scene.fogColor = new Color3(0.62, 0.69, 0.69);
  scene.ambientColor = new Color3(0.22, 0.24, 0.21);

  const sky = new HemisphericLight("sky", new Vector3(0.1, 1, 0.05), scene);
  sky.intensity = 0.58;
  sky.diffuse = new Color3(0.78, 0.85, 0.95);
  sky.groundColor = new Color3(0.24, 0.26, 0.2);
  const sun = new DirectionalLight("sun", new Vector3(-0.55, -0.78, 0.36), scene);
  sun.intensity = 1.0;
  sun.diffuse = new Color3(1.0, 0.92, 0.79);

  // —— 天空 ——
  const skyTexture = new DynamicTexture("sky-gradient", { width: 8, height: 256 }, scene, false);
  const ctx = skyTexture.getContext();
  const gradient = ctx.createLinearGradient(0, 0, 0, 256);
  gradient.addColorStop(0, "#4d7591");
  gradient.addColorStop(0.42, "#8fa6ac");
  gradient.addColorStop(0.74, "#b9c4bb");
  gradient.addColorStop(1, "#c3cabb");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 8, 256);
  skyTexture.update(false);
  const skyMat = new StandardMaterial("sky", scene);
  skyMat.disableLighting = true;
  skyMat.emissiveTexture = skyTexture;
  skyMat.diffuseColor = Color3.Black();
  skyMat.specularColor = Color3.Black();
  skyMat.fogEnabled = false;
  skyMat.backFaceCulling = false;
  const skyDome = CreateSphere("sky-dome", { diameter: 1400, segments: 16, sideOrientation: Mesh.BACKSIDE }, scene);
  skyDome.material = skyMat;
  skyDome.isPickable = false;
  skyDome.infiniteDistance = true;

  // —— 地形 ——
  const terrainMat = new StandardMaterial("terrain", scene);
  terrainMat.diffuseColor = Color3.White();
  terrainMat.diffuseTexture = groundTexture(scene);
  terrainMat.specularColor = Color3.Black();
  terrainMat.ambientColor = new Color3(0.35, 0.35, 0.35);
  terrainMat.backFaceCulling = true;
  const chunks: Mesh[] = [];
  for (let cz = 0; cz < chunkCount; cz++) {
    for (let cx = 0; cx < chunkCount; cx++) chunks.push(chunkMesh(scene, cx, cz, terrainMat));
  }

  // —— 湖 ——
  // 水面不能是一个圆盘：盆地边缘不是正圆，圆盘会浮出岸外。
  // 按高度场逐格铺水面，只在四角都沉在水下的格子生成，岸线自然跟着地形走。
  const waterMat = new StandardMaterial("water", scene);
  waterMat.diffuseColor = Color3.FromHexString("#4d7074");
  waterMat.emissiveColor = Color3.FromHexString("#23403f");
  waterMat.specularColor = new Color3(0.6, 0.72, 0.72);
  waterMat.specularPower = 160;
  waterMat.alpha = 0.9;
  waterMat.backFaceCulling = false;
  {
    const pad = 14;
    const step = 1.6;
    const x0 = LAKE.x - LAKE.radius - pad;
    const z0 = LAKE.z - LAKE.radius - pad;
    const n = Math.ceil(((LAKE.radius + pad) * 2) / step);
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const cache = new Map<string, number>();
    const shallow = [0.4, 0.6, 0.57];
    const deep = [0.1, 0.24, 0.28];
    const vertex = (x: number, z: number) => {
      const key = `${Math.round((x - x0) / step)}:${Math.round((z - z0) / step)}`;
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      const t = Math.min(1, Math.max(0, waterDepthAt(x, z) / 7));
      const c = mix(shallow, deep, t);
      positions.push(x, LAKE.level, z);
      colors.push(c[0], c[1], c[2], 1);
      const index = positions.length / 3 - 1;
      cache.set(key, index);
      return index;
    };
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const ax = x0 + i * step;
        const az = z0 + j * step;
        const bx = ax + step;
        const bz = az + step;
        if (Math.hypot(ax - LAKE.x, az - LAKE.z) > LAKE.radius + pad) continue;
        // 0.12 的余量：贴着岸的浅水格直接不要，免得出现薄片浮在草皮上。
        if (
          waterDepthAt(ax, az) <= 0.12 ||
          waterDepthAt(bx, az) <= 0.12 ||
          waterDepthAt(ax, bz) <= 0.12 ||
          waterDepthAt(bx, bz) <= 0.12
        ) continue;
        const a = vertex(ax, az);
        const b = vertex(bx, az);
        const c = vertex(ax, bz);
        const d = vertex(bx, bz);
        indices.push(a, c, b, b, c, d);
      }
    }
    const water = new Mesh("lake", scene);
    const data = new VertexData();
    data.positions = positions;
    data.indices = indices;
    data.colors = colors;
    // 法线一律朝上：水面不需要山体那种逐面明暗。
    data.normals = positions.map((_, i) => (i % 3 === 1 ? 1 : 0));
    data.applyToMesh(water);
    water.material = waterMat;
    water.isPickable = false;
  }

  // —— 植被 ——
  const trunkPine = pineTemplate(scene);
  const pineMat = new StandardMaterial("pine-mat", scene);
  pineMat.diffuseColor = Color3.White();
  pineMat.specularColor = Color3.Black();
  trunkPine.material = pineMat;
  trunkPine.setEnabled(false);

  const rockTemplate = CreatePolyhedron("rock", { type: 1, size: 0.75 }, scene);
  const rockMat = new StandardMaterial("rock-mat", scene);
  rockMat.diffuseColor = Color3.FromHexString("#6b6a60");
  rockMat.specularColor = Color3.Black();
  rockTemplate.material = rockMat;
  rockTemplate.setEnabled(false);

  function plant(scatter: World["scatter"]) {
    for (let cz = 0; cz < chunkCount; cz++) {
      for (let cx = 0; cx < chunkCount; cx++) {
        const minX = -WORLD_HALF + cx * CHUNK;
        const minZ = -WORLD_HALF + cz * CHUNK;
        const subset = scatter.props.filter(
          (p) => p.x >= minX && p.x < minX + CHUNK && p.z >= minZ && p.z < minZ + CHUNK,
        );
        const pines = subset.filter((p) => p.kind === "pine");
        const rocks = subset.filter((p) => p.kind === "rock");
        instances(scene, `pines-${cx}-${cz}`, pines, trunkPine);
        instances(scene, `rocks-${cx}-${cz}`, rocks, rockTemplate);
      }
    }
  }

  // —— 据点地标：旗杆 + 火盆；寨门再补一道栅栏 ——
  // 据点位置来自 world，不在这里重算；只负责让它「看得见」。
  const FLAG_COLORS: Record<string, string> = {
    foothill: "#A8452F",
    "pine-ambush": "#6B7A3A",
    "creek-ford": "#3A6B7A",
    "cliff-pass": "#6E5B7A",
    stockade: "#8A5A2B",
    summit: "#C8A23C",
  };
  const flags: { pivot: TransformNode; phase: number }[] = [];

  function markMaterial(name: string, hex: string, glow = 0) {
    const mat = new StandardMaterial(name, scene);
    const color = Color3.FromHexString(hex);
    mat.diffuseColor = color;
    mat.specularColor = Color3.Black();
    if (glow) mat.emissiveColor = color.scale(glow);
    return mat;
  }

  function campMarks(camps: World["camps"]) {
    const wood = markMaterial("mark-wood", "#4a3d30");
    const stone = markMaterial("mark-stone", "#5a5750");
    const ember = markMaterial("mark-ember", "#e8702a", 0.9);

    for (const camp of camps) {
      // 山顶寨有自己的一整套（寨门旗、火堆、望楼），不再插通用旗杆火盆。
      if (camp.id === SUMMIT_OUTPOST.id) continue;
      const px = camp.x - 2.8;
      const pz = camp.z + 2.2;
      const base = heightAt(px, pz);
      const pole = CreateBox("camp-pole", { width: 0.14, height: 4.2, depth: 0.14 }, scene);
      pole.position.set(px, base + 2.1, pz);
      pole.material = wood;
      pole.isPickable = false;

      // 旗面挂在杆顶的枢轴上，渲染时按时间轻轻摆一下。
      const pivot = new TransformNode(`camp-flag-${camp.id}`, scene);
      pivot.position.set(px, base + 3.7, pz);
      const cloth = CreateBox("camp-cloth", { width: 1.5, height: 0.82, depth: 0.05 }, scene);
      cloth.position.set(0.82, -0.1, 0);
      cloth.material = markMaterial(`flag-${camp.id}`, FLAG_COLORS[camp.id] ?? "#A8452F", 0.42);
      cloth.parent = pivot;
      cloth.isPickable = false;
      flags.push({ pivot, phase: camp.x * 0.13 + camp.z * 0.07 });

      const fx = camp.x + 2.4;
      const fz = camp.z - 1.6;
      const fireBase = heightAt(fx, fz);
      const pan = CreateBox("camp-brazier", { width: 0.8, height: 0.5, depth: 0.8 }, scene);
      pan.position.set(fx, fireBase + 0.25, fz);
      pan.material = stone;
      pan.isPickable = false;
      const glow = CreateSphere("camp-ember", { diameter: 0.5, segments: 6 }, scene);
      glow.position.set(fx, fireBase + 0.52, fz);
      glow.material = ember;
      glow.isPickable = false;
    }

    // 寨门：两根门柱 + 横梁 + 两侧矮栅，立在南面（玩家上山的方向）。
    const gate = camps.find((c) => c.id === "stockade");
    if (!gate) return;
    const parts: Mesh[] = [];
    const gz = gate.z + 6.2;
    const stake = (x: number, z: number, w: number, h: number) => {
      const box = CreateBox("stake", { width: w, height: h, depth: w }, scene);
      box.position.set(x, heightAt(x, z) + h / 2, z);
      parts.push(box);
    };
    // 横梁压在两柱顶上：柱子各自从地面长到梁底，坡地上一长一短，但不会露出断口。
    const postX = 2.1;
    const leftBase = heightAt(gate.x - postX, gz);
    const rightBase = heightAt(gate.x + postX, gz);
    const beamY = Math.max(leftBase, rightBase) + 3.2;
    stake(gate.x - postX, gz, 0.36, beamY - leftBase);
    stake(gate.x + postX, gz, 0.36, beamY - rightBase);
    for (const side of [-1, 1]) {
      for (let i = 1; i <= 4; i++) {
        stake(gate.x + side * (postX + i * 1.05), gz - i * 0.12, 0.28, 1.9 - i * 0.12);
      }
    }
    const beam = CreateBox("gate-beam", { width: 5.4, height: 0.28, depth: 0.32 }, scene);
    beam.position.set(gate.x, beamY + 0.14, gz);
    parts.push(beam);
    const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, true);
    if (merged) {
      merged.name = "stockade-gate";
      merged.material = wood;
      merged.isPickable = false;
    }
  }

  // —— 山顶寨：栅栏、寨门、三间茅屋、望楼、火堆、木箱、兵器架 ——
  // 几何全部照 outpost.ts 的数据摆，碰撞也来自同一份数据。
  // 按材质分桶合并，整座寨子只多出 7 个网格。
  function buildOutpost(o: Outpost) {
    const wood = markMaterial("op-wood", "#4a3d30");
    const pale = markMaterial("op-pale", "#76644b");
    const stone = markMaterial("op-stone", "#5b5850");
    const thatch = markMaterial("op-thatch", "#7d6538");
    const ash = markMaterial("op-ash", "#2b2722");
    const ember = markMaterial("op-ember", "#f07a2c", 1);
    const banner = markMaterial("op-banner", "#c8a23c", 0.3);

    const buckets = new Map<StandardMaterial, Mesh[]>();
    const keep = (mat: StandardMaterial, mesh: Mesh) => {
      mesh.material = mat;
      mesh.isPickable = false;
      let list = buckets.get(mat);
      if (!list) buckets.set(mat, (list = []));
      list.push(mesh);
    };
    const boxAt = (
      mat: StandardMaterial, w: number, h: number, d: number,
      x: number, y: number, z: number, rx = 0, ry = 0, rz = 0,
    ) => {
      const mesh = CreateBox("op-part", { width: w, height: h, depth: d }, scene);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, ry, rz);
      keep(mat, mesh);
    };
    // 局部坐标 → 世界坐标（yaw 约定：0 朝 +z）。
    const local = (cx: number, cz: number, rot: number, x: number, z: number) => ({
      x: cx + Math.cos(rot) * x + Math.sin(rot) * z,
      z: cz - Math.sin(rot) * x + Math.cos(rot) * z,
    });

    // 1) 栅栏：一根根削尖的圆木，按地面高低各自落脚。
    for (const s of o.stakes) {
      const stake = CreateCylinder("op-stake", { height: s.h, diameterTop: 0.1, diameterBottom: 0.2, tessellation: 6 }, scene);
      stake.position.set(s.x, s.base + s.h / 2 - 0.04, s.z);
      stake.rotation.set(s.lean * 0.6, s.rot, s.lean);
      keep(wood, stake);
    }

    // 2) 寨门：两柱两梁，门扇向里敞开，门楣挂一面旗。
    const gatePost = o.radius * Math.sin(o.gateHalf + 0.02);
    const baseL = heightAt(o.x - gatePost, o.gateZ);
    const baseR = heightAt(o.x + gatePost, o.gateZ);
    const gateTop = Math.max(baseL, baseR) + 3.6;
    boxAt(wood, 0.44, gateTop - baseL, 0.44, o.x - gatePost, (gateTop + baseL) / 2, o.gateZ);
    boxAt(wood, 0.44, gateTop - baseR, 0.44, o.x + gatePost, (gateTop + baseR) / 2, o.gateZ);
    boxAt(wood, gatePost * 2 + 1.6, 0.34, 0.44, o.x, gateTop + 0.17, o.gateZ);
    boxAt(pale, gatePost * 2 + 2.6, 0.2, 0.5, o.x, gateTop + 0.52, o.gateZ);
    for (const side of [-1, 1] as const) {
      const hingeX = o.x + side * (gatePost - 0.2);
      const dx = -side * 0.36;
      const dz = -0.93;
      const ry = Math.atan2(-dz, dx);
      const lx = hingeX + dx * 0.85;
      const lz = o.gateZ + dz * 0.85;
      boxAt(pale, 1.7, 2.55, 0.12, lx, heightAt(lx, lz) + 1.3, lz, 0, ry);
      // 门扇上的两道横箍
      boxAt(wood, 1.7, 0.12, 0.16, lx, heightAt(lx, lz) + 0.75, lz, 0, ry);
      boxAt(wood, 1.7, 0.12, 0.16, lx, heightAt(lx, lz) + 1.95, lz, 0, ry);
    }
    // 门旗：挂在外侧门楣下，进山路上老远就能认出来。
    boxAt(banner, 1.5, 0.92, 0.06, o.x, gateTop - 0.5, o.gateZ + 0.26);
    boxAt(wood, 0.1, 0.16, 0.1, o.x, gateTop - 0.05, o.gateZ + 0.24);

    // 3) 茅屋：石台基（坡地下方露出挡土墙）+ 木骨墙 + 双坡顶 + 门框。
    const hut = (h: Hut) => {
      const { w, d, wallH, padTop, padBase, rot } = h;
      const c = local(h.x, h.z, rot, 0, 0);
      const padH = padTop - padBase;
      boxAt(stone, w + 1.3, padH, d + 1.3, c.x, padBase + padH / 2, c.z, 0, rot);
      boxAt(pale, w, wallH, d, c.x, padTop + wallH / 2, c.z, 0, rot);
      // 四角立柱
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const p = local(h.x, h.z, rot, sx * (w / 2), sz * (d / 2));
          boxAt(wood, 0.2, wallH + 0.08, 0.2, p.x, padTop + wallH / 2, p.z, 0, rot);
        }
      }
      // 山墙封板（两端竖板填屋顶下的三角空缺）
      const rise = (d / 2 + 0.5) * Math.tan(0.52);
      for (const sx of [-1, 1]) {
        const p = local(h.x, h.z, rot, sx * (w / 2 + 0.02), 0);
        boxAt(wood, 0.16, rise * 0.72, d * 0.5, p.x, padTop + wallH + rise * 0.3, p.z, 0, rot);
      }
      // 双坡顶：屋脊沿本地 X 轴，两片各向外斜下。
      const tilt = 0.52;
      const slabDepth = (d / 2 + 0.5) / Math.cos(tilt);
      for (const sz of [-1, 1] as const) {
        const p = local(h.x, h.z, rot, 0, sz * (d / 4 + 0.25));
        boxAt(thatch, w + 1.1, 0.18, slabDepth, p.x, padTop + wallH + rise / 2 - 0.03, p.z, sz * tilt, rot);
      }
      const ridge = local(h.x, h.z, rot, 0, 0);
      boxAt(wood, w + 1.2, 0.16, 0.22, ridge.x, padTop + wallH + rise + 0.06, ridge.z, 0, rot);
      // 门（开在朝寨心的那面 +z 墙上）
      const door = local(h.x, h.z, rot, 0, d / 2 + 0.05);
      boxAt(wood, 0.95, 1.62, 0.1, door.x, padTop + 0.81, door.z, 0, rot);
      for (const sx of [-1, 1]) {
        const f = local(h.x, h.z, rot, sx * 0.62, d / 2 + 0.07);
        boxAt(ash, 0.14, 1.88, 0.16, f.x, padTop + 0.94, f.z, 0, rot);
      }
      const lintel = local(h.x, h.z, rot, 0, d / 2 + 0.07);
      boxAt(ash, 1.5, 0.16, 0.18, lintel.x, padTop + 1.92, lintel.z, 0, rot);
    };
    for (const h of o.huts) hut(h);

    // 4) 望楼：四腿落地、交叉斜撑、栏杆围一层，顶上四面攒尖。
    const tw = o.tower;
    const half = tw.size / 2 - 0.18;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const x = tw.x + sx * half;
        const z = tw.z + sz * half;
        const gy = heightAt(x, z) - 0.3;
        boxAt(wood, 0.22, tw.deck - gy, 0.22, x, (tw.deck + gy) / 2, z);
      }
    }
    const braceH = tw.deck - tw.base;
    for (const side of [-1, 1]) {
      for (const tilt of [-1, 1]) {
        const len = Math.hypot(half * 2 + 0.5, braceH);
        const cx = tw.x + side * half;
        const brace = CreateBox("op-part", { width: 0.1, height: len, depth: 0.1 }, scene);
        brace.position.set(cx, tw.base + braceH / 2, tw.z);
        brace.rotation.x = tilt * Math.atan2(half * 2 + 0.5, braceH);
        keep(pale, brace);
      }
    }
    boxAt(pale, tw.size + 0.6, 0.22, tw.size + 0.6, tw.x, tw.deck, tw.z);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        boxAt(wood, 0.14, 2.3, 0.14, tw.x + sx * half, tw.deck + 1.15, tw.z + sz * half);
      }
    }
    for (const s of [-1, 1]) {
      boxAt(wood, tw.size, 0.1, 0.1, tw.x, tw.deck + 1.02, tw.z + s * half);
      boxAt(wood, 0.1, 0.1, tw.size, tw.x + s * half, tw.deck + 1.02, tw.z);
      boxAt(wood, tw.size * 0.92, 0.08, 0.08, tw.x, tw.deck + 0.55, tw.z + s * half);
      boxAt(wood, 0.08, 0.08, tw.size * 0.92, tw.x + s * half, tw.deck + 0.55, tw.z);
    }
    const roofY = tw.deck + 2.28;
    const roofR = tw.size * 0.78;
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
      boxAt(thatch, roofR * 1.35, 0.14, roofR * 0.95, tw.x + Math.sin(a) * roofR * 0.42, roofY + 0.36, tw.z + Math.cos(a) * roofR * 0.42, 0.82, a);
    }
    const cap = CreateSphere("op-cap", { diameter: 0.5, segments: 6 }, scene);
    cap.position.set(tw.x, roofY + 0.86, tw.z);
    keep(wood, cap);

    // 5) 火堆：石圈、交叉柴、火炭。
    for (const f of o.fires) {
      for (let k = 0; k < 9; k++) {
        const a = (k / 9) * Math.PI * 2;
        const x = f.x + Math.sin(a) * 0.64;
        const z = f.z + Math.cos(a) * 0.64;
        boxAt(stone, 0.3, 0.26, 0.26, x, heightAt(x, z) + 0.1, z, 0.1, a);
      }
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2 + 0.35;
        const log = CreateCylinder("op-log", { height: 1.0, diameter: 0.13, tessellation: 6 }, scene);
        log.position.set(f.x + Math.sin(a) * 0.12, f.y + 0.2, f.z + Math.cos(a) * 0.12);
        log.rotation.set(Math.PI / 2 - 0.32, a, 0);
        keep(wood, log);
      }
      boxAt(ash, 1.1, 0.06, 1.1, f.x, f.y + 0.05, f.z);
      const glow = CreateSphere("op-ember", { diameter: 0.64, segments: 6 }, scene);
      glow.position.set(f.x, f.y + 0.42, f.z);
      keep(ember, glow);
    }
    const fire = o.fires[0];
    if (fire) {
      const light = new PointLight("op-firelight", new Vector3(fire.x, fire.y + 1.2, fire.z), scene);
      light.diffuse = Color3.FromHexString("#ff9a4d");
      light.intensity = 0.55;
      light.range = 9;
    }

    // 6) 木箱、兵器架。
    for (const c of o.crates) {
      boxAt(pale, c.size, c.size, c.size, c.x, c.y + c.size / 2, c.z, 0, c.rot);
      boxAt(wood, c.size + 0.05, 0.08, c.size + 0.05, c.x, c.y + c.size * 0.8, c.z, 0, c.rot);
    }
    const rack = o.rack;
    for (const sx of [-1, 1]) {
      const p = local(rack.x, rack.z, rack.rot, sx * 0.95, 0);
      boxAt(wood, 0.14, 1.8, 0.14, p.x, rack.y + 0.9, p.z, 0, rack.rot);
    }
    boxAt(wood, 2.1, 0.12, 0.12, rack.x, rack.y + 1.06, rack.z, 0, rack.rot);
    boxAt(wood, 2.1, 0.12, 0.12, rack.x, rack.y + 1.62, rack.z, 0, rack.rot);
    for (let k = 0; k < 3; k++) {
      const p = local(rack.x, rack.z, rack.rot, -0.55 + k * 0.55, 0.3);
      const spear = CreateCylinder("op-spear", { height: 2.15, diameterTop: 0.035, diameterBottom: 0.055, tessellation: 5 }, scene);
      spear.position.set(p.x, rack.y + 1.0, p.z);
      spear.rotation.set(0.22, rack.rot + (k - 1) * 0.14, 0.15);
      keep(pale, spear);
    }

    // 按材质合并：整座寨子 7 个网格。
    for (const [mat, parts] of buckets) {
      if (!parts.length) continue;
      const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, true);
      if (merged) {
        merged.name = `outpost-${mat.name}`;
        merged.material = mat;
        merged.isPickable = false;
      }
    }
  }

  // —— 人物 ——
  const art = await loadActors(scene);
  const shadowMat = new StandardMaterial("contact", scene);
  shadowMat.diffuseColor = Color3.FromHexString("#4d4c3f");
  shadowMat.specularColor = Color3.Black();
  shadowMat.alpha = 0.34;

  const enemyTint = {
    "spear-guard": Color3.FromHexString("#A34F38"),
    "saber-bandit": Color3.FromHexString("#866739"),
    archer: Color3.FromHexString("#505D7E"),
  };
  const bossTint = Color3.FromHexString("#C8A23C");
  const bossCapeMat = markMaterial("boss-cape", "#7c2a1e");
  const bossGoldMat = markMaterial("boss-gold", "#c8a23c", 0.12);
  const bossIronMat = markMaterial("boss-iron", "#4a4e55");
  const nameOf: Record<string, { tint: Color3; boss: Color3 }> = {
    "spear-guard": { tint: enemyTint["spear-guard"], boss: bossTint },
    "saber-bandit": { tint: enemyTint["saber-bandit"], boss: bossTint },
    archer: { tint: enemyTint.archer, boss: bossTint },
  };

  const actors = new Map<string, Actor>();

  function tintOf(f: Fighter) {
    if (f.team === "player") return undefined;
    const key = f.weapon === "spear" ? "spear-guard" : f.weapon === "bow" ? "archer" : "saber-bandit";
    return f.boss ? nameOf[key].boss : nameOf[key].tint;
  }

  function addActor(f: Fighter): Actor {
    const root = new TransformNode(`actor-${f.id}`, scene);
    const shadow = CreateSphere(`shadow-${f.id}`, { diameter: 1, segments: 8 }, scene);
    shadow.scaling.set(0.72, 0.014, 0.48);
    shadow.position.y = 0.02;
    shadow.material = shadowMat;
    shadow.parent = root;

    const model = mountFigure(art.figures, `actor-${f.id}`, root, tintOf(f));
    const hand = new TransformNode(`hand-${f.id}`, scene);
    hand.parent = root;
    const handL = new TransformNode(`handL-${f.id}`, scene);
    handL.parent = root;
    handL.rotationQuaternion = new Quaternion();
    const arms = mountArms(art.arms, `actor-${f.id}`, hand);
    arms.bow.parent = handL;
    const weaponNodes: Record<WeaponId, TransformNode> = {
      sword: arms.sword,
      spear: arms.spear,
      whip: arms.whip,
      bow: arms.bow,
    };
    for (const node of Object.values(weaponNodes)) node.setEnabled(false);

    root.scaling.setAll(f.boss ? 1.5 : 1);
    // 匪首：比杂兵高一头，肩上披风、金护肩、铁盔红缨——远看就知道不是普通枪手。
    if (f.boss) {
      const part = (mesh: Mesh, mat: StandardMaterial, x: number, y: number, z: number) => {
        mesh.position.set(x, y, z);
        mesh.material = mat;
        mesh.isPickable = false;
        mesh.parent = root;
      };
      const cape = CreateBox(`boss-cape-${f.id}`, { width: 0.8, height: 1.02, depth: 0.05 }, scene);
      part(cape, bossCapeMat, 0, 1.06, -0.255);
      cape.rotation.x = 0.1;
      const capeHem = CreateBox(`boss-cape-hem-${f.id}`, { width: 0.82, height: 0.08, depth: 0.07 }, scene);
      part(capeHem, bossGoldMat, 0, 0.57, -0.31);
      capeHem.rotation.x = 0.1;
      const collar = CreateBox(`boss-collar-${f.id}`, { width: 0.64, height: 0.1, depth: 0.36 }, scene);
      part(collar, bossGoldMat, 0, 1.56, -0.02);
      for (const side of [-1, 1] as const) {
        const pauldron = CreateSphere(`boss-pauldron-${f.id}`, { diameter: 0.3, segments: 8 }, scene);
        pauldron.scaling.set(1.2, 0.74, 1.06);
        part(pauldron, bossGoldMat, side * 0.3, 1.44, 0);
        // 护肩边缘的尖刺：两边各一片小三角棱。
        const spike = CreateBox(`boss-spike-${f.id}`, { width: 0.07, height: 0.22, depth: 0.09 }, scene);
        part(spike, bossIronMat, side * 0.39, 1.55, 0);
        spike.rotation.z = side * -0.55;
      }
      const breast = CreateBox(`boss-breast-${f.id}`, { width: 0.44, height: 0.34, depth: 0.07 }, scene);
      part(breast, bossIronMat, 0, 1.22, 0.16);
      const belt = CreateBox(`boss-belt-${f.id}`, { width: 0.5, height: 0.09, depth: 0.1 }, scene);
      part(belt, bossGoldMat, 0, 0.94, 0.15);
      const helm = CreateSphere(`boss-helm-${f.id}`, { diameter: 0.34, segments: 8 }, scene);
      helm.scaling.set(1, 0.8, 1.05);
      part(helm, bossIronMat, 0, 1.8, 0.01);
      const plume = CreateBox(`boss-plume-${f.id}`, { width: 0.07, height: 0.17, depth: 0.36 }, scene);
      part(plume, bossCapeMat, 0, 1.99, -0.04);
      plume.rotation.x = -0.18;
    }
    const actor: Actor = {
      fighter: f,
      root,
      model,
      hand,
      handL,
      weaponNodes,
      shadow,
      lastX: f.body.x,
      lastZ: f.body.z,
      walk: 0,
      hitFlash: 0,
      lastHp: f.hp,
      tag: null,
    };
    if (f.team === "bandit") {
      const tag = document.createElement("div");
      tag.className = f.boss ? "enemy-tag boss" : "enemy-tag";
      tag.innerHTML = `<span>${f.name}</span><i><b></b></i>`;
      tagLayer.appendChild(tag);
      actor.tag = tag;
    }
    return actor;
  }

  function clipFor(f: Fighter, actor: Actor, moving: boolean, time: number): { name: string; progress: number; gait: number } {
    const timing = phaseSeconds(f.weapon);
    const total = timing.windup + timing.active + timing.recover;
    if (f.phase !== "idle") {
      let elapsed = 0;
      if (f.phase === "windup") elapsed = timing.windup - f.timer;
      else if (f.phase === "active") elapsed = timing.windup + (timing.active - f.timer);
      else elapsed = timing.windup + timing.active + (timing.recover - f.timer);
      const name = f.weapon === "sword" ? "sword_cut" : f.weapon === "spear" ? "spear_thrust" : f.weapon === "whip" ? "whip_cast" : "bow_draw";
      return { name, progress: clamp(total > 0 ? elapsed / total : 0, 0, 1), gait: 0 };
    }
    if (actor.hitFlash > 0) return { name: "hit", progress: 1 - actor.hitFlash / 0.35, gait: 0 };
    return { name: "idle", progress: time % 1, gait: moving ? actor.walk % 1 : 0 };
  }

  function pose(actor: Actor, dt: number, time: number) {
    const f = actor.fighter;
    actor.root.position.set(f.body.x, f.body.y, f.body.z);
    actor.root.rotation.y = f.yaw;
    const speed = Math.hypot(f.body.vx, f.body.vz);
    const moving = speed > 0.35;
    if (moving) actor.walk += dt * (1.4 + speed * 0.28);
    for (const [id, node] of Object.entries(actor.weaponNodes)) node.setEnabled(id === f.weapon);
    const clip = clipFor(f, actor, moving, time);
    actor.model.animate(clip.name, clip.progress, clip.gait);
    actor.model.socket.computeWorldMatrix(true);
    actor.model.socketL.computeWorldMatrix(true);
    const inverted = actor.root.computeWorldMatrix(true).clone().invert();
    Vector3.TransformCoordinatesToRef(actor.model.socket.getAbsolutePosition(), inverted, actor.hand.position);
    Vector3.TransformCoordinatesToRef(actor.model.socketL.getAbsolutePosition(), inverted, actor.handL.position);
    actor.hand.rotation.set(-0.19, 0, 0);
    Quaternion.RotationYawPitchRollToRef(0, 0, 0.42, actor.handL.rotationQuaternion!);
    if (f.hp < actor.lastHp) {
      actor.hitFlash = 0.35;
      floatText(f.body.x, f.body.y + 1.7, f.body.z, String(Math.round(actor.lastHp - f.hp)), "damage");
    }
    actor.lastHp = f.hp;
    if (actor.hitFlash > 0) actor.hitFlash = Math.max(0, actor.hitFlash - dt);
  }

  // —— 箭 ——
  const arrowMat = new StandardMaterial("arrow-mat", scene);
  arrowMat.diffuseColor = Color3.FromHexString("#d8d2b8");
  arrowMat.emissiveColor = Color3.FromHexString("#4c4a3a");
  const arrowMeshes = new Map<string, Mesh>();

  // —— 飘字 ——
  const floaters: { el: HTMLDivElement; x: number; y: number; z: number; life: number; vy: number }[] = [];
  function floatText(x: number, y: number, z: number, text: string, kind: string) {
    const el = document.createElement("div");
    el.className = "float-number " + kind;
    el.textContent = text;
    tagLayer.appendChild(el);
    floaters.push({ el, x, y, z, life: 1, vy: 1.6 });
  }

  // —— 镜头 ——
  const camera = new FreeCamera("mountain-cam", new Vector3(0, 40, 220), scene);
  camera.minZ = 0.1;
  camera.maxZ = 1800;
  camera.fov = 0.92;
  scene.activeCamera = camera;
  const pivot = new Vector3();
  const target = new Vector3();
  const desired = new Vector3();

  function placeCamera(player: Fighter, view: View, dt: number) {
    pivot.set(player.body.x, player.body.y + 1.55, player.body.z);
    const yaw = view.yaw;
    const pitch = clamp(view.pitch, 0.04, 1.15);
    const cos = Math.cos(pitch);
    const distance = view.distance;
    desired.set(
      pivot.x - Math.sin(yaw) * cos * distance,
      pivot.y + Math.sin(pitch) * distance,
      pivot.z - Math.cos(yaw) * cos * distance,
    );

    // 地形遮挡：从支点向相机步进，遇到山体就把镜头拉近。
    let allowed = distance;
    const steps = 14;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = pivot.x + (desired.x - pivot.x) * t;
      const y = pivot.y + (desired.y - pivot.y) * t;
      const z = pivot.z + (desired.z - pivot.z) * t;
      if (y < heightAt(x, z) + 0.45) {
        allowed = Math.max(1.4, distance * ((i - 1) / steps) - 0.15);
        break;
      }
    }
    const px = pivot.x - Math.sin(yaw) * cos * allowed;
    const py = pivot.y + Math.sin(pitch) * allowed;
    const pz = pivot.z - Math.cos(yaw) * cos * allowed;
    const blend = 1 - Math.exp(-14 * dt);
    camera.position.x += (px - camera.position.x) * blend;
    camera.position.y += (py - camera.position.y) * blend;
    camera.position.z += (pz - camera.position.z) * blend;
    const floor = heightAt(camera.position.x, camera.position.z) + 0.5;
    if (camera.position.y < floor) camera.position.y = floor;
    target.set(pivot.x + Math.sin(yaw) * 1.2, pivot.y + 0.15, pivot.z + Math.cos(yaw) * 1.2);
    camera.setTarget(target);
  }

  const worldMatrix = Matrix.Identity();

  function project(x: number, y: number, z: number) {
    const engineWidth = engine.getRenderWidth();
    const engineHeight = engine.getRenderHeight();
    const transform = scene.getTransformMatrix();
    const viewport = camera.viewport.toGlobal(engineWidth, engineHeight);
    const p = Vector3.Project(new Vector3(x, y, z), worldMatrix, transform, viewport);
    const sx = (p.x / engineWidth) * canvas.clientWidth;
    const sy = (p.y / engineHeight) * canvas.clientHeight;
    return { x: sx, y: sy, visible: p.z > 0 && p.z < 1 };
  }

  let planted = false;
  let debug: { position: Vector3; target: Vector3 } | null = null;

  function render(world: World, view: View, dt: number) {
    if (!planted) {
      plant(world.scatter);
      campMarks(world.camps);
      buildOutpost(SUMMIT_OUTPOST);
      planted = true;
    }
    for (const flag of flags) {
      flag.pivot.rotation.y = Math.sin(world.time * 1.7 + flag.phase) * 0.16;
    }
    const player = world.player;
    const seen = new Set<string>();
    for (const f of [player, ...world.enemies]) {
      if (f.dead) {
        const actor = actors.get(f.id);
        if (actor) {
          actor.root.setEnabled(false);
          if (actor.tag) actor.tag.style.display = "none";
        }
        continue;
      }
      seen.add(f.id);
      const distance = Math.hypot(f.body.x - player.body.x, f.body.z - player.body.z);
      if (f.team === "bandit" && distance > 72) {
        const hidden = actors.get(f.id);
        if (hidden) {
          hidden.root.setEnabled(false);
          if (hidden.tag) hidden.tag.style.display = "none";
        }
        continue;
      }
      let actor = actors.get(f.id);
      if (!actor) {
        actor = addActor(f);
        actors.set(f.id, actor);
      }
      actor.root.setEnabled(true);
      pose(actor, dt, world.time);
      if (actor.tag) {
        const p = project(f.body.x, f.body.y + (f.boss ? 2.85 : 1.95), f.body.z);
        const dist = Math.hypot(f.body.x - player.body.x, f.body.z - player.body.z);
        actor.tag.style.display = p.visible && dist < 55 ? "block" : "none";
        actor.tag.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -100%)`;
        const bar = actor.tag.querySelector("b") as HTMLElement;
        if (bar) bar.style.width = `${Math.max(0, (f.hp / f.maxHp) * 100)}%`;
      }
    }
    for (const [id, actor] of actors) {
      if (seen.has(id)) continue;
      if (actor.fighter.team === "bandit" && actor.fighter.dead) continue;
      actor.root.setEnabled(false);
    }

    // 箭
    const live = new Set(world.arrows.map((a) => a.id));
    for (const [id, mesh] of arrowMeshes) {
      if (live.has(id)) continue;
      mesh.dispose();
      arrowMeshes.delete(id);
    }
    for (const arrow of world.arrows) {
      let mesh = arrowMeshes.get(arrow.id);
      if (!mesh) {
        mesh = CreateBox("arrow-" + arrow.id, { width: 0.04, height: 0.04, depth: 0.72 }, scene);
        mesh.material = arrowMat;
        arrowMeshes.set(arrow.id, mesh);
      }
      mesh.position.set(arrow.x, arrow.y, arrow.z);
      mesh.rotation.y = Math.atan2(arrow.vx, arrow.vz);
      mesh.rotation.x = -Math.atan2(arrow.vy, Math.hypot(arrow.vx, arrow.vz));
    }

    // 飘字
    for (let i = floaters.length - 1; i >= 0; i--) {
      const f = floaters[i];
      f.life -= dt;
      f.y += f.vy * dt;
      f.vy -= 1.2 * dt;
      if (f.life <= 0) {
        f.el.remove();
        floaters.splice(i, 1);
        continue;
      }
      const p = project(f.x, f.y, f.z);
      f.el.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -50%)`;
      f.el.style.opacity = String(Math.min(1, f.life * 1.6));
    }

    placeCamera(player, view, dt);
    if (debug) {
      camera.position.copyFrom(debug.position);
      camera.setTarget(debug.target);
    }
    scene.render();
  }

  return {
    scene,
    engine,
    camera,
    render,
    project,
    resize: () => engine.resize(),
    debugCamera(position, target = { x: 0, y: 0, z: 0 }) {
      debug = position ? { position: new Vector3(position.x, position.y, position.z), target: new Vector3(target.x, target.y, target.z) } : null;
    },
  };
}


