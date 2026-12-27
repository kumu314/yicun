// v2 完整版验收探针：裸 URL（无任何参数）= 完整体验 + 四兵器独有动词（真实浏览器 + 真实键鼠）。
//   A) 默认 URL：flags 全开（full/secrets/enemies/weather/siege/tempo/learning/slope）、world.fullEnabled、
//      terrain.v2、导演 3 人 / 0.45 s、七类敌人齐全、伤害系数 0.42/0.5、箭袋行与复盘开关可见、
//      首条兵器提示「剑 · 弹反与拨箭」；运行时 flags.set("full", false/true) 往返。
//   B) 剑：真实右键举守 → 敌人白招被弹反 → 反击窗开启 → 左键反击命中 ×1.6（42）并额外削破绽 +25。
//   C) 鞭：真实长按左键 → 第二击重扫缴械 → disarm 事件、enemies 状态字「缴械」、disarmed > 0。
//   D) 弓：真实左键射箭 → 命中起手中的敌人 → arrowHit.interrupt 打断；长按到重箭 → ×1.55 伤害、
//      打断更久、破绽 +30。
//
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-full.mjs [baseUrl]
// 产出：D:/opencode_temp/shots/mountain-full-report.json + full-*.png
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
  allFlags: ["full", "secrets", "enemies", "weather", "siege", "tempo", "learning", "slope"],
  allKinds: ["saber-bandit", "spear-guard", "archer", "shield-bandit", "swift-bandit", "gong-ringer", "posted-archer"],
  directorMax: 3,
  directorGap: 0.45,
  minionDamageScale: 0.42,
  bossDamageScale: 0.5,
  swordRiposteDamage: 42,
  ripostePosture: 25,
  parryPosture: 40,
  arrowDamage: 24,
  heavyArrowDamage: 37.2,
  interruptPosture: 20,
  heavyInterruptPosture: 30,
  interruptStagger: 0.45,
  heavyInterruptStagger: 0.7,
  swordTipPrefix: "剑 · 弹反与拨箭",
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
  probe: "scripts/mountain-full.mjs",
  base,
  startedAt: new Date().toISOString(),
  env: { platform: process.platform, release: os.release(), node: process.version, headed, viewport, dpr, loadBefore: readLoad() },
  gates: GATES,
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
    diskSha256: buildGuard.disk.sha256,
    httpSha256: buildGuard.http.sha256,
    match: buildGuard.match,
    withinCap: buildGuard.disk.gzipLevel6Bytes <= GATES.gzipCapBytes,
  };
} catch (e) {
  report.error = String(e?.message ?? e);
  writeFileSync(`${outDir}/mountain-full-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.error(JSON.stringify({ ok: false, error: report.error }, null, 1));
  process.exit(1);
}

let browser;
async function newAct(label, url, beforeStart) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: dpr });
  const page = await context.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push("pageerror: " + e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/favicon/.test(m.text())) errs.push("console: " + m.text());
  });
  await page.goto(url, { waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => !document.getElementById("start-go").disabled, undefined, { timeout: 180000 });
  if (beforeStart) {
    await beforeStart(page);
    await page.reload({ waitUntil: "load", timeout: 180000 });
    await page.waitForFunction(() => !document.getElementById("start-go").disabled, undefined, { timeout: 180000 });
  }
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

const waitReady = (page) => page.waitForFunction(() => {
  const p = window.__mountain.world.player;
  return !p.dead && p.phase === "idle" && p.cooldown <= 0.001 && p.rollTimer <= 0 && p.stagger <= 0;
}, undefined, { timeout: 90000, polling: 30 });

async function equip(page, key, weapon) {
  await page.keyboard.press(key);
  await page.waitForFunction((w) => window.__mountain.world.player.weapon === w, weapon, { timeout: 90000, polling: 30 });
  await waitReady(page);
}

// 在玩家周围摆 1 名敌人，其余移走；玩家回满血、镜头对准。
const setupArena = (page, spot) =>
  page.evaluate((spot) => {
    const m = window.__mountain;
    const w = m.world;
    const p = w.player;
    const b = p.body;
    const px = 0;
    const pz = 196;
    b.x = px; b.z = pz; b.y = w.world.heightAt(px, pz);
    b.vx = 0; b.vy = 0; b.vz = 0;
    b.stamina = b.maxStamina ?? 100;
    p.hp = p.maxHp; p.dead = false; p.stagger = 0; p.guard = false; p.guardAge = 0;
    p.phase = "idle"; p.cooldown = 0; p.comboLeft = 0; p.invulnerable = 0;
    p.heavy = false; p.attackKind = "normal"; p.riposte = 0; p.disarmed = 0;
    p.parryWindow = spot.parryWindow ?? 0.15;
    let chosen = null;
    for (const e of w.enemies) {
      if (e.id !== spot.id) {
        e.dead = true;
        e.body.x = 900;
        e.body.z = 900;
        continue;
      }
      chosen = e;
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
      e.yaw = Math.atan2(px - e.body.x, pz - e.body.z);
      e.riposte = 0;
      e.disarmed = 0;
      e.posture = 0;
      e.executable = 0;
    }
    if (!chosen) throw new Error("arena enemy not found: " + spot.id);
    m.aimAt(chosen.body.x, chosen.body.z);
    m.events.clear();
    return { id: chosen.id, kind: chosen.kind, hp: chosen.hp, maxHp: chosen.maxHp };
  }, spot);

const findEnemyId = (page, kind) => page.evaluate((kind) => {
  const e = window.__mountain.world.enemies.find((x) => x.kind === kind && !x.boss && x.id.startsWith("foothill-"));
  return e ? e.id : null;
}, kind);

try {
  browser = await launchGameBrowser({ headless: !headed, args: CHROME_ARGS });

  // ───────────────────────── A. 默认 URL = 完整体验 ─────────────────────────
  {
    // 预置 trainingHint=1（跳过开局木人提示，避免低帧率下 11 s toast 拖长），让首条兵器提示（剑）立刻出现。
    const A = await newAct("A", `${base}/mountain.html`, (page) => page.evaluate(() => {
      localStorage.clear();
      localStorage.setItem("yicun.mountain.trainingHint", "1");
    }));
    const page = A.page;
    await page.waitForFunction((prefix) => {
      const t = document.getElementById("toast");
      return t && t.classList.contains("show") && (t.textContent ?? "").startsWith(prefix);
    }, GATES.swordTipPrefix, { timeout: 8000, polling: 40 }).catch(() => {});
    const state = await page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      const toast = document.getElementById("toast");
      const quiverRow = document.getElementById("quiver-row");
      const lessons = document.getElementById("lessons-toggle");
      return {
        flags: m.flags.all,
        fullEnabled: w.fullEnabled,
        terrainV2: w.world.v2 ?? null,
        enabled: {
          secrets: w.secretsEnabled, enemies: w.enemiesEnabled, siege: w.siegeEnabled,
          tempo: w.tempoEnabled, learning: w.learningEnabled, slope: w.slopeEnabled,
        },
        combat: m.combat.state,
        combatEnabled: m.combat.enabled,
        weatherEnabled: m.weather.enabled,
        director: m.enemies.director,
        roster: m.enemies.roster.map((e) => ({ id: e.id, kind: e.kind, name: e.name })),
        scales: w.enemies.map((e) => ({ kind: e.kind, boss: e.boss, damageScale: e.damageScale })),
        quiverHidden: quiverRow.hidden,
        quiverDisplay: getComputedStyle(quiverRow).display,
        lessonsHidden: lessons.hidden,
        toastText: toast.textContent ?? "",
        toastShown: toast.classList.contains("show"),
        weatherState: m.weather.state,
      };
    });
    await shot(page, "full-default-start.png");
    // 运行时 full 往返：不换 terrain 对象、不消耗 rng。
    const toggle = await page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      const terrainBefore = w.world;
      const rngBefore = w.enemies.map((e) => e.rngState);
      m.flags.set("full", false);
      const off = {
        fullEnabled: w.fullEnabled,
        v2: w.world.v2,
        max: w.director.maxAttackers,
        gap: w.director.gap,
        scale: w.enemies.find((e) => e.kind === "saber-bandit" && !e.boss)?.damageScale ?? null,
        sameTerrain: w.world === terrainBefore,
      };
      m.flags.set("full", true);
      const on = {
        fullEnabled: w.fullEnabled,
        v2: w.world.v2,
        max: w.director.maxAttackers,
        gap: w.director.gap,
        scale: w.enemies.find((e) => e.kind === "saber-bandit" && !e.boss)?.damageScale ?? null,
        sameRng: w.enemies.every((e, i) => e.rngState === rngBefore[i]),
      };
      return { off, on };
    });
    const kinds = [...new Set(state.roster.map((e) => e.kind))];
    const minion = state.scales.find((s) => s.kind === "saber-bandit" && !s.boss);
    const boss = state.scales.find((s) => s.boss);
    const swift = state.scales.find((s) => s.kind === "swift-bandit");
    const ringer = state.scales.find((s) => s.kind === "gong-ringer");
    const checks = {
      flagsAllOn: GATES.allFlags.every((k) => state.flags[k] === true),
      worldOn: state.fullEnabled === true && state.terrainV2 === true && state.combatEnabled === true
        && Object.values(state.enabled).every((v) => v === true),
      weatherOn: state.weatherEnabled === true,
      kindsAll: GATES.allKinds.every((k) => kinds.includes(k)),
      directorV2: state.director.maxAttackers === GATES.directorMax && Math.abs(state.director.gap - GATES.directorGap) < 1e-9
        && state.combat.directorMax === GATES.directorMax && Math.abs(state.combat.directorGap - GATES.directorGap) < 1e-9,
      scales: minion && Math.abs(minion.damageScale - GATES.minionDamageScale) < 1e-9
        && boss && Math.abs(boss.damageScale - GATES.bossDamageScale) < 1e-9
        && swift && Math.abs(swift.damageScale - 1.1) < 1e-9
        && ringer && Math.abs(ringer.damageScale - 0.2) < 1e-9,
      hud: state.quiverHidden === false && state.quiverDisplay !== "none" && state.lessonsHidden === false,
      swordTip: state.toastShown === true && state.toastText.startsWith(GATES.swordTipPrefix),
      runtimeOff: toggle.off.fullEnabled === false && toggle.off.v2 === false && toggle.off.max === 2
        && Math.abs(toggle.off.gap - 0.7) < 1e-9 && toggle.off.scale !== null && Math.abs(toggle.off.scale - 0.34) < 1e-9 && toggle.off.sameTerrain === true,
      runtimeOn: toggle.on.fullEnabled === true && toggle.on.v2 === true && toggle.on.max === 3
        && Math.abs(toggle.on.gap - 0.45) < 1e-9 && toggle.on.scale !== null && Math.abs(toggle.on.scale - 0.42) < 1e-9 && toggle.on.sameRng === true,
    };
    report.acts.A = { pass: Object.values(checks).every(Boolean), checks, state: { ...state, roster: state.roster.length, kinds }, toggle };
    await closeAct(A);
  }

  // ───────────────────────── B. 剑：弹反 → 反击窗 → 反击命中 ─────────────────────────
  {
    const B = await newAct("B", `${base}/mountain.html`);
    const page = B.page;
    await equip(page, "1", "sword");
    const id = await findEnemyId(page, "saber-bandit");
    // 夹具：把玩家弹反窗放宽到 1.5 s（真实值 0.15/0.21 s 由 logic.mjs 精确断言）——
    // 100% CPU 负载下帧率可低到 5 fps，guardAge 按真实时钟计，不放宽会在窗口外才按下。
    await setupArena(page, { id, dx: 0, dz: -1.5, aggro: 999, leash: 999, cooldown: 0, parryWindow: 1.5 });
    await page.evaluate(() => window.__mountain.aimAt(window.__mountain.world.enemies.find((e) => !e.dead).body.x, window.__mountain.world.enemies.find((e) => !e.dead).body.z));
    // 等敌人白招进入最后 ≤0.20 s（单帧世界步进 ≤0.05 s，不会跨过零点），在页面内按帧派发右键 pointerdown 举守：
    // 与真实右键同一条输入路径（canvas pointerdown → guardHeld/guardPressedAt），避免跨进程派发延迟。
    const press = await page.evaluate((id) => new Promise((resolve, reject) => {
      const deadline = performance.now() + 20000;
      const tick = () => {
        const m = window.__mountain;
        const e = m.world.enemies.find((x) => x.id === id);
        if (e && e.phase === "windup" && e.timer <= 0.20) {
          const canvas = document.getElementById("stage");
          canvas.dispatchEvent(new PointerEvent("pointerdown", { button: 2, pointerType: "mouse", clientX: 640, clientY: 360, bubbles: true }));
          resolve({ timer: e.timer, at: performance.now() });
          return;
        }
        if (performance.now() > deadline) { reject(new Error("windup timeout")); return; }
        requestAnimationFrame(tick);
      };
      tick();
    }), id);
    await page.waitForFunction(() => window.__mountain.events.all.some((ev) => ev.kind === "parry"), undefined, { timeout: 5000, polling: 8 });
    const afterParry = await page.evaluate((id) => {
      const m = window.__mountain;
      const e = m.world.enemies.find((x) => x.id === id);
      return {
        events: m.events.all.map((ev) => ev.kind),
        riposte: m.world.player.riposte,
        playerPosture: m.world.player.posture,
        enemyStagger: e.stagger,
        enemyPosture: e.posture,
        enemyPhase: e.phase,
        enemyHp: e.hp,
      };
    }, id);
    await page.evaluate(() => window.dispatchEvent(new PointerEvent("pointerup", { button: 2, pointerType: "mouse", bubbles: true })));
    // 立即反击：左键按住到起手，再松手（窗口 2.2 s，足够覆盖 0.7 s 剑起手）。
    await page.mouse.down({ button: "left" });
    await page.waitForFunction(() => {
      const p = window.__mountain.world.player;
      return p.phase !== "idle" || p.rollTimer > 0;
    }, undefined, { timeout: 9000, polling: 8 });
    await page.mouse.up({ button: "left" });
    await page.waitForFunction(() => window.__mountain.events.all.some((ev) => ev.kind === "hit" && ev.riposte === true), undefined, { timeout: 9000, polling: 8 });
    const afterHit = await page.evaluate((id) => {
      const m = window.__mountain;
      const e = m.world.enemies.find((x) => x.id === id);
      const hit = m.events.all.find((ev) => ev.kind === "hit" && ev.riposte === true);
      return {
        hit,
        riposte: m.world.player.riposte,
        enemyPosture: e.posture,
        enemyHp: e.hp,
        enemyExecutable: e.executable,
        floatTexts: [...document.querySelectorAll(".float-number")].map((n) => ({ text: n.textContent, cls: n.className })),
      };
    }, id);
    await shot(page, "full-riposte-hit.png");
    const checks = {
      parry: afterParry.events.includes("parry") && afterParry.riposte > 1.0 && afterParry.riposte <= 2.2,
      // 既有规则：弹反让防守方（玩家）自身破绽 +40；攻击者硬直 0.9 s 且不掉血。
      parryEnemy: afterParry.enemyPhase === "idle" && afterParry.enemyStagger > 0 && afterParry.enemyHp === 100
        && afterParry.enemyPosture === 0 && afterParry.playerPosture === GATES.parryPosture,
      riposteHit: !!afterHit.hit && afterHit.hit.damage === GATES.swordRiposteDamage && afterHit.hit.riposte === true,
      // v2 反击：消耗窗口，并给被命中的敌人额外削破绽 +25。
      riposteConsumed: afterHit.riposte === 0 && afterHit.enemyPosture === GATES.ripostePosture,
      riposteHp: afterHit.enemyHp === 100 - GATES.swordRiposteDamage,
      float: afterHit.floatTexts.some((f) => f.cls.includes("riposte") && f.text.includes("反击")),
    };
    report.acts.B = { pass: Object.values(checks).every(Boolean), checks, press, afterParry, afterHit };
    await closeAct(B);
  }

  // ───────────────────────── C. 鞭：长按重扫缴械 ─────────────────────────
  {
    const C = await newAct("C", `${base}/mountain.html`);
    const page = C.page;
    await equip(page, "3", "whip");
    const id = await findEnemyId(page, "saber-bandit");
    await setupArena(page, { id, dx: 0, dz: -1.8, aggro: 0.1, leash: 0.1, cooldown: 0 });
    await page.evaluate(() => window.__mountain.aimAt(window.__mountain.world.enemies.find((e) => !e.dead).body.x, window.__mountain.world.enemies.find((e) => !e.dead).body.z));
    await page.mouse.down({ button: "left" });
    let disarmAt = null;
    try {
      // 页面内按帧等 disarm 事件并同时抓飘字（飘字寿命约 1 s，跨进程读回可能已消失）。
      disarmAt = await page.evaluate((id) => new Promise((resolve, reject) => {
        const deadline = performance.now() + 40000;
        const tick = () => {
          const m = window.__mountain;
          const ev = m.events.all.find((e) => e.kind === "disarm" && e.target === id);
          if (ev) {
            const floats = [...document.querySelectorAll(".float-number")].map((n) => ({ text: n.textContent, cls: n.className }));
            resolve({ ev, floats });
            return;
          }
          if (performance.now() > deadline) { reject(new Error("disarm timeout")); return; }
          requestAnimationFrame(tick);
        };
        tick();
      }), id);
    } finally {
      await page.mouse.up({ button: "left" });
    }
    // 名牌状态字由渲染帧刷新：等它变成「缴械」再读（高负载下最多等 3 s）。
    await page.waitForFunction(() => [...document.querySelectorAll(".enemy-tag.disarmed u")].some((u) => u.textContent === "缴械"), undefined, { timeout: 3000, polling: 40 }).catch(() => {});
    const state = await page.evaluate((id) => {
      const m = window.__mountain;
      const e = m.world.enemies.find((x) => x.id === id);
      const tag = [...document.querySelectorAll(".enemy-tag")].find((t) => t.querySelector("span")?.textContent === e.name && t.style.display !== "none");
      return {
        events: m.events.all.map((ev) => ({ kind: ev.kind, target: ev.target, fighter: ev.fighter })),
        disarmEvent: m.events.all.find((ev) => ev.kind === "disarm") ?? null,
        hits: m.events.all.filter((ev) => ev.kind === "hit").map((ev) => ev.damage),
        enemy: { hp: e.hp, disarmed: e.disarmed, phase: e.phase, stagger: e.stagger, posture: e.posture },
        combatDisarmed: m.combat.state.disarmed,
        tagText: tag?.querySelector("u")?.textContent ?? null,
        tagClass: tag?.className ?? null,
      };
    }, id);
    await shot(page, "full-disarm.png");
    const checks = {
      disarmEvent: !!state.disarmEvent && state.disarmEvent.target === id,
      disarmed: state.enemy.disarmed > 0 && state.enemy.disarmed <= 3.2 && state.enemy.phase === "idle",
      combat: state.combatDisarmed.some((d) => d.id === id),
      tag: state.tagText === "缴械" && (state.tagClass ?? "").includes("disarmed"),
      float: !!disarmAt && disarmAt.floats.some((f) => f.cls.includes("disarm") && f.text === "缴械"),
      heavySwing: state.hits.length >= 2 && state.hits[0] === 26 && state.hits[1] === 35,
    };
    report.acts.C = { pass: Object.values(checks).every(Boolean), checks, state, disarmAt };
    await closeAct(C);
  }

  // ───────────────────────── D. 弓：打断起手 + 长按重箭 ─────────────────────────
  {
    const D = await newAct("D", `${base}/mountain.html`);
    const page = D.page;
    await equip(page, "4", "bow");
    const id = await findEnemyId(page, "saber-bandit");
    await setupArena(page, { id, dx: 0, dz: -6, aggro: 0.1, leash: 0.1, cooldown: 0, hp: 100 });
    await page.evaluate(() => window.__mountain.aimAt(window.__mountain.world.enemies.find((e) => !e.dead).body.x, window.__mountain.world.enemies.find((e) => !e.dead).body.z));
    // 夹具：让敌人停在起手（1.4 s），箭飞到（约 0.5 s）仍在 windup 内。
    const holdWindup = (page, id, timer) => page.evaluate(([id, timer]) => {
      const e = window.__mountain.world.enemies.find((x) => x.id === id);
      e.phase = "windup";
      e.timer = timer;
      e.comboLeft = 2;
      e.stagger = 0;
      e.cooldown = 0;
      e.attackKind = "normal";
      return { phase: e.phase, timer: e.timer };
    }, [id, timer]);
    // 弓起手 1.8 s + 箭程约 0.5 s：把敌人起手夹具放到 3.5 s，保证箭到仍在 windup 内。
    await holdWindup(page, id, 3.5);
    // 轻箭：短按——按住到玩家真正起手（低帧率下固定 90 ms 可能落在两帧之间被吞）。
    await page.mouse.down({ button: "left" });
    await page.waitForFunction(() => {
      const p = window.__mountain.world.player;
      return p.phase !== "idle" || p.rollTimer > 0;
    }, undefined, { timeout: 9000, polling: 8 });
    await page.mouse.up({ button: "left" });
    // 页面内按帧捕获命中瞬间的硬直（跨进程读回时硬直可能已衰减完）。
    const light = await page.evaluate((id) => new Promise((resolve, reject) => {
      const deadline = performance.now() + 30000;
      const tick = () => {
        const m = window.__mountain;
        const hit = m.events.all.find((ev) => ev.kind === "arrowHit" && ev.target === id);
        if (hit) {
          const e = m.world.enemies.find((x) => x.id === id);
          resolve({ hit, enemy: { hp: e.hp, phase: e.phase, stagger: e.stagger, posture: e.posture, comboLeft: e.comboLeft, cooldown: e.cooldown } });
          return;
        }
        if (performance.now() > deadline) { reject(new Error("light arrow timeout")); return; }
        requestAnimationFrame(tick);
      };
      tick();
    }), id);
    // 重箭：按住左键不放——第一箭（已射）之后下一箭 heavy；在页面内按帧捕获重箭并同时把敌人
    // 重新摆回起手（高负载下跨进程往返可能比 0.5 s 箭程更慢，故捕获 + 摆位 + 等命中一次做完）。
    await waitReady(page);
    await page.mouse.down({ button: "left" });
    let heavyArrow = null;
    let heavyAtHit = null;
    try {
      const captured = await page.evaluate((id) => new Promise((resolve, reject) => {
        const deadline = performance.now() + 60000;
        let cap = null;
        const tick = () => {
          const m = window.__mountain;
          const a = m.world.arrows.find((x) => x.heavy === true && x.team === "player");
          if (a && !cap) {
            cap = { id: a.id, damage: a.damage, heavy: a.heavy, owner: a.owner, team: a.team };
            const e = m.world.enemies.find((x) => x.id === id);
            if (e) { e.phase = "windup"; e.timer = 1.4; e.comboLeft = 2; e.stagger = 0; e.cooldown = 0; e.attackKind = "normal"; }
          }
          if (cap) {
            const hit = m.events.all.find((ev) => ev.kind === "arrowHit" && ev.target === id && ev.interrupt === true && Math.abs(ev.damage - cap.damage) < 0.01);
            if (hit) { resolve({ cap, hit, staggerAtHit: m.world.enemies.find((x) => x.id === id)?.stagger ?? 0 }); return; }
          }
          if (performance.now() > deadline) { reject(new Error("heavy arrow timeout captured=" + JSON.stringify(cap))); return; }
          requestAnimationFrame(tick);
        };
        tick();
      }), id);
      heavyArrow = captured.cap;
      heavyAtHit = { stagger: captured.staggerAtHit, hit: captured.hit };
    } finally {
      await page.mouse.up({ button: "left" });
    }
    const heavy = await page.evaluate((id) => {
      const m = window.__mountain;
      const e = m.world.enemies.find((x) => x.id === id);
      const hits = m.events.all.filter((ev) => ev.kind === "arrowHit" && ev.target === id);
      return { hits, enemy: { hp: e.hp, phase: e.phase, stagger: e.stagger, posture: e.posture, comboLeft: e.comboLeft } };
    }, id);
    // 长按期间会先射出一支普通箭（第二箭才是重箭），按伤害/打断标记挑出重箭命中。
    const heavyHit = heavy.hits.find((h) => h.interrupt === true && Math.abs(h.damage - GATES.heavyArrowDamage) < 0.01);
    const checks = {
      lightHit: !!light.hit && light.hit.interrupt === true && light.hit.damage === GATES.arrowDamage,
      // 捕获帧在命中帧之后 1 帧，硬直已衰减 ≤1 个世界步（≤0.05 s），留 0.12 s 容差。
      lightInterrupt: light.enemy.phase === "idle" && light.enemy.stagger >= GATES.interruptStagger - 0.12
        && light.enemy.posture === GATES.interruptPosture && light.enemy.comboLeft === 0 && light.enemy.hp === 100 - GATES.arrowDamage,
      heavyArrow: !!heavyArrow && heavyArrow.heavy === true && heavyArrow.owner === "player"
        && Math.abs(heavyArrow.damage - GATES.heavyArrowDamage) < 1e-6,
      heavyHit: !!heavyHit,
      heavyInterrupt: heavy.enemy.phase === "idle" && heavyAtHit && heavyAtHit.stagger >= GATES.heavyInterruptStagger - 0.12
        && heavy.enemy.posture === GATES.interruptPosture + GATES.heavyInterruptPosture,
      heavyHp: Math.abs(heavy.enemy.hp - (100 - heavy.hits.reduce((n, h) => n + h.damage, 0))) < 0.01,
    };
    report.acts.D = { pass: Object.values(checks).every(Boolean), checks, light, heavyArrow, heavyAtHit, heavy };
    await closeAct(D);
  }
} catch (e) {
  report.error = String(e?.stack ?? e);
} finally {
  report.finishedAt = new Date().toISOString();
  report.env.loadAfter = readLoad();
  report.ok = !report.error && report.errors.length === 0
    && report.build.withinCap && report.build.match
    && Object.values(report.acts).length === 4 && Object.values(report.acts).every((a) => a.pass);
  writeFileSync(`${outDir}/mountain-full-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({
    ok: report.ok,
    error: report.error,
    errors: report.errors,
    acts: Object.fromEntries(Object.entries(report.acts).map(([k, v]) => [k, { pass: v.pass, checks: v.checks }])),
    build: { raw: report.build.rawBytes, gzip: report.build.gzipLevel6Bytes, sha: report.build.diskSha256?.slice(0, 12), httpMatch: report.build.match },
    load: report.env.loadAfter,
  }, null, 1));
  if (browser) await browser.close();
}
