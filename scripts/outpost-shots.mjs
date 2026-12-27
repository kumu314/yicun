// 山顶寨多机位截图：南门外、东南斜俯、正俯、院内、门洞、西侧六张，验收外观用。
// 用法：node scripts/outpost-shots.mjs [http://127.0.0.1:5391]（MOUNTAIN_HEADED=1 走真窗口）
import { mkdirSync } from "node:fs";
import { launchGameBrowser } from "./browser-support.mjs";

const base = process.argv[2] ?? "http://127.0.0.1:5391";
const outDir = "D:/opencode_temp/shots";
mkdirSync(outDir, { recursive: true });

const browser = await launchGameBrowser({ headless: process.env.MOUNTAIN_HEADED !== "1" });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => { if (m.type() === "error" && !/favicon/.test(m.text())) errors.push("console: " + m.text()); });

await page.goto(`${base}/mountain.html?classic=1`, { waitUntil: "load", timeout: 180000 });
await page.waitForFunction(() => {
  const b = document.getElementById("start-go");
  return b && !b.disabled;
}, { timeout: 180000 });
await page.click("#start-go");
await page.waitForTimeout(500);

const shots = [
  { name: "op-gate-south", pos: [0, 8.5, 20], tgt: [0, 2, -2] },
  { name: "op-oblique-se", pos: [46, 30, 46], tgt: [0, 0, -6] },
  { name: "op-aerial", pos: [0, 62, 34], tgt: [0, -2, -10] },
  { name: "op-inside-yard", pos: [0, 2.6, 15.5], tgt: [0, 4.5, -14] },
  { name: "op-gate-close", pos: [0, 3.2, 27.5], tgt: [0, 4.4, 22] },
  { name: "op-west-side", pos: [-40, 16, -6], tgt: [0, 2, -6] },
];

const out = [];
for (const s of shots) {
  const info = await page.evaluate((s) => {
    const t = window.__mountain.renderer;
    const w = window.__mountain.world;
    const cx = 0, cz = -148;
    const gy = w.world.heightAt(cx, cz);
    // 机位与目标都相对寨心 (0,-148)，y 相对寨心地面。
    const pos = { x: cx + s.pos[0], y: gy + s.pos[1], z: cz + s.pos[2] };
    const tgt = { x: cx + s.tgt[0], y: gy + s.tgt[1], z: cz + s.tgt[2] };
    t.debugCamera(pos, tgt);
    return { pos, tgt, gy };
  }, s);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${outDir}/${s.name}.png`, timeout: 120000 });
  out.push({ name: s.name, ...info });
}
console.log(JSON.stringify({ out, errors }, null, 2));
await browser.close();
if (errors.length) process.exit(1);
