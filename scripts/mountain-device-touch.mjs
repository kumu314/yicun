// 真机 Android Chrome 触屏/布局验收（通过 CDP 接管已打开的 Chrome）。
// 前置：USB 连接并授权 adb；手机 Chrome 打开任意页；
//   adb forward tcp:9222 localabstract:chrome_devtools_remote
// 用法：ADB=<adb路径> node scripts/mountain-device-touch.mjs [baseUrl] [out.json]
// 默认 base=http://127.0.0.1:5392，输出 D:/opencode_temp/shots-device/mountain-device-touch-report.json
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";

const base = process.argv[2] ?? process.env.MOUNTAIN_URL ?? "http://127.0.0.1:5392";
const outFile = process.argv[3] ?? process.env.SHOT_DIR
  ? (process.argv[3] ?? `${process.env.SHOT_DIR}/mountain-device-touch-report.json`)
  : "D:/opencode_temp/shots-device/mountain-device-touch-report.json";
const cdpUrl = process.env.MOUNTAIN_CDP ?? "http://127.0.0.1:9222";
const adbBin = process.env.ADB ?? "D:/opencode_temp/platform-tools/adb.exe";
const outDir = outFile.slice(0, outFile.lastIndexOf("/"));
mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...args) => {
  try {
    return execFileSync(adbBin, args, { encoding: "utf8", timeout: 30000, env: { ...process.env, ADB_LIBUSB: process.env.ADB_LIBUSB ?? "1" } }).trim();
  } catch (e) {
    return "ERR " + (e?.message ?? e);
  }
};

const report = {
  date: new Date().toISOString(),
  device: {
    model: adb("shell", "getprop", "ro.product.model"),
    brand: adb("shell", "getprop", "ro.product.brand"),
    android: adb("shell", "getprop", "ro.build.version.release"),
    sdk: adb("shell", "getprop", "ro.build.version.sdk"),
    serial: adb("get-serialno"),
  },
  checks: {}, errors: [], ok: false,
};

const browser = await chromium.connectOverCDP(cdpUrl);
const context = browser.contexts()[0];
for (const extra of context.pages().slice(1)) await extra.close().catch(() => {});
const page = context.pages()[0];
const cdp = await context.newCDPSession(page);
page.on("pageerror", (e) => report.errors.push(String(e.message).slice(0, 300)));
page.on("console", (m) => { if (m.type() === "error") report.errors.push("console: " + m.text().slice(0, 200)); });

const active = async () => {
  try { await cdp.send("Page.setWebLifecycleState", { state: "active" }); } catch {}
  try { await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }); } catch {}
  await page.bringToFront();
};
const touch = async (x, y, hold = 90) => {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1 }] });
  await sleep(hold);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
};
const rect = (sel) => page.evaluate((s) => {
  const e = document.querySelector(s);
  if (!e) return null;
  const r = e.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 };
}, sel);

try {
  await page.goto(`${base}/mountain.html?classic=1`, { waitUntil: "load", timeout: 180000 });
  await active();
  await page.waitForFunction(() => !document.getElementById("start-go").disabled, undefined, { timeout: 180000 });
  await page.screenshot({ path: `${outDir}/01-device-start.png` });
  const vp = await page.evaluate(() => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio }));
  report.checks.viewport = vp;

  const start = await rect("#start-go");
  await touch(start.cx, start.cy, 120);
  await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.15, undefined, { timeout: 60000, polling: 50 });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${outDir}/02-device-gameplay.png` });

  const ids = ["#stick", "#touch-attack", "#touch-guard", "#touch-climb", "#touch-jump", "#touch-weapon", "#minimap-wrap"];
  const boxes = {};
  for (const id of ids) boxes[id] = await rect(id);
  const inView = Object.values(boxes).every((b) => b && b.w > 0 && b.h > 0 && b.x >= -1 && b.y >= -1 && b.x + b.w <= vp.w + 1 && b.y + b.h <= vp.h + 1);
  const overlaps = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const a = boxes[ids[i]], b = boxes[ids[j]];
    if (!a || !b || a.w === 0 || b.w === 0) continue;
    const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    if (ox > 1 && oy > 1) overlaps.push([ids[i], ids[j]]);
  }
  report.checks.layout = { inView, overlaps, minSize: Math.min(...Object.values(boxes).filter((b) => b && b.w > 0).map((b) => Math.min(b.w, b.h))), ok: inView && overlaps.length === 0 };

  const before = await page.evaluate(() => ({ x: __mountain.world.player.body.x, z: __mountain.world.player.body.z }));
  const stick = boxes["#stick"];
  await active();
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: stick.cx, y: stick.cy - Math.min(34, stick.h * 0.3), id: 1 }] });
  await sleep(1600);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  const after = await page.evaluate(() => ({ x: __mountain.world.player.body.x, z: __mountain.world.player.body.z }));
  report.checks.joystick = { moved: Math.hypot(after.x - before.x, after.z - before.z), ok: Math.hypot(after.x - before.x, after.z - before.z) > 0.2 };

  const guard = boxes["#touch-guard"];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: guard.cx, y: guard.cy, id: 1 }] });
  await sleep(1600);
  const guarding = await page.evaluate(() => __mountain.world.player.guard);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  report.checks.guard = { guarding, ok: guarding === true };

  for (const [name, sel, probe] of [
    ["attack", "#touch-attack", () => page.evaluate(() => __mountain.world.player.phase !== "idle")],
    ["jump", "#touch-jump", async () => await page.evaluate(() => __mountain.world.player.body.vy > 0)],
    ["weapon", "#touch-weapon", null],
  ]) {
    const b = boxes[sel];
    const pre = name === "weapon" ? await page.evaluate(() => __mountain.world.weapon) : null;
    await touch(b.cx, b.cy, 80);
    await sleep(250);
    const ok = name === "weapon" ? (await page.evaluate(() => __mountain.world.weapon)) !== pre : await probe();
    report.checks[name] = { ok };
  }

  const map = boxes["#minimap-wrap"];
  await touch(map.cx, map.cy, 80);
  await page.waitForFunction(() => __mountain.mapOpen === true, undefined, { timeout: 10000 });
  const t0 = await page.evaluate(() => __mountain.world.time);
  await page.waitForTimeout(400);
  const t1 = await page.evaluate(() => __mountain.world.time);
  await page.screenshot({ path: `${outDir}/03-device-map.png` });
  report.checks.map = { frozen: Math.abs(t1 - t0) < 0.03, ok: Math.abs(t1 - t0) < 0.03 };
  await page.evaluate(() => __mountain.toggleMap(false));

  const bg0 = await page.evaluate(() => __mountain.world.time);
  adb("shell", "input", "keyevent", "3");
  await sleep(1200);
  adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `${base}/mountain.html?classic=1`, "-n", "com.android.chrome/com.google.android.apps.chrome.Main");
  await sleep(2000);
  for (const extra of context.pages().slice(1)) await extra.close().catch(() => {});
  await active();
  const bg1 = await page.evaluate(() => ({ t: __mountain.world.time, running: __mountain.running }));
  report.checks.background = { ok: bg1.running && bg1.t > bg0 };

  adb("shell", "settings", "put", "system", "accelerometer_rotation", "0");
  adb("shell", "settings", "put", "system", "user_rotation", "1");
  await sleep(1800);
  await active();
  const vpL = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  const boxesL = {};
  for (const id of ids) boxesL[id] = await rect(id);
  const inViewL = Object.values(boxesL).every((b) => b && b.w > 0 && b.h > 0 && b.x >= -1 && b.y >= -1 && b.x + b.w <= vpL.w + 1 && b.y + b.h <= vpL.h + 1);
  const overlapsL = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const a = boxesL[ids[i]], b = boxesL[ids[j]];
    if (!a || !b || a.w === 0 || b.w === 0) continue;
    if (Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1) overlapsL.push([ids[i], ids[j]]);
  }
  await page.screenshot({ path: `${outDir}/04-device-landscape.png` });
  adb("shell", "settings", "put", "system", "user_rotation", "0");
  await sleep(1800);
  report.checks.orientation = { landscape: vpL, inViewL, overlapsL, ok: vpL.w > vpL.h && inViewL && overlapsL.length === 0 };

  report.ok = report.errors.length === 0 && Object.values(report.checks).every((v) => v.ok !== false);
} catch (e) {
  report.error = String(e?.stack ?? e);
} finally {
  writeFileSync(outFile, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ ok: report.ok, error: report.error, errors: report.errors, device: report.device, checks: Object.fromEntries(Object.entries(report.checks).map(([k, v]) => [k, v?.ok ?? v])) }, null, 1));
  await browser.close();
}
