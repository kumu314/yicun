// 通用探针：查任意兵器节点在场景里的世界包围盒与屏幕投影。
// 目测在 3D 里不可靠（一个物体可能只露出一个侧棱、或被身体挡住），用数字判断。
//
// 用法：NODE=whip WEAPON=whip node scripts/probe-node.mjs
import { chromium } from "playwright-core";

const url = process.env.GAME_URL || "http://127.0.0.1:5179/";
const nodeName = process.env.NODE || "bow";
const weapon = process.env.WEAPON || nodeName;
const tier = process.env.TIER || "intro";

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const context = await browser.newContext({ viewport: { width: 960, height: 600 } });
const page = await context.newPage();
await page.addInitScript(() => {
  let virtual = 0;
  Object.defineProperty(performance, "now", { configurable: true, value: () => virtual });
  window.__advance = (ms) => { virtual += ms; };
});

await page.goto(url + "?d=" + tier, { waitUntil: "networkidle" });
await page.waitForSelector("canvas[data-ready='true']", { timeout: 120000 });
for (const value of ["sword", "spear", "whip", "bow"]) {
  if (value === weapon) continue;
  const box = page.locator(`#loadout input[value="${value}"]`);
  if (await box.isChecked()) await box.uncheck();
}
await page.locator("#enter").click();
await page.waitForFunction(() => document.body.dataset.mode === "play", { timeout: 30000 });
await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

const report = await page.evaluate((wanted) => {
  const scene = window.__yicunScene;
  const engine = scene.getEngine();
  const viewport = scene.activeCamera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight());
  const transform = scene.getTransformMatrix();
  const V3 = scene.activeCamera.position.constructor;
  const M4 = transform.constructor;
  const identity = M4.Identity();

  const node = scene.transformNodes.find((n) => new RegExp("/" + wanted + "$").test(n.name));
  if (!node) return { error: "node not found: " + wanted, candidates: scene.transformNodes.map((n) => n.name).filter((n) => n.includes(wanted)) };

  const project = (mesh) => {
    mesh.computeWorldMatrix(true);
    const bb = mesh.getBoundingInfo().boundingBox;
    const a = bb.minimumWorld.asArray();
    const b = bb.maximumWorld.asArray();
    const xs = [];
    const ys = [];
    for (let i = 0; i < 8; i += 1) {
      const corner = new V3(i & 1 ? b[0] : a[0], i & 2 ? b[1] : a[1], i & 4 ? b[2] : a[2]);
      const p = V3.Project(corner, identity, transform, viewport);
      xs.push(p.x);
      ys.push(p.y);
    }
    return { x: [Math.round(Math.min(...xs)), Math.round(Math.max(...xs))], y: [Math.round(Math.min(...ys)), Math.round(Math.max(...ys))] };
  };

  const meshes = node.getChildMeshes();
  const mn = [Infinity, Infinity, Infinity];
  const mx = [-Infinity, -Infinity, -Infinity];
  for (const mesh of meshes) {
    mesh.computeWorldMatrix(true);
    const bb = mesh.getBoundingInfo().boundingBox;
    const a = bb.minimumWorld.asArray();
    const b = bb.maximumWorld.asArray();
    for (let k = 0; k < 3; k += 1) {
      mn[k] = Math.min(mn[k], a[k]);
      mx[k] = Math.max(mx[k], b[k]);
    }
  }
  return {
    node: node.name,
    nodeEnabled: node.isEnabled(),
    scaling: node.scaling.asArray(),
    meshes: meshes.map((m) => ({ name: m.name, enabled: m.isEnabled(), screen: project(m) })),
    worldMin: mn.map((v) => +v.toFixed(3)),
    worldMax: mx.map((v) => +v.toFixed(3)),
    worldSize: [0, 1, 2].map((k) => +(mx[k] - mn[k]).toFixed(3)),
    screen: (() => {
      const xs = [];
      const ys = [];
      for (const mesh of meshes) {
        const s = project(mesh);
        xs.push(...s.x);
        ys.push(...s.y);
      }
      return { x: [Math.min(...xs), Math.max(...xs)], y: [Math.min(...ys), Math.max(...ys)], render: [engine.getRenderWidth(), engine.getRenderHeight()] };
    })(),
  };
}, nodeName);

console.log(JSON.stringify(report));
await context.close();
await browser.close();
