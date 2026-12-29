// 运行时内存探针（默认完整版 URL）：JS 堆 + GPU 贴图 + 网格顶点/索引。
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-memory.mjs [baseUrl]
// 产出：D:/opencode_temp/shots/mountain-memory-report.json，并打印 JSON 摘要。
import { mkdirSync, writeFileSync } from "node:fs";
import { launchGameBrowser } from "./browser-support.mjs";

const base = process.argv[2] ?? process.env.MOUNTAIN_URL ?? "http://127.0.0.1:5392";
const outDir = process.env.SHOT_DIR || "D:/opencode_temp/shots";
mkdirSync(outDir, { recursive: true });
const label = process.env.MEM_LABEL || "";
const headed = process.env.MOUNTAIN_HEADED === "1";
const viewport = { width: 1280, height: 720 };
const CHROME_ARGS = [
  "--disable-background-timer-throttling",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
  "--disable-features=CalculateNativeWinOcclusion",
  "--enable-precise-memory-info",
  // 采样前主动 GC，抵消「刚跑完冷启动还没回收」的噪声，before/after 才可比。
  "--js-flags=--expose-gc",
];
const report = { probe: "scripts/mountain-memory.mjs", label, base, startedAt: new Date().toISOString(), samples: {}, textures: [], errors: [], ok: false };

// 在页面里采样一次：JS 堆、贴图列表（按 GPU 字节估算）、网格规模。
const sampleFn = () => {
  // 有 --expose-gc 时先做两次全量 GC，再读 usedJSHeapSize。
  if (typeof window.gc === "function") {
    window.gc();
    window.gc();
  }
  const m = window.__mountain;
  const renderer = m?.renderer;
  const scene = renderer?.scene;
  if (!scene) return { ready: false, running: !!m?.running };
  let texBytes = 0;
  const tex = [];
  const seen = new Set();
  for (const t of scene.textures) {
    const inner = t._texture ?? t;
    const uid = inner?.uniqueId ?? t.uniqueId;
    if (seen.has(uid)) continue;
    seen.add(uid);
    let w = 0;
    let h = 0;
    try {
      const s = typeof t.getSize === "function" ? t.getSize() : { width: inner?.width ?? 0, height: inner?.height ?? 0 };
      w = s?.width ?? 0;
      h = s?.height ?? 0;
    } catch { /* ignore */ }
    const mips = t.generateMipMaps !== false && !!inner?.generateMipMaps;
    const bytes = Math.round(w * h * 4 * (mips ? 4 / 3 : 1));
    const info = { name: t.name || "(unnamed)", cls: t.getClassName?.() ?? "", w, h, mips, bytes, ready: (t.isReady?.() ?? null) };
    tex.push(info);
    texBytes += bytes;
  }
  tex.sort((a, b) => b.bytes - a.bytes);
  const meshes = scene.meshes;
  let vertices = 0;
  let indices = 0;
  const perMesh = [];
  for (const mesh of meshes) {
    const v = mesh.getTotalVertices?.() ?? 0;
    const i = mesh.getTotalIndices?.() ?? 0;
    vertices += v;
    indices += i;
    perMesh.push({ name: mesh.name, v, i });
  }
  perMesh.sort((a, b) => b.v - a.v);
  // CPU 侧几何副本：VertexBuffer.getData() 与 Geometry._indices（Babylon 会一直留着上传时的数组）。
  const geos = new Set();
  let cpuGeoBytes = 0;
  const cpuGeoTop = [];
  for (const mesh of meshes) {
    const g = mesh.geometry;
    if (!g || geos.has(g)) continue;
    geos.add(g);
    let gbytes = 0;
    const vbs = g._vertexBuffers || {};
    for (const k of Object.keys(vbs)) {
      const d = vbs[k]?.getData?.();
      if (d && typeof d.length === "number") gbytes += d.length * (d.BYTES_PER_ELEMENT ?? 8);
    }
    const idx = g._indices;
    if (idx && typeof idx.length === "number") gbytes += idx.length * (idx.BYTES_PER_ELEMENT ?? 8);
    cpuGeoBytes += gbytes;
    cpuGeoTop.push({ name: mesh.name, bytes: gbytes });
  }
  cpuGeoTop.sort((a, b) => b.bytes - a.bytes);
  const mats = scene.materials.map((x) => ({ name: x.name, cls: x.getClassName?.() ?? "" }));
  const mem = performance.memory
    ? {
        usedJSHeapSize: performance.memory.usedJSHeapSize,
        totalJSHeapSize: performance.memory.totalJSHeapSize,
        jsHeapSizeLimit: performance.memory.jsHeapSizeLimit,
      }
    : null;
  const engine = scene.getEngine?.();
  return {
    ready: true,
    running: !!m?.running,
    time: m?.world?.time ?? null,
    mem,
    textures: { count: scene.textures.length, unique: seen.size, bytes: texBytes },
    meshes: { count: meshes.length, vertices, indices, bufferBytesEstimate: Math.round(vertices * 12 + indices * 4), cpuGeometryBytes: cpuGeoBytes, cpuGeoTop: cpuGeoTop.slice(0, 20) },
    materials: { count: mats.length },
    engine: engine ? { renderWidth: engine.getRenderWidth?.(), renderHeight: engine.getRenderHeight?.(), drawCalls: engine._drawCalls?.current ?? engine.getInfo?.()?.drawCalls ?? null } : null,
  };
};

let browser;
try {
  browser = await launchGameBrowser({ headless: !headed, args: CHROME_ARGS });
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on("pageerror", (e) => report.errors.push("pageerror: " + e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/favicon/.test(m.text())) report.errors.push("console: " + m.text());
  });
  await page.goto(`${base}/mountain.html`, { waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => !document.getElementById("start-go").disabled, undefined, { timeout: 180000 });
  await page.evaluate((tier) => {
    localStorage.clear();
    localStorage.setItem("yicun.mountain.trainingHint", "1");
    if (tier) localStorage.setItem("yicun.mountain.quality", tier);
  }, process.env.MEM_TIER ?? "");
  await page.reload({ waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => !document.getElementById("start-go").disabled, undefined, { timeout: 180000 });
  await page.click("#start-go");
  await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.5, undefined, { timeout: 60000, polling: 50 });
  await page.mouse.move(viewport.width / 2, viewport.height / 2);

  const take = async (name) => {
    const r = await page.evaluate(sampleFn);
    report.samples[name] = r;
    return r;
  };
  await page.waitForTimeout(1500);
  await take("start");
  await page.waitForTimeout(5000);
  await take("after5s");
  // 贴图明细取 after5s。
  report.textures = await page.evaluate(() => {
    const scene = window.__mountain?.renderer?.scene;
    if (!scene) return [];
    const seen = new Set();
    const out = [];
    for (const t of scene.textures) {
      const inner = t._texture ?? t;
      const uid = inner?.uniqueId ?? t.uniqueId;
      if (seen.has(uid)) continue;
      seen.add(uid);
      let w = 0;
      let h = 0;
      try {
        const s = typeof t.getSize === "function" ? t.getSize() : { width: inner?.width ?? 0, height: inner?.height ?? 0 };
        w = s?.width ?? 0;
        h = s?.height ?? 0;
      } catch { /* ignore */ }
      const mips = t.generateMipMaps !== false && !!inner?.generateMipMaps;
      out.push({ name: t.name || "(unnamed)", cls: t.getClassName?.() ?? "", w, h, mips, bytes: Math.round(w * h * 4 * (mips ? 4 / 3 : 1)) });
    }
    out.sort((a, b) => b.bytes - a.bytes);
    return out;
  });
  report.meshes = await page.evaluate(() => {
    const scene = window.__mountain?.renderer?.scene;
    if (!scene) return [];
    return scene.meshes.map((x) => ({ name: x.name, v: x.getTotalVertices?.() ?? 0, i: x.getTotalIndices?.() ?? 0 })).sort((a, b) => b.v - a.v);
  });
  await context.close();
  const s0 = report.samples.start;
  const s1 = report.samples.after5s;
  report.ok = report.errors.length === 0 && !!s1?.ready;
  const summary = (s) => (s?.ready ? { jsMB: s.mem ? +(s.mem.usedJSHeapSize / 1048576).toFixed(2) : null, texMB: +(s.textures.bytes / 1048576).toFixed(2), texCount: s.textures.unique, meshes: s.meshes.count, verts: s.meshes.vertices, idx: s.meshes.indices, bufMB: +(s.meshes.bufferBytesEstimate / 1048576).toFixed(2), cpuGeoMB: +(s.meshes.cpuGeometryBytes / 1048576).toFixed(2), mats: s.materials.count } : s);
  report.summary = { start: summary(s0), after5s: summary(s1), topTextures: report.textures.slice(0, 30), topMeshes: report.meshes.slice(0, 15), topCpuGeo: s1?.meshes?.cpuGeoTop ?? [] };
} catch (e) {
  report.error = String(e?.stack ?? e);
} finally {
  report.finishedAt = new Date().toISOString();
  writeFileSync(`${outDir}/mountain-memory-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ ok: report.ok, label, error: report.error, errors: report.errors, summary: report.summary }, null, 1));
  if (browser) await browser.close();
}
