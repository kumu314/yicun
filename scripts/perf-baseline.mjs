// #75 真机性能基线（桌面 GPU）：冷启动 → 可控、战斗内帧时间、切换兵器卡顿。
//
// 用构建产物 dist/index.html（file:// + offline），与发布形态一致。headless 是 SwiftShader 软渲染，
// 不算真机；真机读数需 PERF_HEADED=1（有头浏览器 + 真实 GPU）。手机端需人工测，脚本不覆盖。
//
// 用法：
//   PERF_HEADED=1 CHROME_PATH=<浏览器> node scripts/perf-baseline.mjs
//   PERF_SKIP_BATTLE=1 ...  只测冷启动
// 输出：一行 JSON；PERF_CSV 前缀可落帧时间 CSV，PERF_SHOT 前缀可落截图。
import { chromium } from "playwright-core";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { writeFileSync } from "node:fs";

const baseUrl = process.argv[2] || process.env.GAME_URL || pathToFileURL(resolve("dist/index.html")).href;
const headed = process.env.PERF_HEADED === "1";
const seconds = Number(process.env.PERF_SECONDS || 10);
const csvPrefix = process.env.PERF_CSV || "";
const shotPrefix = process.env.PERF_SHOT || "";

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  headless: !headed,
  args: headed ? ["--no-sandbox"] : ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});

const out = { env: { headed, seconds, browser: browser.version() }, coldStart: [], scenarios: [], gpu: null };

async function openPage(target = baseUrl) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(target);
  await page.locator("#stage[data-ready=true]").waitFor({ timeout: 30000 });
  return page;
}

async function readGpu(page) {
  return page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2");
    const ext = gl && gl.getExtension("WEBGL_debug_renderer_info");
    return ext
      ? {
          renderer: gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
          vendor: gl.getParameter(ext.UNMASKED_VENDOR_WEBGL),
          version: gl.getParameter(gl.VERSION),
        }
      : { renderer: "unavailable", vendor: null, version: null };
  });
}

/** 冷启动：从 goto 到 data-ready、再到按住 W 后位置真的变化（= 可操控）。 */
async function coldStartOnce(run) {
  const t0 = Date.now();
  const page = await openPage();
  const readyMs = Date.now() - t0;
  if (!out.gpu) out.gpu = await readGpu(page);
  await page.locator("#enter").click({ force: true });
  await page.locator("#debug").click({ force: true }).catch(() => {});
  await page.locator("#stage").click({ force: true }).catch(() => {});

  await page.keyboard.down("w");
  let controllableMs = null;
  for (let i = 0; i < 600; i++) {
    await page.waitForTimeout(16);
    const pos = /位置 ([-\d.]+) \/ ([-\d.]+)/.exec(await page.locator("#trace").innerText());
    if (pos && Math.abs(Number(pos[1])) + Math.abs(Number(pos[2])) > 0.001) {
      controllableMs = Date.now() - t0;
      break;
    }
  }
  await page.keyboard.up("w");
  await page.close();
  return { run, readyMs, controllableMs };
}

/** 一局真实战斗的帧时间；replay 时按固定无伤路线跑，保证采样全程都在战斗里。 */
async function battle({ label, encounter, replay = "", maxSeconds = seconds, switchWeapons = false }) {
  const page = await openPage(replay ? `${baseUrl}#replay=${replay}` : baseUrl);
  if (!replay) await page.selectOption("#challenge", encounter).catch(() => {});
  await page.locator("#enter").click({ force: true });
  await page.locator("#stage").click({ force: true }).catch(() => {});
  await page.waitForTimeout(250);

  await page.evaluate(() => {
    window.__frames = [];
    window.__switches = [];
    const tick = (t) => {
      window.__frames.push(t);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    window.addEventListener("keydown", (e) => {
      if (/^[1-4]$/.test(e.key)) window.__switches.push({ key: e.key, t: performance.now() });
    });
  });

  const ended = async () => /^(过关|再会一招)$/.test((await page.locator("#headline").innerText()).trim());
  const t0 = Date.now();
  let presses = 0;
  if (switchWeapons) await page.keyboard.down("w");
  while (Date.now() - t0 < maxSeconds * 1000 && !(await ended())) {
    await page.waitForTimeout(400);
    if (switchWeapons) {
      await page.keyboard.press(String((presses % 4) + 1));
      presses++;
    }
  }
  const liveMs = Date.now() - t0;
  if (switchWeapons) await page.keyboard.up("w");

  if (shotPrefix) await page.screenshot({ path: `${shotPrefix}-${label}.png` });
  const { frames, switches } = await page.evaluate(() => ({ frames: window.__frames, switches: window.__switches }));
  await page.close();

  const deltas = [];
  for (let i = 1; i < frames.length; i++) deltas.push(frames[i] - frames[i - 1]);
  const sorted = [...deltas].sort((a, b) => a - b);
  const pct = (p) => +sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))].toFixed(2);
  const over = (ms) => deltas.filter((d) => d > ms).length;
  const switchCost = switches.map((s) => {
    const idx = frames.findIndex((f) => f >= s.t);
    const seg = [];
    for (let i = Math.max(1, idx); i < Math.min(frames.length, idx + 4); i++) seg.push(frames[i] - frames[i - 1]);
    return +Math.max(...seg, 0).toFixed(2);
  });

  if (csvPrefix) writeFileSync(`${csvPrefix}-${label}.csv`, "frame_ms\n" + deltas.map((d) => d.toFixed(2)).join("\n"));
  return {
    label,
    encounter: replay ? `replay:${replay}` : encounter,
    liveMs,
    frames: frames.length,
    fps: +(frames.length / (liveMs / 1000)).toFixed(1),
    p50: pct(0.5),
    p95: pct(0.95),
    p99: pct(0.99),
    max: +sorted.at(-1).toFixed(2),
    over33ms: over(33.4),
    over50ms: over(50),
    switchWorstMs: switchCost.length ? Math.max(...switchCost) : null,
    switchCount: switchCost.length,
  };
}

try {
  for (let i = 0; i < Number(process.env.PERF_COLD_RUNS || 3); i++) out.coldStart.push(await coldStartOnce(i + 1));
  if (process.env.PERF_SKIP_BATTLE !== "1") {
    out.scenarios.push(await battle({ label: "duel-live", encounter: "duel", maxSeconds: 5, switchWeapons: true }));
    out.scenarios.push(await battle({ label: "pair-replay", replay: "pair-spear", maxSeconds: 12 }));
    out.scenarios.push(await battle({ label: "four-replay", replay: "four-bow-whip", maxSeconds: 12 }));
  }
  console.log(JSON.stringify(out, null, 1));
} finally {
  await browser.close();
}
