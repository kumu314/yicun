// WP2b 送信闭环探针：五片路引 + 山顶清剿 -> 第六片 -> 三结局 UI -> 存档。
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-story.mjs [baseUrl]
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
  await page.evaluate(() => localStorage.removeItem("yicun.mountain.save.v3"));
  await page.reload({ waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => !document.getElementById("start-go").disabled, undefined, { timeout: 180000 });
  await page.click("#start-go");
  await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.1, undefined, { timeout: 60000, polling: 50 });
  report.before = await page.evaluate(() => {
    const w = window.__mountain.world;
    for (const id of ["foothill", "pine-ambush", "creek-ford", "cliff-pass", "stockade"]) w.awardFragment(id);
    const p = w.player.body;
    p.x = 0;
    p.z = -142;
    p.y = w.world.heightAt(0, -142);
    for (const e of w.enemies) if (e.id.startsWith("summit-")) e.dead = true;
    return { fragments: w.fragments.length, ending: w.ending };
  });
  await page.waitForFunction(() => window.__mountain.story.endingOpen === true, undefined, { timeout: 15000, polling: 50 });
  report.opened = await page.evaluate(() => ({
    fragments: window.__mountain.story.fragments.length,
    ending: window.__mountain.story.ending,
    open: window.__mountain.story.endingOpen,
    overlay: document.getElementById("ending").classList.contains("show"),
    copy: document.getElementById("ending-copy").textContent,
  }));
  await page.screenshot({ path: `${outDir}/mountain-story-ending.png` });
  await page.click('#ending button[data-ending="give"]');
  await page.waitForTimeout(200);
  report.after = await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem("yicun.mountain.save.v3") || "null");
    return {
      ending: window.__mountain.story.ending,
      open: window.__mountain.story.endingOpen,
      overlay: document.getElementById("ending").classList.contains("show"),
      savedEnding: raw?.ending,
      fragments: raw?.fragments?.length,
      toast: document.getElementById("toast").textContent,
    };
  });
  report.ok = errors.length === 0
    && report.before.fragments === 5
    && report.opened.fragments === 6
    && report.opened.open === true
    && report.opened.overlay === true
    && report.after.ending === "give"
    && report.after.open === false
    && report.after.overlay === false
    && report.after.savedEnding === "give"
    && report.after.fragments === 6;
} catch (e) {
  report.error = String(e?.message ?? e);
} finally {
  writeFileSync(`${outDir}/mountain-story-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ ok: report.ok, error: report.error, errors: report.errors, before: report.before, opened: report.opened, after: report.after }, null, 1));
  await browser.close();
}
