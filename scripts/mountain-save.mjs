// WP2a 存档探针：v3 写入、刷新后位置保留、旧 v2 键可迁移。
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-save.mjs [baseUrl]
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
  await page.evaluate(() => {
    localStorage.removeItem("yicun.mountain.save.v3");
    localStorage.removeItem("yicun.mountain.save.v2");
  });
  await page.reload({ waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => !document.getElementById("start-go").disabled, undefined, { timeout: 180000 });
  await page.click("#start-go");
  await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.1, undefined, { timeout: 60000, polling: 50 });
  report.saved = await page.evaluate(() => {
    const w = window.__mountain.world;
    w.player.body.x = 7;
    w.player.body.z = 181;
    w.player.body.y = w.world.heightAt(7, 181);
    const ok = w.save();
    const raw = JSON.parse(localStorage.getItem("yicun.mountain.save.v3") || "null");
    return { ok, version: raw?.version, x: raw?.x, z: raw?.z, fragments: raw?.fragments, ending: raw?.ending };
  });
  await page.reload({ waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => !document.getElementById("start-go").disabled, undefined, { timeout: 180000 });
  report.reloaded = await page.evaluate(() => {
    const w = window.__mountain.world;
    return { x: w.player.body.x, z: w.player.body.z, fragments: w.fragments, ending: w.ending };
  });
  // 旧 v2 键：清掉 v3，只留 v2，刷新后应能读入。
  await page.evaluate(() => {
    localStorage.removeItem("yicun.mountain.save.v3");
    localStorage.setItem("yicun.mountain.save.v2", JSON.stringify({ version: 2, x: 9, z: 179, hp: 80, weapon: "spear", cleared: ["foothill"], checkpoint: { x: 9, z: 179 }, playSeconds: 3 }));
  });
  await page.reload({ waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => !document.getElementById("start-go").disabled, undefined, { timeout: 180000 });
  report.migrated = await page.evaluate(() => {
    const w = window.__mountain.world;
    return { x: w.player.body.x, z: w.player.body.z, weapon: w.weapon, fragments: w.fragments };
  });
  report.ok = errors.length === 0
    && report.saved.ok === true
    && report.saved.version === 3
    && Math.abs(report.reloaded.x - 7) < 0.01
    && Math.abs(report.reloaded.z - 181) < 0.01
    && report.migrated.weapon === "spear"
    && Math.abs(report.migrated.x - 9) < 0.01;
} catch (e) {
  report.error = String(e?.message ?? e);
} finally {
  writeFileSync(`${outDir}/mountain-save-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ ok: report.ok, error: report.error, errors: report.errors, saved: report.saved, reloaded: report.reloaded, migrated: report.migrated }, null, 1));
  await browser.close();
}
