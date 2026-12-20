// 山地模式的地形内核。
//
// 设计约束（这一层是纯函数，渲染与物理共用同一份高度，不接受第二套真值）：
//   1. 完全确定性：没有 Math.random，只有整数哈希 + 值噪声，同一版代码永远生成同一座山。
//   2. 单位是米：高度、坡度、水位、行走半径都按现实尺度给。
//   3. 连续：512 × 512 m 一整座山，没有加载缝、没有分关传送。
//   4. 有一条人工踩出来的上山路：路径先成形，再把山体向路面「削」出缓坡，
//      但只影响路两侧 10 m，离开路面仍是原始山坡——所以路好走，山不好爬。
//
// 物理在 2 m 网格上做双线性采样；网格只在这里生成一次（模块加载时），
// 任何调用方都不得自行插值，否则物理与渲染会各算一套。

export const WORLD_HALF = 256;
export const WORLD_SIZE = WORLD_HALF * 2;
/** 物理与渲染共用的采样步长（米）。 */
export const GRID_STEP = 2;
const GRID = Math.round(WORLD_SIZE / GRID_STEP); // 256 段
const VERTS = GRID + 1; // 257 × 257

export const LAKE = {
  x: -96,
  z: 6,
  /** 盆底半径（岸线在盆底内部，水面不到这一圈）。 */
  radius: 44,
  /** 盆底高程与水面高程：水位落在盆底与岸肩之间，留出一圈沙滩。 */
  floor: 34,
  level: 41,
  /** 岸肩高程：上坡侧低、下坡侧高（冰碛垄把水兜住）。 */
  rimLow: 49.5,
  rimHigh: 54.5,
  /** 岸肩到垄顶的半径。 */
  rimAt: 47,
  /** 融回山体的距离：上坡侧短（冰斗后壁），下坡侧长（坝体外坡）。 */
  extentLow: 30,
  extentHigh: 26,
} as const;
export const START = { x: 0, z: 196 } as const;

// 上山路控制点（x, z）。山脚在南（+Z），主峰在北（-Z），折返五次。
// 路口宽度按 2.6 m 画，可走走廊放宽到 9 m；再往外就回到原始山坡。
const PATH_POINTS: readonly (readonly [number, number])[] = [
  [0, 214],
  [0, 194],
  [-10, 176],
  [-26, 158],
  [-34, 138],
  [-28, 118],
  [-8, 104],
  [18, 92],
  [38, 76],
  [46, 54],
  [40, 32],
  [22, 18],
  [0, 8],
  [-26, -4],
  [-38, -18],
  [-26, -34],
  [0, -42],
  [26, -52],
  [38, -68],
  [26, -84],
  [0, -92],
  [-26, -102],
  [-20, -114],
  [-9, -120],
  [-1, -127],
  [0, -140],
  [-2, -156],
];

const PATH_HALF_WIDTH = 2.6;
const PATH_BLEND = 30;

function clamp(value: number, low: number, high: number) {
  return value < low ? low : value > high ? high : value;
}

function smoothstep(t: number) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

// 32 位整数哈希 → [0,1)。不用 Math.random：地形必须可复现，回放与截图都对得上。
function hash2(ix: number, iz: number) {
  let h = Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise(x: number, z: number) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz) * 2 - 1;
}

function fbm(x: number, z: number, octaves: number) {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let fx = x;
  let fz = z;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(fx, fz) * amp;
    norm += amp;
    amp *= 0.5;
    fx *= 2.03;
    fz *= 1.97;
  }
  return sum / norm;
}

// 山体：南缓北陡的连续山块 + 三条支脊。
export function baseHeightAt(x: number, z: number) {
  // t: 0 = 山脚（z≈180），1 = 主峰（z≈-200）。北坡更陡，ts 单独放大。
  const t = clamp((180 - z) / 380, 0, 1);
  const climb = smoothstep(t) ** 1.12;
  // 山体横向收窄：越往上越窄，边缘落回丘陵。
  const wid = 235 - 95 * t;
  const lateral = clamp(1 - (x / wid) ** 2, 0, 1) ** 0.72;
  let h = 6 + 136 * climb * lateral;

  // 支脊与冲沟：低频 fbm 给山体骨架，高频给碎石感。越靠近山顶起伏越大。
  const ridge = fbm(x / 74, z / 66, 4);
  const detail = fbm(x / 21 + 13.7, z / 19 - 4.1, 3);
  h += ridge * (5 + 21 * climb) * lateral;
  h += detail * (1.1 + 2.4 * climb);

  // 三条支脊用椭圆高斯叠加，避免整座山变成光滑圆锥。
  const spur = (px: number, pz: number, sx: number, sz: number, amp: number) => {
    const d = ((x - px) / sx) ** 2 + ((z - pz) / sz) ** 2;
    return amp * Math.exp(-d);
  };
  h += spur(-92, -74, 62, 78, 34);
  h += spur(88, -112, 58, 62, 28);
  h += spur(118, 96, 54, 62, 20);

  return h;
}

export function rawHeightAt(x: number, z: number) {
  return lacustrine(x, z, baseHeightAt(x, z));
}

// 冰蚀湖：把山坡切成一个碗——盆底平缓，水位落在盆底与岸肩之间，
// 于是岸边留出一圈能走、能下水的沙滩；岸外是冰碛垄。
// 垄高与融回距离都按方位给：上坡侧低而短（很快接回冰斗后壁），
// 下坡侧高而长（把水兜住，坝体外坡也缓一些）。
const DOWNHILL_AZIMUTH = (135 * Math.PI) / 180;

function lacustrine(x: number, z: number, h: number) {
  const dx = x - LAKE.x;
  const dz = z - LAKE.z;
  const d = Math.hypot(dx, dz);
  if (d > LAKE.radius + LAKE.extentHigh) return h;
  // 方位权重：1 = 下坡侧（坝），0 = 上坡侧（冰斗后壁）。
  const w = clamp((Math.cos(Math.atan2(dz, dx) - DOWNHILL_AZIMUTH) + 1) / 2, 0, 1) ** 1.5;
  const crest = LAKE.rimLow + (LAKE.rimHigh - LAKE.rimLow) * w;
  const extent = LAKE.radius + LAKE.extentLow + (LAKE.extentHigh - LAKE.extentLow) * w;

  if (d <= LAKE.radius) {
    // 盆底：从 floor 平滑抬到岸肩。零坡度收口，入水处不会出现台阶。
    return LAKE.floor + (crest - LAKE.floor) * smoothstep(d / LAKE.radius);
  }
  if (d <= LAKE.rimAt) {
    return lerp(crest, crest + 0.6, smoothstep((d - LAKE.radius) / (LAKE.rimAt - LAKE.radius)));
  }
  return lerp(crest + 0.6, h, smoothstep((d - LAKE.rimAt) / (extent - LAKE.rimAt)));
}

// 路径：Catmull-Rom 采样 → 高程平滑 → 限制最大纵坡，再反向修一遍。
// 先有路再削山，保证「按路走一定上得去」，同时路外保持原始坡度。
function buildPath() {
  const dense: { x: number; z: number }[] = [];
  for (let i = 0; i < PATH_POINTS.length - 1; i++) {
    const p0 = PATH_POINTS[Math.max(0, i - 1)];
    const p1 = PATH_POINTS[i];
    const p2 = PATH_POINTS[i + 1];
    const p3 = PATH_POINTS[Math.min(PATH_POINTS.length - 1, i + 2)];
    for (let j = 0; j < 12; j++) {
      const s = j / 12;
      const s2 = s * s;
      const s3 = s2 * s;
      const axis = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * s + (2 * a - 5 * b + 4 * c - d) * s2 + (-a + 3 * b - 3 * c + d) * s3);
      dense.push({ x: axis(p0[0], p1[0], p2[0], p3[0]), z: axis(p0[1], p1[1], p2[1], p3[1]) });
    }
  }
  dense.push({ x: PATH_POINTS[PATH_POINTS.length - 1][0], z: PATH_POINTS[PATH_POINTS.length - 1][1] });

  // 先按原始山体取高程，再用 11 点滑动平均削平毛刺（≈22 m 窗口）。
  const raw = dense.map((p) => rawHeightAt(p.x, p.z));
  const ys = raw.map((_, i) => {
    let sum = 0;
    let n = 0;
    for (let k = -11; k <= 11; k++) {
      const j = clamp(i + k, 0, raw.length - 1);
      sum += raw[j];
      n++;
    }
    return sum / n;
  });

  // 最大纵坡 30%（约 16.7°）。正向、反向各压一遍，得到一条两边都不超限的路。
  const MAX_GRADE = 0.3;
  for (let i = 1; i < ys.length; i++) {
    const d = Math.hypot(dense[i].x - dense[i - 1].x, dense[i].z - dense[i - 1].z) || 0.001;
    ys[i] = Math.min(ys[i], ys[i - 1] + d * MAX_GRADE);
  }
  for (let i = ys.length - 2; i >= 0; i--) {
    const d = Math.hypot(dense[i + 1].x - dense[i].x, dense[i + 1].z - dense[i].z) || 0.001;
    ys[i] = Math.min(ys[i], ys[i + 1] + d * MAX_GRADE);
  }
  return dense.map((p, i) => ({ x: p.x, z: p.z, y: ys[i] }));
}

const path = buildPath();
/** 上山路采样点（x, z, y），给巡逻、验收与调试共用。 */
export const pathSamples = path;

// 路径点进 16 m 网格；查最近路点只扫邻近桶，避免 66k × 1.3k 次全表比较。
// 用扁平数组 + 链表（无字符串键、无 Map 查找）：冷启动 6.6 万格点各查一次要够快。
const BUCKET = 16;
const BUCKET_OFF = 3;
const BUCKET_N = Math.ceil(WORLD_SIZE / BUCKET) + BUCKET_OFF * 2;
const bucketHead = new Int32Array(BUCKET_N * BUCKET_N).fill(-1);
const bucketNext = new Int32Array(path.length);
for (let i = 0; i < path.length; i++) {
  const bx = clamp(Math.floor(path[i].x / BUCKET) + BUCKET_OFF, 0, BUCKET_N - 1);
  const bz = clamp(Math.floor(path[i].z / BUCKET) + BUCKET_OFF, 0, BUCKET_N - 1);
  const key = bz * BUCKET_N + bx;
  bucketNext[i] = bucketHead[key];
  bucketHead[key] = i;
}

function nearestPath(x: number, z: number) {
  const bx = clamp(Math.floor(x / BUCKET) + BUCKET_OFF, 0, BUCKET_N - 1);
  const bz = clamp(Math.floor(z / BUCKET) + BUCKET_OFF, 0, BUCKET_N - 1);
  let best = Infinity;
  let bestIndex = -1;
  // 只查 5×5 桶；16 m 桶 + 10 m 影响半径，足够覆盖。
  for (let ox = -2; ox <= 2; ox++) {
    const nx = bx + ox;
    if (nx < 0 || nx >= BUCKET_N) continue;
    for (let oz = -2; oz <= 2; oz++) {
      const nz = bz + oz;
      if (nz < 0 || nz >= BUCKET_N) continue;
      for (let i = bucketHead[nz * BUCKET_N + nx]; i >= 0; i = bucketNext[i]) {
        const dx = path[i].x - x;
        const dz = path[i].z - z;
        const d2 = dx * dx + dz * dz;
        if (d2 < best) {
          best = d2;
          bestIndex = i;
        }
      }
    }
  }
  // 超出桶范围就当作不在路上，返回足够大的距离。
  return bestIndex < 0 ? { distance: 999, y: 0 } : { distance: Math.sqrt(best), y: path[bestIndex].y };
}

function shapeHeight(raw: number, near: { distance: number; y: number }) {
  if (near.distance >= PATH_BLEND) return raw;
  // 路基：中心 2.4 m 完全按路径高程；外侧按「上坡切方、下坡填方」收口。
  // 切坡 1:0.9（约 42°）、填坡 1:1.2（约 40°），比原始山坡陡，但仍是坡不是墙。
  const d = Math.max(0, near.distance - PATH_HALF_WIDTH * 0.92);
  const cut = near.y + d * 0.9;
  const fill = near.y - d * 1.2;
  return clamp(raw, fill, cut);
}

// —— 预计算高度场 ——
// 每格只算一次原始高程、只查一次最近路点：之前 terrainHeight 与 pathDist 各查一次，冷启动白花一倍。
const heights = new Float32Array(VERTS * VERTS);
const pathDist = new Float32Array(VERTS * VERTS);
for (let iz = 0; iz < VERTS; iz++) {
  const z = -WORLD_HALF + iz * GRID_STEP;
  for (let ix = 0; ix < VERTS; ix++) {
    const x = -WORLD_HALF + ix * GRID_STEP;
    const near = nearestPath(x, z);
    const i = iz * VERTS + ix;
    heights[i] = shapeHeight(rawHeightAt(x, z), near);
    pathDist[i] = near.distance;
  }
}

function gridIndex(x: number, z: number) {
  const gx = clamp((x + WORLD_HALF) / GRID_STEP, 0, GRID);
  const gz = clamp((z + WORLD_HALF) / GRID_STEP, 0, GRID);
  const ix = Math.min(Math.floor(gx), GRID - 1);
  const iz = Math.min(Math.floor(gz), GRID - 1);
  return { ix, iz, fx: gx - ix, fz: gz - iz };
}

export function heightAt(x: number, z: number): number {
  const { ix, iz, fx, fz } = gridIndex(x, z);
  const i = iz * VERTS + ix;
  const h00 = heights[i];
  const h10 = heights[i + 1];
  const h01 = heights[i + VERTS];
  const h11 = heights[i + VERTS + 1];
  return lerp(lerp(h00, h10, fx), lerp(h01, h11, fx), fz);
}

export function waterDepthAt(x: number, z: number): number {
  const d = Math.hypot(x - LAKE.x, z - LAKE.z);
  if (d > (LAKE.radius + 12)) return 0;
  const bed = heightAt(x, z);
  if (bed >= LAKE.level) return 0;
  // 盆缘平滑收口，避免圆形水面的硬边。
  return (LAKE.level - bed) * (1 - smoothstep((d - (LAKE.radius + 12) * 0.72) / ((LAKE.radius + 12) * 0.28)));
}

export function inWater(x: number, z: number): boolean {
  return waterDepthAt(x, z) > 0.05;
}

export function pathDistanceAt(x: number, z: number): number {
  const { ix, iz, fx, fz } = gridIndex(x, z);
  const i = iz * VERTS + ix;
  return lerp(lerp(pathDist[i], pathDist[i + 1], fx), lerp(pathDist[i + VERTS], pathDist[i + VERTS + 1], fx), fz);
}

export type Normal = Readonly<{ x: number; y: number; z: number }>;

export function normalAt(x: number, z: number): Normal {
  const e = 0.75;
  const nx = heightAt(x - e, z) - heightAt(x + e, z);
  const nz = heightAt(x, z - e) - heightAt(x, z + e);
  const ny = 2 * e;
  const len = Math.hypot(nx, ny, nz);
  return { x: nx / len, y: ny / len, z: nz / len };
}

/** 坡度，弧度。0 = 平地，π/2 = 垂直崖壁。 */
export function slopeAt(x: number, z: number): number {
  const n = normalAt(x, z);
  return Math.acos(clamp(n.y, -1, 1));
}

export const MAX_WALK_SLOPE = (46 * Math.PI) / 180;
export const MAX_CLIMB_SLOPE = (78 * Math.PI) / 180;

/** 站立行走判据：坡度 ≤ 46°，且不在水下的陡岸。攀爬是单独的输入通道。 */
export function walkableAt(x: number, z: number): boolean {
  if (x < -WORLD_HALF + 3 || x > WORLD_HALF - 3 || z < -WORLD_HALF + 3 || z > WORLD_HALF - 3) return false;
  return slopeAt(x, z) <= MAX_WALK_SLOPE;
}

export type RayHit = Readonly<{ t: number; x: number; y: number; z: number }>;

/**
 * 沿线段步进求与地形的首个交点。t ∈ [0,1]。
 * 步长 0.45 m：12 m 的箭一步跨 0.2 m，远小于这个值，穿模概率可忽略；
 * 视线检测也只关心「有没有山脊挡着」，不需要解析求根。
 */
export function raycastTerrain(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  step = 0.45,
): RayHit | null {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const length = Math.hypot(dx, dy, dz);
  if (length < 1e-6) return null;
  const steps = Math.max(2, Math.ceil(length / step));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = ax + dx * t;
    const y = ay + dy * t;
    const z = az + dz * t;
    if (y <= heightAt(x, z)) {
      const pt = (i - 1) / steps;
      return { t: pt, x: ax + dx * pt, y: ay + dy * pt, z: az + dz * pt };
    }
  }
  return null;
}

/** 两点之间是否被山体挡住（给 AI 的视线与近战遮挡用）。 */
export function terrainBlocks(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
): boolean {
  return raycastTerrain(ax, ay, az, bx, by, bz) !== null;
}

/** 供渲染层按网格取高度；不要在物理里用它，物理请用 heightAt。 */
export { heights, pathDist, GRID, VERTS };

export function biomeAt(x: number, z: number): "water" | "shore" | "grass" | "rock" | "snow" {
  const h = heightAt(x, z);
  const d = waterDepthAt(x, z);
  if (d > 0.15) return "water";
  if (h < LAKE.level + 1.6 && Math.hypot(x - LAKE.x, z - LAKE.z) < (LAKE.radius + 12) + 8) return "shore";
  if (h > 116) return "snow";
  if (slopeAt(x, z) > (34 * Math.PI) / 180) return "rock";
  return "grass";
}
