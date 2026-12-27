// 1.3 打击反馈探针：机械触发 feedback 事件，检查停顿/刀光/方向提示/震动开关。
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-feedback.mjs [baseUrl]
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
  report.before = await page.evaluate(() => ({ shake: document.getElementById("shake-toggle").getAttribute("aria-pressed") }));
  await page.click("#shake-toggle");
  await page.waitForTimeout(80);
  report.afterShakeOff = await page.evaluate(() => ({
    pressed: document.getElementById("shake-toggle").getAttribute("aria-pressed"),
    stored: localStorage.getItem("yicun.mountain.shake"),
    text: document.getElementById("shake-toggle").textContent,
  }));
  await page.click("#shake-toggle");
  await page.click("#start-go");
  await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.1, undefined, { timeout: 60000, polling: 50 });
  report.hitstop = await page.evaluate(() => {
    const r = window.__mountain.renderer;
    const p = window.__mountain.world.player.body;
    r.feedback({ kind: "hurt", x: p.x, y: p.y, z: p.z, fromX: p.x + 3, fromZ: p.z + 2 });
    const scale = r.feedbackStep(0.01);
    return { scale };
  });
  await page.waitForFunction(() => {
    const d = document.querySelector(".hit-direction");
    return d && getComputedStyle(d).display === "block" && Number(d.style.opacity) > 0.2;
  }, undefined, { timeout: 5000, polling: 20 });
  report.afterHurt = await page.evaluate(() => ({
    dir: getComputedStyle(document.querySelector(".hit-direction")).display,
    opacity: document.querySelector(".hit-direction").style.opacity,
  }));
  await page.evaluate(() => window.__mountain.renderer.feedback({ kind: "hit", x: 0, y: 0, z: 0, damage: 26 }));
  await page.waitForFunction(() => window.__mountain.renderer.scene.getMeshByName("hit-trail")?.isEnabled(), undefined, { timeout: 5000, polling: 20 });
  report.afterHit = await page.evaluate(() => ({
    trail: window.__mountain.renderer.scene.getMeshByName("hit-trail")?.isEnabled(),
    floater: document.querySelector(".float-number.hit")?.textContent ?? null,
  }));
  await page.screenshot({ path: `${outDir}/mountain-feedback.png` });
  report.ok = errors.length === 0
    && report.hitstop.scale === 0
    && report.afterHurt.dir === "block"
    && Number(report.afterHurt.opacity) > 0.2
    && report.afterHit.trail === true
    && report.afterHit.floater === "-26"
    && report.afterShakeOff.pressed === "false"
    && report.afterShakeOff.stored === "0";
} catch (e) {
  report.error = String(e?.message ?? e);
} finally {
  writeFileSync(`${outDir}/mountain-feedback-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ ok: report.ok, error: report.error, errors: report.errors, before: report.before, afterHurt: report.afterHurt, afterHit: report.afterHit, afterShakeOff: report.afterShakeOff }, null, 1));
  await browser.close();
}
