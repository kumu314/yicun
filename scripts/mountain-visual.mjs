// 视觉切片截图探针（默认完整版 URL）：山岚/云海、草浪双时刻、湖面岸线、峰顶远眺。
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-visual.mjs [baseUrl]
// 产出：D:/opencode_temp/shots/visual-*.png + mountain-visual-report.json
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { launchGameBrowser } from "./browser-support.mjs";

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
const report = { probe: "scripts/mountain-visual.mjs", base, startedAt: new Date().toISOString(), shots: {}, errors: [], ok: false };
function sha256File(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

let browser;
try {
  browser = await launchGameBrowser({ headless: !headed, args: CHROME_ARGS });
  const context = await browser.newContext({ viewport, deviceScaleFactor: dpr });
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
  }, process.env.VISUAL_TIER ?? "");
  await page.reload({ waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => !document.getElementById("start-go").disabled, undefined, { timeout: 180000 });
  await page.click("#start-go");
  await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.5, undefined, { timeout: 60000, polling: 50 });
  await page.mouse.move(viewport.width / 2, viewport.height / 2);

  const shot = async (name) => {
    const file = `${outDir}/${name}`;
    await page.screenshot({ path: file });
    report.shots[name] = { file, sha256: sha256File(file), bytes: statSync(file).size };
  };
  // 山脚草坡：间隔两秒拍两张，验证风相位确实在动。
  await shot("visual-foothill-a.png");
  await page.waitForTimeout(2200);
  await shot("visual-foothill-b.png");
  // 可选隔离诊断（VISUAL_DIAG=1）：逐组关掉远景元素，定位远景硬边/条纹来源。
  if (process.env.VISUAL_DIAG === "1") {
    const diag = async (name, offPrefixes) => {
      await page.evaluate((prefixes) => {
        const s = window.__mountain.renderer.scene;
        for (const m of s.meshes) {
          const on = !prefixes.some((p) => m.name.startsWith(p));
          if (m.name.startsWith("mist-") || m.name.startsWith("cloud-") || m.name.startsWith("ridge-") || m.name === "sun-glow") {
            m.setEnabled(on);
          }
        }
      }, offPrefixes);
      await page.waitForTimeout(220);
      await shot(name);
    };
    await diag("diag-nomist.png", ["mist-"]);
    await diag("diag-nocloud.png", ["cloud-"]);
    await diag("diag-noridge.png", ["ridge-"]);
    await diag("diag-nosunglow.png", ["sun-glow"]);
    await diag("diag-normal.png", []);
  }

  // 固定夹具：移走敌人，避免战斗 UI 干扰构图。
  const tp = async (x, z, aimX, aimZ) => page.evaluate(([x, z, aimX, aimZ]) => {
    const m = window.__mountain;
    const w = m.world;
    const b = w.player.body;
    b.x = x; b.z = z; b.y = w.world.heightAt(x, z);
    b.vx = 0; b.vy = 0; b.vz = 0;
    w.player.hp = w.player.maxHp;
    w.player.dead = false;
    for (const e of w.enemies) { e.dead = true; e.body.x = 900; e.body.z = 900; }
    m.aimAt(aimX, aimZ);
    return { x: b.x, y: b.y, z: b.z };
  }, [x, z, aimX, aimZ]);

  // 湖畔：岸线泡沫与水面波光。
  report.lake = await tp(-68, 6, -96, 6);
  await page.waitForTimeout(800);
  await shot("visual-lake.png");

  // 峰顶远眺：三层远山 + 山岚云海。
  report.summit = await tp(0, -148, 0, -320);
  await page.waitForTimeout(800);
  await shot("visual-summit.png");

  report.quality = await page.evaluate(() => ({
    choice: window.__mountain.quality.choice,
    tier: window.__mountain.quality.tier,
    config: window.__mountain.quality.config,
    meshes: window.__mountain.renderer.scene.meshes.length,
  }));
  await context.close();
  const required = ["visual-foothill-a.png", "visual-foothill-b.png", "visual-lake.png", "visual-summit.png"];
  report.ok = report.errors.length === 0 && required.every((n) => !!report.shots[n]);
} catch (e) {
  report.error = String(e?.stack ?? e);
} finally {
  report.finishedAt = new Date().toISOString();
  writeFileSync(`${outDir}/mountain-visual-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ ok: report.ok, error: report.error, errors: report.errors, shots: Object.keys(report.shots), quality: report.quality }, null, 1));
  if (browser) await browser.close();
}
