// 会战沙盘探针：?battle=1 → 默认带完整版；山脚平原两支约百人军阵（我军 9 队 99 / 敌军 9 队 99）、
// 渲染层 thin-instance 网格 > 0、推进 5 秒后确实接战（位置变化 + 接触事件 + 伤亡）、
// 敌我/兵种可读字段齐全、HUD 战况条、运行时开/关可逆、默认 URL 关闭且按钮可开。
// 另用 Node 直接跑两遍数据层，验证纯确定性（无 Math.random）。
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-battle.mjs [baseUrl]
// 产出：D:/opencode_temp/shots/battle-sandbox.png + mountain-battle-report.json
import { mkdirSync, writeFileSync } from "node:fs";
import { launchGameBrowser } from "./browser-support.mjs";
import { BATTLE_PER_SIDE, battleSnapshot, createBattle, stepBattle } from "../src/mountain/battlefield.ts";

const base = process.argv[2] ?? process.env.MOUNTAIN_URL ?? "http://127.0.0.1:5392";
const outDir = process.env.SHOT_DIR || "D:/opencode_temp/shots";
mkdirSync(outDir, { recursive: true });
const headed = process.env.MOUNTAIN_HEADED === "1";
const CHROME_ARGS = ["--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-features=CalculateNativeWinOcclusion"];
const report = { probe: "scripts/mountain-battle.mjs", base, startedAt: new Date().toISOString(), errors: [], ok: false };
let browser;

// —— 纯数据层确定性（Node 直接跑固定步长两遍） ——
function dataLayerCheck() {
  const run = () => {
    const s = createBattle();
    for (let i = 0; i < 120; i++) stepBattle(s, 0.05); // 6 s 固定步
    return { state: s, snap: JSON.stringify(battleSnapshot(s)) };
  };
  const a = run();
  const b = run();
  const s = a.state;
  const moved = s.units.filter((u) => u.alive).length;
  return {
    perSide: BATTLE_PER_SIDE,
    deterministic: a.snap === b.snap,
    phase: s.phase,
    time: s.time,
    allyAlive: s.armies.ally.alive,
    enemyAlive: s.armies.enemy.alive,
    contacted: s.contactEvents,
    casualties: { ...s.casualties },
    aliveUnits: moved,
    allySquads: s.armies.ally.squads.map((q) => ({ id: q.id, type: q.type, variant: q.variant, formation: q.formation, alive: q.alive, x: +q.anchorX.toFixed(2), z: +q.anchorZ.toFixed(2), state: q.state })),
    sampleUnitIds: [s.units[0].id, s.units[33].id, s.units[197].id],
  };
}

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
  const nodeCheck = dataLayerCheck();
  report.node = nodeCheck;
  browser = await launchGameBrowser({ headless: !headed, args: CHROME_ARGS });

  // A) ?battle=1
  const A = await open("?battle=1");
  const pre = await A.page.evaluate(() => ({
    flags: window.__mountain.flags.all,
    btn: document.getElementById("battle-toggle")?.textContent ?? "",
    pressed: document.getElementById("battle-toggle")?.getAttribute("aria-pressed") ?? "",
  }));
  await start(A.page);
  await A.page.waitForFunction(() => window.__mountain.battle.time > 0.05 && window.__mountain.renderer.battle.meshes > 0, undefined, { timeout: 15000, polling: 50 });
  const t0 = await A.page.evaluate(() => {
    const m = window.__mountain;
    const b = m.battle;
    const r = m.renderer.battle;
    const tr = m.renderer.scene.getTransformNodeByName("battle-root");
    return {
      enabled: b.enabled,
      phase: b.phase,
      time: b.time,
      squadCount: b.squadCount,
      unitCount: b.unitCount,
      ally: { total: b.ally.total, alive: b.ally.alive, morale: b.ally.morale, squads: b.ally.squads.length, faction: b.ally.faction, types: [...new Set(b.ally.squads.map((q) => q.type))].sort(), variants: [...new Set(b.ally.squads.map((q) => q.variant))].sort(), ids: b.ally.squads.map((q) => q.id) },
      enemy: { total: b.enemy.total, alive: b.enemy.alive, morale: b.enemy.morale, squads: b.enemy.squads.length, faction: b.enemy.faction, types: [...new Set(b.enemy.squads.map((q) => q.type))].sort(), variants: [...new Set(b.enemy.squads.map((q) => q.variant))].sort(), ids: b.enemy.squads.map((q) => q.id) },
      squads: [...b.ally.squads, ...b.enemy.squads].map((q) => ({ id: q.id, faction: q.faction, side: q.side, type: q.type, variant: q.variant, formation: q.formation, alive: q.alive, state: q.state, x: q.x, z: q.z })),
      unitsSample: b.ally.squads[0].units.slice(0, 3).map((u) => ({ id: u.id, faction: u.faction, type: u.type, variant: u.variant, alive: u.alive, x: u.x, z: u.z })),
      render: r,
      battleMeshes: m.renderer.scene.meshes.filter((x) => x.name.startsWith("battle-squad-")).length,
      renderEnabledBefore: r.enabled,
      playerYaw: m.view.yaw,
      enemies: m.world.enemies.length,
      flags: m.flags.all,
      hudHidden: document.getElementById("war-hud").hidden,
      hudText: document.getElementById("war-hud").textContent ?? "",
      debugCameraApi: typeof m.renderer.debugCamera === "function",
    };
  });
  report.t0 = t0;

  // 推进到会战时间 ≥ 5 s
  await A.page.waitForFunction(() => window.__mountain.battle.time >= 5.0, undefined, { timeout: 90000, polling: 50 });
  const t1 = await A.page.evaluate(() => {
    const m = window.__mountain;
    const b = m.battle;
    const r = m.renderer.battle;
    const all = [...b.ally.squads, ...b.enemy.squads];
    return {
      phase: b.phase,
      time: b.time,
      tick: b.tick,
      allyAlive: b.ally.alive,
      enemyAlive: b.enemy.alive,
      allyMorale: b.ally.morale,
      enemyMorale: b.enemy.morale,
      contactEvents: b.contactEvents,
      volleyEvents: b.volleyEvents,
      casualties: b.casualties,
      engaged: all.filter((q) => q.state === "engage").length,
      routed: all.filter((q) => q.state === "rout").length,
      eventKinds: [...new Set(b.events.map((e) => e.kind))].sort(),
      eventCount: b.events.length,
      squads: all.map((q) => ({ id: q.id, faction: q.faction, type: q.type, variant: q.variant, alive: q.alive, state: q.state, x: q.x, z: q.z, kills: q.kills, losses: q.losses, engagedWith: q.engagedWith, engagedAt: q.engagedAt })),
      units: all.flatMap((q) => q.units.map((u) => ({ id: u.id, faction: u.faction, type: u.type, variant: u.variant, alive: u.alive, x: u.x, z: u.z }))),
      render: r,
      hudHidden: document.getElementById("war-hud").hidden,
      hudText: document.getElementById("war-hud").textContent ?? "",
      enemyCount: m.world.enemies.length,
    };
  });
  report.t1 = { ...t1, units: undefined, unitSummary: { total: t1.units.length, alive: t1.units.filter((u) => u.alive).length } };

  // 位置变化：军阵锚点 + 士兵个体
  const anchors0 = new Map(t0.squads.map((q) => [q.id, q]));
  const unit0 = new Map(t0.unitsSample.map((u) => [u.id, u]));
  const movedSquads = t1.squads.filter((q) => {
    const p = anchors0.get(q.id);
    return p && Math.hypot(q.x - p.x, q.z - p.z) > 0.8;
  }).length;
  let movedUnits = 0;
  for (const u of t1.units) {
    const p = unit0.get(u.id);
    if (p && Math.hypot(u.x - p.x, u.z - p.z) > 0.8) movedUnits++;
  }

  // 截图：俯瞰会战沙盘（调试镜头，不改变玩家位置）
  await A.page.waitForFunction(() => window.__mountain.battle.time >= 5.6, undefined, { timeout: 30000, polling: 50 }).catch(() => {});
  await A.page.evaluate(() => {
    window.__mountain.renderer.debugCamera({ x: 0, y: 23, z: 197 }, { x: 0, y: 4, z: 233 });
  });
  await A.page.waitForTimeout(450);
  const shotPath = `${outDir}/battle-sandbox.png`;
  await A.page.screenshot({ path: shotPath });
  report.screenshot = shotPath;
  await A.page.evaluate(() => window.__mountain.renderer.debugCamera(null));

  // 运行时关 → 网格拆除、HUD 隐藏；再开 → 重建、重新开局
  await A.page.evaluate(() => window.__mountain.flags.set("battle", false));
  await A.page.waitForFunction(() => document.getElementById("war-hud").hidden === true && window.__mountain.renderer.battle.meshes === 0, undefined, { timeout: 5000, polling: 30 });
  const off = await A.page.evaluate(() => {
    const m = window.__mountain;
    return {
      flag: m.flags.all.battle,
      enabled: m.battle.enabled,
      renderEnabled: m.renderer.battle.enabled,
      meshes: m.renderer.battle.meshes,
      instances: m.renderer.battle.instances,
      sceneMeshes: m.renderer.scene.meshes.filter((x) => x.name.startsWith("battle-squad-")).length,
      hudHidden: document.getElementById("war-hud").hidden,
    };
  });
  await A.page.evaluate(() => window.__mountain.flags.set("battle", true));
  await A.page.waitForFunction(() => !document.getElementById("war-hud").hidden && window.__mountain.renderer.battle.meshes > 0, undefined, { timeout: 8000, polling: 30 });
  const on = await A.page.evaluate(() => {
    const m = window.__mountain;
    return {
      flag: m.flags.all.battle,
      enabled: m.battle.enabled,
      phase: m.battle.phase,
      allyAlive: m.battle.ally.alive,
      enemyAlive: m.battle.enemy.alive,
      meshes: m.renderer.battle.meshes,
      instances: m.renderer.battle.instances,
      active: m.renderer.battle.activeInstances,
      hudHidden: document.getElementById("war-hud").hidden,
      hudText: document.getElementById("war-hud").textContent ?? "",
      btn: document.getElementById("battle-toggle")?.textContent ?? "",
    };
  });
  report.runtime = { off, on };
  await A.ctx.close();

  // B) 默认 URL：会战关、零网格零 HUD；开始页按钮可开可关
  const B = await open("");
  const bPre = await B.page.evaluate(() => ({
    flags: window.__mountain.flags.all,
    btn: document.getElementById("battle-toggle")?.textContent ?? "",
    pressed: document.getElementById("battle-toggle")?.getAttribute("aria-pressed") ?? "",
  }));
  // 开始页真实点击：关 → 开 → 关（此时尚未开局，仅改 flag 与按钮）
  await B.page.click("#battle-toggle");
  const bPreOn = await B.page.evaluate(() => ({ battle: window.__mountain.flags.all.battle, btn: document.getElementById("battle-toggle")?.textContent ?? "", pressed: document.getElementById("battle-toggle")?.getAttribute("aria-pressed") ?? "" }));
  await B.page.click("#battle-toggle");
  const bPreOff = await B.page.evaluate(() => ({ battle: window.__mountain.flags.all.battle, btn: document.getElementById("battle-toggle")?.textContent ?? "", pressed: document.getElementById("battle-toggle")?.getAttribute("aria-pressed") ?? "" }));
  await start(B.page);
  await B.page.waitForTimeout(500);
  const b0 = await B.page.evaluate(() => {
    const m = window.__mountain;
    return {
      flag: m.flags.all.battle,
      enabled: m.battle.enabled,
      phase: m.battle.phase,
      time: m.battle.time,
      allyTotal: m.battle.ally.total,
      renderEnabled: m.renderer.battle.enabled,
      meshes: m.renderer.battle.meshes,
      sceneMeshes: m.renderer.scene.meshes.filter((x) => x.name.startsWith("battle-squad-")).length,
      hudHidden: document.getElementById("war-hud").hidden,
      enemies: m.world.enemies.length,
    };
  });
  report.default = { pre: bPre, preOn: bPreOn, preOff: bPreOff, state: b0 };
  // 开局后开始页已隐藏：用 DOM click() 走同一个按钮事件处理器。
  await B.page.evaluate(() => document.getElementById("battle-toggle").click());
  await B.page.waitForFunction(() => window.__mountain.flags.all.battle === true && window.__mountain.renderer.battle.meshes > 0 && !document.getElementById("war-hud").hidden, undefined, { timeout: 10000, polling: 40 });
  const bOn = await B.page.evaluate(() => {
    const m = window.__mountain;
    return {
      flag: m.flags.all.battle,
      enabled: m.battle.enabled,
      meshes: m.renderer.battle.meshes,
      hudHidden: document.getElementById("war-hud").hidden,
      hudText: document.getElementById("war-hud").textContent ?? "",
      btn: document.getElementById("battle-toggle")?.textContent ?? "",
      pressed: document.getElementById("battle-toggle")?.getAttribute("aria-pressed") ?? "",
    };
  });
  await B.page.evaluate(() => document.getElementById("battle-toggle").click());
  await B.page.waitForFunction(() => window.__mountain.flags.all.battle === false && window.__mountain.renderer.battle.meshes === 0, undefined, { timeout: 8000, polling: 40 });
  const bOff = await B.page.evaluate(() => ({
    flag: window.__mountain.flags.all.battle,
    meshes: window.__mountain.renderer.battle.meshes,
    hudHidden: document.getElementById("war-hud").hidden,
    btn: document.getElementById("battle-toggle")?.textContent ?? "",
    pressed: document.getElementById("battle-toggle")?.getAttribute("aria-pressed") ?? "",
  }));
  report.button = { on: bOn, off: bOff };
  await B.ctx.close();

  const squadsOk = (s) => s.squads >= 8 && s.total >= 90 && s.total <= 110 && s.types.includes("blade") && s.types.includes("spear") && s.types.includes("archer") && s.types.includes("banner");
  const readable = t0.squads.every((q) => (q.faction === "ally" || q.faction === "enemy") && typeof q.type === "string" && typeof q.variant === "string" && typeof q.formation === "string") &&
    t0.unitsSample.every((u) => u.id.startsWith("bt-") && (u.faction === "ally" || u.faction === "enemy") && typeof u.type === "string") &&
    t0.ally.faction === "ally" && t0.enemy.faction === "enemy";
  const checks = {
    urlImpliesFull: pre.flags.battle === true && pre.flags.full === true && pre.flags.enemies === true && pre.btn.includes("开") && pre.pressed === "true",
    boot: t0.enabled === true && t0.phase === "advance" && t0.squadCount === 18 && t0.unitCount === 198 && t0.renderEnabledBefore === true,
    // t0 读到时首轮箭雨可能已过（会战时间 ~0.5–0.8 s）：只要求双方仍在 90+，满编 99/99 由 node 层与运行时重开校验。
    armies: squadsOk(t0.ally) && squadsOk(t0.enemy) && t0.ally.alive <= 99 && t0.ally.alive >= 90 && t0.enemy.alive <= 99 && t0.enemy.alive >= 90 && t0.ally.total === 99 && t0.enemy.total === 99,
    ids: t0.ally.ids.every((id) => /^bt-a-\d+$/.test(id)) && t0.enemy.ids.every((id) => /^bt-e-\d+$/.test(id)) && /^bt-a-0-\d+$/.test(t0.unitsSample[0].id),
    readable,
    render: t0.render.meshes > 0 && t0.render.instances >= 190 && t0.render.activeInstances >= 190 && t0.render.templates >= 8 && t0.render.variants.length >= 5 && t0.render.factions.length === 2 && t0.battleMeshes === t0.render.meshes,
    hud: t0.hudHidden === false && /^会战 · 我军 \d+ · 敌军 \d+ · 士气 \d+% \/ \d+%/.test(t0.hudText),
    hudExact: /^会战 · 我军 99 · 敌军 99 · 士气 100% \/ 100%/.test(on.hudText),
    advanceEngage: t1.phase === "clash" && t1.time >= 5 && t1.contactEvents > 0 && t1.engaged > 0 && movedSquads >= 8 && movedUnits >= 1 && (t1.casualties.ally + t1.casualties.enemy) > 0 && t1.allyAlive + t1.enemyAlive < 198 && t1.eventKinds.includes("contact") && t1.eventKinds.includes("casualty"),
    hudAfter: t1.hudHidden === false && new RegExp(`^会战 · 我军 ${t1.allyAlive} · 敌军 ${t1.enemyAlive} · 士气 \\d+% / \\d+%`).test(t1.hudText),
    worldIsolated: t0.enemies === 18 && t1.enemyCount === 18,
    runtime: off.flag === false && off.enabled === false && off.renderEnabled === false && off.meshes === 0 && off.instances === 0 && off.sceneMeshes === 0 && off.hudHidden === true &&
      on.flag === true && on.enabled === true && on.allyAlive === 99 && on.enemyAlive === 99 && on.meshes > 0 && on.active >= 190 && on.hudHidden === false && on.btn.includes("开"),
    defaultOff: bPre.flags.battle === false && bPre.flags.war === false && bPre.flags.full === true && bPre.btn.includes("关") && bPre.pressed === "false" &&
      bPreOn.battle === true && bPreOn.btn.includes("开") && bPreOn.pressed === "true" && bPreOff.battle === false && bPreOff.btn.includes("关") && bPreOff.pressed === "false" &&
      b0.flag === false && b0.enabled === false && b0.time === 0 && b0.renderEnabled === false && b0.meshes === 0 && b0.sceneMeshes === 0 && b0.hudHidden === true,
    button: bOn.flag === true && bOn.enabled === true && bOn.meshes > 0 && bOn.hudHidden === false && bOn.btn.includes("开") && bOn.pressed === "true" && /^会战 · 我军 \d+ · 敌军 \d+ · 士气 \d+% \/ \d+%/.test(bOn.hudText) &&
      bOff.flag === false && bOff.meshes === 0 && bOff.hudHidden === true && bOff.btn.includes("关") && bOff.pressed === "false",
    nodeDeterministic: nodeCheck.deterministic === true && nodeCheck.phase === "clash" && nodeCheck.contacted > 0 && nodeCheck.casualties.ally + nodeCheck.casualties.enemy > 0 && nodeCheck.perSide === 99,
    movedDetail: { movedSquads, movedUnits },
  };
  report.checks = checks;
  report.ok = report.errors.length === 0 && Object.entries(checks).every(([k, v]) => k === "movedDetail" ? v.movedSquads >= 8 : v === true);
} catch (e) {
  report.error = String(e?.stack ?? e);
} finally {
  writeFileSync(`${outDir}/mountain-battle-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ ok: report.ok, error: report.error, errors: report.errors, checks: report.checks }, null, 1));
  if (browser) await browser.close();
}
