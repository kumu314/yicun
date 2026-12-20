// 山顶寨：双层寨墙、寨门、聚义厅、营房、仓厩、望楼、火堆与杂物。
//
// 和 scatter.ts 一个套路——这里只出「纯数据 + 碰撞」，
// 渲染照数据建网格，物理照数据挡人，所以不会出现「墙在那儿、人却穿过去」。
// 不 import Babylon，Node 里能直接跑测试。
//
// 所有细节差异由整数哈希决定：同一个据点每次生成的寨子完全一样。

import { heightAt } from "./terrain.ts";

export type Stake = Readonly<{
  x: number;
  z: number;
  base: number;
  h: number;
  rot: number;
  /** 向外倾一点，避免一排木头站得像栅栏图纸。 */
  lean: number;
}>;

export type Hut = Readonly<{
  x: number;
  z: number;
  /** 门朝寨心的朝向（yaw，0 = +z）。 */
  rot: number;
  w: number;
  d: number;
  wallH: number;
  /** 台基顶面（屋内地面）。 */
  padTop: number;
  /** 台基底面（坡地下方那一侧埋进地里）。 */
  padBase: number;
}>;

export type Tower = Readonly<{
  x: number;
  z: number;
  base: number;
  /** 楼板高度。 */
  deck: number;
  size: number;
}>;

export type Crate = Readonly<{ x: number; z: number; y: number; size: number; rot: number }>;

/** 增建的功能建筑：厅、仓、厩、坊、营房。 */
export type Annex = Readonly<{
  id: string;
  kind: "hall" | "barracks" | "granary" | "stable" | "forge" | "store";
  x: number;
  z: number;
  rot: number;
  w: number;
  d: number;
  wallH: number;
  padTop: number;
  padBase: number;
  /** 碰撞圆半径（按建筑外廓给，不让人贴墙站）。 */
  blockR: number;
}>;

export type Outpost = Readonly<{
  id: string;
  x: number;
  z: number;
  radius: number;
  /** 寨门朝向（0 = +z，正是玩家上山的方向）。 */
  gateAngle: number;
  /** 门洞半张角。 */
  gateHalf: number;
  gateZ: number;
  stakes: readonly Stake[];
  huts: readonly Hut[];
  tower: Tower;
  fires: readonly Readonly<{ x: number; z: number; y: number }>[];
  crates: readonly Crate[];
  rack: Readonly<{ x: number; z: number; y: number; rot: number }>;
  /** 内寨：第二道木栅与内门。 */
  innerRadius: number;
  innerGateHalf: number;
  /** 内寨北面的开口（聚义厅门脸当北墙）：极角中心与半宽，弧度。 */
  innerHallGap: Readonly<{ center: number; half: number }>;
  innerStakes: readonly Stake[];
  /** 功能建筑：聚义厅、营房、粮仓、马厩、铁匠铺、库房。 */
  annexes: readonly Annex[];
  /** 寨墙上的旗杆与角楼。 */
  flagpoles: readonly Readonly<{ x: number; z: number; y: number; h: number; side: number }>[];
  cornerTowers: readonly Tower[];
  /** 石阶轴线与校场。 */
  steps: Readonly<{ x: number; z: number; y: number; rot: number }>;
  yard: Readonly<{ x: number; z: number; rx: number; rz: number }>;
  /** 栅栏以内（含门洞）。 */
  inside(x: number, z: number): boolean;
  blockedAt(x: number, z: number, radius: number): boolean;
}>;

const HUT_RADIUS = 2.15;
const TOWER_RADIUS = 1.9;
const POST_RADIUS = 0.45;
const FIRE_RADIUS = 0.55;
const CRATE_RADIUS = 0.42;
const RACK_RADIUS = 0.5;

function hash(i: number, salt: number) {
  let h = Math.imul(i ^ salt, 374761393) + 0x9e3779b9;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 把角度收进 (-π, π]，用来比较「是否落在某段开口里」。 */
function normAngle(a: number) {
  let v = a;
  while (v > Math.PI) v -= Math.PI * 2;
  while (v <= -Math.PI) v += Math.PI * 2;
  return v;
}

/** 把局部坐标（含 yaw 旋转）换成世界坐标。 */
function local(cx: number, cz: number, rot: number, lx: number, lz: number) {
  return {
    x: cx + Math.cos(rot) * lx + Math.sin(rot) * lz,
    z: cz - Math.sin(rot) * lx + Math.cos(rot) * lz,
  };
}

/** 一块矩形场地四角的地面高度范围：台基要压住最高的那个角。 */
function padRange(cx: number, cz: number, rot: number, hw: number, hd: number) {
  let min = Infinity;
  let max = -Infinity;
  for (const sx of [-1, 0, 1]) {
    for (const sz of [-1, 0, 1]) {
      const p = local(cx, cz, rot, sx * hw, sz * hd);
      const h = heightAt(p.x, p.z);
      if (h < min) min = h;
      if (h > max) max = h;
    }
  }
  return { min, max };
}

function makeStakes(
  cx: number,
  cz: number,
  radius: number,
  gateHalf: number,
  count: number,
  salt: number,
  hBase: number,
  hVar: number,
  gap?: { center: number; half: number },
): Stake[] {
  const stakes: Stake[] = [];
  const arc = Math.PI * 2 - gateHalf * 2;
  const step = arc / count;
  for (let i = 0; i < count; i++) {
    const a = gateHalf + (i + 0.5) * step;
    const jitterA = (hash(i + salt, 29) - 0.5) * step * 0.55;
    // 第二段开口（内寨北面接聚义厅门脸）不放桩。
    if (gap && Math.abs(normAngle(a + jitterA - gap.center)) < gap.half) continue;
    const jr = radius + (hash(i + salt, 41) - 0.5) * 0.14;
    const jx = cx + Math.sin(a + jitterA) * jr;
    const jz = cz + Math.cos(a + jitterA) * jr;
    stakes.push({
      x: jx,
      z: jz,
      base: heightAt(jx, jz),
      h: hBase + hash(i + salt, 17) * hVar,
      rot: a + Math.PI / 2,
      lean: (hash(i + salt, 53) - 0.5) * 0.09,
    });
  }
  return stakes;
}

export function createOutpost(input: {
  id: string;
  x: number;
  z: number;
  radius: number;
}): Outpost {
  const { id, x, z, radius } = input;
  const gateAngle = 0;
  // 门柱固定在 ±4.2 m，门洞净宽 8.4 m（半径放大后门洞不能跟着无限变宽）。
  const gateHalf = Math.asin(4.2 / radius);
  const gateZ = z + radius;
  const innerRadius = radius * 0.49;
  // 内门净宽 4.4 m，刚好放得下中间那条石阶。
  const innerGateHalf = Math.asin(2.2 / innerRadius);
  // 内寨北面不设桩：聚义厅门脸直接当内寨北墙，石阶才能走到厅前。
  const innerHallGap = { center: Math.PI, half: 0.46 };

  // —— 双层栅栏：外墙疏、内墙密，门洞都朝南——
  const outerCount = Math.max(96, Math.round(((Math.PI * 2 - gateHalf * 2) * radius) / 0.58));
  const innerCount = Math.max(60, Math.round(((Math.PI * 2 - innerGateHalf * 2) * innerRadius) / 0.50));
  const stakes = makeStakes(x, z, radius, gateHalf, outerCount, 0, 2.35, 0.6);
  const innerStakes = makeStakes(x, z, innerRadius, innerGateHalf, innerCount, 701, 1.75, 0.45, innerHallGap);

  // —— 环带落位：外院是一圈环形空地（内墙 10.8 m 到外墙 22 m），
  // 建筑沿环带按角度排开，门一律朝寨心。角度从正南（寨门）起算，向东为正。
  const ringSpot = (deg: number, r: number) => {
    const a = (deg * Math.PI) / 180;
    const px = x + Math.sin(a) * r;
    const pz = z + Math.cos(a) * r;
    return { x: px, z: pz, rot: Math.atan2(x - px, z - pz) };
  };

  // —— 三间茅屋：东、西两侧环带各占一角 ——
  const hutSpots = [ringSpot(-73, 16.4), ringSpot(-117, 17.0), ringSpot(91, 16.6)];
  const huts: Hut[] = hutSpots.map((spot) => {
    const w = 3.6;
    const d = 3.2;
    const { min, max } = padRange(spot.x, spot.z, spot.rot, w / 2 + 0.6, d / 2 + 0.6);
    return { x: spot.x, z: spot.z, rot: spot.rot, w, d, wallH: 2.05, padTop: max + 0.1, padBase: min - 0.45 };
  });

  // —— 功能建筑：聚义厅坐北，其余六座沿东西环带排开 ——
  type AnnexSpec = readonly [Annex["kind"], number, number, number, number, number, number];
  // 聚义厅往后挪 0.5 m：正面（南墙）要落在内墙 10.78 m 之外，别让内墙木桩穿过门脸。
  const hallSpec: AnnexSpec = ["hall", 0, z - 14.7, 0, 10.4, 7.4, 3.55];
  const ringSpecs: readonly (readonly [Annex["kind"], number, number, number, number, number])[] = [
    ["barracks", -42, 15.4, 7.0, 4.4, 2.35],
    ["forge", -96, 16.1, 5.2, 4.2, 2.15],
    ["store", 44, 15.2, 5.6, 4.2, 2.1],
    ["granary", 72, 15.9, 5.6, 4.4, 2.5],
    ["stable", 112, 16.3, 6.4, 4.4, 2.1],
  ];
  const annexSpecs: AnnexSpec[] = [
    hallSpec,
    ...ringSpecs.map(([kind, deg, r, w, d, wallH]): AnnexSpec => {
      const spot = ringSpot(deg, r);
      return [kind, spot.x, spot.z, spot.rot, w, d, wallH];
    }),
  ];
  const annexes: Annex[] = annexSpecs.map(([kind, px, pz, rot, w, d, wallH], i) => {
    const { min, max } = padRange(px, pz, rot, w / 2 + 0.7, d / 2 + 0.7);
    return {
      id: `${kind}-${i}`,
      kind,
      x: px,
      z: pz,
      rot,
      w,
      d,
      wallH,
      padTop: max + 0.12,
      padBase: min - 0.5,
      blockR: Math.max(w, d) * 0.42 + 0.45,
    };
  });

  // —— 望楼：一座主楼 + 四座角楼，全部在墙内但外院——
  const towerX = x - 8.2;
  const towerZ = z - 15.4;
  const towerBase = heightAt(towerX, towerZ);
  const tower: Tower = { x: towerX, z: towerZ, base: towerBase, deck: towerBase + 4.6, size: 3.4 };
  const cornerSpecs = [
    [-13.4, -13.4], [13.4, -13.4], [-13.4, 13.4], [13.4, 13.4],
  ] as const;
  const cornerTowers: Tower[] = cornerSpecs.map(([dx, dz], i) => {
    const px = x + dx;
    const pz = z + dz;
    const base = heightAt(px, pz);
    return { x: px, z: pz, base, deck: base + 3.15 + (i % 2) * 0.25, size: 2.5 };
  });

  // —— 火堆、木箱、兵器架：都放在内寨院子里，别压到内墙线上 ——
  const fireX = x - 2.4;
  const fireZ = z + 3.8;
  const crateSpots = [
    { x: x + 7.4, z: z + 4.8 },
    { x: x + 8.3, z: z + 3.6 },
    { x: x - 8.0, z: z + 1.0 },
  ];
  const crates: Crate[] = crateSpots.map((spot, i) => ({
    x: spot.x,
    z: spot.z,
    y: heightAt(spot.x, spot.z),
    size: 0.62 + hash(i, 61) * 0.16,
    rot: hash(i, 67) * Math.PI,
  }));
  const rackX = x + 5.4;
  const rackZ = z - 7.6;

  // 旗杆沿外墙均匀布置，避开寨门。
  const flagpoles = Array.from({ length: 10 }, (_, i) => {
    const a = gateHalf + (i + 0.5) * ((Math.PI * 2 - gateHalf * 2) / 10);
    const rr = radius - 0.9;
    const px = x + Math.sin(a) * rr;
    const pz = z + Math.cos(a) * rr;
    return { x: px, z: pz, y: heightAt(px, pz), h: 4.6 + (i % 3) * 0.5, side: i % 2 ? 1 : -1 };
  });

  const gatePost = radius * Math.sin(gateHalf + 0.02);
  const innerGatePost = innerRadius * Math.sin(innerGateHalf + 0.02);

  const wallBlocks = (
    bx: number,
    bz: number,
    bodyRadius: number,
    ringR: number,
    half: number,
    postX: number,
    gateZAt: number,
    gap?: { center: number; half: number },
  ) => {
    const dx = bx - x;
    const dz = bz - z;
    const d = Math.hypot(dx, dz);
    if (Math.abs(d - ringR) < 0.55 + bodyRadius) {
      const a = Math.atan2(dx, dz);
      const inGap = gap ? Math.abs(normAngle(a - gap.center)) < gap.half : false;
      if (Math.abs(a) > half && !inGap) return true;
    }
    for (const side of [-1, 1]) {
      if (Math.hypot(bx - (x + side * postX), bz - gateZAt) < POST_RADIUS + bodyRadius) return true;
    }
    return false;
  };

  const blockedAt = (bx: number, bz: number, bodyRadius: number) => {
    if (wallBlocks(bx, bz, bodyRadius, radius, gateHalf, gatePost, gateZ)) return true;
    if (wallBlocks(bx, bz, bodyRadius, innerRadius, innerGateHalf, innerGatePost, z + innerRadius, innerHallGap)) return true;
    for (const hut of huts) {
      if (Math.hypot(bx - hut.x, bz - hut.z) < HUT_RADIUS + bodyRadius) return true;
    }
    for (const a of annexes) {
      // 按朝向矩形挡（含台基外沿 0.6 m），圆角处才不会穿进厅堂墙角。
      const lx = bx - a.x;
      const lz = bz - a.z;
      const c = Math.cos(a.rot);
      const sn = Math.sin(a.rot);
      const px = lx * c - lz * sn;
      const pz = lx * sn + lz * c;
      if (Math.abs(px) < a.w / 2 + 0.6 + bodyRadius && Math.abs(pz) < a.d / 2 + 0.6 + bodyRadius) return true;
    }
    for (const tw of [tower, ...cornerTowers]) {
      if (Math.hypot(bx - tw.x, bz - tw.z) < TOWER_RADIUS + bodyRadius) return true;
    }
    if (Math.hypot(bx - fireX, bz - fireZ) < FIRE_RADIUS + bodyRadius) return true;
    for (const crate of crates) {
      if (Math.hypot(bx - crate.x, bz - crate.z) < CRATE_RADIUS + bodyRadius) return true;
    }
    if (Math.hypot(bx - rackX, bz - rackZ) < RACK_RADIUS + bodyRadius) return true;
    return false;
  };

  return {
    id,
    x,
    z,
    radius,
    gateAngle,
    gateHalf,
    gateZ,
    stakes,
    huts,
    tower,
    fires: [{ x: fireX, z: fireZ, y: heightAt(fireX, fireZ) }],
    crates,
    rack: { x: rackX, z: rackZ, y: heightAt(rackX, rackZ), rot: Math.atan2(x - rackX, z - rackZ) },
    innerRadius,
    innerGateHalf,
    innerHallGap,
    innerStakes,
    annexes,
    flagpoles,
    cornerTowers,
    steps: { x, z: gateZ - 2.2, y: heightAt(x, gateZ - 2.2), rot: 0 },
    yard: { x, z: z + 2.0, rx: innerRadius * 0.72, rz: innerRadius * 0.68 },
    inside(bx, bz) {
      return Math.hypot(bx - x, bz - z) < radius;
    },
    blockedAt,
  };
}

/** 山顶据点的那座寨子。world 与 render 都从这里取，不各算一份。 */
export const SUMMIT_OUTPOST: Outpost = createOutpost({ id: "summit", x: 0, z: -148, radius: 22 });

// —— 判定用的「线段是否被寨墙/建筑挡住」——
// 只算真正看得见的墙、厅堂、望楼；石阶、火堆与箱子太矮，不挡胸高视线也不挡箭。
// 门洞/内门/聚义厅北口按同一份几何参数留空，视觉上过得去就判得过去。

/** 线段与 XZ 平面圆的交点参数集合（0..1）。 */
function segCircle(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, r: number): number[] {
  const dx = bx - ax;
  const dz = bz - az;
  const A = dx * dx + dz * dz;
  if (A < 1e-9) return [];
  const fx = ax - cx;
  const fz = az - cz;
  const B = 2 * (fx * dx + fz * dz);
  const C = fx * fx + fz * fz - r * r;
  const disc = B * B - 4 * A * C;
  if (disc < 0) return [];
  const s = Math.sqrt(disc);
  return [(-B - s) / (2 * A), (-B + s) / (2 * A)].filter((t) => t >= 0 && t <= 1);
}

/** 线段与带朝向的矩形（厅堂/营房）相交的进入参数；无交返回 null。 */
function segBox(ax: number, az: number, bx: number, bz: number, box: Readonly<{ x: number; z: number; rot: number; w: number; d: number }>): number | null {
  const c = Math.cos(box.rot);
  const s = Math.sin(box.rot);
  const lx = (x: number, z: number) => (x - box.x) * c - (z - box.z) * s;
  const lz = (x: number, z: number) => (x - box.x) * s + (z - box.z) * c;
  const x0 = lx(ax, az);
  const z0 = lz(ax, az);
  const x1 = lx(bx, bz);
  const z1 = lz(bx, bz);
  const hx = box.w / 2 + 0.6;
  const hz = box.d / 2 + 0.6;
  let tmin = 0;
  let tmax = 1;
  for (const [p, q, h] of [[x0, x1, hx], [z0, z1, hz]] as const) {
    const d = q - p;
    if (Math.abs(d) < 1e-9) {
      if (p < -h || p > h) return null;
      continue;
    }
    let t0 = (-h - p) / d;
    let t1 = (h - p) / d;
    if (t0 > t1) [t0, t1] = [t1, t0];
    tmin = Math.max(tmin, t0);
    tmax = Math.min(tmax, t1);
    if (tmin > tmax) return null;
  }
  return tmin;
}

/**
 * 胸口到胸口（或箭矢一步）的线段是否被寨墙/建筑挡住。
 * 两道栅栏按实际是否有木桩的角度留门洞；高过墙头的箭可以从上方飞过。
 */
export function outpostBlocksSegment(
  outpost: Outpost,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  if (len2 < 1e-9) return false;
  // 远离寨子的线段直接放行：绝大多数山野交战不会走到这里。
  const t = Math.max(0, Math.min(1, ((outpost.x - ax) * dx + (outpost.z - az) * dz) / len2));
  const cx = ax + dx * t;
  const cz = az + dz * t;
  if (Math.hypot(cx - outpost.x, cz - outpost.z) > outpost.radius + 4) return false;
  const yAt = (u: number) => ay + (by - ay) * u;
  const angleAt = (px: number, pz: number) => normAngle(Math.atan2(px - outpost.x, pz - outpost.z) - outpost.gateAngle);
  const da = Math.hypot(ax - outpost.x, az - outpost.z);
  const db = Math.hypot(bx - outpost.x, bz - outpost.z);
  // 两端都在内寨空场：栅栏、门柱、外圈茅屋与角楼都不可能挡，只剩厅堂/营房要看。
  const insideInner = da < outpost.innerRadius - 3 && db < outpost.innerRadius - 3;

  // 外墙与内墙：只有穿到木桩那一段且高于地面、低于桩顶才算挡。
  // 两端都在外墙内就不用再算外圈；都在内圈外就不用算内圈（院内 AI 每帧都查这条）。
  for (const ring of [
    { r: outpost.radius, half: outpost.gateHalf, gap: null as null | { center: number; half: number }, skip: insideInner || (da < outpost.radius - 3 && db < outpost.radius - 3) },
    { r: outpost.innerRadius, half: outpost.innerGateHalf, gap: outpost.innerHallGap, skip: da > outpost.innerRadius + 3 && db > outpost.innerRadius + 3 },
  ]) {
    if (ring.skip) continue;
    for (const u of segCircle(ax, az, bx, bz, outpost.x, outpost.z, ring.r)) {
      const px = ax + dx * u;
      const pz = az + dz * u;
      const a = angleAt(px, pz);
      if (Math.abs(a) <= ring.half) continue;
      if (ring.gap && Math.abs(normAngle(a - ring.gap.center)) < ring.gap.half) continue;
      const y = yAt(u);
      if (y < heightAt(px, pz) + 2.8) return true;
    }
  }

  // 门柱：比栅栏高，门洞中央仍可穿过。两端都在内寨里时碰不到门柱。
  if (!insideInner && !(da < outpost.innerRadius - 3 && db < outpost.innerRadius - 3)) {
    const gatePost = outpost.radius * Math.sin(outpost.gateHalf + 0.02);
    const innerPost = outpost.innerRadius * Math.sin(outpost.innerGateHalf + 0.02);
    for (const [px, pz] of [
      [outpost.x - gatePost, outpost.gateZ], [outpost.x + gatePost, outpost.gateZ],
      [outpost.x - innerPost, outpost.z + outpost.innerRadius], [outpost.x + innerPost, outpost.z + outpost.innerRadius],
    ]) {
      for (const u of segCircle(ax, az, bx, bz, px, pz, POST_RADIUS + 0.18)) {
        if (yAt(u) < heightAt(px, pz) + 5.4) return true;
      }
    }
  }

  if (!insideInner) {
    for (const hut of outpost.huts) {
      for (const u of segCircle(ax, az, bx, bz, hut.x, hut.z, HUT_RADIUS)) {
        const y = yAt(u);
        if (y > hut.padBase - 0.2 && y < hut.padTop + hut.wallH) return true;
      }
    }
  }
  for (const a of outpost.annexes) {
    const u = segBox(ax, az, bx, bz, a);
    if (u === null) continue;
    const y = yAt(u);
    if (y > a.padBase - 0.2 && y < a.padTop + a.wallH) return true;
  }
  if (!insideInner) {
    for (const tw of [outpost.tower, ...outpost.cornerTowers]) {
      for (const u of segCircle(ax, az, bx, bz, tw.x, tw.z, TOWER_RADIUS)) {
        const y = yAt(u);
        if (y > tw.base - 0.2 && y < tw.deck + 2.5) return true;
      }
    }
  }
  return false;
}
