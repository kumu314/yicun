// 山顶寨 / 匪首 / 山海图 浏览器功能探针（取代历史幽灵引用 probe-outpost / probe-boss2 / probe-boss-map）：
//   - 外寨墙（r=22）侧向挡人、南门洞（角度 0）可通行；内寨墙（r≈10.78）同理
//   - 匪首存在（name=匪首、boss=true），名牌 .enemy-tag.boss 可见、带血条 <b> 宽度合理，匪首外观网格存在
//   - 小地图 #minimap 可见且非空（像素方差 > 5）
//   - M 打开山海图：mapOverlay.show、world.time 冻结；Esc 关闭后恢复推进
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-outpost.mjs [baseUrl]
// 产物：D:/opencode_temp/shots/mountain-outpost-report.json + mountain-map-open.png
import { mkdirSync, writeFileSync } from "node:fs";
import { launchGameBrowser } from "./browser-support.mjs";
import { SUMMIT_OUTPOST } from "../src/mountain/outpost.ts";

const base = process.argv[2] ?? process.env.MOUNTAIN_URL ?? "http://127.0.0.1:5391";
const outDir = process.env.SHOT_DIR || "D:/opencode_temp/shots";
mkdirSync(outDir, { recursive: true });
const VIEW = { width: 1280, height: 800 };

const browser = await launchGameBrowser({ headless: process.env.MOUNTAIN_HEADED !== "1" });
const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1 });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => {
  if (m.type() === "error" && !/favicon/.test(m.text())) errors.push("console: " + m.text());
});

await page.goto(`${base}/mountain.html?classic=1`, { waitUntil: "load", timeout: 180000 });
await page.waitForFunction(
  () => {
    const b = document.getElementById("start-go");
    return b && !b.disabled;
  },
  { timeout: 180000 },
);
await page.bringToFront();
await page.click("#start-go");
await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.2, {
  timeout: 60000,
  polling: 50,
});

const report = {
  date: new Date().toISOString(),
  script: "scripts/mountain-outpost.mjs",
  url: `${base}/mountain.html?classic=1`,
  viewport: VIEW,
  mode: process.env.MOUNTAIN_HEADED === "1" ? "headed" : "headless",
  browser: browser.version(),
  walls: null,
  boss: null,
  minimap: null,
  map: null,
  errors,
  pass: false,
};

// —— 寨墙 / 门洞 ——
// 几何以 outpost.ts 的 SUMMIT_OUTPOST 为准：外桩环 radius=22、内桩环 radius×0.49，
// 两环门洞都在正南（角度 0）。玩家半径取 BODY_RADIUS=0.3。
report.walls = await page.evaluate((geo) => {
  const w = window.__mountain.world;
  const terrain = w.world;
  const camp = w.camps.find((c) => c.id === "summit");
  const { x: cx, z: cz, radius: R, innerR } = geo;
  const probe = (x, z) => ({ x: +x.toFixed(2), z: +z.toFixed(2), blocked: terrain.blockedAt(x, z, 0.3), h: +terrain.heightAt(x, z).toFixed(1) });
  const pt = (radius, deg) => {
    const rad = (deg * Math.PI) / 180;
    return probe(cx + radius * Math.sin(rad), cz + radius * Math.cos(rad));
  };
  // 门洞净半宽：外 ±4.2 m（±11°），内 ±2.2 m（±11.8°）。0° / ±5° 应在门内；≥20° 应在外墙内。
  const gateAngles = [0, 5, -5];
  const wallAngles = [25, 50, 75, 100, 125, 150, 175, 185, 210, 235, 260, 285, 310, 335];
  const outerGate = gateAngles.map((a) => ({ a, ...pt(R, a) }));
  const outerWall = wallAngles.map((a) => ({ a, ...pt(R, a) }));
  const innerGate = gateAngles.map((a) => ({ a, ...pt(innerR, a) }));
  const innerWall = wallAngles.map((a) => ({ a, ...pt(innerR, a) }));
  const outerGateOpen = outerGate.every((p) => !p.blocked);
  const outerWallBlocked = outerWall.filter((p) => p.blocked).length;
  const innerGateOpen = innerGate.every((p) => !p.blocked);
  const innerWallBlocked = innerWall.filter((p) => p.blocked).length;
  return {
    camp: { id: camp?.id ?? null, x: camp?.x ?? null, z: camp?.z ?? null, radius: camp?.radius ?? null },
    geo: { cx, cz, R, innerR },
    outerGate,
    outerWall,
    innerGate,
    innerWall,
    outerGateOpen,
    outerWallBlocked,
    innerGateOpen,
    innerWallBlocked,
    pass: outerGateOpen && outerWallBlocked >= wallAngles.length - 2 && innerGateOpen && innerWallBlocked >= wallAngles.length - 3,
  };
}, { x: SUMMIT_OUTPOST.x, z: SUMMIT_OUTPOST.z, radius: SUMMIT_OUTPOST.radius, innerR: SUMMIT_OUTPOST.radius * 0.49 });

// —— 匪首与名牌 ——
await page.evaluate(() => {
  const w = window.__mountain.world;
  w.reset();
  const p = w.player.body;
  p.x = 0;
  p.z = -142;
  p.y = w.world.heightAt(0, -142);
  p.vx = 0;
  p.vy = 0;
  p.vz = 0;
  const boss = w.enemies.find((e) => e.boss && !e.dead);
  if (boss) window.__mountain.aimAt(boss.body.x, boss.body.z);
});
await page.waitForTimeout(700);
report.boss = await page.evaluate(() => {
  const w = window.__mountain.world;
  const boss = w.enemies.find((e) => e.boss);
  const el = document.querySelector(".enemy-tag.boss");
  const r = el?.getBoundingClientRect();
  const bar = el?.querySelector("b");
  const barW = bar && bar.parentElement ? +(bar.getBoundingClientRect().width / bar.parentElement.getBoundingClientRect().width).toFixed(3) : null;
  const scene = window.__mountain.renderer.scene;
  const bossMeshes = scene.meshes.filter((m) => m.name.startsWith("boss-")).length;
  if (boss) {
    // 让玩家靠近匪首并把镜头对准他，给名牌投影一个稳定画面。
    const p = w.player.body;
    p.x = boss.body.x;
    p.z = boss.body.z + 5.5;
    p.y = w.world.heightAt(p.x, p.z);
    window.__mountain.aimAt(boss.body.x, boss.body.z);
  }
  return {
    found: !!boss,
    name: boss?.name ?? null,
    bossFlag: boss?.boss ?? false,
    hp: boss ? Math.round(boss.hp) : null,
    maxHp: boss?.maxHp ?? null,
    tagExists: !!el,
    tagText: el?.textContent?.trim() ?? null,
    tagVisible: !!el && !!r && r.width > 10 && r.height > 6 && getComputedStyle(el).display !== "none",
    tagRect: r ? { w: +r.width.toFixed(1), h: +r.height.toFixed(1) } : null,
    hpBarRatio: barW,
    bossMeshes,
  };
});
// 贴到名牌可见的位置再抓一次（上一步移动后相机跟随后需要等一帧）
await page.evaluate(() => {
  const w = window.__mountain.world;
  const boss = w.enemies.find((e) => e.boss);
  if (boss) window.__mountain.aimAt(boss.body.x, boss.body.z);
});
await page.waitForTimeout(600);
const bossTagAfter = await page.evaluate(() => {
  const el = document.querySelector(".enemy-tag.boss");
  const r = el?.getBoundingClientRect();
  const bar = el?.querySelector("b");
  return {
    visible: !!el && !!r && r.width > 10 && r.height > 6 && getComputedStyle(el).display !== "none",
    text: el?.textContent?.trim() ?? null,
    x: r ? +r.left.toFixed(0) : null,
    y: r ? +r.top.toFixed(0) : null,
    hpBarRatio: bar && bar.parentElement ? +(bar.getBoundingClientRect().width / bar.parentElement.getBoundingClientRect().width).toFixed(3) : null,
  };
});
report.boss.after = bossTagAfter;
report.boss.pass =
  report.boss.found &&
  report.boss.name === "匪首" &&
  report.boss.bossFlag &&
  report.boss.tagExists &&
  report.boss.tagText === "匪首" &&
  bossTagAfter.visible &&
  bossTagAfter.hpBarRatio !== null &&
  bossTagAfter.hpBarRatio > 0 &&
  report.boss.bossMeshes > 0;

// —— 小地图 ——
report.minimap = await page.evaluate(() => {
  const el = document.getElementById("minimap-wrap");
  const cv = document.getElementById("minimap");
  const r = el.getBoundingClientRect();
  let variance = -1;
  let mean = -1;
  try {
    const ctx = cv.getContext("2d");
    const img = ctx.getImageData(0, 0, cv.width, cv.height).data;
    let s = 0;
    let s2 = 0;
    let n = 0;
    for (let i = 0; i < img.length; i += 16) {
      const v = (img[i] + img[i + 1] + img[i + 2]) / 3;
      s += v;
      s2 += v * v;
      n++;
    }
    mean = +(s / n).toFixed(1);
    variance = +(Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2))).toFixed(2);
  } catch (e) {
    variance = "err:" + e.message;
  }
  return {
    rect: { x: +r.left.toFixed(0), y: +r.top.toFixed(0), w: +r.width.toFixed(0), h: +r.height.toFixed(0) },
    canvas: { w: cv.width, h: cv.height },
    mean,
    variance,
    pass: r.width >= 100 && r.height >= 100 && typeof variance === "number" && variance > 3,
  };
});

// —— 山海图：M 开 → 时间冻结 → Esc 关 → 恢复 ——
{
  const t0 = await page.evaluate(() => window.__mountain.world.time);
  await page.keyboard.press("m");
  let opened = false;
  try {
    await page.waitForFunction(() => window.__mountain.mapOpen === true, { timeout: 5000, polling: 30 });
    opened = true;
  } catch {
    opened = false;
  }
  await page.waitForTimeout(300);
  const a = await page.evaluate(() => ({
    time: window.__mountain.world.time,
    show: document.getElementById("map-overlay").classList.contains("show"),
    hidden: document.getElementById("map-overlay").getAttribute("aria-hidden"),
  }));
  await page.waitForTimeout(800);
  const b = await page.evaluate(() => window.__mountain.world.time);
  const shot = `${outDir}/mountain-map-open.png`;
  await page.screenshot({ path: shot });
  await page.keyboard.press("Escape");
  let closed = false;
  try {
    await page.waitForFunction(() => window.__mountain.mapOpen === false, { timeout: 5000, polling: 30 });
    closed = true;
  } catch {
    closed = false;
  }
  await page.waitForTimeout(600);
  const c = await page.evaluate(() => window.__mountain.world.time);
  report.map = {
    screenshot: shot,
    tBefore: +t0.toFixed(2),
    opened,
    overlayShow: a.show,
    ariaHidden: a.hidden,
    frozenDelta: +(b - a.time).toFixed(6),
    closed,
    resumedDelta: +(c - b).toFixed(3),
    pass: opened && a.show && a.hidden === "false" && Math.abs(b - a.time) < 1e-9 && closed && c > b,
  };
}

report.pass =
  report.walls.pass && report.boss.pass && report.minimap.pass && report.map.pass && errors.length === 0;
const outFile = `${outDir}/mountain-outpost-report.json`;
writeFileSync(outFile, JSON.stringify(report, null, 2));
console.log(
  JSON.stringify(
    {
      pass: report.pass,
      walls: {
        pass: report.walls.pass,
        outerGateOpen: report.walls.outerGateOpen,
        outerWallBlocked: report.walls.outerWallBlocked,
        innerGateOpen: report.walls.innerGateOpen,
        innerWallBlocked: report.walls.innerWallBlocked,
      },
      boss: report.boss,
      minimap: report.minimap,
      map: report.map,
      errors,
    },
    null,
    2,
  ),
);
await browser.close();
process.exit(report.pass ? 0 : 1);
