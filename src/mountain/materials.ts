// 山地模式的程序化材质库。
//
// 「CG 级」的一切表面细节都从这里的 canvas 纹理来：法线贴图从亮度反推，
// 斑驳/裂缝/木纹全部由确定性哈希决定，不引入任何外部贴图或 GLB 资产。
// 所有贴图可在 Node 构建里零成本（只在浏览器里画一次，256–512 px）。

import { Scene } from "@babylonjs/core/scene";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { FresnelParameters } from "@babylonjs/core/Materials/fresnelParameters";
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
  // 这些 canvas 只用于一次性生成贴图（draw + getImageData/putImageData）。
  // 用 CPU 后备的 2D 上下文，避免每次 getImageData 触发 GPU→CPU 同步回读。
  c.getContext("2d", { willReadFrequently: true });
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
const noiseAxisCache = new Map<string, { i0: Int32Array; i1: Int32Array; t: Float32Array }>();
function noiseAxis(size: number, cells: number) {
  const key = `${size}:${cells}`;
  let a = noiseAxisCache.get(key);
  if (a) return a;
  const i0 = new Int32Array(size);
  const i1 = new Int32Array(size);
  const t = new Float32Array(size);
  for (let x = 0; x < size; x++) {
    const fx = (x / size) * cells;
    const x0 = Math.min(cells - 1, Math.floor(fx));
    const tx = fx - x0;
    i0[x] = x0;
    i1[x] = (x0 + 1) % cells;
    t[x] = tx * tx * (3 - 2 * tx);
  }
  a = { i0, i1, t };
  noiseAxisCache.set(key, a);
  return a;
}

/** 把一层值噪声累加进 out（out 已在外部按 octaves 归一并分配好）。 */
function tileNoiseAdd(out: Float32Array, size: number, cells: number, seed: number, amp: number) {
  const lattice = new Float32Array(cells * cells);
  const r = rng(seed);
  for (let i = 0; i < lattice.length; i++) lattice[i] = r();
  const ax = noiseAxis(size, cells);
  const { i0, i1, t: sx } = ax;
  const sy = ax.t;
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * cells;
    const y0 = Math.min(cells - 1, Math.floor(fy));
    const syv = sy[y];
    const rowA = y0 * cells;
    const rowB = ((y0 + 1) % cells) * cells;
    const base = y * size;
    for (let x = 0; x < size; x++) {
      const sxv = sx[x];
      const a = lattice[rowA + i0[x]];
      const b = lattice[rowA + i1[x]];
      const c = lattice[rowB + i0[x]];
      const d = lattice[rowB + i1[x]];
      out[base + x] += ((a + (b - a) * sxv) * (1 - syv) + (c + (d - c) * sxv) * syv) * amp;
    }
  }
}

const fbmX0 = new Int32Array(1024);
const fbmX1 = new Int32Array(1024);
const fbmXf = new Float32Array(1024);

/**
 * 多层平铺值噪声，返回 size×size 的 0..1 场。
 * 噪声本身是平滑的：在约半分辨率上叠完各倍频再双线性放大，空间频率（像素/格）保持不变，
 * 视觉与原全分辨率版本几乎一致，计算量降到约 1/4（冷启动大头）。
 */
function fbm(size: number, cells: number, octaves: number, seed: number) {
  const res = Math.max(16, size >> 1);
  const field = new Float32Array(res * res);
  let amp = 0.5;
  let norm = 0;
  let c = Math.max(1, Math.round((cells * res) / size));
  for (let o = 0; o < octaves; o++) {
    tileNoiseAdd(field, res, Math.min(res, c), seed + o * 131, amp);
    norm += amp;
    amp *= 0.5;
    c *= 2;
  }
  const inv = 1 / norm;
  for (let i = 0; i < field.length; i++) field[i] *= inv;
  if (res === size) return field;
  const step = res / size;
  for (let x = 0; x < size; x++) {
    const gx = (x + 0.5) * step - 0.5;
    const x0 = Math.floor(gx);
    const xa = ((x0 % res) + res) % res;
    fbmX0[x] = xa;
    fbmX1[x] = (xa + 1) % res;
    fbmXf[x] = gx - x0;
  }
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const gy = (y + 0.5) * step - 0.5;
    const y0 = Math.floor(gy);
    const fy = gy - y0;
    const ya = ((y0 % res) + res) % res;
    const ra = ya * res;
    const rb = ((ya + 1) % res) * res;
    const row = y * size;
    const fy1 = 1 - fy;
    for (let x = 0; x < size; x++) {
      const xa = fbmX0[x];
      const xb = fbmX1[x];
      const fx = fbmXf[x];
      const a = field[ra + xa];
      const b = field[ra + xb];
      const c0 = field[rb + xa];
      const d = field[rb + xb];
      out[row + x] = (a + (b - a) * fx) * fy1 + (c0 + (d - c0) * fx) * fy;
    }
  }
  return out;
}

/** 用 fbm 叠加微调已有 canvas 的明暗：把平涂变成有层次的表面。 */
function grainOverlay(ctx: CanvasRenderingContext2D, size: number, field: Float32Array, amount: number, warm = 0) {
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  const wR = warm * 30;
  const wB = warm * 20;
  const n = field.length;
  // data 本身就是 Uint8ClampedArray：直接写入浮点即可自动四舍五入并夹到 0..255，
  // 比每像素手写三次三元夹取快一截（冷启动主导项之一）。
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const f = field[i] - 0.5;
    const k = 1 + f * amount;
    d[p] = d[p] * k + wR * f;
    d[p + 1] = d[p + 1] * k;
    d[p + 2] = d[p + 2] * k - wB * f;
  }
  ctx.putImageData(img, 0, 0);
}

/** 从 canvas 亮度算切线空间法线贴图（环绕采样，可平铺）。 */
function normalCanvas(src: HTMLCanvasElement, strength: number) {
  const w = src.width;
  const h = src.height;
  const img = src.getContext("2d")!.getImageData(0, 0, w, h).data;
  // 亮度场四周各外扩 1 格（环绕拷贝边界），内层循环就不再做取模与越界判断，
  // 也不再通过闭包 at() 反复调用——这是冷启动里最大的一块同步开销。
  const pw = w + 2;
  const lum = new Float32Array(pw * (h + 2));
  for (let y = 0; y < h; y++) {
    const srcRow = y * w * 4;
    const row = (y + 1) * pw;
    for (let x = 0; x < w; x++) {
      const p = srcRow + x * 4;
      lum[row + 1 + x] = (img[p] * 0.299 + img[p + 1] * 0.587 + img[p + 2] * 0.114) / 255;
    }
    lum[row] = lum[row + w];
    lum[row + w + 1] = lum[row + 1];
  }
  lum.set(lum.subarray(pw, 2 * pw), 0);
  lum.set(lum.subarray(h * pw, (h + 1) * pw), (h + 1) * pw);

  const out = makeCanvas(w, h);
  const octx = out.getContext("2d")!;
  const res = octx.createImageData(w, h);
  const rd = res.data;
  for (let y = 0; y < h; y++) {
    const r0 = y * pw;
    const r1 = r0 + pw;
    const r2 = r1 + pw;
    let p = y * w * 4;
    for (let x = 0; x < w; x++, p += 4) {
      const tl = lum[r0 + x];
      const tc = lum[r0 + x + 1];
      const tr = lum[r0 + x + 2];
      const ml = lum[r1 + x];
      const mr = lum[r1 + x + 2];
      const bl = lum[r2 + x];
      const bc = lum[r2 + x + 1];
      const br = lum[r2 + x + 2];
      const nx = (tl + 2 * ml + bl - tr - 2 * mr - br) * strength;
      const ny = -(tl + 2 * tc + tr - bl - 2 * bc - br) * strength;
      const inv = 127.5 / Math.sqrt(nx * nx + ny * ny + 1);
      // 写入 Uint8ClampedArray 自带取整与 0..255 夹取。
      rd[p] = nx * inv + 127.5;
      rd[p + 1] = ny * inv + 127.5;
      rd[p + 2] = inv + 127.5;
      rd[p + 3] = 255;
    }
  }
  octx.putImageData(res, 0, 0);
  return out;
}

/**
 * 静态程序化贴图上传到 GPU 后，DynamicTexture 仍会攥着 CPU 侧 canvas 与 2D 上下文不放；
 * 这些贴图建好后不会再重画，把引用清掉，画布后备内存交还浏览器（dispose 里已有可选链保护）。
 */
export function releaseTextureCanvas(tex: DynamicTexture) {
  const internals = tex as unknown as { _canvas?: HTMLCanvasElement | null; _context?: CanvasRenderingContext2D | null };
  internals._canvas = null;
  internals._context = null;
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
  releaseTextureCanvas(tex);
  return tex;
}

// 法线贴图只贡献凹凸细节，且远处本来就被 mipmap 抹平：默认 128 已足够，显式要 256 的（地面/水面）在调用处标明。
function normalTexFromCanvas(scene: Scene, name: string, canvas: HTMLCanvasElement, strength: number, maxSize = 128) {
  const srcW = canvas.width;
  const srcH = canvas.height;
  const scale = Math.min(1, maxSize / Math.max(srcW, srcH));
  let src = canvas;
  let eff = strength;
  if (scale < 1) {
    // 先缩到法线贴图分辨率再算 Sobel：像素与上传都降到约 1/4；按倍率补回
    // 坡度，宏观凹凸力度与全分辨率一致（高频颗粒本来也会被 mipmap 抹平）。
    const tw = Math.max(2, Math.round(srcW * scale));
    const th = Math.max(2, Math.round(srcH * scale));
    const scaled = makeCanvas(tw, th);
    scaled.getContext("2d")!.drawImage(canvas, 0, 0, tw, th);
    src = scaled;
    eff = strength * (srcW / tw);
  }
  return texFromCanvas(scene, name, normalCanvas(src, eff), { gamma: false });
}

// ——————————————————————————————————————————————————————————————
// 各类表面贴图
// ——————————————————————————————————————————————————————————————

function barkCanvas() {
  // 树干是细圆柱，512 的贴图在屏幕上落不到 100 px；256 看不出差别却省 3/4 显存。
  const size = 256;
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

// size 默认 256：木板贴图在寨墙/栅栏上每块板只占几十像素，512 的细节看不出来。
// 所有像素常数按 k = size/512 等比缩放，图案布局（5 行板、木节、钉子位置）与 512 时完全一致。
function plankCanvas(seed: number, palette: string[], seam: string, nail: boolean, size = 256) {
  const k = size / 512;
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
      const y = y0 + 3 * k + r() * (rowH - 6 * k);
      ctx.strokeStyle = r() > 0.5 ? `rgba(38,26,16,${0.06 + r() * 0.17})` : `rgba(225,200,160,${0.04 + r() * 0.11})`;
      ctx.lineWidth = (0.7 + r() * 1.8) * k;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(size * 0.3, y + (r() - 0.5) * 12 * k, size * 0.7, y + (r() - 0.5) * 12 * k, size, y + (r() - 0.5) * 5 * k);
      ctx.stroke();
    }
    // 板缝阴影 + 高光。
    ctx.fillStyle = seam;
    ctx.fillRect(0, y0, size, 4 * k);
    ctx.fillStyle = "rgba(255,236,200,0.07)";
    ctx.fillRect(0, y0 + 4 * k, size, 2 * k);
    // 木节。
    if (r() > 0.45) {
      const kx = r() * size;
      const ky = y0 + rowH * (0.3 + r() * 0.4);
      for (let kk = 3; kk >= 1; kk--) {
        ctx.strokeStyle = `rgba(34,22,12,${0.14 + kk * 0.06})`;
        ctx.lineWidth = 1.4 * k;
        ctx.beginPath();
        ctx.ellipse(kx, ky, kk * 5 * k, kk * 3.2 * k, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    // 竖缝/钉子。
    if (nail) {
      for (const nx of [30 * k + r() * 30 * k, size - 30 * k - r() * 30 * k]) {
        for (const ny of [y0 + rowH * 0.22, y0 + rowH * 0.78]) {
          ctx.fillStyle = "rgba(20,16,12,0.8)";
          ctx.beginPath();
          ctx.arc(nx, ny, 3.2 * k, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "rgba(200,190,170,0.3)";
          ctx.beginPath();
          ctx.arc(nx - 0.9 * k, ny - 0.9 * k, 1.1 * k, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }
  // 风化竖流痕。
  for (let i = 0; i < 16; i++) {
    ctx.fillStyle = `rgba(24,18,12,${0.03 + r() * 0.05})`;
    ctx.fillRect(r() * size, r() * size * 0.4, (2 + r() * 9) * k, (60 + r() * 200) * k);
  }
  grainOverlay(ctx, size, fbm(size, 6, 4, seed + 17), 0.42, 1);
  return c;
}

function stoneCanvas() {
  // 256：砌块布局与 512 时完全一致（下面所有像素常数按 k 等比缩放），只是边缘分辨率减半。
  const size = 256;
  const k = size / 512;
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
    let x = row % 2 === 0 ? 0 : (-20 - r() * 30) * k;
    while (x < size) {
      const w = (52 + r() * 62) * k;
      const inset = (3 + r() * 1.5) * k;
      const col = palette[Math.floor(r() * palette.length)];
      const jitter = () => (r() - 0.5) * 5 * k;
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
      ctx.lineWidth = Math.max(1, 2 * k);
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
        ctx.arc(x + inset + r() * (w - inset * 2), y0 + inset + r() * (rowH - inset * 2), (1 + r() * 4) * k, 0, Math.PI * 2);
        ctx.fill();
      }
      x += w;
    }
  }
  // 苔藓/水渍。
  for (let i = 0; i < 22; i++) {
    ctx.fillStyle = `rgba(92,108,72,${0.08 + r() * 0.12})`;
    ctx.beginPath();
    ctx.ellipse(r() * size, r() * size, (10 + r() * 30) * k, (6 + r() * 20) * k, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  grainOverlay(ctx, size, fbm(size, 16, 3, 77), 0.5, 0);
  return c;
}

function thatchCanvas() {
  const size = 256;
  const c = makeCanvas(size);
  const ctx = c.getContext("2d")!;
  const r = rng(307);
  ctx.fillStyle = "#6f5a2d";
  ctx.fillRect(0, 0, size, size);
  const rows = 6;
  const rowH = size / rows;
  // 砖墙色板收窄为统一灰绿（评审：彩噪点马赛克），明度差控制在 ±8% 内。
const colors = ["#8f8a7c", "#9a9587", "#7e7a6e", "#6f6c62", "#88857a", "#a39d8f", "#66645c", "#8a8577"];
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

/** 青瓦：底下一层板瓦凹槽，上面骑缝压一列筒瓦，隔行错半格，瓦面有冷灰变化与青苔。 */
function tileCanvas() {
  const size = 512;
  const c = makeCanvas(size);
  const ctx = c.getContext("2d")!;
  const r = rng(733);
  ctx.fillStyle = "#1c2123";
  ctx.fillRect(0, 0, size, size);
  const cols = 12;
  const rows = 8;
  const colW = size / cols;
  const rowH = size / rows;
  const palette = ["#4f585a", "#596366", "#454e51", "#616b6c", "#3e4749", "#525c5e"];
  // 板瓦凹槽。
  for (let row = -1; row <= rows; row++) {
    const y0 = row * rowH;
    const shift = row % 2 === 0 ? 0 : colW * 0.5;
    for (let col = -1; col <= cols; col++) {
      const x0 = col * colW + shift;
      const g = ctx.createLinearGradient(x0, 0, x0 + colW, 0);
      g.addColorStop(0, "#1e2426");
      g.addColorStop(0.5, "#363f42");
      g.addColorStop(1, "#1e2426");
      ctx.fillStyle = g;
      ctx.fillRect(x0, y0, colW, rowH);
      if (r() > 0.45) {
        ctx.fillStyle = `rgba(${r() > 0.74 ? "104,118,92" : "164,170,156"},${0.03 + r() * 0.055})`;
        ctx.fillRect(x0, y0, colW, rowH);
      }
    }
  }
  // 筒瓦凸棱。
  for (let row = -1; row <= rows; row++) {
    const y0 = row * rowH;
    const shift = row % 2 === 0 ? 0 : colW * 0.5;
    for (let col = -1; col <= cols; col++) {
      const cx = col * colW + shift;
      const hw = colW * 0.3;
      const [R, G, B] = hexToRgb(palette[Math.floor(r() * palette.length)]);
      const j = 0.9 + r() * 0.2;
      const shade = (k: number) => `rgb(${Math.min(255, Math.round(R * j * k))},${Math.min(255, Math.round(G * j * k))},${Math.min(255, Math.round(B * j * k))})`;
      const g = ctx.createLinearGradient(cx - hw, 0, cx + hw, 0);
      g.addColorStop(0, "rgba(12,16,17,0.96)");
      g.addColorStop(0.18, shade(0.62));
      g.addColorStop(0.42, shade(1.28));
      g.addColorStop(0.62, shade(1.06));
      g.addColorStop(0.86, shade(0.56));
      g.addColorStop(1, "rgba(10,14,15,0.96)");
      ctx.fillStyle = g;
      ctx.fillRect(cx - hw, y0, hw * 2, rowH);
      // 上下搭接：上沿压暗、下沿留亮唇。
      ctx.fillStyle = "rgba(8,11,12,0.74)";
      ctx.fillRect(cx - hw, y0, hw * 2, rowH * 0.17);
      ctx.fillStyle = "rgba(214,224,214,0.22)";
      ctx.fillRect(cx - hw * 0.72, y0 + rowH * 0.18, hw * 1.44, 3);
      ctx.fillStyle = "rgba(232,238,230,0.1)";
      ctx.fillRect(cx - hw * 0.16, y0 + rowH * 0.22, 2.5, rowH * 0.72);
    }
  }
  // 青苔、积尘与雨痕。
  for (let i = 0; i < 44; i++) {
    ctx.fillStyle = r() > 0.55 ? `rgba(84,100,66,${0.05 + r() * 0.085})` : `rgba(16,20,22,${0.05 + r() * 0.08})`;
    ctx.beginPath();
    ctx.ellipse(r() * size, r() * size, 4 + r() * 17, 2 + r() * 7, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 22; i++) {
    ctx.fillStyle = `rgba(14,18,20,${0.04 + r() * 0.06})`;
    ctx.fillRect(r() * size, r() * size * 0.5, 2 + r() * 5, 80 + r() * 220);
  }
  grainOverlay(ctx, size, fbm(size, 8, 4, 733), 0.36, 0);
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
  // 金属只拿它当磨损杂色（铁器/金饰在屏幕上都很小）；128 上按面积缩放笔触数量与尺寸，观感与 256 一致。
  const size = 128;
  const k = size / 256;
  const c = makeCanvas(size);
  const ctx = c.getContext("2d")!;
  const r = rng(seed);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);
  for (let i = 0, n = Math.round(90 * k * k); i < n; i++) {
    ctx.fillStyle = r() > 0.5 ? light : dark;
    ctx.globalAlpha = 0.05 + r() * 0.12;
    ctx.beginPath();
    ctx.ellipse(r() * size, r() * size, (6 + r() * 30) * k, (3 + r() * 10) * k, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (let i = 0, n = Math.round(120 * k * k); i < n; i++) {
    ctx.strokeStyle = r() > 0.5 ? light : dark;
    ctx.globalAlpha = 0.06 + r() * 0.14;
    ctx.lineWidth = (0.6 + r()) * k;
    const x = r() * size;
    const y = r() * size;
    const len = (10 + r() * 50) * k;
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
  const size = 256;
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
  // 漫反射只有很淡的横向水纹（法线在 256 上滚动），128 足够，省下的显存给法线。
  const mSize = 128;
  const mk = mSize / 256;
  const mc = makeCanvas(mSize);
  const mctx = mc.getContext("2d")!;
  mctx.fillStyle = "#e6f0f0";
  mctx.fillRect(0, 0, mSize, mSize);
  const r = rng(1301);
  for (let i = 0; i < 90; i++) {
    mctx.strokeStyle = r() > 0.5 ? "rgba(255,255,255,0.22)" : "rgba(70,100,110,0.18)";
    mctx.lineWidth = (1 + r() * 2.4) * mk;
    const x = r() * mSize;
    const y = r() * mSize;
    mctx.beginPath();
    mctx.moveTo(x, y);
    mctx.bezierCurveTo(x + 20 * mk, y + (-6 + r() * 12) * mk, x + 50 * mk, y + (-8 + r() * 16) * mk, x + (80 + r() * 40) * mk, y + (r() - 0.5) * 12 * mk);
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

// WP5 神龛直烟柱：一列偏冷白、边缘柔和收窄的烟团（与营火低而散的暖灰烟区分）。
function columnSmokeCanvas() {
  const size = 96;
  const c = makeCanvas(size);
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size * 0.46);
  g.addColorStop(0, "rgba(246,248,246,0.92)");
  g.addColorStop(0.42, "rgba(226,234,234,0.55)");
  g.addColorStop(1, "rgba(214,226,228,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  // 中间几缕向上的细纹：让烟柱看起来是笔直上行的，而不是散团。
  const r = rng(1705);
  for (let i = 0; i < 7; i++) {
    const x = size * (0.36 + r() * 0.28);
    const w = size * (0.035 + r() * 0.035);
    const g2 = ctx.createLinearGradient(0, size * 0.1, 0, size * 0.9);
    g2.addColorStop(0, "rgba(255,255,250,0)");
    g2.addColorStop(0.5, `rgba(255,255,250,${0.16 + r() * 0.12})`);
    g2.addColorStop(1, "rgba(255,255,250,0)");
    ctx.fillStyle = g2;
    ctx.fillRect(x - w / 2, size * 0.1, w, size * 0.8);
  }
  return c;
}

// WP5 盘旋鸟剪影：展翅山鸦的深墨色剪影（透明底，供 alpha 贴图用）。
function birdCanvas() {
  const w = 96;
  const h = 64;
  const c = makeCanvas(w, h);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#12161a";
  ctx.strokeStyle = "#12161a";
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  // 左翼 → 身 → 右翼，一道缓弧。
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.moveTo(6, 18);
  ctx.quadraticCurveTo(24, 12, 40, 30);
  ctx.quadraticCurveTo(48, 38, 48, 46);
  ctx.quadraticCurveTo(48, 38, 56, 30);
  ctx.quadraticCurveTo(72, 12, 90, 18);
  ctx.stroke();
  // 翼尖分叉。
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(8, 18); ctx.lineTo(3, 28);
  ctx.moveTo(88, 18); ctx.lineTo(93, 28);
  ctx.stroke();
  // 身体。
  ctx.beginPath();
  ctx.ellipse(48, 40, 4.2, 11, 0, 0, Math.PI * 2);
  ctx.fill();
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

const BK = '"YicunBrush","KaiTi","STKaiti","DFKai-SB","Kaiti SC","SimSun","Songti SC","Noto Serif CJK SC",serif';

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
  // 材质按需生成：开局（山脚）只建环境与附近据点用到的材质（树皮/松针/岩石/地面/水/旗幡等），
  // 山顶寨与远处据点的材质等真正要建它们的几何时再生成，不占冷启动关键路径。
  const matCache = new Map<string, StandardMaterial>();
  function lazyMat(key: string, make: () => StandardMaterial) {
    let mat = matCache.get(key);
    if (!mat) {
      mat = make();
      matCache.set(key, mat);
    }
    return mat;
  }

  const std = (
    name: string,
    cfg: {
      map?: HTMLCanvasElement;
      normal?: HTMLCanvasElement;
      normalStrength?: number;
      normalSize?: number;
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
    // 全库统一 4 盏：太阳 + 天光 + 至多两盏最近的点光（山顶灯笼/篝火）。
    // 与环境/PBR 材质一致，避免同一着色器因 MAXLIGHTCOUNT=4/5 编出两份变体。
    mat.maxSimultaneousLights = cfg.maxLights ?? 4;
    if (cfg.map) mat.diffuseTexture = texFromCanvas(scene, `${name}-map`, cfg.map, { alpha: cfg.alpha });
    if (cfg.normal) mat.bumpTexture = normalTexFromCanvas(scene, `${name}-nrm`, cfg.normal, cfg.normalStrength ?? 1.5, cfg.normalSize ?? 128);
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
    get bark() {
      return lazyMat("bark", () => {
        const c = barkCanvas();
        return std("bark", { map: c, normal: c, normalStrength: 1.5, specular: [0.06, 0.06, 0.05], power: 10 });
      });
    },
    get timber() {
      return lazyMat("timber", () => {
        const c = plankCanvas(225, ["#4a3826", "#3f2f20", "#54412c", "#463424"], "#160f09", false);
        return std("timber", { map: c, normal: c, normalStrength: 1.3, specular: [0.05, 0.05, 0.04], power: 9 });
      });
    },
    get needles() {
      return lazyMat("needles", () => {
        const c = needleCanvas();
        return std("needles", {
          map: c,
          normal: c,
          normalStrength: 1.5,
          normalSize: 128,
          specular: [0.035, 0.045, 0.035],
          power: 8,
          backFace: true,
        });
      });
    },
    get planks() {
      return lazyMat("planks", () => {
        const c = plankCanvas(221, ["#6b553a", "#735c3f", "#5f4b33", "#7a6244"], "#221810", true);
        return std("planks", { map: c, normal: c, normalStrength: 1.4, specular: [0.07, 0.07, 0.06], power: 12 });
      });
    },
    get pale() {
      return lazyMat("pale", () => {
        const c = plankCanvas(223, ["#a08861", "#ac946c", "#947c56", "#b39b74"], "#3a2c1c", true);
        return std("pale", { map: c, normal: c, normalStrength: 1.3, specular: [0.07, 0.07, 0.06], power: 12 });
      });
    },
    get stone() {
      return lazyMat("stone", () => {
        const c = stoneCanvas();
        return std("stone", { map: c, normal: c, normalStrength: 2.0, specular: [0.05, 0.05, 0.05], power: 10 });
      });
    },
    get thatch() {
      return lazyMat("thatch", () => {
        const c = thatchCanvas();
        return std("thatch", { map: c, normal: c, normalStrength: 1.6, specular: [0.04, 0.04, 0.03], power: 8, backFace: true });
      });
    },
    get tile() {
      return lazyMat("tile", () => {
        const c = tileCanvas();
        return std("tile", { map: c, normal: c, normalStrength: 2.4, normalSize: 128, specular: [0.09, 0.1, 0.105], power: 30 });
      });
    },
    get plaster() {
      return lazyMat("plaster", () => {
        const c = plasterCanvas();
        return std("plaster", { map: c, normal: c, normalStrength: 1.0, normalSize: 128, specular: [0.03, 0.03, 0.03], power: 8 });
      });
    },
    get iron() {
      return lazyMat("iron", () => {
        const c = metalCanvas("#4a4e55", "#8d949c", "#1f2226", 601);
        return std("iron", { map: c, normal: c, normalStrength: 0.6, normalSize: 128, specular: [0.55, 0.56, 0.6], power: 42 });
      });
    },
    get gold() {
      return lazyMat("gold", () => {
        const c = metalCanvas("#b98d3a", "#f2d488", "#6c4c1a", 603);
        return std("gold", { map: c, normal: c, normalStrength: 0.6, normalSize: 128, specular: [0.95, 0.78, 0.42], power: 54, emissive: "#2a1d08", emissiveScale: 1 });
      });
    },
    get rope() {
      return lazyMat("rope", () => {
        const c = ropeCanvas();
        return std("rope", { map: c, specular: [0.03, 0.03, 0.02], power: 6 });
      });
    },
    get dirt() {
      return lazyMat("dirt", () => {
        const c = dirtCanvas();
        return std("dirt", { map: c, normal: c, normalStrength: 1.2, normalSize: 128, specular: [0.02, 0.02, 0.02], power: 6 });
      });
    },
    get rock() {
      return lazyMat("rock-cg", () => {
        const c = rockCanvas();
        return std("rock-cg", { map: c, normal: c, normalStrength: 2.2, specular: [0.06, 0.06, 0.06], power: 12 });
      });
    },
    get ground() {
      return lazyMat("ground-cg", () => {
        const c = groundCanvas();
        return std("ground-cg", { map: c, normal: c, normalStrength: 0.9, normalSize: 256, specular: [0.03, 0.03, 0.03], power: 8 });
      });
    },
    get ash() {
      return lazyMat("ash", () => std("ash", { color: "#2a2622", specular: [0, 0, 0], power: 4 }));
    },
    get ember() {
      return lazyMat("ember", () => std("ember", { color: "#ff8a32", emissive: "#ff6a1a", emissiveScale: 1.5 }));
    },
    get paper() {
      return lazyMat("paper", () => {
        const c = paperCanvas();
        return std("paper", { map: c, color: "#ffffff", emissive: "#ffb35c", emissiveScale: 0.85 });
      });
    },
    get water() {
      return lazyMat("water-cg", () => {
        const c = waterCanvas();
        const mat = std("water-cg", {
          map: c.map,
          normal: c.normal,
          normalStrength: 2.4,
          normalSize: 256,
          color: "#ffffff",
          specular: [0.85, 0.92, 0.9],
          power: 220,
          backFace: true,
          emissive: "#123c46",
          emissiveScale: 1,
        });
        // 菲涅尔天光：掠射角泛灰青天光、正对处回到深水色（评审：湖面像黑圆盘、缺倒影感）。
        const fres = new FresnelParameters();
        fres.isEnabled = true;
        fres.bias = 0.06;
        fres.power = 2.6;
        fres.leftColor = new Color3(0.6, 0.7, 0.72);
        fres.rightColor = new Color3(0.07, 0.13, 0.16);
        mat.emissiveFresnelParameters = fres;
        mat.alpha = 0.9;
        mat.needDepthPrePass = false;
        return mat;
      });
    },
    get flame() {
      return lazyMat("flame", () => {
        const mat = std("flame", { map: flameCanvas(), emissive: "#ffffff", emissiveScale: 2.4, backFace: true, alpha: true });
        mat.disableLighting = true;
        mat.alphaMode = 1; // ALPHA_ADD
        mat.disableDepthWrite = true;
        mat.needDepthPrePass = false;
        return mat;
      });
    },
    get smoke() {
      return lazyMat("smoke", () => {
        const mat = std("smoke", { map: smokeCanvas(), color: "#8a8a86", emissive: "#6c6b66", emissiveScale: 0.5, backFace: true, alpha: true });
        mat.disableDepthWrite = true;
        mat.alpha = 0.75;
        return mat;
      });
    },
    get spark() {
      return lazyMat("spark", () => {
        const mat = std("spark", { map: softDotCanvas(), emissive: "#ffffff", emissiveScale: 2.6, backFace: true, alpha: true });
        mat.disableLighting = true;
        mat.alphaMode = 1;
        mat.disableDepthWrite = true;
        return mat;
      });
    },
    // WP5：神龛直烟柱（冷白、高而直）与盘旋鸟剪影（深墨、双面）。
    get columnSmoke() {
      return lazyMat("column-smoke", () => {
        const mat = std("column-smoke", { map: columnSmokeCanvas(), color: "#eef4f2", emissive: "#b9c6c6", emissiveScale: 0.75, backFace: true, alpha: true });
        mat.disableDepthWrite = true;
        mat.alpha = 0.82;
        return mat;
      });
    },
    get bird() {
      return lazyMat("bird", () => {
        const mat = std("bird", { map: birdCanvas(), color: "#141a1e", emissive: "#0c1014", emissiveScale: 0.4, backFace: true, alpha: true });
        mat.disableLighting = true;
        mat.disableDepthWrite = true;
        return mat;
      });
    },

    // 旗与竖幅：按据点色生成，缓存复用（只给真正建到的据点做旗面与贴图）。
    banner(name: string, base: string, trim: string, glyph: string, motif: "mountain" | "flame" | "wave" | "blade" | "gate" | "seal", w = 320, h = 448) {
      const cacheKey = `banner:${name}:${base}:${glyph}:${w}x${h}`;
      return lazyMat(cacheKey, () => {
        const canvas = bannerCanvas(base, trim, glyph, motif, w, h);
        const mat = std(`banner-${name}`, {
          map: canvas,
          normal: canvas,
          normalStrength: 0.5,
          normalSize: 64,
          color: "#ffffff",
          specular: [0.04, 0.04, 0.04],
          power: 8,
          backFace: true,
        });
        mat.emissiveColor = Color3.FromHexString(base).scale(0.16);
        return mat;
      });
    },

    get plaque() {
      return lazyMat("plaque", () => {
        const c = plaqueCanvas("聚义寨");
        const mat = std("plaque", {
          map: c,
          color: "#ffffff",
          specular: [0.4, 0.3, 0.1],
          power: 30,
          emissive: "#3a2a10",
          emissiveScale: 0.5,
          backFace: true,
        });
        mat.emissiveColor = new Color3(0.12, 0.09, 0.04);
        return mat;
      });
    },
  };

  return M;
}
