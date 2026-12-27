// WP5 隐藏点/神龛验收探针（浏览器层）：
//   A) 功能：?wp5=1 开启 → 80 m 线索启用规则 → 遗物线索（盘旋鸟群）截图 → 到达发现/遗物卡/入档
//      → 神龛（直烟柱线索截图）进圈回气/存档/一次性升级（血/体力/箭袋，含 1/2/3 键不切兵器）
//      → 刷新后状态与加成保留、不重复触发 → 主线状态（路引/结局）不被隐藏点推动。
//   B) 开关默认关：不建节点、不触发、箭袋行隐藏；运行时可开/关（__mountain.flags.set）。
//   C) 性能预算：四个基准场景各跑 开关关 / 开关开 两次，逐帧 draw call 增量 ≤ +20。
//   D) 逻辑体积：secrets.ts + features.ts ≤ 12 kB。
//
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-secrets.mjs [baseUrl]
// 输出：D:/opencode_temp/shots/mountain-secrets-report.json + wp5-*.png + wp5-budget-*.json
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { launchGameBrowser } from "./browser-support.mjs";
import { SECRETS } from "../src/mountain/secrets.ts";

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
  drawCallRangeMeters: 80,
  logicBudgetBytes: 12 * 1024,
  gzipBudgetBytes: 1024 * 1024,
  relicLinesMin: 3,
  relicLinesMax: 5,
  shrines: 3,
  relics: 6,
};
const SAVE_KEY = "yicun.mountain.save.v3";
const RELIC_ID = "relic-stele-foothill";
const SHRINES = ["shrine-foot", "shrine-creek", "shrine-cliff"];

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

function logicInfo() {
  const files = ["src/mountain/secrets.ts", "src/mountain/features.ts"].map((rel) => {
    const path = resolve(ROOT, rel);
    const bytes = readFileSync(path);
    return { path: rel, rawBytes: bytes.length, gzipLevel6Bytes: gzipSync(bytes, { level: 6 }).length, sha256: createHash("sha256").update(bytes).digest("hex") };
  });
  const totalRaw = files.reduce((n, f) => n + f.rawBytes, 0);
  return { files, totalRawBytes: totalRaw, withinBudget: totalRaw <= GATES.logicBudgetBytes, budgetBytes: GATES.logicBudgetBytes };
}

const browser = await launchGameBrowser({ headless: !headed, args: CHROME_ARGS });
const report = {
  script: "scripts/mountain-secrets.mjs",
  date: new Date().toISOString(),
  url: `${base}/mountain.html?wp5=1`,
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
  seed: "deterministic (terrain has no RNG; scatter/props use fixed integer PRNG; no Math.random in judgment paths)",
  gates: GATES,
  build: buildInfo(),
  logic: logicInfo(),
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

const tp = (page, x, z, extra = {}) =>
  page.evaluate(([x, z, extra]) => {
    const m = window.__mountain;
    const w = m.world;
    const p = w.player.body;
    p.x = x; p.z = z; p.y = w.world.heightAt(x, z);
    p.vx = 0; p.vy = 0; p.vz = 0;
    if (extra.hp != null) { w.player.hp = extra.hp; p.hp = extra.hp; }
    if (extra.stamina != null) p.stamina = extra.stamina;
    w.player.dead = false;
  }, [x, z, extra]);

const secretList = (page) => page.evaluate(() => window.__mountain.secrets.list);
const rendererSecrets = (page) => page.evaluate(() => window.__mountain.renderer.secrets());

try {
  // ============ A) 功能主流程：?wp5=1 ============
  const A = await newContextPage("A", "?wp5=1");
  const page = A.page;
  await page.evaluate((key) => { localStorage.removeItem(key); localStorage.removeItem("yicun.mountain.save.v2"); }, SAVE_KEY);
  await page.reload({ waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => { const b = document.getElementById("start-go"); return b && !b.disabled; }, undefined, { timeout: 180000 });

  const pre = await page.evaluate(() => {
    const m = window.__mountain;
    const w = m.world;
    return {
      flags: m.flags.all,
      secretsEnabled: w.secretsEnabled,
      quiverRowHidden: document.getElementById("quiver-row").hidden,
      quiverRowDisplay: getComputedStyle(document.getElementById("quiver-row")).display,
      quiverCap: w.quiver.cap,
      quiverCount: w.quiver.count,
      fragments: w.fragments.length,
      ending: w.ending,
      camps: w.camps.length,
      enemies: w.enemies.length,
      checkpoint: { ...w.checkpoint },
      quality: { tier: m.quality.tier, deviceTier: m.quality.deviceTier, rendererName: m.quality.rendererName, choice: m.quality.choice },
      list: m.secrets.list.length,
    };
  });
  report.tier = { tier: pre.quality.tier, deviceTier: pre.quality.deviceTier, choice: pre.quality.choice };
  report.gpu = pre.quality.rendererName;
  await startGame(page);

  // A1 开局：80 m 内的线索节点启用，80 m 外禁用
  const clueAtStart = await rendererSecrets(page);
  const rangeOk = clueAtStart.length === 9 && clueAtStart.every((n) =>
    n.dist <= GATES.drawCallRangeMeters ? n.propEnabled && n.clueEnabled : !n.propEnabled && !n.clueEnabled);
  const enabledAtStart = clueAtStart.filter((n) => n.propEnabled).map((n) => n.id).sort();
  checks.flagOnAtBoot = pre.flags.secrets === true && pre.secretsEnabled === true && pre.quiverRowHidden === false && pre.quiverRowDisplay !== "none";
  checks.clueRange80mAtStart = rangeOk;
  checks.eightNearAndBeyond = enabledAtStart.join(",") === "relic-stele-foothill,shrine-foot";
  checks.mainlineUntouchedAtStart = pre.fragments === 0 && pre.ending === null && pre.camps === 6 && pre.list === 9;

  const list0 = await secretList(page);
  const relic = list0.find((s) => s.id === RELIC_ID);
  const shrineFoot = list0.find((s) => s.id === "shrine-foot");
  const shrineCreek = list0.find((s) => s.id === "shrine-creek");
  const shrineCliff = list0.find((s) => s.id === "shrine-cliff");
  report.functional = { pre, clueAtStart, enabledAtStart };

  // A2 遗物线索（盘旋鸟群）截图：站在发现半径外，用调试镜头看向遗物与上空鸟群
  await tp(page, relic.x - 6, relic.z + 10);
  await page.evaluate(([x, y, z]) => window.__mountain.renderer.debugCamera({ x: x + 10, y: y + 5.5, z: z + 16 }, { x, y: y + 8.5, z }), [relic.x, relic.y, relic.z]);
  await page.waitForTimeout(700);
  const clueBirds = (await rendererSecrets(page)).find((n) => n.id === RELIC_ID);
  await shot(page, "wp5-clue-birds");
  checks.relicClueVisible = clueBirds.propEnabled && clueBirds.clueEnabled && clueBirds.discovered === false;

  // A3 神龛线索（直烟柱）截图：站在神龛半径外 80 m 内
  await tp(page, shrineFoot.x - 10, shrineFoot.z + 12);
  await page.evaluate(([x, y, z]) => window.__mountain.renderer.debugCamera({ x: x + 16, y: y + 9, z: z + 24 }, { x, y: y + 15, z }), [shrineFoot.x, shrineFoot.y, shrineFoot.z]);
  await page.waitForTimeout(700);
  const clueSmoke = (await rendererSecrets(page)).find((n) => n.id === "shrine-foot");
  const shrineBefore = await page.evaluate(() => ({ shrine: { ...window.__mountain.world.shrine }, hp: window.__mountain.world.player.hp }));
  await shot(page, "wp5-clue-shrine");
  checks.shrineClueVisible = clueSmoke.propEnabled && clueSmoke.clueEnabled && shrineFoot.clue === "smoke-column";
  checks.shrineClueOutsideRadiusNoTrigger = Object.keys(shrineBefore.shrine).length === 0;

  // A4 到达遗物：发现 → 入档 → 遗物卡（冷青、3–5 句）→ 鸟群散去
  await page.evaluate(([x, y, z]) => window.__mountain.renderer.debugCamera({ x: x + 8, y: y + 4.5, z: z + 11 }, { x, y: y + 1.2, z }), [relic.x, relic.y, relic.z]);
  await page.waitForTimeout(250);
  await tp(page, relic.x, relic.z);
  await page.waitForFunction((id) => window.__mountain.world.hidden.includes(id), RELIC_ID, { timeout: 15000, polling: 50 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById("relic-card")).visibility === "visible", undefined, { timeout: 8000, polling: 50 });
  await page.waitForTimeout(450);
  const found = await page.evaluate((id) => {
    const m = window.__mountain;
    const w = m.world;
    const card = document.getElementById("relic-card");
    const raw = JSON.parse(localStorage.getItem("yicun.mountain.save.v3") || "null");
    const node = m.renderer.secrets().find((n) => n.id === id);
    return {
      hidden: w.hidden.slice(),
      notes: w.notes.slice(),
      fragments: w.fragments.slice(),
      ending: w.ending,
      cardShown: card.classList.contains("show"),
      cardAria: card.getAttribute("aria-hidden"),
      cardVisible: getComputedStyle(card).visibility,
      overline: document.getElementById("relic-overline").textContent,
      title: document.getElementById("relic-title").textContent,
      lines: Array.from(document.querySelectorAll("#relic-lines p")).map((p) => p.textContent),
      node,
      saved: raw ? { version: raw.version, hidden: raw.hidden, shrine: raw.shrine, fragments: raw.fragments } : null,
    };
  }, RELIC_ID);
  await shot(page, "wp5-relic-found");
  report.functional.found = found;
  checks.relicDiscovered = found.hidden.length === 1 && found.hidden[0] === RELIC_ID && found.notes.includes(RELIC_ID);
  checks.relicCardShown = found.cardShown && found.cardAria === "false" && found.cardVisible === "visible";
  checks.relicCardContent = found.overline === "遗物 · 石碑" && found.title === "哨卡旧碑" && found.lines.length >= GATES.relicLinesMin && found.lines.length <= GATES.relicLinesMax;
  checks.relicBirdsDispersed = found.node.discovered === true && found.node.clueEnabled === false && found.node.propEnabled === true;
  checks.relicPersistedInSave = !!found.saved && found.saved.version === 3 && found.saved.hidden.includes(RELIC_ID);
  checks.hiddenDoesNotAdvanceMainline = found.fragments.length === 0 && found.ending === null;

  // Esc 合上遗物卡
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);
  const cardAfterEsc = await page.evaluate(() => {
    const card = document.getElementById("relic-card");
    return { shown: card.classList.contains("show"), aria: card.getAttribute("aria-hidden") };
  });
  checks.relicCardEscDismiss = cardAfterEsc.shown === false && cardAfterEsc.aria === "true";
  await page.evaluate(() => window.__mountain.renderer.debugCamera(null));

  // A5 神龛 1（山脚土地龛）：受伤进圈 → 回满气血/体力、检查点前移、待选面板；点「气血 +25」
  await page.evaluate(() => window.__mountain.renderer.debugCamera(null));
  await tp(page, shrineFoot.x, shrineFoot.z, { hp: 30, stamina: 20 });
  await page.waitForFunction(() => window.__mountain.world.shrine["shrine-foot"] === 0, undefined, { timeout: 15000, polling: 50 });
  await page.waitForTimeout(400);
  const atShrine1 = await page.evaluate(() => {
    const m = window.__mountain;
    const w = m.world;
    const panel = document.getElementById("shrine-panel");
    const raw = JSON.parse(localStorage.getItem("yicun.mountain.save.v3") || "null");
    const node = m.renderer.secrets().find((n) => n.id === "shrine-foot");
    return {
      shrine: { ...w.shrine },
      hp: w.player.hp,
      maxHp: w.player.maxHp,
      stamina: w.player.body.stamina,
      maxStamina: w.player.body.maxStamina,
      checkpoint: { ...w.checkpoint },
      panelShown: panel.classList.contains("show"),
      panelAria: panel.getAttribute("aria-hidden"),
      panelVisibility: getComputedStyle(panel).visibility,
      pendingShrine: m.secrets.pendingShrine,
      shrineName: document.getElementById("shrine-name").textContent,
      buttons: Array.from(panel.querySelectorAll("button[data-stat]")).map((b) => ({ stat: b.dataset.stat, text: b.textContent.trim() })),
      node,
      savedShrine: raw?.shrine ?? null,
    };
  });
  await shot(page, "wp5-shrine-panel");
  report.functional.atShrine1 = atShrine1;
  checks.shrineHealAndCheckpoint = atShrine1.hp === atShrine1.maxHp && atShrine1.stamina === atShrine1.maxStamina
    && Math.hypot(atShrine1.checkpoint.x - shrineFoot.x, atShrine1.checkpoint.z - shrineFoot.z) < 0.01
    && atShrine1.savedShrine && atShrine1.savedShrine["shrine-foot"] === 0;
  checks.shrinePanelShown = atShrine1.panelShown && atShrine1.panelAria === "false" && atShrine1.panelVisibility === "visible"
    && atShrine1.pendingShrine === "shrine-foot" && atShrine1.shrineName === "山脚土地龛";
  checks.shrinePanelThreeChoicesNoFifthMove = atShrine1.buttons.length === 3
    && atShrine1.buttons.map((b) => b.stat).join(",") === "hp,stamina,quiver"
    && !atShrine1.buttons.some((b) => /招|move|第五/.test(b.text));

  await page.evaluate(() => { document.querySelector('#shrine-panel button[data-stat="hp"]').click(); });
  await page.waitForFunction(() => window.__mountain.world.shrine["shrine-foot"] === 1, undefined, { timeout: 10000, polling: 50 });
  await page.waitForTimeout(300);
  const afterHp = await page.evaluate(() => {
    const m = window.__mountain;
    const w = m.world;
    return {
      shrine: { ...w.shrine },
      maxHp: w.player.maxHp,
      hp: w.player.hp,
      hpBarMax: document.getElementById("hp-bar").max,
      hpBarValue: document.getElementById("hp-bar").value,
      hpText: document.getElementById("hp-text").textContent,
      panelShown: document.getElementById("shrine-panel").classList.contains("show"),
      pendingShrine: m.secrets.pendingShrine,
    };
  });
  report.functional.afterHp = afterHp;
  checks.shrineHpUpgrade = afterHp.shrine["shrine-foot"] === 1 && afterHp.maxHp === 125 && afterHp.hp === 125
    && afterHp.hpBarMax === 125 && afterHp.hpBarValue === 125 && afterHp.hpText === "125"
    && !afterHp.panelShown && afterHp.pendingShrine === null;

  // A6 神龛 2（溪谷石龛）：按键盘 2 选体力（不切兵器）
  const weaponBefore = await page.evaluate(() => window.__mountain.world.weapon);
  await tp(page, shrineCreek.x, shrineCreek.z, { hp: 40 });
  await page.waitForFunction(() => window.__mountain.secrets.pendingShrine === "shrine-creek", undefined, { timeout: 15000, polling: 50 });
  await page.waitForTimeout(200);
  const atShrine2 = await page.evaluate(() => ({
    shrineName: document.getElementById("shrine-name").textContent,
    hp: window.__mountain.world.player.hp,
    maxHp: window.__mountain.world.player.maxHp,
    weapon: window.__mountain.world.weapon,
    panelShown: document.getElementById("shrine-panel").classList.contains("show"),
  }));
  await page.keyboard.press("2");
  await page.waitForFunction(() => window.__mountain.world.shrine["shrine-creek"] === 2, undefined, { timeout: 10000, polling: 50 });
  await page.waitForTimeout(300);
  const afterStamina = await page.evaluate(() => {
    const m = window.__mountain;
    const w = m.world;
    return {
      shrine: { ...w.shrine },
      maxStamina: w.player.body.maxStamina,
      stamina: w.player.body.stamina,
      staminaBarMax: document.getElementById("stamina-bar").max,
      staminaBarValue: document.getElementById("stamina-bar").value,
      weapon: w.weapon,
      panelShown: document.getElementById("shrine-panel").classList.contains("show"),
      pendingShrine: m.secrets.pendingShrine,
    };
  });
  report.functional.atShrine2 = atShrine2;
  report.functional.afterStamina = afterStamina;
  checks.shrineSecondHeals = atShrine2.hp === atShrine2.maxHp && atShrine2.hp === 125 && atShrine2.shrineName === "溪谷石龛" && atShrine2.panelShown;
  checks.shrineStaminaKey2Upgrade = afterStamina.shrine["shrine-creek"] === 2 && afterStamina.maxStamina === 125 && afterStamina.stamina === 125
    && afterStamina.staminaBarMax === 125 && afterStamina.weapon === weaponBefore && atShrine2.weapon === weaponBefore
    && !afterStamina.panelShown && afterStamina.pendingShrine === null;

  // A7 神龛 3（断崖风龛）：点「箭袋 +6」→ 上限 18，HUD 箭袋条 max 18
  await tp(page, shrineCliff.x, shrineCliff.z);
  await page.waitForFunction(() => window.__mountain.secrets.pendingShrine === "shrine-cliff", undefined, { timeout: 15000, polling: 50 });
  await page.waitForTimeout(200);
  await page.evaluate(() => { document.querySelector('#shrine-panel button[data-stat="quiver"]').click(); });
  await page.waitForFunction(() => window.__mountain.world.shrine["shrine-cliff"] === 3, undefined, { timeout: 10000, polling: 50 });
  await page.waitForTimeout(400);
  const afterQuiver = await page.evaluate(() => {
    const m = window.__mountain;
    const w = m.world;
    const raw = JSON.parse(localStorage.getItem("yicun.mountain.save.v3") || "null");
    return {
      shrine: { ...w.shrine },
      quiverCap: w.quiver.cap,
      quiverCount: w.quiver.count,
      quiverBarMax: document.getElementById("quiver-bar").max,
      quiverBarValue: document.getElementById("quiver-bar").value,
      quiverText: document.getElementById("quiver-text").textContent,
      quiverRowHidden: document.getElementById("quiver-row").hidden,
      fragments: w.fragments.slice(),
      ending: w.ending,
      saved: raw ? { version: raw.version, x: raw.x, z: raw.z, hidden: raw.hidden, shrine: raw.shrine } : null,
    };
  });
  report.functional.afterQuiver = afterQuiver;
  checks.shrineQuiverUpgrade = afterQuiver.shrine["shrine-cliff"] === 3 && afterQuiver.quiverCap === 18 && afterQuiver.quiverCount === 18
    && afterQuiver.quiverBarMax === 18 && afterQuiver.quiverText === "18" && afterQuiver.quiverRowHidden === false;
  checks.threeShrinesExclusiveCodes = afterQuiver.shrine["shrine-foot"] === 1 && afterQuiver.shrine["shrine-creek"] === 2 && afterQuiver.shrine["shrine-cliff"] === 3
    && Object.keys(afterQuiver.shrine).length === 3;
  checks.savedAllThree = !!afterQuiver.saved && afterQuiver.saved.version === 3 && afterQuiver.saved.hidden.includes(RELIC_ID)
    && afterQuiver.saved.shrine["shrine-foot"] === 1 && afterQuiver.saved.shrine["shrine-creek"] === 2 && afterQuiver.saved.shrine["shrine-cliff"] === 3;

  // A8 刷新页面（保留 ?wp5=1）：状态/加成保留、不重复弹卡、神龛重进只回气不再待选
  await page.waitForTimeout(300);
  await page.reload({ waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => { const b = document.getElementById("start-go"); return b && !b.disabled; }, undefined, { timeout: 180000 });
  const reloadedPre = await page.evaluate(() => {
    const m = window.__mountain;
    const w = m.world;
    const raw = JSON.parse(localStorage.getItem("yicun.mountain.save.v3") || "null");
    return {
      hidden: w.hidden.slice(),
      shrine: { ...w.shrine },
      maxHp: w.player.maxHp,
      hp: w.player.hp,
      maxStamina: w.player.body.maxStamina,
      quiverCap: w.quiver.cap,
      quiverCount: w.quiver.count,
      checkpoint: { ...w.checkpoint },
      savedPos: raw ? { x: raw.x, z: raw.z } : null,
      secretsEnabled: w.secretsEnabled,
    };
  });
  await startGame(page);
  const reloadedRunning = await page.evaluate(() => {
    const m = window.__mountain;
    const w = m.world;
    return {
      secretsEnabled: w.secretsEnabled,
      hp: w.player.hp,
      maxHp: w.player.maxHp,
      hpBarMax: document.getElementById("hp-bar").max,
      staminaBarMax: document.getElementById("stamina-bar").max,
      quiverBarMax: document.getElementById("quiver-bar").max,
      quiverRowHidden: document.getElementById("quiver-row").hidden,
      pendingShrine: m.secrets.pendingShrine,
      panelShown: document.getElementById("shrine-panel").classList.contains("show"),
      cardShown: document.getElementById("relic-card").classList.contains("show"),
      x: w.player.body.x,
      z: w.player.body.z,
    };
  });
  // 重进已发现的遗物：不再弹卡、不重复入档
  await tp(page, relic.x, relic.z);
  await page.waitForTimeout(700);
  const revisitRelic = await page.evaluate(() => ({
    hidden: window.__mountain.world.hidden.slice(),
    cardShown: document.getElementById("relic-card").classList.contains("show"),
    node: window.__mountain.renderer.secrets().find((n) => n.id === "relic-stele-foothill"),
  }));
  // 重进已选过的山脚神龛：回气、检查点前移、不再弹待选、编码不变
  await tp(page, shrineFoot.x, shrineFoot.z, { hp: 40, stamina: 30 });
  await page.waitForFunction(([sx, sz, hp]) => window.__mountain.world.player.hp === hp && Math.hypot(window.__mountain.world.player.body.x - sx, window.__mountain.world.player.body.z - sz) < 0.5, [shrineFoot.x, shrineFoot.z, 125], { timeout: 15000, polling: 50 });
  await page.waitForTimeout(400);
  const revisitShrine = await page.evaluate(() => {
    const m = window.__mountain;
    const w = m.world;
    return {
      shrine: { ...w.shrine },
      hp: w.player.hp,
      maxHp: w.player.maxHp,
      stamina: w.player.body.stamina,
      pendingShrine: m.secrets.pendingShrine,
      panelShown: document.getElementById("shrine-panel").classList.contains("show"),
      checkpoint: { ...w.checkpoint },
    };
  });
  report.functional.reload = { reloadedPre, reloadedRunning, revisitRelic, revisitShrine };
  checks.reloadKeepsState = reloadedPre.hidden.includes(RELIC_ID) && reloadedPre.shrine["shrine-foot"] === 1 && reloadedPre.shrine["shrine-creek"] === 2 && reloadedPre.shrine["shrine-cliff"] === 3 && reloadedPre.secretsEnabled === true;
  checks.reloadKeepsBonuses = reloadedPre.maxHp === 125 && reloadedPre.maxStamina === 125 && reloadedPre.quiverCap === 18
    && reloadedPre.quiverCount === 18 && reloadedPre.hp === 125 && reloadedRunning.hpBarMax === 125 && reloadedRunning.staminaBarMax === 125
    && reloadedRunning.quiverBarMax === 18 && reloadedRunning.hp === 125 && reloadedRunning.quiverRowHidden === false;
  checks.reloadNoShrinePanelForSettled = reloadedRunning.pendingShrine === null && reloadedRunning.panelShown === false;
  checks.revisitRelicNoDuplicate = revisitRelic.hidden.length === 1 && revisitRelic.cardShown === false && revisitRelic.node.discovered === true && revisitRelic.node.clueEnabled === false;
  checks.revisitShrineHealsNoPanel = revisitShrine.hp === 125 && revisitShrine.stamina === 125 && revisitShrine.shrine["shrine-foot"] === 1
    && revisitShrine.pendingShrine === null && revisitShrine.panelShown === false
    && Math.hypot(revisitShrine.checkpoint.x - shrineFoot.x, revisitShrine.checkpoint.z - shrineFoot.z) < 0.01;
  report.functional.errorsA = A.errs;
  checks.noErrorsA = A.errs.length === 0;
  await A.context.close();

  // ============ B) 开关默认关 + 运行时开关 ============
  const B = await newContextPage("B", "?classic=1");
  const pageB = B.page;
  await pageB.evaluate((key) => localStorage.removeItem(key), SAVE_KEY);
  await pageB.reload({ waitUntil: "load", timeout: 180000 });
  await pageB.waitForFunction(() => { const b = document.getElementById("start-go"); return b && !b.disabled; }, undefined, { timeout: 180000 });
  const offPre = await pageB.evaluate(() => {
    const m = window.__mountain;
    const w = m.world;
    return {
      flags: m.flags.all,
      secretsEnabled: w.secretsEnabled,
      quiverRowHidden: document.getElementById("quiver-row").hidden,
      quiverRowDisplay: getComputedStyle(document.getElementById("quiver-row")).display,
      quiverCap: w.quiver.cap,
      start: { x: w.player.body.x, z: w.player.body.z },
      checkpoint: { ...w.checkpoint },
    };
  });
  await startGame(pageB);
  const offAtStart = await pageB.evaluate(() => {
    const m = window.__mountain;
    return {
      nodes: m.renderer.secrets().length,
      secretMeshesInScene: m.renderer.scene.meshes.filter((mesh) => mesh.name.startsWith("secret-")).length,
    };
  });
  await tp(pageB, relic.x, relic.z, { hp: 40 });
  await pageB.waitForTimeout(500);
  const offAtRelic = await pageB.evaluate(() => ({
    hidden: window.__mountain.world.hidden.slice(),
    cardShown: document.getElementById("relic-card").classList.contains("show"),
    checkpoint: { ...window.__mountain.world.checkpoint },
  }));
  await tp(pageB, shrineFoot.x, shrineFoot.z, { hp: 40 });
  await pageB.waitForTimeout(500);
  const offAtShrine = await pageB.evaluate(() => ({
    shrine: { ...window.__mountain.world.shrine },
    hp: window.__mountain.world.player.hp,
    checkpoint: { ...window.__mountain.world.checkpoint },
    panelShown: document.getElementById("shrine-panel").classList.contains("show"),
  }));
  // 运行时打开
  await pageB.evaluate(() => window.__mountain.flags.set("secrets", true));
  await pageB.waitForTimeout(400);
  const runtimeOn = await pageB.evaluate(() => {
    const m = window.__mountain;
    const w = m.world;
    return {
      secretsEnabled: w.secretsEnabled,
      quiverRowHidden: document.getElementById("quiver-row").hidden,
      nodes: m.renderer.secrets().length,
      nearEnabled: m.renderer.secrets().filter((n) => n.propEnabled).map((n) => n.id).sort(),
      shrine: { ...w.shrine },
    };
  });
  // 运行中走到遗物 → 发现、弹卡（检测完再关掉）
  await tp(pageB, relic.x, relic.z);
  await pageB.waitForFunction((id) => window.__mountain.world.hidden.includes(id), RELIC_ID, { timeout: 15000, polling: 50 });
  await pageB.waitForTimeout(300);
  const runtimeFound = await pageB.evaluate(() => ({
    hidden: window.__mountain.world.hidden.slice(),
    cardShown: document.getElementById("relic-card").classList.contains("show"),
  }));
  // 运行时关闭：节点全部禁用、箭袋行隐藏
  await pageB.evaluate(() => window.__mountain.flags.set("secrets", false));
  await pageB.waitForTimeout(400);
  const runtimeOff = await pageB.evaluate(() => {
    const m = window.__mountain;
    return {
      secretsEnabled: m.world.secretsEnabled,
      quiverRowHidden: document.getElementById("quiver-row").hidden,
      anyEnabled: m.renderer.secrets().some((n) => n.propEnabled || n.clueEnabled),
    };
  });
  report.flagOff = { offPre, offAtStart, offAtRelic, offAtShrine, runtimeOn, runtimeFound, runtimeOff, errors: B.errs };
  checks.flagOffByDefault = offPre.flags.secrets === false && offPre.secretsEnabled === false && offPre.quiverRowHidden === true
    && offPre.quiverRowDisplay === "none" && offAtStart.nodes === 0 && offAtStart.secretMeshesInScene === 0;
  checks.flagOffNoTriggers = offAtRelic.hidden.length === 0 && offAtRelic.cardShown === false
    && Object.keys(offAtShrine.shrine).length === 0 && offAtShrine.hp === 40 && offAtShrine.panelShown === false
    && Math.hypot(offAtShrine.checkpoint.x - offPre.start.x, offAtShrine.checkpoint.z - offPre.start.z) < 0.01;
  checks.runtimeToggleOn = runtimeOn.secretsEnabled === true && runtimeOn.quiverRowHidden === false && runtimeOn.nodes === 9
    && runtimeOn.nearEnabled.includes(RELIC_ID) && runtimeOn.nearEnabled.includes("shrine-foot") && runtimeFound.hidden.includes(RELIC_ID) && runtimeFound.cardShown === true;
  checks.runtimeToggleOff = runtimeOff.secretsEnabled === false && runtimeOff.quiverRowHidden === true && runtimeOff.anyEnabled === false;
  checks.noErrorsB = B.errs.length === 0;
  await B.context.close();

  // ============ B2) 低画质档：线索仍可见（独立网格/薄实例，不依赖被低档关掉的粒子/后处理） ============
  const L = await newContextPage("L", "?wp5=1");
  const pageL = L.page;
  await pageL.evaluate((key) => { localStorage.removeItem(key); localStorage.setItem("yicun.mountain.quality", "low"); }, SAVE_KEY);
  await pageL.reload({ waitUntil: "load", timeout: 180000 });
  await pageL.waitForFunction(() => { const b = document.getElementById("start-go"); return b && !b.disabled; }, undefined, { timeout: 180000 });
  await startGame(pageL);
  const lowInfo = await pageL.evaluate(() => {
    const m = window.__mountain;
    return {
      tier: m.quality.tier,
      config: m.quality.config,
      nodes: m.renderer.secrets().length,
      near: m.renderer.secrets().filter((n) => n.propEnabled || n.clueEnabled).map((n) => n.id).sort(),
    };
  });
  await tp(pageL, relic.x - 6, relic.z + 10);
  await pageL.evaluate(([x, y, z]) => window.__mountain.renderer.debugCamera({ x: x + 10, y: y + 5.5, z: z + 16 }, { x, y: y + 8.5, z }), [relic.x, relic.y, relic.z]);
  await pageL.waitForTimeout(800);
  const lowClue = (await rendererSecrets(pageL)).find((n) => n.id === RELIC_ID);
  await shot(pageL, "wp5-clue-birds-low");
  report.lowTier = { lowInfo, lowClue, errors: L.errs };
  checks.lowTierCluesVisible = lowInfo.tier === "low" && lowInfo.config.post === "off" && lowInfo.config.shadows === false
    && lowClue.propEnabled === true && lowClue.clueEnabled === true && lowInfo.nodes === 9;
  checks.noErrorsLowTier = L.errs.length === 0;
  await L.context.close();

  // ============ C) 四场景 draw call 预算（关 vs 开） ============
  const SCENES = {
    "foothill-start": { campId: null, place: null, map: false },
    "camp-melee": { campId: "stockade", place: [18, -92], map: false, keepAlive: true },
    "summit-boss": { campId: "summit", place: [0, -142], map: false, keepAlive: true },
    "full-map-open": { campId: null, place: [0, -142], map: true },
    "full-map-viewpoint": { campId: null, place: [0, -142], map: false, aim: [0, -148], note: "full-map-open 开图时 3D 场景不渲染（计数器冻结）；同一视点闭图补测" },
  };
  const SAMPLE_MS = 2200;
  // 最坏几何上界：任意站位 80 m 内同时可见的隐藏点里，每座神龛 4 个道具网格、石碑 2、葫芦 2、遗骨 1，外加每条线索 1 个薄实例面。
  const PROP_MESHES = { shrine: 4, stele: 2, gourd: 2, bones: 1 };
  function worstCaseCluster(range) {
    let best = { count: 0, at: null, ids: [], drawCalls: 0 };
    const pts = SECRETS.map((s) => ({ x: s.x, z: s.z }));
    for (let x = -110; x <= 110; x += 3) for (let z = -190; z <= 210; z += 3) pts.push({ x, z });
    for (const p of pts) {
      const near = SECRETS.filter((s) => Math.hypot(s.x - p.x, s.z - p.z) <= range);
      const drawCalls = near.reduce((n, s) => n + PROP_MESHES[s.kind] + 1, 0);
      if (near.length > best.count || (near.length === best.count && drawCalls > best.drawCalls)) {
        best = { count: near.length, at: p, ids: near.map((s) => s.id), drawCalls };
      }
    }
    return best;
  }
  const worstCase = worstCaseCluster(GATES.drawCallRangeMeters);

  function dcStats(raw) {
    const deltas = [];
    for (let i = 1; i < raw.dc.length; i++) {
      const a = raw.dc[i - 1];
      const b = raw.dc[i];
      if (typeof a === "number" && typeof b === "number" && b >= a) {
        const d = b - a;
        if (d > 0) deltas.push(d);
      }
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
    const query = mode === "on" ? "?wp5=1" : "";
    const C = await newContextPage(`budget-${name}-${mode}`, query);
    const pg = C.page;
    await startGame(pg);
    const placed = await pg.evaluate((s) => {
      const w = window.__mountain.world;
      const out = { spot: null };
      if (!s.place) {
        w.reset();
        out.spot = { x: w.player.body.x, y: w.player.body.y, z: w.player.body.z };
        const path = window.__mountain.path;
        window.__mountain.aimAt(path[Math.min(path.length - 1, 3)].x, path[Math.min(path.length - 1, 3)].z);
      } else {
        const [cx, cz] = s.place;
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
            if (s.campId) {
              const foes = w.enemies.filter((e) => !e.dead && e.id.startsWith(s.campId + "-"));
              if (foes.length && Math.min(...foes.map((e) => Math.hypot(e.body.x - x, e.body.z - z))) > 12) continue;
            }
            best = { x, z };
            break;
          }
        }
        if (!best) best = { x: cx, z: cz };
        const p = w.player.body;
        p.x = best.x; p.z = best.z; p.y = w.world.heightAt(best.x, best.z);
        p.vx = 0; p.vy = 0; p.vz = 0;
        p.stamina = p.maxStamina ?? p.stamina;
        if (s.aim) window.__mountain.aimAt(s.aim[0], s.aim[1]);
        else window.__mountain.aimAt(cx, cz);
        out.spot = { x: best.x, y: p.y, z: best.z };
        if (s.campId) {
          const foes = w.enemies
            .filter((e) => !e.dead && e.id.startsWith(s.campId + "-"))
            .sort((a, b) => Math.hypot(a.body.x - best.x, a.body.z - best.z) - Math.hypot(b.body.x - best.x, b.body.z - best.z));
          if (foes[0]) window.__mountain.aimAt(foes[0].body.x, foes[0].body.z);
        }
      }
      return out;
    }, spec);
    if (spec.map) {
      await pg.waitForTimeout(400);
      await pg.evaluate(() => window.__mountain.toggleMap(true));
      await pg.waitForFunction(() => window.__mountain.mapOpen === true, undefined, { timeout: 15000 });
    }
    if (spec.keepAlive) {
      await pg.evaluate(() => {
        window.__wp5Keep = setInterval(() => {
          const w = window.__mountain?.world;
          if (!w) return;
          w.player.hp = w.player.maxHp;
          for (const e of w.enemies) if (!e.dead) e.hp = e.maxHp;
        }, 250);
      });
    }
    const MIN_FRAMES = 4;
    const SAMPLE_ATTEMPTS = 3;
    let raw = null;
    let attempts = 0;
    let loadAt = null;
    for (let attempt = 1; attempt <= SAMPLE_ATTEMPTS; attempt++) {
      attempts = attempt;
      // rAF 被遮挡/失焦会降到 1 Hz：每次采样前把窗口提到最前，帧数不够就重采（记入 attempts）。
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
      }, SAMPLE_MS);
      if (raw.frames.length >= MIN_FRAMES) break;
    }
    const state = await pg.evaluate(() => {
      const m = window.__mountain;
      const t = m.renderer;
      if (window.__wp5Keep) { clearInterval(window.__wp5Keep); delete window.__wp5Keep; }
      return {
        secretsEnabled: m.world.secretsEnabled,
        secrets: m.renderer.secrets(),
        activeMeshes: t.scene.getActiveMeshes?.().length ?? null,
        meshes: t.scene.meshes.length,
        materials: t.scene.materials.length,
        mapOpen: m.mapOpen,
        time: +m.world.time.toFixed(2),
        x: +m.world.player.body.x.toFixed(2),
        z: +m.world.player.body.z.toFixed(2),
        glError: t.engine._gl ? t.engine._gl.getError() : null,
      };
    });
    const rawPath = `${outDir}/wp5-budget-${name}-${mode}.json`;
    writeFileSync(rawPath, JSON.stringify({ scene: name, mode, sampleMs: SAMPLE_MS, frames: raw.frames, dc: raw.dc, visibility: raw.visibility }, null, 0), "utf8");
    const stats = dcStats(raw);
    const dcFirst = raw.dc.find((v) => typeof v === "number") ?? null;
    const dcFrozen = raw.dc.length > 1 && raw.dc.every((v) => v === raw.dc[0]);
    const errsC = C.errs;
    await C.context.close();
    return {
      scene: name,
      mode,
      spot: placed.spot,
      state,
      visibility: raw.visibility,
      frames: stats.frames,
      durationMs: stats.durationMs,
      fps: stats.fps,
      drawCallsPerFrame: { samples: stats.samples, p50: stats.p50, p95: stats.p95, max: stats.max, mean: stats.mean },
      dcFirst,
      dcFrozen,
      attempts,
      minFrames: MIN_FRAMES,
      rawFramesFile: rawPath,
      load: loadAt,
      errors: errsC,
    };
  }

  const budgetRows = [];
  const budgetErrors = [];
  for (const name of Object.keys(SCENES)) {
    const off = await measureScene(name, "off");
    const on = await measureScene(name, "on");
    budgetErrors.push(...off.errors, ...on.errors);
    const offFrozen = off.dcFrozen;
    const onFrozen = on.dcFrozen;
    const frozen = offFrozen && onFrozen && on.state.mapOpen;
    const deltaP50 = !frozen && off.drawCallsPerFrame.p50 != null && on.drawCallsPerFrame.p50 != null ? on.drawCallsPerFrame.p50 - off.drawCallsPerFrame.p50 : null;
    const deltaMean = !frozen && off.drawCallsPerFrame.mean != null && on.drawCallsPerFrame.mean != null ? +(on.drawCallsPerFrame.mean - off.drawCallsPerFrame.mean).toFixed(2) : null;
    const visibleOn = on.state.secrets.filter((s) => s.propEnabled).map((s) => s.id);
    const visibleOff = off.state.secrets.filter((s) => s.propEnabled).map((s) => s.id);
    const sampleValid = frozen || (off.frames >= off.minFrames && on.frames >= on.minFrames);
    const withinCap = sampleValid && (frozen ? true : deltaP50 != null && deltaP50 <= GATES.drawCallDeltaMax);
    const spec = SCENES[name];
    const note = !sampleValid
      ? `invalid sample (rAF throttled/occluded): frames off=${off.frames} on=${on.frames} (min ${off.minFrames}), attempts off=${off.attempts} on=${on.attempts} -> re-run`
      : frozen
        ? `map overlay open: 3D scene is not rendered (draw-call counter frozen at ${on.dcFirst} on / ${off.dcFirst} off in both modes) -> effective delta 0`
        : spec.note;
    budgetRows.push({
      scene: name,
      off: { frames: off.frames, durationMs: off.durationMs, fps: off.fps, drawCallsPerFrame: off.drawCallsPerFrame, dcFrozen: offFrozen, dcFirst: off.dcFirst, attempts: off.attempts, activeMeshes: off.state.activeMeshes, meshes: off.state.meshes, materials: off.state.materials, secretsEnabled: off.state.secretsEnabled, visibleSecrets: visibleOff, rawFramesFile: off.rawFramesFile, load: off.load },
      on: { frames: on.frames, durationMs: on.durationMs, fps: on.fps, drawCallsPerFrame: on.drawCallsPerFrame, dcFrozen: onFrozen, dcFirst: on.dcFirst, attempts: on.attempts, activeMeshes: on.state.activeMeshes, meshes: on.state.meshes, materials: on.state.materials, secretsEnabled: on.state.secretsEnabled, visibleSecrets: visibleOn, rawFramesFile: on.rawFramesFile, load: on.load, visibility: on.visibility, spot: on.spot },
      deltaP50,
      deltaMean,
      dcFrozen: frozen,
      sampleValid,
      withinCap,
      note,
    });
    console.log(`[wp5-budget] ${name}: off p50=${off.drawCallsPerFrame.p50} on p50=${on.drawCallsPerFrame.p50} delta=${deltaP50}${frozen ? " (frozen/n-axis)" : ""} (mean delta ${deltaMean}) visibleOn=${visibleOn.join("|") || "-"} frames=${on.frames}/${off.frames} attempts=${on.attempts}/${off.attempts} valid=${sampleValid}`);
  }
  report.budget = { sampleMs: SAMPLE_MS, cap: GATES.drawCallDeltaMax, worstCase, rows: budgetRows, errors: budgetErrors };
  checks.budgetWithinCap = budgetRows.every((r) => r.withinCap) && budgetRows.every((r) => r.on.secretsEnabled === true && r.off.secretsEnabled === false);
  checks.budgetOnlyExpectedSecretsOn = budgetRows.every((r) => r.on.visibleSecrets.length >= 1);
  checks.budgetWorstCaseCap = worstCase.drawCalls <= GATES.drawCallDeltaMax;
  checks.noErrorsBudget = budgetErrors.length === 0;
  checks.logicWithinBudget = report.logic.withinBudget;
  checks.buildGzipWithinBudget = !report.build.exists || report.build.gzipLevel6Bytes <= GATES.gzipBudgetBytes;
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
  const functionalKeys = [
    "flagOnAtBoot", "clueRange80mAtStart", "eightNearAndBeyond", "mainlineUntouchedAtStart",
    "relicClueVisible", "shrineClueVisible", "shrineClueOutsideRadiusNoTrigger",
    "relicDiscovered", "relicCardShown", "relicCardContent", "relicBirdsDispersed", "relicPersistedInSave",
    "hiddenDoesNotAdvanceMainline", "relicCardEscDismiss",
    "shrineHealAndCheckpoint", "shrinePanelShown", "shrinePanelThreeChoicesNoFifthMove", "shrineHpUpgrade",
    "shrineSecondHeals", "shrineStaminaKey2Upgrade", "shrineQuiverUpgrade", "threeShrinesExclusiveCodes", "savedAllThree",
    "reloadKeepsState", "reloadKeepsBonuses", "reloadNoShrinePanelForSettled", "revisitRelicNoDuplicate", "revisitShrineHealsNoPanel",
    "noErrorsA",
  ];
  const flagKeys = ["flagOffByDefault", "flagOffNoTriggers", "runtimeToggleOn", "runtimeToggleOff", "noErrorsB", "lowTierCluesVisible", "noErrorsLowTier"];
  const miscKeys = ["budgetWithinCap", "budgetOnlyExpectedSecretsOn", "budgetWorstCaseCap", "noErrorsBudget", "logicWithinBudget", "buildGzipWithinBudget"];
  const allKeys = [...functionalKeys, ...flagKeys, ...miscKeys];
  report.verdict.failed = allKeys.filter((k) => checks[k] !== true);
  report.verdict.ok = !report.error && report.pageErrors.length === 0 && report.verdict.failed.length === 0;
  const jsonPath = `${outDir}/mountain-secrets-report.json`;
  writeFileSync(jsonPath, JSON.stringify(report, null, 2), "utf8");
  console.log(`[wp5] report: ${jsonPath}`);
  console.log(`[wp5] verdict: ${JSON.stringify(report.verdict)}`);
  console.log(`[wp5] build: raw=${report.build.rawBytes} gzip6=${report.build.gzipLevel6Bytes} sha256=${report.build.sha256?.slice(0, 12)} logicBytes=${report.logic.totalRawBytes}`);
  if (report.error) console.log(`[wp5] error: ${report.error}`);
  if (report.pageErrors.length) console.log(`[wp5] pageErrors: ${JSON.stringify(report.pageErrors)}`);
  await browser.close();
  if (!report.verdict.ok) process.exitCode = 1;
}
