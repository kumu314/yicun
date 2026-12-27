// WP7 天气验收探针（浏览器层）：
//   A) ?wp7=1：晴天基线 → 松林雾（截图 + 8 m 内起手不被雾遮）→ 山顶风雪（截图 + 起手可读）
//      → 运行时关回晴天。
//   B) 默认关：雾 95/490、无雪网格；运行时开/关。
//   C) 低档：松林雾与山顶雪仍可见（雪量 120 片），截图。
//   D) 预算：松林/山顶两场景低档 draw call 关/开配对；gzip 相对 WP6 增量 ≤10 kB。
//
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-weather.mjs [baseUrl]
// 输出：D:/opencode_temp/shots/mountain-weather-report.json + wp7-*.png + wp7-budget-*.json
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { launchGameBrowser } from "./browser-support.mjs";
import { CLEAR_FOG, fogFactorAt, snowCapacity, weatherTargetAt } from "../src/mountain/weather.ts";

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
  drawCallDeltaMax: 2,
  gzipCapBytes: 1024 * 1024,
  wp7GzipBudgetBytes: 10 * 1024,
  logicBudgetBytes: 10 * 1024,
  minFrames: 4,
  sampleMs: 2200,
  fogNear: 8,
  fogNearMax: 0.05,
  lowTierFpsRatio: 0.85,
};
const WP6_FALLBACK = { rawBytes: 3383055, gzipLevel6Bytes: 855746, sha256: "6f1aeb67eadcea8e4f254cb23f00092bd69a28050312cce6a5390f409a28871b" };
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
  return {
    path: file,
    exists: true,
    rawBytes: bytes.length,
    gzipLevel6Bytes: gzipSync(bytes, { level: 6 }).length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    mtime: statSync(file).mtime.toISOString(),
  };
}

function wp6BuildInfo() {
  const reportPath = `${outDir}/mountain-enemies-report.json`;
  if (existsSync(reportPath)) {
    try {
      const r = JSON.parse(readFileSync(reportPath, "utf8"));
      if (r.build?.rawBytes && r.build?.gzipLevel6Bytes) {
        return { source: reportPath, rawBytes: r.build.rawBytes, gzipLevel6Bytes: r.build.gzipLevel6Bytes, sha256: r.build.sha256 };
      }
    } catch {}
  }
  return { source: "fallback", ...WP6_FALLBACK };
}

function logicInfo() {
  const files = ["src/mountain/weather.ts", "src/mountain/features.ts"].map((rel) => {
    const path = resolve(ROOT, rel);
    const bytes = readFileSync(path);
    return { path: rel, rawBytes: bytes.length, gzipLevel6Bytes: gzipSync(bytes, { level: 6 }).length, sha256: createHash("sha256").update(bytes).digest("hex") };
  });
  const totalRaw = files.reduce((n, f) => n + f.rawBytes, 0);
  return { files, totalRawBytes: totalRaw, withinBudget: totalRaw <= GATES.logicBudgetBytes, budgetBytes: GATES.logicBudgetBytes };
}

const build = buildInfo();
const wp6 = wp6BuildInfo();
const buildDelta = build.exists ? {
  rawBytes: build.rawBytes - wp6.rawBytes,
  gzipLevel6Bytes: build.gzipLevel6Bytes - wp6.gzipLevel6Bytes,
  withinWp7Budget: build.gzipLevel6Bytes - wp6.gzipLevel6Bytes <= GATES.wp7GzipBudgetBytes,
  withinCap: build.gzipLevel6Bytes <= GATES.gzipCapBytes,
} : null;

const browser = await launchGameBrowser({ headless: !headed, args: CHROME_ARGS });
const report = {
  script: "scripts/mountain-weather.mjs",
  date: new Date().toISOString(),
  url: `${base}/mountain.html?wp7=1`,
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
  seed: "deterministic (snow uses rng.ts seed('weather','snow',0,0); terrain frozen; no Math.random in weather)",
  gates: GATES,
  build,
  wp6Build: wp6,
  buildDelta,
  logic: logicInfo(),
  machineLoad: { before: null, after: null },
  tier: null,
  gpu: null,
  screenshots: {},
  pageErrors: [],
  functional: null,
  flagOff: null,
  lowTier: null,
  budget: null,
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

function wireErrors(page, sink, tag) {
  page.on("pageerror", (e) => sink.push(`${tag} pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !/favicon/.test(m.text())) sink.push(`${tag} console: ${m.text()}`);
  });
}

const checks = report.verdict.checks;

async function newContextPage(tag, query, quality) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: dpr });
  const page = await context.newPage();
  const contextErrs = [];
  wireErrors(page, contextErrs, tag);
  await page.goto(`${base}/mountain.html${query}`, { waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => { const b = document.getElementById("start-go"); return b && !b.disabled; }, undefined, { timeout: 180000 });
  if (quality) {
    await page.evaluate(([q, key]) => { localStorage.setItem("yicun.mountain.quality", q); localStorage.removeItem(key); }, [quality, SAVE_KEY]);
    await page.reload({ waitUntil: "load", timeout: 180000 });
    await page.waitForFunction(() => { const b = document.getElementById("start-go"); return b && !b.disabled; }, undefined, { timeout: 180000 });
  }
  return { context, page, errs: contextErrs };
}

async function startGame(page) {
  await page.bringToFront();
  await page.click("#start-go");
  await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.25, undefined, { timeout: 60000, polling: 50 });
  await page.waitForTimeout(300);
}

const weatherState = (page) => page.evaluate(() => ({
  flags: window.__mountain.flags.all,
  enabled: window.__mountain.weather.enabled,
  state: window.__mountain.weather.state,
  fogStart: window.__mountain.renderer.scene.fogStart,
  fogEnd: window.__mountain.renderer.scene.fogEnd,
  fogColor: window.__mountain.renderer.scene.fogColor.asArray(),
  snowMeshes: window.__mountain.renderer.scene.meshes.filter((m) => m.name.startsWith("weather-snow")).length,
  tier: window.__mountain.quality.tier,
}));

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

/** 把其他敌人移到很远但保持存活，避免据点被误清；场景截图/预算用。 */
const quiet = (page) => page.evaluate(() => {
  const w = window.__mountain.world;
  let i = 0;
  for (const e of w.enemies) {
    e.body.x = 900 + i * 4;
    e.body.z = 900;
    e.home = { x: e.body.x, z: e.body.z };
    e.aggro = 0.1;
    e.leash = 0.1;
    e.dead = false;
    e.hp = e.maxHp;
    i++;
  }
});

/** 把一名敌人放到玩家前方 4 m 并让它起手；相机先架好，等 windup 立刻截图。 */
const stageWindup = (page, kind) => page.evaluate((kind) => {
  const m = window.__mountain;
  const w = m.world;
  const p = w.player;
  const b = p.body;
  let e = w.enemies.find((x) => x.kind === kind && !x.dead);
  if (!e) e = w.enemies.find((x) => !x.dead);
  let i = 0;
  for (const x of w.enemies) {
    if (x === e) continue;
    x.body.x = 900 + i * 4;
    x.body.z = 900;
    x.home = { x: x.body.x, z: x.body.z };
    x.aggro = 0.1;
    x.leash = 0.1;
    x.dead = false;
    x.hp = x.maxHp;
    i++;
  }
  e.body.x = b.x;
  e.body.z = b.z - 4;
  e.body.y = w.world.heightAt(e.body.x, e.body.z);
  e.body.vx = 0; e.body.vy = 0; e.body.vz = 0;
  e.home = { x: e.body.x, z: e.body.z };
  e.hp = e.maxHp;
  e.dead = false;
  // 直接摆一个 windup：探针要验「雾里起手仍看得清」，不需要等 AI 走位把相机甩出画面。
  e.phase = "windup";
  e.timer = 0.5;
  e.attackKind = "normal";
  e.cooldown = 0;
  e.stagger = 0;
  e.shieldBroken = 0;
  e.comboLeft = 0;
  e.aggro = 0.1;
  e.leash = 0.1;
  e.damageScale = 0;
  e.yaw = Math.atan2(b.x - e.body.x, b.z - e.body.z);
  m.aimAt(e.body.x, e.body.z);
  m.renderer.debugCamera(
    { x: e.body.x + 3.4, y: e.body.y + 2.3, z: e.body.z + 4.0 },
    { x: e.body.x, y: e.body.y + 1.05, z: e.body.z },
  );
  window.__wp7Keep = setInterval(() => {
    w.player.hp = w.player.maxHp;
    w.player.dead = false;
  }, 100);
  return { id: e.id, kind: e.kind, x: e.body.x, z: e.body.z };
}, kind);

async function windupShot(page, name) {
  await page.waitForFunction(() => {
    const w = window.__mountain.world;
    return w.enemies.some((e) => !e.dead && e.phase === "windup" && Math.hypot(e.body.x - w.player.body.x, e.body.z - w.player.body.z) < 6);
  }, undefined, { timeout: 10000, polling: 30 });
  await page.waitForTimeout(120); // 让渲染循环把 tag 投影出来，再截图/读可见性
  const tagVisible = await page.evaluate(() => Array.from(document.querySelectorAll(".enemy-tag")).some((el) => getComputedStyle(el).display !== "none"));
  await shot(page, name);
  await page.evaluate(() => {
    window.__mountain.renderer.debugCamera(null);
    if (window.__wp7Keep) { clearInterval(window.__wp7Keep); delete window.__wp7Keep; }
  });
  return tagVisible;
}

try {
  // ============ A) 功能主流程：?wp7=1 ============
  const A = await newContextPage("A", "?wp7=1");
  const page = A.page;
  await page.evaluate((key) => { localStorage.removeItem(key); localStorage.removeItem("yicun.mountain.save.v2"); }, SAVE_KEY);
  await page.reload({ waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => { const b = document.getElementById("start-go"); return b && !b.disabled; }, undefined, { timeout: 180000 });
  const pre = await weatherState(page);
  report.tier = { tier: pre.tier, deviceTier: await page.evaluate(() => window.__mountain.quality.deviceTier), choice: await page.evaluate(() => window.__mountain.quality.choice) };
  report.gpu = await page.evaluate(() => window.__mountain.quality.rendererName);
  await startGame(page);
  const atStart = await weatherState(page);
  await shot(page, "wp7-clear");
  report.functional = { pre, atStart };

  // 松林雾：区域切换后雾平滑趋近；截图。
  await tp(page, 24, 84);
  await quiet(page);
  await page.waitForTimeout(2600);
  const pine = await weatherState(page);
  await shot(page, "wp7-pine-fog");
  report.functional.pine = pine;

  // 松林起手：4 m 内起手，tag 可见，雾浓度（8 m）低于 5%。
  const pineWindupSetup = await stageWindup(page, "saber-bandit");
  const pineTagVisible = await windupShot(page, "wp7-pine-windup");
  const pineTarget = weatherTargetAt(24, 84, 20);
  report.functional.pineWindup = { setup: pineWindupSetup, tagVisible: pineTagVisible, fogAt8: fogFactorAt(8, pineTarget), target: pineTarget };
  checks.pineWindupReadable = pineTagVisible && fogFactorAt(8, pineTarget) <= GATES.fogNearMax;

  // 山顶风雪：雪量/薄实例启用；截图。
  await tp(page, 0, -148);
  await quiet(page);
  await page.waitForTimeout(2800);
  const summit = await weatherState(page);
  await shot(page, "wp7-summit-snow");
  report.functional.summit = summit;

  const summitWindupSetup = await stageWindup(page, "saber-bandit");
  const summitTagVisible = await windupShot(page, "wp7-summit-windup");
  const summitTarget = weatherTargetAt(0, -148, 128);
  report.functional.summitWindup = { setup: summitWindupSetup, tagVisible: summitTagVisible, fogAt8: fogFactorAt(8, summitTarget), target: summitTarget };
  checks.summitWindupReadable = summitTagVisible && fogFactorAt(8, summitTarget) <= GATES.fogNearMax;

  checks.flagOnAtBoot = pre.flags.weather === true && pre.enabled === true && atStart.state?.zone === "clear"
    && Math.abs(atStart.fogStart - CLEAR_FOG.start) < 1 && Math.abs(atStart.fogEnd - CLEAR_FOG.end) < 1;
  checks.clearBaseline = atStart.snowMeshes === 0 && atStart.state.snow === 0;
  checks.pineFog = pine.enabled === true && pine.state.zone === "pine"
    && pine.fogStart < CLEAR_FOG.start - 20 && pine.fogEnd < CLEAR_FOG.end - 150
    && pine.state.snow < 0.05;
  checks.summitSnow = summit.enabled === true && summit.state.zone === "summit"
    && summit.state.snow > 0.9 && summit.snowMeshes === 1 && summit.state.snowActive > 0
    && summit.fogEnd < CLEAR_FOG.end - 100;

  // 运行时关：雾回基线、雪停。
  await page.evaluate(() => window.__mountain.flags.set("weather", false));
  await page.waitForTimeout(2600);
  const runtimeOff = await weatherState(page);
  await shot(page, "wp7-off");
  report.functional.runtimeOff = runtimeOff;
  checks.runtimeOff = runtimeOff.enabled === false && runtimeOff.state.snow < 0.05
    && Math.abs(runtimeOff.fogStart - CLEAR_FOG.start) < 2 && Math.abs(runtimeOff.fogEnd - CLEAR_FOG.end) < 4
    && runtimeOff.state.snowActive === 0;
  report.functional.errorsA = A.errs;
  checks.noErrorsA = A.errs.length === 0;
  await A.context.close();

  // ============ B) 默认关 + 运行时开关 ============
  const B = await newContextPage("B", "?classic=1");
  const pageB = B.page;
  await pageB.evaluate((key) => localStorage.removeItem(key), SAVE_KEY);
  await pageB.reload({ waitUntil: "load", timeout: 180000 });
  await pageB.waitForFunction(() => { const b = document.getElementById("start-go"); return b && !b.disabled; }, undefined, { timeout: 180000 });
  await startGame(pageB);
  const off = await weatherState(pageB);
  await pageB.evaluate(() => window.__mountain.flags.set("weather", true));
  await tp(pageB, 0, -148);
  await quiet(pageB);
  await pageB.waitForTimeout(2800);
  const runtimeOn = await weatherState(pageB);
  await pageB.evaluate(() => window.__mountain.flags.set("weather", false));
  await pageB.waitForTimeout(2600);
  const runtimeOffB = await weatherState(pageB);
  report.flagOff = { off, runtimeOn, runtimeOff: runtimeOffB, errors: B.errs };
  checks.flagOffDefault = off.flags.weather === false && off.enabled === false
    && Math.abs(off.fogStart - CLEAR_FOG.start) < 1 && Math.abs(off.fogEnd - CLEAR_FOG.end) < 1
    && off.snowMeshes === 0 && off.state.snow === 0;
  checks.runtimeToggle = runtimeOn.enabled === true && runtimeOn.state.zone === "summit" && runtimeOn.state.snow > 0.9
    && runtimeOn.snowMeshes === 1 && runtimeOffB.enabled === false
    && Math.abs(runtimeOffB.fogEnd - CLEAR_FOG.end) < 4 && runtimeOffB.state.snowActive === 0;
  checks.noErrorsB = B.errs.length === 0;
  await B.context.close();

  // ============ C) 低档仍可见 ============
  const L = await newContextPage("L", "?wp7=1", "low");
  const pageL = L.page;
  await startGame(pageL);
  await tp(pageL, 0, -148);
  await quiet(pageL);
  await pageL.waitForTimeout(2800);
  const low = await weatherState(pageL);
  await shot(pageL, "wp7-summit-snow-low");
  report.lowTier = { state: low, capacity: snowCapacity("low"), errors: L.errs };
  checks.lowTierSnow = low.tier === "low" && low.enabled === true && low.state.zone === "summit"
    && low.state.snow > 0.9 && low.snowMeshes === 1 && low.state.snowActive >= Math.floor(snowCapacity("low") * 0.9);
  checks.noErrorsLow = L.errs.length === 0;
  await L.context.close();

  // ============ D) 松林/山顶两场景低档 draw call 关/开配对 ============
  const SCENES = {
    "pine-fog": { x: 24, z: 84 },
    "summit-snow": { x: 0, z: -148 },
  };
  function dcStats(raw) {
    const deltas = [];
    for (let i = 1; i < raw.dc.length; i++) {
      const a = raw.dc[i - 1];
      const b = raw.dc[i];
      if (typeof a === "number" && typeof b === "number" && b > a) deltas.push(b - a);
    }
    const sorted = [...deltas].sort((x, y) => x - y);
    const pct = (q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] : null);
    const span = raw.frames.length > 1 ? raw.frames[raw.frames.length - 1] - raw.frames[0] : 0;
    return {
      frames: raw.frames.length,
      durationMs: Math.round(span),
      fps: span > 0 ? +(((raw.frames.length - 1) / span) * 1000).toFixed(1) : null,
      samples: deltas.length,
      p50: pct(0.5),
      p95: pct(0.95),
      max: sorted.at(-1) ?? null,
      mean: deltas.length ? +(deltas.reduce((a, b) => a + b, 0) / deltas.length).toFixed(2) : null,
    };
  }

  async function measureScene(name, mode) {
    const spec = SCENES[name];
    const C = await newContextPage(`budget-${name}-${mode}`, mode === "on" ? "?wp7=1" : "", "low");
    const pg = C.page;
    await startGame(pg);
    await pg.evaluate(([x, z]) => {
      const w = window.__mountain.world;
      const p = w.player.body;
      p.x = x; p.z = z; p.y = w.world.heightAt(x, z);
      p.vx = 0; p.vy = 0; p.vz = 0;
      w.player.hp = w.player.maxHp;
      w.player.dead = false;
      window.__mountain.aimAt(x, z + 10);
      let i = 0;
      for (const e of w.enemies) {
        e.body.x = 900 + i * 4;
        e.body.z = 900;
        e.home = { x: e.body.x, z: e.body.z };
        e.aggro = 0.1;
        e.leash = 0.1;
        e.dead = false;
        e.hp = e.maxHp;
        i++;
      }
    }, [spec.x, spec.z]);
    await pg.evaluate(() => {
      window.__wp7Keep = setInterval(() => {
        const w = window.__mountain?.world;
        if (!w) return;
        w.player.hp = w.player.maxHp;
        w.player.dead = false;
        for (const e of w.enemies) if (!e.dead) e.hp = e.maxHp;
      }, 120);
    });
    await pg.waitForTimeout(2600); // 等雾/雪过渡到位再采样
    const MIN_FRAMES = GATES.minFrames;
    let raw = null;
    let attempts = 0;
    let loadAt = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      attempts = attempt;
      await pg.bringToFront();
      await pg.evaluate(() => window.focus());
      await pg.waitForTimeout(attempt === 1 ? 900 : 2600);
      loadAt = readLoad();
      raw = await pg.evaluate(async (ms) => {
        const rec = { frames: [], dc: [], stop: false, visibility: document.visibilityState };
        const tick = (t) => {
          if (rec.stop) return;
          rec.frames.push(t);
          const cur = window.__mountain?.renderer?.engine?._drawCalls?.current;
          rec.dc.push(typeof cur === "number" ? cur : null);
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        await new Promise((r) => setTimeout(r, ms));
        rec.stop = true;
        rec.visibility = document.visibilityState;
        return { frames: rec.frames, dc: rec.dc, visibility: rec.visibility };
      }, GATES.sampleMs);
      const loadOk = loadAt?.loadPct == null || loadAt.loadPct < 70;
      if (raw.frames.length >= MIN_FRAMES && loadOk) break;
    }
    const state = await pg.evaluate(() => {
      const m = window.__mountain;
      if (window.__wp7Keep) { clearInterval(window.__wp7Keep); delete window.__wp7Keep; }
      return {
        weather: m.weather.state,
        enabled: m.weather.enabled,
        tier: m.quality.tier,
        meshes: m.renderer.scene.meshes.length,
        snowMeshes: m.renderer.scene.meshes.filter((x) => x.name.startsWith("weather-snow")).length,
        activeMeshes: m.renderer.scene.getActiveMeshes?.().length ?? null,
        visibility: document.visibilityState,
        time: +m.world.time.toFixed(2),
        x: +m.world.player.body.x.toFixed(2),
        z: +m.world.player.body.z.toFixed(2),
        glError: m.renderer.engine._gl ? m.renderer.engine._gl.getError() : null,
      };
    });
    const rawPath = `${outDir}/wp7-budget-${name}-${mode}.json`;
    writeFileSync(rawPath, JSON.stringify({ scene: name, mode, sampleMs: GATES.sampleMs, frames: raw.frames, dc: raw.dc, visibility: raw.visibility }, null, 0), "utf8");
    const stats = dcStats(raw);
    const dcFrozen = raw.dc.length > 1 && raw.dc.every((v) => v === raw.dc[0]);
    const errsC = C.errs;
    await C.context.close();
    return {
      scene: name, mode, state, visibility: raw.visibility,
      frames: stats.frames, durationMs: stats.durationMs, fps: stats.fps,
      drawCallsPerFrame: { samples: stats.samples, p50: stats.p50, p95: stats.p95, max: stats.max, mean: stats.mean },
      dcFrozen, attempts, minFrames: MIN_FRAMES, rawFramesFile: rawPath, load: loadAt, errors: errsC,
    };
  }

  const budgetRows = [];
  const budgetErrors = [];
  for (const name of Object.keys(SCENES)) {
    const off = await measureScene(name, "off");
    const on = await measureScene(name, "on");
    budgetErrors.push(...off.errors, ...on.errors);
    const deltaP50 = off.drawCallsPerFrame.p50 != null && on.drawCallsPerFrame.p50 != null ? on.drawCallsPerFrame.p50 - off.drawCallsPerFrame.p50 : null;
    const sampleValid = off.frames >= off.minFrames && on.frames >= on.minFrames;
    const withinCap = sampleValid && deltaP50 != null && deltaP50 <= GATES.drawCallDeltaMax;
    const loadOff = off.load?.loadPct ?? null;
    const loadOn = on.load?.loadPct ?? null;
    const fpsValid = sampleValid && loadOff != null && loadOn != null && loadOff < 70 && loadOn < 70;
    const fpsStrictOk = fpsValid && off.fps != null && on.fps != null ? on.fps >= off.fps * GATES.lowTierFpsRatio : null;
    // 负载污染时不作严格性能门，但若两侧都接近 60 fps 且开关侧不低于 85%，仍可记录「未观测到回退」。
    const fpsObserved = sampleValid && off.fps != null && on.fps != null && off.fps >= 55 && on.fps >= off.fps * GATES.lowTierFpsRatio;
    const fpsOk = fpsValid ? fpsStrictOk : fpsObserved;
    budgetRows.push({
      scene: name,
      off: { frames: off.frames, durationMs: off.durationMs, fps: off.fps, drawCallsPerFrame: off.drawCallsPerFrame, dcFrozen: off.dcFrozen, attempts: off.attempts, meshes: off.state.meshes, snowMeshes: off.state.snowMeshes, enabled: off.state.enabled, weather: off.state.weather, rawFramesFile: off.rawFramesFile, load: off.load },
      on: { frames: on.frames, durationMs: on.durationMs, fps: on.fps, drawCallsPerFrame: on.drawCallsPerFrame, dcFrozen: on.dcFrozen, attempts: on.attempts, meshes: on.state.meshes, snowMeshes: on.state.snowMeshes, enabled: on.state.enabled, weather: on.state.weather, rawFramesFile: on.rawFramesFile, load: on.load, visibility: on.visibility },
      deltaP50, sampleValid, withinCap, fpsValid, fpsStrictOk, fpsObserved, fpsOk,
      note: !sampleValid ? `invalid sample: frames off=${off.frames} on=${on.frames} (min ${off.minFrames})` : !fpsValid ? "fps reading load-contaminated (≥70%); observed no regression, strict low-load gate pending" : "",
    });
    console.log(`[wp7-budget] ${name}: off p50=${off.drawCallsPerFrame.p50} on p50=${on.drawCallsPerFrame.p50} delta=${deltaP50} snowMeshes=${off.state.snowMeshes}/${on.state.snowMeshes} fps=${off.fps}/${on.fps} load=${loadOff}/${loadOn} valid=${sampleValid} fpsValid=${fpsValid}`);
  }
  report.budget = { sampleMs: GATES.sampleMs, cap: GATES.drawCallDeltaMax, rows: budgetRows, errors: budgetErrors, strictFpsValid: budgetRows.every((r) => r.fpsValid) };
  checks.budgetWithinCap = budgetRows.every((r) => r.withinCap);
  checks.lowTierFpsNoRegression = budgetRows.every((r) => r.fpsOk === true);
  checks.noErrorsBudget = budgetErrors.length === 0;
  checks.logicWithinBudget = report.logic.withinBudget;
  checks.buildGzipWithinCap = !build.exists || build.gzipLevel6Bytes <= GATES.gzipCapBytes;
  checks.buildWithinWp7Budget = !buildDelta || buildDelta.withinWp7Budget;
} catch (e) {
  report.error = String(e?.stack ?? e?.message ?? e);
} finally {
  report.pageErrors = [
    ...(report.functional?.errorsA ?? []),
    ...(report.flagOff?.errors ?? []),
    ...(report.lowTier?.errors ?? []),
    ...(report.budget?.errors ?? []),
  ];
  report.machineLoad.after = readLoad();
  const functionalKeys = ["flagOnAtBoot", "clearBaseline", "pineFog", "pineWindupReadable", "summitSnow", "summitWindupReadable", "runtimeOff", "noErrorsA"];
  const flagKeys = ["flagOffDefault", "runtimeToggle", "noErrorsB", "lowTierSnow", "noErrorsLow"];
  const budgetKeys = ["budgetWithinCap", "lowTierFpsNoRegression", "noErrorsBudget", "logicWithinBudget", "buildGzipWithinCap", "buildWithinWp7Budget"];
  const allKeys = [...functionalKeys, ...flagKeys, ...budgetKeys];
  report.verdict.failed = allKeys.filter((k) => checks[k] !== true);
  report.verdict.ok = !report.error && report.pageErrors.length === 0 && report.verdict.failed.length === 0;
  const jsonPath = `${outDir}/mountain-weather-report.json`;
  writeFileSync(jsonPath, JSON.stringify(report, null, 2), "utf8");
  console.log(`[wp7] report: ${jsonPath}`);
  console.log(`[wp7] verdict: ${JSON.stringify(report.verdict)}`);
  console.log(`[wp7] build: raw=${build.rawBytes} gzip6=${build.gzipLevel6Bytes} sha256=${build.sha256?.slice(0, 12)} deltaGzip=${buildDelta?.gzipLevel6Bytes} logicBytes=${report.logic.totalRawBytes}`);
  if (report.error) console.log(`[wp7] error: ${report.error}`);
  if (report.pageErrors.length) console.log(`[wp7] pageErrors: ${JSON.stringify(report.pageErrors)}`);
  await browser.close();
  if (!report.verdict.ok) process.exitCode = 1;
}
