// 逐 tick 招式取证（任意兵器通用）。
//
// 为什么不是普通截图：软件渲染下单张截图约 5 s，而一招只有 1.4 s 左右，实时根本抓不住；
// 录屏又依赖 Playwright 自带 ffmpeg（本机没有）。这里把 performance.now 换成受控虚拟时钟，
// 页面时间只在脚本调 __advance 时前进，于是世界被冻结，可以停在任意 tick 慢慢截图。
//
// 用法：
//   WEAPON=bow MARKS=0,9,17,19 CLIP_X=395 CLIP_Y=245 CLIP_W=110 CLIP_H=175 \
//     SHOT_DIR=/tmp/shots node scripts/shots-ticks.mjs
//
// 环境变量：
//   WEAPON    只带这一件兵器入场（sword|spear|whip|bow，默认 bow）
//   TIER      难度档（intro|standard|guarded|origin，默认 intro）
//   MARKS     采样 tick，逗号分隔（默认按 WEAPON 取该兵器的起手/有效/收招）
//   CLIP_X/Y/W/H  截图区域（CSS 像素，默认覆盖角色上半身）
//   SHOT_DIR  输出目录
//   GAME_URL  默认 http://127.0.0.1:5179/
//   DSF       像素倍率（默认 3）
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright-core";

const url = process.env.GAME_URL || "http://127.0.0.1:5179/";
const weapon = process.env.WEAPON || "bow";
const tier = process.env.TIER || "intro";
const out = process.env.SHOT_DIR || "shots";
const dsf = Number(process.env.DSF ?? 3);
mkdirSync(out, { recursive: true });

// 招式结构直接从 engines 的真值源 weapons.ts 解析，避免数值打磨后取证脚本与引擎分叉
// （practice 替身时序表此前已因硬编码踩过同一坑）。默认采样点取
// 「起手初段 / 起手中段 / 起手末 / 有效帧 / 收招中 / 收招末」。
const weaponsSrc = readFileSync(new URL("../src/engine/weapons.ts", import.meta.url), "utf8");
const structure = {};
for (const id of ["sword", "spear", "whip", "bow"]) {
  const block = new RegExp(`\\b${id}\\s*:\\s*\\{([^}]*)\\}`).exec(weaponsSrc)?.[1] ?? "";
  const num = (key) => Number(new RegExp(`\\b${key}\\s*:\\s*(\\d+)`).exec(block)?.[1]);
  structure[id] = { windup: num("windup"), active: num("active"), recovery: num("recovery") };
}
const spec = structure[weapon] ?? structure.bow;
const release = spec.windup + 1;
const end = spec.windup + spec.active + spec.recovery;
const marks = (process.env.MARKS
  ?? [0, Math.round(spec.windup / 2), spec.windup - 1, release, release + Math.round(spec.recovery / 2), end].join(","))
  .split(",").map(Number);

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const context = await browser.newContext({ viewport: { width: 960, height: 600 }, deviceScaleFactor: dsf });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

// 虚拟时钟：页面里所有 performance.now() 都读这个值，只有 __advance 能让它前进。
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

const canvasBox = await page.locator("canvas").boundingBox();
const aimX = canvasBox.x + canvasBox.width / 2;
const aimY = canvasBox.y + canvasBox.height * 0.6;
const clip = {
  x: Number(process.env.CLIP_X ?? 400),
  y: Number(process.env.CLIP_Y ?? 285),
  width: Number(process.env.CLIP_W ?? 165),
  height: Number(process.env.CLIP_H ?? 185),
};

async function frame() {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
async function step(ticks) {
  if (!ticks) return;
  await page.evaluate((ms) => window.__advance(ms), (1000 / 30) * ticks);
  await frame();
}
const shot = (name) => page.screenshot({ path: `${out}/${name}.png`, clip });

await page.mouse.move(aimX, aimY);
await page.locator("#enter").click();
await page.waitForFunction(() => document.body.dataset.mode === "play", { timeout: 30000 });
await frame();
await step(2);
await shot(`00-${weapon}-idle`);

// 出招：pointerdown 只推入一个 attack 边沿，下一次 tick 才被消费。
await page.mouse.down({ button: "left" });
await page.waitForTimeout(40);
await page.mouse.up({ button: "left" });

let at = 0;
for (const mark of marks) {
  await step(mark - at);
  at = mark;
  await shot(`${String(mark).padStart(2, "0")}-${weapon}-tick${mark}`);
}

const mode = await page.evaluate(() => document.body.dataset.mode);
console.log(JSON.stringify({
  weapon, tier, mode, marks, frames: marks.length + 1,
  errors: errors.length ? errors : [],
}));
await context.close();
await browser.close();
