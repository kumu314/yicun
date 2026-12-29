// 战争模式探针：?war=1 默认带完整版、每寨 +4 混编守军（18→48）、战况条与开始页开关；运行时切换可逆。
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-war.mjs [baseUrl]
import { mkdirSync, writeFileSync } from "node:fs";
import { launchGameBrowser } from "./browser-support.mjs";

const base = process.argv[2] ?? process.env.MOUNTAIN_URL ?? "http://127.0.0.1:5392";
const outDir = process.env.SHOT_DIR || "D:/opencode_temp/shots";
mkdirSync(outDir, { recursive: true });
const headed = process.env.MOUNTAIN_HEADED === "1";
const CHROME_ARGS = ["--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-features=CalculateNativeWinOcclusion"];
const report = { probe: "scripts/mountain-war.mjs", base, startedAt: new Date().toISOString(), errors: [], ok: false };
let browser;
async function open(query) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => report.errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon/.test(m.text())) report.errors.push("console: " + m.text()); });
  await page.goto(`${base}/mountain.html${query}`, { waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => !document.getElementById("start-go").disabled, undefined, { timeout: 180000 });
  return { ctx, page };
}
async function start(page) {
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem("yicun.mountain.trainingHint", "1"); });
  await page.click("#start-go");
  await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.25, undefined, { timeout: 60000, polling: 50 });
}
try {
  browser = await launchGameBrowser({ headless: !headed, args: CHROME_ARGS });
  // A) ?war=1
  const A = await open("?war=1");
  const pre = await A.page.evaluate(() => ({
    flags: window.__mountain.flags.all,
    btn: document.getElementById("war-toggle")?.textContent ?? "",
  }));
  await start(A.page);
  await A.page.waitForTimeout(350);
  const a = await A.page.evaluate(() => {
    const m = window.__mountain; const w = m.world;
    return {
      flags: m.flags.all, war: w.warEnabled, enemies: w.enemies.length,
      kinds: [...new Set(w.enemies.map((e) => e.kind))].sort(),
      hudHidden: document.getElementById("war-hud").hidden,
      hudText: document.getElementById("war-hud").textContent ?? "",
      fullEnabled: w.fullEnabled,
    };
  });
  await A.page.screenshot({ path: `${outDir}/war-mode.png` });
  // 运行时关→开（HUD 在下一渲染帧刷新，故分开等一帧）
  await A.page.evaluate(() => window.__mountain.flags.set("war", false));
  await A.page.waitForFunction(() => document.getElementById("war-hud").hidden === true, undefined, { timeout: 4000, polling: 30 });
  const off = await A.page.evaluate(() => ({ war: window.__mountain.world.warEnabled, enemies: window.__mountain.world.enemies.length, hudHidden: document.getElementById("war-hud").hidden }));
  await A.page.evaluate(() => window.__mountain.flags.set("war", true));
  await A.page.waitForFunction(() => document.getElementById("war-hud").hidden === false, undefined, { timeout: 4000, polling: 30 });
  const on = await A.page.evaluate(() => ({ war: window.__mountain.world.warEnabled, enemies: window.__mountain.world.enemies.length }));
  const rt = { off, on };
  await A.ctx.close();
  // B) 默认 URL 战争模式默认关（不污染主线）
  const B = await open("");
  await start(B.page);
  const b = await B.page.evaluate(() => ({
    war: window.__mountain.world.warEnabled,
    flagsWar: window.__mountain.flags.all.war,
    enemies: window.__mountain.world.enemies.length,
    hudHidden: document.getElementById("war-hud").hidden,
  }));
  await B.ctx.close();
  const checks = {
    urlImpliesFull: pre.flags.war === true && pre.flags.full === true && pre.flags.enemies === true && pre.btn.includes("开"),
    boot: a.war === true && a.fullEnabled === true && a.enemies === 48 && a.kinds.length === 7,
    hud: a.hudHidden === false && a.hudText.startsWith("战争模式 · 敌军 48"),
    runtime: rt.off.war === false && rt.off.enemies === 18 && rt.off.hudHidden === true && rt.on.war === true && rt.on.enemies === 48,
    defaultOff: b.war === false && b.flagsWar === false && b.enemies === 18 && b.hudHidden === true,
  };
  report.checks = checks;
  report.data = { pre, a, rt, b };
  report.ok = report.errors.length === 0 && Object.values(checks).every(Boolean);
} catch (e) {
  report.error = String(e?.stack ?? e);
} finally {
  writeFileSync(`${outDir}/mountain-war-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ ok: report.ok, error: report.error, errors: report.errors, checks: report.checks }, null, 1));
  if (browser) await browser.close();
}
