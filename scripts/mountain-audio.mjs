// 1.1 音频探针：真实点击后 AudioContext running；声音开关可切换并写入 localStorage。
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-audio.mjs [baseUrl]
// 输出：D:/opencode_temp/shots/mountain-audio-report.json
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
  // 第一次真实点击：按钮自身也是手势，AudioContext 应被恢复。
  await page.click("#sound-toggle");
  await page.waitForTimeout(250);
  report.afterClick = await page.evaluate(() => ({ state: window.__mountain.audio.state, muted: window.__mountain.audio.muted, stored: localStorage.getItem("yicun.mountain.muted"), pressed: document.getElementById("sound-toggle").getAttribute("aria-pressed"), text: document.getElementById("sound-toggle").textContent }));
  await page.click("#sound-toggle");
  await page.waitForTimeout(150);
  report.afterSecondClick = await page.evaluate(() => ({ state: window.__mountain.audio.state, muted: window.__mountain.audio.muted, stored: localStorage.getItem("yicun.mountain.muted"), pressed: document.getElementById("sound-toggle").getAttribute("aria-pressed"), text: document.getElementById("sound-toggle").textContent }));
  await page.click("#start-go");
  await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.1, undefined, { timeout: 60000, polling: 50 });
  report.inGame = await page.evaluate(() => ({ state: window.__mountain.audio.state, muted: window.__mountain.audio.muted }));
  await page.screenshot({ path: `${outDir}/mountain-audio-start.png` });
  report.ok = errors.length === 0
    && report.afterClick.state === "running"
    && report.afterClick.muted === true
    && report.afterClick.stored === "1"
    && report.afterSecondClick.muted === false
    && report.afterSecondClick.stored === "0"
    && report.inGame.state === "running";
} catch (e) {
  report.error = String(e?.message ?? e);
} finally {
  writeFileSync(`${outDir}/mountain-audio-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ ok: report.ok, error: report.error, errors: report.errors, afterClick: report.afterClick, afterSecondClick: report.afterSecondClick, inGame: report.inGame }, null, 1));
  await browser.close();
}
