// WP1 道具预览：摆一组新道具，截图并记录 mesh/draw call 增量。
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-props.mjs [baseUrl]
import { mkdirSync, writeFileSync } from "node:fs";
import { launchGameBrowser } from "./browser-support.mjs";

const base = process.argv[2] ?? process.env.MOUNTAIN_URL ?? "http://127.0.0.1:5391";
const outDir = process.env.SHOT_DIR || "D:/opencode_temp/shots";
mkdirSync(outDir, { recursive: true });
const browser = await launchGameBrowser({ headless: process.env.MOUNTAIN_HEADED !== "1" });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => { if (m.type() === "error" && !/favicon/.test(m.text())) errors.push("console: " + m.text()); });
const report = { url: `${base}/mountain.html?classic=1`, ok: false, errors };

const sample = async (label) => page.evaluate(async (label) => {
  const r = window.__mountain.renderer;
  const e = r.engine;
  const scene = r.scene;
  const c0 = e._drawCalls?.current ?? null;
  const t0 = performance.now();
  await new Promise((res) => setTimeout(res, 1000));
  const c1 = e._drawCalls?.current ?? null;
  const frames = Math.max(1, Math.round((performance.now() - t0) / 16.7));
  return {
    label,
    meshes: scene.meshes.length,
    active: scene.getActiveMeshes().length,
    drawCallsPerFrame: c0 == null || c1 == null ? null : Math.round((c1 - c0) / frames),
  };
}, label);

try {
  await page.goto(`${base}/mountain.html?classic=1`, { waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => !document.getElementById("start-go").disabled, undefined, { timeout: 180000 });
  await page.click("#start-go");
  await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.3, undefined, { timeout: 60000, polling: 50 });
  await page.waitForTimeout(800);
  report.before = await sample("before");
  await page.evaluate(() => window.__mountain.previewProps());
  await page.waitForTimeout(500);
  report.after = await sample("after");
  await page.evaluate(() => {
    const p = window.__mountain.world.player.body;
    window.__mountain.renderer.debugCamera({ x: p.x + 7.5, y: p.y + 6.5, z: p.z + 7.5 }, { x: p.x, y: p.y + 1.0, z: p.z });
  });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${outDir}/mountain-props.png` });
  report.ok = errors.length === 0 && report.after.meshes > report.before.meshes && report.after.drawCallsPerFrame != null;
} catch (e) {
  report.error = String(e?.message ?? e);
} finally {
  writeFileSync(`${outDir}/mountain-props-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ ok: report.ok, error: report.error, errors: report.errors, before: report.before, after: report.after }, null, 1));
  await browser.close();
}
