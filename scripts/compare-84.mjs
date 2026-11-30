// 把 before/after 拼成一张对照图（左旧右新），供 PR 与验收记录引用。
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
const b64 = (p) => "data:image/png;base64," + readFileSync(p).toString("base64");
const pairs = [
  ["desktop-ready", "桌面 · 准备界面"],
  ["desktop-battle", "桌面 · 战斗 HUD"],
  ["phone-landscape-ready", "手机横屏 · 准备界面"],
  ["phone-landscape-battle", "手机横屏 · 战斗 HUD"],
  ["phone-portrait-ready", "手机竖屏 · 准备界面"],
  ["phone-portrait-battle", "手机竖屏 · 战斗 HUD"],
];
const html = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#111;font-family:system-ui">
${pairs.map(([n, t]) => `<section style="padding:10px 12px;color:#eee;font-size:13px">
<div style="margin:6px 0 8px">${t}　<span style="opacity:.55">左：main 现状　右：本 PR</span></div>
<div style="display:flex;gap:10px;align-items:flex-start">
<div><img src="${b64("docs/v2/evidence/ui-84/before/" + n + ".png")}" style="max-width:640px;max-height:400px;display:block;border:1px solid #333"></div>
<div><img src="${b64("docs/v2/evidence/ui-84/" + n + ".png")}" style="max-width:640px;max-height:400px;display:block;border:1px solid #333"></div>
</div></section>`).join("")}
</body>`;
const browser = await chromium.launch({ executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1340, height: 800 } });
await page.setContent(html, { waitUntil: "load" });
await page.screenshot({ path: "docs/v2/evidence/ui-84/compare.png", fullPage: true });
await browser.close();
console.log("compare.png written");
