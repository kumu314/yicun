// 山地原型的浏览器验收：开页、开始、走一段、截图、读世界状态。
// 用法：node scripts/mountain-check.mjs [http://127.0.0.1:5391]

import { writeFileSync, mkdirSync, existsSync } from "node:fs";
import { launchGameBrowser } from "./browser-support.mjs";

const base = process.argv[2] ?? process.env.MOUNTAIN_URL ?? "http://127.0.0.1:5391";
const outDir = "D:/opencode_temp/shots";
mkdirSync(outDir, { recursive: true });
const SHOT = { path: "", timeout: 120000 };

const errors = [];
const browser = await launchGameBrowser({ headless: process.env.MOUNTAIN_HEADED !== "1" });
const page = await browser.newPage({ viewport: { width: 1024, height: 640 }, deviceScaleFactor: 1 });

page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (msg) => {
  if (msg.type() === "error" && !/favicon/.test(msg.text())) errors.push("console: " + msg.text());
});
const failed = [];
page.on("response", (res) => {
  if (res.status() >= 400) failed.push(`${res.status()} ${res.url()}`);
});

await page.goto(`${base}/mountain.html?classic=1`, { waitUntil: "load", timeout: 180000 });

// 等渲染器就绪（按钮解禁）。
await page.waitForFunction(() => {
  const btn = document.getElementById("start-go");
  return btn && !btn.disabled;
}, { timeout: 180000 });

await page.screenshot({ ...SHOT, path: `${outDir}/mountain-start.png` });

const before = await page.evaluate(() => {
  const w = window.__mountain?.world;
  return w ? { x: w.player.body.x, y: w.player.body.y, z: w.player.body.z, t: w.time } : null;
});

await page.click("#start-go");
await page.waitForTimeout(600);

// 按住 W 前进 2.4 秒（按世界时间推进，避免软件渲染帧率影响）。
await page.keyboard.down("w");
await page.waitForFunction(
  (t0) => (window.__mountain?.world.time ?? 0) >= t0 + 2.4,
  before?.t ?? 0,
  { timeout: 120000 },
);
await page.keyboard.up("w");
await page.waitForTimeout(300);

const after = await page.evaluate(async () => {
  const w = window.__mountain?.world;
  if (!w) return null;
  const t = window.__mountain.renderer;
  // _drawCalls.current 在未开 SceneInstrumentation 时是累计值；量「一整个引擎帧」的回落增量。
  let drawCallsPerFrame = null;
  let drawCallsCounterTotal = null;
  if (t?.engine?._drawCalls) {
    drawCallsCounterTotal = t.engine._drawCalls.current;
    const c0 = drawCallsCounterTotal;
    drawCallsPerFrame = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 1500);
      t.scene.onAfterRenderObservable.addOnce(() => {
        clearTimeout(timer);
        resolve(t.engine._drawCalls.current - c0);
      });
    });
  }
  return {
    x: w.player.body.x,
    y: w.player.body.y,
    z: w.player.body.z,
    t: w.time,
    hp: w.player.hp,
    grounded: w.player.body.grounded,
    enemies: w.enemies.length,
    camps: w.camps.length,
    props: w.scatter.props.length,
    sceneMeshes: t ? t.scene.meshes.length : -1,
    drawCallsPerFrame,
    drawCallsCounterTotal,
    camera: t ? { x: t.camera.position.x, y: t.camera.position.y, z: t.camera.position.z } : null,
  };
});

await page.screenshot({ ...SHOT, path: `${outDir}/mountain-walk.png` });

// 抬头看山：转镜头 + 走一段后从高处回望。
await page.evaluate(() => {
  const w = window.__mountain.world;
  const p = w.player.body;
  p.x = 0;
  p.z = -60;
  p.y = w.world.heightAt(0, -60);
  p.vx = 0; p.vz = 0; p.vy = 0;
});
await page.waitForTimeout(1400);
await page.screenshot({ ...SHOT, path: `${outDir}/mountain-mid.png` });

// 山顶寨：站进南门里的外院，看内门、校场与聚义厅。
await page.evaluate(() => {
  const w = window.__mountain.world;
  const p = w.player.body;
  p.x = 0;
  p.z = -134.4;
  p.y = w.world.heightAt(0, -134.4);
  p.vx = 0; p.vz = 0; p.vy = 0;
  window.__mountain.aimAt(0, -150);
});
await page.waitForTimeout(1600);
await page.screenshot({ ...SHOT, path: `${outDir}/mountain-summit.png` });

// 山顶寨全景：临时调试机位俯瞰整座山寨，拍完还原。
await page.evaluate(() => {
  const t = window.__mountain.renderer;
  const w = window.__mountain.world;
  const gy = w.world.heightAt(0, -148);
  t.debugCamera({ x: 0, y: gy + 34, z: -148 + 52 }, { x: 0, y: gy + 2, z: -148 });
});
await page.waitForTimeout(900);
await page.screenshot({ ...SHOT, path: `${outDir}/mountain-summit-overview.png` });
await page.evaluate(() => window.__mountain.renderer.debugCamera(null));

// 湖：站到岸边看水面。
await page.evaluate(() => {
  const w = window.__mountain.world;
  const p = w.player.body;
  p.x = -96;
  p.z = 6 + 52;
  p.y = w.world.heightAt(p.x, p.z);
  p.vx = 0; p.vz = 0; p.vy = 0;
});
await page.waitForTimeout(1600);
await page.screenshot({ ...SHOT, path: `${outDir}/mountain-lake.png` });

// 统计画面是否真的画了东西（非纯色）：先同步渲染一帧，再读同一 WebGL 上下文。
const variance = await page.evaluate(() => {
  const t = window.__mountain?.renderer;
  const gl = t?.engine?._gl;
  if (!gl) return -1;
  t.scene.render();
  const w = Math.min(256, gl.drawingBufferWidth);
  const h = Math.min(256, gl.drawingBufferHeight);
  const x = Math.floor((gl.drawingBufferWidth - w) / 2);
  const y = Math.floor((gl.drawingBufferHeight - h) / 2);
  const pixels = new Uint8Array(w * h * 4);
  gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  let sum = 0, sum2 = 0;
  const n = w * h;
  for (let i = 0; i < n; i++) {
    const v = (pixels[i * 4] + pixels[i * 4 + 1] + pixels[i * 4 + 2]) / 3;
    sum += v;
    sum2 += v * v;
  }
  const mean = sum / n;
  return Math.round(Math.sqrt(Math.max(0, sum2 / n - mean * mean)) * 100) / 100;
});

const report = { before, after, moved: before && after ? Math.hypot(after.x - before.x, after.z - before.z) : -1, simSeconds: before && after ? after.t - before.t : -1, variance, failed, errors };
writeFileSync(`${outDir}/mountain-report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));

await browser.close();

if (errors.length) process.exit(1);
if (!after) {
  console.error("世界没有挂到 window.__mountain");
  process.exit(1);
}
if (report.simSeconds < 2.3) {
  console.error("世界时间没有推进，循环可能卡住");
  process.exit(1);
}
if (report.moved < 4) {
  console.error("按住 W 之后没有明显移动");
  process.exit(1);
}
if (variance <= 2) {
  console.error("画面接近纯色，可能没渲染出来");
  process.exit(1);
}
console.log("\n山地原型验收通过");
