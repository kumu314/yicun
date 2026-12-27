// 行者模型验收探针：游戏内正/侧/背/头/脸机位截图，确认换 GLB 后骨架/挂点/动画仍可跑。
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-character.mjs [baseUrl]
// 输出：D:/opencode_temp/shots/mountain-character-report.json + char-*.png
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { launchGameBrowser } from "./browser-support.mjs";

const base = process.argv[2] ?? process.env.MOUNTAIN_URL ?? "http://127.0.0.1:5392";
const outDir = process.env.SHOT_DIR || "D:/opencode_temp/shots";
mkdirSync(outDir, { recursive: true });
const buildPath = "dist/mountain.html";
const build = existsSync(buildPath) ? {
  path: buildPath,
  rawBytes: readFileSync(buildPath).length,
  gzipLevel6Bytes: gzipSync(readFileSync(buildPath), { level: 6 }).length,
  sha256: createHash("sha256").update(readFileSync(buildPath)).digest("hex"),
  mtime: statSync(buildPath).mtime.toISOString(),
} : null;
const glbPath = "public/assets/v2/traveller.glb";
const glb = {
  path: glbPath,
  bytes: readFileSync(glbPath).length,
  sha256: createHash("sha256").update(readFileSync(glbPath)).digest("hex"),
};

const browser = await launchGameBrowser({ headless: process.env.MOUNTAIN_HEADED !== "1" });
const page = await browser.newPage({ viewport: { width: 1000, height: 1000 } });
const report = {
  script: "scripts/mountain-character.mjs",
  date: new Date().toISOString(),
  url: `${base}/mountain.html?classic=1`,
  environment: { browser: browser.version(), node: process.version, platform: process.platform },
  viewport: { width: 1000, height: 1000, deviceScaleFactor: 1 },
  build,
  glb,
  screenshots: {},
  pageErrors: [],
  verdict: { ok: false, checks: {} },
};
page.on("pageerror", (e) => report.pageErrors.push(e.message));
page.on("console", (m) => { if (m.type() === "error" && !/favicon/.test(m.text())) report.pageErrors.push(m.text()); });

try {
  await page.goto(`${base}/mountain.html?classic=1`, { waitUntil: "load", timeout: 120000 });
  await page.waitForFunction(() => { const b = document.getElementById("start-go"); return b && !b.disabled; }, undefined, { timeout: 120000 });
  await page.evaluate(() => localStorage.removeItem("yicun.mountain.save.v3"));
  await page.reload({ waitUntil: "load", timeout: 120000 });
  await page.waitForFunction(() => { const b = document.getElementById("start-go"); return b && !b.disabled; }, undefined, { timeout: 120000 });
  await page.bringToFront();
  await page.click("#start-go");
  await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.3, undefined, { timeout: 60000 });
  await page.evaluate(() => {
    const w = window.__mountain.world;
    const p = w.player.body;
    p.x = 0; p.z = 196; p.y = w.world.heightAt(0, 196); p.vx = p.vy = p.vz = 0;
    w.player.hp = w.player.maxHp;
    for (const e of w.enemies) {
      e.body.x = 900; e.body.z = 900;
      e.home = { x: 900, z: 900 }; e.aggro = .1; e.leash = .1;
    }
  });
  await page.waitForTimeout(500);
  const views = [
    ["front", { x: 0, y: 6.2, z: 200.2 }, { x: 0, y: 6.0, z: 196 }],
    ["threeq", { x: 2.2, y: 6.3, z: 199.0 }, { x: 0, y: 6.0, z: 196 }],
    ["side", { x: 3.2, y: 6.2, z: 196.2 }, { x: 0, y: 6.0, z: 196 }],
    ["back", { x: 0, y: 6.2, z: 192.0 }, { x: 0, y: 6.0, z: 196 }],
    ["head", { x: 0, y: 6.55, z: 197.2 }, { x: 0, y: 6.45, z: 196 }],
    ["face", { x: 0, y: 6.52, z: 192.9 }, { x: 0, y: 6.48, z: 196 }],
  ];
  for (const [name, cam, target] of views) {
    await page.evaluate(([c, t]) => window.__mountain.renderer.debugCamera(c, t), [cam, target]);
    await page.waitForTimeout(350);
    const path = `${outDir}/char-${name}.png`;
    await page.screenshot({ path });
    const bytes = readFileSync(path);
    report.screenshots[name] = { path, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
  }
  await page.evaluate(() => window.__mountain.renderer.debugCamera(null));
  report.verdict.checks.sixViews = Object.keys(report.screenshots).length === 6;

  // 四兵器近景：真实按 1–4 切换，镜头从角色右前方看挂点与兵器。
  report.weapons = {};
  for (const [key, name] of [["1", "sword"], ["2", "spear"], ["3", "whip"], ["4", "bow"]]) {
    await page.keyboard.press(key);
    await page.waitForTimeout(280);
    await page.evaluate(() => window.__mountain.renderer.debugCamera(
      { x: -3.3, y: 6.2, z: 191.8 },
      { x: 0.35, y: 6.15, z: 196 },
    ));
    await page.waitForTimeout(350);
    const path = `${outDir}/weapon-${name}.png`;
    await page.screenshot({ path });
    const bytes = readFileSync(path);
    report.weapons[name] = { path, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
  }
  await page.evaluate(() => window.__mountain.renderer.debugCamera(null));
  report.verdict.checks.fourWeapons = Object.keys(report.weapons).length === 4;
  report.verdict.checks.gzipWithinCap = !!build && build.gzipLevel6Bytes <= 1024 * 1024;
} catch (e) {
  report.error = String(e?.stack ?? e?.message ?? e);
} finally {
  report.pageErrors = [...new Set(report.pageErrors)];
  report.verdict.checks.noErrors = report.pageErrors.length === 0;
  report.verdict.ok = !report.error && Object.values(report.verdict.checks).every(Boolean);
  writeFileSync(`${outDir}/mountain-character-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.log(`[character] verdict=${JSON.stringify(report.verdict)} glb=${glb.bytes}B buildGzip=${build?.gzipLevel6Bytes}`);
  if (report.error) console.log(`[character] error: ${report.error}`);
  await browser.close();
  if (!report.verdict.ok) process.exitCode = 1;
}
