// 山地模式性能验收：冷启动 + 四个基准场景各 30 s rAF 采样。
//
// 口径（见 docs/v2/mountain-quality-plan.md 第 0 层）：
//   - 桌面默认 1280 × 720、DPR 1、headed 真窗口走真实 GPU；
//     headless / SwiftShader 不能算真机读数，只作 CPU 回归。
//   - 四个场景：山脚开局、寨内混战、山顶匪首战、打开全图。
//   - 每场景独立新 context（无存档、无状态串味），等可操控后再热身、再采样。
//   - 帧时间 = requestAnimationFrame 相邻时间戳差；输出 fps / p50 / p95 / p99 / max /
//     >33.4 ms 占比 / >50 ms 占比 / 原始逐帧 CSV。
//   - 冷启动 = goto → #start-go 可点 → 点击并按住 W 后位置真的变化（可操控）。
//
// 用法：
//   MOUNTAIN_HEADED=1 node scripts/mountain-perf.mjs [baseUrl]
//   PERF_SECONDS=3 node scripts/mountain-perf.mjs            # 快速冒烟（不判 30 s 门）
//   PERF_SCENARIOS=foothill-start,summit-boss ...             # 只跑指定场景
//   PERF_COLD_RUNS=0 ...                                      # 跳过冷启动
// 退出码：页面报错 / 无帧 / 30 s 标准读数不过线时为 1；快速冒烟只报读数。
//
// 说明：为了 30 s 全程都处在战斗负载里，战斗场景里探针每 250 ms 补满玩家与存活敌人血量
// （只改血量，不改渲染、输入、AI 与伤害数字），否则敌人提前死光会变成站着采样。
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { writeFileSync as write } from "node:fs";
import os from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { launchGameBrowser } from "./browser-support.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const base = process.argv[2] ?? process.env.MOUNTAIN_URL ?? "http://127.0.0.1:5391";
const url = `${base}/mountain.html?classic=1`;
const headed = process.env.MOUNTAIN_HEADED !== "0";
const seconds = Number(process.env.PERF_SECONDS || 30);
const width = Number(process.env.PERF_WIDTH || 1280);
const height = Number(process.env.PERF_HEIGHT || 720);
const dpr = Number(process.env.PERF_DPR || 1);
const coldRuns = Number(process.env.PERF_COLD_RUNS ?? 3);
const outDir = process.env.PERF_OUT_DIR || "D:/opencode_temp/shots";
const waitLoad = process.env.PERF_WAIT_LOAD === "1";
const waitLoadMaxPct = Number(process.env.PERF_LOAD_MAX ?? 65);
const waitLoadMaxMs = Number(process.env.PERF_WAIT_LOAD_MAX_MS ?? 15 * 60 * 1000);
const waitLoadPollMs = Number(process.env.PERF_WAIT_POLL_MS ?? 15000);
const allScenarios = ["foothill-start", "camp-melee", "summit-boss", "full-map-open"];
const selected = new Set(
  (process.env.PERF_SCENARIOS || allScenarios.join(","))
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);
const standard = seconds >= 30;
mkdirSync(outDir, { recursive: true });

function buildInfo() {
  const file = resolve(ROOT, "dist/mountain.html");
  if (!existsSync(file)) return { path: file, exists: false };
  const bytes = readFileSync(file);
  return {
    path: file,
    exists: true,
    bytes: bytes.length,
    gzipLevel6: gzipSync(bytes, { level: 6 }).length,
    gzipLevel9: gzipSync(bytes, { level: 9 }).length,
    compression: "zlib gzip, level 6 (gzipLevel6 is the documented figure); level 9 shown separately",
    sha256: createHash("sha256").update(bytes).digest("hex"),
    mtime: statSync(file).mtime.toISOString(),
  };
}

function percentile(sorted, p) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

function stats(frames) {
  const deltas = [];
  for (let i = 1; i < frames.length; i++) deltas.push(frames[i] - frames[i - 1]);
  const sorted = [...deltas].sort((a, b) => a - b);
  const span = frames.length > 1 ? frames[frames.length - 1] - frames[0] : 0;
  const over = (ms) => deltas.filter((d) => d > ms).length;
  const r = (v) => (v === null || v === undefined ? null : +v.toFixed(2));
  const n = deltas.length;
  return {
    frames: frames.length,
    durationMs: Math.round(span),
    fps: span > 0 ? +((n / span) * 1000).toFixed(1) : null,
    p50: r(percentile(sorted, 0.5)),
    p95: r(percentile(sorted, 0.95)),
    p99: r(percentile(sorted, 0.99)),
    max: r(sorted.at(-1)),
    over33_4Pct: n ? +((over(33.4) / n) * 100).toFixed(2) : null,
    over50Pct: n ? +((over(50) / n) * 100).toFixed(2) : null,
    over100Ms: over(100),
  };
}

// —— 共享开发机负载取证（只读）：Win32_Processor.LoadPercentage + 1.2 s 内进程 CPU 增量 Top ——
// 高负载下读到的帧时间只能当「带负载注记的回归基线」，不能当干净机器的性能门结论。
const LOAD_SCRIPT =
  "$ErrorActionPreference='SilentlyContinue';" +
  "$a=@{}; Get-Process | ForEach-Object { if ($_.CPU -ne $null) { $a[$_.Id]=[double]$_.CPU } };" +
  "Start-Sleep -Milliseconds 1200;" +
  "$d=@(); Get-Process | ForEach-Object { if ($_.CPU -ne $null -and $a.ContainsKey($_.Id)) { $delta=[math]::Round([double]$_.CPU-$a[$_.Id],2); if ($delta -gt 0.05) { $d += [pscustomobject]@{ name=$_.Name; pid=$_.Id; cpuSec=[math]::Round($delta,2); pctOfMachine=[math]::Round(100*$delta/(1.2*[Environment]::ProcessorCount),1) } } } };" +
  "$top=@($d | Sort-Object cpuSec -Descending | Select-Object -First 6);" +
  "$load=(Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average;" +
  "[pscustomobject]@{ loadPct=[math]::Round($load,0); logicalCpus=[Environment]::ProcessorCount; top=$top } | ConvertTo-Json -Depth 4 -Compress";

function readMachineLoad() {
  if (process.platform !== "win32") return { unsupported: true };
  try {
    const out = execSync(`powershell -NoProfile -NonInteractive -Command "${LOAD_SCRIPT}"`, {
      encoding: "utf8",
      timeout: 20000,
      windowsHide: true,
    }).trim();
    const j = JSON.parse(out);
    return { samplingMs: 1200, ...j, at: new Date().toISOString() };
  } catch (e) {
    return { error: String(e?.message ?? e).slice(0, 300) };
  }
}

function countStats(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return {
    samples: values.length,
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    max: sorted.at(-1),
  };
}

const report = {
  date: new Date().toISOString(),
  script: "scripts/mountain-perf.mjs",
  mode: headed ? "headed (real window / GPU)" : "headless (SwiftShader/CPU regression only, not device baseline)",
  url,
  viewport: { width, height, deviceScaleFactor: dpr },
  sampleSeconds: seconds,
  standard30s: standard,
  machineLoad: null,
  gates: {
    desktopP95Ms: 20,
    desktopP99Ms: 33.4,
    coldStartControllableMs: 2000,
    gzipBudgetBytes: 1024 * 1024,
  },
  host: {
    platform: process.platform,
    arch: process.arch,
    cpu: os.cpus()[0]?.model ?? "unknown",
    cores: os.cpus().length,
    totalMemBytes: os.totalmem(),
    freeMemBytesAtStart: os.freemem(),
    node: process.version,
  },
  build: buildInfo(),
  browser: null,
  gpu: null,
  pageErrors: [],
  coldStart: [],
  scenarios: [],
  verdict: null,
};

// 共享开发机负载高时，性能读数只能当回归参考；可选等待低负载窗口再采样。
// 用法：PERF_WAIT_LOAD=1 PERF_LOAD_MAX=65 PERF_WAIT_LOAD_MAX_MS=900000 node scripts/mountain-perf.mjs
async function waitForLowLoad() {
  if (!waitLoad) return null;
  const started = Date.now();
  let last = null;
  let polls = 0;
  while (Date.now() - started <= waitLoadMaxMs) {
    polls++;
    last = readMachineLoad();
    if (typeof last.loadPct === "number" && last.loadPct <= waitLoadMaxPct) {
      return { ok: true, waitedMs: Date.now() - started, polls, load: last, thresholdPct: waitLoadMaxPct, maxWaitMs: waitLoadMaxMs };
    }
    await new Promise((r) => setTimeout(r, waitLoadPollMs));
  }
  return { ok: false, waitedMs: Date.now() - started, polls, load: last, thresholdPct: waitLoadMaxPct, maxWaitMs: waitLoadMaxMs };
}

const loadWait = await waitForLowLoad();
if (loadWait) report.loadWait = loadWait;

// headed 窗口被别的窗口盖住时 Chrome 会把 rAF 降到 1 Hz（帧时间约 1016 ms），
// 那是窗口遮挡节流而不是渲染慢；性能采样必须带以下启动参数，否则读数会被 1 Hz 长帧污染。
const PERF_CHROME_ARGS = [
  "--disable-background-timer-throttling",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
  "--disable-features=CalculateNativeWinOcclusion",
];
const browser = await launchGameBrowser({ headless: !headed, args: PERF_CHROME_ARGS });
report.browser = { version: browser.version(), headed, args: PERF_CHROME_ARGS };
report.machineLoad = { before: readMachineLoad(), during: [], after: null };

function wireErrors(page, sink) {
  page.on("pageerror", (e) => sink.push("pageerror: " + e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/favicon/.test(m.text())) sink.push("console: " + m.text());
  });
}

async function readGpu(page) {
  return page.evaluate(() => {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2") || c.getContext("webgl");
    if (!gl) return { renderer: "no-webgl", vendor: null };
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    return ext
      ? {
          renderer: gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
          vendor: gl.getParameter(ext.UNMASKED_VENDOR_WEBGL),
          version: gl.getParameter(gl.VERSION),
        }
      : { renderer: gl.getParameter(gl.RENDERER), vendor: gl.getParameter(gl.VENDOR), version: gl.getParameter(gl.VERSION) };
  });
}

async function openContext() {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: dpr,
  });
  const page = await context.newPage();
  return { context, page };
}

await pageSafely();

async function pageSafely() {
  // 冷启动：每次新 context，从 goto 到「按住 W 位置真的变了」。
  for (let run = 1; run <= coldRuns; run++) {
    const { context, page } = await openContext();
    const errs = [];
    wireErrors(page, errs);
    const t0 = Date.now();
    await page.goto(url, { waitUntil: "load", timeout: 180000 });
    await page.waitForFunction(
      () => {
        const b = document.getElementById("start-go");
        return b && !b.disabled;
      },
      undefined,
      { timeout: 180000 },
    );
    const readyMs = Date.now() - t0;
    if (!report.gpu) report.gpu = await readGpu(page);
    const nav = await page.evaluate(() => {
      const e = performance.getEntriesByType("navigation")[0];
      return e
        ? {
            domContentLoadedMs: +e.domContentLoadedEventEnd.toFixed(1),
            loadEventMs: +e.loadEventEnd.toFixed(1),
            nowSinceNavigationMs: +performance.now().toFixed(1),
          }
        : null;
    });
    const start = await page.evaluate(() => {
      const w = window.__mountain?.world;
      return { t: w?.time ?? 0, x: w?.player.body.x ?? 0, z: w?.player.body.z ?? 0 };
    });
    await page.bringToFront();
    await page.click("#start-go");
    await page.keyboard.down("w");
    let controllableMs = null;
    try {
      await page.waitForFunction(
        (s) => {
          const w = window.__mountain?.world;
          return (
            !!w &&
            window.__mountain.running &&
            w.time > s.t + 0.1 &&
            Math.hypot(w.player.body.x - s.x, w.player.body.z - s.z) > 0.05
          );
        },
        start,
        { timeout: 60000, polling: 50 },
      );
      controllableMs = Date.now() - t0;
    } catch {
      controllableMs = null;
    }
    await page.keyboard.up("w").catch(() => {});
    const marks = await page.evaluate(() =>
      performance
        .getEntriesByType("mark")
        .filter((m) => m.name.startsWith("mountain:"))
        .map((m) => ({ name: m.name.slice("mountain:".length), at: +m.startTime.toFixed(1) }))
        .sort((a, b) => a.at - b.at),
    );
    report.coldStart.push({ run, readyMs, controllableMs, nav, marks, errors: errs });
    report.pageErrors.push(...errs.map((e) => `cold#${run}: ${e}`));
    await context.close();
  }

  // 四场景：每个场景独立 context。
  for (const name of allScenarios) {
    if (!selected.has(name)) continue;
    const { context, page } = await openContext();
    const errs = [];
    wireErrors(page, errs);
    await page.goto(url, { waitUntil: "load", timeout: 180000 });
    await page.waitForFunction(
      () => {
        const b = document.getElementById("start-go");
        return b && !b.disabled;
      },
      undefined,
      { timeout: 180000 },
    );
    await page.bringToFront();
    if (!report.gpu) report.gpu = await readGpu(page);
    await page.click("#start-go");
    await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.2, undefined, {
      timeout: 60000,
      polling: 50,
    });

    const specs = {
      "foothill-start": { campId: null, place: null, map: false },
      "camp-melee": { campId: "stockade", place: [18, -92], map: false, keepAlive: true },
      "summit-boss": { campId: "summit", place: [0, -142], map: false, keepAlive: true },
      "full-map-open": { campId: null, place: [0, -142], map: true },
    };
    const spec = specs[name];

    const placed = await page.evaluate((s) => {
      const w = window.__mountain.world;
      const out = { spot: null, camp: null };
      if (!s.place) {
        w.reset();
        out.spot = { x: w.player.body.x, y: w.player.body.y, z: w.player.body.z };
        const path = window.__mountain.path;
        window.__mountain.aimAt(path[Math.min(path.length - 1, 3)].x, path[Math.min(path.length - 1, 3)].z);
      } else {
        const [cx, cz] = s.place;
        let best = null;
        // 从目标点向外螺旋找可站立、未堵死的落点。
        for (let r = 0; r <= 14 && !best; r += 1) {
          const steps = r === 0 ? 1 : Math.max(8, Math.round(r * 8));
          for (let i = 0; i < steps; i++) {
            const a = (i / steps) * Math.PI * 2;
            const x = cx + Math.cos(a) * r;
            const z = cz + Math.sin(a) * r;
            if (w.world.blockedAt(x, z, 0.5)) continue;
            if (!w.world.walkableAt(x, z)) continue;
            if (w.world.waterDepthAt(x, z) > 0) continue;
            if (s.campId) {
              const foes = w.enemies.filter((e) => !e.dead && e.id.startsWith(s.campId + "-"));
              if (foes.length && Math.min(...foes.map((e) => Math.hypot(e.body.x - x, e.body.z - z))) > 12) continue;
            }
            best = { x, z };
            break;
          }
        }
        if (!best) best = { x: cx, z: cz };
        const p = w.player.body;
        p.x = best.x;
        p.z = best.z;
        p.y = w.world.heightAt(best.x, best.z);
        p.vx = 0;
        p.vy = 0;
        p.vz = 0;
        p.stamina = p.maxStamina ?? p.stamina;
        window.__mountain.aimAt(cx, cz);
        out.spot = { x: best.x, y: p.y, z: best.z };
        if (s.campId) {
          const foes = w.enemies
            .filter((e) => !e.dead && e.id.startsWith(s.campId + "-"))
            .sort((a, b) => Math.hypot(a.body.x - best.x, a.body.z - best.z) - Math.hypot(b.body.x - best.x, b.body.z - best.z));
          if (foes[0]) window.__mountain.aimAt(foes[0].body.x, foes[0].body.z);
          const camp = w.camps.find((c) => c.id === s.campId);
          out.camp = camp ? { id: camp.id, x: camp.x, z: camp.z, radius: camp.radius } : null;
        }
      }
      return out;
    }, spec);

    if (spec.map) {
      await page.waitForTimeout(500);
      await page.evaluate(() => window.__mountain.toggleMap(true));
      await page.waitForFunction(() => window.__mountain.mapOpen === true, undefined, { timeout: 15000 });
    }

    // 热身：让相机/材质/建筑就位。
    await page.waitForTimeout(1200);

    // 战斗场景保持 30 s 持续战斗负载（只补血，不改任何渲染/AI 参数）。
    if (spec.keepAlive) {
      await page.evaluate(() => {
        window.__perfKeep = setInterval(() => {
          const w = window.__mountain?.world;
          if (!w) return;
          w.player.hp = w.player.maxHp;
          for (const e of w.enemies) if (!e.dead) e.hp = e.maxHp;
        }, 250);
      });
    }

    // 安装 rAF 采样器（不阻塞页面，由 Node 侧驱动输入并计时）。
    // 同时记下 engine._drawCalls.current（未开 SceneInstrumentation 时它是累计值，逐帧差值 = 每帧回落次数）。
    await page.evaluate(() => {
      const rec = { frames: [], dc: [], stop: false };
      window.__perfRec = rec;
      const tick = (t) => {
        if (rec.stop) return;
        rec.frames.push(t);
        const cur = window.__mountain?.renderer?.engine?._drawCalls?.current;
        rec.dc.push(typeof cur === "number" ? cur : null);
        if (rec.frames.length > 200000) {
          rec.stop = true;
          return;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const loadBefore = readMachineLoad();
    const t0 = Date.now();
    const endAt = t0 + seconds * 1000;
    let input = null;

    if (name === "foothill-start") {
      await page.keyboard.down("Shift");
      await page.keyboard.down("w");
      while (Date.now() < endAt) {
        await page.evaluate(() => {
          const w = window.__mountain.world;
          const p = w.player.body;
          const path = window.__mountain.path;
          let near = 0;
          let best = Infinity;
          for (let i = 0; i < path.length; i++) {
            const d = Math.hypot(path[i].x - p.x, path[i].z - p.z);
            if (d < best) {
              best = d;
              near = i;
            }
          }
          const pt = path[Math.min(path.length - 1, near + 7)];
          window.__mountain.aimAt(pt.x, pt.z);
        });
        await page.waitForTimeout(150);
      }
      await page.keyboard.up("w");
      await page.keyboard.up("Shift");
      input = "W + Shift, steering along pathSamples every 150 ms";
    } else if (spec.campId) {
      await page.mouse.move(width / 2, height / 2);
      await page.mouse.down({ button: "left" });
      await page.mouse.down({ button: "right" });
      while (Date.now() < endAt) {
        await page.evaluate((campId) => {
          const w = window.__mountain.world;
          const p = w.player.body;
          const foes = w.enemies
            .filter((e) => !e.dead && e.id.startsWith(campId + "-"))
            .sort((a, b) => Math.hypot(a.body.x - p.x, a.body.z - p.z) - Math.hypot(b.body.x - p.x, b.body.z - p.z));
          if (foes[0]) window.__mountain.aimAt(foes[0].body.x, foes[0].body.z);
        }, spec.campId);
        await page.waitForTimeout(160);
      }
      await page.mouse.up({ button: "right" });
      await page.mouse.up({ button: "left" });
      input = "hold left (attack) + right (guard), retarget nearest camp enemy every 160 ms, refill hp every 250 ms";
    } else if (name === "full-map-open") {
      await page.waitForTimeout(seconds * 1000);
      input = "none; full mountain map overlay kept open (world paused, renderer still draws every rAF)";
    }

    const loadAfter = readMachineLoad();
    const raw = await page.evaluate(() => {
      const rec = window.__perfRec;
      rec.stop = true;
      if (window.__perfKeep) {
        clearInterval(window.__perfKeep);
        delete window.__perfKeep;
      }
      const w = window.__mountain.world;
      const t = window.__mountain.renderer;
      const gl = t?.engine?._gl;
      return {
        frames: rec.frames,
        dc: rec.dc,
        state: {
          mapOpen: window.__mountain.mapOpen,
          time: +w.time.toFixed(2),
          x: +w.player.body.x.toFixed(2),
          y: +w.player.body.y.toFixed(2),
          z: +w.player.body.z.toFixed(2),
          hp: Math.round(w.player.hp),
          phase: w.player.phase,
          aliveEnemies: w.enemies.filter((e) => !e.dead).length,
          wave: w.engaged?.id ?? null,
          // 注意：未开 SceneInstrumentation 时 _drawCalls.current 是累计值；每帧回落看 drawCallsPerFrame。
          drawCallsCounterTotal: gl && t.engine._drawCalls ? t.engine._drawCalls.current : null,
          drawCallsInstrumented: false,
          meshes: t?.scene.meshes.length ?? -1,
          thinInstances: t?.scene.meshes.reduce((n, m) => n + (m.thinInstanceCount || 0), 0) ?? -1,
          activeMeshes: t?.scene.getActiveMeshes?.().length ?? null,
          materials: t?.scene.materials.length ?? -1,
          lights: t?.scene.lights.length ?? -1,
          postProcesses: t?.camera?._postProcesses?.filter(Boolean).length ?? null,
          glError: gl ? gl.getError() : null,
        },
      };
    });

    // 每帧回落次数：对累计计数器做相邻差，丢掉首帧与计数器回绕的负值。
    const dcDeltas = [];
    for (let i = 1; i < raw.dc.length; i++) {
      const a = raw.dc[i - 1];
      const b = raw.dc[i];
      if (typeof a === "number" && typeof b === "number" && b >= a) {
        const d = b - a;
        if (d > 0) dcDeltas.push(d);
      }
    }
    const st = stats(raw.frames);
    const entry = {
      name,
      input,
      seconds,
      placed,
      state: raw.state,
      drawCallsPerFrame: countStats(dcDeltas),
      machineLoad: {
        before: typeof loadBefore?.loadPct === "number" ? loadBefore.loadPct : null,
        after: typeof loadAfter?.loadPct === "number" ? loadAfter.loadPct : null,
      },
      ...st,
      errors: errs,
      csv: null,
    };
    report.machineLoad.during.push({ scenario: name, before: loadBefore, after: loadAfter });
    // 原始逐帧 CSV：每场景一个文件。
    const csvPath = `${outDir}/mountain-perf-${name}.csv`;
    const lines = ["frame_index,t_ms_from_first_frame,frame_ms"];
    for (let i = 0; i < raw.frames.length; i++) {
      const t = +(raw.frames[i] - raw.frames[0]).toFixed(3);
      const d = i > 0 ? +(raw.frames[i] - raw.frames[i - 1]).toFixed(3) : 0;
      lines.push(`${i},${t},${d}`);
    }
    write(csvPath, lines.join("\n") + "\n");
    entry.csv = csvPath;
    report.scenarios.push(entry);
    report.pageErrors.push(...errs.map((e) => `${name}: ${e}`));
    console.log(
      `[perf] ${name}: fps=${st.fps} p50=${st.p50} p95=${st.p95} p99=${st.p99} max=${st.max} over33.4=${st.over33_4Pct}% frames=${st.frames} dc/frame p50=${entry.drawCallsPerFrame?.p50 ?? null} meshes=${raw.state.meshes} active=${raw.state.activeMeshes} post=${raw.state.postProcesses} load=${entry.machineLoad.before}->${entry.machineLoad.after}% state=${JSON.stringify({ mapOpen: raw.state.mapOpen, hp: raw.state.hp, aliveEnemies: raw.state.aliveEnemies, glError: raw.state.glError })} errors=${errs.length}`,
    );
    await context.close();
  }

  // —— 结论 ——
  report.machineLoad.after = readMachineLoad();
  const g = report.gates;
  const loadReadings = [
    report.machineLoad.before?.loadPct,
    report.machineLoad.after?.loadPct,
    ...report.machineLoad.during.flatMap((d) => [d.before?.loadPct, d.after?.loadPct]),
  ].filter((v) => typeof v === "number");
  const maxLoadPct = loadReadings.length ? Math.max(...loadReadings) : null;
  const minLoadPct = loadReadings.length ? Math.min(...loadReadings) : null;
  const contention = maxLoadPct !== null && maxLoadPct >= 70;
  report.machineLoad.summary = {
    minLoadPct,
    maxLoadPct,
    contentionThresholdPct: 70,
    contention,
    note: contention
      ? "共享开发机负载 ≥70%：本次读数只作带负载注记的回归基线，不是干净机器的性能门结论"
      : "采样期间 LoadPercentage <70%（仍属单次读数，记录负载与 Top 进程）",
  };
  const scenarioPass = (s) => s.p95 !== null && s.p95 <= g.desktopP95Ms && s.p99 !== null && s.p99 <= g.desktopP99Ms;
  const coldOk = report.coldStart.length === 0 || report.coldStart.every((c) => c.controllableMs !== null && c.controllableMs <= g.coldStartControllableMs);
  const sizeOk = !report.build.exists || report.build.gzipLevel6 <= g.gzipBudgetBytes;
  const perfOk = report.scenarios.length > 0 && report.scenarios.every(scenarioPass);
  report.verdict = {
    standard30s: standard,
    perfOk,
    coldOk,
    sizeOk,
    pageErrors: report.pageErrors.length,
    pass: standard ? perfOk && coldOk && sizeOk && report.pageErrors.length === 0 : null,
    contention,
    validCleanBaseline: !contention,
    maxMachineLoadPct: maxLoadPct,
    failingScenarios: report.scenarios.filter((s) => !scenarioPass(s)).map((s) => s.name),
    coldStartMaxMs: report.coldStart.length
      ? Math.max(...report.coldStart.map((c) => c.controllableMs ?? Number.POSITIVE_INFINITY))
      : null,
    note: standard
      ? `30 s standard run: pass requires all four scenarios + cold start + gzip budget + zero page errors${
          contention ? "; CONTENDED shared machine (load >=70%) -> regression baseline only, NOT a clean gate reading" : ""
        }`
      : "non-30 s smoke run: reads only, pass is null",
  };
  const jsonPath = `${outDir}/mountain-perf-report.json`;
  writeFileSync(jsonPath, JSON.stringify(report, null, 2));
  console.log(`[perf] report: ${jsonPath}`);
  console.log(`[perf] verdict: ${JSON.stringify(report.verdict)}`);
  console.log(`[perf] build: raw=${report.build.bytes} gzip6=${report.build.gzipLevel6} sha256=${report.build.sha256?.slice(0, 12)}`);
  await browser.close();
  if (report.pageErrors.length || (standard && !report.verdict.pass)) process.exitCode = 1;
}
