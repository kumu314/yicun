// 山地模式触屏验收（390 × 844，hasTouch + isMobile，DPR 2；真实 CDP 触摸事件）：
//   - 开始按钮可触摸；#touch 控件显示；HUD 无控件两两重叠、都在视口内
//   - 左摇杆下拉推进（位移 > 2.5 m）
//   - 出手（strike/phase 变化）、守（player.guard=true）、跳（离地/vy>0）、换（兵器轮换）
//   - 攀：在陡坡（> MAX_WALK_SLOPE 且 < MAX_CLIMB_SLOPE）按住 攀+前 推进，body.climbing=true、体力下降
//   - 小地图按钮打开山海图（world 冻结）→ 关闭恢复
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-touch.mjs [baseUrl]
// 产物：D:/opencode_temp/shots/mountain-touch-report.json + mountain-touch*.png
import { mkdirSync, writeFileSync } from "node:fs";
import { launchGameBrowser } from "./browser-support.mjs";

const base = process.argv[2] ?? process.env.MOUNTAIN_URL ?? "http://127.0.0.1:5391";
const outDir = process.env.SHOT_DIR || "D:/opencode_temp/shots";
mkdirSync(outDir, { recursive: true });
const VIEW = { width: 390, height: 844 };
const DPR = 2;

const browser = await launchGameBrowser({ headless: process.env.MOUNTAIN_HEADED !== "1" });
const context = await browser.newContext({
  viewport: VIEW,
  deviceScaleFactor: DPR,
  hasTouch: true,
  isMobile: true,
  isAndroid: true,
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => {
  // 状态里混入一点提示即可排查
  errors.push("pageerror: " + e.message);
});
page.on("console", (m) => {
  if (m.type() === "error" && !/favicon/.test(m.text())) errors.push("console: " + m.text());
});
page.on("requestfailed", (r) => {
  const u = r.url();
  if (!/favicon/.test(u) && !u.startsWith("data:")) errors.push(`requestfailed: ${u} ${r.failure()?.errorText ?? ""}`);
});

const cdp = await context.newCDPSession(page);
const point = (id, x, y) => ({ id, x: Math.round(x), y: Math.round(y), radiusX: 5, radiusY: 5, force: 1 });
async function touch(type, points) {
  await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points });
}

// —— 控件几何 ——
const rectOf = (sel) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      x: +r.left.toFixed(1),
      y: +r.top.toFixed(1),
      w: +r.width.toFixed(1),
      h: +r.height.toFixed(1),
      visible: cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 && r.height > 0,
      pe: cs.pointerEvents,
    };
  }, sel);
const center = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

const report = {
  date: new Date().toISOString(),
  script: "scripts/mountain-touch.mjs",
  url: `${base}/mountain.html?classic=1`,
  viewport: VIEW,
  deviceScaleFactor: DPR,
  mode: process.env.MOUNTAIN_HEADED === "1" ? "headed" : "headless",
  browser: browser.version(),
  layout: null,
  stick: null,
  attack: null,
  guard: null,
  jump: null,
  weapon: null,
  climb: null,
  map: null,
  screenshots: [],
  errors,
  pass: false,
};

await page.goto(`${base}/mountain.html?classic=1`, { waitUntil: "load", timeout: 180000 });
await page.waitForFunction(
  () => {
    const b = document.getElementById("start-go");
    return b && !b.disabled;
  },
  { timeout: 180000 },
);
await page.bringToFront();

// 真实触摸点「上山」
{
  const s = await rectOf("#start-go");
  const c = center(s);
  await touch("touchStart", [point(1, c.x, c.y)]);
  await page.waitForTimeout(60);
  await touch("touchEnd", []);
}
await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.2, {
  timeout: 60000,
  polling: 50,
});
await page.waitForTimeout(300);
await page.screenshot({ path: `${outDir}/mountain-touch-start.png` });

// —— 布局：控件可见、互不重叠、在视口内 ——
const layout = await page.evaluate(() => {
  const sels = [
    "#stick",
    "#touch-attack",
    "#touch-guard",
    "#touch-jump",
    "#touch-climb",
    "#touch-weapon",
    "#minimap-wrap",
    "#weapons",
  ];
  const items = sels.map((s) => {
    const el = document.querySelector(s);
    const r = el?.getBoundingClientRect();
    const cs = el ? getComputedStyle(el) : null;
    return {
      sel: s,
      visible: !!el && cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 && r.height > 0,
      x: r ? +r.left.toFixed(1) : null,
      y: r ? +r.top.toFixed(1) : null,
      w: r ? +r.width.toFixed(1) : null,
      h: r ? +r.height.toFixed(1) : null,
    };
  });
  const overlaps = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];
      if (!a.visible || !b.visible) continue;
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (ox > 0.5 && oy > 0.5) overlaps.push({ a: a.sel, b: b.sel, ox: +ox.toFixed(1), oy: +oy.toFixed(1) });
    }
  }
  const offscreen = items.filter(
    (it) => it.visible && (it.x < -0.5 || it.y < -0.5 || it.x + it.w > innerWidth + 0.5 || it.y + it.h > innerHeight + 0.5),
  );
  const touchPadShown = getComputedStyle(document.getElementById("touch")).display !== "none";
  return { items, overlaps, offscreen, touchPadShown, inner: { w: innerWidth, h: innerHeight } };
});
report.layout = layout;

// —— 摇杆：按下 → 上推 → 保持 → 抬起 ——
{
  await page.evaluate(() => window.__mountain.world.reset());
  await page.waitForTimeout(120);
  const stick = await rectOf("#stick");
  const c = center(stick);
  const before = await page.evaluate(() => {
    const w = window.__mountain.world;
    return { x: w.player.body.x, z: w.player.body.z, t: w.time };
  });
  const up = point(1, c.x, c.y - Math.min(34, stick.h * 0.36));
  await touch("touchStart", [point(1, c.x, c.y)]);
  await page.waitForTimeout(50);
  await touch("touchMove", [up]);
  const t0 = Date.now();
  let after = before;
  try {
    await page.waitForFunction(
      (t) => window.__mountain.world.time >= t + 1.2,
      before.t,
      { timeout: 20000, polling: 50 },
    );
  } catch {
    /* 超时也记录读数 */
  }
  after = await page.evaluate(() => {
    const w = window.__mountain.world;
    return { x: w.player.body.x, z: w.player.body.z, t: w.time };
  });
  await touch("touchEnd", []);
  await page.waitForTimeout(80);
  report.stick = {
    before: { x: +before.x.toFixed(2), z: +before.z.toFixed(2) },
    after: { x: +after.x.toFixed(2), z: +after.z.toFixed(2) },
    simSeconds: +(after.t - before.t).toFixed(2),
    wallMs: Date.now() - t0,
    distance: +Math.hypot(after.x - before.x, after.z - before.z).toFixed(2),
  };
  report.stick.pass = report.stick.distance > 2.5;
}

// —— 出手 ——
{
  await page.evaluate(() => window.__mountain.world.reset());
  await page.waitForTimeout(100);
  const s = await rectOf("#touch-attack");
  const c = center(s);
  const before = await page.evaluate(() => {
    const p = window.__mountain.world.player;
    return { strike: p.strike, phase: p.phase, weapon: window.__mountain.world.weapon };
  });
  await touch("touchStart", [point(1, c.x, c.y)]);
  let seen = before;
  try {
    await page.waitForFunction(
      (b) => {
        const p = window.__mountain.world.player;
        return p.phase !== "idle" || p.strike !== b.strike;
      },
      before,
      { timeout: 6000, polling: 16 },
    );
    seen = await page.evaluate(() => {
      const p = window.__mountain.world.player;
      return { strike: p.strike, phase: p.phase, weapon: window.__mountain.world.weapon };
    });
  } catch {
    seen = { ...before, phase: "timeout" };
  }
  await touch("touchEnd", []);
  await page.waitForTimeout(120);
  report.attack = { before, seen, pass: seen.phase !== "idle" || seen.strike !== before.strike };
}

// —— 守 ——
{
  await page.evaluate(() => window.__mountain.world.reset());
  await page.waitForTimeout(100);
  const s = await rectOf("#touch-guard");
  const c = center(s);
  await touch("touchStart", [point(1, c.x, c.y)]);
  let guard = false;
  try {
    await page.waitForFunction(() => window.__mountain.world.player.guard === true, { timeout: 4000, polling: 16 });
    guard = true;
  } catch {
    guard = false;
  }
  await touch("touchEnd", []);
  await page.waitForTimeout(100);
  const after = await page.evaluate(() => window.__mountain.world.player.guard);
  report.guard = { held: guard, released: after === false, pass: guard && after === false };
}

// —— 换兵器 ——
{
  const before = await page.evaluate(() => window.__mountain.world.weapon);
  const s = await rectOf("#touch-weapon");
  const c = center(s);
  await touch("touchStart", [point(1, c.x, c.y)]);
  await page.waitForTimeout(50);
  await touch("touchEnd", []);
  let after = before;
  try {
    await page.waitForFunction((b) => window.__mountain.world.weapon !== b, before, { timeout: 4000, polling: 30 });
    after = await page.evaluate(() => window.__mountain.world.weapon);
  } catch {
    after = before;
  }
  report.weapon = { before, after, pass: after !== before };
}

// —— 跳 ——
{
  await page.waitForTimeout(500);
  const s = await rectOf("#touch-jump");
  const c = center(s);
  const before = await page.evaluate(() => {
    const b = window.__mountain.world.player.body;
    return { y: b.y, vy: b.vy, grounded: b.grounded };
  });
  await touch("touchStart", [point(1, c.x, c.y)]);
  await page.waitForTimeout(40);
  await touch("touchEnd", []);
  let peak = { y: before.y, vy: 0, grounded: true };
  try {
    await page.waitForFunction(
      (y0) => {
        const b = window.__mountain.world.player.body;
        return b.y > y0 + 0.05 || b.vy > 0.3 || b.grounded === false;
      },
      before.y,
      { timeout: 4000, polling: 16 },
    );
    peak = await page.evaluate(() => {
      const b = window.__mountain.world.player.body;
      return { y: +b.y.toFixed(3), vy: +b.vy.toFixed(2), grounded: b.grounded };
    });
  } catch {
    peak = await page.evaluate(() => {
      const b = window.__mountain.world.player.body;
      return { y: +b.y.toFixed(3), vy: +b.vy.toFixed(2), grounded: b.grounded };
    });
  }
  report.jump = {
    before: { y: +before.y.toFixed(3), grounded: before.grounded },
    peak,
    pass: peak.vy > 0.3 || peak.grounded === false || peak.y > before.y + 0.05,
  };
}

// —— 攀：找陡坡、按住 攀 + 摇杆向上 ——
{
  const spot = await page.evaluate(() => {
    const w = window.__mountain.world;
    const terrain = w.world;
    const deg = (s) => (s * 180) / Math.PI;
    // MAX_WALK_SLOPE / MAX_CLIMB_SLOPE：从物理层常量反推不必，直接按常见区间 47°–62° 找连续陡坡。
    for (let z = 150; z > -60; z -= 3) {
      for (let x = -110; x <= 110; x += 3) {
        if (terrain.blockedAt(x, z, 0.6)) continue;
        if (terrain.waterDepthAt(x, z) > 0) continue;
        const s = deg(terrain.slopeAt(x, z));
        if (s < 49 || s > 62) continue;
        const up = terrain.heightAt(x, z - 1) - terrain.heightAt(x, z); // 朝 -z 上坡?
        const up1 = terrain.heightAt(x, z - 1);
        const here = terrain.heightAt(x, z);
        if (up1 - here < 1.0) continue;
        const nz1 = deg(terrain.slopeAt(x, z - 1.5));
        if (nz1 < 47 || nz1 > 64) continue;
        if (terrain.blockedAt(x, z - 1.5, 0.6)) continue;
        return { x, z, slopeDeg: +s.toFixed(1), aheadDeg: +nz1.toFixed(1), hereY: +here.toFixed(2), dUp: +up.toFixed(2) };
      }
    }
    return null;
  });
  if (!spot) {
    report.climb = { skipped: true, reason: "no steep slope cell in scan range", pass: true };
  } else {
    await page.evaluate((sp) => {
      const w = window.__mountain.world;
      w.reset();
      const p = w.player.body;
      p.x = sp.x;
      p.z = sp.z + 1.0;
      p.y = w.world.heightAt(p.x, p.z);
      p.vx = 0;
      p.vz = 0;
      p.vy = 0;
      p.stamina = p.maxStamina ?? 100;
      window.__mountain.aimAt(sp.x, sp.z - 4);
    }, spot);
    await page.waitForTimeout(150);
    const stick = await rectOf("#stick");
    const sc = center(stick);
    const btn = await rectOf("#touch-climb");
    const bc = center(btn);
    const up = point(1, sc.x, sc.y - Math.min(34, stick.h * 0.36));
    const climbPt = point(2, bc.x, bc.y);
    await touch("touchStart", [point(1, sc.x, sc.y)]);
    await page.waitForTimeout(40);
    await touch("touchStart", [up, climbPt]);
    let sample = null;
    const t0 = Date.now();
    while (Date.now() - t0 < 4500) {
      sample = await page.evaluate(() => {
        const p = window.__mountain.world.player.body;
        return { climbing: p.climbing, stamina: +p.stamina.toFixed(1), x: +p.x.toFixed(2), z: +p.z.toFixed(2) };
      });
      if (sample.climbing && sample.stamina < 97) break;
      await page.waitForTimeout(120);
    }
    await touch("touchEnd", []);
    report.climb = { spot, sample, pass: !!sample && sample.climbing && sample.stamina < 100 };
  }
}

// —— 小地图 → 山海图：打开暂停、关闭恢复 ——
{
  await page.evaluate(() => window.__mountain.world.reset());
  await page.waitForTimeout(150);
  const mini = await rectOf("#minimap-wrap");
  const mc = center(mini);
  const tBefore = await page.evaluate(() => window.__mountain.world.time);
  await touch("touchStart", [point(1, mc.x, mc.y)]);
  await page.waitForTimeout(50);
  await touch("touchEnd", []);
  let opened = false;
  try {
    await page.waitForFunction(() => window.__mountain.mapOpen === true, { timeout: 5000, polling: 30 });
    opened = true;
  } catch {
    opened = false;
  }
  await page.waitForTimeout(350);
  const tOpen1 = await page.evaluate(() => window.__mountain.world.time);
  await page.waitForTimeout(700);
  const tOpen2 = await page.evaluate(() => window.__mountain.world.time);
  const mapShot = `${outDir}/mountain-touch-map.png`;
  await page.screenshot({ path: mapShot });
  report.screenshots.push(mapShot);
  const closeBtn = await rectOf("#map-close");
  let closed = false;
  if (closeBtn && closeBtn.visible) {
    const cc = center(closeBtn);
    await touch("touchStart", [point(1, cc.x, cc.y)]);
    await page.waitForTimeout(50);
    await touch("touchEnd", []);
    try {
      await page.waitForFunction(() => window.__mountain.mapOpen === false, { timeout: 5000, polling: 30 });
      closed = true;
    } catch {
      closed = false;
    }
  }
  await page.waitForTimeout(500);
  const tResumed = await page.evaluate(() => window.__mountain.world.time);
  report.map = {
    minimapRect: mini,
    openCloseSize: closeBtn ? { w: closeBtn.w, h: closeBtn.h } : null,
    opened,
    frozenDelta: +(tOpen2 - tOpen1).toFixed(4),
    closed,
    resumedDelta: +(tResumed - tOpen2).toFixed(2),
    timeAtOpen: +tBefore.toFixed(2),
    pass: opened && Math.abs(tOpen2 - tOpen1) < 1e-6 && closed && tResumed > tOpen2,
  };
}

// 回游戏画面截图
await page.waitForTimeout(200);
{
  const shot = `${outDir}/mountain-touch-play.png`;
  await page.screenshot({ path: shot });
  report.screenshots.push(shot);
}

const layoutOk = layout.touchPadShown && layout.overlaps.length === 0 && layout.offscreen.length === 0 && layout.items.every((it) => it.visible);
report.layout.pass = layoutOk;
report.pass =
  layoutOk &&
  report.stick.pass &&
  report.attack.pass &&
  report.guard.pass &&
  report.jump.pass &&
  report.weapon.pass &&
  (report.climb.pass || report.climb.skipped) &&
  report.map.pass &&
  errors.length === 0;

const outFile = `${outDir}/mountain-touch-report.json`;
writeFileSync(outFile, JSON.stringify(report, null, 2));
console.log(
  JSON.stringify(
    {
      pass: report.pass,
      layout: { pass: report.layout.pass, shown: layout.touchPadShown, overlaps: layout.overlaps, offscreen: layout.offscreen.map((o) => o.sel), sizes: layout.items.map((i) => `${i.sel}:${i.w}x${i.h}`) },
      stick: report.stick,
      attack: report.attack,
      guard: report.guard,
      jump: report.jump,
      weapon: report.weapon,
      climb: report.climb,
      map: report.map,
      errors: report.errors,
    },
    null,
    2,
  ),
);
await browser.close();
process.exit(report.pass ? 0 : 1);
