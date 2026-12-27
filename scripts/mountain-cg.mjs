// 山地 CG / 环境机位验收：九机位截图 + 场景渲染读数 + WebGL 读数。
// 机位覆盖：山脚远望、松林、湖、山顶寨南门/内院/望楼/俯瞰、山脊远景、真实游玩镜头。
//
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-cg.mjs [baseUrl]
// 产物：D:/opencode_temp/shots/cg-*.png + mountain-cg-report.json
import { mkdirSync, writeFileSync } from "node:fs";
import { launchGameBrowser } from "./browser-support.mjs";

const base = process.argv[2] ?? process.env.MOUNTAIN_URL ?? "http://127.0.0.1:5391";
const outDir = process.env.SHOT_DIR || "D:/opencode_temp/shots";
mkdirSync(outDir, { recursive: true });
const SHOT = { path: "", timeout: 180000 };

// pos/tgt 的 y 是「该 x,z 处地面高度 + 偏移」。
const SHOTS = [
  { name: "cg-foothill", pos: [14, 10, 232], tgt: [-4, 12, 150], note: "山脚远望主峰" },
  { name: "cg-pine-forest", pos: [8, 6, 102], tgt: [26, 3, 84], note: "松林伏击一带" },
  { name: "cg-lake", pos: [-58, 8, 38], tgt: [-96, 2, 6], note: "冰蚀湖与岸线" },
  { name: "cg-gate-south", pos: [0, 5, -108], tgt: [0, 6, -130], note: "山顶寨南门外看门楼" },
  { name: "cg-yard", pos: [0, 4, -138.5], tgt: [0, 5, -160], note: "内院看聚义厅" },
  { name: "cg-watchtower", pos: [9, 6.5, -144], tgt: [-8.2, 5.5, -163.4], note: "主望楼与角楼" },
  { name: "cg-aerial", pos: [0, 62, -114], tgt: [0, 4, -158], note: "山寨俯瞰" },
  { name: "cg-ridge", pos: [104, 30, 112], tgt: [0, 20, -70], note: "支脊远眺主峰" },
  { name: "cg-summit-gameplay", gameplay: true, playX: 0, playZ: -134.4, aimX: 0, aimZ: -150, note: "玩家站在院内时的真实跟随镜头" },
];

const browser = await launchGameBrowser({ headless: process.env.MOUNTAIN_HEADED !== "1" });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => {
  if (m.type() === "error" && !/favicon/.test(m.text())) errors.push("console: " + m.text());
});

await page.goto(`${base}/mountain.html?classic=1`, { waitUntil: "load", timeout: 180000 });
await page.waitForFunction(
  () => {
    const b = document.getElementById("start-go");
    return b && !b.disabled;
  },
  { timeout: 180000 },
);
await page.bringToFront();
await page.click("#start-go");
await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.2, {
  timeout: 60000,
  polling: 50,
});

const out = [];
for (const shot of SHOTS) {
  const info = await page.evaluate((s) => {
    const w = window.__mountain.world;
    const r = window.__mountain.renderer;
    const gh = (x, z) => w.world.heightAt(x, z);
    if (s.gameplay) {
      r.debugCamera(null);
      const p = w.player.body;
      p.x = s.playX;
      p.z = s.playZ;
      p.y = gh(s.playX, s.playZ);
      p.vx = 0;
      p.vy = 0;
      p.vz = 0;
      window.__mountain.aimAt(s.aimX, s.aimZ);
      return { mode: "gameplay", player: { x: s.playX, y: +p.y.toFixed(2), z: s.playZ } };
    }
    const pos = { x: s.pos[0], y: gh(s.pos[0], s.pos[2]) + s.pos[1], z: s.pos[2] };
    const tgt = { x: s.tgt[0], y: gh(s.tgt[0], s.tgt[2]) + s.tgt[1], z: s.tgt[2] };
    r.debugCamera(pos, tgt);
    return {
      mode: "debugCamera",
      pos: { x: +pos.x.toFixed(2), y: +pos.y.toFixed(2), z: +pos.z.toFixed(2) },
      tgt: { x: +tgt.x.toFixed(2), y: +tgt.y.toFixed(2), z: +tgt.z.toFixed(2) },
    };
  }, shot);
  await page.waitForTimeout(900);
  await page.screenshot({ ...SHOT, path: `${outDir}/${shot.name}.png` });
  const diag = await page.evaluate(() => {
    const t = window.__mountain.renderer;
    const scene = t.scene;
    const gl = t.engine._gl;
    scene.render();
    let variance = -1;
    if (gl) {
      const w = Math.min(128, gl.drawingBufferWidth);
      const h = Math.min(128, gl.drawingBufferHeight);
      const x = Math.floor((gl.drawingBufferWidth - w) / 2);
      const y = Math.floor((gl.drawingBufferHeight - h) / 2);
      const px = new Uint8Array(w * h * 4);
      gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let sum = 0;
      let sum2 = 0;
      const n = w * h;
      for (let i = 0; i < n; i++) {
        const v = (px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 3;
        sum += v;
        sum2 += v * v;
      }
      const mean = sum / n;
      variance = Math.round(Math.sqrt(Math.max(0, sum2 / n - mean * mean)) * 100) / 100;
    }
    const thinMeshes = scene.meshes.filter((m) => (m.thinInstanceCount || 0) > 0);
    return {
      meshes: scene.meshes.length,
      activeMeshes: scene.getActiveMeshes().length,
      materials: scene.materials.length,
      lights: scene.lights.length,
      thinInstanceMeshes: thinMeshes.length,
      thinInstances: thinMeshes.reduce((n, m) => n + (m.thinInstanceCount || 0), 0),
      variance,
      glError: gl ? gl.getError() : null,
    };
  });
  out.push({ name: shot.name, note: shot.note, file: `${outDir}/${shot.name}.png`, ...info, ...diag });
  console.log(`[cg] ${shot.name}: variance=${diag.variance} meshes=${diag.meshes} active=${diag.activeMeshes} materials=${diag.materials} lights=${diag.lights} thinMeshes=${diag.thinInstanceMeshes} thinInstances=${diag.thinInstances} glError=${diag.glError}`);
}

const valid = out.every((s) => s.variance > 2 && s.glError === 0 && s.activeMeshes > 20 && s.materials > 20);
const report = {
  date: new Date().toISOString(),
  script: "scripts/mountain-cg.mjs",
  url: `${base}/mountain.html?classic=1`,
  viewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
  mode: process.env.MOUNTAIN_HEADED === "1" ? "headed" : "headless",
  browser: browser.version(),
  gpu: await page.evaluate(() => {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2") || c.getContext("webgl");
    const ext = gl && gl.getExtension("WEBGL_debug_renderer_info");
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "unavailable";
  }),
  shots: out,
  errors,
  pass: valid && errors.length === 0,
};
writeFileSync(`${outDir}/mountain-cg-report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ pass: report.pass, shots: out.length, errors }, null, 2));
await browser.close();
process.exit(report.pass ? 0 : 1);
