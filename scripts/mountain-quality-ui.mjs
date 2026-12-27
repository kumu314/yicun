// 画质档位 UI + 自动降档验收：逐档点击、持久化、重建标记、分辨率变化、快速双击、自动降级。
// 用法：node scripts/mountain-quality-ui.mjs [baseUrl] [out.json]
// 输出：默认 D:/opencode_temp/shots/mountain-quality-ui-report.json
import { mkdirSync, writeFileSync } from "node:fs";
import { launchGameBrowser } from "./browser-support.mjs";

const url = (process.argv[2] ?? "http://127.0.0.1:5391") + "/mountain.html?classic=1";
const outFile = process.argv[3] ?? "D:/opencode_temp/shots/mountain-quality-ui-report.json";
mkdirSync("D:/opencode_temp/shots", { recursive: true });

const browser = await launchGameBrowser({
  // 需要真实 rAF 推进自动降档窗口，固定 headed（与性能探针一致）。
  headless: false,
  args: ["--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-features=CalculateNativeWinOcclusion"],
});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 300)));
page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text().slice(0, 200)); });
const out = { url, ok: false, steps: [], errors };

const snap = () => page.evaluate(() => {
  const q = window.__mountain.quality;
  const e = window.__mountain.renderer?.engine;
  return {
    choice: q.choice,
    tier: q.tier,
    deviceTier: q.deviceTier,
    rebuilding: q.rebuilding,
    persisted: localStorage.getItem("yicun.mountain.quality"),
    note: document.getElementById("quality-note")?.textContent,
    startDisabled: document.getElementById("start-go")?.disabled,
    canvas: e ? { w: e.getRenderWidth(), h: e.getRenderHeight() } : null,
    pressed: [...document.querySelectorAll("#quality-opts button[data-quality]")].map((b) => [b.dataset.quality, b.getAttribute("aria-pressed"), b.disabled]),
    marks: performance.getEntriesByType("mark").filter((m) => m.name.startsWith("mountain:renderer-")).map((m) => m.name.slice(9)),
  };
});

try {
  await page.goto(url, { waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => { const b = document.getElementById("start-go"); return b && !b.disabled; }, undefined, { timeout: 180000 });
  out.steps.push({ step: "boot", ...(await snap()) });

  for (const choice of ["low", "mid", "high", "auto", "low"]) {
    await page.click(`#quality-opts button[data-quality="${choice}"]`);
    await page.waitForFunction(() => !window.__mountain.quality.rebuilding && !document.getElementById("start-go").disabled, undefined, { timeout: 120000 });
    await page.waitForTimeout(120);
    out.steps.push({ step: `click:${choice}`, ...(await snap()) });
  }

  // 快速双击：两次点击之间不等重建完成，最终应停在最后一次选择。
  await page.click('#quality-opts button[data-quality="high"]');
  await page.click('#quality-opts button[data-quality="low"]');
  await page.waitForFunction(() => !window.__mountain.quality.rebuilding && !document.getElementById("start-go").disabled, undefined, { timeout: 120000 });
  await page.waitForTimeout(150);
  out.steps.push({ step: "rapid:high->low", ...(await snap()) });

  // 自动降档：auto 档先把 tier 临时抬到 high，再制造约 3 s 慢帧，应就地降到 mid/low 并提示。
  await page.click('#quality-opts button[data-quality="auto"]');
  await page.waitForFunction(() => !window.__mountain.quality.rebuilding && !document.getElementById("start-go").disabled, undefined, { timeout: 120000 });
  await page.click("#start-go");
  await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.1, undefined, { timeout: 60000, polling: 50 });
  await page.waitForTimeout(2700);
  await page.evaluate(() => window.__mountain.renderer.quality.applyTier("high"));
  out.autoBefore = await snap();
  await page.evaluate(() => {
    window.__slowFor = performance.now() + 3300;
    const tick = () => {
      if (performance.now() >= window.__slowFor) return;
      const until = performance.now() + 14;
      while (performance.now() < until) { /* 模拟慢帧 */ }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.waitForTimeout(4200);
  out.autoAfter = await snap();
  out.toast = await page.evaluate(() => document.getElementById("toast")?.textContent ?? "");
  out.ok = errors.length === 0 && out.autoAfter.tier !== "high" && out.steps.every((s) => s.startDisabled === false);
} catch (e) {
  out.error = String(e?.message ?? e);
} finally {
  writeFileSync(outFile, JSON.stringify(out, null, 2), "utf8");
  console.log(JSON.stringify({ ok: out.ok, error: out.error, errors: out.errors, steps: out.steps.map((s) => ({ step: s.step, choice: s.choice, tier: s.tier, persisted: s.persisted, canvas: s.canvas })), autoBefore: out.autoBefore?.tier, autoAfter: out.autoAfter?.tier, toast: out.toast }, null, 1));
  await browser.close();
}
