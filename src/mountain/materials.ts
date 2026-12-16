// 山地模式的程序化材质库。
//
// 「CG 级」的一切表面细节都从这里的 canvas 纹理来：法线贴图从亮度反推，
// 斑驳/裂缝/木纹全部由确定性哈希决定，不引入任何外部贴图或 GLB 资产。
// 所有贴图可在 Node 构建里零成本（只在浏览器里画一次，256–512 px）。

import { Scene } from "@babylonjs/core/scene";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";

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
  return c;
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function varyHex(hex: string, amount: number, r: () => number) {
  const [R, G, B] = hexToRgb(hex);
  const k = 1 + (r() - 0.5) * 2 * amount;
  const h = (v: number) => Math.max(0, Math.min(255, Math.round(v * k + (r() - 0.5) * 14)));
  return `rgb(${h(R)},${h(G)},${h(B)})`;
}

/** 平铺值噪声：格点按 cells 取模，保证左右/上下无缝。 */
function tileNoise(size: number, cells: number, seed: number) {
  const out = new Float32Array(size * size);
  const lattice = new Float32Array(cells * cells);
  const r = rng(seed);
  for (let i = 0; i < lattice.length; i++) lattice[i] = r();
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * cells;
    const y0 = Math.floor(fy);
    const ty = fy - y0;
    const sy = ty * ty * (3 - 2 * ty);
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells;
      const x0 = Math.floor(fx);
      const tx = fx - x0;
      const sx = tx * tx * (3 - 2 * tx);
      const a = lattice[(y0 % cells) * cells + (x0 % cells)];
      const b = lattice[(y0 % cells) * cells + ((x0 + 1) % cells)];
      const c = lattice[((y0 + 1) % cells) * cells + (x0 % cells)];
      const d = lattice[((y0 + 1) % cells) * cells + ((x0 + 1) % cells)];
      out[y * size + x] = (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
    }
  }
  return out;
}

function fbm(size: number, cells: number, octaves: number, seed: number) {
  const out = new Float32Array(size * size);
  let amp = 0.5;
  let norm = 0;
  let c = cells;
  for (let o = 0; o < octaves; o++) {
    const n = tileNoise(size, Math.min(size, c), seed + o * 131);
    for (let i = 0; i < out.length; i++) out[i] += n[i] * amp;
    norm += amp;
    amp *= 0.5;
    c *= 2;
  }
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}

/** 用 fbm 叠加微调已有 canvas 的明暗：把平涂变成有层次的表面。 */
function grainOverlay(ctx: CanvasRenderingContext2D, size: number, field: Float32Array, amount: number, warm = 0) {
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0, p = 0; i < field.length; i++, p += 4) {
    const k = 1 + (field[i] - 0.5) * amount;
    d[p] = Math.max(0, Math.min(255, d[p] * k + warm * (field[i] - 0.5) * 30));
    d[p + 1] = Math.max(0, Math.min(255, d[p + 1] * k));
    d[p + 2] = Math.max(0, Math.min(255, d[p + 2] * k - warm * (field[i] - 0.5) * 20));
  }
  ctx.putImageData(img, 0, 0);
}

/** 从 canvas 亮度算切线空间法线贴图（环绕采样，可平铺）。 */
function normalCanvas(src: HTMLCanvasElement, strength: number) {
  const w = src.width;
  const h = src.height;
  const img = src.getContext("2d")!.getImageData(0, 0, w, h).data;
  const lum = new Float32Array(w * h);
  for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
    lum[i] = (img[p] * 0.299 + img[p + 1] * 0.587 + img[p + 2] * 0.114) / 255;
  }
  const out = makeCanvas(w, h);
  const octx = out.getContext("2d")!;
  const res = octx.createImageData(w, h);
  const rd = res.data;
  const at = (x: number, y: number) => lum[((y + h) % h) * w + ((x + w) % w)];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1) - at(x + 1, y - 1) - 2 * at(x + 1, y) - at(x + 1, y + 1)) * strength;
      const dy = (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1) - at(x - 1, y + 1) - 2 * at(x, y + 1) - at(x + 1, y + 1)) * strength;
      const nx = dx;
      const ny = -dy;
      const nz = 1;
      const len = Math.hypot(nx, ny, nz);
      const p = (y * w + x) * 4;
      rd[p] = Math.round((nx / len * 0.5 + 0.5) * 255);
      rd[p + 1] = Math.round((ny / len * 0.5 + 0.5) * 255);
      rd[p + 2] = Math.round((nz / len * 0.5 + 0.5) * 255);
      rd[p + 3] = 255;
    }
  }
  octx.putImageData(res, 0, 0);
  return out;
}

function texFromCanvas(scene: Scene, name: string, canvas: HTMLCanvasElement, opts: { alpha?: boolean; gamma?: boolean } = {}) {
  const tex = new DynamicTexture(name, canvas, scene, true);
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.anisotropicFilteringLevel = 8;
  if (opts.alpha) tex.hasAlpha = true;
  if (opts.gamma === false) tex.gammaSpace = false;
  // 传入现成 canvas 时构造函数不会自动上传，必须手动 update 一次。
  tex.update();
  return tex;
}

function normalTexFromCanvas(scene: Scene, name: string, canvas: HTMLCanvasElement, strength: number, outSize?: number) {
  let nc = normalCanvas(canvas, strength);
  if (outSize && outSize !== canvas.width) {
    const scaled = makeCanvas(outSize, Math.round((outSize * canvas.height) / canvas.width));
    scaled.getContext("2d")!.drawImage(nc, 0, 0, scaled.width, scaled.height);
    nc = scaled;
  }
  return texFromCanvas(scene, name, nc, { gamma: false });
}

// ——————————————————————————————————————————————————————————————
// 各类表面贴图
// ——————————————————————————————————————————————————————————————

function barkCanvas() {
  const size = 512;
  const c = makeCanvas(size);
  const ctx = c.getContext("2d")!;
  const r = rng(101);
  ctx.fillStyle = "#5a4635";
  ctx.fillRect(0, 0, size, size);
  // 纵向树皮沟槽：每条画三份，左右接缝处也连续。
  for (let i = 0; i < 150; i++) {
    const x = r() * size;
    const dark = r() > 0.42;
    ctx.strokeStyle = dark ? `rgba(30,22,15,${0.18 + r() * 0.4})` : `rgba(150,124,90,${0.1 + r() * 0.22})`;
    ctx.lineWidth = 0.8 + r() * 3.2;
    const drift = (r() - 0.5) * 26;
    for (const ox of [-size, 0, size]) {
      ctx.beginPath();
      ctx.moveTo(x + ox, 0);
      ctx.bezierCurveTo(x + ox + drift, size * 0.3, x + ox - drift, size * 0.7, x + ox, size);
      ctx.stroke();
    }
  }
  // 树节。
  for (let i = 0; i < 5; i++) {
    const x = r() * size;
    const y = r() * size;
    for (let k = 4; k >= 1; k--) {
      ctx.strokeStyle = `rgba(28,20,13,${0.2 + k * 0.08})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(x, y, k * 5, k * 8, 0.2, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(24,17,11,0.55)";
    ctx.beginPath();
    ctx.ellipse(x, y, 5, 8, 0.2, 0, Math.PI * 2);
    ctx.fill();
  }
  // 地衣斑块。
  for (let i = 0; i < 26; i++) {
    ctx.fillStyle = `rgba(122,132,96,${0.08 + r() * 0.1})`;
    ctx.beginPath();
    ctx.ellipse(r() * size, r() * size, 8 + r() * 22, 12 + r() * 30, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  grainOverlay(ctx, size, fbm(size, 8, 4, 55), 0.55, 1);
  return c;
}

function plankCanvas(seed: number, palette: string[], seam: string, nail: boolean) {
  const size = 512;
  const c = makeCanvas(size);
  const ctx = c.getContext("2d")!;
  const r = rng(seed);
  const rows = 5;
  const rowH = size / rows;
  for (let row = 0; row < rows; row++) {
    const y0 = row * rowH;
    ctx.fillStyle = varyHex(palette[row % palette.length], 0.12, r);
    ctx.fillRect(0, y0, size, rowH);
    // 横向木纹。
    for (let i = 0; i < 46; i++) {
      const y = y0 + 3 + r() * (rowH - 6);
      ctx.strokeStyle = r() > 0.5 ? `rgba(38,26,16,${0.06 + r() * 0.17})` : `rgba(225,200,160,${0.04 + r() * 0.11})`;
      ctx.lineWidth = 0.7 + r() * 1.8;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(size * 0.3, y + (r() - 0.5) * 12, size * 0.7, y + (r() - 0.5) * 12, size, y + (r() - 0.5) * 5);
      ctx.stroke();
    }
    // 板缝阴影 + 高光。
    ctx.fillStyle = seam;
    ctx.fillRect(0, y0, size, 4);
    ctx.fillStyle = "rgba(255,236,200,0.07)";
    ctx.fillRect(0, y0 + 4, size, 2);
    // 木节。
    if (r() > 0.45) {
      const kx = r() * size;
      const ky = y0 + rowH * (0.3 + r() * 0.4);
      for (let k = 3; k >= 1; k--) {
        ctx.strokeStyle = `rgba(34,22,12,${0.14 + k * 0.06})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.ellipse(kx, ky, k * 5, k * 3.2, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    // 竖缝/钉子。
    if (nail) {
      for (const nx of [30 + r() * 30, size - 30 - r() * 30]) {
        for (const ny of [y0 + rowH * 0.22, y0 + rowH * 0.78]) {
          ctx.fillStyle = "rgba(20,16,12,0.8)";
          ctx.beginPath();
          ctx.arc(nx, ny, 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "rgba(200,190,170,0.3)";
          ctx.beginPath();
          ctx.arc(nx - 0.9, ny - 0.9, 1.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }
  // 风化竖流痕。
  for (let i = 0; i < 16; i++) {
    ctx.fillStyle = `rgba(24,18,12,${0.03 + r() * 0.05})`;
    ctx.fillRect(r() * size, r() * size * 0.4, 2 + r() * 9, 60 + r() * 200);
  }
  grainOverlay(ctx, size, fbm(size, 6, 4, seed + 17), 0.42, 1);
  return c;
}

function stoneCanvas() {
  const size = 512;
  const c = makeCanvas(size);
  const ctx = c.getContext("2d")!;
  const r = rng(211);
  // 灰浆底。
  ctx.fillStyle = "#35312b";
  ctx.fillRect(0, 0, size, size);
  const palette = ["#716d63", "#79746a", "#63615a", "#7d776b", "#6a6458", "#686e5d", "#5d5a52", "#847d6f"];
  const rows = 7;
  const rowH = size / rows;
  for (let row = 0; row < rows; row++) {
    const y0 = row * rowH;
    let x = row % 2 === 0 ? 0 : -20 - r() * 30;
    while (x < size) {
      const w = 52 + r() * 62;
      const inset = 3 + r() * 1.5;
      const col = palette[Math.floor(r() * palette.length)];
      const jitter = () => (r() - 0.5) * 5;
      const pts: [number, number][] = [
        [x + inset + jitter(), y0 + inset + jitter()],
        [x + w - inset + jitter(), y0 + inset + jitter()],
        [x + w - inset + jitter(), y0 + rowH - inset + jitter()],
        [x + inset + jitter(), y0 + rowH - inset + jitter()],
      ];
      ctx.fillStyle = varyHex(col, 0.1, r);
      ctx.beginPath();
      pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
      ctx.closePath();
      ctx.fill();
      // 石面受光/背光棱。
      ctx.strokeStyle = "rgba(255,250,235,0.16)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pts[3][0], pts[3][1]);
      ctx.lineTo(pts[0][0], pts[0][1]);
      ctx.lineTo(pts[1][0], pts[1][1]);
      ctx.stroke();
      ctx.strokeStyle = "rgba(0,0,0,0.35)";
      ctx.beginPath();
      ctx.moveTo(pts[1][0], pts[1][1]);
      ctx.lineTo(pts[2][0], pts[2][1]);
      ctx.lineTo(pts[3][0], pts[3][1]);
      ctx.stroke();
      // 斑点与凹坑。
      for (let k = 0; k < 14; k++) {
        ctx.fillStyle = r() > 0.5 ? "rgba(255,250,235,0.06)" : "rgba(0,0,0,0.12)";
        ctx.beginPath();
        ctx.arc(x + inset + r() * (w - inset * 2), y0 + inset + r() * (rowH - inset * 2), 1 + r() * 4, 0, Math.PI * 2);
        ctx.fill();
      }
      x += w;
    }
  }
  // 苔藓/水渍。
  for (let i = 0; i < 22; i++) {
    ctx.fillStyle = `rgba(92,108,72,${0.08 + r() * 0.12})`;
    ctx.beginPath();
    ctx.ellipse(r() * size, r() * size, 10 + r() * 30, 6 + r() * 20, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  grainOverlay(ctx, size, fbm(size, 16, 3, 77), 0.5, 0);
  return c;
}

function thatchCanvas() {
  const size = 512;
  const c = makeCanvas(size);
  const ctx = c.getContext("2d")!;
  const r = rng(307);
  ctx.fillStyle = "#6f5a2d";
  ctx.fillRect(0, 0, size, size);
  const rows = 6;
  const rowH = size / rows;
  const colors = ["#b39450", "#c7a763", "#8b7238", "#6a5326", "#a1843f", "#d0b271", "#59451f", "#9a8347"];
  for (let row = 0; row < rows; row++) {
    const y0 = row * rowH;
    // 本层草束自压住上一层，底边压一道阴影。
    ctx.fillStyle = "rgba(32,22,10,0.24)";
    ctx.fillRect(0, y0 + rowH - 14, size, 14);
    for (let i = 0; i < 430; i++) {
      const x = r() * size;
      const y = y0 + r() * rowH * 0.55;
      const len = rowH * (0.5 + r() * 0.65);
      const slant = (r() - 0.5) * 10;
      ctx.strokeStyle = colors[Math.floor(r() * colors.length)];
      ctx.globalAlpha = 0.45 + r() * 0.45;
      ctx.lineWidth = 1 + r() * 1.6;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + slant * 0.4, y + len * 0.5, x + slant, y + len);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  // 顶层亮草与暗缝。
  for (let i = 0; i < 60; i++) {
    ctx.strokeStyle = r() > 0.5 ? "rgba(240,214,150,0.25)" : "rgba(36,26,12,0.28)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    const x = r() * size;
    const y = r() * size;
    ctx.moveTo(x, y);
    ctx.lineTo(x + (r() - 0.5) * 8, y + 10 + r() * 18);
    ctx.stroke();
  }
  grainOverlay(ctx, size, fbm(size, 10, 3, 41), 0.4, 1);
  return c;
}

function plasterCanvas() {
  const size = 256;
  const c = makeCanvas(size);
  const ctx = c.getContext("2d")!;
  const r = rng(409);
  ctx.fillStyle = "#a88e69";
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 60; i++) {
    ctx.fillStyle = r() > 0.5 ? `rgba(205,184,146,${0.05 + r() * 0.12})` : `rgba(112,90,62,${0.05 + r() * 0.12})`;
    ctx.beginPath();
    ctx.ellipse(r() * size, r() * size, 12 + r() * 44, 8 + r() * 30, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  // 裂纹。
  for (let i = 0; i < 7; i++) {
    let x = r() * size;
    let y = r() * size;
    ctx.strokeStyle = `rgba(58,42,26,${0.25 + r() * 0.25})`;
    ctx.lineWidth = 0.8 + r() * 0.9;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 6; k++) {
      x += (r() - 0.5) * 30;
      y += 8 + r() * 18;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // 草筋。
  for (let i = 0; i < 180; i++) {
    ctx.strokeStyle = `rgba(214,188,124,${0.12 + r() * 0.22})`;
    ctx.lineWidth = 0.8;
    const x = r() * size;
    const y = r() * size;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (r() - 0.5) * 12, y + (r() - 0.5) * 12);
    ctx.stroke();
  }
  grainOverlay(ctx, size, fbm(size, 8, 4, 19), 0.32, 1);
  return c;
}

function metalCanvas(base: string, light: string, dark: string, seed: number) {
  const size = 256;
  const c = makeCanvas(size);
  const ctx = c.getContext("2d")!;
  const r = rng(seed);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = r() > 0.5 ? light : dark;
    ctx.globalAlpha = 0.05 + r() * 0.12;
    ctx.beginPath();
    ctx.ellipse(r() * size, r() * size, 6 + r() * 30, 3 + r() * 10, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (let i = 0; i < 120; i++) {
    ctx.strokeStyle = r() > 0.5 ? light : dark;
    ctx.globalAlpha = 0.06 + r() * 0.14;
    ctx.lineWidth = 0.6 + r();
    const x = r() * size;
    const y = r() * size;
    const len = 10 + r() * 50;
    const a = r() * Math.PI;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  return c;
}

function ropeCanvas() {
  const size = 128;
  const c = makeCanvas(size);
  const ctx = c.getContext("2d")!;
  const r = rng(501);
  ctx.fillStyle = "#a98f62";
  ctx.fillRect(0, 0, size, size);
  for (let i = -size; i < size * 2; i += 13) {
    ctx.strokeStyle = "rgba(58,42,22,0.5)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.stroke();
    ctx.strokeStyle = "rgba(232,208,158,0.35)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(i + 6, 0);
    ctx.lineTo(i + size + 6, size);
    ctx.stroke();
  }
  grainOverlay(ctx, size, fbm(size, 16, 2, 23), 0.35, 0);
  return c;
}

/** 松针/灌木用的中性纹理：只提供针叶颗粒与明暗，颜色由顶点色决定。 */
function needleCanvas() {
  const size = 256;
  const c = makeCanvas(size);
  const ctx = c.getContext("2d")!;
  const r = rng(521);
  ctx.fillStyle = "#cfd4c8";
  ctx.fillRect(0, 0, size, size);
  // 细碎针叶短线。
  for (let i = 0; i < 2600; i++) {
    const x = r() * size;
    const y = r() * size;
    const a = r() * Math.PI;
    const len = 3 + r() * 7;
    const light = r() > 0.45;
    ctx.strokeStyle = light ? `rgba(255,255,244,${0.16 + r() * 0.26})` : `rgba(38,52,34,${0.2 + r() * 0.32})`;
    ctx.lineWidth = 0.8 + r() * 1.1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
    ctx.stroke();
  }
  return c;
}

function dirtCanvas() {
  const size = 256;
  const c = makeCanvas(size);
  const ctx = c.getContext("2d")!;
  const r = rng(601);
  ctx.fillStyle = "#6c5942";
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 70; i++) {
    ctx.fillStyle = r() > 0.5 ? `rgba(180,150,110,${0.05 + r() * 0.1})` : `rgba(42,32,22,${0.05 + r() * 0.14})`;
    ctx.beginPath();
    ctx.ellipse(r() * size, r() * size, 8 + r() * 34, 6 + r() * 22, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 120; i++) {
    const x = r() * size;
    const y = r() * size;
    const s = 1 + r() * 4;
    ctx.fillStyle = varyHex(r() > 0.4 ? "#8c8578" : "#5a4d3c", 0.15, r);
    ctx.beginPath();
    ctx.ellipse(x, y, s, s * 0.7, r() * 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255,245,225,0.18)";
    ctx.beginPath();
    ctx.arc(x - s * 0.2, y - s * 0.2, s * 0.35, 0, Math.PI * 2);
    ctx.fill();
  }
  grainOverlay(ctx, size, fbm(size, 12, 4, 31), 0.62, 1);
  return c;
}

function rockCanvas() {
  const size = 512;
  const c = makeCanvas(size);
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(size, size);
  const r = rng(701);
  const f1 = fbm(size, 4, 5, 811);
  const f2 = fbm(size, 16, 3, 941);
  const strata = fbm(size, 3, 2, 977);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const band = Math.sin((y / size) * Math.PI * 2 * 5 + strata[i] * 9) * 0.5 + 0.5;
      const v = 0.62 + (f1[i] - 0.5) * 0.42 + (f2[i] - 0.5) * 0.22 + (band - 0.5) * 0.1;
      const moss = Math.max(0, f1[i] - 0.56) * 2.2;
      const p = i * 4;
      d[p] = Math.max(0, Math.min(255, v * 178 - moss * 42));
      d[p + 1] = Math.max(0, Math.min(255, v * 174 - moss * 14));
      d[p + 2] = Math.max(0, Math.min(255, v * 166 - moss * 46));
      d[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // 裂缝。
  for (let i = 0; i < 26; i++) {
    let x = r() * size;
    let y = r() * size;
    ctx.strokeStyle = `rgba(26,24,20,${0.25 + r() * 0.35})`;
    ctx.lineWidth = 0.8 + r() * 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 5; k++) {
      x += (r() - 0.5) * 46;
      y += (r() - 0.3) * 26;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  return c;
}

/** 地形细节贴图：中性偏亮，颜色由顶点色乘上来。 */
function groundCanvas() {
  const size = 512;
  const c = makeCanvas(size);
  const ctx = c.getContext("2d")!;
  const r = rng(881);
  ctx.fillStyle = "#d4d2c9";
  ctx.fillRect(0, 0, size, size);
  // 大中小三级斑块。
  for (let i = 0; i < 120; i++) {
    const x = r() * size;
    const y = r() * size;
    const rad = 14 + r() * 70;
    const light = r() > 0.5;
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        if (x + ox + rad < 0 || x + ox - rad > size || y + oy + rad < 0 || y + oy - rad > size) continue;
        const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad);
        g.addColorStop(0, light ? "rgba(255,255,248,0.16)" : "rgba(70,66,56,0.14)");
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);
      }
    }
  }
  // 细颗粒。
  for (let i = 0; i < 14000; i++) {
    const v = r();
    ctx.fillStyle = v > 0.5 ? "rgba(255,255,250,0.12)" : "rgba(34,32,26,0.11)";
    ctx.fillRect(r() * size, r() * size, 1.2 + r() * 1.4, 1.2 + r() * 1.4);
  }
  // 草叶短线（比旧版更密，近看才成草地）。
  for (let i = 0; i < 4600; i++) {
    const x = r() * size;
    const y = r() * size;
    const len = 2.5 + r() * 6;
    const tilt = (r() - 0.5) * 1.4;
    ctx.strokeStyle = r() > 0.5 ? "rgba(255,255,242,0.16)" : "rgba(34,44,24,0.16)";
    ctx.lineWidth = 0.8 + r();
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.sin(tilt) * len, y - Math.cos(tilt) * len);
    ctx.stroke();
  }
  // 碎石与土裂。
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = `rgba(255,252,240,${0.1 + r() * 0.12})`;
    ctx.beginPath();
    ctx.ellipse(r() * size, r() * size, 1 + r() * 3, 0.8 + r() * 2, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

function waterCanvas() {
  const size = 256;
  // 直接由波函数生成高度场 → 法线；另给一张很淡的深浅水纹漫反射。
  const h = new Float32Array(size * size);
  const f = fbm(size, 8, 4, 1201);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2;
      const v = (y / size) * Math.PI * 2;
      const i = y * size + x;
      h[i] = Math.sin(u * 3 + v * 2) * 0.25 + Math.sin(u * 5 - v * 4 + 1.3) * 0.14 + (f[i] - 0.5) * 0.9;
    }
  }
  const nc = makeCanvas(size);
  const nctx = nc.getContext("2d")!;
  const img = nctx.createImageData(size, size);
  const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * 1.7;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 1.7;
      let nx = -dx;
      let ny = -dy;
      const nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      const p = (y * size + x) * 4;
      img.data[p] = Math.round((nx * 0.5 + 0.5) * 255);
      img.data[p + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      img.data[p + 2] = Math.round((nz / len * 0.5 + 0.5) * 255);
      img.data[p + 3] = 255;
    }
  }
  nctx.putImageData(img, 0, 0);
  const mc = makeCanvas(size);
  const mctx = mc.getContext("2d")!;
  mctx.fillStyle = "#e6f0f0";
  mctx.fillRect(0, 0, size, size);
  const r = rng(1301);
  for (let i = 0; i < 90; i++) {
    mctx.strokeStyle = r() > 0.5 ? "rgba(255,255,255,0.22)" : "rgba(70,100,110,0.18)";
    mctx.lineWidth = 1 + r() * 2.4;
    const x = r() * size;
    const y = r() * size;
    mctx.beginPath();
    mctx.moveTo(x, y);
    mctx.bezierCurveTo(x + 20, y - 6 + r() * 12, x + 50, y - 8 + r() * 16, x + 80 + r() * 40, y + (r() - 0.5) * 12);
    mctx.stroke();
  }
  return { normal: nc, map: mc };
}

function flameCanvas() {
  const w = 128;
  const h = 192;
  const c = makeCanvas(w, h);
  const ctx = c.getContext("2d")!;
  const grad = ctx.createRadialGradient(w / 2, h * 0.72, 4, w / 2, h * 0.6, h * 0.52);
  grad.addColorStop(0, "rgba(255,250,220,1)");
  grad.addColorStop(0.22, "rgba(255,206,90,0.95)");
  grad.addColorStop(0.5, "rgba(255,120,28,0.72)");
  grad.addColorStop(0.78, "rgba(190,42,10,0.3)");
  grad.addColorStop(1, "rgba(80,10,0,0)");
  ctx.fillStyle = grad;
  // 火舌：下宽上尖的贝塞尔轮廓。
  ctx.beginPath();
  ctx.moveTo(w / 2, 12);
  ctx.bezierCurveTo(w * 0.68, h * 0.36, w * 0.86, h * 0.58, w * 0.72, h * 0.84);
  ctx.bezierCurveTo(w * 0.62, h * 0.98, w * 0.38, h * 0.98, w * 0.28, h * 0.84);
  ctx.bezierCurveTo(w * 0.14, h * 0.58, w * 0.34, h * 0.36, w / 2, 12);
  ctx.closePath();
  ctx.fill();
  // 火心。
  const inner = ctx.createRadialGradient(w / 2, h * 0.74, 2, w / 2, h * 0.7, w * 0.3);
  inner.addColorStop(0, "rgba(255,255,240,0.95)");
  inner.addColorStop(0.6, "rgba(255,214,110,0.55)");
  inner.addColorStop(1, "rgba(255,140,30,0)");
  ctx.fillStyle = inner;
  ctx.beginPath();
  ctx.ellipse(w / 2, h * 0.74, w * 0.26, h * 0.2, 0, 0, Math.PI * 2);
  ctx.fill();
  // 外缘柔光。
  const halo = ctx.createRadialGradient(w / 2, h * 0.72, 4, w / 2, h * 0.72, w * 0.5);
  halo.addColorStop(0, "rgba(255,150,50,0.35)");
  halo.addColorStop(1, "rgba(255,90,10,0)");
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, w, h);
  return c;
}

function smokeCanvas() {
  const size = 128;
  const c = makeCanvas(size);
  const ctx = c.getContext("2d")!;
  const r = rng(1511);
  for (let i = 0; i < 34; i++) {
    const x = size * (0.2 + r() * 0.6);
    const y = size * (0.2 + r() * 0.6);
    const rad = size * (0.12 + r() * 0.26);
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    const a = 0.05 + r() * 0.08;
    g.addColorStop(0, `rgba(228,222,212,${a})`);
    g.addColorStop(1, "rgba(228,222,212,0)");
    ctx.fillStyle = g;
    ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  return c;
}

function softDotCanvas() {
  const size = 64;
  const c = makeCanvas(size);
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,246,210,1)");
  g.addColorStop(0.35, "rgba(255,170,60,0.85)");
  g.addColorStop(1, "rgba(255,90,10,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return c;
}

function paperCanvas() {
  const size = 128;
  const c = makeCanvas(size);
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size * 0.58, 4, size / 2, size / 2, size * 0.7);
  g.addColorStop(0, "#ffe0a4");
  g.addColorStop(0.55, "#e9a85a");
  g.addColorStop(1, "#8a5526");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const r = rng(1601);
  for (let i = 0; i < 5; i++) {
    ctx.strokeStyle = "rgba(70,40,15,0.25)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(r() * size, 0);
    ctx.lineTo(r() * size, size);
    ctx.stroke();
  }
  return c;
}

const BK = '"KaiTi","STKaiti","DFKai-SB","Kaiti SC","SimSun","Songti SC","Noto Serif CJK SC",serif';

/** 布面旗帜：底色 + 织纹 + 双线镶边 + 圆形徽记 + 汉字。 */
function bannerCanvas(base: string, trim: string, glyph: string, motif: "mountain" | "flame" | "wave" | "blade" | "gate" | "seal", w = 320, h = 448) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext("2d")!;
  const r = rng(1701 + glyph.charCodeAt(0));
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  // 织纹。
  for (let y = 0; y < h; y += 3) {
    ctx.fillStyle = `rgba(255,255,255,${0.025 + (y % 6 === 0 ? 0.02 : 0)})`;
    ctx.fillRect(0, y, w, 1);
  }
  for (let x = 0; x < w; x += 4) {
    ctx.fillStyle = "rgba(0,0,0,0.05)";
    ctx.fillRect(x, 0, 1, h);
  }
  // 旧化污渍。
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = r() > 0.5 ? `rgba(255,230,190,${0.02 + r() * 0.05})` : `rgba(20,10,6,${0.04 + r() * 0.08})`;
    ctx.beginPath();
    ctx.ellipse(r() * w, r() * h, 8 + r() * 30, 16 + r() * 60, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  // 镶边。
  ctx.strokeStyle = trim;
  ctx.lineWidth = 7;
  ctx.strokeRect(12, 12, w - 24, h - 24);
  ctx.lineWidth = 2;
  ctx.strokeRect(24, 24, w - 48, h - 48);
  // 角纹。
  ctx.fillStyle = trim;
  for (const [cx, cy] of [[24, 24], [w - 24, 24], [24, h - 24], [w - 24, h - 24]] as const) {
    ctx.beginPath();
    ctx.arc(cx, cy, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  // 圆徽。
  const cx = w / 2;
  const cy = h * 0.42;
  const rad = Math.min(w, h) * 0.27;
  ctx.strokeStyle = trim;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, rad, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, rad - 9, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = trim;
  ctx.strokeStyle = trim;
  ctx.lineJoin = "round";
  if (motif === "mountain") {
    ctx.beginPath();
    ctx.moveTo(cx - rad * 0.62, cy + rad * 0.42);
    ctx.lineTo(cx - rad * 0.22, cy - rad * 0.16);
    ctx.lineTo(cx - rad * 0.02, cy + rad * 0.14);
    ctx.lineTo(cx + rad * 0.2, cy - rad * 0.38);
    ctx.lineTo(cx + rad * 0.64, cy + rad * 0.42);
    ctx.closePath();
    ctx.fill();
  } else if (motif === "flame") {
    ctx.beginPath();
    ctx.moveTo(cx, cy - rad * 0.6);
    ctx.bezierCurveTo(cx + rad * 0.5, cy - rad * 0.05, cx + rad * 0.42, cy + rad * 0.5, cx, cy + rad * 0.52);
    ctx.bezierCurveTo(cx - rad * 0.42, cy + rad * 0.5, cx - rad * 0.5, cy - rad * 0.05, cx, cy - rad * 0.6);
    ctx.fill();
  } else if (motif === "wave") {
    ctx.lineWidth = 6;
    for (let k = -1; k <= 1; k++) {
      ctx.beginPath();
      ctx.moveTo(cx - rad * 0.56, cy + k * rad * 0.24);
      ctx.bezierCurveTo(cx - rad * 0.2, cy + k * rad * 0.24 - rad * 0.26, cx + rad * 0.2, cy + k * rad * 0.24 + rad * 0.26, cx + rad * 0.56, cy + k * rad * 0.24);
      ctx.stroke();
    }
  } else if (motif === "blade") {
    ctx.beginPath();
    ctx.moveTo(cx, cy - rad * 0.62);
    ctx.lineTo(cx + rad * 0.14, cy + rad * 0.2);
    ctx.lineTo(cx, cy + rad * 0.58);
    ctx.lineTo(cx - rad * 0.14, cy + rad * 0.2);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(cx - rad * 0.34, cy + rad * 0.12, rad * 0.68, rad * 0.1);
  } else if (motif === "gate") {
    ctx.fillRect(cx - rad * 0.46, cy - rad * 0.42, rad * 0.16, rad * 0.86);
    ctx.fillRect(cx + rad * 0.3, cy - rad * 0.42, rad * 0.16, rad * 0.86);
    ctx.fillRect(cx - rad * 0.62, cy - rad * 0.42, rad * 1.24, rad * 0.14);
    ctx.fillRect(cx - rad * 0.52, cy - rad * 0.06, rad * 0.44, rad * 0.5);
    ctx.fillRect(cx + rad * 0.08, cy - rad * 0.06, rad * 0.44, rad * 0.5);
  } else {
    ctx.beginPath();
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
      const px = cx + Math.cos(a) * rad * 0.5;
      const py = cy + Math.sin(a) * rad * 0.5;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
      const a2 = a + Math.PI / 4;
      ctx.lineTo(cx + Math.cos(a2) * rad * 0.24, cy + Math.sin(a2) * rad * 0.24);
    }
    ctx.closePath();
    ctx.fill();
  }
  // 大字。
  if (glyph) {
    ctx.font = `900 ${Math.round(w * 0.36)}px ${BK}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "rgba(20,8,4,0.55)";
    ctx.fillText(glyph, cx + 3, h * 0.73 + 3);
    ctx.fillStyle = trim;
    ctx.fillText(glyph, cx, h * 0.73);
  }
  return c;
}

function plaqueCanvas(text: string) {
  const w = 512;
  const h = 192;
  const c = makeCanvas(w, h);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#2a1b11";
  ctx.fillRect(0, 0, w, h);
  // 木纹。
  const r = rng(1801);
  for (let i = 0; i < 40; i++) {
    ctx.strokeStyle = r() > 0.5 ? "rgba(80,52,28,0.35)" : "rgba(12,8,4,0.4)";
    ctx.lineWidth = 1 + r() * 2;
    const y = r() * h;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(w * 0.3, y + (r() - 0.5) * 14, w * 0.7, y + (r() - 0.5) * 14, w, y);
    ctx.stroke();
  }
  // 金边。
  ctx.strokeStyle = "#c9a044";
  ctx.lineWidth = 8;
  ctx.strokeRect(10, 10, w - 20, h - 20);
  ctx.strokeStyle = "rgba(255,225,150,0.55)";
  ctx.lineWidth = 2;
  ctx.strokeRect(20, 20, w - 40, h - 40);
  // 字。
  ctx.font = `900 118px ${BK}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(0,0,0,0.6)";
  ctx.fillText(text, w / 2 + 5, h / 2 + 7);
  const g = ctx.createLinearGradient(0, 30, 0, h - 30);
  g.addColorStop(0, "#f7dc8e");
  g.addColorStop(0.5, "#cfa244");
  g.addColorStop(1, "#8f6a24");
  ctx.fillStyle = g;
  ctx.fillText(text, w / 2, h / 2 + 2);
  return c;
}

export type Materials = ReturnType<typeof createMaterials>;

export function createMaterials(scene: Scene) {
  const bark = barkCanvas();
  const planks = plankCanvas(221, ["#6b553a", "#735c3f", "#5f4b33", "#7a6244"], "#221810", true);
  const darkPlanks = plankCanvas(225, ["#4a3826", "#3f2f20", "#54412c", "#463424"], "#160f09", false);
  const pale = plankCanvas(223, ["#a08861", "#ac946c", "#947c56", "#b39b74"], "#3a2c1c", true);
  const needles = needleCanvas();
  const stone = stoneCanvas();
  const thatch = thatchCanvas();
  const plaster = plasterCanvas();
  const ironC = metalCanvas("#4a4e55", "#8d949c", "#1f2226", 601);
  const goldC = metalCanvas("#b98d3a", "#f2d488", "#6c4c1a", 603);
  const ropeC = ropeCanvas();
  const dirtC = dirtCanvas();
  const rockC = rockCanvas();
  const groundC = groundCanvas();
  const paperC = paperCanvas();
  const waterC = waterCanvas();

  const std = (
    name: string,
    cfg: {
      map?: HTMLCanvasElement;
      normal?: HTMLCanvasElement;
      normalStrength?: number;
      color?: string;
      specular?: [number, number, number];
      power?: number;
      emissive?: string;
      emissiveScale?: number;
      backFace?: boolean;
      alpha?: boolean;
      maxLights?: number;
    },
  ) => {
    const mat = new StandardMaterial(name, scene);
    const color = Color3.FromHexString(cfg.color ?? "#ffffff");
    mat.diffuseColor = color;
    mat.specularColor = cfg.specular ? new Color3(...cfg.specular) : new Color3(0.03, 0.03, 0.03);
    mat.specularPower = cfg.power ?? 16;
    mat.ambientColor = new Color3(0.12, 0.12, 0.12);
    mat.maxSimultaneousLights = cfg.maxLights ?? 5;
    if (cfg.map) mat.diffuseTexture = texFromCanvas(scene, `${name}-map`, cfg.map, { alpha: cfg.alpha });
    if (cfg.normal) mat.bumpTexture = normalTexFromCanvas(scene, `${name}-nrm`, cfg.normal, cfg.normalStrength ?? 1.5);
    if (cfg.emissive) {
      mat.emissiveColor = Color3.FromHexString(cfg.emissive).scale(cfg.emissiveScale ?? 1);
      mat.specularColor = Color3.Black();
    }
    if (cfg.backFace) {
      mat.backFaceCulling = false;
      mat.twoSidedLighting = true;
    }
    if (cfg.alpha) {
      mat.useAlphaFromDiffuseTexture = true;
    }
    return mat;
  };

  const M = {
    bark: std("bark", { map: bark, normal: bark, normalStrength: 1.5, specular: [0.06, 0.06, 0.05], power: 10 }),
    timber: std("timber", {
      map: darkPlanks,
      normal: darkPlanks,
      normalStrength: 1.3,
      specular: [0.05, 0.05, 0.04],
      power: 9,
    }),
    needles: std("needles", {
      map: needles,
      normal: needles,
      normalStrength: 1.5,
      specular: [0.035, 0.045, 0.035],
      power: 8,
      backFace: true,
    }),
    planks: std("planks", { map: planks, normal: planks, normalStrength: 1.4, specular: [0.07, 0.07, 0.06], power: 12 }),
    pale: std("pale", { map: pale, normal: pale, normalStrength: 1.3, specular: [0.07, 0.07, 0.06], power: 12 }),
    stone: std("stone", { map: stone, normal: stone, normalStrength: 2.0, specular: [0.05, 0.05, 0.05], power: 10 }),
    thatch: std("thatch", { map: thatch, normal: thatch, normalStrength: 1.6, specular: [0.04, 0.04, 0.03], power: 8, backFace: true }),
    plaster: std("plaster", { map: plaster, normal: plaster, normalStrength: 1.0, specular: [0.03, 0.03, 0.03], power: 8 }),
    iron: std("iron", { map: ironC, normal: ironC, normalStrength: 0.6, specular: [0.55, 0.56, 0.6], power: 42 }),
    gold: std("gold", { map: goldC, normal: goldC, normalStrength: 0.6, specular: [0.95, 0.78, 0.42], power: 54, emissive: "#2a1d08", emissiveScale: 1 }),
    rope: std("rope", { map: ropeC, specular: [0.03, 0.03, 0.02], power: 6 }),
    dirt: std("dirt", { map: dirtC, normal: dirtC, normalStrength: 1.2, specular: [0.02, 0.02, 0.02], power: 6 }),
    rock: std("rock-cg", { map: rockC, normal: rockC, normalStrength: 2.2, specular: [0.06, 0.06, 0.06], power: 12 }),
    ground: std("ground-cg", { map: groundC, normal: groundC, normalStrength: 0.9, specular: [0.03, 0.03, 0.03], power: 8 }),
    ash: std("ash", { color: "#2a2622", specular: [0, 0, 0], power: 4 }),
    ember: std("ember", { color: "#ff8a32", emissive: "#ff6a1a", emissiveScale: 1.5 }),
    paper: std("paper", { map: paperC, color: "#ffffff", emissive: "#ffb35c", emissiveScale: 0.85 }),
    water: std("water-cg", {
      map: waterC.map,
      normal: waterC.normal,
      normalStrength: 2.0,
      color: "#ffffff",
      specular: [0.85, 0.92, 0.9],
      power: 220,
      backFace: true,
      emissive: "#123c46",
      emissiveScale: 1,
    }),
    flame: std("flame", { map: flameCanvas(), emissive: "#ffffff", emissiveScale: 2.4, backFace: true, alpha: true }),
    smoke: std("smoke", { map: smokeCanvas(), color: "#8a8a86", emissive: "#6c6b66", emissiveScale: 0.5, backFace: true, alpha: true }),
    spark: std("spark", { map: softDotCanvas(), emissive: "#ffffff", emissiveScale: 2.6, backFace: true, alpha: true }),
  };
  M.flame.disableLighting = true;
  M.flame.alphaMode = 1; // ALPHA_ADD
  M.flame.disableDepthWrite = true;
  M.flame.needDepthPrePass = false;
  M.spark.disableLighting = true;
  M.spark.alphaMode = 1;
  M.spark.disableDepthWrite = true;
  M.smoke.disableDepthWrite = true;
  M.smoke.alpha = 0.75;
  M.water.alpha = 0.9;
  M.water.needDepthPrePass = false;

  // 旗与竖幅：按据点色生成，缓存复用。
  const bannerCache = new Map<string, StandardMaterial>();
  function banner(name: string, base: string, trim: string, glyph: string, motif: "mountain" | "flame" | "wave" | "blade" | "gate" | "seal", w = 320, h = 448) {
    const key = `${name}:${base}:${glyph}:${w}x${h}`;
    let mat = bannerCache.get(key);
    if (!mat) {
      const canvas = bannerCanvas(base, trim, glyph, motif, w, h);
      mat = std(`banner-${name}`, {
        map: canvas,
        normal: canvas,
        normalStrength: 0.5,
        color: "#ffffff",
        specular: [0.04, 0.04, 0.04],
        power: 8,
        backFace: true,
      });
      mat.emissiveColor = Color3.FromHexString(base).scale(0.16);
      bannerCache.set(key, mat);
    }
    return mat;
  }

  const plaqueCanvasC = plaqueCanvas("聚义寨");
  const plaque = std("plaque", {
    map: plaqueCanvasC,
    color: "#ffffff",
    specular: [0.4, 0.3, 0.1],
    power: 30,
    emissive: "#3a2a10",
    emissiveScale: 0.5,
    backFace: true,
  });
  plaque.emissiveColor = new Color3(0.12, 0.09, 0.04);

  return { ...M, banner, plaque };
}
