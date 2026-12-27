// 真机 Android Chrome 30 s 四场景性能验收（CDP 接管已打开的 Chrome）。
// 前置：USB 连接并授权 adb；手机 Chrome 打开任意页；
//   adb forward tcp:9222 localabstract:chrome_devtools_remote
// 用法：PERF_SECONDS=30 ADB=<adb路径> node scripts/mountain-device-perf.mjs [baseUrl] [out.json]
// 手机门：四场景 p95 ≤33.4 ms（质量计划 0.1）；页面保持 active/前台，只解除后台节流。
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";

const base = process.argv[2] ?? process.env.MOUNTAIN_URL ?? "http://127.0.0.1:5392";
const outFile = process.argv[3] ?? process.env.SHOT_DIR
  ? (process.argv[3] ?? `${process.env.SHOT_DIR}/mountain-device-perf-report.json`)
  : "D:/opencode_temp/shots-device/mountain-device-perf-report.json";
const cdpUrl = process.env.MOUNTAIN_CDP ?? "http://127.0.0.1:9222";
const adbBin = process.env.ADB ?? "D:/opencode_temp/platform-tools/adb.exe";
const seconds = Number(process.env.PERF_SECONDS ?? 30);
const outDir = outFile.slice(0, outFile.lastIndexOf("/"));
mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...args) => {
  try {
    return execFileSync(adbBin, args, { encoding: "utf8", timeout: 30000, env: { ...process.env, ADB_LIBUSB: process.env.ADB_LIBUSB ?? "1" } }).trim();
  } catch (e) { return "ERR " + (e?.message ?? e); }
};
const load = () => { try { return Number(execFileSync("powershell", ["-NoProfile", "-Command", "(Get-CimInstance Win32_Processor).LoadPercentage"], { encoding: "utf8", timeout: 20000 }).trim()); } catch { return null; } };
const stats = (frames) => {
  const a = frames.slice().sort((x, y) => x - y);
  const q = (p) => a[Math.min(a.length - 1, Math.floor(p * a.length))];
  return { n: a.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: a.at(-1), over33: a.filter((d) => d > 33.4).length / a.length * 100, fps: 1000 / (a.reduce((s, d) => s + d, 0) / a.length) };
};

const browser = await chromium.connectOverCDP(cdpUrl);
const context = browser.contexts()[0];
for (const extra of context.pages().slice(1)) await extra.close().catch(() => {});
const page = context.pages()[0];
const cdp = await context.newCDPSession(page);
const errors = [];
page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 300)));
page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text().slice(0, 200)); });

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

const report = {
  date: new Date().toISOString(),
  device: {
    model: adb("shell", "getprop", "ro.product.model"), brand: adb("shell", "getprop", "ro.product.brand"),
    android: adb("shell", "getprop", "ro.build.version.release"), sdk: adb("shell", "getprop", "ro.build.version.sdk"),
    serial: adb("get-serialno"),
  },
  chrome: (await (await fetch(cdpUrl.replace("/json/version", "") + "/json/version")).json()).Browser,
  viewport: await page.evaluate(() => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio })),
  seconds, loadBefore: load(), scenarios: [], errors, ok: false,
};
adb("shell", "settings", "put", "system", "screen_off_timeout", "2147483647");
adb("shell", "settings", "put", "global", "stay_on_while_plugged_in", "7");

const specs = {
  "foothill-start": { campId: null, place: null, map: false },
  "camp-melee": { campId: "stockade", place: [18, -92], map: false },
  "summit-boss": { campId: "summit", place: [0, -142], map: false },
  "full-map-open": { campId: null, place: [0, -142], map: true },
};

try {
  for (const [name, spec] of Object.entries(specs)) {
    await page.goto(`${base}/mountain.html?classic=1`, { waitUntil: "load", timeout: 180000 });
    await active();
    await page.waitForFunction(() => !document.getElementById("start-go").disabled, undefined, { timeout: 180000 });
    const start = await page.evaluate(() => { const r = document.getElementById("start-go").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await touch(start.x, start.y, 120);
    await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.2, undefined, { timeout: 60000, polling: 50 });

    await page.evaluate((s) => {
      const w = window.__mountain.world;
      if (!s.place) {
        w.reset();
        const path = window.__mountain.path;
        window.__mountain.aimAt(path[Math.min(path.length - 1, 3)].x, path[Math.min(path.length - 1, 3)].z);
        return;
      }
      const [cx, cz] = s.place;
      let best = null;
      for (let r = 0; r <= 14 && !best; r += 1) {
        const steps = r === 0 ? 1 : Math.max(8, Math.round(r * 8));
        for (let i = 0; i < steps; i++) {
          const a = (i / steps) * Math.PI * 2;
          const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
          if (w.world.blockedAt(x, z, 0.5) || !w.world.walkableAt(x, z) || w.world.waterDepthAt(x, z) > 0) continue;
          if (s.campId) {
            const foes = w.enemies.filter((e) => !e.dead && e.id.startsWith(s.campId + "-"));
            if (foes.length && Math.min(...foes.map((f) => Math.hypot(f.body.x - x, f.body.z - z))) > 12) continue;
          }
          best = { x, z }; break;
        }
      }
      if (!best) best = { x: cx, z: cz };
      const p = w.player.body;
      p.x = best.x; p.z = best.z; p.y = w.world.heightAt(best.x, best.z);
      p.vx = 0; p.vy = 0; p.vz = 0; p.stamina = p.maxStamina ?? p.stamina;
      window.__mountain.aimAt(cx, cz);
      if (s.campId) {
        const foes = w.enemies.filter((e) => !e.dead && e.id.startsWith(s.campId + "-"))
          .sort((a, b) => Math.hypot(a.body.x - best.x, a.body.z - best.z) - Math.hypot(b.body.x - best.x, b.body.z - best.z));
        if (foes[0]) window.__mountain.aimAt(foes[0].body.x, foes[0].body.z);
      }
    }, spec);

    if (spec.map) {
      await page.waitForTimeout(500);
      await page.evaluate(() => window.__mountain.toggleMap(true));
      await page.waitForFunction(() => window.__mountain.mapOpen === true, undefined, { timeout: 15000 });
    }
    await page.waitForTimeout(1200);
    if (name === "camp-melee" || name === "summit-boss") {
      await page.evaluate(() => {
        window.__perfKeep = setInterval(() => {
          const w = window.__mountain?.world; if (!w) return;
          w.player.hp = w.player.maxHp;
          for (const e of w.enemies) if (!e.dead) e.hp = e.maxHp;
        }, 250);
      });
    }
    await page.evaluate(() => {
      const rec = { frames: [], stop: false };
      window.__perfRec = rec;
      const tick = (t) => { if (rec.stop) return; rec.frames.push(t); requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    await active();
    const t0 = Date.now();
    await sleep(seconds * 1000);
    const raw = await page.evaluate(() => {
      const f = window.__perfRec.frames; window.__perfRec.stop = true;
      const d = []; for (let i = 1; i < f.length; i++) d.push(f[i] - f[i - 1]);
      return { d, state: { t: __mountain.world.time, x: __mountain.world.player.body.x, z: __mountain.world.player.body.z, hp: __mountain.world.player.hp, mapOpen: __mountain.mapOpen, tier: __mountain.quality.tier, canvas: { w: __mountain.renderer.engine.getRenderWidth(), h: __mountain.renderer.engine.getRenderHeight() } } };
    });
    const s = stats(raw.d);
    report.scenarios.push({ name, seconds: (Date.now() - t0) / 1000, ...s, load: load(), state: raw.state });
    await page.screenshot({ path: `${outDir}/perf-${name}.png` });
    console.log(name, JSON.stringify({ p50: s.p50, p95: s.p95, p99: s.p99, fps: s.fps, over33: s.over33, state: raw.state }));
  }
  report.ok = errors.length === 0 && report.scenarios.every((s) => s.p95 <= 33.4);
  report.gate = "mobile p95 <= 33.4 ms";
} catch (e) {
  report.error = String(e?.stack ?? e);
} finally {
  writeFileSync(outFile, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ ok: report.ok, error: report.error, errors: report.errors }, null, 1));
  await browser.close();
}
