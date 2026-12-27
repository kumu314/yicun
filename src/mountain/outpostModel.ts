// 建筑与营地的 CG 化建模（山顶寨 + 五个据点地标）。
//
// 只负责「看起来像什么」：所有碰撞、据点位置与清剿状态仍来自 outpost.ts / world.ts。
// 每座建筑都由真实的构造层拼出来：台基、木骨、泥墙、窗棂、门扇、椽子、茅草叠层、
// 脊木、望楼斜撑与栏杆、火堆三脚架。按材质合并成若干网格（outpost-op-<材质名>）。
// 旗幡/竖幅是少量独立动态网格，每帧在 update() 里更新；火苗与火星各合批成一张
// thin instance 平面（每帧重写实例矩阵，整座山只占 2 次绘制），烟柱仍是独立小平面
// （逐片透明度渐隐，需要单独可见性）。

import { Scene } from "@babylonjs/core/scene";
import { Vector3, Quaternion, Matrix } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { Part, makePartBatch, boxPart, cylPart, spherePart, torusPart, lathePart, rawPart } from "./parts.ts";
import { mark } from "./perf.ts";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { heightAt } from "./terrain.ts";
import type { Materials } from "./materials.ts";
import type { Outpost, Hut, Annex, Tower } from "./outpost.ts";

export type CampMark = Readonly<{ id: string; x: number; z: number }>;

export type Architecture = Readonly<{
  update(time: number, dt: number): void;
  /** WP4：清寨后把对应旗换成「义」；重复调用无副作用。 */
  setCleared(campId: string, cleared: boolean): void;
  /** WP3：寨门门板/门闩（仅寨门据点的 camps 批次有效；首次 enabled=true 时懒建，默认关时零开销）。 */
  setGate(enabled: boolean, open: boolean, barBroken: boolean): void;
  /** WP4：望楼灯单独熄灭（仅山顶寨批次有效，不影响火盆/院火）。 */
  setTowerLampOff(off: boolean): void;
  /** 投射阴影的静态网格（建筑合并体）。 */
  casters: Mesh[];
}>;

type Frame = Readonly<{ cx: number; cz: number; rot: number; cos: number; sin: number }>;

type Cloth = {
  mesh: Mesh;
  base: Float32Array;
  pos: Float32Array;
  nrm: Float32Array;
  indices: number[];
  segX: number;
  segY: number;
  w: number;
  h: number;
  phase: number;
  amp: number;
  mode: "hang" | "fly";
};

type Smoke = {
  mesh: Mesh;
  base: Vector3;
  phase: number;
  size: number;
  speed: number;
};

type EmberItem = {
  x: number;
  y: number;
  z: number;
  phase: number;
  size: number;
  speed: number;
};

type EmberBatch = {
  mesh: Mesh;
  data: Float32Array;
  items: EmberItem[];
};

const X_AXIS = new Vector3(1, 0, 0);
const Y_AXIS = new Vector3(0, 1, 0);

function scaleUV(part: Part, su: number, sv: number) {
  part.su = su;
  part.sv = sv;
}

function frame(cx: number, cz: number, rot: number): Frame {
  return { cx, cz, rot, cos: Math.cos(rot), sin: Math.sin(rot) };
}

function fl(f: Frame, lx: number, lz: number) {
  return { x: f.cx + f.cos * lx + f.sin * lz, z: f.cz - f.sin * lx + f.cos * lz };
}

/** 三角形山墙（XY 平面内，沿 Z 挤出 thickness）。 */
function triPrism(halfBase: number, height: number, thickness: number): Part {
  const t = thickness / 2;
  const positions = [
    -halfBase, 0, -t, halfBase, 0, -t, 0, height, -t,
    -halfBase, 0, t, halfBase, 0, t, 0, height, t,
  ];
  const uvs = [
    0, 0, 1, 0, 0.5, 1,
    0, 0, 1, 0, 0.5, 1,
  ];
  const indices = [
    3, 4, 5, 0, 2, 1,
    0, 1, 4, 0, 4, 3,
    1, 2, 5, 1, 5, 4,
    0, 5, 2, 0, 3, 5,
  ];
  return rawPart(positions, uvs, indices);
}

/** 朝 +z 的竖直匾额面片（UV 正向，字不镜像）。 */
function plaqueQuad(w: number, h: number, mat: StandardMaterial): Part {
  const hw = w / 2;
  const hh = h / 2;
  const part = rawPart(
    [-hw, -hh, 0, hw, -hh, 0, -hw, hh, 0, hw, hh, 0],
    [0, 0, 1, 0, 0, 1, 1, 1],
    [0, 1, 2, 1, 3, 2],
    [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
  );
  part.material = mat;
  return part;
}

// 布料/烟柱的网格编号跨多次 createArchitecture 调用保持唯一（山顶寨与据点分开懒建）。
let dynamicSeq = 0;

export type ArchitecturePart = "summit" | "camps";

export function createArchitecture(
  scene: Scene,
  M: Materials,
  camps: readonly CampMark[],
  outpost: Outpost,
  scope: ArchitecturePart = "summit",
): Architecture {
  const B = makePartBatch(scene);
  const cloths: Cloth[] = [];
  const smokes: Smoke[] = [];
  const flameItems: EmberItem[] = [];
  const sparkItems: EmberItem[] = [];
  const lights: { light: PointLight; base: number; phase: number; speed: number; lamp?: boolean }[] = [];
  const casters: Mesh[] = [];
  const flagRefs = new Map<string, { mesh: Mesh; mat: StandardMaterial }[]>();
  const clearedState = new Map<string, boolean>();
  const ownCampId = scope === "summit" ? outpost.id : camps[0]?.id;
  let partCleared = false;
  // WP4：望楼灯单独熄灭（灯笼网格 + lamp 标记的点光）。
  const towerLampMeshes: Mesh[] = [];
  let towerLampOff = false;
  // WP3：寨门动态门板/门闩（只在 siege 打开后首次 setGate(true) 时懒建；默认关时没有额外网格）。
  let gateSpec: { gx: number; gz: number; floor: number; top: number; postX: number } | null = null;
  let gateRig: { left: TransformNode; right: TransformNode; bar: TransformNode; meshes: Mesh[]; barBaseY: number; barBaseZ: number } | null = null;
  let gateEnabled = false;
  let gateOpen = false;
  let gateBarBroken = false;
  let gateOpenT = 0;
  let gateBarFallT = 0;
  let gateBannerMeshes: Mesh[] = [];
  let gateBannerMat: StandardMaterial | null = null;
  let gateBannerClearedMat: StandardMaterial | null = null;

  // —— 通用摆放 ——
  function place(mesh: Part, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
    mesh.position.set(x, y, z);
    if (rx || ry || rz) mesh.rotationQuaternion = Quaternion.RotationYawPitchRoll(ry, rx, rz);
  }

  function putF(mesh: Part, f: Frame, lx: number, ly: number, lz: number, rx = 0, ry = 0, rz = 0) {
    const p = fl(f, lx, lz);
    mesh.position.set(p.x, ly, p.z);
    const qp = Quaternion.RotationYawPitchRoll(f.rot, 0, 0);
    const ql = Quaternion.RotationYawPitchRoll(ry, rx, rz);
    mesh.rotationQuaternion = qp.multiply(ql);
  }

  function box(w: number, h: number, d: number, uvm = 1.6) {
    const m = boxPart(w, h, d);
    scaleUV(m, Math.max(0.15, w / uvm), Math.max(0.15, h / uvm));
    return m;
  }
  function boxAt(mat: StandardMaterial, w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, uvm = 1.6) {
    const m = box(w, h, d, uvm);
    place(m, x, y, z, rx, ry, rz);
    return B.keep(mat, m);
  }
  function boxF(mat: StandardMaterial, f: Frame, w: number, h: number, d: number, lx: number, ly: number, lz: number, rx = 0, ry = 0, rz = 0, uvm = 1.6) {
    const m = box(w, h, d, uvm);
    putF(m, f, lx, ly, lz, rx, ry, rz);
    return B.keep(mat, m);
  }
  function cylAt(mat: StandardMaterial, dTop: number, dBot: number, h: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, tess = 10, uvm = 1.4) {
    const m = cylPart(h, dTop, dBot, tess);
    scaleUV(m, Math.max(0.15, (Math.PI * ((dTop + dBot) / 2)) / uvm), Math.max(0.15, h / uvm));
    place(m, x, y, z, rx, ry, rz);
    return B.keep(mat, m);
  }
  function cylF(mat: StandardMaterial, f: Frame, dTop: number, dBot: number, h: number, lx: number, ly: number, lz: number, rx = 0, ry = 0, rz = 0, tess = 10, uvm = 1.4) {
    const m = cylPart(h, dTop, dBot, tess);
    scaleUV(m, Math.max(0.15, (Math.PI * ((dTop + dBot) / 2)) / uvm), Math.max(0.15, h / uvm));
    putF(m, f, lx, ly, lz, rx, ry, rz);
    return B.keep(mat, m);
  }
  function sphereAt(mat: StandardMaterial, dx: number, dy: number, dz: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, seg = 8) {
    const m = spherePart(dx, dy, dz, seg);
    scaleUV(m, 1.5, 1.2);
    place(m, x, y, z, rx, ry, rz);
    return B.keep(mat, m);
  }
  function sphereF(mat: StandardMaterial, f: Frame, dx: number, dy: number, dz: number, lx: number, ly: number, lz: number, rx = 0, ry = 0, rz = 0, seg = 8) {
    const m = spherePart(dx, dy, dz, seg);
    scaleUV(m, 1.5, 1.2);
    putF(m, f, lx, ly, lz, rx, ry, rz);
    return B.keep(mat, m);
  }
  function torusAt(mat: StandardMaterial, diameter: number, thickness: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, tess = 10) {
    const m = torusPart(diameter, thickness, tess);
    place(m, x, y, z, rx, ry, rz);
    return B.keep(mat, m);
  }
  function torusF(mat: StandardMaterial, f: Frame, diameter: number, thickness: number, lx: number, ly: number, lz: number, rx = 0, ry = 0, rz = 0, tess = 10) {
    const m = torusPart(diameter, thickness, tess);
    putF(m, f, lx, ly, lz, rx, ry, rz);
    return B.keep(mat, m);
  }
  /** 两点之间的一根方木/圆木段（自动按长度缩放木纹 UV）。 */
  function beam(mat: StandardMaterial, ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, d: number, uvm = 1.6) {
    const A = new Vector3(ax, ay, az);
    const C = new Vector3(bx, by, bz);
    const dir = C.subtract(A);
    const len = dir.length();
    if (len < 1e-4) return null;
    dir.scaleInPlace(1 / len);
    const m = box(len, w, d, uvm);
    m.position.copyFrom(A).addInPlace(C).scaleInPlace(0.5);
    const q = new Quaternion();
    if (dir.x < -0.9995) Quaternion.RotationYawPitchRollToRef(Math.PI, 0, 0, q);
    else if (dir.x > 0.9995) q.set(0, 0, 0, 1);
    else Quaternion.FromUnitVectorsToRef(X_AXIS, dir, q);
    m.rotationQuaternion = q;
    return B.keep(mat, m);
  }
  function beamF(mat: StandardMaterial, f: Frame, ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, d: number, uvm = 1.6) {
    const A = fl(f, ax, az);
    const C = fl(f, bx, bz);
    return beam(mat, A.x, ay, A.z, C.x, by, C.z, w, d, uvm);
  }

  // —— 动态元素 ——
  function addCloth(
    mat: StandardMaterial, w: number, h: number, mode: "hang" | "fly",
    x: number, y: number, z: number, yaw: number, phase = 0, amp = 0.11,
    segX = 8, segY = 4,
  ) {
    const base = new Float32Array((segX + 1) * (segY + 1) * 3);
    const uvs: number[] = [];
    for (let iy = 0; iy <= segY; iy++) {
      for (let ix = 0; ix <= segX; ix++) {
        const u = ix / segX;
        const v = iy / segY;
        const i = (iy * (segX + 1) + ix) * 3;
        base[i] = mode === "fly" ? u * w : (u - 0.5) * w;
        base[i + 1] = -v * h;
        base[i + 2] = 0;
        uvs.push(u, 1 - v);
      }
    }
    const indices: number[] = [];
    for (let iy = 0; iy < segY; iy++) {
      for (let ix = 0; ix < segX; ix++) {
        const a = iy * (segX + 1) + ix;
        const b = a + 1;
        const c = a + segX + 1;
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }
    const nrm = new Float32Array(base.length);
    VertexData.ComputeNormals(base, indices, nrm);
    const mesh = new Mesh(`cloth-${dynamicSeq++}`, scene);
    const data = new VertexData();
    data.positions = Array.from(base);
    data.indices = indices;
    data.normals = Array.from(nrm);
    data.uvs = uvs;
    data.applyToMesh(mesh, true);
    mesh.material = mat;
    mesh.position.set(x, y, z);
    mesh.rotationQuaternion = Quaternion.RotationYawPitchRoll(yaw, 0, 0);
    mesh.isPickable = false;
    cloths.push({ mesh, base, pos: base.slice(), nrm, indices, segX, segY, w, h, phase, amp, mode });
    return mesh;
  }

  function addBillboard(mat: StandardMaterial, kind: "flame" | "spark" | "smoke", size: number, x: number, y: number, z: number, phase: number, speed: number) {
    if (kind === "flame") {
      flameItems.push({ x, y, z, phase, size, speed });
      return null;
    }
    if (kind === "spark") {
      sparkItems.push({ x, y, z, phase, size, speed });
      return null;
    }
    const mesh = CreatePlane(`ember-${dynamicSeq++}`, { width: 1, height: 1, sideOrientation: Mesh.DOUBLESIDE }, scene);
    mesh.material = mat;
    mesh.position.set(x, y, z);
    mesh.billboardMode = Mesh.BILLBOARDMODE_Y;
    mesh.isPickable = false;
    mesh.scaling.set(size, size, size);
    mesh.visibility = 0;
    smokes.push({ mesh, base: new Vector3(x, y, z), phase, size, speed });
    return mesh;
  }

  // 火苗与火星各合批成一张 thin instance 平面：逐帧重写实例矩阵（绕 Y 轴朝向相机），
  // 整座山从几十个独立小平面降到 2 个网格。烟柱要逐片改透明度，仍保留独立网格。
  function makeEmberBatch(name: string, mat: StandardMaterial, items: EmberItem[]): EmberBatch | null {
    if (!items.length) return null;
    const mesh = CreatePlane(name, { width: 1, height: 1, sideOrientation: Mesh.DOUBLESIDE }, scene);
    mesh.material = mat;
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.doNotSyncBoundingInfo = true;
    const data = new Float32Array(items.length * 16);
    mesh.thinInstanceSetBuffer("matrix", data, 16, false);
    return { mesh, data, items };
  }

  function addCampfire(cx: number, cy: number, cz: number, scale = 1) {
    const rng = (() => {
      let s = Math.round(cx * 73 + cz * 131) >>> 0 || 7;
      return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 4294967296;
      };
    })();
    // 石圈：大小不一、略带倾角的卵石。
    for (let k = 0; k < 11; k++) {
      const a = (k / 11) * Math.PI * 2 + rng() * 0.14;
      const rad = (0.68 + rng() * 0.1) * scale;
      const x = cx + Math.cos(a) * rad;
      const z = cz + Math.sin(a) * rad;
      const sx = Math.atan2(heightAt(x + 0.4, z) - heightAt(x - 0.4, z), 0.8);
      const sz = Math.atan2(heightAt(x, z - 0.4) - heightAt(x, z + 0.4), 0.8);
      sphereAt(M.stone, 0.38 * scale * (0.8 + rng() * 0.5), 0.26 * scale, 0.34 * scale * (0.8 + rng() * 0.5), x, heightAt(x, z) + 0.12 * scale, z, sx * 0.5, rng() * 3, sz * 0.5 + (rng() - 0.5) * 0.3, 6);
    }
    // 灰烬与炭床。
    const ash = CreatePlane("ash-bed", { width: 1.25 * scale, height: 1.25 * scale, sideOrientation: Mesh.DOUBLESIDE }, scene);
    ash.material = M.ash;
    ash.rotation.x = Math.PI / 2;
    ash.position.set(cx, cy + 0.05, cz);
    ash.isPickable = false;
    // 交叉炭柴。
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 + 0.3;
      const len = (0.85 + rng() * 0.25) * scale;
      const tilt = 0.62 + rng() * 0.2;
      const ox = Math.cos(a) * 0.2 * scale;
      const oz = Math.sin(a) * 0.2 * scale;
      const log = cylPart(len, 0.1 * scale, 0.15 * scale, 7);
      scaleUV(log, 1.4, len / 1.0);
      place(log, cx + ox, cy + 0.28 * scale, cz + oz, Math.sin(a) * tilt, rng() * 3, -Math.cos(a) * tilt);
      B.keep(k % 2 === 0 ? M.timber : M.bark, log);
    }
    for (let k = 0; k < 4; k++) {
      const a = rng() * Math.PI * 2;
      sphereAt(M.ember, 0.14 * scale, 0.1 * scale, 0.14 * scale, cx + Math.cos(a) * 0.2 * scale, cy + 0.16 * scale, cz + Math.sin(a) * 0.2 * scale, 0, rng() * 3, 0, 6);
    }
    // 火苗、火星、烟柱。
    for (let k = 0; k < 5; k++) {
      const a = rng() * Math.PI * 2;
      const rad = rng() * 0.16 * scale;
      addBillboard(M.flame, "flame", (0.6 + rng() * 0.5) * scale, cx + Math.cos(a) * rad, cy + (0.62 + rng() * 0.2) * scale, cz + Math.sin(a) * rad, rng() * 6.28, 0.85 + rng() * 0.5);
    }
    for (let k = 0; k < 12; k++) {
      const a = rng() * Math.PI * 2;
      addBillboard(M.spark, "spark", 0.06 * scale, cx + Math.cos(a) * 0.15 * scale, cy + 0.55 * scale, cz + Math.sin(a) * 0.15 * scale, rng(), 0.35 + rng() * 0.3);
    }
    for (let k = 0; k < 6; k++) {
      addBillboard(M.smoke, "smoke", (0.9 + rng() * 0.7) * scale, cx, cy + 1.15 * scale, cz, rng(), 0.12 + rng() * 0.08);
    }
  }

  function addCampfireFlamesOnly(x: number, y: number, z: number, scale: number) {
    for (let k = 0; k < 3; k++) {
      addBillboard(M.flame, "flame", (0.55 + k * 0.12) * scale, x + (k - 1) * 0.12 * scale, y + (0.32 + k * 0.06) * scale, z + ((k * 7) % 3 - 1) * 0.08 * scale, k * 2.1 + x * 0.13, 0.9 + k * 0.15);
    }
    addBillboard(M.smoke, "smoke", 1.0 * scale, x, y + 0.7 * scale, z, x * 0.07 + z * 0.11, 0.16);
    addBillboard(M.smoke, "smoke", 1.2 * scale, x, y + 0.7 * scale, z, x * 0.09 + z * 0.07 + 0.5, 0.14);
    for (let k = 0; k < 6; k++) {
      addBillboard(M.spark, "spark", 0.055 * scale, x, y + 0.45 * scale, z, k / 6 + x * 0.05, 0.4 + (k % 3) * 0.1);
    }
  }

  // ══════════════════════════════════════════════════════════════
  // 一、山顶寨
  // ══════════════════════════════════════════════════════════════
  const o = outpost;
  if (scope === "summit") {
  const gatePost = o.radius * Math.sin(o.gateHalf + 0.02);
  const baseL = heightAt(o.x - gatePost, o.gateZ);
  const baseR = heightAt(o.x + gatePost, o.gateZ);
  const gateBase = Math.max(baseL, baseR);
  const gateTop = gateBase + 5.15;

  // 1) 寨墙：原木 + 削尖新木 + 绳箍 + 内侧横栏/斜撑。
  {
    const n = o.stakes.length;
    for (let i = 0; i < n; i++) {
      const s = o.stakes[i];
      const cl = Math.cos(s.lean);
      const sl = Math.sin(s.lean);
      const cx = s.x + sl * (s.h / 2);
      const cy = s.base + cl * (s.h / 2) - 0.05;
      // 圆木：八棱、下粗上细，带轻微倾斜。
      const log = cylPart(s.h, 0.17, 0.25, 8);
      scaleUV(log, 1.2, s.h / 1.3);
      place(log, cx, cy, s.z, 0, s.rot, s.lean);
      B.keep(M.bark, log);
      // 削尖的浅色新木尖。
      const topX = s.x - sl * s.h;
      const topY = s.base + cl * s.h - 0.05;
      const tip = cylPart(0.4, 0.015, 0.2, 8);
      scaleUV(tip, 0.8, 0.6);
      place(tip, topX - sl * 0.17, topY + cl * 0.17, s.z, 0, s.rot, s.lean);
      B.keep(M.pale, tip);
      // 两道麻绳箍。
      for (const frac of [0.34, 0.72]) {
        const ring = torusPart(0.24 - frac * 0.03, 0.038, 8);
        place(ring, s.x - sl * s.h * frac * 1.02, s.base + cl * s.h * frac, s.z, 0, 0, s.lean);
        B.keep(M.rope, ring);
      }
    }
    // 内侧横栏与斜撑。
    const inward = (s: (typeof o.stakes)[number], k: number) => {
      const len = Math.hypot(s.x - o.x, s.z - o.z) || 1;
      return [s.x - ((s.x - o.x) / len) * k, s.z - ((s.z - o.z) / len) * k] as const;
    };
    for (let i = 0; i < n - 1; i++) {
      const a = o.stakes[i];
      const b = o.stakes[i + 1];
      const [ax, az] = inward(a, 0.15);
      const [bx, bz] = inward(b, 0.15);
      for (const hOff of [1.0, 1.72]) {
        if ((i + (hOff > 1.2 ? 1 : 0)) % 9 === 4) continue; // 留几处缺口，像修补过的旧寨墙
        beam(M.timber, ax, a.base + hOff, az, bx, b.base + hOff, bz, 0.085, 0.07);
      }
      if (i % 8 === 2 && i + 6 < n) {
        const c = o.stakes[i + 6];
        const [cx2, cz2] = inward(c, 0.28);
        const [ax2, az2] = inward(a, 0.28);
        beam(M.pale, ax2, a.base + 0.35, az2, cx2, c.base + 1.9, cz2, 0.09, 0.08);
      }
    }
    // 寨门两侧的加厚斜撑。
    for (const side of [-1, 1]) {
      const a = o.stakes[side < 0 ? n - 1 : 0];
      const dx = o.x - a.x;
      const dz = o.z - a.z;
      const len = Math.hypot(dx, dz) || 1;
      const bx = a.x - (dx / len) * 2.4;
      const bz = a.z - (dz / len) * 2.4;
      beam(M.bark, a.x, a.base + 0.3, a.z, bx, a.base + 2.75, bz, 0.16, 0.14);
    }
  }

  // 1b) 内寨木栅：细一圈、密一圈，南面留内门。
  {
    const n = o.innerStakes.length;
    for (const s of o.innerStakes) {
      const h = s.h;
      const cx = s.x + Math.sin(s.lean) * (h / 2);
      const cy = s.base + Math.cos(s.lean) * (h / 2) - 0.05;
      const log = cylPart(h, 0.14, 0.2, 8);
      scaleUV(log, 1.0, h / 1.2);
      place(log, cx, cy, s.z, 0, s.rot, s.lean);
      B.keep(M.bark, log);
      const tipY = s.base + Math.cos(s.lean) * h - 0.05;
      const tip = cylPart(0.3, 0.012, 0.16, 8);
      place(tip, s.x - Math.sin(s.lean) * (h + 0.13), tipY + 0.12, s.z, 0, s.rot, s.lean);
      B.keep(M.pale, tip);
      for (const frac of [0.38, 0.76]) {
        const ring = torusPart(0.2, 0.03, 8);
        place(ring, s.x - Math.sin(s.lean) * h * frac, s.base + Math.cos(s.lean) * h * frac, s.z, 0, 0, s.lean);
        B.keep(M.rope, ring);
      }
    }
    for (let i = 0; i < n - 1; i++) {
      const a = o.innerStakes[i];
      const b = o.innerStakes[i + 1];
      const inward = (p: (typeof o.innerStakes)[number]) => {
        const len = Math.hypot(p.x - o.x, p.z - o.z) || 1;
        return [p.x - ((p.x - o.x) / len) * 0.14, p.z - ((p.z - o.z) / len) * 0.14] as const;
      };
      const [ax, az] = inward(a);
      const [bx, bz] = inward(b);
      if (i % 7 !== 4) beam(M.timber, ax, a.base + 0.92, az, bx, b.base + 0.92, bz, 0.07, 0.06);
      if (i % 11 === 3 && i + 5 < n) {
        const c = o.innerStakes[i + 5];
        const [cx2, cz2] = inward(c);
        beam(M.pale, ax, a.base + 0.3, az, cx2, c.base + 1.45, cz2, 0.075, 0.07);
      }
    }
  }

  mark("arch-walls");
  // 2) 寨门：石础大柱、三层横梁、翘角茅顶、匾额、门扇、竖幅、灯笼。
  {
    for (const side of [-1, 1]) {
      const px = o.x + side * gatePost;
      const base = side < 0 ? baseL : baseR;
      const postH = gateTop + 0.65 - base;
      // 石柱础。
      cylAt(M.stone, 1.0, 1.18, 0.5, px, base + 0.2, o.gateZ, 0, 0, 0, 12, 1.2);
      boxAt(M.stone, 1.25, 0.16, 1.25, px, base + 0.48, o.gateZ, 0, side * 0.06, 0, 1.2);
      // 大圆木柱。
      const post = cylPart(postH, 0.42, 0.54, 12);
      scaleUV(post, (Math.PI * 0.48) / 1.2, postH / 1.3);
      place(post, px, base + postH / 2, o.gateZ);
      B.keep(M.bark, post);
      // 铁箍与绳箍。
      for (const [hy, mat, dia, th] of [
        [1.15, M.rope, 0.57, 0.075],
        [2.45, M.rope, 0.56, 0.075],
        [3.55, M.iron, 0.54, 0.065],
        [gateTop - 0.35, M.iron, 0.5, 0.07],
      ] as const) {
        const ring = torusPart(dia, th, 14);
        place(ring, px, base + hy, o.gateZ);
        B.keep(mat, ring);
      }
    }
    // 三层横梁：下枋、主梁、上梁。
    const span = gatePost * 2;
    boxAt(M.timber, span + 0.9, 0.26, 0.34, o.x, gateTop - 0.75, o.gateZ, 0, 0, 0, 1.8);
    boxAt(M.timber, span + 1.5, 0.44, 0.48, o.x, gateTop + 0.15, o.gateZ, 0, 0, 0, 1.8);
    boxAt(M.bark, span + 2.6, 0.3, 0.4, o.x, gateTop + 1.02, o.gateZ, 0, 0, 0, 1.8);
    // 上梁翘头。
    for (const side of [-1, 1]) {
      boxAt(M.timber, 1.15, 0.26, 0.36, o.x + side * (span / 2 + 1.55), gateTop + 1.2, o.gateZ, 0, 0, side * 0.42, 1.6);
      // 斗拱：柱头三层垫木。
      for (let k = 0; k < 3; k++) {
        boxAt(M.pale, 0.34 + k * 0.26, 0.15, 0.42, o.x + side * gatePost, gateTop + 0.47 + k * 0.17, o.gateZ, 0, 0, 0, 1.4);
      }
      // 雀替斜撑。
      beam(M.pale, o.x + side * gatePost, gateTop + 0.36, o.gateZ, o.x + side * (gatePost - 0.95), gateTop + 0.15, o.gateZ, 0.14, 0.16);
    }
    // 门楼茅顶：两坡两段、翘角、椽子、脊木。
    const roofHalfW = gatePost + 1.75;
    const ridgeY = gateTop + 2.15;
    for (const sz of [-1, 1] as const) {
      for (let row = 0; row < 2; row++) {
        const depth = row === 0 ? 0.92 : 1.05;
        const tMid = row === 0 ? 0.38 : 1.16;
        const tilt = sz * (0.46 + row * 0.1);
        boxAt(M.tile, roofHalfW * 2, 0.2, depth, o.x, ridgeY - tMid * Math.tan(0.5) - 0.08 * row, o.gateZ + sz * tMid, tilt, 0, 0, 1.5);
      }
      // 椽子。
      for (let k = -3; k <= 3; k++) {
        const rx = o.x + k * (gatePost / 2.1);
        beam(M.pale, rx, ridgeY - 0.02, o.gateZ + sz * 0.08, rx, ridgeY - 1.95, o.gateZ + sz * 1.82, 0.075, 0.09);
      }
      // 檐口瓦当与滴水：一排圆瓦头压住板瓦边。
      for (let k = 0; k < 17; k++) {
        const fx = o.x - roofHalfW + 0.3 + (k / 16) * (roofHalfW * 2 - 0.6);
        cylAt(M.tile, 0.15, 0.15, 0.08, fx, ridgeY - 2.0, o.gateZ + sz * 1.86, Math.PI / 2, 0, 0, 7, 1.0);
        boxAt(M.iron, 0.05, 0.13, 0.05, fx, ridgeY - 2.12, o.gateZ + sz * 1.86, 0, 0, 0, 1.0);
      }
    }
    // 瓦脊 + 两端翘起。
    const ridge = cylPart(roofHalfW * 2 + 0.3, 0.34, 0.34, 8);
    place(ridge, o.x, ridgeY + 0.06, o.gateZ, 0, 0, Math.PI / 2);
    B.keep(M.tile, ridge);
    for (const side of [-1, 1]) {
      beam(M.pale, o.x + side * (roofHalfW - 0.3), ridgeY + 0.18, o.gateZ, o.x + side * (roofHalfW + 0.55), ridgeY + 0.5, o.gateZ, 0.13, 0.15);
      boxAt(M.tile, 0.5, 0.28, 1.25, o.x + side * (roofHalfW - 0.05), ridgeY - 0.85, o.gateZ, 0, 0, side * 0.35, 1.4);
    }
    // 匾额：木托 + 金框 + 字面。
    boxAt(M.timber, 2.3, 0.86, 0.12, o.x, gateTop + 0.47, o.gateZ + 0.29, 0, 0, 0, 1.4);
    const plaque = plaqueQuad(2.06, 0.74, M.plaque);
    plaque.position.set(o.x, gateTop + 0.47, o.gateZ + 0.36);
    B.keep(M.plaque, plaque);
    // 门扇：向寨内半开，每扇五块竖板 + 铁箍 + 门环 + 斜撑。
    const doorW = gatePost - 0.62;
    const doorH = gateTop - 0.65 - Math.min(baseL, baseR);
    for (const side of [-1, 1] as const) {
      const hingeX = o.x + side * (gatePost - 0.3);
      const dz = -0.93;
      const dx = -side * 0.37;
      const yaw = Math.atan2(-dz, dx);
      const f = frame(hingeX, o.gateZ, yaw);
      const hingeBase = heightAt(hingeX, o.gateZ);
      const y0 = hingeBase + 0.05;
      const boards = 5;
      for (let k = 0; k < boards; k++) {
        const bw = doorW / boards;
        const lx = (k + 0.5) * bw;
        boxF(M.planks, f, bw * 0.94, doorH * (0.97 + ((k * 7) % 5) * 0.006), 0.09, lx, y0 + doorH / 2, 0, 0, 0, 0, 1.3);
      }
      for (const frac of [0.16, 0.5, 0.84]) {
        boxF(M.iron, f, doorW * 0.97, 0.09, 0.125, doorW / 2, y0 + doorH * frac, 0, 0, 0, 0, 1.0);
      }
      // 斜撑与铁钉。
      beamF(M.timber, f, 0.12, y0 + 0.25, 0.075, doorW - 0.12, y0 + doorH * 0.55, 0.075, 0.07, 0.05);
      for (const frac of [0.16, 0.5, 0.84]) {
        for (let k = 0; k < 5; k++) {
          const lx = ((k + 0.5) / 5) * doorW;
          const p = fl(f, lx, 0.09);
          sphereAt(M.iron, 0.06, 0.06, 0.06, p.x, y0 + doorH * frac, p.z, 0, 0, 0, 5);
        }
      }
      // 门环。
      const ringPos = fl(f, doorW * 0.78, 0.11);
      torusAt(M.iron, 0.22, 0.035, ringPos.x, y0 + doorH * 0.44, ringPos.z, Math.PI / 2, yaw, 0, 10);
    }
    // 门槛石与门道石板。
    boxAt(M.stone, span - 0.5, 0.1, 0.5, o.x, gateBase + 0.02, o.gateZ + 0.28, 0, 0, 0, 1.2);
    boxAt(M.stone, span - 0.9, 0.08, 0.9, o.x, gateBase + 0.01, o.gateZ + 0.95, 0, 0, 0, 1.2);

    // 寨门竖幅（两面，挂在门楼两侧、柱子外）。
    const bannerMat = M.banner("summit-gate", "#8c1f1a", "#e0b64e", "寨", "mountain", 256, 448);
    const summitGateFlags: { mesh: Mesh; mat: StandardMaterial }[] = [];
    for (const side of [-1, 1]) {
      const bx = o.x + side * (gatePost + 1.15);
      boxAt(M.pale, 0.9, 0.07, 0.07, bx, gateTop + 0.86, o.gateZ + 0.3);
      summitGateFlags.push({ mesh: addCloth(bannerMat, 0.82, 2.15, "hang", bx, gateTop + 0.84, o.gateZ + 0.31, 0, side * 1.7 + 0.4, 0.09, 6, 5), mat: bannerMat });
      // 底部流苏。
      for (let k = 0; k < 4; k++) {
        boxAt(M.gold, 0.035, 0.16, 0.035, bx - 0.3 + k * 0.2, gateTop - 1.42, o.gateZ + 0.32, 0, 0, (k - 1.5) * 0.08, 1.0);
      }
    }
    flagRefs.set("summit-gate", summitGateFlags);

    // 门楼灯笼（中央一盏，自带暖光）。
    const lx = o.x + 1.4;
    const ly = gateTop - 0.55;
    cylAt(M.rope, 0.03, 0.03, 0.55, lx, ly - 0.28, o.gateZ + 0.5, 0, 0, 0, 5);
    const lamp = spherePart(0.36, 0.44, 0.36, 10);
    scaleUV(lamp, 1, 1);
    place(lamp, lx, ly - 0.72, o.gateZ + 0.5);
    B.keep(M.paper, lamp);
    cylAt(M.timber, 0.16, 0.16, 0.05, lx, ly - 0.95, o.gateZ + 0.5, 0, 0, 0, 8);
    cylAt(M.timber, 0.2, 0.14, 0.06, lx, ly - 0.5, o.gateZ + 0.5, 0, 0, 0, 8);
    const gateLight = new PointLight("gate-light", new Vector3(lx, ly - 0.7, o.gateZ + 0.7), scene);
    gateLight.diffuse = Color3.FromHexString("#ffb25c");
    gateLight.specular = Color3.FromHexString("#ffcf8a");
    gateLight.range = 14;
    lights.push({ light: gateLight, base: 1.35, phase: 1.3, speed: 5.3 });
  }

  // 2b) 内门：较矮的木门楼，把外院与内寨分开。
  {
    const iz = o.z + o.innerRadius;
    const ip = o.innerRadius * Math.sin(o.innerGateHalf + 0.02);
    const il = heightAt(o.x - ip, iz);
    const ir = heightAt(o.x + ip, iz);
    const ibase = Math.max(il, ir);
    const itop = ibase + 3.5;
    for (const side of [-1, 1]) {
      const px = o.x + side * ip;
      const base = side < 0 ? il : ir;
      cylAt(M.stone, 0.74, 0.88, 0.42, px, base + 0.18, iz, 0, 0, 0, 10, 1.1);
      const h = itop + 0.4 - base;
      const post = cylPart(h, 0.34, 0.44, 10);
      place(post, px, base + h / 2, iz);
      B.keep(M.bark, post);
      for (const hy of [1.1, 2.2]) {
        const ring = torusPart(0.46, 0.055, 10);
        place(ring, px, base + hy, iz);
        B.keep(M.rope, ring);
      }
    }
    boxAt(M.timber, ip * 2 + 0.8, 0.3, 0.34, o.x, itop - 0.45, iz, 0, 0, 0, 1.6);
    boxAt(M.bark, ip * 2 + 1.5, 0.24, 0.3, o.x, itop + 0.12, iz, 0, 0, 0, 1.6);
    const iRoofHalf = ip + 1.2;
    for (const sz of [-1, 1] as const) {
      boxAt(M.tile, iRoofHalf * 2, 0.18, 1.1, o.x, itop + 0.62, iz + sz * 0.58, sz * 0.46, 0, 0, 1.4);
      for (let k = -3; k <= 3; k++) {
        const rx = o.x + k * (ip / 2.1);
        beam(M.pale, rx, itop + 0.9, iz + sz * 0.05, rx, itop - 0.2, iz + sz * 1.15, 0.06, 0.075);
        for (let j = 0; j < 3; j++) {
          const fx = o.x - iRoofHalf + 0.5 + ((k + 3) * 3 + j) * ((iRoofHalf * 2 - 1) / 21);
          cylAt(M.tile, 0.13, 0.13, 0.07, fx, itop + 0.35, iz + sz * 1.1, Math.PI / 2, 0, 0, 6, 1.0);
        }
      }
    }
    const ridge = cylPart(iRoofHalf * 2 + 0.3, 0.24, 0.24, 8);
    place(ridge, o.x, itop + 0.92, iz, 0, 0, Math.PI / 2);
    B.keep(M.tile, ridge);
    const innerFlag = M.banner("summit-inner-gate", "#8c1f1a", "#e0b64e", "义", "flame", 256, 320);
    addCloth(innerFlag, 0.78, 1.5, "hang", o.x, itop + 1.3, iz + 0.22, 0, 1.3, 0.07, 5, 4);
    boxAt(M.stone, ip * 2 - 0.5, 0.08, 0.5, o.x, ibase + 0.01, iz + 0.2, 0, 0, 0, 1.2);
  }

  mark("arch-gate");
  // 3) 三间茅屋。
  function buildHut(h: Hut, idx: number) {
    const f = frame(h.x, h.z, h.rot);
    const { w, d, wallH, padTop, padBase } = h;
    const wallTop = padTop + wallH;
    const padH = padTop - padBase;

    // 台基：毛石墙 + 压顶石，四角再塞几块半埋的石头。
    boxF(M.stone, f, w + 0.62, padH + 0.35, d + 0.62, 0, padBase + (padH + 0.35) / 2 - 0.1, 0, 0, 0, 0, 1.25);
    boxF(M.stone, f, w + 0.9, 0.16, d + 0.9, 0, padTop - 0.08, 0, 0, 0, 0, 1.25);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const p = fl(f, sx * (w / 2 + 0.36), sz * (d / 2 + 0.36));
        sphereAt(M.rock, 0.5, 0.34, 0.44, p.x, heightAt(p.x, p.z) + 0.1, p.z, 0, sx * sz, 0, 6);
      }
    }
    // 门前石阶两级。
    const stepGround = fl(f, 0, d / 2 + 0.95);
    const gY = heightAt(stepGround.x, stepGround.z);
    const stepTop = Math.max(gY, padTop - 0.5);
    boxF(M.stone, f, 1.55, Math.max(0.16, padTop - stepTop + 0.08), 0.52, 0, (padTop + stepTop) / 2 - 0.02, d / 2 + 0.47, 0, 0, 0, 1.2);
    boxF(M.stone, f, 1.85, Math.max(0.14, stepTop - gY + 0.12), 0.5, 0, (stepTop + gY) / 2 - 0.04, d / 2 + 0.92, 0, 0, 0, 1.2);

    // 木骨：四角柱、门柱、圈梁、腰枋。
    const postW = 0.22;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        boxF(M.timber, f, postW, wallH + 0.08, postW, sx * (w / 2), padTop + wallH / 2 + 0.02, sz * (d / 2), 0, 0, 0, 1.2);
      }
      // 前后墙腰枋。
      boxF(M.timber, f, postW, wallH, postW, sx * 0.62, padTop + wallH / 2, d / 2, 0, 0, 0, 1.2);
    }
    for (const sz of [-1, 1]) {
      boxF(M.timber, f, w + 0.3, 0.19, 0.2, 0, wallTop - 0.08, sz * (d / 2), 0, 0, 0, 1.4);
      boxF(M.timber, f, w + 0.1, 0.17, 0.18, 0, padTop + 0.1, sz * (d / 2), 0, 0, 0, 1.4);
      boxF(M.timber, f, w - 0.1, 0.11, 0.14, 0, padTop + 0.98, sz * (d / 2 + 0.01), 0, 0, 0, 1.4);
    }
    for (const sx of [-1, 1]) {
      boxF(M.timber, f, 0.2, 0.19, d + 0.3, sx * (w / 2), wallTop - 0.08, 0, 0, 0, 0, 1.4);
      boxF(M.timber, f, 0.18, 0.17, d + 0.1, sx * (w / 2), padTop + 0.1, 0, 0, 0, 0, 1.4);
      boxF(M.timber, f, 0.14, 0.11, d - 0.1, sx * (w / 2 + 0.01), padTop + 0.98, 0, 0, 0, 0, 1.4);
    }
    // 泥墙：前后墙（门洞两侧 + 门上）、两侧墙。下 0.62m 贴木板墙裙。
    const wallT = 0.13;
    const sideW = w / 2 - 0.66;
    for (const sx of [-1, 1]) {
      boxF(M.plaster, f, sideW, wallH - 0.14, wallT, sx * (0.66 + sideW / 2), padTop + wallH / 2 - 0.02, d / 2 - 0.02, 0, 0, 0, 1.5);
      boxF(M.plaster, f, sideW, wallH - 0.14, wallT, sx * (0.66 + sideW / 2), padTop + wallH / 2 - 0.02, -d / 2 + 0.02, 0, 0, 0, 1.5);
      // 木板墙裙。
      boxF(M.planks, f, sideW - 0.08, 0.6, 0.05, sx * (0.66 + sideW / 2), padTop + 0.42, d / 2 + 0.055, 0, 0, 0, 1.2);
      boxF(M.planks, f, sideW - 0.08, 0.6, 0.05, sx * (0.66 + sideW / 2), padTop + 0.42, -d / 2 - 0.055, 0, 0, 0, 1.2);
    }
    boxF(M.plaster, f, 1.36, 0.24, wallT, 0, wallTop - 0.3, d / 2 - 0.02, 0, 0, 0, 1.5);
    boxF(M.plaster, f, w - 0.12, wallH - 0.14, wallT, 0, padTop + wallH / 2 - 0.02, -d / 2 + 0.02, 0, 0, 0, 1.5);
    for (const sx of [-1, 1]) {
      boxF(M.plaster, f, wallT, wallH - 0.14, d - 0.1, sx * (w / 2 - 0.02), padTop + wallH / 2 - 0.02, 0, 0, 0, 0, 1.5);
      boxF(M.planks, f, 0.05, 0.6, d - 0.2, sx * (w / 2 + 0.055), padTop + 0.42, 0, 0, 0, 0, 1.2);
    }

    // 窗：木框 + 暖色窗纸 + 木格。两山墙各一扇，正墙右侧一扇。
    const windowAt = (lx: number, lz: number, face: "x" | "z", side: number) => {
      const wy = padTop + 1.26;
      if (face === "z") {
        boxF(M.timber, f, 0.74, 0.74, 0.1, lx, wy, lz, 0, 0, 0, 1.0);
        boxF(M.paper, f, 0.56, 0.56, 0.05, lx, wy, lz + side * 0.04, 0, 0, 0, 1.0);
        for (let k = -1; k <= 1; k++) {
          boxF(M.pale, f, 0.045, 0.58, 0.03, lx + k * 0.18, wy, lz + side * 0.075, 0, 0, 0, 1.0);
          boxF(M.pale, f, 0.58, 0.045, 0.03, lx, wy + k * 0.18, lz + side * 0.075, 0, 0, 0, 1.0);
        }
      } else {
        boxF(M.timber, f, 0.1, 0.74, 0.74, lx, wy, lz, 0, 0, 0, 1.0);
        boxF(M.paper, f, 0.05, 0.56, 0.56, lx + side * 0.04, wy, lz, 0, 0, 0, 1.0);
        for (let k = -1; k <= 1; k++) {
          boxF(M.pale, f, 0.03, 0.58, 0.045, lx + side * 0.075, wy, lz + k * 0.18, 0, 0, 0, 1.0);
          boxF(M.pale, f, 0.03, 0.045, 0.58, lx + side * 0.075, wy + k * 0.18, lz, 0, 0, 0, 1.0);
        }
      }
    };
    windowAt(w / 2 + 0.1, 0, "x", 1);
    windowAt(-w / 2 - 0.1, 0, "x", -1);
    windowAt(0.66 + sideW / 2, d / 2 + 0.09, "z", 1);
    // 窗楣小檐。
    boxF(M.thatch, f, 0.95, 0.08, 0.32, w / 2 + 0.2, padTop + 1.7, 0, 0, 0, -0.35, 1.2);
    boxF(M.thatch, f, 0.95, 0.08, 0.32, -w / 2 - 0.2, padTop + 1.7, 0, 0, 0, 0.35, 1.2);

    // 门：门框、门楣、门板、铁箍、门环、门槛、雨搭。
    for (const sx of [-1, 1]) {
      boxF(M.pale, f, 0.15, wallH - 0.16, 0.18, sx * 0.6, padTop + (wallH - 0.16) / 2, d / 2 + 0.07, 0, 0, 0, 1.2);
    }
    boxF(M.timber, f, 1.55, 0.22, 0.24, 0, wallTop - 0.17, d / 2 + 0.08, 0, 0, 0, 1.2);
    boxF(M.planks, f, 0.96, 1.6, 0.075, 0, padTop + 0.86, d / 2 + 0.03, 0, 0, 0, 1.2);
    for (const hy of [0.42, 1.34]) {
      boxF(M.iron, f, 0.98, 0.07, 0.1, 0, padTop + hy, d / 2 + 0.045, 0, 0, 0, 1.0);
    }
    const ringP = fl(f, 0.28, d / 2 + 0.1);
    torusAt(M.iron, 0.17, 0.028, ringP.x, padTop + 0.92, ringP.z, 0, 0, 0, 10);
    boxF(M.pale, f, 1.08, 0.09, 0.2, 0, padTop + 0.05, d / 2 + 0.09, 0, 0, 0, 1.2);
    // 门雨搭。
    boxF(M.thatch, f, 1.9, 0.11, 0.82, 0, wallTop + 0.12, d / 2 + 0.44, 0.5, 0, 0, 1.3);
    for (const sx of [-1, 1]) {
      beamF(M.pale, f, sx * 0.86, wallTop - 0.28, d / 2 + 0.06, sx * 0.86, wallTop + 0.05, d / 2 + 0.8, 0.08, 0.09);
    }

    // 茅草双坡顶：三叠草层、檐口草穗、圆脊、脊叉、山墙、椽檩。
    const tilt = 0.56;
    const halfSpan = d / 2 + 0.82;
    const rise = halfSpan * Math.tan(tilt);
    const eaveY = wallTop - 0.02;
    const ridgeY = eaveY + rise;
    const overX = w + 1.5;
    for (const sz of [-1, 1] as const) {
      for (let k = 0; k < 3; k++) {
        const tMid = ((k + 0.5) / 3) * halfSpan;
        const depth = (halfSpan / 3) * 1.38;
        const y = ridgeY - tMid * Math.tan(tilt) + 0.06 - k * 0.012;
        boxF(M.thatch, f, overX, 0.17 + k * 0.015, depth, 0, y, sz * tMid, sz * tilt, 0, 0, 1.5);
      }
      // 檐口草穗：长短不一的一排草束。
      for (let k = 0; k < 17; k++) {
        const fx = -overX / 2 + 0.3 + (k / 16) * (overX - 0.6);
        const len = 0.22 + ((k * 29 + idx * 7) % 11) / 55;
        const y = eaveY - 0.1 - len * 0.3;
        cylF(M.thatch, f, 0.07, 0.11, len, fx, y, sz * (halfSpan + 0.04), 0.2 * sz, 0, ((k % 3) - 1) * 0.12, 5, 1.0);
      }
      // 椽子（山墙外露一段）。
      for (let k = 0; k < 5; k++) {
        const rx = -w / 2 - 0.55 + (k / 4) * (w - 0.4) + 0.2;
        beamF(M.pale, f, rx, ridgeY + 0.02, 0, rx, eaveY - 0.03, sz * (halfSpan + 0.12), 0.07, 0.085);
      }
      // 檩条。
      for (const t of [halfSpan * 0.3, halfSpan * 0.7]) {
        beamF(M.bark, f, -overX / 2 + 0.15, ridgeY - t * Math.tan(tilt) - 0.06, sz * t, overX / 2 - 0.15, ridgeY - t * Math.tan(tilt) - 0.06, sz * t, 0.1, 0.1, 1.2);
      }
    }
    // 圆草脊。
    const ridge = cylPart(overX + 0.1, 0.44, 0.44, 9);
    scaleUV(ridge, 1.4, (overX + 0.1) / 1.3);
    putF(ridge, f, 0, ridgeY + 0.14, 0, 0, 0, Math.PI / 2);
    B.keep(M.thatch, ridge);
    beamF(M.pale, f, -overX / 2 - 0.1, ridgeY + 0.36, 0, overX / 2 + 0.1, ridgeY + 0.36, 0, 0.12, 0.14);
    // 脊端交叉木。
    for (const sx of [-1, 1]) {
      for (const s of [-1, 1]) {
        const ex = sx * (overX / 2 - 0.25);
        beamF(M.pale, f, ex, ridgeY - 0.05, s * 0.6, ex, ridgeY + 0.62, -s * 0.28, 0.1, 0.11);
      }
    }
    // 山墙三角（泥墙填充 + 木压条）。
    for (const sx of [-1, 1] as const) {
      const gable = triPrism(d / 2 + 0.02, rise, 0.13);
      scaleUV(gable, (d / 2 + 0.02) / 0.9, rise / 0.9);
      putF(gable, f, sx * (w / 2 - 0.01), wallTop - 0.03, 0, 0, Math.PI / 2, 0);
      B.keep(M.plaster, gable);
      beamF(M.timber, f, sx * (w / 2 + 0.06), wallTop - 0.04, -d / 2 + 0.08, sx * (w / 2 + 0.06), ridgeY - 0.08, 0, 0.1, 0.12);
      beamF(M.timber, f, sx * (w / 2 + 0.06), wallTop - 0.04, d / 2 - 0.08, sx * (w / 2 + 0.06), ridgeY - 0.08, 0, 0.1, 0.12);
    }

    // 门口挂的小灯笼（暖色，不额外占点光源）。
    const lampP = fl(f, 0.92, d / 2 + 0.62);
    cylF(M.rope, f, 0.02, 0.02, 0.34, 0.92, wallTop - 0.06, d / 2 + 0.62, 0, 0, 0, 5);
    const lamp = spherePart(0.25, 0.32, 0.25, 8);
    place(lamp, lampP.x, wallTop - 0.4, lampP.z);
    B.keep(M.paper, lamp);
    cylF(M.timber, f, 0.18, 0.12, 0.05, 0.92, wallTop - 0.58, d / 2 + 0.62, 0, 0, 0, 6);
    cylF(M.timber, f, 0.12, 0.17, 0.05, 0.92, wallTop - 0.23, d / 2 + 0.62, 0, 0, 0, 6);

    // 各屋的生活道具：柴垛、木桶、陶罐、麻袋、长凳。
    if (idx === 0) {
      // 柴垛：贴后墙码放的圆木。
      for (let row = 0; row < 3; row++) {
        for (let k = 0; k < 4 - row; k++) {
          const lx = -1.2 + row * 0.13 + k * 0.19;
          const ly = padTop + 0.56 + row * 0.17;
          const log = cylPart(0.72, 0.16, 0.16, 6);
          scaleUV(log, 0.8, 0.6);
          putF(log, f, lx, ly, -d / 2 - 0.28, Math.PI / 2, 0.08, 0.08);
          B.keep(row === 1 ? M.pale : M.bark, log);
        }
      }
      // 长凳。
      boxF(M.planks, f, 1.2, 0.08, 0.32, 0.6, padTop + 0.34, d / 2 + 0.42, 0, 0.1, 0, 1.2);
      for (const sx of [-1, 1]) boxF(M.timber, f, 0.1, 0.34, 0.28, 0.6 + sx * 0.46, padTop + 0.17, d / 2 + 0.42, 0, 0.1, 0, 1.2);
    } else if (idx === 1) {
      // 木桶 + 陶罐。
      const barrelShape = [new Vector3(0.22, 0, 0), new Vector3(0.29, 0.2, 0), new Vector3(0.32, 0.45, 0), new Vector3(0.29, 0.7, 0), new Vector3(0.22, 0.86, 0)];
      const barrel = lathePart(barrelShape, 10);
      const bp = fl(f, 1.25, -d / 2 - 0.35);
      putF(barrel, f, 1.25, heightAt(bp.x, bp.z), -d / 2 - 0.35);
      B.keep(M.planks, barrel);
      torusF(M.iron, f, 0.58, 0.045, 1.25, heightAt(bp.x, bp.z) + 0.2, -d / 2 - 0.35, 0, 0, 0, 12);
      torusF(M.iron, f, 0.64, 0.045, 1.25, heightAt(bp.x, bp.z) + 0.64, -d / 2 - 0.35, 0, 0, 0, 12);
      const jarP = fl(f, 0.72, d / 2 + 0.4);
      const jy = heightAt(jarP.x, jarP.z);
      const jar = spherePart(0.48, 0.62, 0.48, 10);
      place(jar, jarP.x, jy + 0.28, jarP.z);
      B.keep(M.plaster, jar);
      cylAt(M.plaster, 0.2, 0.26, 0.14, jarP.x, jy + 0.58, jarP.z, 0, 0, 0, 8);
    } else {
      // 麻袋两袋 + 柴刀架。
      for (let k = 0; k < 2; k++) {
        const sp = fl(f, -1.05 + k * 0.42, d / 2 + 0.38);
        sphereAt(M.plaster, 0.5, 0.36, 0.42, sp.x, heightAt(sp.x, sp.z) + 0.17, sp.z, 0, k * 0.5, 0.06, 8);
      }
      boxF(M.timber, f, 0.12, 1.5, 0.12, -w / 2 - 0.5, padTop + 0.7, 0.4, 0, 0, 0, 1.2);
      boxF(M.pale, f, 0.08, 1.45, 0.08, -w / 2 - 0.5, padTop + 0.74, 0.5, 0.24, 0, 0, 1.2);
    }
  }
  // 3b) 六座功能建筑：聚义厅、营房、粮仓、马厩、铁匠铺、库房。
  function buildAnnex(a: Annex, idx: number) {
    const f = frame(a.x, a.z, a.rot);
    const wallTop = a.padTop + a.wallH;
    const padH = a.padTop - a.padBase;
    const isHall = a.kind === "hall";
    const halfW = a.w / 2;
    const halfD = a.d / 2;

    // 石台基：台阶朝门（+z 局部）。
    boxF(M.stone, f, a.w + 0.9, padH + 0.4, a.d + 0.9, 0, a.padBase + (padH + 0.4) / 2 - 0.1, 0, 0, 0, 0, 1.3);
    boxF(M.stone, f, a.w + 1.2, 0.18, a.d + 1.2, 0, a.padTop - 0.08, 0, 0, 0, 0, 1.2);
    const stepP = fl(f, 0, halfD + 1.0);
    const stepY = heightAt(stepP.x, stepP.z);
    const stepTop = Math.max(stepY, a.padTop - 0.52);
    for (let k = 0; k < 2; k++) {
      boxF(M.stone, f, 1.9 + k * 0.35, Math.max(0.14, (a.padTop - stepY) / 3), 0.46,
        0, a.padTop - 0.18 - k * 0.34, halfD + 0.52 + k * 0.46, 0, 0, 0, 1.15);
    }

    // 木骨：四角柱 + 门柱 + 圈梁 + 腰枋。
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        boxF(M.timber, f, 0.26, a.wallH + 0.1, 0.26, sx * halfW, a.padTop + a.wallH / 2, sz * halfD, 0, 0, 0, 1.2);
      }
      boxF(M.timber, f, 0.22, a.wallH, 0.22, sx * (isHall ? 1.1 : 0.62), a.padTop + a.wallH / 2, halfD, 0, 0, 0, 1.2);
    }
    for (const sz of [-1, 1]) {
      boxF(M.timber, f, a.w + 0.34, 0.22, 0.22, 0, wallTop - 0.08, sz * halfD, 0, 0, 0, 1.4);
      boxF(M.timber, f, a.w + 0.12, 0.18, 0.2, 0, a.padTop + 0.12, sz * halfD, 0, 0, 0, 1.4);
    }
    for (const sx of [-1, 1]) {
      boxF(M.timber, f, 0.2, 0.2, a.d + 0.32, sx * halfW, wallTop - 0.08, 0, 0, 0, 0, 1.4);
    }

    // 墙：马厩两侧敞开；其余四周围合，下半木板墙裙。
    const openSides = a.kind === "stable" || a.kind === "forge";
    if (!openSides) {
      const sideW = halfW - (isHall ? 1.15 : 0.7);
      for (const sx of [-1, 1]) {
        boxF(M.plaster, f, sideW, a.wallH - 0.16, 0.14, sx * (isHall ? 1.15 + sideW / 2 : 0.7 + sideW / 2), a.padTop + a.wallH / 2 - 0.02, halfD - 0.02, 0, 0, 0, 1.5);
        boxF(M.plaster, f, sideW, a.wallH - 0.16, 0.14, sx * (isHall ? 1.15 + sideW / 2 : 0.7 + sideW / 2), a.padTop + a.wallH / 2 - 0.02, -halfD + 0.02, 0, 0, 0, 1.5);
        boxF(M.planks, f, sideW - 0.08, 0.65, 0.06, sx * (isHall ? 1.15 + sideW / 2 : 0.7 + sideW / 2), a.padTop + 0.45, halfD + 0.05, 0, 0, 0, 1.2);
        boxF(M.planks, f, sideW - 0.08, 0.65, 0.06, sx * (isHall ? 1.15 + sideW / 2 : 0.7 + sideW / 2), a.padTop + 0.45, -halfD - 0.05, 0, 0, 0, 1.2);
        boxF(M.plaster, f, 0.14, a.wallH - 0.16, a.d - 0.12, sx * (halfW - 0.02), a.padTop + a.wallH / 2 - 0.02, 0, 0, 0, 0, 1.5);
      }
      boxF(M.plaster, f, a.w - 0.14, a.wallH - 0.16, 0.14, 0, a.padTop + a.wallH / 2 - 0.02, -halfD + 0.02, 0, 0, 0, 1.5);
      boxF(M.plaster, f, (isHall ? 2.2 : 1.4), 0.28, 0.14, 0, wallTop - 0.34, halfD - 0.02, 0, 0, 0, 1.4);
    } else {
      for (const sx of [-1, 1]) {
        boxF(M.planks, f, a.w - 0.16, 0.82, 0.1, 0, a.padTop + 0.52, sx * halfD, 0, 0, 0, 1.2);
      }
    }

    // 木格纸窗：厅和营房多开几扇。
    const windowAt = (lx: number, lz: number, face: "x" | "z", side: number) => {
      const wy = a.padTop + (isHall ? 1.5 : 1.24);
      const ww = isHall ? 0.92 : 0.72;
      if (face === "z") {
        boxF(M.timber, f, ww + 0.18, ww + 0.18, 0.1, lx, wy, lz, 0, 0, 0, 1.0);
        boxF(M.paper, f, ww, ww, 0.05, lx, wy, lz + side * 0.045, 0, 0, 0, 1.0);
        for (let k = -1; k <= 1; k++) {
          boxF(M.pale, f, 0.045, ww, 0.03, lx + k * (ww / 3), wy, lz + side * 0.08, 0, 0, 0, 1.0);
          boxF(M.pale, f, ww, 0.045, 0.03, lx, wy + k * (ww / 3), lz + side * 0.08, 0, 0, 0, 1.0);
        }
      } else {
        boxF(M.timber, f, 0.1, ww + 0.18, ww + 0.18, lx, wy, lz, 0, 0, 0, 1.0);
        boxF(M.paper, f, 0.05, ww, ww, lx + side * 0.045, wy, lz, 0, 0, 0, 1.0);
        for (let k = -1; k <= 1; k++) {
          boxF(M.pale, f, 0.03, ww, 0.045, lx + side * 0.08, wy, lz + k * (ww / 3), 0, 0, 0, 1.0);
          boxF(M.pale, f, 0.03, 0.045, ww, lx + side * 0.08, wy + k * (ww / 3), lz, 0, 0, 0, 1.0);
        }
      }
    };
    if (!openSides) {
      windowAt(halfW + 0.1, 0, "x", 1);
      windowAt(-halfW - 0.1, 0, "x", -1);
      if (isHall) {
        windowAt(-a.w / 4, halfD + 0.09, "z", 1);
        windowAt(a.w / 4, halfD + 0.09, "z", 1);
      } else {
        windowAt(0.75, halfD + 0.09, "z", 1);
      }
    }

    // 门：聚义厅双扇大门，其余单扇。
    const doorW = isHall ? 2.5 : 1.15;
    const doorH = isHall ? 2.5 : 1.75;
    for (const sx of [-1, 1]) {
      boxF(M.pale, f, 0.17, doorH + 0.18, 0.2, sx * doorW / 2, a.padTop + doorH / 2, halfD + 0.07, 0, 0, 0, 1.2);
    }
    boxF(M.timber, f, doorW + 0.45, 0.24, 0.26, 0, a.padTop + doorH + 0.1, halfD + 0.08, 0, 0, 0, 1.2);
    for (const sx of [-1, 1]) {
      if (isHall && sx < 0) continue;
      boxF(M.planks, f, doorW / (isHall ? 2 : 1) * 0.94, doorH, 0.09,
        isHall ? sx * doorW / 4 : 0, a.padTop + doorH / 2, halfD + 0.03, 0, 0, 0, 1.2);
      for (const frac of [0.18, 0.82]) {
        boxF(M.iron, f, doorW / (isHall ? 2 : 1), 0.08, 0.11,
          isHall ? sx * doorW / 4 : 0, a.padTop + doorH * frac, halfD + 0.05, 0, 0, 0, 1.0);
      }
    }
    // 雨搭（厅用瓦，其余茅草）。
    boxF(isHall ? M.tile : M.thatch, f, doorW + 1.4, 0.12, 0.9, 0, wallTop + 0.14, halfD + 0.48, 0.48, 0, 0, 1.3);

    // 双坡顶：聚义厅盖青瓦，营房/仓库仍是茅草，等级一眼可辨。
    const roofMat = isHall ? M.tile : M.thatch;
    const tilt = isHall ? 0.5 : 0.54;
    const roofHalf = halfD + (isHall ? 1.05 : 0.8);
    const rise = roofHalf * Math.tan(tilt);
    const eaveY = wallTop - 0.02;
    const ridgeY = eaveY + rise;
    const overX = a.w + (isHall ? 2.0 : 1.4);
    for (const sz of [-1, 1] as const) {
      const rows = isHall ? 3 : 2;
      for (let k = 0; k < rows; k++) {
        const tMid = ((k + 0.5) / rows) * roofHalf;
        boxF(roofMat, f, overX, 0.19, (roofHalf / rows) * 1.45, 0, ridgeY - tMid * Math.tan(tilt) + 0.06, sz * tMid, sz * tilt, 0, 0, 1.5);
      }
      for (let k = 0; k < 15; k++) {
        const fx = -overX / 2 + 0.32 + (k / 14) * (overX - 0.64);
        if (isHall) {
          // 瓦当 + 滴水。
          cylF(M.tile, f, 0.16, 0.16, 0.08, fx, eaveY - 0.13, sz * (roofHalf + 0.07), Math.PI / 2, 0, 0, 7, 1.0);
          boxF(M.iron, f, 0.05, 0.13, 0.05, fx, eaveY - 0.26, sz * (roofHalf + 0.07), 0, 0, 0, 1.0);
        } else {
          const len = 0.22 + ((k * 29 + idx * 7) % 11) / 55;
          cylF(M.thatch, f, 0.07, 0.11, len, fx, eaveY - 0.1 - len * 0.3, sz * (roofHalf + 0.04), 0.2 * sz, 0, ((k % 3) - 1) * 0.12, 5, 1.0);
        }
      }
      for (let k = 0; k < 6; k++) {
        const rx = -halfW - 0.4 + (k / 5) * (a.w + 0.4);
        beamF(M.pale, f, rx, ridgeY + 0.02, 0, rx, eaveY - 0.03, sz * (roofHalf + 0.12), 0.075, 0.085);
      }
    }
    const ridge = cylPart(overX + 0.12, isHall ? 0.5 : 0.4, isHall ? 0.5 : 0.4, 9);
    putF(ridge, f, 0, ridgeY + 0.15, 0, 0, 0, Math.PI / 2);
    B.keep(roofMat, ridge);
    for (const sx of [-1, 1]) {
      beamF(M.pale, f, sx * (overX / 2 - 0.18), ridgeY - 0.03, 0, sx * (overX / 2 + 0.4), ridgeY + 0.58, 0, 0.11, 0.12);
    }

    // 聚义厅专属：匾额、金边、门前旗与灯笼。
    if (isHall) {
      boxAt(M.timber, 2.5, 0.95, 0.12, a.x + Math.sin(a.rot) * (halfD + 0.15), wallTop - 0.5, a.z + Math.cos(a.rot) * (halfD + 0.15), 0, a.rot, 0, 1.4);
      const plaqueP = fl(f, 0, halfD + 0.28);
      const hallPlaque = plaqueQuad(2.24, 0.78, M.plaque);
      hallPlaque.position.set(plaqueP.x, wallTop - 0.5, plaqueP.z);
      hallPlaque.rotation.y = a.rot;
      B.keep(M.plaque, hallPlaque);
      const hallFlag = M.banner("summit-hall", "#8c1f1a", "#e0b64e", "聚义", "mountain", 320, 448);
      for (const sx of [-1, 1]) {
        const pp = fl(f, sx * (halfW + 0.5), halfD + 0.2);
        addCloth(hallFlag, 0.78, 2.0, "hang", pp.x, wallTop - 0.1, pp.z, 0, sx * 1.4, 0.09, 5, 5);
      }
      for (const sx of [-1, 1]) {
        const pp = fl(f, sx * (halfW - 0.3), halfD + 0.85);
        const lamp = spherePart(0.34, 0.42, 0.34, 9);
        place(lamp, pp.x, wallTop - 0.65, pp.z);
        B.keep(M.paper, lamp);
      }
    }

    // 功能陈设。
    const prop = (lx: number, lz: number) => fl(f, lx, lz);
    if (a.kind === "granary") {
      for (let k = 0; k < 9; k++) {
        const p = prop(-1.6 + (k % 3) * 1.6, -0.8 + Math.floor(k / 3) * 0.85);
        sphereAt(M.planks, 0.62, 0.5, 0.62, p.x, a.padTop + 0.28, p.z, 0, k * 0.4, 0, 8);
      }
    } else if (a.kind === "stable") {
      for (let k = 0; k < 4; k++) {
        const p = prop(-2.2 + k * 1.45, 0);
        cylAt(M.thatch, 0.52, 0.66, 0.4, p.x, a.padTop + 0.22, p.z, 0, 0, 0, 8, 1.0);
      }
      for (const sz of [-1, 1]) {
        const p0 = prop(-2.9, sz * 0.9);
        const p1 = prop(2.9, sz * 0.9);
        beam(M.timber, p0.x, a.padTop + 0.8, p0.z, p1.x, a.padTop + 0.8, p1.z, 0.1, 0.1);
      }
    } else if (a.kind === "forge") {
      const p = prop(0, 0);
      boxAt(M.stone, 1.45, 0.95, 1.1, p.x, a.padTop + 0.5, p.z, 0, a.rot, 0, 1.1);
      boxAt(M.iron, 0.8, 0.1, 0.6, p.x, a.padTop + 1.0, p.z, 0, a.rot, 0, 1.0);
      cylAt(M.stone, 0.5, 0.62, 1.65, prop(1.5, -0.9).x, a.padTop + 1.4, prop(1.5, -0.9).z, 0, 0, 0, 8, 1.1);
      sphereAt(M.ember, 0.38, 0.16, 0.38, p.x, a.padTop + 1.08, p.z, 0, 0, 0, 8);
      addCampfireFlamesOnly(p.x, a.padTop + 1.12, p.z, 0.5);
    } else if (a.kind === "store" || a.kind === "barracks") {
      const barrelShape = [new Vector3(0.24, 0, 0), new Vector3(0.32, 0.24, 0), new Vector3(0.35, 0.52, 0), new Vector3(0.31, 0.8, 0), new Vector3(0.24, 0.98, 0)];
      for (let k = 0; k < 3; k++) {
        const p = prop(-1.4 + k * 1.4, halfD + 0.75);
        const gy = heightAt(p.x, p.z);
        const barrel = lathePart(barrelShape, 10);
        place(barrel, p.x, gy, p.z);
        B.keep(M.planks, barrel);
        torusAt(M.iron, 0.66, 0.045, p.x, gy + 0.24, p.z, 0, 0, 0, 12);
        torusAt(M.iron, 0.72, 0.045, p.x, gy + 0.74, p.z, 0, 0, 0, 12);
      }
    }
  }
  o.annexes.forEach(buildAnnex);

  o.huts.forEach(buildHut);

  mark("arch-huts");
  // 4) 望楼。
  {
    const tw = o.tower;
    const half = tw.size / 2 - 0.18;
    const roofTop = tw.deck + 2.5;
    // 四腿 + 石础 + 绳箍。
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const x = tw.x + sx * half;
        const z = tw.z + sz * half;
        const gy = heightAt(x, z) - 0.4;
        cylAt(M.stone, 0.82, 0.95, 0.55, x, gy + 0.32, z, 0, 0, 0, 9, 1.1);
        const legH = roofTop - gy;
        const leg = cylPart(legH, 0.24, 0.34, 9);
        scaleUV(leg, 0.9, legH / 1.25);
        place(leg, x, gy + legH / 2, z);
        B.keep(M.bark, leg);
        for (const hy of [tw.base + 1.72, tw.deck - 0.45]) {
          const ring = torusPart(0.36 - (hy - tw.base) * 0.02, 0.055, 10);
          place(ring, x, hy, z);
          B.keep(M.rope, ring);
        }
      }
    }
    // 两层水平枋与四面交叉斜撑。
    for (const lvl of [tw.base + 1.62, tw.deck - 0.55]) {
      for (const s of [-1, 1]) {
        beam(M.timber, tw.x - half, lvl, tw.z + s * half, tw.x + half, lvl, tw.z + s * half, 0.14, 0.13);
        beam(M.timber, tw.x + s * half, lvl, tw.z - half, tw.x + s * half, lvl, tw.z + half, 0.14, 0.13);
      }
    }
    for (const side of [-1, 1] as const) {
      for (const seg of [
        [tw.base + 0.45, tw.base + 1.62],
        [tw.base + 1.62, tw.deck - 0.55],
      ] as const) {
        const [y0, y1] = seg;
        beam(M.pale, tw.x - half, y0, tw.z + side * half, tw.x + half, y1, tw.z + side * half, 0.1, 0.08);
        beam(M.pale, tw.x + half, y0, tw.z + side * half, tw.x - half, y1, tw.z + side * half, 0.1, 0.08);
        beam(M.pale, tw.x + side * half, y0, tw.z - half, tw.x + side * half, y1, tw.z + half, 0.1, 0.08);
        beam(M.pale, tw.x + side * half, y0, tw.z + half, tw.x + side * half, y1, tw.z - half, 0.1, 0.08);
      }
    }
    // 楼板 + 龙骨（向四面挑出一点）。
    const deckW = tw.size + 0.95;
    boxAt(M.planks, deckW, 0.16, deckW, tw.x, tw.deck, tw.z, 0, 0, 0, 1.7);
    for (let k = -2; k <= 2; k++) {
      boxAt(M.timber, deckW + 0.3, 0.17, 0.15, tw.x, tw.deck - 0.16, tw.z + k * (half * 0.62), 0, 0, 0, 1.5);
      boxAt(M.timber, 0.15, 0.17, deckW + 0.3, tw.x + k * (half * 0.62), tw.deck - 0.16, tw.z, 0, 0, 0, 1.5);
    }
    // 楼板下斜撑。
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        beam(M.bark, tw.x + sx * half, tw.deck - 0.8, tw.z + sz * half, tw.x + sx * (half + 0.55), tw.deck - 0.16, tw.z + sz * (half + 0.55), 0.12, 0.11);
      }
    }
    // 栏杆：望楼南面留梯口。
    const railHalf = half + 0.34;
    for (const s of [-1, 1]) {
      for (const h of [0.52, 1.04]) {
        beam(M.pale, tw.x - railHalf, tw.deck + h, tw.z + s * railHalf, tw.x + railHalf, tw.deck + h, tw.z + s * railHalf, 0.09, 0.11);
        beam(M.pale, tw.x + s * railHalf, tw.deck + h, tw.z - railHalf, tw.x + s * railHalf, tw.deck + h, tw.z + railHalf, 0.09, 0.11);
      }
    }
    for (let k = -3; k <= 3; k++) {
      const off = k * (railHalf / 3.6);
      for (const s of [-1, 1]) {
        // 南面中间两格留给梯口。
        if (!(s > 0 && Math.abs(off) < 0.5)) {
          boxAt(M.pale, 0.055, 0.95, 0.055, tw.x + off, tw.deck + 0.55, tw.z + s * railHalf, 0, 0, 0, 1.0);
        }
        boxAt(M.pale, 0.055, 0.95, 0.055, tw.x + s * railHalf, tw.deck + 0.55, tw.z + off, 0, 0, 0, 1.0);
      }
    }
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        boxAt(M.pale, 0.11, 1.15, 0.11, tw.x + sx * railHalf, tw.deck + 0.6, tw.z + sz * railHalf, 0, 0, 0, 1.0);
      }
    }
    // 木梯：从院子斜靠到南侧梯口。
    const ladTopY = tw.deck + 0.12;
    const ladTopZ = tw.z + railHalf - 0.02;
    const groundNear = heightAt(tw.x, ladTopZ + 1.45);
    const ladBotY = groundNear + 0.05;
    const ladBotZ = tw.z + railHalf + 1.5;
    for (const sx of [-1, 1]) {
      beam(M.pale, tw.x + sx * 0.3, ladBotY, ladBotZ, tw.x + sx * 0.3, ladTopY, ladTopZ, 0.07, 0.09);
    }
    for (let k = 0; k < 9; k++) {
      const t = (k + 0.7) / 9.6;
      const ry = ladBotY + (ladTopY - ladBotY) * t;
      const rz = ladBotZ + (ladTopZ - ladBotZ) * t;
      beam(M.pale, tw.x - 0.33, ry, rz, tw.x + 0.33, ry, rz, 0.055, 0.07);
    }
    // 攒尖顶：四角起翘的曲面茅顶 + 檐口草穗 + 角梁。
    const eaveHalf = tw.size / 2 + 0.95;
    const midHalf = eaveHalf * 0.6;
    const eaveY2 = roofTop - 0.42;
    const midY2 = roofTop + 0.42;
    const apexY = roofTop + 1.55;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const addVert = (x: number, y: number, z: number, u: number, v: number) => {
      positions.push(x, y, z);
      uvs.push(u, v);
      return positions.length / 3 - 1;
    };
    for (let k = 0; k < 4; k++) {
      const th = (k / 4) * Math.PI * 2;
      const cs = Math.cos(th);
      const sn = Math.sin(th);
      const rot = (x: number, z: number): [number, number] => [x * cs + z * sn, -x * sn + z * cs];
      const [c0x, c0z] = rot(-eaveHalf, eaveHalf);
      const [c1x, c1z] = rot(eaveHalf, eaveHalf);
      const [m0x, m0z] = rot(-midHalf, midHalf);
      const [m1x, m1z] = rot(midHalf, midHalf);
      const uRep = (eaveHalf * 2) / 1.6;
      const a = addVert(tw.x + c0x, eaveY2, tw.z + c0z, 0, 0);
      const b = addVert(tw.x + c1x, eaveY2, tw.z + c1z, uRep, 0);
      const c = addVert(tw.x + m0x, midY2, tw.z + m0z, 0, 0.42);
      const d = addVert(tw.x + m1x, midY2, tw.z + m1z, uRep * 0.72, 0.42);
      const e = addVert(tw.x, apexY, tw.z, uRep * 0.3, 0.78);
      indices.push(a, b, d, a, d, c, c, d, e);
    }
    B.keep(M.tile, rawPart(positions, uvs, indices));
    // 檐口瓦当与角梁。
    for (let k = 0; k < 4; k++) {
      const th = (k / 4) * Math.PI * 2;
      const cs = Math.cos(th);
      const sn = Math.sin(th);
      const rot = (x: number, z: number): [number, number] => [x * cs + z * sn, -x * sn + z * cs];
      const [c0x, c0z] = rot(-eaveHalf, eaveHalf);
      const [c1x, c1z] = rot(eaveHalf, eaveHalf);
      beam(M.pale, tw.x + c0x, eaveY2 + 0.06, tw.z + c0z, tw.x + c1x, eaveY2 + 0.06, tw.z + c1z, 0.13, 0.15);
      const eLen = Math.hypot(c1x - c0x, c1z - c0z) || 1;
      const outX = (c1z - c0z) / eLen;
      const outZ = -(c1x - c0x) / eLen;
      const yaw = Math.atan2(outX, outZ);
      for (let j = 1; j < 12; j++) {
        const t = j / 12;
        const fx = tw.x + c0x + (c1x - c0x) * t;
        const fz = tw.z + c0z + (c1z - c0z) * t;
        cylAt(M.tile, 0.15, 0.15, 0.08, fx + outX * 0.05, eaveY2 - 0.04, fz + outZ * 0.05, Math.PI / 2, yaw, 0, 6, 1.0);
        boxAt(M.iron, 0.05, 0.14, 0.05, fx + outX * 0.07, eaveY2 - 0.17, fz + outZ * 0.07, 0, 0, 0, 1.0);
      }
      // 角梁向上挑起。
      const cornerX = tw.x + c1x;
      const cornerZ = tw.z + c1z;
      const ox = Math.cos(th + Math.PI / 4);
      const oz = Math.sin(th + Math.PI / 4);
      beam(M.pale, cornerX - ox * 0.35, eaveY2 + 0.04, cornerZ - oz * 0.35, cornerX + ox * 0.45, eaveY2 + 0.38, cornerZ + oz * 0.45, 0.11, 0.12);
    }
    // 宝顶 + 小旗。
    cylAt(M.timber, 0.12, 0.18, 0.34, tw.x, apexY + 0.08, tw.z, 0, 0, 0, 7);
    sphereAt(M.gold, 0.34, 0.4, 0.34, tw.x, apexY + 0.42, tw.z, 0, 0, 0, 10);
    cylAt(M.bark, 0.045, 0.07, 1.5, tw.x, apexY + 1.15, tw.z, 0, 0, 0, 6);
    const towerFlag = M.banner("summit-tower", "#8c1f1a", "#e0b64e", "义", "flame", 256, 192);
    addCloth(towerFlag, 1.15, 0.72, "fly", tw.x + 0.02, apexY + 1.82, tw.z, -0.35, 0.6, 0.16, 7, 3);
    // 檐下铜锣：WP3 改为 render.ts 的独立可射落 mesh，不再合批。
    // 楼上一盏灯笼 + 院落的暖光。
    const lamp = spherePart(0.3, 0.38, 0.3, 9);
    place(lamp, tw.x + railHalf - 0.05, tw.deck + 1.72, tw.z + railHalf - 0.05);
    // WP4：灯笼单独成网格（不再并进静态批次），望楼灯灭时能单独隐藏；默认关时仍由 setCleared 压暗。
    {
      const lampBatch = makePartBatch(scene);
      lampBatch.keep(M.paper, lamp);
      towerLampMeshes.push(...lampBatch.merge("summit-tower-lamp"));
    }
    cylAt(M.timber, 0.2, 0.13, 0.05, tw.x + railHalf - 0.05, tw.deck + 1.47, tw.z + railHalf - 0.05, 0, 0, 0, 8);
    const towerLight = new PointLight("tower-light", new Vector3(tw.x, tw.deck + 1.55, tw.z + 0.4), scene);
    towerLight.diffuse = Color3.FromHexString("#ffb25c");
    towerLight.specular = Color3.FromHexString("#ffcf8a");
    towerLight.range = 15;
    lights.push({ light: towerLight, base: 1.25, phase: 2.1, speed: 6.1, lamp: true });
  }

  // 5) 院心火堆（含三脚架与吊锅）+ 柴堆。
  {
    const fire = o.fires[0];
    if (fire) {
      addCampfire(fire.x, fire.y, fire.z, 1);
      // 三脚架与吊锅。
      const apexY = fire.y + 1.72;
      const footR = 0.98;
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2 + 0.5;
        const fx = fire.x + Math.cos(a) * footR;
        const fz = fire.z + Math.sin(a) * footR;
        beam(M.pale, fx, heightAt(fx, fz) - 0.05, fz, fire.x, apexY, fire.z, 0.085, 0.085);
      }
      torusAt(M.rope, 0.32, 0.05, fire.x, apexY - 0.12, fire.z, 0, 0, 0, 10);
      cylAt(M.rope, 0.025, 0.025, 0.52, fire.x, apexY - 0.42, fire.z, 0, 0, 0, 5);
      const pot = spherePart(0.5, 0.36, 0.5, 10);
      place(pot, fire.x, apexY - 0.76, fire.z);
      B.keep(M.iron, pot);
      torusAt(M.iron, 0.48, 0.05, fire.x, apexY - 0.62, fire.z, 0, 0, 0, 12);
      // 火堆旁的小柴堆。
      for (let k = 0; k < 4; k++) {
        const lx = fire.x + 1.15 + (k % 2) * 0.2;
        const lz = fire.z - 0.3 + Math.floor(k / 2) * 0.2;
        const log = cylPart(0.8, 0.16, 0.16, 6);
        scaleUV(log, 0.8, 0.6);
        place(log, lx, heightAt(lx, lz) + 0.12 + (k > 1 ? 0.15 : 0), lz, Math.PI / 2, 0.4 + k * 0.15, 0);
        B.keep(M.bark, log);
      }
      const fireLight = new PointLight("outpost-firelight", new Vector3(fire.x, fire.y + 1.15, fire.z), scene);
      fireLight.diffuse = Color3.FromHexString("#ff9545");
      fireLight.specular = Color3.FromHexString("#ffbe7a");
      fireLight.range = 20;
      lights.push({ light: fireLight, base: 2.0, phase: 0.4, speed: 7.3 });
    }
  }

  // 6) 木箱、麻袋、木桶、兵器架。
  {
    for (let ci = 0; ci < o.crates.length; ci++) {
      const c = o.crates[ci];
      const f = frame(c.x, c.z, c.rot);
      boxF(M.planks, f, c.size, c.size, c.size, 0, c.y + c.size / 2, 0, 0, 0, 0, 1.1);
      // 箱盖边条与铁角。
      boxF(M.timber, f, c.size + 0.06, 0.07, c.size + 0.06, 0, c.y + c.size - 0.035, 0, 0, 0, 0, 1.1);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          boxF(M.iron, f, 0.055, c.size + 0.02, 0.055, sx * (c.size / 2 - 0.02), c.y + c.size / 2, sz * (c.size / 2 - 0.02), 0, 0, 0, 1.0);
        }
      }
      boxF(M.iron, f, c.size + 0.02, 0.05, 0.02, 0, c.y + c.size * 0.5, c.size / 2 + 0.005, 0, 0, 0, 1.0);
      if (ci === 0) {
        // 箱顶一只麻袋。
        sphereF(M.plaster, f, 0.46, 0.26, 0.4, 0.05, c.y + c.size + 0.1, 0.02, 0, 0.4, 0, 8);
      }
    }
    // 兵器架。
    const rack = o.rack;
    const rf = frame(rack.x, rack.z, rack.rot);
    const ry = rack.y;
    for (const sx of [-1, 1]) {
      boxF(M.timber, rf, 0.13, 1.9, 0.13, sx * 0.95, ry + 0.95, 0, 0, 0, 0, 1.2);
      boxF(M.timber, rf, 0.13, 0.1, 0.85, sx * 0.95, ry + 0.06, 0, 0, 0, 0, 1.2);
      beamF(M.pale, rf, sx * 0.95, ry + 1.3, 0.36, sx * 0.95, ry + 0.06, 0.4, 0.07, 0.07);
    }
    for (const hy of [1.02, 1.62]) {
      boxF(M.timber, rf, 2.15, 0.12, 0.12, 0, ry + hy, 0, 0, 0, 0, 1.2);
    }
    // 四杆长枪：木杆 + 铁枪头 + 红缨。
    const tassel = M.banner("tassel", "#9c1f18", "#e0b64e", "", "seal", 64, 64);
    for (let k = 0; k < 4; k++) {
      const lx = -0.62 + k * 0.42;
      const lean = 0.2 + (k % 2) * 0.04;
      const p0 = fl(rf, lx, 0.3);
      const p1 = fl(rf, lx, -0.28);
      const baseY = ry + 0.03;
      const topY = ry + 2.28;
      beam(M.pale, p0.x, baseY, p0.z, p1.x, topY, p1.z, 0.05, 0.05, 1.2);
      // 枪头。
      const tipBase = fl(rf, lx, -0.28 - 0.0);
      const head = cylPart(0.32, 0.0, 0.1, 6);
      place(head, tipBase.x, topY + 0.15, tipBase.z, 0.1, 0, 0);
      B.keep(M.iron, head);
      cylAt(M.ember, 0.11, 0.03, 0.18, tipBase.x, topY - 0.06, tipBase.z, 0.1, 0, 0, 7, 1.0);
      void lean;
    }
    // 两面圆盾靠在架边。
    for (let k = 0; k < 2; k++) {
      const p = fl(rf, k === 0 ? -1.45 : 1.45, 0.2);
      const gy = heightAt(p.x, p.z);
      const shield = cylPart(0.07, 0.72, 0.72, 16);
      place(shield, p.x, gy + 0.35, p.z, Math.PI / 2 - 0.22, rf.rot + (k === 0 ? -0.3 : 0.3), 0);
      B.keep(M.planks, shield);
      sphereAt(M.iron, 0.2, 0.12, 0.2, p.x, gy + 0.36, p.z + 0.04, 0, 0, 0, 8);
    }
    // 院子边上的木桶。
    const barrelShape = [new Vector3(0.24, 0, 0), new Vector3(0.32, 0.24, 0), new Vector3(0.35, 0.52, 0), new Vector3(0.31, 0.8, 0), new Vector3(0.24, 0.98, 0)];
    for (const spot of [{ x: o.x + 9.2, z: o.z + 5.6 }, { x: o.x - 9.6, z: o.z - 5.2 }]) {
      const gy = heightAt(spot.x, spot.z);
      const barrel = lathePart(barrelShape, 10);
      place(barrel, spot.x, gy, spot.z);
      B.keep(M.planks, barrel);
      torusAt(M.iron, 0.66, 0.045, spot.x, gy + 0.24, spot.z, 0, 0, 0, 12);
      torusAt(M.iron, 0.72, 0.045, spot.x, gy + 0.74, spot.z, 0, 0, 0, 12);
    }
  }

  // 6) 四座角楼：比主望楼矮，木骨 + 栏板 + 攒尖顶 + 小旗。
  function buildCornerTower(tw: Tower, idx: number) {
    const half = tw.size / 2 - 0.16;
    const roofTop = tw.deck + 1.85;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const x = tw.x + sx * half;
        const z = tw.z + sz * half;
        const gy = heightAt(x, z) - 0.35;
        cylAt(M.stone, 0.62, 0.74, 0.44, x, gy + 0.24, z, 0, 0, 0, 8, 1.1);
        const h = roofTop - gy;
        cylAt(M.bark, 0.2, 0.28, h, x, gy + h / 2, z, 0, 0, 0, 8, 1.2);
        beam(M.timber, x, tw.base + 1.0, z, x - sx * 0.62, tw.deck - 0.3, z - sz * 0.62, 0.09, 0.08);
      }
    }
    for (const y of [tw.base + 1.05, tw.deck - 0.28]) {
      for (const s of [-1, 1]) {
        beam(M.timber, tw.x - half, y, tw.z + s * half, tw.x + half, y, tw.z + s * half, 0.12, 0.11);
        beam(M.timber, tw.x + s * half, y, tw.z - half, tw.x + s * half, y, tw.z + half, 0.12, 0.11);
      }
    }
    const deckW = tw.size + 0.6;
    boxAt(M.planks, deckW, 0.14, deckW, tw.x, tw.deck, tw.z, 0, 0, 0, 1.5);
    const rail = half + 0.24;
    for (const s of [-1, 1]) {
      beam(M.pale, tw.x - rail, tw.deck + 0.78, tw.z + s * rail, tw.x + rail, tw.deck + 0.78, tw.z + s * rail, 0.075, 0.09);
      beam(M.pale, tw.x + s * rail, tw.deck + 0.78, tw.z - rail, tw.x + s * rail, tw.deck + 0.78, tw.z + rail, 0.075, 0.09);
      for (let k = -2; k <= 2; k++) {
        boxAt(M.pale, 0.05, 0.75, 0.05, tw.x + k * (rail / 2.4), tw.deck + 0.42, tw.z + s * rail, 0, 0, 0, 1.0);
        boxAt(M.pale, 0.05, 0.75, 0.05, tw.x + s * rail, tw.deck + 0.42, tw.z + k * (rail / 2.4), 0, 0, 0, 1.0);
      }
    }
    const eave = tw.size / 2 + 0.8;
    const apex = roofTop + 1.25;
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2;
      const b = ((k + 1) / 4) * Math.PI * 2;
      const ax = tw.x + Math.cos(a) * eave;
      const az = tw.z + Math.sin(a) * eave;
      const bx = tw.x + Math.cos(b) * eave;
      const bz = tw.z + Math.sin(b) * eave;
      B.keep(
        M.tile,
        rawPart([ax, roofTop, az, bx, roofTop, bz, tw.x, apex, tw.z], [0, 0, 3.2, 0, 1.6, 1.9], [0, 1, 2]),
      );
      beam(M.pale, ax, roofTop + 0.05, az, bx, roofTop + 0.05, bz, 0.1, 0.1);
    }
    sphereAt(M.gold, 0.26, 0.32, 0.26, tw.x, apex + 0.14, tw.z, 0, 0, 0, 8);
    const flagMat = M.banner(`summit-corner-${idx}`, "#8c1f1a", "#e0b64e", "义", "flame", 160, 160);
    addCloth(flagMat, 0.72, 0.5, "fly", tw.x, apex + 0.52, tw.z, -0.4, 0.5, 0.11, 5, 3);
  }
  o.cornerTowers.forEach(buildCornerTower);

  mark("arch-cornertowers");
  // 7) 寨墙旗杆：石础、原木杆、铜顶、三角旗。
  {
    const flagMat = M.banner("summit-wall-flag", "#8c1f1a", "#e0b64e", "寨", "mountain", 256, 320);
    o.flagpoles.forEach((fp, i) => {
      cylAt(M.stone, 0.62, 0.78, 0.44, fp.x, fp.y + 0.18, fp.z, 0, 0, 0, 9, 1.1);
      const pole = cylPart(fp.h, 0.08, 0.14, 8);
      place(pole, fp.x, fp.y + 0.3 + fp.h / 2, fp.z);
      B.keep(M.bark, pole);
      sphereAt(M.gold, 0.16, 0.2, 0.16, fp.x, fp.y + fp.h + 0.4, fp.z, 0, 0, 0, 8);
      beam(M.pale, fp.x, fp.y + fp.h - 0.2, fp.z, fp.x + fp.side * 1.35, fp.y + fp.h - 0.12, fp.z, 0.06, 0.06);
      addCloth(flagMat, 1.25, 0.9, "fly", fp.x + fp.side * 0.05, fp.y + fp.h - 0.18, fp.z, 0, fp.side * 1.1 + i * 0.3, 0.15, 6, 4);
    });
  }

  mark("arch-flagpoles");
  // 8) 石阶与校场：把外门、内门、聚义厅串成一条轴线。
  {
    const z0 = o.gateZ - 1.2;
    const z1 = o.z - 10.7;
    for (let i = 0; i < 40; i++) {
      const z = z0 + (z1 - z0) * (i / 39);
      const gy = heightAt(o.x, z);
      boxAt(M.stone, 3.3, 0.07, 0.82, o.x, gy + 0.04, z, 0, 0, 0, 1.1);
      if (i % 3 === 0) {
        for (const side of [-1, 1]) {
          boxAt(M.stone, 0.12, 0.32, 0.12, o.x + side * 1.85, gy + 0.2, z, 0, 0, 0, 1.0);
        }
      }
    }
    // 校场石铺地：两翼各铺一片，让出中轴石阶；石板相互压边，不露白缝。
    const fire = o.fires[0];
    for (let ix = -4; ix <= 4; ix++) {
      for (let iz = -3; iz <= 3; iz++) {
        const px = o.x + ix * 1.66;
        const pz = o.yard.z + iz * 1.56;
        if (Math.abs(px - o.x) < 2.25) continue;
        if (Math.hypot(px - fire.x, pz - fire.z) < 1.55) continue;
        const gy = heightAt(px, pz);
        // 厚板一直埋到坡下，相邻两块在坡上也不会露白缝。
        boxAt(M.stone, 1.76, 0.62, 1.66, px, gy - 0.26, pz, 0, 0, 0, 1.25);
      }
    }
    // 校场边的兵器靶与木桩。
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      const px = o.x + Math.cos(a) * o.yard.rx;
      const pz = o.yard.z + Math.sin(a) * o.yard.rz;
      const gy = heightAt(px, pz);
      cylAt(M.bark, 0.12, 0.17, 1.5, px, gy + 0.78, pz, 0, 0, 0, 7, 1.0);
      boxAt(M.planks, 0.62, 0.62, 0.1, px, gy + 1.32, pz, 0, -a, 0, 1.0);
      torusAt(M.rope, 0.5, 0.03, px, gy + 1.32, pz, 0, -a, 0, 8);
    }
  }

  mark("arch-merge1-in");
  casters.push(...B.merge("outpost-op"));
  mark("arch-merge1-out");
  }

  if (scope === "camps") {
  // ══════════════════════════════════════════════════════════════
  // 二、其余五个据点：雕花旗杆 + 旗幡 + 铁火盆
  // ══════════════════════════════════════════════════════════════
  const FLAG_STYLE: Record<string, { base: string; trim: string; glyph: string; motif: "mountain" | "flame" | "wave" | "blade" | "gate" | "seal" }> = {
    foothill: { base: "#8f2f22", trim: "#e0b45a", glyph: "哨", motif: "flame" },
    "pine-ambush": { base: "#465a2e", trim: "#d8c27a", glyph: "伏", motif: "blade" },
    "creek-ford": { base: "#2c5a68", trim: "#e1c688", glyph: "渡", motif: "wave" },
    "cliff-pass": { base: "#4d3f62", trim: "#d8b872", glyph: "隘", motif: "mountain" },
    stockade: { base: "#7a4a22", trim: "#e0b45a", glyph: "寨", motif: "gate" },
  };
  for (const camp of camps) {
    if (camp.id === o.id) continue;
    if (!FLAG_STYLE[camp.id]) continue;
    // 旗杆：石础 + 原木杆 + 铜顶 + 横杆。
    const px = camp.x - 2.8;
    const pz = camp.z + 2.2;
    const gy = heightAt(px, pz);
    cylAt(M.stone, 0.72, 0.9, 0.5, px, gy + 0.18, pz, 0, 0, 0, 10, 1.1);
    const poleH = 5.3;
    cylAt(M.bark, 0.09, 0.17, poleH, px, gy + 0.3 + poleH / 2, pz, 0, 0, 0, 8, 1.3);
    sphereAt(M.gold, 0.18, 0.22, 0.18, px, gy + poleH + 0.42, pz, 0, 0, 0, 8);
    beam(M.pale, px - 0.1, gy + poleH - 0.1, pz, px + 1.75, gy + poleH - 0.02, pz + 0.22, 0.07, 0.07);
    torusAt(M.rope, 0.26, 0.045, px, gy + poleH - 0.12, pz, 0, 0, 0, 9);

    const style = FLAG_STYLE[camp.id];
    const flagMat = M.banner(camp.id, style.base, style.trim, style.glyph, style.motif, 384, 256);
    const flagMesh = addCloth(flagMat, 1.9, 1.2, "fly", px + 0.06, gy + poleH - 0.16, pz + 0.02, -0.14, camp.x * 0.11 + 1.1, 0.2, 8, 4);
    flagRefs.set(camp.id, [{ mesh: flagMesh, mat: flagMat }]);

    // 火盆：石座 + 铁盆 + 炭火 + 火苗。
    const bx = camp.x + 2.4;
    const bz = camp.z - 1.6;
    const bg = heightAt(bx, bz);
    cylAt(M.stone, 0.52, 0.72, 0.72, bx, bg + 0.3, bz, 0, 0, 0, 10, 1.1);
    cylAt(M.iron, 0.86, 0.44, 0.36, bx, bg + 0.84, bz, 0, 0, 0, 12, 1.0);
    torusAt(M.iron, 0.9, 0.07, bx, bg + 1.02, bz, 0, 0, 0, 14);
    for (let k = 0; k < 4; k++) {
      const a = k * 1.6;
      sphereAt(M.ember, 0.2, 0.14, 0.2, bx + Math.cos(a) * 0.14, bg + 1.0, bz + Math.sin(a) * 0.14, 0, 0, 0, 6);
    }
    addCampfireFlamesOnly(bx, bg + 1.05, bz, 0.75);
  }

  // 寨门据点（半山腰的栅寨）：大一些的木栅门楼 + 侧翼短栅 + 竖幅。
  {
    const gate = camps.find((c) => c.id === "stockade");
    if (gate) {
      const gz = gate.z + 6.2;
      const postX = 2.1;
      const lBase = heightAt(gate.x - postX, gz);
      const rBase = heightAt(gate.x + postX, gz);
      const top = Math.max(lBase, rBase) + 3.55;
      gateSpec = { gx: gate.x, gz, floor: heightAt(gate.x, gz), top, postX };
      for (const [px, base] of [[gate.x - postX, lBase], [gate.x + postX, rBase]] as const) {
        cylAt(M.stone, 0.72, 0.86, 0.4, px, base + 0.14, gz, 0, 0, 0, 10, 1.1);
        cylAt(M.bark, 0.28, 0.36, top + 0.45 - base, px, (top + 0.45 + base) / 2, gz, 0, 0, 0, 10, 1.3);
        for (const hy of [1.0, 2.2]) torusAt(M.rope, 0.42, 0.055, px, base + hy, gz, 0, 0, 0, 10);
      }
      boxAt(M.timber, postX * 2 + 0.9, 0.32, 0.38, gate.x, top + 0.08, gz, 0, 0, 0, 1.7);
      boxAt(M.bark, postX * 2 + 2.1, 0.24, 0.32, gate.x, top + 0.72, gz, 0, 0, 0, 1.7);
      for (const side of [-1, 1]) {
        boxAt(M.timber, 0.95, 0.22, 0.3, gate.x + side * (postX + 1.25), top + 0.86, gz, 0, 0, side * 0.4, 1.5);
        boxAt(M.pale, 0.3, 0.14, 0.36, gate.x + side * postX, top + 0.32, gz, 0, 0, 0, 1.3);
        // 侧翼短栅。
        for (let i = 1; i <= 5; i++) {
          const fx = gate.x + side * (postX + 0.55 + i * 0.56);
          const gy = heightAt(fx, gz);
          cylAt(M.bark, 0.14, 0.22, 2.0 - i * 0.08, fx, gy + (2.0 - i * 0.08) / 2 - 0.04, gz - i * 0.1, 0, 0, (i % 2 ? 1 : -1) * 0.03, 7, 1.2);
          cylAt(M.pale, 0.01, 0.16, 0.3, fx, gy + 2.0 - i * 0.08 + 0.08, gz - i * 0.1, 0, 0, 0, 7, 1.0);
        }
      }
      // 门楼小茅顶。
      const ridgeY = top + 1.45;
      for (const sz of [-1, 1]) {
        boxAt(M.thatch, postX * 2 + 2.4, 0.17, 1.05, gate.x, ridgeY - 0.34, gz + sz * 0.5, sz * 0.52, 0, 0, 1.4);
        for (let k = -2; k <= 2; k++) {
          const rx = gate.x + k * 1.05;
          beam(M.pale, rx, ridgeY - 0.02, gz + sz * 0.1, rx, ridgeY - 0.92, gz + sz * 1.05, 0.07, 0.08);
        }
      }
      const ridge = cylPart(postX * 2 + 2.6, 0.26, 0.26, 8);
      place(ridge, gate.x, ridgeY + 0.02, gz, 0, 0, Math.PI / 2);
      B.keep(M.bark, ridge);
      const style = FLAG_STYLE.stockade;
      const bannerMat = M.banner("stockade-gate", style.base, style.trim, style.glyph, style.motif, 256, 448);
      gateBannerMat = bannerMat;
      for (const side of [-1, 1]) {
        const bx = gate.x + side * (postX - 0.45);
        boxAt(M.pale, 0.72, 0.06, 0.06, bx, top - 0.08, gz + 0.26);
        gateBannerMeshes.push(addCloth(bannerMat, 0.64, 1.9, "hang", bx, top - 0.1, gz + 0.27, 0, side * 1.1 + 0.2, 0.08, 5, 5));
      }
    }
  }

  mark("arch-merge2-in");
  casters.push(...B.merge(`camp-cg-${camps.map((c) => c.id).join("-")}`));
  mark("arch-merge2-out");
  }

  // 火苗/火星合批（在本次要建的营火摆完之后建，实例数一次定好）。
  // 山顶寨与各据点分批懒建，网格名带上所属批次避免重名。
  const batchTag = scope === "summit" ? "summit" : camps.map((c) => c.id).join("-");
  const flameBatch = makeEmberBatch(`ember-flames-${batchTag}`, M.flame, flameItems);
  const sparkBatch = makeEmberBatch(`ember-sparks-${batchTag}`, M.spark, sparkItems);
  const emberScale = new Vector3();
  const emberQuat = new Quaternion();
  const emberPos = new Vector3();
  const emberMat = new Matrix();

  function updateEmberBatch(batch: EmberBatch, kind: "flame" | "spark", time: number, camX: number, camZ: number) {
    const { items, data } = batch;
    for (let i = 0; i < items.length; i++) {
      const e = items[i];
      let px = e.x;
      let py = e.y;
      let pz = e.z;
      let sx = e.size;
      let sy = e.size;
      let sz = e.size;
      if (kind === "flame") {
        sx *= 0.92 + 0.14 * Math.sin(time * 9.4 * e.speed + e.phase);
        sy *= 0.96 + 0.18 * Math.sin(time * 12.1 * e.speed + e.phase * 1.7) + 0.05 * Math.sin(time * 19 * e.speed + e.phase);
        px += Math.sin(time * 5.1 + e.phase) * 0.03;
        py += Math.sin(time * 7.3 + e.phase) * 0.045;
        pz += Math.cos(time * 4.4 + e.phase) * 0.03;
      } else {
        const cyc = (time * e.speed + e.phase) % 1;
        const drift = Math.sin(cyc * 6 + e.phase * 9) * 0.28;
        px += drift * cyc;
        py += cyc * 2.1;
        pz += Math.cos(cyc * 5 + e.phase * 7) * 0.25 * cyc;
        const s = cyc < 0.9 ? e.size * (1 - cyc * 0.75) * (0.6 + 0.4 * Math.sin(time * 20 + e.phase * 11)) : 0;
        sx = sy = sz = s;
      }
      Quaternion.RotationAxisToRef(Y_AXIS, Math.atan2(camX - px, camZ - pz), emberQuat);
      emberScale.set(sx, sy, sz);
      emberPos.set(px, py, pz);
      Matrix.ComposeToRef(emberScale, emberQuat, emberPos, emberMat);
      emberMat.copyToArray(data, i * 16);
    }
    batch.mesh.thinInstanceBufferUpdated("matrix");
  }

  /** WP3：寨门门板/门闩懒建。每扇门 = 竖板 + 横档 + 铁带（按材质合批），挂在铰链节点下随开门角旋转。 */
  function ensureGateRig() {
    if (gateRig || !gateSpec) return;
    const { gx, gz, floor, top, postX } = gateSpec;
    const leafW = postX - 0.26;
    const leafH = Math.max(2.6, top - floor - 0.5);
    const hinge = postX - 0.18;
    const leafBottom = floor + 0.05;
    const buildLeaf = (name: string, sign: 1 | -1): TransformNode => {
      const LB = makePartBatch(scene);
      const addBox = (mat: StandardMaterial, w: number, h: number, d: number, x: number, y: number, z: number, uvm = 1.3) => {
        const m = boxPart(w, h, d);
        scaleUV(m, Math.max(0.15, w / uvm), Math.max(0.15, h / uvm));
        m.position.set(x, y, z);
        LB.keep(mat, m);
      };
      const planks = 5;
      const pw = leafW / planks;
      for (let i = 0; i < planks; i++) {
        addBox(M.planks, pw - 0.02, leafH, 0.12, sign * (i + 0.5) * pw, leafH / 2, 0);
      }
      for (const yy of [leafH * 0.22, leafH * 0.78]) {
        addBox(M.timber, leafW * 0.98, 0.17, 0.17, sign * leafW * 0.5, yy, 0.08, 1.4);
        addBox(M.timber, leafW * 0.98, 0.17, 0.17, sign * leafW * 0.5, yy, -0.08, 1.4);
      }
      for (const u of [0.18, 0.82]) {
        addBox(M.iron, 0.085, leafH * 0.96, 0.03, sign * leafW * u, leafH / 2, 0.145, 1.0);
        addBox(M.iron, 0.085, leafH * 0.96, 0.03, sign * leafW * u, leafH / 2, -0.145, 1.0);
      }
      const pivot = new TransformNode(name, scene);
      pivot.position.set(gx + sign * hinge, leafBottom, gz);
      for (const m of LB.merge(name)) {
        m.parent = pivot;
        m.isPickable = false;
        m.receiveShadows = true;
      }
      return pivot;
    };
    const left = buildLeaf("stockade-gate-leaf-left", 1);
    const right = buildLeaf("stockade-gate-leaf-right", -1);
    // 门闩：横木一根 + 两头铁箍，挂在门外侧 (+z)；破闩/开门时倒下再隐藏。
    const bar = new TransformNode("stockade-gate-bar", scene);
    const barY = floor + 1.38;
    const barZ = gz + 0.3;
    bar.position.set(gx, barY, barZ);
    const BB = makePartBatch(scene);
    const beamPart = boxPart(postX * 2 - 0.1, 0.26, 0.22);
    scaleUV(beamPart, 2.2, 0.3);
    BB.keep(M.timber, beamPart);
    for (const side of [-1, 1]) {
      const cap = boxPart(0.34, 0.34, 0.28);
      scaleUV(cap, 0.4, 0.4);
      cap.position.set(side * (postX - 0.32), 0, 0);
      BB.keep(M.iron, cap);
    }
    for (const m of BB.merge("stockade-gate-bar")) {
      m.parent = bar;
      m.isPickable = false;
    }
    const meshes = [...left.getChildMeshes(false), ...right.getChildMeshes(false), ...bar.getChildMeshes(false)] as Mesh[];
    gateRig = { left, right, bar, meshes, barBaseY: barY, barBaseZ: barZ };
    // 初始位形：已开门/已破闩时不再播放关门/完好状态。
    gateOpenT = gateOpen ? 1 : 0;
    gateBarFallT = gateOpen || gateBarBroken ? 1 : 0;
  }

  function setGate(enabled: boolean, open: boolean, barBroken: boolean) {
    if (!gateSpec) return;
    gateEnabled = enabled;
    gateOpen = open;
    gateBarBroken = barBroken;
    if (enabled) ensureGateRig();
    const rig = gateRig;
    if (!rig) return;
    rig.left.setEnabled(enabled);
    rig.right.setEnabled(enabled);
    if (!enabled) {
      rig.bar.setEnabled(false);
      gateOpenT = 0;
      gateBarFallT = 0;
      return;
    }
    if (!open && !barBroken) {
      // 关门/完好：门闩回到初始位（死亡重生或 reset 后）。
      gateBarFallT = 0;
      rig.bar.position.set(gateSpec.gx, rig.barBaseY, rig.barBaseZ);
      rig.bar.rotation.z = 0;
      rig.bar.setEnabled(true);
    } else {
      rig.bar.setEnabled(gateBarFallT < 1);
    }
  }

  function setTowerLampOff(off: boolean) {
    if (towerLampOff === off) return;
    towerLampOff = off;
    for (const m of towerLampMeshes) m.setEnabled(!off);
  }

  // —— 每帧更新 ——
  function update(time: number, dt: number) {
    // WP3：寨门开合与门闩倒下（门板向内转约 106°；门闩倒下 0.7 s 后隐藏）。
    if (gateRig && gateSpec && gateEnabled) {
      gateOpenT = gateOpen ? Math.min(1, gateOpenT + dt / 1.15) : 0;
      const e = gateOpenT * gateOpenT * (3 - 2 * gateOpenT);
      const angle = e * 1.85;
      gateRig.left.rotation.y = angle;
      gateRig.right.rotation.y = -angle;
      if (gateBarBroken || gateOpen) gateBarFallT = Math.min(1, gateBarFallT + dt / 0.7);
      const fall = gateBarFallT;
      gateRig.bar.position.set(gateSpec.gx, gateRig.barBaseY - fall * fall * 4.2, gateRig.barBaseZ + fall * 0.35);
      gateRig.bar.rotation.z = -fall * 0.9;
      gateRig.bar.setEnabled(fall < 1);
    }
    // 旗幡与竖幅。
    for (const c of cloths) {
      const pos = c.pos;
      pos.set(c.base);
      for (let iy = 0; iy <= c.segY; iy++) {
        for (let ix = 0; ix <= c.segX; ix++) {
          const u = ix / c.segX;
          const v = iy / c.segY;
          const i = (iy * (c.segX + 1) + ix) * 3;
          if (c.mode === "fly") {
            const w1 = Math.sin(u * 7.5 - time * 4.2 + v * 1.6 + c.phase);
            const w2 = Math.sin(u * 3.4 + v * 2.1 + time * 2.2 + c.phase * 1.7);
            const wave = w1 * 0.62 + w2 * 0.38;
            pos[i + 2] = wave * c.amp * (0.12 + 0.88 * u);
            pos[i + 1] = c.base[i + 1] - u * Math.abs(wave) * 0.07 + Math.sin(u * 4 - time * 3 + c.phase) * 0.03 * u;
          } else {
            const w1 = Math.sin(v * 5.5 - time * 2.6 + u * 2.2 + c.phase);
            const w2 = Math.sin(v * 9.2 + time * 1.9 + c.phase * 0.7);
            pos[i + 2] = (w1 * 0.6 + w2 * 0.4) * c.amp * (0.22 + 0.78 * v) * (0.5 + 0.5 * u);
            pos[i] = c.base[i] + Math.sin(v * 4 + time * 2 + c.phase) * 0.025 * v;
          }
        }
      }
      c.mesh.updateVerticesData(VertexBuffer.PositionKind, pos);
      VertexData.ComputeNormals(pos, c.indices, c.nrm);
      c.mesh.updateVerticesData(VertexBuffer.NormalKind, c.nrm);
    }
    // 火苗、火星（thin instance 矩阵）与烟柱。
    const cam = scene.activeCamera;
    const camX = cam ? cam.globalPosition.x : 0;
    const camZ = cam ? cam.globalPosition.z : 0;
    if (flameBatch) updateEmberBatch(flameBatch, "flame", time, camX, camZ);
    if (sparkBatch) updateEmberBatch(sparkBatch, "spark", time, camX, camZ);
    for (const s of smokes) {
      const cyc = (time * s.speed + s.phase) % 1;
      const scale = s.size * (0.5 + cyc * 1.7);
      s.mesh.position.set(s.base.x + Math.sin(cyc * 3.1 + s.phase * 5) * 0.55 * cyc + cyc * 0.4, s.base.y + cyc * 3.6, s.base.z + Math.cos(cyc * 2.4 + s.phase * 3) * 0.35 * cyc);
      s.mesh.scaling.set(scale, scale, scale);
      s.mesh.rotation.y = time * 0.15 + s.phase * 6;
      s.mesh.visibility = Math.sin(Math.PI * cyc) * 0.62;
    }
    // 灯笼与火光的明暗呼吸。WP4：望楼灯单独熄灭（不跟着火盆只压暗到 12%）。
    for (const l of lights) {
      const flicker = 0.86 + 0.1 * Math.sin(time * l.speed + l.phase) + 0.06 * Math.sin(time * l.speed * 2.7 + l.phase * 2.1);
      l.light.intensity = l.lamp && towerLampOff ? 0 : l.base * flicker * (partCleared ? 0.12 : 1);
    }
  }

  const clearedMat = M.banner("cleared-camp", "#2f5a3a", "#e0d6a0", "义", "seal", 384, 256);
  const summitClearedMat = M.banner("summit-cleared-gate", "#2f5a3a", "#e0d6a0", "义", "mountain", 256, 448);
  function setCleared(campId: string, cleared: boolean) {
    if (clearedState.get(campId) === cleared) return;
    clearedState.set(campId, cleared);
    if (campId === ownCampId) {
      partCleared = cleared;
      if (flameBatch) flameBatch.mesh.setEnabled(!cleared);
      if (sparkBatch) sparkBatch.mesh.setEnabled(!cleared);
      for (const s of smokes) s.mesh.setEnabled(!cleared);
    }
    // 寨门据点：门楼两侧的「寨」字竖幅随清寨换成「义」。
    if (campId === "stockade" && gateBannerMeshes.length && gateBannerMat) {
      if (cleared && !gateBannerClearedMat) {
        gateBannerClearedMat = M.banner("stockade-gate-cleared", "#2f5a3a", "#e0d6a0", "义", "gate", 256, 448);
      }
      for (const mesh of gateBannerMeshes) mesh.material = cleared && gateBannerClearedMat ? gateBannerClearedMat : gateBannerMat;
    }
    const refKey = campId === "summit" ? "summit-gate" : campId;
    const refs = flagRefs.get(refKey);
    if (!refs) return;
    const next = cleared ? (campId === "summit" ? summitClearedMat : clearedMat) : null;
    for (const ref of refs) ref.mesh.material = next ?? ref.mat;
  }

  return { update, setCleared, setGate, setTowerLampOff, casters };
}
