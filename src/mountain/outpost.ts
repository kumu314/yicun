// 山顶寨：栅栏、寨门、茅屋、望楼、火堆。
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

export function createOutpost(input: {
  id: string;
  x: number;
  z: number;
  radius: number;
}): Outpost {
  const { id, x, z, radius } = input;
  const gateAngle = 0;
  const gateHalf = 0.26;
  const gateZ = z + radius;

  // —— 栅栏 ——
  const stakes: Stake[] = [];
  const arc = Math.PI * 2 - gateHalf * 2;
  const count = Math.max(24, Math.round((arc * radius) / 0.56));
  const step = arc / count;
  for (let i = 0; i < count; i++) {
    const a = gateHalf + (i + 0.5) * step;
    // 每根木头单独抖一点：高度、角度、离圆心的距离，别站成一圈等距栅栏。
    const jitterA = (hash(i, 29) - 0.5) * step * 0.55;
    const jr = radius + (hash(i, 41) - 0.5) * 0.14;
    const jx = x + Math.sin(a + jitterA) * jr;
    const jz = z + Math.cos(a + jitterA) * jr;
    stakes.push({
      x: jx,
      z: jz,
      base: heightAt(jx, jz),
      h: 2.25 + hash(i, 17) * 0.55,
      rot: a + Math.PI / 2,
      lean: (hash(i, 53) - 0.5) * 0.09,
    });
  }

  // —— 茅屋：三间，门都朝寨心 ——
  const hutSpots = [
    { x: x + 7.8, z: z - 4.2 },
    { x: x - 8.4, z: z + 1.8 },
    { x: x - 5.6, z: z - 8.6 },
  ];
  const huts: Hut[] = hutSpots.map((spot) => {
    const rot = Math.atan2(x - spot.x, z - spot.z);
    const w = 3.4;
    const d = 3.0;
    const { min, max } = padRange(spot.x, spot.z, rot, w / 2 + 0.6, d / 2 + 0.6);
    return {
      x: spot.x,
      z: spot.z,
      rot,
      w,
      d,
      wallH: 1.95,
      padTop: max + 0.1,
      padBase: min - 0.45,
    };
  });

  // —— 望楼：寨子后侧，比寨墙高一头 ——
  const towerX = x - 1.0;
  const towerZ = z - 10.0;
  const towerBase = heightAt(towerX, towerZ);
  const tower: Tower = {
    x: towerX,
    z: towerZ,
    base: towerBase,
    deck: towerBase + 4.2,
    size: 3.2,
  };

  // —— 火堆、木箱、兵器架 ——
  const fireX = x - 3.2;
  const fireZ = z + 3.4;
  const crateSpots = [
    { x: x + 5.4, z: z - 1.2 },
    { x: x + 6.2, z: z - 2.4 },
    { x: x - 7.4, z: z - 1.6 },
  ];
  const crates: Crate[] = crateSpots.map((spot, i) => ({
    x: spot.x,
    z: spot.z,
    y: heightAt(spot.x, spot.z),
    size: 0.58 + hash(i, 61) * 0.14,
    rot: hash(i, 67) * Math.PI,
  }));
  const rackX = x + 4.6;
  const rackZ = z - 9.4;

  const gatePost = radius * Math.sin(gateHalf + 0.02);

  const blockedAt = (bx: number, bz: number, bodyRadius: number) => {
    const dx = bx - x;
    const dz = bz - z;
    const d = Math.hypot(dx, dz);
    // 寨墙是一条环带；门洞那一段放行。
    if (Math.abs(d - radius) < 0.55 + bodyRadius) {
      const a = Math.atan2(dx, dz);
      if (Math.abs(a) > gateHalf) return true;
    }
    // 门柱：门洞边缘那两根木头是真挡人的。
    for (const side of [-1, 1]) {
      if (Math.hypot(bx - (x + side * gatePost), bz - gateZ) < POST_RADIUS + bodyRadius) return true;
    }
    for (const hut of huts) {
      if (Math.hypot(bx - hut.x, bz - hut.z) < HUT_RADIUS + bodyRadius) return true;
    }
    if (Math.hypot(bx - tower.x, bz - tower.z) < TOWER_RADIUS + bodyRadius) return true;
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
    inside(bx, bz) {
      return Math.hypot(bx - x, bz - z) < radius;
    },
    blockedAt,
  };
}

/** 山顶据点的那座寨子。world 与 render 都从这里取，不各算一份。 */
export const SUMMIT_OUTPOST: Outpost = createOutpost({ id: "summit", x: 0, z: -148, radius: 13 });
