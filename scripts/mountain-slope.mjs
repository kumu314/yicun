// T2 坡地失衡探针：真实浏览器 + 真实键鼠。
//   A) 默认关（/mountain.html）：flags.slope / world.slopeEnabled 为 false；枪槽有独立 <s class="slope-mark">
//      但隐藏；真实持枪站陡坡刺击（偏角 0.44 rad）照常命中（旧行为零变化）。
//   B) ?slope=1 的 HUD：持枪站真实陡坡（slopeAt≈0.753）→ 枪槽「坡」小标可见（独立节点，
//      不占 kbd/名称文本，敌名牌无「坡」，页面无「站低处」）；站中坡（≈0.54）仍可见；站平地（≈0.015）隐藏；
//      切剑隐藏、切回枪可见。
//   C) ?slope=1 的真实挥击：陡坡偏角 0.44 rad → 落空（封顶 ×0.62 后半角+容差=0.317）且「坡」可见；
//      运行时 flags.set("slope", false) → 同一刀命中；再开 → 又落空且「坡」回来（不重填敌人）；
//      陡坡偏角 0.30 rad（对齐）→ 命中；平地偏角 0.44 rad（flag 开）→ 命中且无「坡」。
//   D) ?slope=1 非刺击：陡坡上剑（偏 0.88 rad）与鞭（偏 1.45 rad）照常命中，且「坡」隐藏（不持枪）。
//
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-slope.mjs [baseUrl]
// 产出：D:/opencode_temp/shots/mountain-slope-report.json + slope-*.png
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
  slopeStart: 0.42,
  slopeFull: 0.68,
  coneMin: 0.62,
  markText: "坡",
  steepSlopeMin: 0.68,
  flatSlopeMax: 0.42,
  midSlopeMin: 0.42,
  midSlopeMax: 0.68,
  spearOffMiss: 0.44,
  spearOffHit: 0.30,
  markFontMinPx: 10,
};
// 已核对的真实地形夹具（src/mountain/terrain.ts 冻结高度场）：
//   steep (-38,-42) slopeAt≈0.7527，yaw0 指向坡下 2 m 处；
//   flat  (0,196)  slopeAt≈0.0146；mid (-1,-120) slopeAt≈0.54。
const STEEP = { px: -38, pz: -42, yaw0: 2.0939746772525143 };
const FLAT = { px: 0, pz: 196, yaw0: 0 };
const MID = { px: -1, pz: -120, yaw0: 0 };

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
  probe: "scripts/mountain-slope.mjs",
  base,
  startedAt: new Date().toISOString(),
  env: { platform: process.platform, release: os.release(), node: process.version, headed, viewport, dpr, loadBefore: readLoad() },
  gates: GATES,
  fixtures: { STEEP, FLAT, MID },
  seed: "deterministic：T2 不使用随机数；地形高度场冻结；位置/朝向全部固定夹具",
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
  writeFileSync(`${outDir}/mountain-slope-report.json`, JSON.stringify(report, null, 2), "utf8");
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

async function readHud(page) {
  return page.evaluate(() => {
    const row = document.getElementById("weapons");
    const mark = row?.querySelector("s.slope-mark") ?? null;
    const cs = mark ? getComputedStyle(mark) : null;
    const rect = mark ? mark.getBoundingClientRect() : null;
    const slots = Array.from(row?.querySelectorAll(".slot") ?? []).map((b) => {
      const m = b.querySelector("s.slope-mark");
      return {
        weapon: b.dataset.weapon,
        pressed: b.getAttribute("aria-pressed"),
        kbd: b.querySelector("kbd")?.textContent ?? null,
        mark: m ? m.textContent : null,
        markHidden: m ? m.hidden : null,
        markDisplay: m ? getComputedStyle(m).display : null,
      };
    });
    const spear = row?.querySelector('[data-weapon="spear"]');
    return {
      slots,
      markExists: !!mark,
      markText: mark?.textContent ?? null,
      markHidden: mark ? mark.hidden : null,
      markDisplay: cs?.display ?? null,
      markVisibility: cs?.visibility ?? null,
      markFontSize: cs?.fontSize ?? null,
      markRect: rect ? { w: +rect.width.toFixed(2), h: +rect.height.toFixed(2) } : null,
      markParentWeapon: mark?.closest(".slot")?.dataset.weapon ?? null,
      spearSlotText: spear?.textContent ?? null,
      spearKbd: spear?.querySelector("kbd")?.textContent ?? null,
      spearPressed: spear?.getAttribute("aria-pressed") ?? null,
      enemyTagHasPo: Array.from(document.querySelectorAll(".enemy-tag")).some((el) => el.textContent.includes("坡")),
      bodyHasLowCopy: (document.body.innerText || "").includes("站低处"),
      slipWords: Array.from(document.querySelectorAll(".slip-word")).map((el) => el.textContent),
      weapon: window.__mountain.world.weapon,
    };
  });
}

const hudVisible = (h) => h.markExists && h.markHidden === false && h.markDisplay !== "none"
  && h.markVisibility !== "hidden" && !!h.markRect && h.markRect.w > 0 && h.markRect.h > 0;
const hudHidden = (h) => h.markExists && h.markHidden === true && h.markDisplay === "none";

async function waitMark(page, wantVisible) {
  await page.waitForFunction((want) => {
    const m = document.querySelector("#weapons s.slope-mark");
    if (!m) return false;
    const visible = !m.hidden && getComputedStyle(m).display !== "none";
    return visible === want;
  }, wantVisible, { timeout: 30000, polling: 30 });
  await page.waitForTimeout(160);
}

// 固定夹具：把玩家放到 (px,pz)、朝向 yaw0（镜头也朝 yaw0）；目标敌人放在 yaw0+off 方向 dist 米处；
// 其余敌人挪到 (60,100) 停住（aggro/leash=0）。只做位置/状态夹具，不改数值/硬度规则。
async function stageAt(page, { px, pz, yaw0, off = 0, dist = 2.4, weaponKey = "2", weapon = "spear", foeId = "foothill-0" }) {
  const targetYaw = yaw0 + off;
  const tx = px + Math.sin(targetYaw) * dist;
  const tz = pz + Math.cos(targetYaw) * dist;
  const park = () => page.evaluate(() => {
    const w = window.__mountain.world;
    for (const e of w.enemies) {
      e.body.x = 60; e.body.z = 100; e.body.y = w.world.heightAt(60, 100);
      e.body.vx = 0; e.body.vy = 0; e.body.vz = 0;
      e.home = { x: 60, z: 100 };
      e.aggro = 0; e.leash = 0;
      e.phase = "idle"; e.timer = 0; e.cooldown = 0; e.stagger = 0; e.guard = false;
    }
  });
  await park();
  await page.evaluate(([px, pz, yaw0]) => {
    const m = window.__mountain;
    const w = m.world;
    const p = w.player;
    const b = p.body;
    b.x = px; b.z = pz; b.y = w.world.heightAt(px, pz);
    b.vx = 0; b.vy = 0; b.vz = 0; b.grounded = true;
    p.hp = p.maxHp; b.hp = p.maxHp;
    p.dead = false; p.phase = "idle"; p.timer = 0; p.cooldown = 0; p.stagger = 0;
    p.guard = false; p.rollTimer = 0; p.invulnerable = 0;
    p.yaw = yaw0; p.attackSeq = 0;
    p.slipT = 0; p.slipExposed = 0; p.slipReady = false; p.slipSeq = 0; p.slipMoved = 0; p.slipSeen = 0;
    m.aimAt(px + Math.sin(yaw0) * 10, pz + Math.cos(yaw0) * 10);
  }, [px, pz, yaw0]);
  await equip(page, weaponKey, weapon);
  await park();
  await page.evaluate(([px, pz, yaw0, tx, tz, foeId]) => {
    const m = window.__mountain;
    const w = m.world;
    const b = w.player.body;
    b.x = px; b.z = pz; b.y = w.world.heightAt(px, pz); b.vx = 0; b.vy = 0; b.vz = 0; b.grounded = true;
    w.player.phase = "idle"; w.player.timer = 0; w.player.cooldown = 0; w.player.stagger = 0;
    w.player.hp = w.player.maxHp; b.hp = w.player.maxHp;
    w.player.yaw = yaw0;
    const foe = w.enemies.find((e) => e.id === foeId);
    foe.body.x = tx; foe.body.z = tz; foe.body.y = w.world.heightAt(tx, tz);
    foe.body.vx = 0; foe.body.vy = 0; foe.body.vz = 0;
    foe.home = { x: tx, z: tz }; foe.aggro = 0; foe.leash = 0;
    foe.phase = "idle"; foe.timer = 0; foe.cooldown = 0; foe.stagger = 0; foe.guard = false;
    foe.dead = false; foe.hp = foe.maxHp;
    foe.yaw = Math.atan2(px - tx, pz - tz);
    foe.slipT = 0; foe.slipExposed = 0; foe.slipReady = false; foe.slipSeq = 0; foe.slipMoved = 0; foe.slipSeen = 0;
    m.aimAt(px + Math.sin(yaw0) * 10, pz + Math.cos(yaw0) * 10);
  }, [px, pz, yaw0, tx, tz, foeId]);
  await page.waitForTimeout(240);
  return page.evaluate(([px, pz, yaw0, tx, tz, foeId]) => {
    const w = window.__mountain.world;
    const p = w.player.body;
    const f = w.enemies.find((e) => e.id === foeId);
    const ay = w.world.heightAt(px, pz) + 1.05;
    const ty = w.world.heightAt(tx, tz) + 1.05;
    return {
      player: { x: +p.x.toFixed(3), z: +p.z.toFixed(3), y: +p.y.toFixed(2), slope: +w.world.slopeAt(p.x, p.z).toFixed(4), yaw: +w.player.yaw.toFixed(4) },
      target: { x: +f.body.x.toFixed(3), z: +f.body.z.toFixed(3), y: +f.body.y.toFixed(2), slope: +w.world.slopeAt(f.body.x, f.body.z).toFixed(4), hp: f.hp, maxHp: f.maxHp },
      aimYaw: +yaw0.toFixed(4),
      targetYaw: +Math.atan2(tx - px, tz - pz).toFixed(4),
      sightBlocked: w.world.blocksSight(px, ay, pz, tx, ty, tz),
    };
  }, [px, pz, yaw0, tx, tz, foeId]);
}

async function swingAtFoe(page, foeId = "foothill-0") {
  await waitReady(page);
  await page.evaluate(() => window.__mountain.events.clear());
  await attackOnce(page);
  await page.waitForFunction((id) => {
    const m = window.__mountain;
    const w = m.world;
    const ev = m.events.all;
    const swung = ev.some((e) => e.kind === "swing" && e.fighter === "player");
    const hit = ev.some((e) => e.kind === "hit" && e.fighter === "player" && e.target === id);
    return hit || (swung && w.player.phase === "idle" && w.player.cooldown <= 0.001);
  }, foeId, { timeout: 90000, polling: 30 });
  await page.waitForTimeout(180);
  const out = await page.evaluate((id) => {
    const m = window.__mountain;
    const w = m.world;
    const f = w.enemies.find((e) => e.id === id);
    const ev = m.events.all;
    return {
      weapon: w.player.weapon,
      playerSlope: +w.world.slopeAt(w.player.body.x, w.player.body.z).toFixed(4),
      playerX: +w.player.body.x.toFixed(3),
      playerZ: +w.player.body.z.toFixed(3),
      attackSeq: w.player.attackSeq,
      swing: ev.some((e) => e.kind === "swing" && e.fighter === "player"),
      hitOnFoe: ev.some((e) => e.kind === "hit" && e.fighter === "player" && e.target === id),
      hitsOnPlayer: ev.some((e) => e.kind === "hit" && e.target === "player"),
      hits: ev.filter((e) => e.kind === "hit").map((e) => ({ fighter: e.fighter, target: e.target, damage: e.damage })),
      events: Array.from(new Set(ev.map((e) => e.kind))),
      foeHp: f.hp,
      foeMaxHp: f.maxHp,
      foeX: +f.body.x.toFixed(3),
      foeZ: +f.body.z.toFixed(3),
      worldSlopeEnabled: w.slopeEnabled,
      flagsSlope: m.flags.all.slope,
    };
  }, foeId);
  out.hud = await readHud(page);
  return out;
}

const browser = await launchGameBrowser({ headless: !headed, args: CHROME_ARGS });
try {
  // ───────────────────────── A. 默认关 ─────────────────────────
  {
    const a = await newAct("A", `${base}/mountain.html?classic=1`);
    const initHud = await readHud(a.page);
    const stage = await stageAt(a.page, { ...STEEP, off: 0.44, dist: 2.4, weaponKey: "2", weapon: "spear" });
    const before = await a.page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      return {
        flagsSlope: m.flags.all.slope,
        worldSlopeEnabled: w.slopeEnabled,
        worldSlopeProp: w.world.slope ?? null,
        playerSlope: +w.world.slopeAt(w.player.body.x, w.player.body.z).toFixed(4),
        mark: (() => {
          const el = document.querySelector("#weapons s.slope-mark");
          if (!el) return null;
          return { text: el.textContent, hidden: el.hidden, display: getComputedStyle(el).display };
        })(),
      };
    });
    const swing = await swingAtFoe(a.page);
    const state = {
      initHud,
      stage,
      before,
      swing,
      pass: false,
    };
    state.pass = before.flagsSlope === false && before.worldSlopeEnabled === false
      && before.worldSlopeProp !== true
      && before.playerSlope > GATES.steepSlopeMin
      && before.mark && before.mark.text === GATES.markText && before.mark.hidden === true && before.mark.display === "none"
      && stage.player.slope > GATES.steepSlopeMin && stage.sightBlocked === false
      && swing.swing === true && swing.hitOnFoe === true && swing.foeHp < swing.foeMaxHp
      && swing.flagsSlope === false && swing.worldSlopeEnabled === false
      && hudHidden(swing.hud) && swing.hud.markText === GATES.markText;
    report.acts.A_defaultOff = state;
    await closeAct(a);
  }

  // ───────────────────────── B. ?slope=1：HUD「坡」小标 ─────────────────────────
  {
    const b = await newAct("B", `${base}/mountain.html?slope=1`);
    const initHud = await readHud(b.page);
    const flags = await b.page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      return { flagsSlope: m.flags.all.slope, worldSlopeEnabled: w.slopeEnabled, worldSlopeProp: w.world.slope ?? null, weapon: w.weapon };
    });
    // 1) 陡坡 + 持枪 → 可见
    const steepStage = await stageAt(b.page, { ...STEEP, off: 0, dist: 2.4, weaponKey: "2", weapon: "spear" });
    await waitMark(b.page, true);
    const steepHud = await readHud(b.page);
    await shot(b.page, "slope-hud-steep.png");
    // 2) 中坡（0.42 < slope < 0.68）→ 仍可见
    const midStage = await stageAt(b.page, { ...MID, off: 0, dist: 2.0, weaponKey: "2", weapon: "spear" });
    await waitMark(b.page, true);
    const midHud = await readHud(b.page);
    // 3) 平地 → 隐藏
    const flatStage = await stageAt(b.page, { ...FLAT, off: 0, dist: 2.4, weaponKey: "2", weapon: "spear" });
    await waitMark(b.page, false);
    const flatHud = await readHud(b.page);
    await shot(b.page, "slope-hud-flat.png");
    // 4) 回陡坡：持枪可见 → 切剑隐藏 → 切回枪可见
    await stageAt(b.page, { ...STEEP, off: 0, dist: 2.4, weaponKey: "2", weapon: "spear" });
    await waitMark(b.page, true);
    const steepAgainHud = await readHud(b.page);
    await equip(b.page, "1", "sword");
    await waitMark(b.page, false);
    const swordHud = await readHud(b.page);
    await equip(b.page, "2", "spear");
    await waitMark(b.page, true);
    const spearBackHud = await readHud(b.page);
    const state = {
      initHud,
      flags,
      steepStage,
      steepHud,
      midStage,
      midHud,
      flatStage,
      flatHud,
      steepAgainHud,
      swordHud,
      spearBackHud,
      pass: false,
    };
    state.pass = initHud.markExists === true && hudHidden(initHud)
      && flags.flagsSlope === true && flags.worldSlopeEnabled === true && flags.worldSlopeProp === true
      && steepStage.player.slope > GATES.steepSlopeMin
      && hudVisible(steepHud) && steepHud.markText === GATES.markText
      && steepHud.markParentWeapon === "spear" && steepHud.spearKbd === "2"
      && steepHud.spearSlotText.includes("枪") && steepHud.spearSlotText.includes("坡")
      && steepHud.slots.filter((s) => s.mark !== null).length === 1
      && parseFloat(steepHud.markFontSize) >= GATES.markFontMinPx
      && steepHud.enemyTagHasPo === false && steepHud.bodyHasLowCopy === false
      && midStage.player.slope > GATES.midSlopeMin && midStage.player.slope < GATES.midSlopeMax
      && hudVisible(midHud)
      && flatStage.player.slope < GATES.flatSlopeMax && hudHidden(flatHud)
      && flatHud.slots.length === 4 && flatHud.slots.find((s) => s.weapon === "spear")?.markHidden === true
      && hudVisible(steepAgainHud)
      && swordHud.weapon === "sword" && hudHidden(swordHud) && swordHud.spearSlotText.includes("坡")
      && spearBackHud.weapon === "spear" && hudVisible(spearBackHud);
    report.acts.B_hudMark = state;
    await closeAct(b);
  }

  // ───────────────────────── C. ?slope=1：真实挥击对比 ─────────────────────────
  {
    const c = await newAct("C", `${base}/mountain.html?slope=1`);
    // C1 陡坡 + flag 开 + 偏角 0.44 → 落空，HUD 有「坡」
    const steepMissStage = await stageAt(c.page, { ...STEEP, off: GATES.spearOffMiss, dist: 2.4, weaponKey: "2", weapon: "spear" });
    await waitMark(c.page, true);
    const steepMiss = await swingAtFoe(c.page);
    await shot(c.page, "slope-steep-miss.png");

    // C2 运行时关 slope → 同一刀命中，HUD「坡」消失；敌人数组不重填
    const runtime = await c.page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      const before = { ids: w.enemies.map((e) => e.id).join(","), ref: w.enemies[0], count: w.enemies.length };
      m.flags.set("slope", false);
      const off = {
        flagsSlope: m.flags.all.slope,
        worldSlopeEnabled: w.slopeEnabled,
        worldSlopeProp: w.world.slope ?? null,
        sameRef: w.enemies[0] === before.ref,
        sameIds: w.enemies.map((e) => e.id).join(",") === before.ids,
        sameCount: w.enemies.length === before.count,
      };
      return { off };
    });
    await waitMark(c.page, false);
    const offStage = await stageAt(c.page, { ...STEEP, off: GATES.spearOffMiss, dist: 2.4, weaponKey: "2", weapon: "spear" });
    const steepHitOff = await swingAtFoe(c.page);

    // C3 再开 slope → 又落空，「坡」回来
    runtime.on = await c.page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      m.flags.set("slope", true);
      return { flagsSlope: m.flags.all.slope, worldSlopeEnabled: w.slopeEnabled, worldSlopeProp: w.world.slope ?? null };
    });
    await waitMark(c.page, true);
    const onStage = await stageAt(c.page, { ...STEEP, off: GATES.spearOffMiss, dist: 2.4, weaponKey: "2", weapon: "spear" });
    const steepMissOn = await swingAtFoe(c.page);

    // C4 陡坡 + flag 开 + 偏角 0.30（对齐）→ 命中
    const alignStage = await stageAt(c.page, { ...STEEP, off: GATES.spearOffHit, dist: 2.4, weaponKey: "2", weapon: "spear" });
    await waitMark(c.page, true);
    const steepHitAligned = await swingAtFoe(c.page);

    // C5 平地 + flag 开 + 偏角 0.44 → 命中（坡地不生效，HUD 隐藏）
    const flatStage = await stageAt(c.page, { ...FLAT, off: GATES.spearOffMiss, dist: 2.4, weaponKey: "2", weapon: "spear" });
    await waitMark(c.page, false);
    const flatHit = await swingAtFoe(c.page);

    const state = {
      steepMissStage,
      steepMiss,
      runtime,
      offStage,
      steepHitOff,
      onStage,
      steepMissOn,
      alignStage,
      steepHitAligned,
      flatStage,
      flatHit,
      pass: false,
    };
    state.pass = steepMissStage.player.slope > GATES.steepSlopeMin && steepMissStage.sightBlocked === false
      && steepMiss.swing === true && steepMiss.hitOnFoe === false && steepMiss.foeHp === 100
      && steepMiss.flagsSlope === true && steepMiss.worldSlopeEnabled === true && hudVisible(steepMiss.hud)
      && runtime.off.flagsSlope === false && runtime.off.worldSlopeEnabled === false && runtime.off.worldSlopeProp === false
      && runtime.off.sameRef === true && runtime.off.sameIds === true && runtime.off.sameCount === true
      && hudHidden(steepHitOff.hud)
      && steepHitOff.swing === true && steepHitOff.hitOnFoe === true && steepHitOff.foeHp < 100
      && steepHitOff.flagsSlope === false && steepHitOff.worldSlopeEnabled === false
      && runtime.on.flagsSlope === true && runtime.on.worldSlopeEnabled === true && runtime.on.worldSlopeProp === true
      && hudVisible(steepMissOn.hud)
      && steepMissOn.swing === true && steepMissOn.hitOnFoe === false && steepMissOn.foeHp === 100
      && alignStage.player.slope > GATES.steepSlopeMin
      && steepHitAligned.swing === true && steepHitAligned.hitOnFoe === true && steepHitAligned.foeHp < 100
      && hudVisible(steepHitAligned.hud)
      && flatStage.player.slope < GATES.flatSlopeMax && hudHidden(flatHit.hud)
      && flatHit.swing === true && flatHit.hitOnFoe === true && flatHit.foeHp < 100
      && flatHit.flagsSlope === true && flatHit.worldSlopeEnabled === true;
    report.acts.C_realSwings = state;
    await closeAct(c);
  }

  // ───────────────────────── D. ?slope=1：非刺击（剑/鞭）不受影响 ─────────────────────────
  {
    const d = await newAct("D", `${base}/mountain.html?slope=1`);
    const swordStage = await stageAt(d.page, { ...STEEP, off: 0.88, dist: 1.2, weaponKey: "1", weapon: "sword" });
    await waitMark(d.page, false);
    const swordHit = await swingAtFoe(d.page);
    const whipStage = await stageAt(d.page, { ...STEEP, off: 1.45, dist: 2.2, weaponKey: "3", weapon: "whip" });
    await waitMark(d.page, false);
    const whipHit = await swingAtFoe(d.page);
    const state = {
      swordStage,
      swordHit,
      whipStage,
      whipHit,
      pass: swordStage.player.slope > GATES.steepSlopeMin && swordStage.sightBlocked === false
        && swordHit.weapon === "sword" && swordHit.swing === true && swordHit.hitOnFoe === true && swordHit.foeHp < 100
        && swordHit.flagsSlope === true && hudHidden(swordHit.hud)
        && whipStage.player.slope > GATES.steepSlopeMin && whipStage.sightBlocked === false
        && whipHit.weapon === "whip" && whipHit.swing === true && whipHit.hitOnFoe === true && whipHit.foeHp < 100
        && whipHit.flagsSlope === true && hudHidden(whipHit.hud),
    };
    report.acts.D_nonThrust = state;
    await closeAct(d);
  }
} catch (e) {
  report.error = String(e?.stack ?? e);
} finally {
  report.finishedAt = new Date().toISOString();
  report.env.loadAfter = readLoad();
  report.ok = !report.error && report.errors.length === 0
    && report.build.withinCap && report.build.withinDelta && report.build.match
    && Object.values(report.acts).every((a) => a.pass);
  writeFileSync(`${outDir}/mountain-slope-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({
    ok: report.ok,
    error: report.error,
    errors: report.errors,
    acts: Object.fromEntries(Object.entries(report.acts).map(([k, v]) => [k, v.pass])),
    build: { raw: report.build.rawBytes, gzip: report.build.gzipLevel6Bytes, delta: report.build.gzipDeltaBytes, sha: report.build.diskSha256?.slice(0, 12), httpMatch: report.build.match },
    load: report.env.loadAfter,
  }, null, 1));
  await browser.close();
  process.exitCode = report.ok ? 0 : 1;
}
