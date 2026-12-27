// WP3/WP4 寨门探针（siege 开关，默认关）：真实浏览器 + 真实鼠标/键盘。
//   A) 默认关：无锣手、无门板/门闩网格、无方位标、寨门不挡人、进圈立刻响锣（旧行为）。
//   B) ?flags=siege 偷锣线：侧路走廊静音可见（光柱/光晕/锣手标记/屏幕方位标）→ 两箭杀锣手（锣不响、不惊动）
//      → 射落铜锣 → 寨门开（门板内旋、门闩倒下、旗换「义」、火灭）→ 残敌逃散 5 s 内消失 → 山海图注脚。
//   C) ?wp3=1 强攻线：正面进圈 → 锣手读条 → 3.2 s 后锣响（alerted，援兵 pending）
//      → 7 s 内射落铜锣 → 寨门开、援兵取消。
//   G) ?wp3=1 强攻线视觉：读条（方位标 ringing）与响锣（alerted）两帧截图。
//   D1) ?wp4=1 门闩线：真实四刀轻击破门闩 → 门开、通关（援兵未到场/已取消）。
//   F) 门关着的外观机位：整门 + 门闩 + 锣手标记 + 方位标。
//   D2) 援兵到场 2 人后破锣 → 6 人（含 2 援兵）逃散 → 5 s 后清空。
//   E) WP4 望楼灯：山顶清寨前/后同机位，tower-light 归零、灯笼网格隐藏、旗换「义」、火盆熄。
//   H) 墙上弓手 PROBE：高处固定站岗放冷箭、潜行中不反应、名牌「墙上弓手」、玩家可射落。
// 说明：C/D1/D2/E 为让确定性状态机跑完，探针把玩家气血临时调高（报告 hp 注入值见各 act 的读数），
// 不用于声称难度/手感；D1/D2/B/C 的点击/射箭/挥砍都是真实键鼠输入，按状态等待而非墙钟硬等。
//
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-siege.mjs [baseUrl]
// 输出：D:/opencode_temp/shots/mountain-siege-report.json + siege-*.png
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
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
// 防止新开的验收窗口被 Windows 判为遮挡/后台而把 rAF 节流到 1 fps（高负载下会像“卡死”）。
const CHROME_ARGS = [
  "--disable-background-timer-throttling",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
  "--disable-features=CalculateNativeWinOcclusion",
];
const GATES = {
  gzipCapBytes: 1024 * 1024,
  ringDelaySec: 3.2,
  reinforceDelaySec: 7,
  fleeSec: 5,
  gateOpenAngleMin: 1.5,
  stockadeBaselineEnemies: 3,
  stockadeSiegeEnemies: 5,
  reinforceCount: 2,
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

function sha256File(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

const report = {
  probe: "scripts/mountain-siege.mjs",
  base,
  startedAt: new Date().toISOString(),
  env: {
    platform: process.platform,
    release: os.release(),
    node: process.version,
    headed,
    viewport,
    dpr,
    loadBefore: readLoad(),
  },
  build: buildInfo(),
  seed: "deterministic：地形固定；寨门/锣手/援兵/逃散逻辑无 RNG（判定路径静态扫描无 Math.random）",
  gates: GATES,
  acts: {},
  errors: [],
  screenshots: {},
  rawData: { report: `${outDir}/mountain-siege-report.json`, screenshots: "见 screenshots[*].file（headed 实机原始截图 PNG）" },
  ok: false,
};

async function shot(page, name) {
  const file = `${outDir}/${name}`;
  await page.screenshot({ path: file });
  report.screenshots[name] = { file, sha256: sha256File(file), bytes: statSync(file).size };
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
  // 指针锁定后第一次 mouse.move 会带出 movementX/Y 转动镜头：先归位到屏幕中心，之后瞄准才不会被它带偏。
  await page.mouse.move(viewport.width / 2, viewport.height / 2);
  await page.waitForTimeout(80);
  return { label, context, page, errs };
}

async function waitReady(page) {
  await page.waitForFunction(() => {
    const p = window.__mountain.world.player;
    return !p.dead && p.phase === "idle" && p.cooldown <= 0.001 && p.rollTimer <= 0 && p.stagger <= 0;
  }, undefined, { timeout: 90000, polling: 30 });
}

async function equipBow(page) {
  await page.keyboard.press("4");
  // 先等主循环把换兵器落进 world（同时会设 0.2 s 冷却），再等冷却归零：否则第一击会被换兵器冷却吞掉。
  await page.waitForFunction(() => window.__mountain.world.player.weapon === "bow", undefined, { timeout: 90000, polling: 30 });
  await waitReady(page);
}

async function closeAct(act) {
  report.errors.push(...act.errs.map((e) => `${act.label}: ${e}`));
  await act.context.close();
}

async function teleport(page, x, z, aimX, aimZ) {
  await page.evaluate(([px, pz, ax, az]) => {
    const m = window.__mountain;
    const w = m.world;
    const p = w.player.body;
    p.x = px;
    p.z = pz;
    p.y = w.world.heightAt(px, pz);
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
    w.player.yaw = Math.atan2(ax - px, az - pz);
    m.aimAt(ax, az);
  }, [x, z, aimX, aimZ]);
  await page.waitForTimeout(400);
}

async function aim(page, x, z) {
  await page.evaluate(([ax, az]) => window.__mountain.aimAt(ax, az), [x, z]);
  await page.waitForTimeout(160);
}

async function attackOnce(page) {
  await page.mouse.move(viewport.width / 2, viewport.height / 2);
  await page.mouse.down({ button: "left" });
  try {
    // 按住直到主循环真的把这一下起手（phase 离开 idle）再松手：
    // 高负载下帧间隔可能超过 70 ms，固定短按会整下丢在两次帧之间。
    await page.waitForFunction(() => {
      const p = window.__mountain.world.player;
      return p.phase !== "idle" || p.rollTimer > 0;
    }, undefined, { timeout: 90000, polling: 16 });
  } finally {
    await page.mouse.up({ button: "left" });
  }
}

const browser = await launchGameBrowser({ headless: !headed, args: CHROME_ARGS });
try {
  // ───────────────────────── A. 默认关 ─────────────────────────
  {
    const a = await newAct("A", `${base}/mountain.html?classic=1`);
    // 环境/帧数采样（证据字段：档位、渲染器、可见性、帧数、采样时长、负载）。
    report.env.sample = await a.page.evaluate(async () => {
      const m = window.__mountain;
      const t0 = performance.now();
      const w0 = m.world.time;
      let frames = 0;
      await new Promise((resolve) => {
        const tick = () => {
          frames++;
          if (performance.now() - t0 >= 600) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      return {
        frames,
        ms: +(performance.now() - t0).toFixed(1),
        worldTimeDelta: +(m.world.time - w0).toFixed(3),
        tier: m.quality.tier,
        deviceTier: m.quality.deviceTier,
        rendererName: m.quality.rendererName,
        visibility: document.visibilityState,
        ua: navigator.userAgent,
      };
    });
    await a.page.evaluate(() => {
      const w = window.__mountain.world;
      const p = w.player.body;
      p.x = 18;
      p.z = -82;
      p.y = w.world.heightAt(18, -82);
    });
    await a.page.waitForTimeout(500);
    const state = await a.page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      const edge = document.getElementById("gong-edge");
      return {
        flags: m.flags.all,
        siegeEnabled: w.siegeEnabled,
        siegeGateOpen: w.siege.gate.open,
        ringerCount: w.enemies.filter((e) => e.kind === "gong-ringer").length,
        stockadeAlive: w.enemies.filter((e) => e.id.startsWith("stockade-") && !e.dead).length,
        gongState: w.gongs.find((g) => g.campId === "stockade").state,
        gateBlocked: w.world.blockedAt(18, -85.8, 0.42),
        leafNode: !!m.renderer.scene.getTransformNodeByName("stockade-gate-leaf-left"),
        barNode: !!m.renderer.scene.getTransformNodeByName("stockade-gate-bar"),
        edgeShown: edge ? edge.classList.contains("show") : null,
        beamEnabled: m.renderer.scene.getMeshByName("gong-beam-stockade")?.isEnabled() ?? null,
        toast: document.getElementById("toast").textContent,
      };
    });
    report.acts.A_defaultOff = {
      state,
      pass: state.siegeEnabled === false
        && state.flags.siege === false
        && state.ringerCount === 0
        && state.stockadeAlive === 3
        && state.gongState === "alerted"
        && state.gateBlocked === false
        && state.leafNode === false
        && state.barNode === false
        && state.edgeShown === false
        && state.beamEnabled === false,
    };
    await closeAct(a);
  }

  // ───────────────────────── B. ?flags=siege 偷锣线 ─────────────────────────
  {
    const b = await newAct("B", `${base}/mountain.html?flags=siege`);
    const flags = await b.page.evaluate(() => ({ all: window.__mountain.flags.all, siege: window.__mountain.siege.enabled }));
    const ringerPos = await b.page.evaluate(() => {
      const r = window.__mountain.world.enemies.find((e) => e.kind === "gong-ringer");
      return { x: r.body.x, z: r.body.z, id: r.id };
    });
    await teleport(b.page, 31, -82.5, ringerPos.x, ringerPos.z);
    await b.page.waitForTimeout(900); // 等寨门建筑懒建完成
    const corridor = await b.page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      const scene = m.renderer.scene;
      const edge = document.getElementById("gong-edge");
      const tag = Array.from(document.querySelectorAll(".enemy-tag")).find((el) => el.classList.contains("ringer"));
      const ringer = w.enemies.find((e) => e.kind === "gong-ringer");
      const st = w.siege;
      const left = scene.getTransformNodeByName("stockade-gate-leaf-left");
      const right = scene.getTransformNodeByName("stockade-gate-leaf-right");
      const bar = scene.getTransformNodeByName("stockade-gate-bar");
      return {
        flags: m.flags.all,
        siegeEnabled: w.siegeEnabled,
        roster: m.enemies.roster.filter((e) => e.id.startsWith("stockade-")).map((e) => [e.id, e.kind, e.name]),
        ringerTag: tag ? { text: tag.querySelector("span")?.textContent, state: tag.querySelector("u")?.textContent, cls: tag.className } : null,
        edge: edge ? { shown: edge.classList.contains("show"), state: edge.dataset.state, text: edge.textContent } : null,
        beam: scene.getMeshByName("gong-beam-stockade")?.isEnabled() ?? null,
        halo: scene.getMeshByName("gong-halo-stockade")?.isEnabled() ?? null,
        leafLeft: left ? { enabled: left.isEnabled(), rotY: left.rotation.y, children: left.getChildMeshes(false).length } : null,
        leafRight: right ? { enabled: right.isEnabled(), rotY: right.rotation.y, children: right.getChildMeshes(false).length } : null,
        bar: bar ? { enabled: bar.isEnabled(), y: bar.position.y, children: bar.getChildMeshes(false).length } : null,
        hidden: st.stealth.hidden,
        engaged: w.engaged?.id ?? null,
        gong: w.gongs.find((g) => g.campId === "stockade").state,
        channel: st.ringer?.channel ?? null,
        gate: { open: st.gate.open, hp: st.gate.hp, barBroken: st.gate.barBroken },
        ringerHp: ringer?.hp ?? null,
        camYaw: m.view.yaw,
      };
    });
    await aim(b.page, 18, -86.2);
    await b.page.waitForTimeout(500);
    await shot(b.page, "siege-corridor.png");
    const corridorEdge = await b.page.evaluate(() => {
      const edge = document.getElementById("gong-edge");
      const r = edge.getBoundingClientRect();
      return { shown: edge.classList.contains("show"), state: edge.dataset.state, x: Math.round(r.x), y: Math.round(r.y), ring: edge.querySelector("i")?.style.transform };
    });

    // 两箭杀锣手（真实按 4 换弓 + 鼠标左键）：按命中/冷却状态等待，不靠墙钟硬等。
    await equipBow(b.page);
    await aim(b.page, ringerPos.x, ringerPos.z);
    await attackOnce(b.page);
    await b.page.waitForFunction(() => {
      const r = window.__mountain.world.enemies.find((e) => e.kind === "gong-ringer");
      return r.hp < 40 || r.dead;
    }, undefined, { timeout: 90000, polling: 30 });
    await waitReady(b.page);
    await aim(b.page, ringerPos.x, ringerPos.z);
    await attackOnce(b.page);
    await b.page.waitForFunction(() => window.__mountain.world.enemies.find((e) => e.kind === "gong-ringer").dead === true, undefined, { timeout: 90000, polling: 30 });
    await b.page.waitForTimeout(120);
    const afterKill = await b.page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      const ringer = w.enemies.find((e) => e.kind === "gong-ringer");
      const edge = document.getElementById("gong-edge");
      return {
        ringerDead: ringer.dead,
        ringerHp: ringer.hp,
        gong: w.gongs.find((g) => g.campId === "stockade").state,
        engaged: w.engaged?.id ?? null,
        hidden: w.siege.stealth.hidden,
        channel: w.siege.ringer?.channel ?? null,
        gateOpen: w.siege.gate.open,
        toast: document.getElementById("toast").textContent,
        edgeShown: edge.classList.contains("show"),
        ringerTagVisible: (() => {
          const tag = Array.from(document.querySelectorAll(".enemy-tag")).find((el) => el.classList.contains("ringer"));
          return tag ? tag.style.display !== "none" : false;
        })(),
      };
    });

    // 对准门楼铜锣再射一箭：自动瞄准铜锣、抛物线解算。
    const gongPos = await b.page.evaluate(() => {
      const g = window.__mountain.world.gongs.find((x) => x.campId === "stockade");
      return { x: g.x, z: g.z, y: g.y };
    });
    await aim(b.page, gongPos.x, gongPos.z);
    await waitReady(b.page);
    await attackOnce(b.page);
    await b.page.waitForFunction(() => window.__mountain.world.siege.gate.open === true, undefined, { timeout: 90000, polling: 30 });
    await b.page.waitForTimeout(150);
    const afterGong = await b.page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      const scene = m.renderer.scene;
      const edge = document.getElementById("gong-edge");
      const camp = w.camps.find((c) => c.id === "stockade");
      return {
        gong: w.gongs.find((g) => g.campId === "stockade").state,
        gate: { open: w.siege.gate.open, reason: w.siege.gate.openReason, barBroken: w.siege.gate.barBroken },
        campCleared: camp.cleared,
        fragments: w.fragments.slice(),
        checkpoint: w.checkpoint,
        toast: document.getElementById("toast").textContent,
        edgeShown: edge.classList.contains("show"),
        beam: scene.getMeshByName("gong-beam-stockade")?.isEnabled() ?? null,
        gongRoot: scene.getTransformNodeByName("gong-stockade")?.isEnabled() ?? null,
        gateBannerCleared: scene.meshes.filter((m) => m.material?.name === "banner-stockade-gate-cleared").length,
        stockadeFlagCleared: scene.meshes.filter((m) => m.material?.name === "banner-cleared-camp").length,
        flames: scene.getMeshByName("ember-flames-stockade")?.isEnabled() ?? null,
        flee: w.siege.flee,
        alive: w.enemies.filter((e) => e.id.startsWith("stockade-") && !e.dead).length,
      };
    });

    // 同机位看门板完全打开 + 门闩倒下（站到门侧偏左看，不挡门洞）。
    await teleport(b.page, 18.2, -80.4, 15.0, -86.6);
    await b.page.waitForFunction(() => {
      const left = window.__mountain.renderer.scene.getTransformNodeByName("stockade-gate-leaf-left");
      return left && left.rotation.y >= 1.5;
    }, undefined, { timeout: 90000, polling: 30 });
    // 等跟随镜头转到位（高负载下 0.6 s 墙钟可能只走了几帧）。
    await b.page.waitForTimeout(1300);
    const gateOpenView = await b.page.evaluate(() => {
      const scene = window.__mountain.renderer.scene;
      const left = scene.getTransformNodeByName("stockade-gate-leaf-left");
      const right = scene.getTransformNodeByName("stockade-gate-leaf-right");
      const bar = scene.getTransformNodeByName("stockade-gate-bar");
      return {
        leftRotY: left?.rotation.y ?? null,
        rightRotY: right?.rotation.y ?? null,
        barEnabled: bar?.isEnabled() ?? null,
        barY: bar?.position.y ?? null,
        flee: window.__mountain.world.siege.flee,
      };
    });
    await shot(b.page, "siege-gate-open.png");
    // 逃散 5 s 后清空。
    await b.page.waitForFunction(() => window.__mountain.world.siege.flee.despawned === 4, undefined, { timeout: 90000, polling: 50 });
    const afterFlee = await b.page.evaluate(() => {
      const w = window.__mountain.world;
      return {
        flee: w.siege.flee,
        alive: w.enemies.filter((e) => e.id.startsWith("stockade-") && !e.dead).length,
        dead: w.enemies.filter((e) => e.id.startsWith("stockade-") && e.dead).length,
      };
    });
    await b.page.evaluate(() => window.__mountain.toggleMap(true));
    await b.page.waitForFunction(() => window.__mountain.mapOpen === true, undefined, { timeout: 90000 });
    await b.page.waitForTimeout(500);
    await shot(b.page, "siege-map-open.png");
    const mapOpen = await b.page.evaluate(() => window.__mountain.mapOpen);

    report.acts.B_stealGong = {
      flags,
      corridor,
      corridorEdge,
      afterKill,
      afterGong,
      gateOpenView,
      afterFlee,
      mapOpen,
      pass: flags.all.siege === true && flags.siege === true
        && corridor.siegeEnabled === true
        && corridor.roster.length === 5
        && corridor.roster.some((r) => r[1] === "posted-archer" && r[2] === "墙上弓手")
        && corridor.roster.some((r) => r[1] === "gong-ringer" && r[2] === "锣手")
        && corridor.ringerTag?.text === "锣手" && corridor.ringerTag?.state === "守锣"
        && corridor.edge?.shown === true && corridor.edge?.state === "silent"
        && corridor.beam === true && corridor.halo === true
        && corridor.leafLeft?.enabled === true && corridor.leafRight?.enabled === true && corridor.bar?.enabled === true
        && Math.abs(corridor.leafLeft?.rotY ?? 9) < 0.01
        && corridor.hidden === true && corridor.engaged === null && corridor.gong === "silent"
        && corridor.gate.open === false && corridor.gate.hp === 80
        && corridorEdge.shown === true && corridorEdge.state === "silent"
        && afterKill.ringerDead === true && afterKill.gong === "silent"
        && afterKill.engaged === null && afterKill.hidden === true && afterKill.gateOpen === false
        && afterKill.toast.includes("锣手已倒")
        && afterGong.gong === "broken" && afterGong.gate.open === true && afterGong.gate.reason === "gong"
        && afterGong.campCleared === true && afterGong.fragments.includes("stockade")
        && afterGong.toast.includes("寨门已开")
        && afterGong.edgeShown === false && afterGong.beam === false && afterGong.gongRoot === false
        && afterGong.gateBannerCleared === 2 && afterGong.stockadeFlagCleared >= 1
        && afterGong.flames === false && afterGong.flee.fleeing === 4
        && gateOpenView.leftRotY >= GATES.gateOpenAngleMin && gateOpenView.rightRotY <= -GATES.gateOpenAngleMin
        && gateOpenView.barEnabled === false
        && afterFlee.flee.fleeing === 0 && afterFlee.flee.despawned === 4 && afterFlee.alive === 0
        && mapOpen === true,
    };
    await closeAct(b);
  }

  // ───────────────────────── C. ?wp3=1 强攻线（读条→响锣→7 s 内射锣停援兵） ─────────────────────────
  {
    const c = await newAct("C", `${base}/mountain.html?wp3=1`);
    const flags = await c.page.evaluate(() => ({ all: window.__mountain.flags.all, siege: window.__mountain.siege.enabled }));
    await teleport(c.page, 18, -82, 18, -86.5);
    await c.page.evaluate(() => {
      const w = window.__mountain.world;
      w.player.maxHp = 800;
      w.player.hp = 800;
      w.player.body.maxHp = 800;
      w.player.body.hp = 800;
    });
    // 在“读条刚出现”的那一帧原子取快照，避免慢机子上截图回来读条已结束。
    const channel = await c.page.waitForFunction(() => {
      const m = window.__mountain;
      const w = m.world;
      const ch = w.siege.ringer?.channel ?? 0;
      if (!(ch > 0)) return false;
      const edge = document.getElementById("gong-edge");
      const tag = Array.from(document.querySelectorAll(".enemy-tag")).find((el) => el.classList.contains("ringer"));
      return {
        engaged: w.engaged?.id ?? null,
        gong: w.gongs.find((g) => g.campId === "stockade").state,
        channel: ch,
        ringerState: tag?.querySelector("u")?.textContent ?? null,
        ringerCls: tag?.className ?? null,
        edgeShown: edge.classList.contains("show"),
        edgeState: edge.dataset.state,
        edgeCls: edge.className,
        toast: document.getElementById("toast").textContent,
      };
    }, undefined, { timeout: 90000, polling: 30 }).then((h) => h.jsonValue());
    const alerted = await c.page.waitForFunction(() => {
      const w = window.__mountain.world;
      if (w.gongs.find((g) => g.campId === "stockade").state !== "alerted") return false;
      const edge = document.getElementById("gong-edge");
      const r = w.siege.reinforcements.find((x) => x.campId === "stockade");
      return {
        gong: "alerted",
        channel: w.siege.ringer?.channel ?? null,
        reinforce: r,
        edgeShown: edge.classList.contains("show"),
        edgeState: edge.dataset.state,
        edgeCls: edge.className,
        toast: document.getElementById("toast").textContent,
      };
    }, undefined, { timeout: 90000, polling: 30 }).then((h) => h.jsonValue());
    const gongPos = await c.page.evaluate(() => {
      const g = window.__mountain.world.gongs.find((x) => x.campId === "stockade");
      return { x: g.x, z: g.z };
    });
    await equipBow(c.page);
    await aim(c.page, gongPos.x, gongPos.z);
    await attackOnce(c.page);
    await c.page.waitForFunction(() => window.__mountain.world.siege.gate.open === true, undefined, { timeout: 90000, polling: 30 });
    await c.page.waitForTimeout(120);
    const broken = await c.page.evaluate(() => {
      const w = window.__mountain.world;
      const r = w.siege.reinforcements.find((x) => x.campId === "stockade");
      const edge = document.getElementById("gong-edge");
      return {
        gong: w.gongs.find((g) => g.campId === "stockade").state,
        gate: { open: w.siege.gate.open, reason: w.siege.gate.openReason },
        campCleared: w.camps.find((x) => x.id === "stockade").cleared,
        reinforce: r,
        reinEnemies: w.enemies.filter((e) => e.id.startsWith("stockade-rein-")).length,
        edgeShown: edge.classList.contains("show"),
        toast: document.getElementById("toast").textContent,
        playerHp: w.player.hp,
      };
    });
    report.acts.C_assault = {
      flags,
      channel,
      alerted,
      broken,
      pass: flags.all.siege === true && flags.siege === true
        && channel.engaged === "stockade" && channel.gong === "silent"
        && channel.channel > 0 && channel.channel <= GATES.ringDelaySec
        && /^敲锣 \d\.\d$/.test(channel.ringerState ?? "") && channel.ringerCls.includes("ringing")
        && channel.edgeShown === true && channel.edgeState === "ringing" && channel.toast.includes("锣手要敲锣")
        && alerted.gong === "alerted" && alerted.channel === 0
        && alerted.reinforce.state === "pending" && alerted.reinforce.remaining > 5 && alerted.reinforce.remaining <= 7
        && alerted.edgeShown === true && alerted.edgeState === "alerted" && alerted.edgeCls.includes("alerted")
        && alerted.toast.includes("铜锣响了")
        && broken.gong === "broken" && broken.gate.open === true && broken.gate.reason === "gong"
        && broken.campCleared === true && broken.reinforce.state === "cancelled" && broken.reinforce.arrived === 0
        && broken.reinEnemies === 0 && broken.edgeShown === false && broken.toast.includes("寨门已开"),
    };
    await closeAct(c);
  }

  // ───────────────────────── G. 强攻线视觉：读条（ringing）与响锣（alerted）两帧 ─────────────────────────
  {
    const g = await newAct("G", `${base}/mountain.html?wp3=1`);
    await teleport(g.page, 18, -80.6, 18, -86.2);
    await g.page.evaluate(() => {
      const w = window.__mountain.world;
      w.player.maxHp = 9000;
      w.player.hp = 9000;
      w.player.body.maxHp = 9000;
      w.player.body.hp = 9000;
    });
    const ch = await g.page.waitForFunction(() => {
      const m = window.__mountain;
      const w = m.world;
      const c = w.siege.ringer?.channel ?? 0;
      if (!(c > 0)) return false;
      const edge = document.getElementById("gong-edge");
      const tag = Array.from(document.querySelectorAll(".enemy-tag")).find((el) => el.classList.contains("ringer"));
      return { channel: c, edgeState: edge.dataset.state, edgeCls: edge.className, ringerState: tag?.querySelector("u")?.textContent ?? null, ringerCls: tag?.className ?? null };
    }, undefined, { timeout: 90000, polling: 30 }).then((h) => h.jsonValue());
    await shot(g.page, "siege-front-channel.png");
    await g.page.waitForFunction(() => window.__mountain.world.gongs.find((x) => x.campId === "stockade").state === "alerted", undefined, { timeout: 90000, polling: 30 });
    await g.page.waitForTimeout(200);
    const al = await g.page.evaluate(() => {
      const w = window.__mountain.world;
      const edge = document.getElementById("gong-edge");
      return { gong: w.gongs.find((x) => x.campId === "stockade").state, edgeState: edge.dataset.state, edgeCls: edge.className, toast: document.getElementById("toast").textContent };
    });
    await shot(g.page, "siege-alerted.png");
    report.acts.G_visuals = {
      channel: ch,
      alerted: al,
      pass: ch.channel > 0 && ch.edgeState === "ringing" && /^敲锣 \d\.\d$/.test(ch.ringerState ?? "")
        && ch.ringerCls.includes("ringing")
        && al.gong === "alerted" && al.edgeState === "alerted" && al.edgeCls.includes("alerted") && al.toast.includes("铜锣响了"),
    };
    await closeAct(g);
  }

  // ───────────────────────── D1. ?wp4=1 门闩线（真实四刀轻击） ─────────────────────────
  {
    const d = await newAct("D1", `${base}/mountain.html?wp4=1`);
    const flags = await d.page.evaluate(() => ({ all: window.__mountain.flags.all, siege: window.__mountain.siege.enabled }));
    // 直接贴到门闩的兵器可达范围（约 1.6 m）连砍四刀：不等截图，避免慢机子上先被锣手/援兵拖死。
    await teleport(d.page, 18, -84.2, 18, -86.4);
    await d.page.evaluate(() => {
      const w = window.__mountain.world;
      w.player.maxHp = 400;
      w.player.hp = 400;
      w.player.body.maxHp = 400;
      w.player.body.hp = 400;
    });
    await d.page.waitForFunction(() => {
      const m = window.__mountain;
      const w = m.world;
      return !!m.renderer.scene.getTransformNodeByName("stockade-gate-leaf-left")
        && !!m.renderer.scene.getTransformNodeByName("stockade-gate-bar")
        && (w.siege.ringer?.channel ?? 0) > 0;
    }, undefined, { timeout: 90000, polling: 30 });
    const closed = await d.page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      const scene = m.renderer.scene;
      const left = scene.getTransformNodeByName("stockade-gate-leaf-left");
      const right = scene.getTransformNodeByName("stockade-gate-leaf-right");
      const bar = scene.getTransformNodeByName("stockade-gate-bar");
      const edge = document.getElementById("gong-edge");
      return {
        gate: { open: w.siege.gate.open, hp: w.siege.gate.hp, maxHp: w.siege.gate.maxHp },
        blocked: w.world.blockedAt(18, -85.8, 0.42),
        playerZ: w.player.body.z,
        leafLeftRotY: left?.rotation.y ?? null,
        leafRightRotY: right?.rotation.y ?? null,
        barEnabled: bar?.isEnabled() ?? null,
        edgeShown: edge.classList.contains("show"),
        edgeState: edge.dataset.state,
        tagState: Array.from(document.querySelectorAll(".enemy-tag")).find((el) => el.classList.contains("ringer"))?.querySelector("u")?.textContent ?? null,
      };
    });
    const wantHp = [60, 40, 20, 0];
    for (let i = 0; i < 4; i++) {
      await waitReady(d.page);
      await aim(d.page, 18, -86.4);
      await attackOnce(d.page);
      await d.page.waitForFunction((want) => {
        const g = window.__mountain.world.siege.gate;
        return g.open || g.hp <= want;
      }, wantHp[i], { timeout: 90000, polling: 30 });
    }
    await d.page.waitForFunction(() => window.__mountain.world.siege.gate.open === true, undefined, { timeout: 90000, polling: 30 });
    await d.page.waitForTimeout(150);
    const opened = await d.page.evaluate(() => {
      const w = window.__mountain.world;
      const r = w.siege.reinforcements.find((x) => x.campId === "stockade");
      return {
        gate: { open: w.siege.gate.open, hp: w.siege.gate.hp, barBroken: w.siege.gate.barBroken, reason: w.siege.gate.openReason },
        campCleared: w.camps.find((c) => c.id === "stockade").cleared,
        fragments: w.fragments.slice(),
        checkpoint: w.checkpoint,
        reinforce: r,
        reinEnemies: w.enemies.filter((e) => e.id.startsWith("stockade-rein-")).length,
        flee: w.siege.flee,
        gong: w.gongs.find((g) => g.campId === "stockade").state,
        toast: document.getElementById("toast").textContent,
      };
    });
    await d.page.waitForFunction(() => {
      const left = window.__mountain.renderer.scene.getTransformNodeByName("stockade-gate-leaf-left");
      return left && left.rotation.y >= 1.5;
    }, undefined, { timeout: 90000, polling: 30 });
    const gateAnim = await d.page.evaluate(() => {
      const scene = window.__mountain.renderer.scene;
      const left = scene.getTransformNodeByName("stockade-gate-leaf-left");
      const right = scene.getTransformNodeByName("stockade-gate-leaf-right");
      const bar = scene.getTransformNodeByName("stockade-gate-bar");
      return { leftRotY: left?.rotation.y ?? null, rightRotY: right?.rotation.y ?? null, barEnabled: bar?.isEnabled() ?? null };
    });
    await d.page.waitForFunction(() => window.__mountain.world.siege.flee.despawned === 5, undefined, { timeout: 90000, polling: 50 });
    const fled = await d.page.evaluate(() => {
      const w = window.__mountain.world;
      return { flee: w.siege.flee, alive: w.enemies.filter((e) => e.id.startsWith("stockade-") && !e.dead).length };
    });
    report.acts.D1_bar = {
      flags,
      closed,
      opened,
      gateAnim,
      fled,
      pass: flags.all.siege === true && flags.siege === true
        && closed.gate.open === false && closed.gate.hp === 80 && closed.gate.maxHp === 80
        && closed.blocked === true && closed.playerZ > -85.4
        && Math.abs(closed.leafLeftRotY ?? 9) < 0.01 && Math.abs(closed.leafRightRotY ?? 9) < 0.01 && closed.barEnabled === true
        && closed.edgeShown === true && closed.edgeState === "ringing"
        && /^敲锣 \d\.\d$/.test(closed.tagState ?? "")
        && opened.gate.open === true && opened.gate.hp === 0 && opened.gate.barBroken === true && opened.gate.reason === "bar"
        && opened.campCleared === true && opened.fragments.includes("stockade")
        && opened.reinforce.state !== "arrived" && opened.reinforce.arrived === 0 && opened.reinEnemies === 0
        && opened.flee.fleeing === 5 && opened.toast.includes("寨门已开（门闩断了）")
        && gateAnim.leftRotY >= GATES.gateOpenAngleMin && gateAnim.rightRotY <= -GATES.gateOpenAngleMin && gateAnim.barEnabled === false
        && fled.flee.fleeing === 0 && fled.flee.despawned === 5 && fled.alive === 0,
    };
    await closeAct(d);
  }

  // ───────────────────────── F. 门关着的外观机位（整门 + 门闩 + 锣手 + 方位标） ─────────────────────────
  {
    const f = await newAct("F", `${base}/mountain.html?flags=siege`);
    await teleport(f.page, 18, -80.6, 18, -86.2);
    const view = await f.page.waitForFunction(() => {
      const m = window.__mountain;
      const w = m.world;
      const scene = m.renderer.scene;
      const left = scene.getTransformNodeByName("stockade-gate-leaf-left");
      const right = scene.getTransformNodeByName("stockade-gate-leaf-right");
      const bar = scene.getTransformNodeByName("stockade-gate-bar");
      const ch = w.siege.ringer?.channel ?? 0;
      if (!left || !right || !bar || !(ch > 0)) return false;
      const edge = document.getElementById("gong-edge");
      const tag = Array.from(document.querySelectorAll(".enemy-tag")).find((el) => el.classList.contains("ringer"));
      return {
        gateOpen: w.siege.gate.open,
        gateHp: w.siege.gate.hp,
        leftRotY: left.rotation.y,
        rightRotY: right.rotation.y,
        barEnabled: bar.isEnabled(),
        edgeShown: edge.classList.contains("show"),
        edgeState: edge.dataset.state,
        ringerState: tag?.querySelector("u")?.textContent ?? null,
        gongState: w.gongs.find((g) => g.campId === "stockade").state,
      };
    }, undefined, { timeout: 90000, polling: 30 }).then((h) => h.jsonValue());
    await shot(f.page, "siege-gate-closed.png");
    report.acts.F_closedView = {
      view,
      pass: view.gateOpen === false && view.gateHp === 80
        && Math.abs(view.leftRotY ?? 9) < 0.01 && Math.abs(view.rightRotY ?? 9) < 0.01 && view.barEnabled === true
        && view.edgeShown === true && view.edgeState === "ringing"
        && /^敲锣 \d\.\d$/.test(view.ringerState ?? ""),
    };
    await closeAct(f);
  }

  // ───────────────────────── D2. 援兵到场 2 人 → 破锣 → 6 人逃散 ─────────────────────────
  {
    const d2 = await newAct("D2", `${base}/mountain.html?flags=siege`);
    await teleport(d2.page, 18, -82, 18, -86.4);
    await d2.page.evaluate(() => {
      const w = window.__mountain.world;
      w.player.maxHp = 6000;
      w.player.hp = 6000;
      w.player.body.maxHp = 6000;
      w.player.body.hp = 6000;
    });
    await d2.page.waitForFunction(() => {
      const w = window.__mountain.world;
      const r = w.siege.reinforcements.find((x) => x.campId === "stockade");
      return w.gongs.find((g) => g.campId === "stockade").state === "alerted" && r.state === "pending";
    }, undefined, { timeout: 90000, polling: 30 });
    const pending = await d2.page.evaluate(() => {
      const w = window.__mountain.world;
      return {
        gong: w.gongs.find((g) => g.campId === "stockade").state,
        reinforce: w.siege.reinforcements.find((x) => x.campId === "stockade"),
        reinEnemies: w.enemies.filter((e) => e.id.startsWith("stockade-rein-")).length,
      };
    });
    await d2.page.waitForFunction(() => window.__mountain.world.siege.reinforcements.find((x) => x.campId === "stockade").state === "arrived", undefined, { timeout: 90000, polling: 30 });
    await d2.page.waitForTimeout(120);
    const arrived = await d2.page.evaluate(() => {
      const w = window.__mountain.world;
      const r = w.siege.reinforcements.find((x) => x.campId === "stockade");
      const rein = w.enemies.filter((e) => e.id.startsWith("stockade-rein-"));
      return {
        reinforce: r,
        rein: rein.map((e) => [e.id, e.kind, e.name, Math.round(e.hp), !e.dead]),
        aliveStockade: w.enemies.filter((e) => e.id.startsWith("stockade-") && !e.dead).length,
        toast: document.getElementById("toast").textContent,
      };
    });
    const gongPos = await d2.page.evaluate(() => {
      const g = window.__mountain.world.gongs.find((x) => x.campId === "stockade");
      return { x: g.x, z: g.z };
    });
    await equipBow(d2.page);
    await aim(d2.page, gongPos.x, gongPos.z);
    await attackOnce(d2.page);
    await d2.page.waitForFunction(() => window.__mountain.world.siege.gate.open === true, undefined, { timeout: 90000, polling: 30 });
    await d2.page.waitForTimeout(150);
    const cleared = await d2.page.evaluate(() => {
      const w = window.__mountain.world;
      return {
        gong: w.gongs.find((g) => g.campId === "stockade").state,
        gate: { open: w.siege.gate.open, reason: w.siege.gate.openReason },
        campCleared: w.camps.find((c) => c.id === "stockade").cleared,
        flee: w.siege.flee,
        toast: document.getElementById("toast").textContent,
      };
    });
    await d2.page.waitForFunction(() => window.__mountain.world.siege.flee.despawned === 7, undefined, { timeout: 90000, polling: 50 });
    const gone = await d2.page.evaluate(() => {
      const w = window.__mountain.world;
      return { flee: w.siege.flee, alive: w.enemies.filter((e) => e.id.startsWith("stockade-") && !e.dead).length };
    });
    report.acts.D2_reinforce = {
      pending,
      arrived,
      cleared,
      gone,
      pass: pending.gong === "alerted" && pending.reinforce.state === "pending" && pending.reinforce.remaining > 4 && pending.reinEnemies === 0
        && arrived.reinforce.state === "arrived" && arrived.reinforce.arrived === 2
        && arrived.rein.length === 2 && arrived.rein.every((r) => r[3] > 0 && r[4] === true)
        && arrived.aliveStockade === 7 && arrived.toast.includes("援兵到了")
        && cleared.gong === "broken" && cleared.gate.open === true && cleared.gate.reason === "gong"
        && cleared.campCleared === true && cleared.flee.fleeing === 7
        && gone.flee.fleeing === 0 && gone.flee.despawned === 7 && gone.alive === 0,
    };
    await closeAct(d2);
  }

  // ───────────────────────── E. WP4 望楼灯（同机位清前/清后） ─────────────────────────
  {
    const e = await newAct("E", `${base}/mountain.html?flags=siege`);
    await e.page.evaluate(() => {
      const w = window.__mountain.world;
      w.player.maxHp = 8000;
      w.player.hp = 8000;
      w.player.body.maxHp = 8000;
      w.player.body.hp = 8000;
    });
    await teleport(e.page, 1, -153, -6.6, -161.8);
    // 仅视觉取证：把山顶守军挪到后院停住（保持存活，不触发自动清寨），避免匪首冲进镜头挡住望楼。
    await e.page.evaluate(() => {
      const w = window.__mountain.world;
      // 先把山顶锣置为已响（只排援兵，不再重置守军警戒），再把守军挪到后院停住。
      w.ringGong("summit");
      for (const enemy of w.enemies) {
        if (!enemy.id.startsWith("summit-")) continue;
        const x = 19;
        const z = -176;
        enemy.body.x = x;
        enemy.body.z = z;
        enemy.body.y = w.world.heightAt(x, z);
        enemy.body.vx = 0;
        enemy.body.vz = 0;
        enemy.home = { x, z };
        enemy.aggro = 0;
        enemy.leash = 0;
      }
    });
    await e.page.waitForFunction(() => {
      const light = window.__mountain.renderer.scene.lights.find((l) => l.name === "tower-light");
      return !!light && light.intensity > 0.05;
    }, undefined, { timeout: 90000, polling: 30 });
    const snap = () => e.page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      const scene = m.renderer.scene;
      const lampMeshes = scene.meshes.filter((mesh) => mesh.name.includes("summit-tower-lamp"));
      const light = scene.lights.find((l) => l.name === "tower-light");
      return {
        summitCleared: w.camps.find((c) => c.id === "summit").cleared,
        lampMeshes: lampMeshes.length,
        lampEnabled: lampMeshes.map((mesh) => mesh.isEnabled()),
        towerLight: light ? light.intensity : null,
        summitGateCleared: scene.meshes.filter((mesh) => mesh.material?.name === "banner-summit-cleared-gate").length,
        campFlagCleared: scene.meshes.filter((mesh) => mesh.material?.name === "banner-cleared-camp").length,
        flames: scene.getMeshByName("ember-flames-summit")?.isEnabled() ?? null,
      };
    });
    const before = await snap();
    await shot(e.page, "siege-summit-lamp-on.png");
    await e.page.evaluate(() => {
      window.__mountain.world.camps.find((c) => c.id === "summit").cleared = true;
    });
    await e.page.waitForFunction(() => {
      const scene = window.__mountain.renderer.scene;
      const light = scene.lights.find((l) => l.name === "tower-light");
      const lamp = scene.meshes.find((m) => m.name.includes("summit-tower-lamp"));
      return !!light && light.intensity === 0 && !!lamp && !lamp.isEnabled();
    }, undefined, { timeout: 90000, polling: 30 });
    const after = await snap();
    await shot(e.page, "siege-summit-lamp-off.png");
    report.acts.E_wp4Lamp = {
      before,
      after,
      pass: before.summitCleared === false && before.lampMeshes >= 1 && before.lampEnabled.every(Boolean)
        && before.towerLight !== null && before.towerLight > 0.05
        && before.summitGateCleared === 0
        && after.summitCleared === true && after.lampEnabled.every((v) => v === false)
        && after.towerLight === 0 && after.summitGateCleared >= 1 && after.flames === false,
    };
    await closeAct(e);
  }

  // ───────────────────────── H. 墙上弓手 PROBE（高处站岗 / 潜行不反应 / 可被射落） ─────────────────────────
  {
    const h = await newAct("H", `${base}/mountain.html?flags=siege`);
    await h.page.evaluate(() => {
      const w = window.__mountain.world;
      w.player.maxHp = 5000;
      w.player.hp = 5000;
      w.player.body.maxHp = 5000;
      w.player.body.hp = 5000;
    });
    await teleport(h.page, 31, -82.5, 16.55, -86.15);
    // 隔离：其它寨门守军（含锣手）挪远，只留墙上弓手读数；仍存活所以不会自动清寨。
    await h.page.evaluate(() => {
      const w = window.__mountain.world;
      const posted = w.enemies.find((enemy) => enemy.kind === "posted-archer");
      for (const enemy of w.enemies) {
        if (!enemy.id.startsWith("stockade-") || enemy === posted) continue;
        enemy.body.x = 50;
        enemy.body.z = -60;
        enemy.body.y = w.world.heightAt(50, -60);
        enemy.home = { x: 50, z: -60 };
        enemy.aggro = 0;
        enemy.leash = 0;
      }
    });
    const corridor = await h.page.evaluate(() => {
      const w = window.__mountain.world;
      const p = w.siege.posted;
      return { hidden: w.siege.stealth.hidden, shots: p?.shots ?? -1, alive: p?.alive ?? false, hp: p?.hp ?? -1, pos: [p?.x, p?.y, p?.z] };
    });
    await h.page.waitForTimeout(1500);
    const stillHidden = await h.page.evaluate(() => {
      const p = window.__mountain.world.siege.posted;
      return { shots: p?.shots ?? -1, pos: [p?.x, p?.y, p?.z] };
    });
    await teleport(h.page, 18, -80.6, 16.55, -86.15);
    await h.page.waitForFunction(() => (window.__mountain.world.siege.posted?.shots ?? 0) >= 1, undefined, { timeout: 90000, polling: 30 });
    const onDuty = await h.page.evaluate(() => {
      const m = window.__mountain;
      const w = m.world;
      const p = w.siege.posted;
      const tag = Array.from(document.querySelectorAll(".enemy-tag")).find((el) => el.classList.contains("posted"));
      return {
        posted: p,
        tag: tag ? { text: tag.querySelector("span")?.textContent, state: tag.querySelector("u")?.textContent, cls: tag.className } : null,
        roster: m.enemies.roster.filter((r) => r.id.startsWith("stockade-")).map((r) => [r.id, r.kind, r.name]),
        ground: w.world.heightAt(p.x, p.z),
        gateOpen: w.siege.gate.open,
      };
    });
    await h.page.waitForTimeout(1200);
    const posAfter = await h.page.evaluate(() => {
      const p = window.__mountain.world.siege.posted;
      return [p.x, p.y, p.z];
    });
    await shot(h.page, "siege-wall-archer.png");

    // 真实换弓 + 鼠标：等就绪再射，等 hp 下降或死亡，不靠墙钟猜周期。
    await equipBow(h.page);
    let hpBefore = onDuty.posted.hp;
    for (let n = 0; n < 4; n++) {
      const alive = await h.page.evaluate(() => window.__mountain.world.siege.posted?.alive ?? false);
      if (!alive) break;
      await h.page.evaluate(() => {
        const p = window.__mountain.world.siege.posted;
        window.__mountain.aimAt(p.x, p.z);
      });
      await waitReady(h.page);
      await attackOnce(h.page);
      await h.page.waitForFunction((hp) => {
        const p = window.__mountain.world.siege.posted;
        return !p || !p.alive || p.hp < hp;
      }, hpBefore, { timeout: 90000, polling: 30 });
      hpBefore = await h.page.evaluate(() => window.__mountain.world.siege.posted?.hp ?? 0);
    }
    const down = await h.page.evaluate(() => {
      const p = window.__mountain.world.siege.posted;
      return { alive: p?.alive ?? false, hp: p?.hp ?? 0, shots: p?.shots ?? 0, toast: document.getElementById("toast").textContent };
    });
    await shot(h.page, "siege-wall-archer-down.png");
    report.acts.H_wallArcher = {
      corridor,
      stillHidden,
      onDuty,
      posAfter,
      down,
      isolated: true,
      pass: corridor.hidden === true && corridor.shots === 0 && stillHidden.shots === 0
        && Math.abs(stillHidden.pos[0] - corridor.pos[0]) < 1e-6 && Math.abs(stillHidden.pos[1] - corridor.pos[1]) < 1e-6
        && onDuty.roster.length === 5 && onDuty.roster.some((r) => r[1] === "posted-archer" && r[2] === "墙上弓手")
        && onDuty.tag?.text === "墙上弓手" && onDuty.tag?.state === "墙上" && onDuty.tag.cls.includes("posted")
        && onDuty.posted.y > onDuty.ground + 3.5 && onDuty.posted.shots >= 1
        && Math.abs(posAfter[0] - onDuty.posted.x) < 1e-6 && Math.abs(posAfter[1] - onDuty.posted.y) < 1e-6
        && down.alive === false && down.hp <= 0 && onDuty.gateOpen === false,
    };
    await closeAct(h);
  }
} catch (e) {
  report.error = String(e?.stack ?? e);
} finally {
  report.finishedAt = new Date().toISOString();
  report.env.loadAfter = readLoad();
  report.ok = !report.error && report.errors.length === 0 && Object.values(report.acts).every((a) => a.pass);
  writeFileSync(`${outDir}/mountain-siege-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({
    ok: report.ok,
    error: report.error,
    errors: report.errors,
    acts: Object.fromEntries(Object.entries(report.acts).map(([k, v]) => [k, v.pass])),
    build: { raw: report.build.rawBytes, gzip: report.build.gzipLevel6Bytes, sha: report.build.sha256?.slice(0, 12) },
    load: report.env.loadAfter,
  }, null, 1));
  await browser.close();
}
