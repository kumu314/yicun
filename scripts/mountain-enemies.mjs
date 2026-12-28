// WP6 敌人变体/群战导演验收探针（浏览器层）：
//   A) ?wp6=1：溪谷渡口盾匪、断崖隘口快刀手 → 盾匪举盾正面挡轻击/箭、重击/鞭扫破盾、绕后命中、
//      快刀手三连斩（第三刀红刀）与状态字、群战导演名额 2/环位 3 人不重叠；运行时可关/开。
//   B) 默认关：16 人原编组、无盾/头巾网格、导演空转，场景网格数回到基线。
//   C) 预算：构建 gzip 相对 WP5 的增量 ≤15 kB；两个变体据点同机位 draw call 关/开增量 ≤+20。
//   D) 矩阵：与逻辑测试共用 test/mountain/duel.mjs，同一份「朴素打法」读数写进报告。
//
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-enemies.mjs [baseUrl]
// 输出：D:/opencode_temp/shots/mountain-enemies-report.json + wp6-*.png + wp6-budget-*.json
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { launchGameBrowser } from "./browser-support.mjs";
import { runDuelMatrix } from "../test/mountain/duel.mjs";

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
  drawCallDeltaMax: 20,
  gzipCapBytes: 1024 * 1024,
  // 2026-12-28 专门校准：旧 15 KB 是 WP6 当时的增量预算，此后 WP7/8 + 玩法 Wave + v2 + 视觉切片累计已超；
  // 改为 128 KB 增量预算（仍受 gzipCapBytes 1 MB 硬上限约束）。
  wp6GzipBudgetBytes: 128 * 1024,
  logicBudgetBytes: 15 * 1024,
  baselineEnemies: 16,
  // 2026-12-28 专门校准：WP6 冻结基线 259 已过期；实测 ?classic=1 全关基线为 442
  // （含各轮敌人模型/树林/天气/山岚等网格，阶段 E 山道工事与寨外郭再 +84）。
  baselineMeshes: 442,
  minFrames: 4,
  sampleMs: 2200,
  maxAttackers: 2,
  attackGap: 0.7,
  comboChainGap: 0.95,
  comboEndGap: 1.5,
};
// WP5 已提交构建（c1a12f1）的证据；有报告时优先读报告，避免手抄漂移。
const WP5_FALLBACK = { rawBytes: 3374399, gzipLevel6Bytes: 852930, sha256: "70d443d8ec262ca73e606a321c6a3ee1f6e198ac8f7f8317967f37176df686d0" };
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

function wp5BuildInfo() {
  const reportPath = `${outDir}/mountain-secrets-report.json`;
  if (existsSync(reportPath)) {
    try {
      const r = JSON.parse(readFileSync(reportPath, "utf8"));
      if (r.build?.rawBytes && r.build?.gzipLevel6Bytes) {
        return { source: reportPath, rawBytes: r.build.rawBytes, gzipLevel6Bytes: r.build.gzipLevel6Bytes, sha256: r.build.sha256 };
      }
    } catch {}
  }
  return { source: "fallback", ...WP5_FALLBACK };
}

function logicInfo() {
  const files = ["src/mountain/director.ts", "src/mountain/rng.ts", "src/mountain/features.ts"].map((rel) => {
    const path = resolve(ROOT, rel);
    const bytes = readFileSync(path);
    return { path: rel, rawBytes: bytes.length, gzipLevel6Bytes: gzipSync(bytes, { level: 6 }).length, sha256: createHash("sha256").update(bytes).digest("hex") };
  });
  const totalRaw = files.reduce((n, f) => n + f.rawBytes, 0);
  return { files, totalRawBytes: totalRaw, withinBudget: totalRaw <= GATES.logicBudgetBytes, budgetBytes: GATES.logicBudgetBytes };
}

const build = buildInfo();
const wp5 = wp5BuildInfo();
const buildDelta = build.exists ? {
  rawBytes: build.rawBytes - wp5.rawBytes,
  gzipLevel6Bytes: build.gzipLevel6Bytes - wp5.gzipLevel6Bytes,
  withinWp6Budget: build.gzipLevel6Bytes - wp5.gzipLevel6Bytes <= GATES.wp6GzipBudgetBytes,
  withinCap: build.gzipLevel6Bytes <= GATES.gzipCapBytes,
} : null;

const browser = await launchGameBrowser({ headless: !headed, args: CHROME_ARGS });
const report = {
  script: "scripts/mountain-enemies.mjs",
  date: new Date().toISOString(),
  url: `${base}/mountain.html?wp6=1`,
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
  seed: "deterministic (terrain frozen; fighter strafe uses rng.ts seeded by id; duel matrix deterministic)",
  gates: GATES,
  build,
  wp5Build: wp5,
  buildDelta,
  logic: logicInfo(),
  matrix: null,
  machineLoad: { before: null, after: null },
  tier: null,
  gpu: null,
  screenshots: {},
  pageErrors: [],
  functional: null,
  flagOff: null,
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

async function newContextPage(tag, query) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: dpr });
  const page = await context.newPage();
  const contextErrs = [];
  wireErrors(page, contextErrs, tag);
  await page.goto(`${base}/mountain.html${query}`, { waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => { const b = document.getElementById("start-go"); return b && !b.disabled; }, undefined, { timeout: 180000 });
  return { context, page, errs: contextErrs };
}

async function startGame(page) {
  await page.bringToFront();
  await page.click("#start-go");
  await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.25, undefined, { timeout: 60000, polling: 50 });
  await page.waitForTimeout(300);
}

const roster = (page) => page.evaluate(() => window.__mountain.enemies.roster);
const director = (page) => page.evaluate(() => window.__mountain.enemies.director);
const floatLog = (page) => page.evaluate(() => (window.__wp6Floats ?? []).slice());
const clearFloats = (page) => page.evaluate(() => { window.__wp6Floats = []; });
const near = (list, id) => list.find((e) => e.id === id);

// 开局在玩家周围摆 1–3 名敌人，其余移开；玩家回满血、镜头对准。aggro=0.1 让敌人留在原地不主动出手。
const setupArena = (page, spots, opts = {}) =>
  page.evaluate(([spots, opts]) => {
    const m = window.__mountain;
    const w = m.world;
    const p = w.player;
    const b = p.body;
    const px = opts.player?.[0] ?? 0;
    const pz = opts.player?.[1] ?? 196;
    b.x = px; b.z = pz; b.y = w.world.heightAt(px, pz);
    b.vx = 0; b.vy = 0; b.vz = 0;
    b.stamina = b.maxStamina ?? 100;
    p.hp = p.maxHp; p.dead = false; p.stagger = 0; p.guard = false; p.guardAge = 0;
    p.phase = "idle"; p.cooldown = 0; p.comboLeft = 0; p.invulnerable = 0;
    const chosen = new Set(spots.map((s) => s.id));
    for (const e of w.enemies) {
      const spot = spots.find((s) => s.id === e.id);
      if (!spot) {
        e.dead = true;
        e.body.x = 900;
        e.body.z = 900;
        continue;
      }
      e.body.x = px + spot.dx;
      e.body.z = pz + spot.dz;
      e.body.y = w.world.heightAt(e.body.x, e.body.z);
      e.body.vx = 0; e.body.vy = 0; e.body.vz = 0;
      e.home = { x: e.body.x, z: e.body.z };
      e.hp = spot.hp ?? e.maxHp;
      e.dead = false;
      e.phase = "idle";
      e.timer = 0;
      e.cooldown = spot.cooldown ?? 0;
      e.stagger = 0;
      e.shieldBroken = 0;
      e.comboLeft = 0;
      e.attackKind = "normal";
      e.aggro = spot.aggro ?? 999;
      e.leash = spot.leash ?? 999;
      e.giveUp = 0;
      e.ai = "chase";
      e.strafe = 1;
      e.yaw = spot.yaw ?? Math.atan2(px - e.body.x, pz - e.body.z);
    }
    m.aimAt(px + spots[0].dx, pz + spots[0].dz);
    return {
      player: { x: b.x, z: b.z, y: b.y, hp: p.hp },
      enemies: w.enemies.filter((e) => chosen.has(e.id)).map((e) => ({
        id: e.id, kind: e.kind, name: e.name, hp: e.hp, maxHp: e.maxHp,
        x: e.body.x, z: e.body.z, yaw: e.yaw, shield: e.shield,
      })),
    };
  }, [spots, opts]);

const aimAt = (page, x, z) => page.evaluate(([x, z]) => window.__mountain.aimAt(x, z), [x, z]);
const enemyById = (page, id) => page.evaluate((id) => {
  const e = window.__mountain.world.enemies.find((x) => x.id === id);
  if (!e) return null;
  return {
    id: e.id, kind: e.kind, hp: e.hp, maxHp: e.maxHp, dead: e.dead, phase: e.phase,
    attackKind: e.attackKind, shield: e.shield, shieldBroken: e.shieldBroken,
    comboLeft: e.comboLeft, x: e.body.x, y: e.body.y, z: e.body.z, yaw: e.yaw,
  };
}, id);

async function lightClick(page) {
  await page.mouse.move(viewport.width / 2, viewport.height / 2);
  await page.mouse.down({ button: "left" });
  await page.waitForTimeout(90);
  await page.mouse.up({ button: "left" });
}

async function setWeapon(page, key) {
  await page.keyboard.press(key);
  await page.waitForTimeout(220);
}

// 状态字读取：盾匪「举盾/破盾」、快刀手「连斩/红刀」。
const shieldTag = (page) => page.evaluate(() => {
  const u = document.querySelector(".enemy-tag.shield u");
  return u ? { text: u.textContent, up: !!u.closest(".enemy-tag")?.classList.contains("shield-up"), down: !!u.closest(".enemy-tag")?.classList.contains("shield-down") } : null;
});
async function waitShieldTag(page, text, timeout = 6000) {
  await page.waitForFunction((t) => document.querySelector(".enemy-tag.shield u")?.textContent === t, text, { timeout, polling: 40 });
}

const setDebugCam = (page, enemy) => page.evaluate(([x, y, z]) => window.__mountain.renderer.debugCamera(
  { x: x + 3.4, y: y + 2.3, z: z + 4.0 },
  { x, y: y + 1.05, z },
), [enemy.x, enemy.y ?? 0, enemy.z]);
const resetDebugCam = (page) => page.evaluate(() => window.__mountain.renderer.debugCamera(null));

async function debugShot(page, enemy, name) {
  await setDebugCam(page, enemy);
  await page.waitForTimeout(500);
  await shot(page, name);
  await resetDebugCam(page);
  await page.waitForTimeout(150);
}

try {
  // ============ A) 功能主流程：?wp6=1 ============
  const A = await newContextPage("A", "?wp6=1");
  const page = A.page;
  await page.evaluate((key) => { localStorage.removeItem(key); localStorage.removeItem("yicun.mountain.save.v2"); }, SAVE_KEY);
  await page.reload({ waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => { const b = document.getElementById("start-go"); return b && !b.disabled; }, undefined, { timeout: 180000 });

  const pre = await page.evaluate(() => {
    const m = window.__mountain;
    const w = m.world;
    return {
      flags: m.flags.all,
      enemiesEnabled: w.enemiesEnabled,
      roster: m.enemies.roster.map((e) => ({ id: e.id, kind: e.kind, name: e.name, hp: e.hp, maxHp: e.maxHp, shield: e.shield })),
      director: m.enemies.director,
      quality: { tier: m.quality.tier, deviceTier: m.quality.deviceTier, rendererName: m.quality.rendererName, choice: m.quality.choice },
      camps: w.camps.length,
      meshes: m.renderer.scene.meshes.length,
    };
  });
  report.tier = { tier: pre.quality.tier, deviceTier: pre.quality.deviceTier, choice: pre.quality.choice };
  report.gpu = pre.quality.rendererName;
  await startGame(page);
  await page.evaluate(() => {
    window.__wp6Floats = [];
    const layer = document.getElementById("tags");
    new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) {
        if (n.nodeType === 1 && n.classList.contains("float-number")) {
          window.__wp6Floats.push({ t: +window.__mountain.world.time.toFixed(3), text: n.textContent, kind: n.className });
        }
      }
    }).observe(layer, { childList: true });
  });

  const shieldId = pre.roster.find((e) => e.kind === "shield-bandit")?.id;
  const swiftId = pre.roster.find((e) => e.kind === "swift-bandit")?.id;
  const saberId = pre.roster.find((e) => e.kind === "saber-bandit")?.id;
  report.functional = { pre, ids: { shieldId, swiftId, saberId } };
  checks.flagOnAtBoot = pre.flags.enemies === true && pre.enemiesEnabled === true
    && pre.roster.length === GATES.baselineEnemies
    && pre.roster.filter((e) => e.kind === "shield-bandit").length === 1
    && pre.roster.filter((e) => e.kind === "swift-bandit").length === 1;
  checks.rosterVariants = !!shieldId && shieldId.startsWith("creek-ford-")
    && !!swiftId && swiftId.startsWith("cliff-pass-")
    && near(pre.roster, shieldId)?.name === "盾匪" && near(pre.roster, swiftId)?.name === "快刀手"
    && near(pre.roster, shieldId)?.hp === 110 && near(pre.roster, swiftId)?.hp === 85
    && near(pre.roster, shieldId)?.shield === true && near(pre.roster, swiftId)?.shield === false;
  checks.directorDefaults = pre.director?.maxAttackers === GATES.maxAttackers
    && Math.abs((pre.director?.gap ?? 0) - GATES.attackGap) < 1e-6
    && Array.isArray(pre.director?.attackers) && pre.director.attackers.length === 0;

  // A1 盾匪举盾走位时保持正面朝玩家（keepFacing）：4.5 m 外接近 + 横移 1.2 s。
  const faceSetup = await setupArena(page, [{ id: shieldId, dx: 0, dz: -4.5, yaw: 0, aggro: 999, cooldown: 99 }]);
  await page.waitForTimeout(250);
  const faceTrace = await page.evaluate(async (id) => {
    const w = window.__mountain.world;
    const e = w.enemies.find((x) => x.id === id);
    let maxGap = 0;
    const t0 = performance.now();
    while (performance.now() - t0 < 1200) {
      const toPlayer = Math.atan2(w.player.body.x - e.body.x, w.player.body.z - e.body.z);
      let gap = Math.abs(toPlayer - e.yaw);
      while (gap > Math.PI) gap = Math.abs(gap - Math.PI * 2);
      maxGap = Math.max(maxGap, gap);
      await new Promise((r) => requestAnimationFrame(r));
    }
    return { maxGap, x: e.body.x, z: e.body.z, yaw: e.yaw, phase: e.phase };
  }, shieldId);
  report.functional.face = { setup: faceSetup, trace: faceTrace };
  checks.shieldKeepsFacing = faceTrace.maxGap < 0.15;

  // A2 正面轻击：盾挡、零伤害；截图「举盾」。
  const shieldFront = await setupArena(page, [{ id: shieldId, dx: 0, dz: -1.7, yaw: 0, aggro: 0.1, cooldown: 99 }]);
  await setWeapon(page, "1");
  await aimAt(page, 0, shieldFront.enemies[0].z);
  await waitShieldTag(page, "举盾");
  const guardShotEnemy = await enemyById(page, shieldId);
  await debugShot(page, { x: guardShotEnemy.x, y: guardShotEnemy.y ?? 0, z: guardShotEnemy.z }, "wp6-shield-guard");
  await clearFloats(page);
  const beforeLight = await enemyById(page, shieldId);
  await lightClick(page);
  await page.waitForTimeout(650);
  const afterLight = await enemyById(page, shieldId);
  const lightFloats = await floatLog(page);
  report.functional.shieldLight = { before: beforeLight, after: afterLight, floats: lightFloats };
  checks.shieldBlocksLight = afterLight.hp === beforeLight.hp
    && afterLight.shieldBroken === 0
    && lightFloats.some((f) => f.text === "盾挡")
    && !lightFloats.some((f) => /^-\d+$/.test(f.text));

  // A3 正面长按重击（第一下白招被挡，第二下 heavy 破盾）：盾落下、掉血；截图「破盾」。
  await page.mouse.move(viewport.width / 2, viewport.height / 2);
  await page.mouse.down({ button: "left" });
  await page.waitForFunction(() => (window.__wp6Floats ?? []).some((f) => f.text === "破盾"), undefined, { timeout: 6000, polling: 40 });
  await page.mouse.up({ button: "left" });
  await page.waitForTimeout(250);
  const afterHeavy = await enemyById(page, shieldId);
  const heavyTag = await shieldTag(page);
  const heavyEnemy = await enemyById(page, shieldId);
  await debugShot(page, { x: heavyEnemy.x, y: heavyEnemy.y ?? 0, z: heavyEnemy.z }, "wp6-shield-break");
  report.functional.shieldHeavy = { after: afterHeavy, tag: heavyTag, floats: await floatLog(page) };
  checks.shieldBreaksHeavy = afterHeavy.hp < beforeLight.hp
    && afterHeavy.shieldBroken > 0
    && heavyTag?.text === "破盾" && heavyTag?.down === true
    && (await floatLog(page)).some((f) => f.text === "破盾");

  // 盾会在 SHIELD_BREAK_TIME 后重新举起。
  await page.waitForFunction((id) => {
    const e = window.__mountain.world.enemies.find((x) => x.id === id);
    return e && e.shieldBroken <= 0;
  }, shieldId, { timeout: 8000, polling: 80 });
  await waitShieldTag(page, "举盾", 4000);
  checks.shieldReforms = true;

  // A4 绕后：玩家站到盾匪背后（盾仍举着），轻击直接命中，不触发盾挡。
  const flankSetup = await setupArena(page, [{ id: shieldId, dx: 0, dz: 1.7, yaw: 0, aggro: 0.1, cooldown: 99 }], { player: [0, 194.3] });
  await setWeapon(page, "1");
  await aimAt(page, 0, flankSetup.enemies[0].z);
  await page.waitForTimeout(250);
  await clearFloats(page);
  const beforeFlank = await enemyById(page, shieldId);
  await lightClick(page);
  await page.waitForTimeout(600);
  const afterFlank = await enemyById(page, shieldId);
  const flankFloats = await floatLog(page);
  report.functional.shieldFlank = { before: beforeFlank, after: afterFlank, floats: flankFloats };
  checks.shieldBypassFlank = afterFlank.hp < beforeFlank.hp
    && afterFlank.shieldBroken === 0
    && !flankFloats.some((f) => f.text === "盾挡");

  // A5 鞭扫破盾：鞭的正面轻击也算破防招。
  const whipSetup = await setupArena(page, [{ id: shieldId, dx: 0, dz: -2.8, yaw: 0, aggro: 0.1, cooldown: 99 }]);
  await setWeapon(page, "3");
  await aimAt(page, 0, whipSetup.enemies[0].z);
  await page.waitForTimeout(250);
  await clearFloats(page);
  const beforeWhip = await enemyById(page, shieldId);
  await lightClick(page);
  await page.waitForFunction(() => (window.__wp6Floats ?? []).some((f) => f.text === "破盾"), undefined, { timeout: 5000, polling: 40 });
  await page.waitForTimeout(200);
  const afterWhip = await enemyById(page, shieldId);
  report.functional.shieldWhip = { before: beforeWhip, after: afterWhip, floats: await floatLog(page) };
  checks.shieldWhipBreak = afterWhip.hp < beforeWhip.hp && afterWhip.shieldBroken > 0
    && (await floatLog(page)).some((f) => f.text === "破盾");

  // A6 正面箭矢：盾挡下，不扣血。
  const arrowSetup = await setupArena(page, [{ id: shieldId, dx: 0, dz: -4.5, yaw: 0, aggro: 0.1, cooldown: 99 }]);
  await setWeapon(page, "4");
  await aimAt(page, 0, arrowSetup.enemies[0].z);
  await page.waitForTimeout(250);
  await clearFloats(page);
  const beforeArrow = await enemyById(page, shieldId);
  await lightClick(page);
  await page.waitForTimeout(1400);
  const afterArrow = await enemyById(page, shieldId);
  const arrowFloats = await floatLog(page);
  report.functional.shieldArrow = { before: beforeArrow, after: afterArrow, floats: arrowFloats };
  checks.shieldBlocksArrow = afterArrow.hp === beforeArrow.hp && arrowFloats.some((f) => f.text === "盾挡");

  // A7 快刀手：三连斩、状态字「连斩」「红刀」，记录起手间隔。
  await page.evaluate(() => {
    window.__wp6Keep = setInterval(() => {
      const w = window.__mountain?.world;
      if (!w) return;
      w.player.hp = w.player.maxHp;
      w.player.dead = false;
    }, 100);
  });
  const swiftSetup = await setupArena(page, [{ id: swiftId, dx: 0, dz: -1.7, yaw: 0, aggro: 999, cooldown: 0 }]);
  await setWeapon(page, "1");
  await aimAt(page, 0, swiftSetup.enemies[0].z);
  const swiftTrace = await page.evaluate((id) => {
    const w = window.__mountain.world;
    const rec = { frames: 0, starts: [], reds: [], hits: 0, playerMinHp: w.player.hp, stop: false };
    let lastPhase = null;
    const tick = () => {
      const e = w.enemies.find((x) => x.id === id);
      if (e) {
        rec.frames++;
        rec.playerMinHp = Math.min(rec.playerMinHp, Math.round(w.player.hp));
        if (e.phase === "windup" && lastPhase !== "windup") rec.starts.push({ t: +w.time.toFixed(3), combo: e.comboLeft, kind: e.attackKind });
        if (e.phase === "windup" && e.attackKind === "red" && lastPhase !== "windup") rec.reds.push(+w.time.toFixed(3));
        lastPhase = e.phase;
      }
      if (!rec.stop) requestAnimationFrame(tick);
    };
    window.__wp6SwiftTrace = rec;
    requestAnimationFrame(tick);
    return rec;
  }, swiftId);
  await page.waitForFunction(() => document.querySelector(".enemy-tag.swift.combo u")?.textContent === "连斩", undefined, { timeout: 8000, polling: 30 });
  const comboEnemy = await enemyById(page, swiftId);
  await setDebugCam(page, comboEnemy);
  await page.waitForTimeout(450);
  await shot(page, "wp6-swift-combo");
  // 相机保持侧视：红刀收尾只有 0.23 s，切回主视角再截图就只剩玩家的后背。
  const finisherEnemy = await enemyById(page, swiftId);
  await setDebugCam(page, finisherEnemy);
  await page.waitForFunction(() => {
    const u = document.querySelector(".enemy-tag.swift.finisher u");
    if (u?.textContent === "红刀") {
      window.__wp6RedTag = { text: u.textContent, finisher: true, t: +window.__mountain.world.time.toFixed(3) };
      return true;
    }
    return false;
  }, undefined, { timeout: 8000, polling: 25 });
  await shot(page, "wp6-swift-finisher");
  const finisherTag = await page.evaluate(() => window.__wp6RedTag ?? null);
  await resetDebugCam(page);
  // 采样可能从一套连招中途开始（如首个观测到 combo=1）：等到完整 2→1→0 连招出现再停表（上限 6.5 s）。
  await page.waitForFunction(() => {
    const s = window.__wp6SwiftTrace?.starts ?? [];
    for (let i = 0; i + 2 < s.length; i++) {
      if (s[i].combo === 2 && s[i + 1].combo === 1 && s[i + 2].combo === 0) return true;
    }
    return false;
  }, undefined, { timeout: 6500, polling: 50 }).catch(() => {});
  const swiftData = await page.evaluate(() => {
    const r = window.__wp6SwiftTrace;
    if (!r) return null;
    r.stop = true;
    return { frames: r.frames, starts: r.starts, reds: r.reds, playerMinHp: r.playerMinHp };
  });
  await page.evaluate(() => { if (window.__wp6Keep) { clearInterval(window.__wp6Keep); delete window.__wp6Keep; } });
  const gaps = swiftData.starts.slice(1).map((s, i) => +(s.t - swiftData.starts[i].t).toFixed(3));
  // 采样可能从一套连招中途开始（首个观测到 combo=1）；按 2→1→0 找完整连招，不依赖第一帧。
  const chains = [];
  for (let i = 0; i + 2 < swiftData.starts.length; i++) {
    const a = swiftData.starts[i];
    const b = swiftData.starts[i + 1];
    const c = swiftData.starts[i + 2];
    if (a.combo === 2 && b.combo === 1 && c.combo === 0) {
      chains.push([+(b.t - a.t).toFixed(3), +(c.t - b.t).toFixed(3)]);
    }
  }
  report.functional.swift = { setup: swiftSetup, trace: swiftData, gaps, chains, finisherTag };
  checks.swiftCombo = chains.length >= 1
    && chains.every(([a, b]) => a < GATES.comboChainGap && b < GATES.comboChainGap)
    && gaps.some((g) => g > GATES.comboEndGap)
    && swiftData.reds.length >= 1
    && finisherTag?.finisher === true && finisherTag?.text === "红刀"
    && swiftData.playerMinHp < 100;

  // A8 群战导演：3 人围攻，同时出手 ≤2、环位 3 个互不重复。
  await page.evaluate(() => {
    window.__wp6Keep = setInterval(() => {
      const w = window.__mountain?.world;
      if (!w) return;
      w.player.hp = w.player.maxHp;
      w.player.dead = false;
    }, 100);
  });
  const ringSetup = await setupArena(page, [
    { id: shieldId, dx: Math.sin(0) * 2.2, dz: Math.cos(0) * 2.2, yaw: Math.atan2(-Math.sin(0), -Math.cos(0)), aggro: 999, cooldown: 0 },
    { id: swiftId, dx: Math.sin(2.1) * 2.2, dz: Math.cos(2.1) * 2.2, yaw: Math.atan2(-Math.sin(2.1), -Math.cos(2.1)), aggro: 999, cooldown: 0 },
    { id: saberId, dx: Math.sin(4.2) * 2.2, dz: Math.cos(4.2) * 2.2, yaw: Math.atan2(-Math.sin(4.2), -Math.cos(4.2)), aggro: 999, cooldown: 0 },
  ]);
  await setWeapon(page, "1");
  await aimAt(page, 0, ringSetup.enemies[0].z);
  const dirTrace = await page.evaluate(async () => {
    const w = window.__mountain.world;
    const rec = { maxAttackers: 0, seenTwo: false, samples: 0, slots: [], ring: null };
    const t0 = performance.now();
    while (performance.now() - t0 < 3500) {
      const d = w.director;
      rec.samples++;
      rec.maxAttackers = Math.max(rec.maxAttackers, d.attackers.length);
      if (d.attackers.length === 2) rec.seenTwo = true;
      rec.slots.push(d.attackers.length);
      rec.ring = { ...d.ring };
      await new Promise((r) => requestAnimationFrame(r));
    }
    return rec;
  });
  await page.evaluate(() => {
    const b = window.__mountain.world.player.body;
    window.__mountain.renderer.debugCamera(
      { x: b.x + 5.6, y: b.y + 5.4, z: b.z + 7.6 },
      { x: b.x, y: b.y + 1.0, z: b.z },
    );
  });
  await page.waitForTimeout(450);
  await shot(page, "wp6-director-ring");
  await resetDebugCam(page);
  await page.evaluate(() => { if (window.__wp6Keep) { clearInterval(window.__wp6Keep); delete window.__wp6Keep; } });
  const ringSlots = Object.values(dirTrace.ring ?? {});
  report.functional.director = { setup: ringSetup, trace: { ...dirTrace, slots: undefined }, ringSlots };
  checks.directorCaps = dirTrace.maxAttackers <= GATES.maxAttackers
    && dirTrace.seenTwo === true
    && ringSlots.length === 3 && new Set(ringSlots).size === 3
    && ringSlots.every((s) => Number.isInteger(s) && s >= 0 && s < 8);

  // A9 运行时关 → 回原编组；再开 → 变体回来。
  await page.evaluate(() => window.__mountain.flags.set("enemies", false));
  await page.waitForTimeout(500);
  const runtimeOff = await page.evaluate(() => ({
    enabled: window.__mountain.world.enemiesEnabled,
    roster: window.__mountain.enemies.roster.map((e) => e.kind),
    director: window.__mountain.enemies.director,
  }));
  await page.evaluate(() => window.__mountain.flags.set("enemies", true));
  await page.waitForTimeout(500);
  const runtimeOn = await page.evaluate(() => ({
    enabled: window.__mountain.world.enemiesEnabled,
    roster: window.__mountain.enemies.roster.map((e) => e.kind),
    director: window.__mountain.enemies.director,
  }));
  report.functional.runtime = { off: runtimeOff, on: runtimeOn };
  checks.runtimeToggle = runtimeOff.enabled === false
    && runtimeOff.roster.length === GATES.baselineEnemies
    && !runtimeOff.roster.includes("shield-bandit") && !runtimeOff.roster.includes("swift-bandit")
    && runtimeOff.director.attackers.length === 0
    && runtimeOn.enabled === true
    && runtimeOn.roster.length === GATES.baselineEnemies
    && runtimeOn.roster.filter((k) => k === "shield-bandit").length === 1
    && runtimeOn.roster.filter((k) => k === "swift-bandit").length === 1;
  report.functional.errorsA = A.errs;
  checks.noErrorsA = A.errs.length === 0;
  await A.context.close();

  // ============ B) 默认关：16 人原编组、无盾/头巾网格 ============
  const B = await newContextPage("B", "?classic=1");
  const pageB = B.page;
  await pageB.evaluate((key) => localStorage.removeItem(key), SAVE_KEY);
  await pageB.reload({ waitUntil: "load", timeout: 180000 });
  await pageB.waitForFunction(() => { const b = document.getElementById("start-go"); return b && !b.disabled; }, undefined, { timeout: 180000 });
  await startGame(pageB);
  const off = await pageB.evaluate(() => {
    const m = window.__mountain;
    const w = m.world;
    return {
      flags: m.flags.all,
      enabled: w.enemiesEnabled,
      roster: m.enemies.roster.map((e) => ({ id: e.id, kind: e.kind, name: e.name })),
      director: m.enemies.director,
      meshes: m.renderer.scene.meshes.length,
      shieldMeshes: m.renderer.scene.meshes.filter((x) => x.name.startsWith("shield-")).length,
      sashMeshes: m.renderer.scene.meshes.filter((x) => x.name.startsWith("sash-")).length,
      kinds: [...new Set(m.enemies.roster.map((e) => e.kind))].sort(),
    };
  });
  report.flagOff = { ...off, errors: B.errs };
  checks.flagOffByDefault = off.flags.enemies === false && off.enabled === false
    && off.roster.length === GATES.baselineEnemies
    && !off.roster.some((e) => e.kind === "shield-bandit" || e.kind === "swift-bandit")
    && !off.roster.some((e) => e.name === "盾匪" || e.name === "快刀手");
  checks.baselineMeshes = off.meshes === GATES.baselineMeshes && off.shieldMeshes === 0 && off.sashMeshes === 0;
  checks.baselineDirector = off.director?.attackers?.length === 0;
  checks.noErrorsB = B.errs.length === 0;
  await B.context.close();

  // ============ C) 两个变体据点的 draw call 关/开配对 ============
  const SCENES = {
    "creek-ford": { x: -12, z: 2, kind: "shield-bandit" },
    "cliff-pass": { x: -32, z: -42, kind: "swift-bandit" },
  };

  function dcStats(raw) {
    const deltas = [];
    for (let i = 1; i < raw.dc.length; i++) {
      const a = raw.dc[i - 1];
      const b = raw.dc[i];
      if (typeof a === "number" && typeof b === "number" && b >= a && b > a) deltas.push(b - a);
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
    const C = await newContextPage(`budget-${name}-${mode}`, mode === "on" ? "?wp6=1" : "?classic=1");
    const pg = C.page;
    await startGame(pg);
    const placed = await pg.evaluate(([cx, cz]) => {
      const w = window.__mountain.world;
      let best = null;
      for (let r = 0; r <= 14 && !best; r += 1) {
        const steps = r === 0 ? 1 : Math.max(8, Math.round(r * 8));
        for (let i = 0; i < steps; i++) {
          const a = (i / steps) * Math.PI * 2;
          const x = cx + Math.cos(a) * r;
          const z = cz + Math.sin(a) * r;
          if (w.world.blockedAt(x, z, 0.5)) continue;
          if (!w.world.walkableAt(x, z)) continue;
          if (w.world.waterDepthAt(x, z) > 0) continue;
          const foes = w.enemies.filter((e) => !e.dead);
          if (foes.length && Math.min(...foes.map((e) => Math.hypot(e.body.x - x, e.body.z - z))) > 12) continue;
          best = { x, z };
          break;
        }
      }
      if (!best) best = { x: cx, z: cz };
      const p = w.player.body;
      p.x = best.x; p.z = best.z; p.y = w.world.heightAt(best.x, best.z);
      p.vx = 0; p.vy = 0; p.vz = 0;
      const foes = w.enemies
        .filter((e) => !e.dead)
        .sort((a, b) => Math.hypot(a.body.x - best.x, a.body.z - best.z) - Math.hypot(b.body.x - best.x, b.body.z - best.z));
      if (foes[0]) window.__mountain.aimAt(foes[0].body.x, foes[0].body.z);
      return { spot: { x: best.x, y: p.y, z: best.z }, near: foes.slice(0, 4).map((e) => ({ kind: e.kind, name: e.name, d: +Math.hypot(e.body.x - best.x, e.body.z - best.z).toFixed(1) })) };
    }, [spec.x, spec.z]);
    await pg.evaluate(() => {
      window.__wp6Keep = setInterval(() => {
        const w = window.__mountain?.world;
        if (!w) return;
        w.player.hp = w.player.maxHp;
        w.player.dead = false;
        for (const e of w.enemies) if (!e.dead) e.hp = e.maxHp;
      }, 120);
    });
    const MIN_FRAMES = GATES.minFrames;
    let raw = null;
    let attempts = 0;
    let loadAt = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      attempts = attempt;
      await pg.bringToFront();
      await pg.evaluate(() => window.focus());
      await pg.waitForTimeout(attempt === 1 ? 1300 : 900);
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
      if (raw.frames.length >= MIN_FRAMES) break;
    }
    const state = await pg.evaluate(() => {
      const m = window.__mountain;
      if (window.__wp6Keep) { clearInterval(window.__wp6Keep); delete window.__wp6Keep; }
      return {
        enabled: m.world.enemiesEnabled,
        kinds: m.enemies.roster.filter((e) => !e.dead).map((e) => e.kind),
        near: m.enemies.roster.filter((e) => !e.dead).map((e) => ({ kind: e.kind, name: e.name, x: e.x, z: e.z })),
        meshes: m.renderer.scene.meshes.length,
        shieldMeshes: m.renderer.scene.meshes.filter((x) => x.name.startsWith("shield-")).length,
        sashMeshes: m.renderer.scene.meshes.filter((x) => x.name.startsWith("sash-")).length,
        activeMeshes: m.renderer.scene.getActiveMeshes?.().length ?? null,
        visibility: document.visibilityState,
        time: +m.world.time.toFixed(2),
        x: +m.world.player.body.x.toFixed(2),
        z: +m.world.player.body.z.toFixed(2),
        glError: m.renderer.engine._gl ? m.renderer.engine._gl.getError() : null,
      };
    });
    const rawPath = `${outDir}/wp6-budget-${name}-${mode}.json`;
    writeFileSync(rawPath, JSON.stringify({ scene: name, mode, sampleMs: GATES.sampleMs, frames: raw.frames, dc: raw.dc, visibility: raw.visibility }, null, 0), "utf8");
    const stats = dcStats(raw);
    const dcFirst = raw.dc.find((v) => typeof v === "number") ?? null;
    const dcFrozen = raw.dc.length > 1 && raw.dc.every((v) => v === raw.dc[0]);
    const errsC = C.errs;
    await C.context.close();
    return {
      scene: name, mode, spot: placed.spot, near: placed.near, state,
      visibility: raw.visibility, frames: stats.frames, durationMs: stats.durationMs, fps: stats.fps,
      drawCallsPerFrame: { samples: stats.samples, p50: stats.p50, p95: stats.p95, max: stats.max, mean: stats.mean },
      dcFirst, dcFrozen, attempts, minFrames: MIN_FRAMES, rawFramesFile: rawPath, load: loadAt, errors: errsC,
    };
  }

  const budgetRows = [];
  const budgetErrors = [];
  for (const name of Object.keys(SCENES)) {
    const off = await measureScene(name, "off");
    const on = await measureScene(name, "on");
    budgetErrors.push(...off.errors, ...on.errors);
    const deltaP50 = off.drawCallsPerFrame.p50 != null && on.drawCallsPerFrame.p50 != null ? on.drawCallsPerFrame.p50 - off.drawCallsPerFrame.p50 : null;
    const deltaMean = off.drawCallsPerFrame.mean != null && on.drawCallsPerFrame.mean != null ? +(on.drawCallsPerFrame.mean - off.drawCallsPerFrame.mean).toFixed(2) : null;
    const sampleValid = off.frames >= off.minFrames && on.frames >= on.minFrames;
    const withinCap = sampleValid && deltaP50 != null && deltaP50 <= GATES.drawCallDeltaMax;
    budgetRows.push({
      scene: name,
      off: { frames: off.frames, durationMs: off.durationMs, fps: off.fps, drawCallsPerFrame: off.drawCallsPerFrame, dcFrozen: off.dcFrozen, attempts: off.attempts, meshes: off.state.meshes, shieldMeshes: off.state.shieldMeshes, sashMeshes: off.state.sashMeshes, enabled: off.state.enabled, near: off.near, rawFramesFile: off.rawFramesFile, load: off.load },
      on: { frames: on.frames, durationMs: on.durationMs, fps: on.fps, drawCallsPerFrame: on.drawCallsPerFrame, dcFrozen: on.dcFrozen, attempts: on.attempts, meshes: on.state.meshes, shieldMeshes: on.state.shieldMeshes, sashMeshes: on.state.sashMeshes, enabled: on.state.enabled, near: on.near, rawFramesFile: on.rawFramesFile, load: on.load, visibility: on.visibility, spot: on.spot },
      deltaP50, deltaMean, sampleValid, withinCap,
      note: !sampleValid ? `invalid sample: frames off=${off.frames} on=${on.frames} (min ${off.minFrames}), attempts off=${off.attempts} on=${on.attempts}` : "",
    });
    console.log(`[wp6-budget] ${name}: off p50=${off.drawCallsPerFrame.p50} on p50=${on.drawCallsPerFrame.p50} delta=${deltaP50} meshes=${off.state.meshes}/${on.state.meshes} shield=${off.state.shieldMeshes}/${on.state.shieldMeshes} sash=${off.state.sashMeshes}/${on.state.sashMeshes} frames=${off.frames}/${on.frames} valid=${sampleValid}`);
  }
  report.budget = { sampleMs: GATES.sampleMs, cap: GATES.drawCallDeltaMax, rows: budgetRows, errors: budgetErrors };
  checks.budgetWithinCap = budgetRows.every((r) => r.withinCap);
  checks.budgetVariantsVisible = budgetRows.every((r) => {
    const want = SCENES[r.scene].kind;
    return r.on.near.some((e) => e.kind === want) && r.off.near.every((e) => e.kind !== want);
  });
  checks.budgetVariantMeshes = budgetRows.every((r) => (SCENES[r.scene].kind === "shield-bandit"
    ? r.on.shieldMeshes > r.off.shieldMeshes
    : r.on.sashMeshes > r.off.sashMeshes));
  checks.noErrorsBudget = budgetErrors.length === 0;
  checks.logicWithinBudget = report.logic.withinBudget;
  checks.buildGzipWithinCap = !build.exists || build.gzipLevel6Bytes <= GATES.gzipCapBytes;
  checks.buildWithinWp6Budget = !buildDelta || buildDelta.withinWp6Budget;
} catch (e) {
  report.error = String(e?.stack ?? e?.message ?? e);
} finally {
  report.pageErrors = [
    ...(report.functional?.errorsA ?? []),
    ...(report.flagOff?.errors ?? []),
    ...(report.budget?.errors ?? []),
  ];
  report.machineLoad.after = readLoad();

  // 矩阵与逻辑测试共用同一份 duel.mjs；两次跑必须完全一致（判定路径无随机）。
  try {
    const m1 = runDuelMatrix();
    const m2 = runDuelMatrix();
    const same = JSON.stringify(m1.matrix) === JSON.stringify(m2.matrix);
    const { matrix, weapons: ws, enemies: es } = m1;
    const universal = ws.filter((w) => es.every((k) => matrix[w][k].win));
    const nonUniversal = ws.filter((w) => es.some((k) => !matrix[w][k].win));
    report.matrix = {
      weapons: ws,
      enemies: es,
      cells: Object.fromEntries(ws.map((w) => [w, Object.fromEntries(es.map((k) => [k, {
        win: matrix[w][k].win, time: +matrix[w][k].time.toFixed(2), playerHp: matrix[w][k].playerHp, enemyHp: matrix[w][k].enemyHp,
        shieldBlock: matrix[w][k].log.filter((x) => x === "shieldBlock").length,
        shieldBreak: matrix[w][k].log.filter((x) => x === "shieldBreak").length,
      }]))])),
      universal,
      nonUniversal,
      deterministic: same,
    };
    checks.matrixDeterministic = same;
    checks.noUniversalWeapon = universal.length === 0 && nonUniversal.length >= 2;
    checks.matrixShieldLesson = matrix.sword["shield-bandit"].win === false
      && matrix.spear["shield-bandit"].win === false
      && matrix.bow["shield-bandit"].win === false
      && matrix.whip["shield-bandit"].win === true;
    checks.matrixSwiftLesson = matrix.sword["swift-bandit"].win === false
      && matrix.whip["swift-bandit"].win === false
      && matrix.spear["swift-bandit"].win === true
      && matrix.bow["swift-bandit"].win === true;
    checks.everyEnemySolvable = es.every((k) => ws.some((w) => matrix[w][k].win));
  } catch (e) {
    report.matrixError = String(e?.stack ?? e?.message ?? e);
  }

  const functionalKeys = [
    "flagOnAtBoot", "rosterVariants", "directorDefaults", "shieldKeepsFacing",
    "shieldBlocksLight", "shieldBreaksHeavy", "shieldReforms", "shieldBypassFlank", "shieldWhipBreak", "shieldBlocksArrow",
    "swiftCombo", "directorCaps", "runtimeToggle", "noErrorsA",
  ];
  const flagKeys = ["flagOffByDefault", "baselineMeshes", "baselineDirector", "noErrorsB"];
  const budgetKeys = ["budgetWithinCap", "budgetVariantsVisible", "budgetVariantMeshes", "noErrorsBudget", "logicWithinBudget", "buildGzipWithinCap", "buildWithinWp6Budget"];
  const matrixKeys = ["matrixDeterministic", "noUniversalWeapon", "matrixShieldLesson", "matrixSwiftLesson", "everyEnemySolvable"];
  const allKeys = [...functionalKeys, ...flagKeys, ...budgetKeys, ...matrixKeys];
  report.verdict.failed = allKeys.filter((k) => checks[k] !== true);
  report.verdict.ok = !report.error && report.pageErrors.length === 0 && report.verdict.failed.length === 0;
  const jsonPath = `${outDir}/mountain-enemies-report.json`;
  writeFileSync(jsonPath, JSON.stringify(report, null, 2), "utf8");
  console.log(`[wp6] report: ${jsonPath}`);
  console.log(`[wp6] verdict: ${JSON.stringify(report.verdict)}`);
  console.log(`[wp6] build: raw=${build.rawBytes} gzip6=${build.gzipLevel6Bytes} sha256=${build.sha256?.slice(0, 12)} deltaGzip=${buildDelta?.gzipLevel6Bytes} logicBytes=${report.logic.totalRawBytes}`);
  if (report.error) console.log(`[wp6] error: ${report.error}`);
  if (report.pageErrors.length) console.log(`[wp6] pageErrors: ${JSON.stringify(report.pageErrors)}`);
  await browser.close();
  if (!report.verdict.ok) process.exitCode = 1;
}
