// 1.4 探针：练习木人、一次性路牌提示、轻松模式持久化与生效。
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-training.mjs [baseUrl]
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
  await page.addInitScript(() => {
    localStorage.setItem("yicun.mountain.trainingHint", "0");
    localStorage.setItem("yicun.mountain.easy", "0");
  });
  await page.goto(`${base}/mountain.html?classic=1`, { waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => !document.getElementById("start-go").disabled, undefined, { timeout: 180000 });
  report.easyBefore = await page.evaluate(() => ({ pressed: document.getElementById("easy-toggle").getAttribute("aria-pressed"), text: document.getElementById("easy-toggle").textContent }));
  await page.click("#easy-toggle");
  await page.waitForTimeout(100);
  report.easyAfter = await page.evaluate(() => ({
    pressed: document.getElementById("easy-toggle").getAttribute("aria-pressed"),
    text: document.getElementById("easy-toggle").textContent,
    stored: localStorage.getItem("yicun.mountain.easy"),
  }));
  await page.click("#start-go");
  await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.1, undefined, { timeout: 60000, polling: 50 });
  report.world = await page.evaluate(() => {
    const w = window.__mountain.world;
    return {
      hasDummy: !!w.training,
      dummyId: w.training?.id,
      dummyHp: w.training?.hp,
      easy: w.easy,
      damageTaken: w.player.damageTaken,
      parryWindow: w.player.parryWindow,
      dummyMesh: !!window.__mountain.renderer.scene.getTransformNodeByName("training-dummy-root"),
    };
  });
  await page.evaluate(() => {
    const w = window.__mountain.world;
    const d = w.training;
    const p = w.player.body;
    p.x = d.body.x - 1.8;
    p.z = d.body.z;
    p.y = w.world.heightAt(p.x, p.z);
  });
  await page.waitForFunction(() => {
    const el = document.getElementById("toast");
    return el && el.classList.contains("show") && el.textContent.includes("木人");
  }, undefined, { timeout: 10000, polling: 50 });
  report.hint = await page.evaluate(() => ({
    text: document.getElementById("toast").textContent,
    stored: localStorage.getItem("yicun.mountain.trainingHint"),
  }));
  await page.screenshot({ path: `${outDir}/mountain-training.png` });
  report.ok = errors.length === 0
    && report.easyBefore.pressed === "false"
    && report.easyAfter.pressed === "true"
    && report.easyAfter.stored === "1"
    && report.world.hasDummy
    && report.world.dummyId === "training-dummy"
    && report.world.dummyMesh
    && report.world.easy
    && Math.abs(report.world.damageTaken - 0.6) < 1e-6
    && report.world.parryWindow >= 0.22
    && report.hint.text.includes("木人")
    && report.hint.stored === "1";
} catch (e) {
  report.error = String(e?.message ?? e);
} finally {
  writeFileSync(`${outDir}/mountain-training-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ ok: report.ok, error: report.error, errors: report.errors, easyBefore: report.easyBefore, easyAfter: report.easyAfter, world: report.world, hint: report.hint }, null, 1));
  await browser.close();
}
