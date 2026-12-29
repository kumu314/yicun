// 山地模式的环境渲染：天空/太阳/云、三层远山、带法线的地形、湖面与岸线泡沫、
// 松林/灌木/岩石/草丛/野花（thin instance）、级联阴影与 HDR 后处理。
//
// 全部程序化生成（canvas 纹理 + 哈希噪声），不引入任何外部资产。
// 只负责「看起来怎样」；高度、碰撞、水域规则仍以 terrain.ts 为准。

import { Engine } from "@babylonjs/core/Engines/engine";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
// 静态引入默认顶点着色器，保证在下面注入风动代码前 ShadersStore 已填充。
import "@babylonjs/core/Shaders/default.vertex.js";
import { Scene } from "@babylonjs/core/scene";
import type { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { CascadedShadowGenerator } from "@babylonjs/core/Lights/Shadows/cascadedShadowGenerator";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent";
import "@babylonjs/core/Rendering/outlineRenderer";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Material } from "@babylonjs/core/Materials/material";
import { ImageProcessingConfiguration } from "@babylonjs/core/Materials/imageProcessingConfiguration";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { CLEAR_FOG } from "./weather.ts";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { CreateIcoSphere } from "@babylonjs/core/Meshes/Builders/icoSphereBuilder";
import { DefaultRenderingPipeline } from "@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline";
import type { Prop } from "./scatter.ts";
import { releaseTextureCanvas, type Materials } from "./materials.ts";
import type { PostLevel, QualityConfig } from "./quality.ts";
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

export type Environment = Readonly<{
  sun: DirectionalLight;
  /** 每帧驱动水面、云、太阳光晕与天空球。 */
  update(time: number, dt: number): void;
  /** 登记会投射级联阴影的网格（建筑合并体、树木、人物等）。 */
  addCasters(meshes: readonly Mesh[]): void;
  /** 按散布数据种下松树、岩石、灌木、草丛与野花。 */
  plant(props: readonly Prop[]): void;
  /** 运行中换档（自动降档用）：后处理/阴影/草丛密度就地切换，不重建场景。 */
  applyQuality(config: QualityConfig): void;
}>;

const CHUNK = 128;
const chunkCount = Math.ceil((WORLD_HALF * 2) / CHUNK);

// —— 引导风：谷风自西南掠向东北，草/花与粒子共用同一风向与相位（对标点：对马岛之魂的草浪）——
// 只给草/花材质开 uWindStrength，其余标准材质保持 0（分支即跳过，零外观影响）。
let windClock = 0;
{
  const store = ShaderStore.GetShadersStore();
  const src = store["defaultVertexShader"];
  if (src && !src.includes("uWindStrength")) {
    store["defaultVertexShader"] = src
      .replace(
        "#define CUSTOM_VERTEX_DEFINITIONS",
        `#define CUSTOM_VERTEX_DEFINITIONS
uniform float uWindTime;
uniform float uWindStrength;`,
      )
      .replace(
        "#define CUSTOM_VERTEX_UPDATE_WORLDPOS",
        `#define CUSTOM_VERTEX_UPDATE_WORLDPOS
if (uWindStrength > 0.0) {
  float windH = clamp(positionUpdated.y / 0.6, 0.0, 1.0);
  float windPhase = worldPos.x * 0.07 + worldPos.z * 0.05 - uWindTime * 1.7;
  float windGust = sin(windPhase) * 0.62 + sin(windPhase * 2.17 + 1.4) * 0.38;
  float windSway = (0.07 + 0.25 * windGust) * uWindStrength * windH * windH;
  worldPos.x += windSway * 0.86;
  worldPos.z += windSway * 0.51;
}`,
      );
  }
}
function bindWind(mat: StandardMaterial, strength: number) {
  mat.onBindObservable.add(() => {
    const effect = mat.getEffect();
    if (effect) {
      effect.setFloat("uWindTime", windClock);
      effect.setFloat("uWindStrength", strength);
    }
  });
}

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

function rng(seed: number) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeCanvas(w: number, h = w) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  // 贴图生成用 CPU 后备 2D 上下文，避免 getImageData/putImageData 触发 GPU 回读。
  c.getContext("2d", { willReadFrequently: true });
  return c;
}

// ——————————————————————————————————————————————————————————————
// 地形配色与分块网格
// ——————————————————————————————————————————————————————————————

const GRASS_DEEP = [0.08, 0.15, 0.1];
const GRASS = [0.2, 0.29, 0.16];
const GRASS_DRY = [0.4, 0.36, 0.22];
const ROCK = [0.3, 0.29, 0.27];
const SNOW = [0.78, 0.82, 0.86];
const DIRT = [0.3, 0.24, 0.18];
const SHORE = [0.36, 0.34, 0.27];

function terrainColor(x: number, z: number) {
  const h = heightAt(x, z);
  const slope = slopeAt(x, z);
  const path = pathDistanceAt(x, z);
  const tint = hash2(Math.floor(x / 3), Math.floor(z / 3), 7);
  const grain = hash2(Math.floor(x * 1.7), Math.floor(z * 1.7), 23);
  const macro = hash2(Math.floor(x / 19), Math.floor(z / 19), 41);
  // 草地：深绿 → 草绿 → 枯黄，大尺度斑块让山坡有成片的色差。
  let c = mix(GRASS_DEEP, GRASS, clamp(tint * 0.75 + macro * 0.45, 0, 1));
  c = mix(c, GRASS_DRY, clamp((macro - 0.52) * 2.1 + (tint - 0.5) * 0.35, 0, 1) * 0.62);
  // 陡坡露岩。
  c = mix(c, ROCK, clamp((slope - 0.5) / 0.3, 0, 1));
  // 高处积雪，雪线边缘随噪声参差。
  const snowT = clamp((h - 97) / 21 + (tint - 0.5) * 0.34 + (macro - 0.5) * 0.22, 0, 1);
  c = mix(c, SNOW, snowT);
  // 湖岸与山路。
  c = mix(c, SHORE, h < LAKE.level + 2.2 && Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.radius + 10 ? 0.75 : 0);
  c = mix(c, DIRT, 1 - clamp((path - 1.6) / 2.4, 0, 1));
  // 逐顶点明暗颗粒：让 2 m 网格读得出起伏，而不是一片糊。
  const shade = 0.8 + grain * 0.36;
  return [c[0] * shade, c[1] * shade, c[2] * shade];
}

/**
 * 静态网格上传后丢掉 CPU 侧顶点副本：Babylon 的 VertexBuffer 默认把上传用的数组一直攥在手里，
 * 而地形这类网格建好后既不更新也不拾取，CPU 副本纯粹白占 JS 堆。
 * 只对非 updatable 的缓冲生效；调用前包围盒已在 applyToMesh 里算好。
 */
function releaseCpuVertexData(mesh: Mesh) {
  type GpuBuffer = { _data?: unknown; _updatable?: boolean; isUpdatable?: () => boolean };
  const geometry = mesh.geometry as unknown as { _vertexBuffers?: Record<string, { _buffer?: GpuBuffer | null }> } | null;
  const buffers = geometry?._vertexBuffers;
  if (!buffers) return;
  for (const kind of Object.keys(buffers)) {
    const buf = buffers[kind]?._buffer;
    // 只动静态缓冲（updatable=false）：上传完成后 Buffer 里的 CPU 数组副本可以交还 GC。
    if (buf && buf._updatable === false) buf._data = null;
  }
}

function chunkMesh(scene: Scene, cx: number, cz: number, material: StandardMaterial) {
  const cells = CHUNK / GRID_STEP;
  const row = cells + 1;
  const vertCount = row * row;
  const x0 = -WORLD_HALF + cx * CHUNK;
  const z0 = -WORLD_HALF + cz * CHUNK;
  const ix0 = Math.round((x0 + WORLD_HALF) / GRID_STEP);
  const iz0 = Math.round((z0 + WORLD_HALF) / GRID_STEP);
  // 直接写进定长类型化数组：Babylon 会把上传用的数组原样留在 VertexBuffer/Geometry 上，
  // 传普通 number[] 等于把整份顶点数据以 8 字节/数的 double 再存一份在 JS 堆里。
  // 16 m 区块每块 4225 顶点 < 65535，索引用 Uint16Array 即可（GPU 上传同样是 16 位）。
  const positions = new Float32Array(vertCount * 3);
  const colors = new Float32Array(vertCount * 4);
  const uvs = new Float32Array(vertCount * 2);
  const normals = new Float32Array(vertCount * 3);
  const indices = new Uint16Array(cells * cells * 6);

  let p = 0;
  let q = 0;
  for (let iz = 0; iz <= cells; iz++) {
    for (let ix = 0; ix <= cells; ix++) {
      const gx = ix0 + ix;
      const gz = iz0 + iz;
      const x = -WORLD_HALF + gx * GRID_STEP;
      const z = -WORLD_HALF + gz * GRID_STEP;
      const y = heights[gz * VERTS + gx];
      positions[p] = x;
      positions[p + 1] = y;
      positions[p + 2] = z;
      // 8.5 m 一铺：近景地面纹理更细，减少「糊成一片」（评审意见）。
      uvs[q] = x / 8.5;
      uvs[q + 1] = z / 8.5;
      const n = normalAt(x, z);
      normals[p] = n.x;
      normals[p + 1] = n.y;
      normals[p + 2] = n.z;
      const c = terrainColor(x, z);
      colors[q * 2] = c[0];
      colors[q * 2 + 1] = c[1];
      colors[q * 2 + 2] = c[2];
      colors[q * 2 + 3] = 1;
      p += 3;
      q += 2;
    }
  }
  let k = 0;
  for (let iz = 0; iz < cells; iz++) {
    for (let ix = 0; ix < cells; ix++) {
      const a = iz * row + ix;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      indices[k++] = a;
      indices[k++] = b;
      indices[k++] = c;
      indices[k++] = b;
      indices[k++] = d;
      indices[k++] = c;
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
  releaseCpuVertexData(mesh);
  mesh.material = material;
  mesh.isPickable = false;
  mesh.receiveShadows = true;
  mesh.freezeWorldMatrix();
  return mesh;
}

// ——————————————————————————————————————————————————————————————
// 程序化贴图（只在环境里用到的）
// ——————————————————————————————————————————————————————————————

function makeTex(scene: Scene, name: string, canvas: HTMLCanvasElement, opts: { alpha?: boolean; clamp?: boolean } = {}) {
  const tex = new DynamicTexture(name, canvas, scene, true);
  tex.wrapU = opts.clamp ? Texture.CLAMP_ADDRESSMODE : Texture.WRAP_ADDRESSMODE;
  tex.wrapV = opts.clamp ? Texture.CLAMP_ADDRESSMODE : Texture.WRAP_ADDRESSMODE;
  tex.anisotropicFilteringLevel = 4;
  if (opts.alpha) tex.hasAlpha = true;
  tex.update();
  // 上传后丢掉 canvas 引用：环境贴图建好后不再重画，CPU 侧画布内存还给浏览器。
  releaseTextureCanvas(tex);
  return tex;
}

function cloudCanvas(seed: number) {
  // 云是柔边水墨笔触，远处看 128×64 与 256×128 的差别在 mipmap 下基本看不出来。
  const w = 128;
  const h = 64;
  const c = makeCanvas(w, h);
  const ctx = c.getContext("2d")!;
  const r = rng(seed);
  // 水墨云带：细长横向扫笔（两端渐隐）+ 少量顶部云头，取代「橡皮擦椭圆团」。
  for (let i = 0; i < 30; i++) {
    const t = i / 29;
    const cx = w * (0.14 + 0.72 * r());
    const cy = h * (0.3 + t * 0.42 + (r() - 0.5) * 0.1);
    const rx = w * (0.1 + 0.24 * r());
    const ry = h * (0.016 + 0.034 * r() * (1 - t * 0.4));
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(rx, ry);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    const a = 0.07 + r() * 0.11;
    g.addColorStop(0, `rgba(252,246,236,${a})`);
    g.addColorStop(0.55, `rgba(246,238,226,${a * 0.5})`);
    g.addColorStop(1, "rgba(240,230,216,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // 顶部几团云头，给云带一点起伏。
  for (let i = 0; i < 10; i++) {
    const x = w * (0.2 + 0.6 * r());
    const y = h * (0.28 + 0.16 * r());
    const rad = h * (0.06 + 0.07 * r());
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    const a = 0.06 + r() * 0.08;
    g.addColorStop(0, `rgba(253,248,240,${a})`);
    g.addColorStop(1, "rgba(245,236,222,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, rad * 1.8, rad * 0.7, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

function sunGlowCanvas() {
  // 纯径向渐变，128 已足够平滑（原来 256 的 80% 像素都是同一个黑/透明）。
  const size = 128;
  const c = makeCanvas(size);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,252,238,1)");
  g.addColorStop(0.09, "rgba(255,244,210,0.95)");
  g.addColorStop(0.22, "rgba(255,214,150,0.55)");
  g.addColorStop(0.45, "rgba(255,160,90,0.18)");
  g.addColorStop(0.75, "rgba(255,120,60,0.04)");
  g.addColorStop(1, "rgba(255,100,40,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return c;
}

function grassCanvas(seed: number, dry: boolean) {
  const w = 128;
  const h = 128;
  const c = makeCanvas(w, h);
  const ctx = c.getContext("2d")!;
  const r = rng(seed);
  // 降饱和、降明度：草不该是画面最亮最荧光的东西（评审意见：荧光贴片感）。
  const palette = dry
    ? ["#6e6a38", "#857d42", "#9a8f50", "#5f5d31", "#a5995c"]
    : ["#2f4a22", "#3c5c2a", "#4f6d31", "#5e7d3a", "#7a9447", "#466428"];
  for (let i = 0; i < 26; i++) {
    const baseX = w * (0.12 + r() * 0.76);
    const lean = (r() - 0.5) * 46;
    const topY = h * (0.06 + r() * 0.34);
    const ctrlX = baseX + lean * 0.35 + (r() - 0.5) * 12;
    const ctrlY = h * (0.48 + r() * 0.16);
    const tipX = baseX + lean;
    const g = ctx.createLinearGradient(baseX, h, tipX, topY);
    g.addColorStop(0, palette[0]);
    g.addColorStop(0.55, palette[2 + Math.floor(r() * 2)]);
    g.addColorStop(1, palette[3 + Math.floor(r() * 2)]);
    ctx.strokeStyle = g;
    ctx.lineWidth = 2.4 + r() * 3.4;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(baseX, h);
    ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, topY);
    ctx.stroke();
  }
  return c;
}

function flowerCanvas() {
  const w = 96;
  const h = 96;
  const c = makeCanvas(w, h);
  const ctx = c.getContext("2d")!;
  const r = rng(733);
  const colors = ["#f2ead8", "#f4d35e", "#d98fb5", "#b79ee8", "#f08b6c", "#fff3b0"];
  for (let i = 0; i < 6; i++) {
    const baseX = w * (0.2 + 0.6 * ((i + 0.5) / 6)) + (r() - 0.5) * 10;
    const topY = h * (0.16 + r() * 0.3);
    const topX = baseX + (r() - 0.5) * 18;
    ctx.strokeStyle = i % 2 ? "#4f7034" : "#617d3d";
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(baseX, h);
    ctx.quadraticCurveTo(baseX + (topX - baseX) * 0.3, h * 0.56, topX, topY);
    ctx.stroke();
    // 叶片。
    ctx.fillStyle = "rgba(86,120,58,0.92)";
    ctx.beginPath();
    ctx.ellipse(baseX + (i % 2 ? 7 : -7), h * 0.68, 8, 3.4, i % 2 ? -0.5 : 0.5, 0, Math.PI * 2);
    ctx.fill();
    // 花瓣 5 片 + 花心。
    const col = colors[Math.floor(r() * colors.length)];
    for (let p = 0; p < 5; p++) {
      const a = (p / 5) * Math.PI * 2 + r();
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.ellipse(topX + Math.cos(a) * 4.6, topY + Math.sin(a) * 4.6, 4.2, 3.0, a, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "#e2b33c";
    ctx.beginPath();
    ctx.arc(topX, topY, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

function foamCanvas() {
  // 泡沫是重复平铺的柔边斑块（uv = x/5.5），128 与 256 在岸线过渡处看不出差别。
  const size = 128;
  const c = makeCanvas(size);
  const ctx = c.getContext("2d")!;
  const r = rng(911);
  for (let i = 0; i < 90; i++) {
    const x = r() * size;
    const y = r() * size;
    const rad = 6 + r() * 22;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    const a = 0.12 + r() * 0.3;
    g.addColorStop(0, `rgba(255,255,252,${a})`);
    g.addColorStop(0.6, `rgba(240,248,246,${a * 0.45})`);
    g.addColorStop(1, "rgba(240,248,246,0)");
    ctx.fillStyle = g;
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        if (x + ox + rad < 0 || x + ox - rad > size || y + oy + rad < 0 || y + oy - rad > size) continue;
        ctx.beginPath();
        ctx.ellipse(x + ox, y + oy, rad * 1.7, rad * 0.75, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  return c;
}

// ——————————————————————————————————————————————————————————————
// 植被与岩石模板
// ——————————————————————————————————————————————————————————————

/** 升级版松树冠：六层不规则下垂枝盘 + 顶端树梢，顶点色由内亮外暗。 */
function pineCanopyTemplate(scene: Scene, mat: StandardMaterial) {
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const r = rng(4242);
  // 降低饱和度、拉大层间半径/偏移/扭转抖动：轮廓不再像同一棵圆锥复制粘贴。
  const base = [0.19, 0.31, 0.23];
  const tiers = 7;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const cy = 1.08 + t * 0.7 + (r() - 0.5) * 0.18;
    const radius = (1.8 - f * 1.42) * (0.8 + r() * 0.4);
    const height = 1.5 - f * 0.4;
    const sides = 10;
    const ox = (r() - 0.5) * 0.36;
    const oz = (r() - 0.5) * 0.36;
    const apex = positions.length / 3;
    positions.push(ox, cy + height, oz);
    uvs.push(0.5, 0.95);
    colors.push(base[0] * (1.06 + f * 0.24), base[1] * (1.08 + f * 0.2), base[2] * 1.04, 1);
    const ring = positions.length / 3;
    const twist = r() * Math.PI * 2;
    for (let i = 0; i < sides; i++) {
      const a = twist + (i / sides) * Math.PI * 2 + (r() - 0.5) * 0.42;
      const rr = radius * (0.68 + 0.44 * r());
      const droop = (i % 2 === 0 ? -0.03 : -0.3) + (r() - 0.5) * 0.1;
      positions.push(ox + Math.cos(a) * rr, cy + droop, oz + Math.sin(a) * rr);
      uvs.push((i / sides) * 2.6, 0.08);
      const shade = 0.46 + r() * 0.3;
      colors.push(
        base[0] * shade * (1 + f * 0.3),
        base[1] * shade * (1 + f * 0.24),
        base[2] * shade * (1 + f * 0.06),
        1,
      );
    }
    for (let i = 0; i < sides; i++) {
      const p = ring + i;
      const q = ring + ((i + 1) % sides);
      indices.push(apex, p, q);
    }
  }
  const mesh = new Mesh("pine-canopy-tpl", scene);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.colors = colors;
  data.uvs = uvs;
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  data.normals = normals;
  data.applyToMesh(mesh);
  mesh.material = mat;
  mesh.isPickable = false;
  mesh.setEnabled(false);
  return mesh;
}

function pineTrunkTemplate(scene: Scene, mat: StandardMaterial) {
  const mesh = CreateCylinder("pine-trunk-tpl", { height: 2.9, diameterTop: 0.13, diameterBottom: 0.36, tessellation: 7 }, scene);
  mesh.position.y = 1.45;
  const uv = mesh.getVerticesData(VertexBuffer.UVKind);
  if (uv) {
    for (let i = 0; i < uv.length; i += 2) {
      uv[i] *= 2;
      uv[i + 1] *= 2.2;
    }
    mesh.setVerticesData(VertexBuffer.UVKind, uv);
  }
  mesh.material = mat;
  mesh.isPickable = false;
  mesh.setEnabled(false);
  // 把位置烘进顶点（position.y 归零，保证 thin instance 的基点在树根）。
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (pos) {
    for (let i = 1; i < pos.length; i += 3) pos[i] += 1.45;
    mesh.setVerticesData(VertexBuffer.PositionKind, pos);
    mesh.position.y = 0;
  }
  mesh.bakeCurrentTransformIntoVertices();
  return mesh;
}

function rockTemplate(scene: Scene, mat: StandardMaterial) {
  // 一块主岩 + 两块伴生小岩合成一个模板：平直着色出棱面，比单独的圆球更像山石。
  const parts: Mesh[] = [];
  const r = rng(9191);
  for (let part = 0; part < 3; part++) {
    const m = CreateIcoSphere(`rock-part-${part}`, {
      radius: part === 0 ? 0.78 : 0.34 + r() * 0.2,
      subdivisions: part === 0 ? 2 : 1,
      flat: true,
    }, scene);
    if (part > 0) {
      m.position.set((r() - 0.5) * 1.15, (r() - 0.5) * 0.22, (r() - 0.5) * 1.05);
    }
    const pos = m.getVerticesData(VertexBuffer.PositionKind);
    if (pos) {
      for (let i = 0; i < pos.length; i += 3) {
        const x = pos[i];
        const y = pos[i + 1];
        const z = pos[i + 2];
        const h1 = hash2(Math.round(x * 37 + z * 11) + part * 131, Math.round(y * 29 - z * 7), 91 + part * 7);
        const h2 = hash2(Math.round(y * 31 + x * 13) + part * 59, Math.round(z * 23 + x * 5), 97 + part * 11);
        const k = 0.64 + h1 * 0.58;
        let ny = y * k * 0.8;
        // 底部压平，避免尖底悬空。
        if (ny < -0.32) ny = -0.32 + (ny + 0.32) * 0.22;
        pos[i] = x * k * (0.82 + h2 * 0.34);
        pos[i + 1] = ny + 0.08;
        pos[i + 2] = z * k * (0.82 + h1 * 0.28);
      }
      m.setVerticesData(VertexBuffer.PositionKind, pos);
      const indices = m.getIndices();
      if (indices) {
        const normals: number[] = [];
        VertexData.ComputeNormals(pos, indices, normals);
        m.setVerticesData(VertexBuffer.NormalKind, normals);
        m.updateVerticesData(VertexBuffer.NormalKind, normals);
      }
      const uv = m.getVerticesData(VertexBuffer.UVKind);
      if (uv) {
        for (let i = 0; i < uv.length; i += 2) {
          uv[i] *= 1.7;
          uv[i + 1] *= 1.3;
        }
        m.setVerticesData(VertexBuffer.UVKind, uv);
      }
    }
    parts.push(m);
  }
  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false);
  const mesh = merged ?? parts[0];
  mesh.name = "rock-tpl";
  mesh.material = mat;
  mesh.isPickable = false;
  mesh.setEnabled(false);
  return mesh;
}

function bushTemplate(scene: Scene, mat: StandardMaterial) {
  const parts: Mesh[] = [];
  const r = rng(6161);
  for (let i = 0; i < 4; i++) {
    const s = CreateIcoSphere(`bush-part`, { radius: 0.52 + r() * 0.18, subdivisions: 1, flat: false }, scene);
    s.position.set((r() - 0.5) * 0.7, 0.32 + r() * 0.16, (r() - 0.5) * 0.7);
    s.scaling.set(1.05 + r() * 0.3, 0.72 + r() * 0.24, 1.05 + r() * 0.3);
    parts.push(s);
  }
  // 4 个同材质（合并后才赋 mat）的球体合成单 subMesh；不要用 multiMultiMaterials，
  // 那会按源网格逐个子分，模板被 64 个区块克隆后 subMesh 数会翻倍。
  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false);
  const bush = merged ?? parts[0];
  bush.name = "bush-tpl";
  const pos = bush.getVerticesData(VertexBuffer.PositionKind);
  if (pos) {
    const cols: number[] = [];
    const greens = [0.3, 0.44, 0.25];
    for (let i = 0; i < pos.length; i += 3) {
      const t = clamp((pos[i + 1] + 0.1) / 0.95, 0.45, 1.15);
      const jitter = 0.88 + hash2(Math.round(pos[i] * 20), Math.round(pos[i + 2] * 20), 13) * 0.24;
      cols.push(greens[0] * t * jitter, greens[1] * t * jitter, greens[2] * t * jitter, 1);
    }
    bush.setVerticesData(VertexBuffer.ColorKind, cols);
    const uv = bush.getVerticesData(VertexBuffer.UVKind);
    if (uv) {
      for (let i = 0; i < uv.length; i += 2) {
        uv[i] *= 2.4;
        uv[i + 1] *= 2.0;
      }
      bush.setVerticesData(VertexBuffer.UVKind, uv);
    }
  }
  const data = bush.geometry;
  if (data) {
    const idx = bush.getIndices();
    if (idx) {
      const normals: number[] = [];
      VertexData.ComputeNormals(pos ?? [], idx, normals);
      bush.setVerticesData(VertexBuffer.NormalKind, normals);
    }
  }
  bush.material = mat;
  bush.isPickable = false;
  bush.setEnabled(false);
  return bush;
}

/** 交叉草片/花片模板：三张竖直面片绕 Y 均布，法线朝上让受光像地面。 */
function cardTemplate(scene: Scene, name: string, mat: StandardMaterial, width: number, height: number, cards = 3) {
  const pos: number[] = [];
  const uvs: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  for (let k = 0; k < cards; k++) {
    const a = (k / cards) * Math.PI;
    const dx = Math.cos(a) * width * 0.5;
    const dz = Math.sin(a) * width * 0.5;
    const b = pos.length / 3;
    pos.push(-dx, 0, -dz, dx, 0, dz, -dx, height, -dz, dx, height, dz);
    uvs.push(0, 0, 1, 0, 0, 1, 1, 1);
    nrm.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
    idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  }
  const mesh = new Mesh(name, scene);
  const data = new VertexData();
  data.positions = new Float32Array(pos);
  data.indices = new Uint16Array(idx);
  data.normals = new Float32Array(nrm);
  data.uvs = new Float32Array(uvs);
  data.applyToMesh(mesh);
  mesh.material = mat;
  mesh.isPickable = false;
  mesh.setEnabled(false);
  return mesh;
}

const _instScale = new Vector3();
const _instQuat = new Quaternion();
const _instPos = new Vector3();
const _instMat = new Matrix();

function instances(scene: Scene, name: string, props: readonly Prop[], template: Mesh, yOffset = 0, randomYaw = false, nonUniform = false) {
  if (!props.length) return null;
  // 不走 template.clone()：Mesh.clone 会反射枚举并深拷贝几十个属性（冷启动里约 90 ms），
  // 这里只需要一份独立的几何 + 模板材质；thin instance 矩阵必须挂在独立 geometry 上，
  // 否则 16 个区块会互相覆盖同一份顶点缓冲。
  const mesh = new Mesh(name, scene);
  if (template.geometry) template.geometry.copy(`${name}-geo`).applyToMesh(mesh);
  mesh.material = template.material;
  mesh.isPickable = false;
  mesh.setEnabled(true);
  const matrices = new Float32Array(props.length * 16);
  let i = 0;
  for (const prop of props) {
    const s = prop.scale;
    if (nonUniform) {
      _instScale.set(s * (0.9 + (hash2(i, 7, 3) - 0.5) * 0.3), s, s * (0.9 + (hash2(i, 9, 5) - 0.5) * 0.3));
    } else {
      _instScale.set(s, s, s);
    }
    // randomYaw 目前与 prop.rotation 等价：草/花的朝向已在散布阶段随机；保留参数兼容旧调用。
    Quaternion.RotationYawPitchRollToRef(prop.rotation, 0, 0, _instQuat);
    _instPos.set(prop.x, prop.y + yOffset, prop.z);
    Matrix.ComposeToRef(_instScale, _instQuat, _instPos, _instMat);
    _instMat.copyToArray(matrices, i * 16);
    i++;
  }
  // thinInstanceSetBuffer 内部已刷新包围信息，无需再调一次。
  mesh.thinInstanceSetBuffer("matrix", matrices, 16, true);
  mesh.freezeWorldMatrix();
  return mesh;
}

// ——————————————————————————————————————————————————————————————
// 环境创建
// ——————————————————————————————————————————————————————————————

// —— 山道防御工事 + 山顶寨外郭（阶段 E，纯视觉程序化网格；不改高度场/碰撞） ——
function buildFortifications(scene: Scene) {
  const wood = new StandardMaterial("fort-wood", scene);
  wood.diffuseColor = Color3.FromHexString("#4b3a28");
  wood.specularColor = Color3.FromHexString("#1a1612");
  const roof = new StandardMaterial("fort-roof", scene);
  roof.diffuseColor = Color3.FromHexString("#2c2721");
  roof.specularColor = Color3.Black();
  const root = new TransformNode("fort-root", scene);
  const post = (x: number, z: number, h: number, d: number, tx = 0, tz = 0, mat: StandardMaterial = wood) => {
    const m = CreateCylinder("fort-part", { height: h, diameterTop: d * 0.85, diameterBottom: d, tessellation: 6 }, scene);
    m.position.set(x, heightAt(x, z) + h / 2, z);
    m.rotation.x = tx;
    m.rotation.z = tz;
    m.material = mat;
    m.parent = root;
    m.isPickable = false;
    m.freezeWorldMatrix();
    return m;
  };
  // 山道两处隘口：鹿砦 + 瞭望木台 + 滚木架
  const road: readonly [number, number][] = [[0, 150], [4, 62]];
  for (const [x, z] of road) {
    for (let k = 0; k < 5; k++) post(x - 2.8 + k * 1.3, z, 1.5, 0.28, 0.62, 0);
    for (const [dx, dz] of [[-2, 4], [2, 4], [-2, 7], [2, 7]]) post(x + dx, z + dz, 3.6, 0.26);
    const plat = CreateCylinder("fort-platform", { height: 0.22, diameter: 5.0, tessellation: 8 }, scene);
    plat.position.set(x, heightAt(x, z + 6) + 3.7, z + 6); plat.material = wood; plat.parent = root; plat.isPickable = false;
    const proof = CreateCylinder("fort-roof", { height: 1.4, diameterTop: 0.2, diameterBottom: 5.8, tessellation: 8 }, scene);
    proof.position.set(x, heightAt(x, z + 6) + 4.9, z + 6); proof.material = roof; proof.parent = root; proof.isPickable = false;
    post(x - 3.2, z - 3, 3.2, 0.32, 0, 0.35);
    post(x + 3.2, z - 3, 3.2, 0.32, 0, -0.35);
    const log = CreateCylinder("fort-log", { height: 7.4, diameter: 0.52, tessellation: 8 }, scene);
    log.rotation.z = Math.PI / 2;
    log.position.set(x, heightAt(x, z - 3) + 3.1, z - 3); log.material = wood; log.parent = root; log.isPickable = false;
  }
  // 山顶寨外郭：环形木栅（留寨门缺口）+ 两座角楼 + 四间营房
  const sx = 0, sz = -148, R = 25;
  for (let i = 0; i < 30; i++) {
    if (i >= 13 && i <= 16) continue;
    const a = (i / 30) * Math.PI * 2;
    post(sx + Math.cos(a) * R, sz + Math.sin(a) * R, 3.4, 0.32);
  }
  for (const a of [Math.PI * 0.25, Math.PI * 0.75]) {
    const cx = sx + Math.cos(a) * R, cz = sz + Math.sin(a) * R;
    for (const [dx, dz] of [[-1.4, -1.4], [1.4, -1.4], [-1.4, 1.4], [1.4, 1.4]]) post(cx + dx, cz + dz, 5, 0.3);
    const tr = CreateCylinder("fort-tower-roof", { height: 1.8, diameterTop: 0.3, diameterBottom: 6, tessellation: 8 }, scene);
    tr.position.set(cx, heightAt(cx, cz) + 5.9, cz); tr.material = roof; tr.parent = root; tr.isPickable = false;
  }
  for (let b = 0; b < 4; b++) {
    const a = Math.PI * 0.1 + b * 0.62;
    const bx = sx + Math.cos(a) * 15, bz = sz + Math.sin(a) * 15;
    for (const [dx, dz] of [[-2.2, -1.5], [2.2, -1.5], [-2.2, 1.5], [2.2, 1.5]]) post(bx + dx, bz + dz, 2.4, 0.22);
    const br = CreateCylinder("fort-barrack-roof", { height: 1.0, diameterTop: 0.6, diameterBottom: 7.4, tessellation: 4 }, scene);
    br.rotation.y = Math.PI / 4; br.position.set(bx, heightAt(bx, bz) + 3.1, bz); br.material = roof; br.parent = root; br.isPickable = false;
  }
}

export function createEnvironment(scene: Scene, engine: Engine, camera: FreeCamera, M: Materials, initial: QualityConfig): Environment {
  // —— 大气与雾 ——
  scene.clearColor = new Color4(0.12, 0.16, 0.18, 1);
  scene.fogMode = Scene.FOGMODE_LINEAR;
  scene.fogStart = CLEAR_FOG.start;
  scene.fogEnd = CLEAR_FOG.end;
  scene.fogColor = new Color3(CLEAR_FOG.color[0], CLEAR_FOG.color[1], CLEAR_FOG.color[2]);
  scene.ambientColor = new Color3(0.18, 0.2, 0.21);

  // —— 灯光 ——（阴天黄昏：低角度暖阳、冷天光补暗部，压出影之刃式的冷峻层次）
  const sunToDir = new Vector3(0.52, 0.44, 0.68).normalize();
  const lightDir = sunToDir.scale(-1);
  const sun = new DirectionalLight("sun", lightDir, scene);
  sun.position = sunToDir.scale(220);
  sun.intensity = 2.05;
  sun.diffuse = Color3.FromHexString("#ffd0a0");
  sun.specular = Color3.FromHexString("#ffc48a");
  const hemi = new HemisphericLight("sky", new Vector3(0.1, 1, 0.15), scene);
  hemi.intensity = 0.62;
  hemi.diffuse = Color3.FromHexString("#9fb9d6");
  hemi.specular = Color3.FromHexString("#5e748c");
  hemi.groundColor = Color3.FromHexString("#4a4338");

  // —— 级联阴影（只让建筑与人物投影；低档完全不建，省下阴影着色器与一遍渲染） ——
  let csm: CascadedShadowGenerator | null = null;
  const casterList: Mesh[] = [];
  const ensureShadows = () => {
    if (csm) return csm;
    csm = new CascadedShadowGenerator(1024, sun, true, camera);
    csm.numCascades = 2;
    csm.lambda = 0.82;
    csm.stabilizeCascades = true;
    csm.shadowMaxZ = 170;
    csm.usePercentageCloserFiltering = true;
    csm.filteringQuality = ShadowGenerator.QUALITY_LOW;
    csm.bias = 0.006;
    csm.normalBias = 0.03;
    csm.setDarkness(0.22);
    sun.autoUpdateExtends = false;
    for (const m of casterList) {
      if (m && !m.isDisposed()) csm.addShadowCaster(m, false);
    }
    return csm;
  };
  if (initial.shadows) ensureShadows();
  scene.shadowsEnabled = initial.shadows;

  const addCasters = (meshes: readonly Mesh[]) => {
    for (const m of meshes) {
      if (!m || m.isDisposed()) continue;
      casterList.push(m);
      if (csm) csm.addShadowCaster(m, false);
    }
  };

  // —— 天空穹顶（跟随相机，径向渐变） ——
  const skyTex = new DynamicTexture("sky-gradient", { width: 8, height: 512 }, scene, false);
  {
    const ctx = skyTex.getContext() as unknown as CanvasRenderingContext2D;
    const g = ctx.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0, "#152536");
    g.addColorStop(0.26, "#2f4658");
    g.addColorStop(0.44, "#5f7680");
    g.addColorStop(0.585, "#a9a795");
    g.addColorStop(0.7, "#d8b38a");
    g.addColorStop(0.84, "#8c7563");
    g.addColorStop(1, "#4f4a44");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 8, 512);
    skyTex.update(false);
    releaseTextureCanvas(skyTex);
  }
  const skyMat = new StandardMaterial("sky", scene);
  skyMat.disableLighting = true;
  skyMat.emissiveTexture = skyTex;
  skyMat.diffuseColor = Color3.Black();
  skyMat.specularColor = Color3.Black();
  skyMat.fogEnabled = false;
  skyMat.backFaceCulling = false;
  const skyDome = CreateSphere("sky-dome", { diameter: 2600, segments: 24, sideOrientation: Mesh.BACKSIDE }, scene);
  skyDome.material = skyMat;
  skyDome.isPickable = false;
  skyDome.infiniteDistance = false;
  skyDome.alwaysSelectAsActiveMesh = true;

  // —— 太阳光晕（跟随相机的加法混合面片） ——
  const glowTex = makeTex(scene, "sun-glow", sunGlowCanvas(), { clamp: true });
  const glowMat = new StandardMaterial("sun-glow-mat", scene);
  glowMat.disableLighting = true;
  glowMat.emissiveTexture = glowTex;
  glowMat.emissiveColor = Color3.White();
  glowMat.diffuseColor = Color3.Black();
  glowMat.specularColor = Color3.Black();
  glowMat.fogEnabled = false;
  glowMat.backFaceCulling = false;
  glowMat.alphaMode = Engine.ALPHA_ADD;
  glowMat.disableDepthWrite = true;
  const sunGlow = CreatePlane("sun-glow", { size: 330, sideOrientation: Mesh.DOUBLESIDE }, scene);
  sunGlow.material = glowMat;
  sunGlow.billboardMode = Mesh.BILLBOARDMODE_ALL;
  sunGlow.isPickable = false;
  sunGlow.alwaysSelectAsActiveMesh = true;

  // —— 云层 ——
  const cloudRoot = new TransformNode("cloud-root", scene);
  const cloudMats: StandardMaterial[] = [];
  const cloudSets: { mat: StandardMaterial; count: number }[] = [
    { mat: null as unknown as StandardMaterial, count: 5 },
    { mat: null as unknown as StandardMaterial, count: 5 },
    { mat: null as unknown as StandardMaterial, count: 4 },
  ];
  // 三组云共用一张云带贴图：它们只是透明度不同、互相叠在一起，各画一张既多占显存又没多出可见细节。
  const cloudTex = makeTex(scene, "cloud", cloudCanvas(3100), { alpha: true, clamp: true });
  cloudSets.forEach((set, ci) => {
    const tex = cloudTex;
    const mat = new StandardMaterial(`cloud-mat-${ci}`, scene);
    mat.disableLighting = true;
    mat.emissiveTexture = tex;
    mat.emissiveColor = new Color3(0.72, 0.7, 0.68);
    mat.diffuseColor = Color3.Black();
    mat.specularColor = Color3.Black();
    mat.opacityTexture = tex;
    mat.alpha = 0.72 - ci * 0.1;
    mat.backFaceCulling = false;
    mat.fogEnabled = false;
    mat.disableDepthWrite = true;
    set.mat = mat;
    cloudMats.push(mat);
  });
  const cloudRnd = rng(8080);
  for (let i = 0; i < 14; i++) {
    const set = cloudSets[i % cloudSets.length];
    const cloud = CreatePlane(`cloud-${i}`, { width: 220 + cloudRnd() * 180, height: 62 + cloudRnd() * 42, sideOrientation: Mesh.DOUBLESIDE }, scene);
    const az = (i / 14) * Math.PI * 2 + cloudRnd() * 0.4;
    const rad = 560 + cloudRnd() * 260;
    cloud.position.set(Math.cos(az) * rad, 230 + cloudRnd() * 120, Math.sin(az) * rad);
    cloud.material = set.mat;
    cloud.billboardMode = Mesh.BILLBOARDMODE_ALL;
    cloud.isPickable = false;
    cloud.parent = cloudRoot;
    cloud.alwaysSelectAsActiveMesh = true;
  }

  // —— 三层远山剪影（每层一圈，山顶接近天空时带雪色，底部融入雾霭） ——
  const RIDGES = [
    { radius: 520, minH: 62, maxH: 148, top: [0.18, 0.28, 0.29], bottom: [0.46, 0.55, 0.54], snow: 0, seed: 0.7 },
    { radius: 660, minH: 118, maxH: 232, top: [0.28, 0.38, 0.44], bottom: [0.52, 0.6, 0.6], snow: 0.12, seed: 2.3 },
    { radius: 800, minH: 180, maxH: 330, top: [0.42, 0.52, 0.6], bottom: [0.58, 0.65, 0.66], snow: 0.34, seed: 4.1 },
  ];
  RIDGES.forEach((ridge, li) => {
    // 320 段：最高频 23a 每周期仍有 ≥14 个采样点，避免相邻环点高差过大拉出竖直薄崖。
    const seg = 320;
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const snowCol = [0.9, 0.94, 0.97];
    // 四频脊线噪声：主峰 + 侧脊 + 岩棱 + 碎峰；幂次不宜过低，否则 1-|sin| 尖点会拉出竖直薄崖。
    const ns: number[] = [];
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      ns.push(
        0.46 * Math.pow(1 - Math.abs(Math.sin(a * 2 + ridge.seed)), 1.5) +
        0.28 * Math.pow(1 - Math.abs(Math.sin(a * 5 + ridge.seed * 1.9)), 1.7) +
        0.16 * Math.pow(1 - Math.abs(Math.sin(a * 11 + ridge.seed * 2.7)), 1.9) +
        0.10 * Math.pow(1 - Math.abs(Math.sin(a * 23 + ridge.seed * 3.3)), 2.0),
      );
    }
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const n = ns[i % seg];
      // 颜色用邻域平滑后的 n：避免单个尖峰顶点在环上拉出一条竖直雪白条。
      const nSmooth = (ns[(i - 1 + seg) % seg] + n * 2 + ns[(i + 1) % seg]) / 4;
      const h = ridge.minH + (ridge.maxH - ridge.minH) * n;
      const x = Math.cos(a) * ridge.radius;
      const z = Math.sin(a) * ridge.radius;
      positions.push(x, -70, z);
      colors.push(ridge.bottom[0], ridge.bottom[1], ridge.bottom[2], 1);
      const snowT = ridge.snow * 0.62 * clamp((nSmooth - 0.3) / 0.7, 0, 1);
      // 朝阳面偏暖亮、背阳面偏冷暗：远山有了阴面阳面（评审：光滑无皴）。
      const lit = 0.5 + 0.5 * (0.6 * Math.cos(a) + 0.8 * Math.sin(a));
      const shade = (0.78 + 0.2 * nSmooth) + 0.3 * lit;
      const top = mix(ridge.top, snowCol, snowT).map((v) => v * shade);
      positions.push(x, h, z);
      colors.push(top[0], top[1], top[2], 1);
    }
    for (let i = 0; i < seg; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
    const mesh = new Mesh(`ridge-${li}`, scene);
    const data = new VertexData();
    data.positions = new Float32Array(positions);
    data.indices = new Uint16Array(indices);
    data.colors = new Float32Array(colors);
    data.normals = new Float32Array(positions.map((_, i) => (i % 3 === 1 ? 1 : i % 3 === 0 ? -0.2 : 0)));
    data.applyToMesh(mesh);
    releaseCpuVertexData(mesh);
    const mat = new StandardMaterial(`ridge-mat-${li}`, scene);
    mat.disableLighting = true;
    mat.diffuseColor = Color3.White();
    // disableLighting 下 diffuseBase 为 0，顶点色只能经由 emissive 项进入最终颜色。
    mat.emissiveColor = Color3.White();
    mat.specularColor = Color3.Black();
    mat.fogEnabled = false;
    mat.backFaceCulling = false;
    mesh.material = mat;
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.freezeWorldMatrix();
  });

  // —— 山岚 / 云海：夹在远山层之间的半透明雾带，给峰峦拉开纵深 ——
  const MIST = [
    { radius: 590, bottom: 8, top: 112, alpha: 0.36, seed: 1.3, color: [0.72, 0.78, 0.79] },
    { radius: 725, bottom: 26, top: 165, alpha: 0.26, seed: 3.7, color: [0.81, 0.85, 0.86] },
  ];
  MIST.forEach((band, li) => {
    const seg = 128;
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    // 三行顶点：上下边缘 alpha=0，仅中带随波峰起伏显影，避免硬边多边形。
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const wave = 0.5 + 0.5 * Math.sin(a * 3 + band.seed) * Math.cos(a * 7 - band.seed);
      const drift = (wave - 0.5) * 28;
      const bot = band.bottom + drift * 0.3;
      const top = band.top + drift;
      const mid = (bot + top) * 0.5;
      const x = Math.cos(a) * band.radius;
      const z = Math.sin(a) * band.radius;
      const alpha = band.alpha * (0.45 + 0.55 * wave);
      for (const [y, aRow] of [[bot, 0], [mid, alpha], [top, 0]] as const) {
        positions.push(x, y, z);
        colors.push(band.color[0], band.color[1], band.color[2], aRow);
      }
    }
    for (let i = 0; i < seg; i++) {
      const a = i * 3;
      const c = a + 3;
      for (let r = 0; r < 2; r++) {
        const p = a + r;
        const q = p + 1;
        const s = c + r;
        const t = s + 1;
        indices.push(p, s, q, q, s, t);
      }
    }
    const mesh = new Mesh(`mist-${li}`, scene);
    const data = new VertexData();
    data.positions = new Float32Array(positions);
    data.indices = new Uint16Array(indices);
    data.colors = new Float32Array(colors);
    data.normals = new Float32Array(positions.map((_, i) => (i % 3 === 1 ? 1 : 0)));
    data.applyToMesh(mesh);
    releaseCpuVertexData(mesh);
    mesh.hasVertexAlpha = true;
    const mat = new StandardMaterial(`mist-mat-${li}`, scene);
    mat.disableLighting = true;
    mat.emissiveColor = Color3.White();
    mat.diffuseColor = Color3.Black();
    mat.specularColor = Color3.Black();
    mat.fogEnabled = false;
    mat.backFaceCulling = false;
    mat.disableDepthWrite = true;
    mesh.material = mat;
    mesh.isPickable = false;
    mesh.alphaIndex = 10 + li;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.freezeWorldMatrix();
  });

  // —— 地形分块 ——
  const terrainMat = new StandardMaterial("terrain", scene);
  terrainMat.diffuseColor = Color3.White();
  terrainMat.diffuseTexture = M.ground.diffuseTexture;
  terrainMat.bumpTexture = M.ground.bumpTexture;
  terrainMat.specularColor = new Color3(0.035, 0.035, 0.035);
  terrainMat.specularPower = 22;
  terrainMat.ambientColor = new Color3(0.32, 0.32, 0.32);
  terrainMat.backFaceCulling = true;
  const chunks: Mesh[] = [];
  for (let cz = 0; cz < chunkCount; cz++) {
    for (let cx = 0; cx < chunkCount; cx++) chunks.push(chunkMesh(scene, cx, cz, terrainMat));
  }

  buildFortifications(scene);

  // —— 湖面与岸线泡沫 ——
  const waterMat = M.water;
  const waterMapOffsetBase = { u: 0, v: 0 };
  let water: Mesh | null = null;
  let foam: Mesh | null = null;
  {
    const pad = 14;
    // 0.75 m 细网格：岸线水/泡沫的多边形锯齿不再明显。
    const step = 0.75;
    const x0 = LAKE.x - LAKE.radius - pad;
    const z0 = LAKE.z - LAKE.radius - pad;
    const n = Math.ceil(((LAKE.radius + pad) * 2) / step);
    const positions: number[] = [];
    const colors: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const cache = new Map<string, number>();
    const shallow = [0.32, 0.53, 0.55];
    const deep = [0.08, 0.23, 0.31];
    const vertex = (x: number, z: number) => {
      const key = `${Math.round((x - x0) / step)}:${Math.round((z - z0) / step)}`;
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      const depth = waterDepthAt(x, z);
      const t = Math.min(1, Math.max(0, depth / 7));
      const c = mix(shallow, deep, Math.pow(t, 0.6));
      positions.push(x, LAKE.level, z);
      colors.push(c[0], c[1], c[2], 1);
      uvs.push(x / 9.5, z / 9.5);
      const index = positions.length / 3 - 1;
      cache.set(key, index);
      return index;
    };
    const fPos: number[] = [];
    const fCol: number[] = [];
    const fUv: number[] = [];
    const fIdx: number[] = [];
    const foamVertex = (x: number, z: number, d: number) => {
      fPos.push(x, LAKE.level + 0.035, z);
      // 岸线内外双侧淡出：d≈0.12 为 0，浅水带中段最亮，避免锯齿状硬边。
      // 岸线泡沫按位置做断续遮罩，打破「等宽灰白糊条」的环状感。
      const speck = clamp(0.55 + 0.45 * Math.sin(x * 0.9 + z * 0.7) * Math.cos(x * 0.4 - z * 1.1), 0.25, 1);
      const a = clamp((d - 0.12) / 0.26, 0, 1) * clamp((0.95 - d) / 0.55, 0, 1) * 0.68 * speck;
      fCol.push(0.95, 0.99, 0.97, a);
      fUv.push(x / 5.5, z / 5.5);
      return fPos.length / 3 - 1;
    };
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const ax = x0 + i * step;
        const az = z0 + j * step;
        const bx = ax + step;
        const bz = az + step;
        if (Math.hypot(ax - LAKE.x, az - LAKE.z) > LAKE.radius + pad) continue;
        const dA = waterDepthAt(ax, az);
        const dB = waterDepthAt(bx, az);
        const dC = waterDepthAt(ax, bz);
        const dD = waterDepthAt(bx, bz);
        // 0.12 的余量：贴着岸的浅水格直接不要，免得出现薄片浮在草皮上。
        if (dA <= 0.12 || dB <= 0.12 || dC <= 0.12 || dD <= 0.12) continue;
        const a = vertex(ax, az);
        const b = vertex(bx, az);
        const c = vertex(ax, bz);
        const d = vertex(bx, bz);
        indices.push(a, c, b, b, c, d);
        const minD = Math.min(dA, dB, dC, dD);
        if (minD < 1.45) {
          const fa = foamVertex(ax, az, dA);
          const fb = foamVertex(bx, az, dB);
          const fc = foamVertex(ax, bz, dC);
          const fd = foamVertex(bx, bz, dD);
          fIdx.push(fa, fc, fb, fb, fc, fd);
        }
      }
    }
    water = new Mesh("lake", scene);
    const data = new VertexData();
    data.positions = new Float32Array(positions);
    data.indices = new Uint16Array(indices);
    data.colors = new Float32Array(colors);
    data.uvs = new Float32Array(uvs);
    data.normals = new Float32Array(positions.map((_, i) => (i % 3 === 1 ? 1 : 0)));
    data.applyToMesh(water);
    releaseCpuVertexData(water);
    water.material = waterMat;
    water.isPickable = false;
    water.receiveShadows = true;

    if (fIdx.length) {
      foam = new Mesh("lake-foam", scene);
      const fdata = new VertexData();
      fdata.positions = new Float32Array(fPos);
      fdata.indices = new Uint16Array(fIdx);
      fdata.colors = new Float32Array(fCol);
      fdata.uvs = new Float32Array(fUv);
      fdata.normals = new Float32Array(fPos.map((_, i) => (i % 3 === 1 ? 1 : 0)));
      fdata.applyToMesh(foam);
      releaseCpuVertexData(foam);
      const foamTex = makeTex(scene, "foam", foamCanvas());
      const foamMat = new StandardMaterial("foam-mat", scene);
      // 压低泡沫亮度与存在感：岸线是柔和浅水带，不是一圈白牙。
      foamMat.diffuseColor = new Color3(0.8, 0.9, 0.88);
      foamMat.emissiveColor = new Color3(0.15, 0.21, 0.21);
      foamMat.specularColor = Color3.Black();
      foamMat.diffuseTexture = foamTex;
      foamMat.useAlphaFromDiffuseTexture = true;
      foamMat.backFaceCulling = false;
      foamMat.disableDepthWrite = true;
      foamMat.alpha = 0.5;
      foam.hasVertexAlpha = true;
      foam.material = foamMat;
      foam.isPickable = false;
    }
  }

  // —— 植被与岩石模板 ——
  const trunkPine = pineTrunkTemplate(scene, M.bark);
  const canopyPine = pineCanopyTemplate(scene, M.needles);
  const rockTpl = rockTemplate(scene, M.rock);
  const bushTpl = bushTemplate(scene, M.needles);

  const grassATex = makeTex(scene, "grass-a", grassCanvas(5101, false), { alpha: true, clamp: true });
  const grassAMat = new StandardMaterial("grass-a-mat", scene);
  grassAMat.diffuseColor = new Color3(0.86, 0.9, 0.82);
  grassAMat.diffuseTexture = grassATex;
  grassAMat.useAlphaFromDiffuseTexture = true;
  grassAMat.transparencyMode = Material.MATERIAL_ALPHATEST;
  grassAMat.alphaCutOff = 0.38;
  grassAMat.backFaceCulling = false;
  grassAMat.specularColor = Color3.Black();
  grassAMat.ambientColor = new Color3(0.46, 0.48, 0.38);

  const grassBTex = makeTex(scene, "grass-b", grassCanvas(5207, true), { alpha: true, clamp: true });
  const grassBMat = new StandardMaterial("grass-b-mat", scene);
  grassBMat.diffuseColor = new Color3(0.9, 0.9, 0.84);
  grassBMat.diffuseTexture = grassBTex;
  grassBMat.useAlphaFromDiffuseTexture = true;
  grassBMat.transparencyMode = Material.MATERIAL_ALPHATEST;
  grassBMat.alphaCutOff = 0.38;
  grassBMat.backFaceCulling = false;
  grassBMat.specularColor = Color3.Black();
  grassBMat.ambientColor = new Color3(0.48, 0.46, 0.36);

  const flowerTex = makeTex(scene, "flowers", flowerCanvas(), { alpha: true, clamp: true });
  const flowerMat = new StandardMaterial("flower-mat", scene);
  flowerMat.diffuseColor = Color3.White();
  flowerMat.diffuseTexture = flowerTex;
  flowerMat.useAlphaFromDiffuseTexture = true;
  flowerMat.transparencyMode = Material.MATERIAL_ALPHATEST;
  flowerMat.alphaCutOff = 0.42;
  flowerMat.backFaceCulling = false;
  flowerMat.specularColor = Color3.Black();
  flowerMat.ambientColor = new Color3(0.45, 0.45, 0.4);

  // 引导风只作用于草/花材质；草卡加高加宽，让坡面连成片而不是零星几簇。
  bindWind(grassAMat, 1);
  bindWind(grassBMat, 0.85);
  bindWind(flowerMat, 0.7);
  // 松冠/灌木与草同风但幅小：背景树不再像静态贴片，摆动幅度约 5–8 cm。
  bindWind(M.needles, 0.3);
  const grassGreenTpl = cardTemplate(scene, "grass-green-tpl", grassAMat, 0.92, 0.72, 3);
  const grassDryTpl = cardTemplate(scene, "grass-dry-tpl", grassBMat, 0.84, 0.66, 3);
  const flowerTpl = cardTemplate(scene, "flower-tpl", flowerMat, 0.72, 0.6, 3);

  // —— 草丛/野花按 128 m 分块收集：一次遍历按档位密度取样并分桶 ——
  const chunkCells = chunkCount * chunkCount;
  const chunkIndex = (x: number, z: number) => {
    const cx = Math.min(chunkCount - 1, Math.max(0, Math.floor((x + WORLD_HALF) / CHUNK)));
    const cz = Math.min(chunkCount - 1, Math.max(0, Math.floor((z + WORLD_HALF) / CHUNK)));
    return cz * chunkCount + cx;
  };
  const grassFrac = clamp(initial.grass, 0, 1);
  const flowerFrac = clamp(initial.flowers, 0, 1);
  type Spot = { x: number; z: number; y: number; scale: number; rotation: number };
  type GrassSpot = Spot & { dry: boolean };
  const grassChunks: { green: GrassSpot[]; dry: GrassSpot[] }[] = Array.from({ length: chunkCells }, () => ({ green: [], dry: [] }));
  const flowerChunks: Spot[][] = Array.from({ length: chunkCells }, () => []);
  const grassRnd = rng(9091);
  {
    // 草丛：3.4 m 网格抖动取样，避开雪线以上、水面、陡坡、路心与寨子；密度随档位缩放。
    const GSTEP = 3.4;
    const GR = Math.floor((WORLD_HALF * 2) / GSTEP);
    for (let iz = 0; iz < GR; iz++) {
      for (let ix = 0; ix < GR; ix++) {
        const roll = hash2(ix, iz, 601);
        if (roll > 0.42 * grassFrac) continue;
        const x = -WORLD_HALF + (ix + 0.5 + (hash2(ix, iz, 603) - 0.5) * 0.8) * GSTEP;
        const z = -WORLD_HALF + (iz + 0.5 + (hash2(ix, iz, 605) - 0.5) * 0.8) * GSTEP;
        if (Math.abs(x) > WORLD_HALF - 4 || Math.abs(z) > WORLD_HALF - 4) continue;
        const h = heightAt(x, z);
        if (h > 97 || waterDepthAt(x, z) > 0) continue;
        if (slopeAt(x, z) > 0.74) continue;
        if (pathDistanceAt(x, z) < 1.35) continue;
        if (Math.hypot(x, z + 148) < 16.5) continue;
        if (Math.hypot(x - LAKE.x, z - LAKE.z) < 10) continue;
        const dry = hash2(ix, iz, 609) < 0.24;
        const spot: GrassSpot = { x, z, y: h - 0.03, scale: 0.72 + grassRnd() * 0.75, rotation: grassRnd() * Math.PI * 2, dry };
        const bucket = grassChunks[chunkIndex(x, z)];
        if (dry) bucket.dry.push(spot);
        else bucket.green.push(spot);
      }
    }
    // 野花：更稀，成小片簇生；低档每簇少开几朵。
    const perCell = Math.max(1, Math.round(4 * flowerFrac));
    const FSTEP = 8.4;
    const FR = Math.floor((WORLD_HALF * 2) / FSTEP);
    for (let iz = 0; iz < FR; iz++) {
      for (let ix = 0; ix < FR; ix++) {
        if (hash2(ix, iz, 631) > 0.13) continue;
        const cx = -WORLD_HALF + (ix + 0.5 + (hash2(ix, iz, 633) - 0.5) * 0.7) * FSTEP;
        const cz = -WORLD_HALF + (iz + 0.5 + (hash2(ix, iz, 635) - 0.5) * 0.7) * FSTEP;
        if (heightAt(cx, cz) > 94 || waterDepthAt(cx, cz) > 0) continue;
        if (slopeAt(cx, cz) > 0.66) continue;
        if (pathDistanceAt(cx, cz) < 1.9) continue;
        if (Math.hypot(cx, cz + 148) < 17) continue;
        for (let k = 0; k < perCell; k++) {
          const x = cx + (hash2(ix * 5 + k, iz, 641) - 0.5) * 2.8;
          const z = cz + (hash2(ix, iz * 3 + k, 643) - 0.5) * 2.8;
          if (waterDepthAt(x, z) > 0 || pathDistanceAt(x, z) < 1.5 || heightAt(x, z) > 96) continue;
          flowerChunks[chunkIndex(x, z)].push({ x, z, y: heightAt(x, z) - 0.02, scale: 0.72 + grassRnd() * 0.55, rotation: grassRnd() * Math.PI * 2 });
        }
      }
    }
    // 块内洗牌：运行中降档直接截短 thinInstanceCount，剩下的草在块内仍是均匀的。
    const shuffle = <T,>(arr: T[], seed: number) => {
      const r = rng(seed);
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1));
        const t = arr[i];
        arr[i] = arr[j];
        arr[j] = t;
      }
    };
    for (let i = 0; i < chunkCells; i++) {
      shuffle(grassChunks[i].green, 7001 + i);
      shuffle(grassChunks[i].dry, 7101 + i);
      shuffle(flowerChunks[i], 7201 + i);
    }
  }

  // 供运行中降档截短用的草/花网格清单（full = 建时的实例数）。
  const grassCards: { mesh: Mesh; full: number }[] = [];
  const flowerCards: { mesh: Mesh; full: number }[] = [];

  function plant(props: readonly Prop[]) {
    // 植被按 128 m 分块合并 thin instance：块少了 draw call 明显下降，视锥剔除仍然够用。
    // 松树/岩石/灌木一次遍历进桶，避免逐块扫全表。
    const propChunks: Prop[][] = Array.from({ length: chunkCells }, () => []);
    for (const p of props) propChunks[chunkIndex(p.x, p.z)].push(p);
    for (let cz = 0; cz < chunkCount; cz++) {
      for (let cx = 0; cx < chunkCount; cx++) {
        const idx = cz * chunkCount + cx;
        const subset = propChunks[idx];
        const pines = subset.filter((p) => p.kind === "pine");
        const rocks = subset.filter((p) => p.kind === "rock");
        const bushes = subset.filter((p) => p.kind === "bush");
        instances(scene, `pines-${cx}-${cz}`, pines, trunkPine);
        instances(scene, `canopies-${cx}-${cz}`, pines, canopyPine);
        instances(scene, `rocks-${cx}-${cz}`, rocks, rockTpl);
        instances(scene, `bushes-${cx}-${cz}`, bushes, bushTpl);
        // 草丛与野花（不投影，只接收阴影）。
        const g = grassChunks[idx];
        const gm = instances(scene, `grass-green-${cx}-${cz}`, g.green as unknown as Prop[], grassGreenTpl);
        const gd = instances(scene, `grass-dry-${cx}-${cz}`, g.dry as unknown as Prop[], grassDryTpl);
        const fm = instances(scene, `flowers-${cx}-${cz}`, flowerChunks[idx] as unknown as Prop[], flowerTpl);
        if (gm) {
          gm.receiveShadows = true;
          grassCards.push({ mesh: gm, full: g.green.length });
        }
        if (gd) {
          gd.receiveShadows = true;
          grassCards.push({ mesh: gd, full: g.dry.length });
        }
        if (fm) {
          fm.receiveShadows = true;
          flowerCards.push({ mesh: fm, full: flowerChunks[idx].length });
        }
      }
    }
    // 实例矩阵已经烘进 thin instance 缓冲，散布点对象（每株草/花一个）不必再留。
    for (const g of grassChunks) {
      g.green.length = 0;
      g.dry.length = 0;
    }
    for (const f of flowerChunks) f.length = 0;
    // 树/岩/草的 thin instance 不进级联阴影：数量大、阴影收益低，会把帧率砍半。
    // 建筑与人物才是需要投影的主体（由 render.ts 登记）。
  }

  // —— 后处理：ACES 色调映射 + 轻泛光 + FXAA + 轻微暗角 ——
  // 先把全场景色彩参数一次配齐，再以「自动构建关闭」模式建管线、prepare() 一次成瓶：
  // 逐项设置会反复触发 _buildPipeline / ImageProcessing 参数更新，冷启动时白白多编译 6 份着色器变体。
  // 低档不建管线（连 DITHER 在内的图像处理 define 都不进材质着色器）；
  // 中档只留 FXAA + 色调映射 + 暗角；高档再加泛光。
  const ip = scene.imageProcessingConfiguration;
  let pipeline: DefaultRenderingPipeline | null = null;
  let postLevel: PostLevel | "none" = "none";

  function resetImageProcessing() {
    ip.vignetteEnabled = false;
    ip.toneMappingEnabled = false;
    ip.contrast = 1;
    ip.exposure = 1;
    ip.colorCurvesEnabled = false;
    ip.colorGradingEnabled = false;
    ip.applyByPostProcess = false;
    ip.isEnabled = false;
  }

  function setPost(level: PostLevel) {
    if (level === "off") {
      if (pipeline) {
        pipeline.dispose();
        pipeline = null;
      }
      postLevel = "off";
      resetImageProcessing();
      return;
    }
    if (pipeline && postLevel === level) return;
    if (pipeline) {
      pipeline.dispose();
      pipeline = null;
    }
    ip.vignetteEnabled = true;
    ip.toneMappingEnabled = true;
    ip.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    ip.exposure = 1.18;
    ip.contrast = 1.12;
    ip.vignetteWeight = 1.15;
    ip.vignetteStretch = 0.35;
    ip.vignetteColor = new Color4(0.05, 0.07, 0.11, 0);
    ip.vignetteBlendMode = ImageProcessingConfiguration.VIGNETTEMODE_MULTIPLY;
    ip.isEnabled = true;
    const p = new DefaultRenderingPipeline("cg-pipeline", true, scene, [camera], false);
    p.fxaaEnabled = true;
    p.bloomEnabled = level === "full";
    if (level === "full") {
      p.bloomThreshold = 0.86;
      p.bloomWeight = 0.22;
      p.bloomKernel = 36;
      p.bloomScale = 0.42;
    }
    p.prepare();
    pipeline = p;
    postLevel = level;
  }
  setPost(initial.post);

  function applyQuality(config: QualityConfig) {
    setPost(config.post);
    if (config.shadows) {
      ensureShadows();
      scene.shadowsEnabled = true;
    } else {
      scene.shadowsEnabled = false;
    }
    const gRatio = grassFrac > 0 ? Math.min(1, config.grass / grassFrac) : 1;
    for (const c of grassCards) c.mesh.thinInstanceCount = Math.max(1, Math.floor(c.full * gRatio));
    const fRatio = flowerFrac > 0 ? Math.min(1, config.flowers / flowerFrac) : 1;
    for (const c of flowerCards) c.mesh.thinInstanceCount = Math.floor(c.full * fRatio);
  }

  scene.activeCamera = camera;

  // —— 每帧更新 ——
  const tmp = new Vector3();
  function update(_time: number, dt: number) {
    // 天空球与太阳光晕跟随相机。
    skyDome.position.copyFrom(camera.position);
    sunGlow.position.copyFrom(camera.position).addInPlace(sunToDir.scale(1000));
    if (dt > 0) {
      windClock += dt;
      // 云层缓慢漂移。
      cloudRoot.rotation.y += dt * 0.0022;
      // 水面：漫反射与法线朝相反方向缓慢流动，形成细碎波光。
      const map = waterMat.diffuseTexture as Texture | null;
      if (map) {
        waterMapOffsetBase.u += dt * 0.007;
        waterMapOffsetBase.v += dt * 0.0035;
        map.uOffset = waterMapOffsetBase.u;
        map.vOffset = waterMapOffsetBase.v;
      }
      const bump = waterMat.bumpTexture as Texture | null;
      if (bump) {
        bump.uOffset = -waterMapOffsetBase.u * 1.8;
        bump.vOffset = waterMapOffsetBase.v * 2.2;
      }
      if (foam && foam.material) {
        const ft = (foam.material as StandardMaterial).diffuseTexture as Texture | null;
        if (ft) {
          ft.uOffset = waterMapOffsetBase.u * 0.6;
          ft.vOffset = -waterMapOffsetBase.v * 0.45 + Math.sin(windClock * 0.9) * 0.02;
        }
      }
    }
    void tmp;
  }

  void water;
  void cloudMats;

  return { sun, update, addCasters, plant, applyQuality };
}
