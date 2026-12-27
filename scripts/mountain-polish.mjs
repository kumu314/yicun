// WP8 收口验收探针（浏览器层）：
//   A) 字体：Ma Shan Zheng 子集就绪、标题/匾额实际使用、单文件内联、OFL 登记。
//   B) 配乐：calm → battle → boss → victory → defeat 状态机由真实局势驱动；静音开关。
//   C) 转场：清寨/结局共用的水墨转场能触发、可见、自动收住。
//   D) 体积：相对 WP7 的 gzip 增量 ≤55 kB；单文件不额外产出字体资产。
//
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-polish.mjs [baseUrl]
// 输出：D:/opencode_temp/shots/mountain-polish-report.json + wp8-*.png
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { launchGameBrowser } from "./browser-support.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const base = process.argv[2] ?? process.env.MOUNTAIN_URL ?? "http://127.0.0.1:5392";
const outDir = process.env.SHOT_DIR || "D:/opencode_temp/shots";
mkdirSync(outDir, { recursive: true });
const headed = process.env.MOUNTAIN_HEADED === "1";
const viewport = { width: 1280, height: 720 };
const dpr = 1;
const CHROME_ARGS = [
  "--disable-background-timer-throttling",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
  "--disable-features=CalculateNativeWinOcclusion",
];
const GATES = {
  gzipCapBytes: 1024 * 1024,
  wp8GzipBudgetBytes: 55 * 1024,
  fontSubsetBytes: 32 * 1024,
};
const WP7_FALLBACK = { rawBytes: 3386284, gzipLevel6Bytes: 857023, sha256: "2fb516ef6efed06591123f0a2f02b54a2de4178635ae55f27b9f7f0af395617a" };
const SAVE_KEY = "yicun.mountain.save.v3";

function readLoad() {
  if (process.platform !== "win32") return { unsupported: true };
  try {
    const out = execSync(
      'powershell -NoProfile -NonInteractive -Command "(Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average"',
      { encoding: "utf8", timeout: 20000, windowsHide: true },
    ).trim();
    const pct = Number(out);
    return { loadPct: Number.isFinite(pct) ? pct : null, at: new Date().toISOString() };
  } catch (e) {
    return { error: String(e?.message ?? e).slice(0, 200) };
  }
}

function buildInfo() {
  const file = resolve(ROOT, "dist/mountain.html");
  if (!existsSync(file)) return { path: file, exists: false };
  const bytes = readFileSync(file);
  const text = bytes.toString("utf8");
  const assets = existsSync(resolve(ROOT, "dist")) ? readdirSync(resolve(ROOT, "dist"), { recursive: true }).map(String) : [];
  return {
    path: file,
    exists: true,
    rawBytes: bytes.length,
    gzipLevel6Bytes: gzipSync(bytes, { level: 6 }).length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    mtime: statSync(file).mtime.toISOString(),
    hasBrushFont: text.includes("YicunBrush"),
    hasInlineFont: /data:(font\/woff2|application\/font-woff2);base64/i.test(text),
    hasFontLicense: text.includes("SIL Open Font License"),
    extraFontAssets: assets.filter((p) => /\.(woff2?|ttf|otf)$/i.test(p)),
  };
}

function wp7BuildInfo() {
  const reportPath = `${outDir}/mountain-weather-report.json`;
  if (existsSync(reportPath)) {
    try {
      const r = JSON.parse(readFileSync(reportPath, "utf8"));
      if (r.build?.rawBytes && r.build?.gzipLevel6Bytes) {
        return { source: reportPath, rawBytes: r.build.rawBytes, gzipLevel6Bytes: r.build.gzipLevel6Bytes, sha256: r.build.sha256 };
      }
    } catch {}
  }
  return { source: "fallback", ...WP7_FALLBACK };
}

const fontPath = resolve(ROOT, "src/mountain/fonts/MaShanZheng-subset.woff2");
const oflPath = resolve(ROOT, "src/mountain/fonts/OFL.txt");
const noticesPath = resolve(ROOT, "THIRD_PARTY_NOTICES.md");
const fontBytes = existsSync(fontPath) ? readFileSync(fontPath) : null;
const build = buildInfo();
const wp7 = wp7BuildInfo();
const buildDelta = build.exists ? {
  rawBytes: build.rawBytes - wp7.rawBytes,
  gzipLevel6Bytes: build.gzipLevel6Bytes - wp7.gzipLevel6Bytes,
  withinWp8Budget: build.gzipLevel6Bytes - wp7.gzipLevel6Bytes <= GATES.wp8GzipBudgetBytes,
  withinCap: build.gzipLevel6Bytes <= GATES.gzipCapBytes,
} : null;

const browser = await launchGameBrowser({ headless: !headed, args: CHROME_ARGS });
const report = {
  script: "scripts/mountain-polish.mjs",
  date: new Date().toISOString(),
  url: `${base}/mountain.html?classic=1`,
  environment: {
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    cpu: os.cpus()[0]?.model ?? "unknown",
    cores: os.cpus().length,
    headed,
    browser: browser.version(),
    chromeArgs: CHROME_ARGS,
  },
  viewport: { width: viewport.width, height: viewport.height, deviceScaleFactor: dpr },
  seed: "deterministic (music pattern fixed pentatonic; no Math.random in music state)",
  gates: GATES,
  build,
  wp7Build: wp7,
  buildDelta,
  font: {
    path: fontPath,
    bytes: fontBytes?.length ?? null,
    sha256: fontBytes ? createHash("sha256").update(fontBytes).digest("hex") : null,
    ofl: existsSync(oflPath),
    notices: existsSync(noticesPath),
    withinSubsetBudget: fontBytes ? fontBytes.length <= GATES.fontSubsetBytes : false,
  },
  machineLoad: { before: null, after: null },
  tier: null,
  gpu: null,
  screenshots: {},
  pageErrors: [],
  functional: null,
  verdict: { ok: false, checks: {} },
};
report.machineLoad.before = readLoad();

const shots = report.screenshots;
async function shot(page, name) {
  const path = `${outDir}/${name}.png`;
  await page.screenshot({ path });
  const bytes = readFileSync(path);
  shots[name] = { path, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
  return path;
}

const checks = report.verdict.checks;

async function newContextPage(tag) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: dpr });
  const page = await context.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(`${tag} pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !/favicon/.test(m.text())) errs.push(`${tag} console: ${m.text()}`);
  });
  await page.goto(`${base}/mountain.html?classic=1`, { waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => { const b = document.getElementById("start-go"); return b && !b.disabled; }, undefined, { timeout: 180000 });
  return { context, page, errs };
}

async function startGame(page) {
  await page.bringToFront();
  await page.click("#start-go");
  await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.25, undefined, { timeout: 60000, polling: 50 });
  await page.waitForTimeout(400);
}

const tp = (page, x, z) => page.evaluate(([x, z]) => {
  const w = window.__mountain.world;
  const p = w.player;
  const b = p.body;
  b.x = x; b.z = z; b.y = w.world.heightAt(x, z);
  b.vx = 0; b.vy = 0; b.vz = 0;
  b.stamina = b.maxStamina ?? 100;
  p.hp = p.maxHp; p.dead = false;
  window.__mountain.aimAt(x, z + 10);
}, [x, z]);

const state = (page) => page.evaluate(() => ({
  running: window.__mountain.running,
  audio: { state: window.__mountain.audio.state, muted: window.__mountain.audio.muted, music: window.__mountain.audio.music },
  ink: (() => {
    const el = document.getElementById("ink");
    const cs = getComputedStyle(el);
    return { shown: el.classList.contains("show"), animation: cs.animationName, opacity: cs.opacity };
  })(),
  font: {
    loaded: document.fonts.check('48px "YicunBrush"', "一寸山地聚义寨"),
    h1: getComputedStyle(document.querySelector(".identity h1")).fontFamily,
    banner: getComputedStyle(document.getElementById("banner-title")).fontFamily,
  },
  tier: window.__mountain.quality.tier,
}));

try {
  const A = await newContextPage("A");
  const page = A.page;
  await page.evaluate((key) => { localStorage.removeItem(key); localStorage.removeItem("yicun.mountain.save.v2"); }, SAVE_KEY);
  await page.reload({ waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => { const b = document.getElementById("start-go"); return b && !b.disabled; }, undefined, { timeout: 180000 });
  await page.waitForTimeout(500); // 字体加载/首帧
  const pre = await state(page);
  report.tier = { tier: pre.tier, deviceTier: await page.evaluate(() => window.__mountain.quality.deviceTier), choice: await page.evaluate(() => window.__mountain.quality.choice) };
  report.gpu = await page.evaluate(() => window.__mountain.quality.rendererName);
  await shot(page, "wp8-title");
  checks.fontLoaded = pre.font.loaded === true;
  checks.fontApplied = pre.font.h1.includes("YicunBrush") && pre.font.banner.includes("YicunBrush");
  checks.titleMusic = pre.audio.music === "title";

  await startGame(page);
  await page.waitForTimeout(500);
  const calm = await state(page);
  await tp(page, 0, 170); // 山脚哨卡附近，进入战斗圈
  await page.waitForTimeout(700);
  const battle = await state(page);
  await tp(page, 0, -148); // 山顶匪首
  await page.waitForTimeout(700);
  const boss = await state(page);
  await page.evaluate(() => { const c = window.__mountain.world.camps.find((x) => x.id === "summit"); if (c) c.cleared = true; });
  await page.waitForTimeout(700);
  const victory = await state(page);
  await page.evaluate(() => { window.__mountain.world.player.dead = true; });
  await page.waitForTimeout(350);
  const defeat = await state(page);
  await page.evaluate(() => { window.__mountain.world.player.dead = false; window.__mountain.world.player.hp = window.__mountain.world.player.maxHp; });

  // 静音开关（按钮在开始页，但事件处理器仍在；直接触发真实 click）。
  const mutedBefore = await page.evaluate(() => window.__mountain.audio.muted);
  await page.evaluate(() => document.getElementById("sound-toggle").click());
  await page.waitForTimeout(200);
  const mutedAfter = await page.evaluate(() => ({ muted: window.__mountain.audio.muted, text: document.getElementById("sound-toggle").textContent, music: window.__mountain.audio.music }));
  await page.evaluate(() => document.getElementById("sound-toggle").click());
  await page.waitForTimeout(200);
  const unmuted = await page.evaluate(() => window.__mountain.audio.muted);

  // 水墨转场：与清寨/结局同一个 inkWash()。
  await page.evaluate(() => window.__mountain.fx.ink());
  await page.waitForTimeout(280);
  const ink = await state(page);
  await shot(page, "wp8-ink");
  await page.waitForTimeout(1800);
  const inkAfter = await state(page);

  report.functional = { pre, calm, battle, boss, victory, defeat, mutedBefore, mutedAfter, unmuted, ink, inkAfter, errors: A.errs };
  checks.musicCalm = calm.audio.music === "calm";
  checks.musicBattle = battle.audio.music === "battle";
  checks.musicBoss = boss.audio.music === "boss";
  checks.musicVictory = victory.audio.music === "victory";
  checks.musicDefeat = defeat.audio.music === "defeat";
  checks.muteToggle = mutedBefore === false && mutedAfter.muted === true && /关/.test(mutedAfter.text) && unmuted === false;
  checks.inkTransition = ink.ink.shown === true && ink.ink.animation === "ink-wash" && Number(ink.ink.opacity) > 0.2 && inkAfter.ink.shown === false;
  checks.noErrors = A.errs.length === 0;
  await A.context.close();

  // 单文件与许可：字体内联、没有额外字体资产、OFL/notice 在仓。
  checks.artifactFontInline = build.hasBrushFont && build.hasInlineFont && build.hasFontLicense && build.extraFontAssets.length === 0;
  checks.fontLicense = report.font.ofl === true && report.font.notices === true && report.font.withinSubsetBudget === true;
  checks.buildWithinWp8Budget = !buildDelta || buildDelta.withinWp8Budget;
  checks.buildGzipWithinCap = !build.exists || build.gzipLevel6Bytes <= GATES.gzipCapBytes;
} catch (e) {
  report.error = String(e?.stack ?? e?.message ?? e);
} finally {
  report.pageErrors = [...(report.functional?.errors ?? [])];
  report.machineLoad.after = readLoad();
  const keys = [
    "fontLoaded", "fontApplied", "titleMusic", "musicCalm", "musicBattle", "musicBoss", "musicVictory", "musicDefeat",
    "muteToggle", "inkTransition", "noErrors", "artifactFontInline", "fontLicense", "buildWithinWp8Budget", "buildGzipWithinCap",
  ];
  report.verdict.failed = keys.filter((k) => checks[k] !== true);
  report.verdict.ok = !report.error && report.pageErrors.length === 0 && report.verdict.failed.length === 0;
  const jsonPath = `${outDir}/mountain-polish-report.json`;
  writeFileSync(jsonPath, JSON.stringify(report, null, 2), "utf8");
  console.log(`[wp8] report: ${jsonPath}`);
  console.log(`[wp8] verdict: ${JSON.stringify(report.verdict)}`);
  console.log(`[wp8] build: raw=${build.rawBytes} gzip6=${build.gzipLevel6Bytes} sha256=${build.sha256?.slice(0, 12)} deltaGzip=${buildDelta?.gzipLevel6Bytes} font=${report.font.bytes}B inline=${build.hasInlineFont} extraFonts=${JSON.stringify(build.extraFontAssets)}`);
  if (report.error) console.log(`[wp8] error: ${report.error}`);
  if (report.pageErrors.length) console.log(`[wp8] pageErrors: ${JSON.stringify(report.pageErrors)}`);
  await browser.close();
  if (!report.verdict.ok) process.exitCode = 1;
}
