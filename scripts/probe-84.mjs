import { chromium } from "playwright-core";
const b = await chromium.launch({ executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true, args: ["--no-sandbox","--use-angle=swiftshader","--enable-unsafe-swiftshader"] });
for (const [name, vp] of [["phone-portrait",{width:390,height:844}],["phone-landscape",{width:844,height:390}],["desktop",{width:1440,height:900}]]) {
  const touch = !name.startsWith("desktop");
  const ctx = await b.newContext({ viewport: vp, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto("http://127.0.0.1:5179/?d=standard", { waitUntil: "networkidle" });
  await page.waitForSelector("canvas[data-ready='true']", { timeout: 60000 });
  await page.waitForTimeout(600);
  const ready = await page.evaluate(() => {
    const r = (s) => { const n = document.querySelector(s); if (!n) return null; const x = n.getBoundingClientRect(); return [Math.round(x.left), Math.round(x.top), Math.round(x.right), Math.round(x.bottom)]; };
    return { title: r(".identity h1"), tools: r(".tools"), toolsBtn: r(".tools button"), vitals: r(".vitals"), panelTop: r("#panel") };
  });
  await page.locator("#enter").click();
  await page.waitForFunction(() => document.body.dataset.mode === "play");
  await page.waitForTimeout(500);
  const battle = await page.evaluate(() => {
    const r = (s) => { const n = document.querySelector(s); if (!n) return null; const x = n.getBoundingClientRect(); return [Math.round(x.left), Math.round(x.top), Math.round(x.right), Math.round(x.bottom)]; };
    return { vitals: r(".vitals"), danger: r("#danger"), stick: r(".touch-stick"), attack: r("[data-act=attack]"), secondary: r(".touch-actions-secondary"), equipment: r(".equipment"), state: r(".combat-state") };
  });
  const covers = (a, c) => a && c && !(a[2] <= c[0] || c[2] <= a[0] || a[3] <= c[1] || c[3] <= a[1]);
  console.log(name, "READY", JSON.stringify(ready), "overlap(header/vitals)=" + covers([0, ready.toolsBtn[1], vp.width, ready.toolsBtn[3]], ready.vitals));
  console.log(name, "BATTLE", JSON.stringify(battle),
    "overlap(danger/stick)=" + covers(battle.danger, battle.stick),
    "overlap(danger/secondary)=" + covers(battle.danger, battle.secondary),
    "overlap(vitals/secondary)=" + covers(battle.vitals, battle.secondary),
    "attackSize=" + (battle.attack ? [battle.attack[2]-battle.attack[0], battle.attack[3]-battle.attack[1]] : null));
  await ctx.close();
}
await b.close();
