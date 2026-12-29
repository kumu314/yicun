// 山地地图：一张按地形数据现画的山海图 + 常驻小地图。
//
// 纯 canvas 2D，不 import Babylon：底图从 terrain.ts 的 heightAt / slopeAt /
// waterDepthAt / pathDistanceAt 逐像素生成（和玩家脚下的山是同一份高度），
// 据点、路径、玩家朝向来自 world 状态，所以地图不会和实际地形对不上。
// 北（-z）在上，南（+z）在下。

import { SUMMIT_OUTPOST } from "./outpost.ts";
import { CAMP_NOTES } from "./story.ts";
import type { BattleState } from "./battlefield.ts";
import {
  LAKE,
  WORLD_HALF,
  heightAt,
  pathDistanceAt,
  pathSamples,
  waterDepthAt,
} from "./terrain.ts";

export type MapLike = Readonly<{
  player: Readonly<{ body: Readonly<{ x: number; z: number }>; yaw: number }>;
  camps: readonly Readonly<{ id: string; name: string; x: number; z: number; cleared: boolean }>[];
  enemies: readonly Readonly<{ body: Readonly<{ x: number; z: number }>; dead: boolean; name: string }>[];
}>;

/** 底图像素边长：512 m 见方，320 px 约 1.6 m/px。 */
export const ATLAS_SIZE = 320;

/** 小地图默认视野边长（米）：玩家居中，看得见前后一两个据点。 */
export const MINIMAP_SPAN = 150;

const BOUND = WORLD_HALF;

function clamp(v: number, lo: number, hi: number) {
  return v < lo ? lo : v > hi ? hi : v;
}

function mix(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

/**
 * 把整座山的起伏烘成一张底图：
 * 草坡、裸岩、雪顶、湖面、上山土路各按高度/坡度/水位上色，
 * 再加一层西北光的山体明暗与 20 m 等高线。
 * 只在启动时算一次，之后放大缩小都用它。
 */
export function createMapAtlas(size = ATLAS_SIZE): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(size, size);
  const data = image.data;
  const step = (BOUND * 2) / size;

  for (let py = 0; py < size; py++) {
    const z = -BOUND + (py + 0.5) * step;
    for (let px = 0; px < size; px++) {
      const x = -BOUND + (px + 0.5) * step;
      const h = heightAt(x, z);
      const slash = pathDistanceAt(x, z);
      const depth = waterDepthAt(x, z);
      let r: number, g: number, b: number;

      if (depth > 0.05) {
        // 湖：浅处灰青，深处墨蓝。
        const t = clamp(depth / 7, 0, 1);
        r = mix(122, 52, t);
        g = mix(150, 94, t);
        b = mix(152, 110, t);
      } else {
        // 草坡底色随高度偏冷、偏干。
        const alt = clamp(h / 140, 0, 1);
        r = mix(112, 152, alt);
        g = mix(128, 152, alt);
        b = mix(88, 116, alt);
        // 裸岩：坡度越陡越多；山顶附近全是石。
        const dx = heightAt(x + 2, z) - heightAt(x - 2, z);
        const dz = heightAt(x, z + 2) - heightAt(x, z - 2);
        const slope = Math.hypot(dx, dz) / 4;
        const rockAmt = clamp((slope - 0.5) / 0.5, 0, 1);
        r = mix(r, 128, rockAmt);
        g = mix(g, 122, rockAmt);
        b = mix(b, 112, rockAmt);
        // 雪线：灰蓝而不是纯白——纯白会把上面的字和据点标记吃掉。
        const snow = clamp((h - 104) / 24, 0, 1);
        r = mix(r, 196, snow);
        g = mix(g, 205, snow);
        b = mix(b, 216, snow);
        // 上山路：一条踩实的黄土带。
        const dirt = 1 - clamp((slash - 2.2) / 2.2, 0, 1);
        r = mix(r, 190, dirt * 0.9);
        g = mix(g, 152, dirt * 0.9);
        b = mix(b, 100, dirt * 0.9);
        // 西北光：朝西/朝北的坡亮，背阴坡暗。雪地也吃明暗，才看得出山脊。
        const light = clamp(1 + (dx / 4) * 2.1 + (dz / 4) * 1.5, 0.66, 1.26);
        r *= light;
        g *= light;
        b *= light;
        // 20 m 等高线：只画细线，别抢地形的戏。
        if (Math.floor(h / 20) !== Math.floor((h + 0.35) / 20) && slope > 0.05) {
          const contour = 1 - snow * 0.3;
          r *= 0.72 * contour;
          g *= 0.72 * contour;
          b *= 0.72 * contour;
        }
      }
      const i = (py * size + px) * 4;
      data[i] = clamp(r, 0, 255);
      data[i + 1] = clamp(g, 0, 255);
      data[i + 2] = clamp(b, 0, 255);
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);

  // 湖岸描一圈浅线，免得水面和草地糊在一起。
  ctx.strokeStyle = "rgba(232, 228, 214, 0.4)";
  ctx.lineWidth = Math.max(1, size / 320);
  ctx.beginPath();
  ctx.ellipse(
    ((LAKE.x + BOUND) / (BOUND * 2)) * size,
    ((LAKE.z + BOUND) / (BOUND * 2)) * size,
    (LAKE.radius / (BOUND * 2)) * size,
    (LAKE.radius / (BOUND * 2)) * size,
    0,
    0,
    Math.PI * 2,
  );
  ctx.stroke();
  return canvas;
}

/** 世界坐标 → 全图上的像素（北在上）。 */
export function mapPoint(x: number, z: number, size: number) {
  return {
    x: ((x + BOUND) / (BOUND * 2)) * size,
    y: ((z + BOUND) / (BOUND * 2)) * size,
  };
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  yaw: number,
  size: number,
) {
  // yaw = 0 朝 +z（南，屏幕朝下）；三角形默认朝上，所以转 π - yaw。
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.PI - yaw);
  ctx.beginPath();
  ctx.moveTo(0, -size);
  ctx.lineTo(size * 0.68, size * 0.78);
  ctx.lineTo(0, size * 0.38);
  ctx.lineTo(-size * 0.68, size * 0.78);
  ctx.closePath();
  ctx.fillStyle = "#f0c75e";
  ctx.strokeStyle = "rgba(16, 22, 20, 0.92)";
  ctx.lineWidth = Math.max(1.2, size * 0.2);
  ctx.lineJoin = "round";
  ctx.stroke();
  ctx.fill();
  ctx.restore();
}

function fitCanvas(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = canvas.clientWidth || canvas.width;
  const cssH = canvas.clientHeight || canvas.height;
  const w = Math.round(cssW * dpr);
  const h = Math.round(cssH * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

function drawPath(ctx: CanvasRenderingContext2D, project: (x: number, z: number) => { x: number; y: number }, scale: number) {
  if (pathSamples.length < 2) return;
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();
  for (let i = 0; i < pathSamples.length; i++) {
    const p = project(pathSamples[i].x, pathSamples[i].z);
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  ctx.strokeStyle = "rgba(22, 16, 10, 0.55)";
  ctx.lineWidth = 3.2 * scale;
  ctx.stroke();
  ctx.strokeStyle = "#ead9b0";
  ctx.lineWidth = 1.35 * scale;
  ctx.setLineDash([6.5 * scale, 5.5 * scale]);
  ctx.stroke();
  ctx.restore();
}

/** 小地图：以玩家为中心、北朝上，看得见周围 ~75 m。 */
/** 会战地图配色：按队伍剩余比例从实色向暗色淡出（血越少越淡），我方绿、敌方红。 */
function battleDotColor(ally: boolean, ratio: number, alpha: number) {
  const t = clamp(ratio, 0, 1);
  const r = ally ? Math.round(mix(52, 136, t)) : Math.round(mix(96, 255, t));
  const g = ally ? Math.round(mix(78, 232, t)) : Math.round(mix(48, 112, t));
  const b = ally ? Math.round(mix(58, 134, t)) : Math.round(mix(44, 94, t));
  return `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
}

/** 会战单位点：小地图逐兵（小点、压暗），全图按队聚合（避免把地图盖满）。 */
export function drawMinimap(canvas: HTMLCanvasElement, atlas: HTMLCanvasElement, world: MapLike, battle?: BattleState) {
  const { ctx, w, h } = fitCanvas(canvas);
  const span = MINIMAP_SPAN;
  const px = world.player.body.x;
  const pz = world.player.body.z;
  // 视野框跟着玩家走，但不越出世界边界。
  const minX = clamp(px - span / 2, -BOUND, BOUND - span);
  const minZ = clamp(pz - span / 2, -BOUND, BOUND - span);
  const toPx = (v: number, origin: number, size: number) => ((v - origin) / span) * size;
  const project = (x: number, z: number) => ({ x: toPx(x, minX, w), y: toPx(z, minZ, h) });

  // 底图：从 atlas 裁出视野对应的一块。
  const sx = ((minX + BOUND) / (BOUND * 2)) * atlas.width;
  const sy = ((minZ + BOUND) / (BOUND * 2)) * atlas.height;
  const sw = (span / (BOUND * 2)) * atlas.width;
  const sh = (span / (BOUND * 2)) * atlas.height;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(atlas, sx, sy, sw, sh, 0, 0, w, h);

  // 压暗一点，突出上面的标记。
  ctx.fillStyle = "rgba(14, 20, 18, 0.16)";
  ctx.fillRect(0, 0, w, h);

  const scale = w / 168;
  drawPath(ctx, project, scale * 0.8);

  // 会战：逐兵小点（约 1px，按所在队伍剩余比例渐淡；打散的兵不会把地图盖住）。
  if (battle) {
    const dotR = 1.05 * scale;
    for (const side of ["ally", "enemy"] as const) {
      const army = battle.armies[side];
      for (const q of army.squads) {
        if (q.alive <= 0) continue;
        const ratio = q.initial > 0 ? q.alive / q.initial : 0;
        const fill = battleDotColor(side === "ally", ratio, 0.42 + ratio * 0.52);
        ctx.fillStyle = fill;
        for (const u of q.units) {
          if (!u.alive) continue;
          if (u.x < minX - 2 || u.x > minX + span + 2 || u.z < minZ - 2 || u.z > minZ + span + 2) continue;
          const p = project(u.x, u.z);
          ctx.beginPath();
          ctx.arc(p.x, p.y, dotR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  // 据点：未清红点，已清绿点；带一点描边，小图上也能认出。
  for (const camp of world.camps) {
    if (Math.hypot(camp.x - px, camp.z - pz) > span * 0.72) continue;
    const p = project(camp.x, camp.z);
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4.6 * scale, 0, Math.PI * 2);
    ctx.fillStyle = camp.cleared ? "#9fc39a" : "#c05a3f";
    ctx.strokeStyle = "rgba(16, 22, 20, 0.9)";
    ctx.lineWidth = 1.6 * scale;
    ctx.fill();
    ctx.stroke();
    if (camp.id === SUMMIT_OUTPOST.id && !camp.cleared) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 8.2 * scale, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(240, 199, 94, 0.9)";
      ctx.lineWidth = 1.4 * scale;
      ctx.stroke();
    }
  }

  // 玩家：居中的金色箭头。
  const self = project(px, pz);
  drawArrow(ctx, self.x, self.y, world.player.yaw, 7.2 * scale);

  // 北向标记。
  ctx.fillStyle = "rgba(240, 235, 220, 0.85)";
  ctx.font = `${Math.round(10 * scale)}px Georgia, serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText("北", w / 2, 4 * scale);
}

/** 全图：整座山摊开，路径、六处据点、寨墙、存活敌人与玩家位置都在上面。 */
export function drawFullMap(canvas: HTMLCanvasElement, atlas: HTMLCanvasElement, world: MapLike, battle?: BattleState) {
  const { ctx, w, h } = fitCanvas(canvas);
  const size = Math.min(w, h);
  const ox = (w - size) / 2;
  const oy = (h - size) / 2;
  const project = (x: number, z: number) => {
    const p = mapPoint(x, z, size);
    return { x: ox + p.x, y: oy + p.y };
  };
  // 字号/线宽按显示尺寸缩放：小画布不缩成蚂蚁字，大屏也不至于粗得糊脸。
  const scale = clamp(size / 460, 0.85, 1.4);

  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(atlas, ox, oy, size, size);

  // 轻压暗四周，把视线收在中间的山体上。
  const vignette = ctx.createRadialGradient(ox + size / 2, oy + size / 2, size * 0.3, ox + size / 2, oy + size / 2, size * 0.72);
  vignette.addColorStop(0, "rgba(0,0,0,0)");
  vignette.addColorStop(1, "rgba(10,14,12,0.45)");
  ctx.fillStyle = vignette;
  ctx.fillRect(ox, oy, size, size);

  drawPath(ctx, project, scale);

  // 山顶寨：寨墙圈一圈，门洞朝南。
  const o = SUMMIT_OUTPOST;
  const oc = project(o.x, o.z);
  const or = (o.radius / (BOUND * 2)) * size;
  ctx.save();
  ctx.beginPath();
  ctx.arc(oc.x, oc.y, or, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(200, 162, 60, 0.12)";
  ctx.fill();
  ctx.strokeStyle = "rgba(200, 162, 60, 0.72)";
  ctx.lineWidth = 1.8 * scale;
  ctx.setLineDash([4 * scale, 3 * scale]);
  ctx.stroke();
  ctx.restore();

  // 会战：全图尺度下按队聚合成 18 个圆点（半径随剩余人数增大、颜色随减员变淡），
  // 避免 198 个兵点把山脚平原糊成一片；小地图上才画到逐兵。
  if (battle) {
    for (const side of ["ally", "enemy"] as const) {
      for (const q of battle.armies[side].squads) {
        if (q.alive <= 0) continue;
        let sx = 0;
        let sz = 0;
        let n = 0;
        for (const u of q.units) {
          if (!u.alive) continue;
          sx += u.x;
          sz += u.z;
          n++;
        }
        if (!n) continue;
        const ratio = q.initial > 0 ? q.alive / q.initial : 0;
        const p = project(sx / n, sz / n);
        const r = (1.25 + 1.5 * ratio) * scale;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fillStyle = battleDotColor(side === "ally", ratio, 0.42 + ratio * 0.5);
        ctx.fill();
        ctx.strokeStyle = "rgba(12, 16, 14, 0.55)";
        ctx.lineWidth = 0.9 * scale;
        ctx.stroke();
      }
    }
  } else {
    // 存活敌人：小红点（清掉的据点不画）。
    for (const enemy of world.enemies) {
      if (enemy.dead) continue;
      const p = project(enemy.body.x, enemy.body.z);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.6 * scale, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(212, 92, 66, 0.9)";
      ctx.fill();
    }
  }

  // 据点：圆点 + 名字 + 清剿状态。先画点，再统一画字，字别被别的点压住。
  const labelStyle = (camp: MapLike["camps"][number]) =>
    camp.id === SUMMIT_OUTPOST.id ? "#f3d891" : camp.cleared ? "#b9d2af" : "#f0e6d2";
  world.camps.forEach((camp, index) => {
    const p = project(camp.x, camp.z);
    ctx.beginPath();
    ctx.arc(p.x, p.y, 5 * scale, 0, Math.PI * 2);
    ctx.fillStyle = camp.cleared ? "#9fc39a" : "#c05a3f";
    ctx.strokeStyle = "rgba(16, 22, 20, 0.92)";
    ctx.lineWidth = 2 * scale;
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "rgba(16, 22, 20, 0.92)";
    ctx.font = `600 ${Math.round(10 * scale)}px Georgia, "Songti SC", serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(index + 1), p.x, p.y + 0.5 * scale);
  });
  world.camps.forEach((camp) => {
    const p = project(camp.x, camp.z);
    // 名字写在点的右侧；偏右的据点（松林伏击、寨门）改写在左侧，避免出画。
    const flip = camp.x > 10;
    ctx.font = `600 ${Math.round(13 * scale)}px "Songti SC", "Noto Serif CJK SC", Georgia, serif`;
    ctx.textAlign = flip ? "right" : "left";
    ctx.textBaseline = "middle";
    const tx = p.x + (flip ? -10 : 10) * scale;
    const ty = p.y - 1 * scale;
    ctx.lineWidth = 3.4 * scale;
    ctx.strokeStyle = "rgba(14, 20, 18, 0.88)";
    ctx.lineJoin = "round";
    ctx.strokeText(camp.name, tx, ty);
    ctx.fillStyle = labelStyle(camp);
    ctx.fillText(camp.name, tx, ty);
    // 状态小字写不下就用勾：已清的据点名字后带一个「✓」。
    if (camp.cleared) {
      ctx.font = `${Math.round(10 * scale)}px Georgia, serif`;
      ctx.fillStyle = "#9fc39a";
      ctx.textAlign = flip ? "left" : "right";
      const mx = flip ? p.x + 10 * scale : p.x - 10 * scale;
      ctx.fillText("✓", mx, p.y + 11 * scale);
      const note = CAMP_NOTES[camp.id];
      if (note) {
        ctx.font = `${Math.round(9.5 * scale)}px "Songti SC", "Noto Serif CJK SC", Georgia, serif`;
        ctx.fillStyle = "rgba(185, 210, 175, 0.9)";
        ctx.textAlign = flip ? "right" : "left";
        ctx.fillText(note, tx, p.y + 24 * scale);
      }
    }
  });

  // 玩家箭头 + 脉冲圈。
  const pp = project(world.player.body.x, world.player.body.z);
  ctx.beginPath();
  ctx.arc(pp.x, pp.y, 11 * scale, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(240, 199, 94, 0.42)";
  ctx.lineWidth = 1.4 * scale;
  ctx.stroke();
  drawArrow(ctx, pp.x, pp.y, world.player.yaw, 9.5 * scale);

  // 指北。
  ctx.fillStyle = "rgba(240, 235, 220, 0.9)";
  ctx.font = `600 ${Math.round(12 * scale)}px Georgia, serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText("北 ↑", ox + size / 2, oy + 8 * scale);

  // 外框，和 HUD 的描边一个调子。
  ctx.strokeStyle = "rgba(232, 228, 214, 0.24)";
  ctx.lineWidth = Math.max(1, 1.5 * scale);
  ctx.strokeRect(ox + 0.5, oy + 0.5, size - 1, size - 1);
}
