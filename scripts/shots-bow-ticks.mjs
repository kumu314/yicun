// 弓箭动作取证（逐 tick 步进版）。
// 软件渲染下单张截图约 5 s，实时抓不住 1.43 s 的招式；这里把 performance.now 换成
// 受控虚拟时钟，时间只在脚本调用 __advance 时前进，于是可以精确定位到任意 tick 再截图。
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const url = process.env.GAME_URL || "http://127.0.0.1:5179/";
const out = process.env.SHOT_DIR || "D:/AgentHub/temp/2026-12-03-platform-launch/bow-ticks";
const tier = process.env.TIER || "intro";
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});

const context = await browser.newContext({ viewport: { width: 960, height: 600 }, deviceScaleFactor: 3 });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

// 虚拟时钟：页面里所有 performance.now() 都读这个值。
await page.addInitScript(() => {
  let virtual = 0;
  Object.defineProperty(performance, "now", { configurable: true, value: () => virtual });
  window.__advance = (ms) => { virtual += ms; };
});

await page.goto(url + "?d=" + tier, { waitUntil: "networkidle" });
await page.waitForSelector("canvas[data-ready='true']", { timeout: 120000 });

for (const value of ["sword", "spear", "whip"]) {
  const box = page.locator(`#loadout input[value="${value}"]`);
  if (await box.isChecked()) await box.uncheck();
}

const canvasBox = await page.locator("canvas").boundingBox();
const aimX = canvasBox.x + canvasBox.width / 2;
const aimY = canvasBox.y + canvasBox.height * 0.6;

// 取景范围与采样 tick 可用环境变量覆盖，便于按需放大/缩小。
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
  await page.evaluate((ms) => window.__advance(ms), (1000 / 30) * ticks);
  await frame();
}
const shot = (name) => page.screenshot({ path: `${out}/${name}.png`, clip });

await page.mouse.move(aimX, aimY);
await page.locator("#enter").click();
await page.waitForFunction(() => document.body.dataset.mode === "play", { timeout: 30000 });
await frame();
await step(2);
await shot("00-idle-bow");

// 出招：pointerdown 只推入一个 attack 边沿，下一次 tick 才会被消费。
await page.mouse.down({ button: "left" });
await page.waitForTimeout(40);
await page.mouse.up({ button: "left" });

// bow：18 起手 / 第 19 tick 放箭 / 20–43 收招。
const marks = (process.env.MARKS ?? "1,6,12,17,19,21,26,34,43").split(",").map(Number);
let at = 0;
for (const mark of marks) {
  await step(mark - at);
  at = mark;
  await shot(`${String(mark).padStart(2, "0")}-tick${mark}`);
}

const mode = await page.evaluate(() => document.body.dataset.mode);
console.log("tier:", tier, "mode:", mode, "errors:", errors.length ? errors.join(" | ") : "none");
await context.close();
await browser.close();
