// 三机位取景截图：第三人称 / 固定全景 / 高位俯视，供视觉改动前后人工比对。
// 用法：node scripts/shots-views.mjs <backdrop> <tag>
//   backdrop 取 #backdrop 的 value：station | bridge-snow | mountain-road
// 输出：docs/v2/evidence/baselines/<backdrop>/<tag>-{ready,third,fixed,high}.png
// 口径：1280×720、SwiftShader、准备态隐藏面板；高位俯视必须在实战态截（V 键只在 playing 时生效）。
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { launchGameBrowser } from "./browser-support.mjs";

const backdrop = process.argv[2] || "bridge-snow";
const tag = process.argv[3] || "current";
const out = process.env.SHOT_DIR || resolve("docs/v2/evidence/baselines", backdrop);
mkdirSync(out, { recursive: true });

const browser = await launchGameBrowser();
console.log("browser", browser.version());
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

try {
  // 软渲染首帧常超过 60s；用 domcontentloaded + 显式等 ready，不依赖 load 事件。
  await page.goto(pathToFileURL(resolve("dist/index.html")).href, {
    waitUntil: "domcontentloaded",
    timeout: 150000,
  });
  await page.locator("#stage[data-ready=true]").waitFor({ timeout: 150000 });
  await page.waitForTimeout(1200);

  // 默认挑战是 duel，V 在 first 后会跳回 rear，拿不到 high；改成 pair 才能切到高位俯视。
  await page.selectOption("#challenge", "pair");
  await page.selectOption("#backdrop", backdrop);
  await page.waitForTimeout(1200);

  const showPanel = () => page.evaluate(() => {
    document.getElementById("panel").style.visibility = "visible";
  });
  const hidePanel = () => page.evaluate(() => {
    document.getElementById("panel").style.visibility = "hidden";
  });

  await page.screenshot({ path: resolve(out, `${tag}-ready.png`) });
  await hidePanel();
  await page.waitForTimeout(400);
  await page.screenshot({ path: resolve(out, `${tag}-third.png`) });

  await showPanel();
  await page.click("#fixed-view");
  await page.waitForTimeout(1000);
  await hidePanel();
  await page.screenshot({ path: resolve(out, `${tag}-fixed.png`) });

  await showPanel();
  await page.click("#fixed-view");
  await page.click("#enter");
  await page.waitForTimeout(600);
  await page.keyboard.press("v");
  await page.waitForTimeout(400);
  await page.keyboard.press("v");
  await page.waitForTimeout(1000);
  await hidePanel();
  await page.screenshot({ path: resolve(out, `${tag}-high.png`) });

  // 读一次诊断确认高位真的切到了，避免把 third 误当 high 归档。
  await showPanel();
  await page.click("#debug");
  // trace 只在未隐藏时由 step() 填内容，点开后要等一帧才读得到。
  await page.waitForFunction(() => document.getElementById("trace").textContent.includes("高位俯视"), {timeout: 15000});
  const trace = await page.locator("#trace").innerText();
  const mode = trace.split("\n").find((line) => line.includes("高位俯视"));
  console.log(JSON.stringify({ backdrop, tag, out, mode, errors }, null, 2));
  if (mode === undefined) throw Error("高位俯视切换失败，诊断行：" + JSON.stringify(trace.slice(0, 400)));
  if (errors.length) throw Error("浏览器错误：" + errors.join(" | "));
} finally {
  await browser.close();
}
