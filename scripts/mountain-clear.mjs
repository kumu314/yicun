// WP4 探针：清寨后旗材质换成「义」，全图出现注脚。
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-clear.mjs [baseUrl]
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

try {
  await page.goto(`${base}/mountain.html?classic=1`, { waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => !document.getElementById("start-go").disabled, undefined, { timeout: 180000 });
  await page.click("#start-go");
  await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.1, undefined, { timeout: 60000, polling: 50 });
  report.before = await page.evaluate(() => ({
    clearedFlag: window.__mountain.renderer.scene.meshes.some((m) => (m.material?.name ?? "").includes("cleared-camp")),
  }));
  await page.evaluate(() => {
    const w = window.__mountain.world;
    const camp = w.camps.find((c) => c.id === "foothill");
    if (camp) camp.cleared = true;
  });
  await page.waitForTimeout(500);
  report.afterFlag = await page.evaluate(() => ({
    clearedFlag: window.__mountain.renderer.scene.meshes.some((m) => (m.material?.name ?? "").includes("cleared-camp")),
    materialNames: window.__mountain.renderer.scene.meshes.filter((m) => (m.material?.name ?? "").includes("cleared-camp")).map((m) => m.material.name).slice(0, 5),
    flames: window.__mountain.renderer.scene.getMeshByName("ember-flames-foothill")?.isEnabled() ?? null,
  }));
  await page.evaluate(() => window.__mountain.toggleMap(true));
  await page.waitForFunction(() => window.__mountain.mapOpen === true, undefined, { timeout: 15000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${outDir}/mountain-clear-map.png` });
  report.mapOpen = await page.evaluate(() => window.__mountain.mapOpen);
  report.ok = errors.length === 0
    && report.before.clearedFlag === false
    && report.afterFlag.clearedFlag === true
    && report.afterFlag.flames === false
    && report.mapOpen === true;
} catch (e) {
  report.error = String(e?.message ?? e);
} finally {
  writeFileSync(`${outDir}/mountain-clear-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ ok: report.ok, error: report.error, errors: report.errors, before: report.before, afterFlag: report.afterFlag, mapOpen: report.mapOpen }, null, 1));
  await browser.close();
}
