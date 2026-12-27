// WP3 铜锣探针：进寨触发、独立 mesh、静音可见提示、破锣后隐藏。
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-gong.mjs [baseUrl]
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
  report.before = await page.evaluate(() => {
    const w = window.__mountain.world;
    const p = w.player.body;
    p.x = 18;
    p.z = -86;
    p.y = w.world.heightAt(18, -86);
    return { gong: w.gongs.find((g) => g.campId === "stockade")?.state, mesh: !!window.__mountain.renderer.scene.getTransformNodeByName("gong-stockade") };
  });
  await page.waitForFunction(() => window.__mountain.world.gongs.find((g) => g.campId === "stockade")?.state === "alerted", undefined, { timeout: 15000, polling: 50 });
  await page.waitForTimeout(300);
  report.alerted = await page.evaluate(() => ({
    state: window.__mountain.world.gongs.find((g) => g.campId === "stockade")?.state,
    mesh: window.__mountain.renderer.scene.getTransformNodeByName("gong-stockade")?.isEnabled(),
    toast: document.getElementById("toast").textContent,
  }));
  await page.screenshot({ path: `${outDir}/mountain-gong-alerted.png` });
  await page.evaluate(() => window.__mountain.world.strikeGong("stockade"));
  await page.waitForTimeout(300);
  report.broken = await page.evaluate(() => ({
    state: window.__mountain.world.gongs.find((g) => g.campId === "stockade")?.state,
    mesh: window.__mountain.renderer.scene.getTransformNodeByName("gong-stockade")?.isEnabled(),
    toast: document.getElementById("toast").textContent,
  }));
  report.passed = await page.evaluate(async () => {
    const w = window.__mountain.world;
    const p = w.player.body;
    p.x = 18;
    p.z = -98;
    p.y = w.world.heightAt(18, -98);
    await new Promise((r) => setTimeout(r, 300));
    const camp = w.camps.find((c) => c.id === "stockade");
    return { cleared: camp?.cleared, alive: w.enemies.filter((e) => e.id.startsWith("stockade-") && !e.dead).length };
  });
  report.ok = errors.length === 0
    && report.before.gong === "silent"
    && report.before.mesh === true
    && report.alerted.state === "alerted"
    && report.alerted.mesh === true
    && report.alerted.toast.includes("铜锣")
    && report.broken.state === "broken"
    && report.broken.mesh === false
    && report.passed.cleared === true
    && report.passed.alive > 0;
} catch (e) {
  report.error = String(e?.message ?? e);
} finally {
  writeFileSync(`${outDir}/mountain-gong-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ ok: report.ok, error: report.error, errors: report.errors, before: report.before, alerted: report.alerted, broken: report.broken, passed: report.passed }, null, 1));
  await browser.close();
}
