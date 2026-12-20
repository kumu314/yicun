// 静态建筑件的轻量合批：几何模板 + 变换累积 → 每材质一次 VertexData。
//
// 背景：山顶寨 + 五据点有 4,000 多个静态部件。旧路径每个部件都建一个真实 Mesh
// （几何、缓冲、世界矩阵），最后再 MergeMeshes —— 冷启动仅这一步就要 ~2 s。
// 这里用 Part 只记录「几何模板引用 + 位置/旋转/UV 缩放」，合并时逐顶点做四元数
// 旋转并写入每材质的扁平 Float32Array，再一次性 applyToMesh。几何本身仍由
// Babylon 官方 *VertexData 生成（与旧 CreateX 产物逐字一致），UV 由 scaleUV 缩放。

import { Vector3, Quaternion } from "@babylonjs/core/Maths/math.vector.js";
import { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData.js";
import type { Scene } from "@babylonjs/core/scene.js";
import type { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial.js";
import { CreateBoxVertexData } from "@babylonjs/core/Meshes/Builders/boxBuilder.js";
import { CreateCylinderVertexData } from "@babylonjs/core/Meshes/Builders/cylinderBuilder.js";
import { CreateSphereVertexData } from "@babylonjs/core/Meshes/Builders/sphereBuilder.js";
import { CreateTorusVertexData } from "@babylonjs/core/Meshes/Builders/torusBuilder.js";
import { CreateRibbonVertexData } from "@babylonjs/core/Meshes/Builders/ribbonBuilder.js";

type Geo = Readonly<{ p: Float32Array; n: Float32Array; u: Float32Array; i: number[] }>;

function toGeo(vd: VertexData): Geo {
  const raw = (a: Float32Array | number[] | null | undefined, name: string) => {
    if (!a) throw new Error(`part geometry missing ${name}`);
    return a instanceof Float32Array ? a : new Float32Array(a);
  };
  return {
    p: raw(vd.positions, "positions"),
    n: raw(vd.normals, "normals"),
    u: raw(vd.uvs, "uvs"),
    i: Array.from(vd.indices ?? []),
  };
}

/** 轻量部件：只有变换与几何模板引用，不进入场景、不建 GPU 缓冲。 */
export class Part {
  material: StandardMaterial | null = null;
  /** 平移（写回真实网格时以世界坐标直接落顶点）。 */
  readonly position = new Vector3();
  /** 欧拉角（仅未设 rotationQuaternion 时生效，顺序 YawPitchRoll(y, x, z)）。 */
  readonly rotation = new Vector3();
  rotationQuaternion: Quaternion | null = null;
  /** scaleUV 的 UV 倍率（合并时乘到模板 UV 上，模板本身可共享）。 */
  su = 1;
  sv = 1;
  readonly geo: Geo;
  constructor(geo: Geo) {
    this.geo = geo;
  }
}

const geoCache = new Map<string, Geo>();

function cached(key: string, make: () => VertexData): Geo {
  let g = geoCache.get(key);
  if (!g) {
    g = toGeo(make());
    geoCache.set(key, g);
  }
  return g;
}

export function boxPart(w: number, h: number, d: number): Part {
  return new Part(
    cached(`b:${w}:${h}:${d}`, () => CreateBoxVertexData({ width: w, height: h, depth: d })),
  );
}

export function cylPart(h: number, dTop: number, dBot: number, tess: number): Part {
  return new Part(
    cached(`c:${h}:${dTop}:${dBot}:${tess}`, () =>
      CreateCylinderVertexData({ height: h, diameterTop: dTop, diameterBottom: dBot, tessellation: tess }),
    ),
  );
}

export function spherePart(dx: number, dy: number, dz: number, seg: number): Part {
  return new Part(
    cached(`s:${dx}:${dy}:${dz}:${seg}`, () =>
      CreateSphereVertexData({ diameterX: dx, diameterY: dy, diameterZ: dz, segments: seg }),
    ),
  );
}

export function torusPart(diameter: number, thickness: number, tess: number): Part {
  return new Part(
    cached(`t:${diameter}:${thickness}:${tess}`, () =>
      CreateTorusVertexData({ diameter, thickness, tessellation: tess }),
    ),
  );
}

/** 旋转体（木桶）：复刻 CreateLathe 的 CAP_ALL + 闭合路径那条分支，再交 CreateRibbonVertexData 生成。 */
export function lathePart(shape: readonly Vector3[], tess: number): Part {
  const key = `l:${tess}:${shape.map((v) => `${v.x},${v.y}`).join(";")}`;
  return new Part(
    cached(key, () => {
      const step = (Math.PI * 2) / tess;
      const paths: Vector3[][] = [];
      for (let i = 0; i <= tess; i++) {
        const cos = Math.cos(i * step);
        const sin = Math.sin(i * step);
        const path: Vector3[] = [];
        path.push(new Vector3(0, shape[0].y, 0));
        path.push(new Vector3(cos * shape[0].x, shape[0].y, sin * shape[0].x));
        for (let p = 0; p < shape.length; p++) {
          path.push(new Vector3(cos * shape[p].x, shape[p].y, sin * shape[p].x));
        }
        const last = shape[shape.length - 1];
        path.push(new Vector3(cos * last.x, last.y, sin * last.x));
        path.push(new Vector3(0, last.y, 0));
        paths.push(path);
      }
      return CreateRibbonVertexData({ pathArray: paths, closeArray: true });
    }),
  );
}

/** 直接给定顶点的部件（山墙、匾额、攒尖顶）：法线未给时用 Babylon ComputeNormals 算一次。 */
export function rawPart(
  positions: number[],
  uvs: number[],
  indices: number[],
  normals?: number[],
): Part {
  let n: Float32Array;
  if (normals) {
    n = new Float32Array(normals);
  } else {
    n = new Float32Array(positions.length);
    VertexData.ComputeNormals(positions, indices, n);
  }
  return new Part({
    p: new Float32Array(positions),
    n,
    u: new Float32Array(uvs),
    i: indices.slice(),
  });
}

export type PartBatch = {
  keep(mat: StandardMaterial, part: Part): Part;
  merge(prefix: string): Mesh[];
};

/** 把一个材质桶里的 Part 合并成单个 Mesh（顶点已烘成世界坐标，旋转只作用于法线/顶点方向）。 */
function buildMerged(scene: Scene, name: string, mat: StandardMaterial, parts: Part[]): Mesh {
  let vCount = 0;
  let iCount = 0;
  for (const pt of parts) {
    vCount += pt.geo.p.length / 3;
    iCount += pt.geo.i.length;
  }
  const pos = new Float32Array(vCount * 3);
  const nrm = new Float32Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  const idx = vCount > 65535 ? new Uint32Array(iCount) : new Uint16Array(iCount);
  let vb = 0;
  let io = 0;

  for (const pt of parts) {
    const g = pt.geo;
    const gp = g.p;
    const gn = g.n;
    const gu = g.u;
    const gi = g.i;
    const nv = gp.length / 3;
    const px = pt.position.x;
    const py = pt.position.y;
    const pz = pt.position.z;
    const su = pt.su;
    const sv = pt.sv;
    let qx = 0;
    let qy = 0;
    let qz = 0;
    let qw = 1;
    const rq = pt.rotationQuaternion;
    if (rq) {
      qx = rq.x;
      qy = rq.y;
      qz = rq.z;
      qw = rq.w;
    } else {
      const r = pt.rotation;
      if (r.x !== 0 || r.y !== 0 || r.z !== 0) {
        const q = Quaternion.RotationYawPitchRoll(r.y, r.x, r.z);
        qx = q.x;
        qy = q.y;
        qz = q.z;
        qw = q.w;
      }
    }

    if (qx === 0 && qy === 0 && qz === 0) {
      // 无旋转（含 180° 翻转 qw=-1）：只平移。
      for (let v = 0; v < nv; v++) {
        const p = v * 3;
        const o = (vb + v) * 3;
        pos[o] = gp[p] + px;
        pos[o + 1] = gp[p + 1] + py;
        pos[o + 2] = gp[p + 2] + pz;
        nrm[o] = gn[p];
        nrm[o + 1] = gn[p + 1];
        nrm[o + 2] = gn[p + 2];
      }
    } else {
      for (let v = 0; v < nv; v++) {
        const p = v * 3;
        const o = (vb + v) * 3;
        const x = gp[p];
        const y = gp[p + 1];
        const z = gp[p + 2];
        const tx = 2 * (qy * z - qz * y);
        const ty = 2 * (qz * x - qx * z);
        const tz = 2 * (qx * y - qy * x);
        pos[o] = x + qw * tx + (qy * tz - qz * ty) + px;
        pos[o + 1] = y + qw * ty + (qz * tx - qx * tz) + py;
        pos[o + 2] = z + qw * tz + (qx * ty - qy * tx) + pz;
        const nx = gn[p];
        const ny = gn[p + 1];
        const nz = gn[p + 2];
        const ntx = 2 * (qy * nz - qz * ny);
        const nty = 2 * (qz * nx - qx * nz);
        const ntz = 2 * (qx * ny - qy * nx);
        nrm[o] = nx + qw * ntx + (qy * ntz - qz * nty);
        nrm[o + 1] = ny + qw * nty + (qz * ntx - qx * ntz);
        nrm[o + 2] = nz + qw * ntz + (qx * nty - qy * ntx);
      }
    }
    if (su !== 1 || sv !== 1) {
      for (let v = 0; v < nv; v++) {
        const uo = (vb + v) * 2;
        uv[uo] = gu[v * 2] * su;
        uv[uo + 1] = gu[v * 2 + 1] * sv;
      }
    } else {
      uv.set(gu, vb * 2);
    }
    for (let k = 0; k < gi.length; k++) idx[io++] = vb + gi[k];
    vb += nv;
  }

  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = pos;
  vd.normals = nrm;
  vd.uvs = uv;
  vd.indices = idx;
  vd.applyToMesh(mesh);
  mesh.material = mat;
  mesh.isPickable = false;
  mesh.receiveShadows = true;
  mesh.refreshBoundingInfo();
  return mesh;
}

export function makePartBatch(scene: Scene): PartBatch {
  const buckets = new Map<StandardMaterial, Part[]>();
  return {
    keep(mat, part) {
      part.material = mat;
      let list = buckets.get(mat);
      if (!list) buckets.set(mat, (list = []));
      list.push(part);
      return part;
    },
    merge(prefix: string) {
      const out: Mesh[] = [];
      for (const [mat, parts] of buckets) {
        if (!parts.length) continue;
        // 同一桶里的部件共用同一个材质，合并成一个 subMesh 就够；第 6 参必须为
        // false，否则会按源网格逐个子分，山顶寨曾一次留下 3,700+ 个 subMesh。
        out.push(buildMerged(scene, `${prefix}-${mat.name}`, mat, parts));
      }
      buckets.clear();
      return out;
    },
  };
}
