// 会战沙盘的渲染层（与 battlefield.ts 数据层配对）。
//
// 做法：Tier-1 程序化低模士兵（躯干/头/盔/腿/盾/枪/弓/旗全部由方盒与棱锥拼成，顶点色烘焙），
// 每队一个 thin-instance 网格（每方每兵种一份模板几何：blade / shield / spear / archer / banner ×
// ally / enemy = 10 份），18 队 ≈ 18 次 draw call、198 个实例；只有队锚点/存活数/交战节拍变化的
// 队才重写实例矩阵。配色沿用山地的水墨低饱和：我军青绿/橄榄/赭黄，敌军暗红/黑/褐。
//
// 对外：createBattlefield(scene, M) → { setEnabled, update(dt, state), dispose, snapshot }。

import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import { heightAt } from "./terrain.ts";
import type { BattleSquad, BattleState, Faction, UnitVariant } from "./battlefield.ts";

type V3 = [number, number, number];
type RGB = [number, number, number];

type Palette = {
  primary: RGB;
  secondary: RGB;
  accent: RGB;
  leather: RGB;
  helmet: RGB;
  skin: RGB;
  shieldFace: RGB;
  shieldRim: RGB;
  flag: RGB;
  flagTrim: RGB;
};

const SKIN: RGB = [0.8, 0.64, 0.5];
const STEEL: RGB = [0.8, 0.82, 0.84];
const WOOD: RGB = [0.45, 0.31, 0.18];
const STRING: RGB = [0.86, 0.82, 0.7];

// 我军（青绿 / 橄榄 / 赭黄）
const ALLY: Palette = {
  primary: [0.13, 0.47, 0.44],
  secondary: [0.4, 0.45, 0.21],
  accent: [0.84, 0.65, 0.26],
  leather: [0.3, 0.25, 0.16],
  helmet: [0.68, 0.72, 0.72],
  skin: SKIN,
  shieldFace: [0.84, 0.65, 0.26],
  shieldRim: [0.07, 0.27, 0.26],
  flag: [0.1, 0.52, 0.48],
  flagTrim: [0.88, 0.7, 0.3],
};

// 敌军（暗红 / 黑 / 褐）
const ENEMY: Palette = {
  primary: [0.5, 0.11, 0.1],
  secondary: [0.17, 0.16, 0.17],
  accent: [0.46, 0.29, 0.15],
  leather: [0.16, 0.12, 0.1],
  helmet: [0.25, 0.23, 0.24],
  skin: SKIN,
  shieldFace: [0.46, 0.1, 0.09],
  shieldRim: [0.08, 0.075, 0.075],
  flag: [0.48, 0.1, 0.09],
  flagTrim: [0.1, 0.09, 0.09],
};

const VARIANT_ORDER: readonly UnitVariant[] = ["blade", "shield", "spear", "archer", "banner"];
const FACTION_ORDER: readonly Faction[] = ["ally", "enemy"];

type Geo = { pos: number[]; nrm: number[]; col: number[]; idx: number[] };

function rotVec(x: number, y: number, z: number, rx: number, ry: number, rz: number): V3 {
  if (rx) {
    const c = Math.cos(rx);
    const s = Math.sin(rx);
    const ny = y * c - z * s;
    const nz = y * s + z * c;
    y = ny;
    z = nz;
  }
  if (rz) {
    const c = Math.cos(rz);
    const s = Math.sin(rz);
    const nx = x * c - y * s;
    const ny = x * s + y * c;
    x = nx;
    y = ny;
  }
  if (ry) {
    const c = Math.cos(ry);
    const s = Math.sin(ry);
    const nx = x * c + z * s;
    const nz = -x * s + z * c;
    x = nx;
    z = nz;
  }
  return [x, y, z];
}

function pushVert(g: Geo, p: V3, n: V3, c: RGB): number {
  const i = g.pos.length / 3;
  g.pos.push(p[0], p[1], p[2]);
  g.nrm.push(n[0], n[1], n[2]);
  g.col.push(c[0], c[1], c[2], 1);
  return i;
}

/** 轴对齐方盒（可选欧拉旋转：先 X 再 Z 后 Y），六面各 4 顶点，面法线朝外。 */
function addBox(g: Geo, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, col: RGB, rx = 0, ry = 0, rz = 0): void {
  const h: V3 = [sx / 2, sy / 2, sz / 2];
  const faces: { d: V3; u: V3; v: V3 }[] = [
    { d: [1, 0, 0], u: [0, 1, 0], v: [0, 0, 1] },
    { d: [-1, 0, 0], u: [0, 1, 0], v: [0, 0, -1] },
    { d: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1] },
    { d: [0, -1, 0], u: [1, 0, 0], v: [0, 0, -1] },
    { d: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
    { d: [0, 0, -1], u: [1, 0, 0], v: [0, -1, 0] },
  ];
  for (const f of faces) {
    const n = rotVec(f.d[0], f.d[1], f.d[2], rx, ry, rz);
    const dc: V3 = [f.d[0] * h[0], f.d[1] * h[1], f.d[2] * h[2]];
    const hu = Math.abs(f.u[0]) * h[0] + Math.abs(f.u[1]) * h[1] + Math.abs(f.u[2]) * h[2];
    const hv = Math.abs(f.v[0]) * h[0] + Math.abs(f.v[1]) * h[1] + Math.abs(f.v[2]) * h[2];
    const base = g.pos.length / 3;
    const signs: [number, number][] = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    for (const [su, sv] of signs) {
      const lx = dc[0] + f.u[0] * hu * su + f.v[0] * hv * sv;
      const ly = dc[1] + f.u[1] * hu * su + f.v[1] * hv * sv;
      const lz = dc[2] + f.u[2] * hu * su + f.v[2] * hv * sv;
      const p = rotVec(lx, ly, lz, rx, ry, rz);
      pushVert(g, [cx + p[0], cy + p[1], cz + p[2]], n, col);
    }
    g.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

/** 四棱锥（枪尖 / 盔顶 / 旗杆首）：底面中心在 (cx,cy,cz)，尖端沿 +Y。 */
function addPyramid(g: Geo, cx: number, cy: number, cz: number, bw: number, bd: number, height: number, col: RGB, rx = 0, ry = 0, rz = 0): void {
  const hw = bw / 2;
  const hd = bd / 2;
  const corners: V3[] = [
    [-hw, 0, -hd],
    [hw, 0, -hd],
    [hw, 0, hd],
    [-hw, 0, hd],
  ];
  const center: V3 = [cx, cy + height * 0.35, cz];
  for (let k = 0; k < 4; k++) {
    const a = rotVec(corners[k][0], 0, corners[k][2], rx, ry, rz);
    const b = rotVec(corners[(k + 1) % 4][0], 0, corners[(k + 1) % 4][2], rx, ry, rz);
    const apex = rotVec(0, height, 0, rx, ry, rz);
    const pa: V3 = [cx + a[0], cy + a[1], cz + a[2]];
    const pb: V3 = [cx + b[0], cy + b[1], cz + b[2]];
    const pc: V3 = [cx + apex[0], cy + apex[1], cz + apex[2]];
    const e1: V3 = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
    const e2: V3 = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
    let n: V3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    n = [n[0] / len, n[1] / len, n[2] / len];
    const fc: V3 = [(pa[0] + pb[0] + pc[0]) / 3, (pa[1] + pb[1] + pc[1]) / 3, (pa[2] + pb[2] + pc[2]) / 3];
    const out: V3 = [fc[0] - center[0], fc[1] - center[1], fc[2] - center[2]];
    if (n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0) n = [-n[0], -n[1], -n[2]];
    const base = pushVert(g, pa, n, col);
    pushVert(g, pb, n, col);
    pushVert(g, pc, n, col);
    g.idx.push(base, base + 1, base + 2);
  }
}

function addSword(g: Geo, hx: number, hy: number, hz: number, len: number, rx: number, guard: RGB): void {
  const dy = Math.cos(rx);
  const dz = Math.sin(rx);
  addBox(g, hx, hy + dy * len * 0.5, hz + dz * len * 0.5, 0.08, len, 0.045, STEEL, rx);
  addBox(g, hx, hy + dy * 0.05, hz + dz * 0.05, 0.26, 0.07, 0.1, guard, rx);
  addBox(g, hx, hy - dy * 0.12, hz - dz * 0.12, 0.055, 0.24, 0.055, WOOD, rx);
}

function addBody(g: Geo, pal: Palette, withHelmet: boolean): void {
  // 腿 + 靴
  addBox(g, -0.14, 0.42, 0, 0.17, 0.72, 0.2, pal.leather);
  addBox(g, 0.14, 0.42, 0, 0.17, 0.72, 0.2, pal.leather);
  addBox(g, -0.14, 0.09, 0.04, 0.19, 0.18, 0.28, pal.secondary);
  addBox(g, 0.14, 0.09, 0.04, 0.19, 0.18, 0.28, pal.secondary);
  // 战袍（主色）
  addBox(g, 0, 1.06, 0, 0.58, 0.64, 0.32, pal.primary);
  // 下摆（副色）+ 腰带（点缀色）
  addBox(g, 0, 0.7, 0, 0.52, 0.24, 0.34, pal.secondary);
  addBox(g, 0, 0.82, 0, 0.62, 0.09, 0.36, pal.accent);
  // 肩甲
  addBox(g, -0.39, 1.32, 0, 0.24, 0.14, 0.34, pal.secondary);
  addBox(g, 0.39, 1.32, 0, 0.24, 0.14, 0.34, pal.secondary);
  // 手臂
  addBox(g, -0.38, 1.04, 0.04, 0.16, 0.52, 0.18, pal.primary);
  addBox(g, 0.38, 1.04, 0.04, 0.16, 0.52, 0.18, pal.primary);
  // 颈 + 头
  addBox(g, 0, 1.43, 0, 0.16, 0.12, 0.16, pal.skin);
  addBox(g, 0, 1.59, 0.01, 0.28, 0.3, 0.28, pal.skin);
  if (withHelmet) {
    addBox(g, 0, 1.77, 0, 0.34, 0.15, 0.34, pal.helmet);
    addBox(g, 0, 1.67, 0.15, 0.06, 0.2, 0.06, pal.helmet);
    addBox(g, 0, 1.88, -0.02, 0.1, 0.14, 0.26, pal.accent);
  }
}

function buildTemplate(variant: UnitVariant, faction: Faction): Geo {
  const pal = faction === "ally" ? ALLY : ENEMY;
  const g: Geo = { pos: [], nrm: [], col: [], idx: [] };
  switch (variant) {
    case "blade": {
      addBody(g, pal, true);
      // 背后披巾（点缀色 → 远看是一道亮色剪影）
      addBox(g, 0, 1.16, -0.2, 0.46, 0.5, 0.06, pal.accent);
      addSword(g, 0.46, 1.04, 0.2, 1.05, 0.62, pal.accent);
      break;
    }
    case "shield": {
      addBody(g, pal, true);
      // 大盾：深色盾缘 + 阵营盾面 + 盾心
      addBox(g, -0.36, 1.06, 0.33, 0.72, 1.04, 0.07, pal.shieldRim, 0.06, -0.34, 0);
      addBox(g, -0.36, 1.06, 0.38, 0.6, 0.9, 0.07, pal.shieldFace, 0.06, -0.34, 0);
      addBox(g, -0.36, 1.06, 0.43, 0.2, 0.2, 0.07, pal.shieldRim, 0.06, -0.34, 0);
      addSword(g, 0.46, 1.0, 0.22, 0.72, 0.52, pal.leather);
      break;
    }
    case "spear": {
      addBody(g, pal, true);
      // 长枪：杆高过头顶近一米，枪尖 + 枪缨
      addBox(g, 0.43, 1.6, 0.3, 0.06, 2.95, 0.06, WOOD, 0.16, 0, 0);
      addBox(g, 0.43, 2.92, 0.51, 0.18, 0.18, 0.12, pal.accent, 0.16, 0, 0);
      addPyramid(g, 0.43, 2.99, 0.53, 0.18, 0.08, 0.46, STEEL, 0.16, 0, 0);
      // 前伸的左手（扶枪）
      addBox(g, -0.26, 1.14, 0.3, 0.15, 0.16, 0.44, pal.primary, 0.25, 0.15, 0);
      break;
    }
    case "archer": {
      addBody(g, pal, false);
      // 兜帽 + 后垂帽尾
      addBox(g, 0, 1.73, -0.01, 0.33, 0.16, 0.33, pal.secondary);
      addBox(g, 0, 1.55, -0.17, 0.2, 0.3, 0.08, pal.secondary);
      // 弓（左手）：上弦、握把、下弦、弓弦
      addBox(g, -0.42, 1.5, 0.38, 0.06, 0.44, 0.07, WOOD, -0.32, 0, 0);
      addBox(g, -0.42, 1.3, 0.45, 0.075, 0.22, 0.085, pal.accent);
      addBox(g, -0.42, 1.1, 0.38, 0.06, 0.44, 0.07, WOOD, 0.32, 0, 0);
      addBox(g, -0.42, 1.3, 0.32, 0.02, 0.86, 0.02, STRING);
      // 箭袋 + 箭羽
      addBox(g, 0.18, 1.18, -0.24, 0.16, 0.54, 0.14, pal.leather, 0, 0, 0.28);
      addBox(g, 0.25, 1.46, -0.25, 0.16, 0.14, 0.12, pal.accent, 0, 0, 0.28);
      break;
    }
    case "banner": {
      addBody(g, pal, true);
      // 旗杆 + 大旗（主色）+ 旗尾条（点缀色）+ 杆首
      addBox(g, 0.36, 1.98, 0.22, 0.075, 3.72, 0.075, WOOD);
      addBox(g, 0.36 + 0.56, 3.36, 0.22, 1.08, 0.72, 0.05, pal.flag);
      addBox(g, 0.36 + 0.56, 3.36, 0.24, 1.08, 0.12, 0.06, pal.flagTrim);
      addBox(g, 0.36 + 1.13, 3.36, 0.22, 0.1, 0.76, 0.07, pal.flagTrim);
      addPyramid(g, 0.36, 3.82, 0.22, 0.18, 0.09, 0.36, STEEL);
      break;
    }
  }
  return g;
}

export type BattleRenderSnapshot = {
  enabled: boolean;
  meshes: number;
  instances: number;
  activeInstances: number;
  squads: number;
  templates: number;
  variants: string[];
  factions: string[];
  matrixUpdates: number;
  updatedSquads: number;
  time: number;
};

export type BattlefieldRender = {
  setEnabled(enabled: boolean): void;
  update(dt: number, state: BattleState): void;
  dispose(): void;
  readonly snapshot: BattleRenderSnapshot;
};

type SquadMesh = {
  mesh: Mesh;
  data: Float32Array;
  sig: string;
  alive: number;
  side: Faction;
  variant: UnitVariant;
};

const UNITS_PER_SQUAD = 11;

export function createBattlefield(scene: Scene, _M: unknown): BattlefieldRender {
  let enabled = true;
  const material = new StandardMaterial("battle-soldier", scene);
  material.diffuseColor = Color3.White();
  material.specularColor = new Color3(0.05, 0.05, 0.05);
  material.specularPower = 12;
  material.backFaceCulling = false;
  material.twoSidedLighting = true;
  material.maxSimultaneousLights = 4;

  const templates = new Map<string, Geo>();
  const squads = new Map<string, SquadMesh>();
  let disposed = false;
  let matrixUpdates = 0;
  let updatedSquads = 0;
  let lastTime = 0;

  const scale = new Vector3(1, 1, 1);
  const pos = new Vector3();
  const quat = new Quaternion();
  const m4 = new Matrix();

  function templateFor(variant: UnitVariant, faction: Faction): Geo {
    const key = `${faction}:${variant}`;
    let geo = templates.get(key);
    if (!geo) {
      geo = buildTemplate(variant, faction);
      templates.set(key, geo);
    }
    return geo;
  }

  function createSquadMesh(q: BattleSquad): SquadMesh {
    const geo = templateFor(q.variant, q.faction);
    const mesh = new Mesh(`battle-squad-${q.id}`, scene);
    const vd = new VertexData();
    vd.positions = geo.pos;
    vd.normals = geo.nrm;
    vd.colors = geo.col;
    vd.indices = geo.idx;
    vd.applyToMesh(mesh);
    mesh.material = material;
    mesh.isPickable = false;
    mesh.receiveShadows = false;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.hasVertexAlpha = false;
    const data = new Float32Array(UNITS_PER_SQUAD * 16);
    mesh.thinInstanceSetBuffer("matrix", data, 16, false);
    mesh.thinInstanceCount = 0;
    mesh.thinInstanceEnablePicking = false;
    mesh.setEnabled(enabled);
    const rec: SquadMesh = { mesh, data, sig: "", alive: 0, side: q.side, variant: q.variant };
    squads.set(q.id, rec);
    return rec;
  }

  function writeSquad(rec: SquadMesh, q: BattleSquad): void {
    const engaging = q.state === "engage";
    const t = lastTime;
    let n = 0;
    for (const u of q.units) {
      if (!u.alive) continue;
      const x = u.x;
      const z = u.z;
      const y = heightAt(x, z);
      const sway = engaging ? Math.sin(t * 8.5 + u.phase * 6.2832) : 0;
      const lean = engaging ? sway * 0.09 : 0;
      const hop = engaging ? Math.max(0, sway) * 0.07 : 0;
      Quaternion.RotationYawPitchRollToRef(u.yaw, 0, lean, quat);
      pos.set(x, y + hop, z);
      Matrix.ComposeToRef(scale, quat, pos, m4);
      m4.copyToArray(rec.data, n * 16);
      n++;
    }
    rec.alive = n;
    rec.mesh.thinInstanceBufferUpdated("matrix");
    rec.mesh.thinInstanceCount = n;
    rec.mesh.setEnabled(enabled && n > 0);
    matrixUpdates++;
    updatedSquads++;
  }

  function update(dt: number, state: BattleState): void {
    if (disposed) return;
    void dt;
    lastTime = state.time;
    updatedSquads = 0;
    if (!enabled) return;
    for (const side of FACTION_ORDER) {
      const army = state.armies[side];
      for (const q of army.squads) {
        let rec = squads.get(q.id);
        if (!rec) rec = createSquadMesh(q);
        const engaging = q.state === "engage";
        const beat = engaging ? Math.round(state.time * 8) : 0;
        const sig = `${q.anchorX.toFixed(2)},${q.anchorZ.toFixed(2)},${q.alive},${q.state},${q.yaw.toFixed(2)},${beat}`;
        if (sig === rec.sig) continue;
        rec.sig = sig;
        writeSquad(rec, q);
      }
    }
  }

  return {
    setEnabled(on: boolean) {
      enabled = on;
      for (const rec of squads.values()) rec.mesh.setEnabled(on && rec.alive > 0);
    },
    update,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const rec of squads.values()) rec.mesh.dispose();
      squads.clear();
      templates.clear();
      material.dispose();
    },
    get snapshot(): BattleRenderSnapshot {
      let instances = 0;
      let active = 0;
      for (const rec of squads.values()) {
        instances += UNITS_PER_SQUAD;
        active += rec.mesh.isEnabled() ? rec.alive : 0;
      }
      return {
        enabled,
        meshes: squads.size,
        instances,
        activeInstances: active,
        squads: squads.size,
        templates: templates.size,
        variants: [...VARIANT_ORDER],
        factions: [...FACTION_ORDER],
        matrixUpdates,
        updatedSquads,
        time: lastTime,
      };
    },
  };
}
