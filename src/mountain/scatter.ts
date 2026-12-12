// 植被与岩石的程序化散布。
//
// 同一份数据同时喂给渲染（thin instance）与物理（树干/岩石的圆形碰撞），
// 所以不存在「看着有棵树、人却能穿过去」的情况。全部由整数哈希决定，
// 同一个存档、同一台机器、下一次启动都会得到同一片森林。

import { heightAt, pathDistanceAt, slopeAt, waterDepthAt, LAKE, WORLD_HALF } from "./terrain.ts";

export type PropKind = "pine" | "rock" | "bush";

export type Prop = Readonly<{
  kind: PropKind;
  x: number;
  z: number;
  y: number;
  scale: number;
  rotation: number;
  /** 碰撞半径；0 表示纯装饰。 */
  radius: number;
  height: number;
}>;

export type Scatter = Readonly<{
  props: readonly Prop[];
  /** 圆形碰撞查询：世界坐标 (x,z) 附近是否有树干/岩石挡住半径 r 的身体。 */
  blockedAt(x: number, z: number, radius: number): boolean;
}>;

const CELL = 8;
const STEP = 4;

function hash2(ix: number, iz: number, salt = 0) {
  let h = Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263) + Math.imul(salt, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise2(x: number, z: number, salt: number) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, salt);
  const b = hash2(ix + 1, iz, salt);
  const c = hash2(ix, iz + 1, salt);
  const d = hash2(ix + 1, iz + 1, salt);
  return (a + (b - a) * ux) * (1 - uz) + (c + (d - c) * ux) * uz;
}

export function scatterProps(
  clearings: readonly Readonly<{ x: number; z: number; radius: number }>[],
): Scatter {
  const props: Prop[] = [];
  const cells = new Map<string, number[]>();

  const nearClearing = (x: number, z: number) =>
    clearings.some((c) => Math.hypot(x - c.x, z - c.z) < c.radius);

  for (let iz = 0; iz < (WORLD_HALF * 2) / STEP; iz++) {
    for (let ix = 0; ix < (WORLD_HALF * 2) / STEP; ix++) {
      const jitterX = (hash2(ix, iz, 11) - 0.5) * STEP * 0.9;
      const jitterZ = (hash2(ix, iz, 12) - 0.5) * STEP * 0.9;
      const x = -WORLD_HALF + (ix + 0.5) * STEP + jitterX;
      const z = -WORLD_HALF + (iz + 0.5) * STEP + jitterZ;
      if (x < -WORLD_HALF + 6 || x > WORLD_HALF - 6 || z < -WORLD_HALF + 6 || z > WORLD_HALF - 6) continue;
      if (nearClearing(x, z)) continue;
      const h = heightAt(x, z);
      const slope = slopeAt(x, z);
      if (waterDepthAt(x, z) > 0.4) continue;
      const path = pathDistanceAt(x, z);
      if (path < 4.2) continue;

      // 森林密度：低频噪声给成片的林子，噪声低处留出草甸，
      // 否则从山脚往上看只有一堵通到地平线的树墙，主峰根本露不出来。
      const forest = noise2(x / 46, z / 44, 71);
      const grove = Math.max(0, (forest - 0.38) / 0.62);
      const roll = hash2(ix, iz, 21);

      if (h < 118 && slope < (38 * Math.PI) / 180) {
        const treeChance = grove * grove * 0.62;
        if (roll < treeChance) {
          const scale = 0.6 + hash2(ix, iz, 31) * 0.72;
          const radius = 0.26 * scale;
          props.push({
            kind: "pine", x, z, y: h,
            scale, rotation: hash2(ix, iz, 41) * Math.PI * 2,
            radius, height: 7.4 * scale,
          });
          pushCell(cells, x, z, props.length - 1);
          continue;
        }
      }
      if (slope > (30 * Math.PI) / 180 && roll > 0.78 && h > 2) {
        const scale = 0.42 + hash2(ix, iz, 51) * 0.78;
        const radius = 0.5 * scale;
        props.push({
          kind: "rock", x, z, y: h - 0.22 * scale,
          scale, rotation: hash2(ix, iz, 61) * Math.PI * 2,
          radius, height: 0.9 * scale,
        });
        pushCell(cells, x, z, props.length - 1);
      }
    }
  }

  function pushCell(map: Map<string, number[]>, x: number, z: number, index: number) {
    const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
    const list = map.get(key);
    if (list) list.push(index);
    else map.set(key, [index]);
  }

  function blockedAt(x: number, z: number, radius: number) {
    const bx = Math.floor(x / CELL);
    const bz = Math.floor(z / CELL);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const list = cells.get(`${bx + ox},${bz + oz}`);
        if (!list) continue;
        for (const i of list) {
          const p = props[i];
          if (p.radius <= 0) continue;
          if (Math.hypot(p.x - x, p.z - z) < p.radius + radius) return true;
        }
      }
    }
    return false;
  }

  return { props, blockedAt };
}
