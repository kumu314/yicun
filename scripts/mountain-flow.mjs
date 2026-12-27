// Wave 1 玩法探针（tempo 读枪·滑步 + learning 死亡余韵复盘）：真实浏览器 + 真实键鼠。
//   A) 默认关：无滑步牌/无 sidestep/deathLesson 事件；复盘开关隐藏；死亡短句/余韵容器为空不可见。
//   B) ?tempo=1：真实持枪起手 → 准备态「滑步」药丸可见 → 敌人首帧斜后侧滑 ≥1.5 m →
//      该次枪击无 hit、目标 hp 不变；运行时 flags.set("tempo", false) 后同目标再刺必中。
//   C) ?tempo=1 剑不触发滑步（无 sidestep 事件、slipSeq=0）。
//   D) ?lessons=1：背对近战被击杀（固定夹具 hp=1）→ 死亡页短句「背后受敌」→ 回检查点后 2.6–8.1 s
//      独立容器 #afterthought 显示完整句「这一刀来自背后。」→ 之后隐藏；#lessons-toggle 可关、关闭后
//      不再显示短句/余韵；localStorage 持久化（reload 后仍为关）；world 仍发 deathLesson 事件。
//
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-flow.mjs [baseUrl]
// 产出：D:/opencode_temp/shots/mountain-flow-report.json + flow-*.png
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { launchGameBrowser } from "./browser-support.mjs";
import { assertBuild, checkBuild } from "./mountain-build-guard.mjs";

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
  gzipBaselineBytes: 959037,
  gzipDeltaMaxBytes: 8 * 1024,
  slipMovedMin: 1.5,
  afterthoughtDelayMs: 2600,
  afterthoughtShowMs: 5500,
  afterthoughtVisibleMinMs: 2500,
  afterthoughtVisibleMaxMs: 8200,
  afterthoughtHiddenAfterMs: 8300,
  shortText: "背后受敌",
  fullText: "这一刀来自背后。",
};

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

function sha256File(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

const report = {
  probe: "scripts/mountain-flow.mjs",
  base,
  startedAt: new Date().toISOString(),
  env: { platform: process.platform, release: os.release(), node: process.version, headed, viewport, dpr, loadBefore: readLoad() },
  gates: GATES,
  seed: "deterministic：滑步方向由 hashSeed(id, slip, attackSeq) 派生（不消费 rngState）；地形冻结；学习夹具固定坐标",
  acts: {},
  errors: [],
  screenshots: {},
  ok: false,
};

async function shot(page, name) {
  const file = `${outDir}/${name}`;
  await page.screenshot({ path: file });
  report.screenshots[name] = { file, sha256: sha256File(file), bytes: statSync(file).size };
}

let buildGuard;
try {
  buildGuard = assertBuild(await checkBuild(base));
  report.buildGuard = buildGuard;
  report.build = {
    rawBytes: buildGuard.disk.rawBytes,
    gzipLevel6Bytes: buildGuard.disk.gzipLevel6Bytes,
    gzipDeltaBytes: buildGuard.disk.gzipLevel6Bytes - GATES.gzipBaselineBytes,
    diskSha256: buildGuard.disk.sha256,
    httpSha256: buildGuard.http.sha256,
    match: buildGuard.match,
    withinCap: buildGuard.disk.gzipLevel6Bytes <= GATES.gzipCapBytes,
    withinDelta: buildGuard.disk.gzipLevel6Bytes - GATES.gzipBaselineBytes <= GATES.gzipDeltaMaxBytes,
  };
} catch (e) {
  report.error = String(e?.message ?? e);
  writeFileSync(`${outDir}/mountain-flow-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.error(JSON.stringify({ ok: false, error: report.error }, null, 1));
  process.exit(1);
}

async function newAct(label, url) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: dpr });
  const page = await context.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push("pageerror: " + e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/favicon/.test(m.text())) errs.push("console: " + m.text());
  });
  await page.goto(url, { waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => !document.getElementById("start-go").disabled, undefined, { timeout: 180000 });
  await page.click("#start-go");
  await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.1, undefined, { timeout: 60000, polling: 50 });
  await page.mouse.move(viewport.width / 2, viewport.height / 2);
  await page.waitForTimeout(80);
  return { label, context, page, errs };
}

async function closeAct(act) {
  report.errors.push(...act.errs.map((e) => `${act.label}: ${e}`));
  await act.context.close();
}

async function waitReady(page) {
  await page.waitForFunction(() => {
    const p = window.__mountain.world.player;
    return !p.dead && p.phase === "idle" && p.cooldown <= 0.001 && p.rollTimer <= 0 && p.stagger <= 0;
  }, undefined, { timeout: 90000, polling: 30 });
}

async function equip(page, key, weapon) {
  await page.keyboard.press(key);
  await page.waitForFunction((w) => window.__mountain.world.player.weapon === w, weapon, { timeout: 90000, polling: 30 });
  await waitReady(page);
}

async function attackOnce(page) {
  await page.mouse.move(viewport.width / 2, viewport.height / 2);
  await page.mouse.down({ button: "left" });
  try {
    await page.waitForFunction(() => {
      const p = window.__mountain.world.player;
      return p.phase !== "idle" || p.rollTimer > 0;
    }, undefined, { timeout: 90000, polling: 16 });
  } finally {
    await page.mouse.up({ button: "left" });
  }
}

// 固定夹具：玩家 (0,182)、foothill-0 挪到 (0,180)、其余敌人挪远停住；不影响玩家/敌人数值。
async function stageDuel(page, { foeZ = 180, playerHp = 100, playerYaw = Math.PI } = {}) {
  await page.evaluate(([fz, hp, pyaw]) => {
    const m = window.__mountain;
    const w = m.world;
    const foe = w.enemies.find((e) => e.id === "foothill-0");
    for (const e of w.enemies) {
      if (e === foe) continue;
      e.body.x = 60;
      e.body.z = 100;
      e.body.y = w.world.heightAt(60, 100);
      e.home = { x: 60, z: 100 };
      e.aggro = 0;
      e.leash = 0;
    }
    const p = w.player.body;
    p.x = 0;
    p.z = 182;
    p.y = w.world.heightAt(0, 182);
    p.vx = 0; p.vy = 0; p.vz = 0;
    w.player.hp = hp;
    w.player.body.hp = hp;
    w.player.yaw = pyaw;
    w.player.phase = "idle";
    w.player.timer = 0;
    w.player.cooldown = 0;
    foe.body.x = 0;
    foe.body.z = fz;
    foe.body.y = w.world.heightAt(0, fz);
    foe.body.vx = 0; foe.body.vz = 0;
    foe.home = { x: 0, z: fz };
    foe.aggro = 0;
    foe.leash = 0;
    foe.phase = "idle";
    foe.timer = 0;
    foe.cooldown = 0;
    foe.stagger = 0;
    foe.yaw = 0;
    foe.hp = foe.maxHp;
    foe.dead = false;
    m.aimAt(0, pyaw === 0 ? 200 : 100);
    // 若玩家背对敌人（pyaw=0），aimAt(0,200) 也是 yaw=0；保持一致。
    if (pyaw === Math.PI) m.aimAt(0, 100);
  }, [foeZ, playerHp, playerYaw]);
  await page.waitForTimeout(260);
}

async function strikeFoe(page) {
  // 与清事件同一帧：夹具让敌人立即起手，玩家背对/血量已设好；下一帧 resolveMelee 命中。
  await page.evaluate(() => {
    const m = window.__mountain;
    const w = m.world;
    const foe = w.enemies.find((e) => e.id === "foothill-0");
    m.events.clear();
    foe.phase = "windup";
    foe.timer = 0.001;
    foe.attackKind = "normal";
    foe.cooldown = 0;
    foe.stagger = 0;
    foe.yaw = Math.atan2(w.player.body.x - foe.body.x, w.player.body.z - foe.body.z);
  });
}

async function killBack(page) {
  await stageDuel(page, { foeZ: 180.8, playerHp: 1, playerYaw: 0 });
  await strikeFoe(page);
  return page.waitForFunction(() => {
    const m = window.__mountain;
    const ev = m.events.all;
    const lesson = ev.find((e) => e.kind === "deathLesson");
    const died = ev.some((e) => e.kind === "died");
    const dless = document.getElementById("death-lesson");
    const screen = document.getElementById("death");
    if (!lesson || !died || !screen.classList.contains("show")) return false;
    return {
      lesson,
      deathVisible: true,
      shortText: dless.textContent,
      shortDisplay: getComputedStyle(dless).display,
      hp: m.world.player.hp,
      events: Array.from(new Set(ev.map((e) => e.kind))),
    };
  }, undefined, { timeout: 30000, polling: 15 }).then((h) => h.jsonValue());
}

async function waitRespawn(page) {
  await page.waitForFunction(() => window.__mountain.events.all.some((e) => e.kind === "respawn"), undefined, { timeout: 60000, polling: 20 });
}

async function waitAfterthoughtShown(page) {
  await page.waitForFunction(() => {
    const el = document.getElementById("afterthought");
    return el.classList.contains("show") && el.textContent.length > 0;
  }, undefined, { timeout: 60000, polling: 25 });
  return page.evaluate(() => {
    const el = document.getElementById("afterthought");
    return {
      text: el.textContent,
      shown: el.classList.contains("show"),
      shortText: document.getElementById("death-lesson").textContent,
      toggleVisible: !document.getElementById("lessons-toggle").hidden,
      toggleText: document.getElementById("lessons-toggle").textContent,
    };
  });
}

const browser = await launchGameBrowser({ headless: !headed, args: CHROME_ARGS });
try {
  // ───────────────────────── A. 默认关 ─────────────────────────
  {
    const a = await newAct("A", `${base}/mountain.html?classic=1`);
    report.env.sample = await a.page.evaluate(async () => {
      const m = window.__mountain;
      const t0 = performance.now();
      const w0 = m.world.time;
      let frames = 0;
      await new Promise((resolve) => {
        const tick = () => { frames++; if (performance.now() - t0 >= 600) resolve(); else requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
      });
      return { frames, ms: +(performance.now() - t0).toFixed(1), worldTimeDelta: +(m.world.time - w0).toFixed(3), tier: m.quality.tier, deviceTier: m.quality.deviceTier, rendererName: m.quality.rendererName, visibility: document.visibilityState, ua: navigator.userAgent };
    });
    await stageDuel(a.page);
    await equip(a.page, "2", "spear");
    await a.page.evaluate(() => { const w = window.__mountain.world; const f = w.enemies.find((e) => e.id === "foothill-0"); const p = w.player.body; const yaw = Math.atan2(f.body.x - p.x, f.body.z - p.z); w.player.yaw = yaw; window.__mountain.aimAt(f.body.x, f.body.z); window.__mountain.events.clear(); });
    await a.page.waitForTimeout(200);
    await attackOnce(a.page);
    await a.page.waitForFunction(() => window.__mountain.world.player.phase === "idle" && window.__mountain.world.player.cooldown <= 0.001, undefined, { timeout: 90000, polling: 30 });
    const state = await a.page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      const f = w.enemies.find((e) => e.id === "foothill-0");
      const toggle = document.getElementById("lessons-toggle");
      const dless = document.getElementById("death-lesson");
      const after = document.getElementById("afterthought");
      const slips = Array.from(document.querySelectorAll(".slip-word"));
      return {
        flags: m.flags.all,
        tempoEnabled: w.tempoEnabled,
        learningEnabled: w.learningEnabled,
        toggleHidden: toggle.hidden,
        deathLessonText: dless.textContent,
        deathLessonVisible: dless.offsetParent !== null,
        afterthoughtText: after.textContent,
        afterthoughtShown: after.classList.contains("show"),
        slipWords: slips.map((el) => el.textContent),
        slipReady: f.slipReady,
        slipSeq: f.slipSeq,
        foeHp: f.hp,
        events: m.events.all.map((e) => e.kind),
      };
    });
    report.acts.A_defaultOff = {
      state,
      pass: state.flags.tempo === false && state.flags.learning === false
        && state.tempoEnabled === false && state.learningEnabled === false
        && state.toggleHidden === true
        && state.deathLessonText === "" && state.deathLessonVisible === false
        && state.afterthoughtText === "" && state.afterthoughtShown === false
        && state.slipWords.every((t) => t === "")
        && state.slipReady === false && state.slipSeq === 0
        && state.events.includes("sidestep") === false && state.events.includes("deathLesson") === false
        && state.foeHp < 100,
    };
    await closeAct(a);
  }

  // ───────────────────────── B. tempo：读枪·滑步 ─────────────────────────
  {
    const b = await newAct("B", `${base}/mountain.html?tempo=1`);
    await stageDuel(b.page);
    await equip(b.page, "2", "spear");
    await b.page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      const f = w.enemies.find((e) => e.id === "foothill-0");
      const p = w.player.body;
      const yaw = Math.atan2(f.body.x - p.x, f.body.z - p.z);
      w.player.yaw = yaw;
      m.aimAt(f.body.x, f.body.z);
      m.events.clear();
    });
    // 等名牌独立节点出现「滑步」药丸（准备态）。
    await b.page.waitForFunction(() => {
      const m = window.__mountain;
      const foe = m.world.enemies.find((e) => e.id === "foothill-0");
      const tags = Array.from(document.querySelectorAll(".enemy-tag"));
      const tag = tags.find((el) => el.querySelector("span")?.textContent === foe.name && el.querySelector("s.slip-word")?.textContent === "滑步");
      return !!tag && foe.slipReady === true && foe.slipT === 0;
    }, undefined, { timeout: 90000, polling: 30 });
    await b.page.waitForTimeout(250);
    const readySnap = await b.page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      const f = w.enemies.find((e) => e.id === "foothill-0");
      const p = w.player;
      const tag = Array.from(document.querySelectorAll(".enemy-tag")).find((el) => el.querySelector("s.slip-word")?.textContent === "滑步");
      const slipEl = tag?.querySelector("s.slip-word");
      const cs = slipEl ? getComputedStyle(slipEl) : null;
      return {
        flagsTempo: m.flags.all.tempo,
        weapon: p.weapon,
        playerAttackSeq: p.attackSeq,
        slipReady: f.slipReady,
        slipWord: slipEl?.textContent ?? null,
        slipWordVisible: !!slipEl && cs.display !== "none" && cs.visibility !== "hidden",
        slipFontSize: cs?.fontSize ?? null,
        foeX: f.body.x,
        foeZ: f.body.z,
        foeHp: f.hp,
        foeY: f.body.y,
        slipExposed: f.slipExposed,
        slipT: f.slipT,
      };
    });
    await shot(b.page, "flow-slip-ready.png");
    const before = await b.page.evaluate(() => {
      const w = window.__mountain.world;
      const f = w.enemies.find((e) => e.id === "foothill-0");
      return { x: f.body.x, z: f.body.z, y: f.body.y, hp: f.hp, attackSeq: w.player.attackSeq };
    });
    await attackOnce(b.page);
    await b.page.waitForFunction(([x, z]) => {
      const w = window.__mountain.world;
      const f = w.enemies.find((e) => e.id === "foothill-0");
      const ev = window.__mountain.events.all;
      const sidestep = ev.some((e) => e.kind === "sidestep" && e.fighter === f.id && e.attackSeq === w.player.attackSeq);
      return sidestep && (Math.hypot(f.body.x - x, f.body.z - z) >= 1.5 || f.slipT === 0);
    }, [before.x, before.z], { timeout: 90000, polling: 30 });
    const midSnap = await b.page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      const f = w.enemies.find((e) => e.id === "foothill-0");
      const sidestep = m.events.all.find((e) => e.kind === "sidestep" && e.fighter === f.id);
      return { sidestep: sidestep ?? null, slipT: f.slipT, slipMoved: f.slipMoved, slipExposed: f.slipExposed, slipSeq: f.slipSeq, attackSeq: w.player.attackSeq, x: f.body.x, z: f.body.z, y: f.body.y, hp: f.hp };
    });
    await shot(b.page, "flow-slip-moved.png");
    // 等第一枪完全结算（玩家回到 idle 且 cooldown 归零；滑步/露出都应结束）。
    await waitReady(b.page);
    await b.page.waitForFunction(() => {
      const f = window.__mountain.world.enemies.find((e) => e.id === "foothill-0");
      return f.slipT === 0 && f.slipExposed === 0;
    }, undefined, { timeout: 90000, polling: 30 });
    const afterMiss = await b.page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      const f = w.enemies.find((e) => e.id === "foothill-0");
      const ev = m.events.all;
      return {
        sidestepEvents: ev.filter((e) => e.kind === "sidestep").length,
        hitOnFoe: ev.some((e) => e.kind === "hit" && e.target === f.id),
        swingByPlayer: ev.some((e) => e.kind === "swing" && e.fighter === "player"),
        foeHp: f.hp,
        slipSeq: f.slipSeq,
        slipMoved: f.slipMoved,
        x: f.body.x,
        z: f.body.z,
        slipReady: f.slipReady,
      };
    });
    // 对照：运行时关 tempo，同一目标再刺一枪必中（不靠墙后复杂摆位）。
    await b.page.evaluate(() => {
      const m = window.__mountain;
      m.flags.set("tempo", false);
      const w = m.world;
      const f = w.enemies.find((e) => e.id === "foothill-0");
      const p = w.player.body;
      const yaw = Math.atan2(f.body.x - p.x, f.body.z - p.z);
      w.player.yaw = yaw;
      m.aimAt(f.body.x, f.body.z);
      m.events.clear();
    });
    await waitReady(b.page);
    await attackOnce(b.page);
    await b.page.waitForFunction(() => {
      const ev = window.__mountain.events.all;
      const w = window.__mountain.world;
      const f = w.enemies.find((e) => e.id === "foothill-0");
      return ev.some((e) => e.kind === "hit" && e.target === f.id) || (w.player.phase === "idle" && w.player.cooldown <= 0.001 && ev.some((e) => e.kind === "swing"));
    }, undefined, { timeout: 90000, polling: 30 });
    await b.page.waitForTimeout(200);
    const afterControl = await b.page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      const f = w.enemies.find((e) => e.id === "foothill-0");
      const ev = m.events.all;
      return { tempoEnabled: w.tempoEnabled, foeHp: f.hp, hitOnFoe: ev.some((e) => e.kind === "hit" && e.target === f.id), sidestep: ev.some((e) => e.kind === "sidestep") };
    });
    // 再开回 tempo，确认 toggle 不重填敌人（同一对象/顺序/[id]）。
    const runtime = await b.page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      const before = w.enemies.map((e) => e.id);
      const ref = w.enemies[0];
      m.flags.set("tempo", true);
      const after = w.enemies.map((e) => e.id);
      return { on: w.tempoEnabled, sameCount: before.length === after.length, sameIds: before.join(",") === after.join(","), sameRef: w.enemies[0] === ref };
    });
    const moved = Math.hypot(midSnap.x - before.x, midSnap.z - before.z);
    report.acts.B_tempoSlip = {
      readySnap,
      midSnap,
      afterMiss,
      afterControl,
      runtime,
      moved: +moved.toFixed(3),
      pass: readySnap.flagsTempo === true && readySnap.weapon === "spear"
        && readySnap.slipReady === true && readySnap.slipWord === "滑步" && readySnap.slipWordVisible === true
        && (parseFloat(readySnap.slipFontSize) >= 10.5)
        && midSnap.sidestep && midSnap.sidestep.fighter === "foothill-0"
        && midSnap.sidestep.attackSeq === before.attackSeq + 1 && midSnap.slipSeq === midSnap.sidestep.attackSeq
        && midSnap.slipMoved >= GATES.slipMovedMin
        && afterMiss.sidestepEvents === 1 && afterMiss.swingByPlayer === true && afterMiss.hitOnFoe === false
        && afterMiss.foeHp === before.hp
        && afterControl.tempoEnabled === false && afterControl.hitOnFoe === true && afterControl.sidestep === false && afterControl.foeHp < before.hp
        && runtime.on === true && runtime.sameCount === true && runtime.sameIds === true && runtime.sameRef === true,
    };
    await closeAct(b);
  }

  // ───────────────────────── C. tempo：剑不触发滑步 ─────────────────────────
  {
    const c = await newAct("C", `${base}/mountain.html?flags=tempo`);
    await stageDuel(c.page, { foeZ: 180.4 });
    await equip(c.page, "1", "sword");
    await c.page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      const f = w.enemies.find((e) => e.id === "foothill-0");
      const p = w.player.body;
      const yaw = Math.atan2(f.body.x - p.x, f.body.z - p.z);
      w.player.yaw = yaw;
      m.aimAt(f.body.x, f.body.z);
      m.events.clear();
    });
    await waitReady(c.page);
    await attackOnce(c.page);
    await c.page.waitForFunction(() => {
      const w = window.__mountain.world;
      const ev = window.__mountain.events.all;
      const f = w.enemies.find((e) => e.id === "foothill-0");
      return ev.some((e) => e.kind === "hit" && e.target === f.id) || (w.player.phase === "idle" && w.player.cooldown <= 0.001 && ev.some((e) => e.kind === "swing"));
    }, undefined, { timeout: 90000, polling: 30 });
    await c.page.waitForTimeout(200);
    const state = await c.page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      const f = w.enemies.find((e) => e.id === "foothill-0");
      const ev = m.events.all;
      return { tempoEnabled: w.tempoEnabled, weapon: w.player.weapon, sidestep: ev.some((e) => e.kind === "sidestep"), hitOnFoe: ev.some((e) => e.kind === "hit" && e.target === f.id), slipSeq: f.slipSeq, foeHp: f.hp, slipReady: f.slipReady };
    });
    report.acts.C_swordNoSlip = { state, pass: state.tempoEnabled === true && state.weapon === "sword" && state.sidestep === false && state.hitOnFoe === true && state.slipSeq === 0 && state.foeHp < 100 };
    await closeAct(c);
  }

  // ───────────────────────── D. learning：死亡余韵复盘 ─────────────────────────
  {
    const d = await newAct("D", `${base}/mountain.html?lessons=1`);
    // 背对近战被击杀夹具：玩家 yaw=0（朝 +z 背对敌人），敌人 (0,180) 朝 +z 砍；hp=1。
    await stageDuel(d.page, { foeZ: 180.8, playerHp: 1, playerYaw: 0 });
    await strikeFoe(d.page);
    const deathSnap = await d.page.waitForFunction(() => {
      const m = window.__mountain;
      const ev = m.events.all;
      const lesson = ev.find((e) => e.kind === "deathLesson");
      if (!lesson) return false;
      const dless = document.getElementById("death-lesson");
      const screen = document.getElementById("death");
      return {
        lesson,
        deathVisible: screen.classList.contains("show"),
        shortText: dless.textContent,
        shortDisplay: getComputedStyle(dless).display,
        afterText: document.getElementById("afterthought").textContent,
        toggleHidden: document.getElementById("lessons-toggle").hidden,
        toggleText: document.getElementById("lessons-toggle").textContent,
        toast: document.getElementById("toast").textContent,
        hp: m.world.player.hp,
      };
    }, undefined, { timeout: 30000, polling: 15 }).then((h) => h.jsonValue());
    await shot(d.page, "flow-death.png");
    await waitRespawn(d.page);
    const tRespawn = Date.now();
    await d.page.waitForFunction(() => {
      const el = document.getElementById("afterthought");
      return el.classList.contains("show") && el.textContent.length > 0;
    }, undefined, { timeout: 60000, polling: 25 });
    const afterShownAt = Date.now();
    // CSS 淡入 360ms：等透明度到位后再读样式，否则抓到的是过渡首帧（visibility 仍为 hidden）。
    await d.page.waitForFunction(() => {
      const cs = getComputedStyle(document.getElementById("afterthought"));
      return cs.visibility === "visible" && parseFloat(cs.opacity) >= 0.95;
    }, undefined, { timeout: 5000, polling: 25 });
    const afterSnapRaw = await d.page.evaluate(() => {
      const el = document.getElementById("afterthought");
      return {
        text: el.textContent,
        shown: el.classList.contains("show"),
        visible: getComputedStyle(el).visibility,
        opacity: getComputedStyle(el).opacity,
        shortText: document.getElementById("death-lesson").textContent,
        toast: document.getElementById("toast").textContent,
        lessonsToggle: document.getElementById("lessons-toggle").textContent,
        aria: document.getElementById("lessons-toggle").getAttribute("aria-pressed"),
      };
    });
    const afterSnap = { ...afterSnapRaw, elapsedMs: afterShownAt - tRespawn };
    const tShown = Date.now();
    await shot(d.page, "flow-afterthought.png");
    const hideSnap = await d.page.waitForFunction(() => {
      const el = document.getElementById("afterthought");
      return !el.classList.contains("show") && el.textContent === "";
    }, undefined, { timeout: 90000, polling: 50 }).then(() => ({ elapsedMs: Date.now() - tShown, hiddenAfterRespawnMs: Date.now() - tRespawn }));

    // 关闭复盘开关后再次死亡：开关只在开始页可选——回开始页关闭，再进山。world 仍发 deathLesson，但 DOM 不显示短句/余韵。
    await d.page.reload({ waitUntil: "load", timeout: 180000 });
    await d.page.waitForFunction(() => !document.getElementById("start-go").disabled, undefined, { timeout: 180000 });
    const toggleOnStart = await d.page.evaluate(() => ({
      hidden: document.getElementById("lessons-toggle").hidden,
      visible: document.getElementById("lessons-toggle").offsetParent !== null,
      text: document.getElementById("lessons-toggle").textContent,
    }));
    await d.page.click("#lessons-toggle");
    const toggleOff = await d.page.evaluate(() => ({
      text: document.getElementById("lessons-toggle").textContent,
      aria: document.getElementById("lessons-toggle").getAttribute("aria-pressed"),
      stored: localStorage.getItem("yicun.mountain.lessons"),
    }));
    await d.page.click("#start-go");
    await d.page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.1, undefined, { timeout: 60000, polling: 50 });
    await d.page.mouse.move(viewport.width / 2, viewport.height / 2);
    await stageDuel(d.page, { foeZ: 180.8, playerHp: 1, playerYaw: 0 });
    await strikeFoe(d.page);
    const deathOff = await d.page.waitForFunction(() => {
      const m = window.__mountain;
      const ev = m.events.all;
      if (!ev.some((e) => e.kind === "deathLesson")) return false;
      return {
        lesson: ev.find((e) => e.kind === "deathLesson"),
        shortText: document.getElementById("death-lesson").textContent,
        deathVisible: document.getElementById("death").classList.contains("show"),
        afterText: document.getElementById("afterthought").textContent,
        afterShown: document.getElementById("afterthought").classList.contains("show"),
      };
    }, undefined, { timeout: 30000, polling: 15 }).then((h) => h.jsonValue());
    await d.page.waitForFunction(() => window.__mountain.events.all.some((e) => e.kind === "respawn"), undefined, { timeout: 60000, polling: 20 });
    await d.page.waitForTimeout(3200);
    const afterOff = await d.page.evaluate(() => ({
      afterText: document.getElementById("afterthought").textContent,
      afterShown: document.getElementById("afterthought").classList.contains("show"),
      shortText: document.getElementById("death-lesson").textContent,
    }));
    // reload：开关偏好持久化为关。
    await d.page.reload({ waitUntil: "load", timeout: 180000 });
    await d.page.waitForFunction(() => !document.getElementById("start-go").disabled, undefined, { timeout: 180000 });
    const persisted = await d.page.evaluate(() => ({
      flagsLearning: window.__mountain.flags.all.learning,
      toggleHidden: document.getElementById("lessons-toggle").hidden,
      text: document.getElementById("lessons-toggle").textContent,
      aria: document.getElementById("lessons-toggle").getAttribute("aria-pressed"),
    }));
    // 清理偏好，避免影响同浏览器后续人工试玩。
    await d.page.evaluate(() => localStorage.removeItem("yicun.mountain.lessons"));

    report.acts.D_learningPostmortem = {
      deathSnap,
      afterSnap,
      hideSnap,
      toggleOnStart,
      toggleOff,
      deathOff,
      afterOff,
      persisted,
      pass: deathSnap.lesson.lessonId === "back" && deathSnap.deathVisible === true
        && deathSnap.shortText === GATES.shortText && deathSnap.shortDisplay !== "none"
        && deathSnap.afterText === ""
        && deathSnap.toggleHidden === false && deathSnap.toggleText === "复盘提示：开"
        && afterSnap && afterSnap.text === GATES.fullText && afterSnap.shown === true && afterSnap.visible === "visible"
        && afterSnap.shortText === "" && afterSnap.toast !== GATES.fullText
        && afterSnap.elapsedMs >= GATES.afterthoughtVisibleMinMs && afterSnap.elapsedMs <= GATES.afterthoughtVisibleMaxMs
        && hideSnap.elapsedMs >= 2500 && hideSnap.elapsedMs <= 12000
        && hideSnap.hiddenAfterRespawnMs >= 7600 && hideSnap.hiddenAfterRespawnMs <= 9200
        && toggleOnStart.hidden === false && toggleOnStart.visible === true && toggleOnStart.text === "复盘提示：开"
        && toggleOff.text === "复盘提示：关" && toggleOff.aria === "false" && toggleOff.stored === "0"
        && deathOff.lesson.lessonId === "back" && deathOff.shortText === "" && deathOff.deathVisible === true
        && afterOff.afterText === "" && afterOff.afterShown === false && afterOff.shortText === ""
        && persisted.flagsLearning === true && persisted.toggleHidden === false
        && persisted.text === "复盘提示：关" && persisted.aria === "false",
    };
    await closeAct(d);
  }

  // ───────────────────────── E. learning：重复抑制 + 运行时 flag 清理 ─────────────────────────
  {
    const e = await newAct("E", `${base}/mountain.html?lessons=1`);
    // 第 1 次背刺：死亡页短句 + 回检查点后完整余韵。
    const death1 = await killBack(e.page);
    await waitRespawn(e.page);
    const after1 = await waitAfterthoughtShown(e.page);
    // 余韵显示中运行时关 learning：清 timer/文本/隐藏，不重填敌人；重开恢复可见。
    const toggleRuntime = await e.page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      const ids = w.enemies.map((x) => x.id).join(",");
      const ref = w.enemies[0];
      const count = w.enemies.length;
      const sameEnemies = () => w.enemies.length === count && w.enemies[0] === ref && w.enemies.map((x) => x.id).join(",") === ids;
      const snap = () => ({
        worldLearning: w.learningEnabled,
        afterText: document.getElementById("afterthought").textContent,
        afterShown: document.getElementById("afterthought").classList.contains("show"),
        shortText: document.getElementById("death-lesson").textContent,
        toggleHidden: document.getElementById("lessons-toggle").hidden,
        sameEnemies: sameEnemies(),
      });
      m.flags.set("learning", false);
      const off = snap();
      m.flags.set("learning", true);
      const on = snap();
      return { off, on };
    });
    // 第 2 次同因死亡：仍显示完整余韵（连续第 2 次）。
    const death2 = await killBack(e.page);
    await waitRespawn(e.page);
    const after2 = await waitAfterthoughtShown(e.page);
    // 第 3 次同因死亡：死亡页仍有短句；但余韵不再显示（连续第 3 次起只留短句）。
    const death3 = await killBack(e.page);
    await waitRespawn(e.page);
    await e.page.waitForTimeout(3400);
    const after3 = await e.page.evaluate(() => ({
      afterText: document.getElementById("afterthought").textContent,
      afterShown: document.getElementById("afterthought").classList.contains("show"),
      shortText: document.getElementById("death-lesson").textContent,
    }));

    report.acts.E_learningRepeatAndRuntime = {
      death1,
      after1,
      toggleRuntime,
      death2,
      after2,
      death3,
      after3,
      pass: death1.lesson.lessonId === "back" && death1.shortText === GATES.shortText && death1.shortDisplay !== "none"
        && after1.text === GATES.fullText && after1.shown === true && after1.toggleVisible === true
        && toggleRuntime.off.worldLearning === false && toggleRuntime.off.afterText === ""
        && toggleRuntime.off.afterShown === false && toggleRuntime.off.shortText === ""
        && toggleRuntime.off.toggleHidden === true && toggleRuntime.off.sameEnemies === true
        && toggleRuntime.on.worldLearning === true && toggleRuntime.on.afterText === ""
        && toggleRuntime.on.afterShown === false && toggleRuntime.on.toggleHidden === false
        && toggleRuntime.on.sameEnemies === true
        && death2.lesson.lessonId === "back" && death2.shortText === GATES.shortText
        && after2.text === GATES.fullText && after2.shown === true
        && death3.lesson.lessonId === "back" && death3.shortText === GATES.shortText && death3.deathVisible === true
        && death3.events.includes("deathLesson") && death3.events.includes("died")
        && after3.afterText === "" && after3.afterShown === false && after3.shortText === "",
    };
    await closeAct(e);
  }
} catch (e) {
  report.error = String(e?.stack ?? e);
} finally {
  report.finishedAt = new Date().toISOString();
  report.env.loadAfter = readLoad();
  report.ok = !report.error && report.errors.length === 0
    && report.build.withinCap && report.build.withinDelta && report.build.match
    && Object.values(report.acts).every((a) => a.pass);
  writeFileSync(`${outDir}/mountain-flow-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({
    ok: report.ok,
    error: report.error,
    errors: report.errors,
    acts: Object.fromEntries(Object.entries(report.acts).map(([k, v]) => [k, v.pass])),
    build: { raw: report.build.rawBytes, gzip: report.build.gzipLevel6Bytes, delta: report.build.gzipDeltaBytes, sha: report.build.diskSha256?.slice(0, 12), httpMatch: report.build.match },
    load: report.env.loadAfter,
  }, null, 1));
  await browser.close();
}
