// 截图脚本：准备界面 + 战斗 HUD，桌面 / 手机横屏 / 手机竖屏。
// 仅用于本单视觉对照取证，不进 npm test。
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const url = process.env.GAME_URL || "http://127.0.0.1:5179/";
const out = "docs/v2/evidence/ui-84";
mkdirSync(out, { recursive: true });

const args = ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: true,
  args,
});

const shots = [
  { name: "desktop", viewport: { width: 1440, height: 900 }, touch: false },
  { name: "phone-landscape", viewport: { width: 844, height: 390 }, touch: true },
  { name: "phone-portrait", viewport: { width: 390, height: 844 }, touch: true },
];

for (const shot of shots) {
  const context = await browser.newContext({
    viewport: shot.viewport,
    hasTouch: shot.touch,
    isMobile: shot.touch,
    deviceScaleFactor: shot.touch ? 2 : 1,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(url + "?d=standard", { waitUntil: "networkidle" });
  await page.waitForSelector("canvas[data-ready='true']", { timeout: 60000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}/${shot.name}-ready.png` });
  // 进战斗：触控设备点面板按钮，桌面同理（按钮在面板里）。
  await page.locator("#enter").click();
  await page.waitForFunction(() => document.body.dataset.mode === "play", { timeout: 20000 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}/${shot.name}-battle.png` });
  // 一处读数：准备面板与 HUD 的 token 是否真的落在计算样式里
  const probe = await page.evaluate(() => {
    const cs = (sel) => {
      const node = document.querySelector(sel);
      if (!node) return null;
      const s = getComputedStyle(node);
      return { color: s.color, background: s.backgroundColor, border: s.borderColor, radius: s.borderRadius };
    };
    const root = getComputedStyle(document.documentElement);
    return {
      mode: document.body.dataset.mode,
      tokenPaper: root.getPropertyValue("--yc-paper").trim(),
      tokenInk: root.getPropertyValue("--yc-ink").trim(),
      panel: cs("#panel"),
      primary: cs("#enter"),
      vitals: cs(".vitals div"),
      equipment: cs(".equipment .selected"),
      tools: cs(".tools button"),
      touchPad: cs(".touch-pad"),
    };
  });
  console.log(shot.name, JSON.stringify(probe), errors.length ? "ERR " + errors.join(" | ") : "no console errors");
  await context.close();
}
await browser.close();
