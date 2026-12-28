// 攻坚模式（阶段 A）探针：?assault=1 隐含完整版；据点士气；跌破 40% 触发一次援兵回扑（+2 人回头反打）；
// 再次跌破则溃退（守军不再主动进攻）；同寨不二次回扑；HUD 显示攻坚战况；运行时开关可逆。
import { mkdirSync, writeFileSync } from "node:fs";
import { launchGameBrowser } from "./browser-support.mjs";

const base = process.argv[2] ?? process.env.MOUNTAIN_URL ?? "http://127.0.0.1:5392";
const outDir = process.env.SHOT_DIR || "D:/opencode_temp/shots";
mkdirSync(outDir, { recursive: true });
const headed = process.env.MOUNTAIN_HEADED === "1";
const CHROME_ARGS = ["--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-features=CalculateNativeWinOcclusion"];
const report = { probe: "scripts/mountain-assault.mjs", base, startedAt: new Date().toISOString(), errors: [], ok: false };
let browser;
try {
  browser = await launchGameBrowser({ headless: !headed, args: CHROME_ARGS });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => report.errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon/.test(m.text())) report.errors.push("console: " + m.text()); });
  await page.goto(`${base}/mountain.html?assault=1`, { waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => !document.getElementById("start-go").disabled, undefined, { timeout: 180000 });
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem("yicun.mountain.trainingHint", "1"); });
  await page.click("#start-go");
  await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.25, undefined, { timeout: 60000, polling: 50 });
  const pre = await page.evaluate(() => ({
    flags: window.__mountain.flags.all,
    assault: window.__mountain.world.assaultEnabled,
    assaultState: window.__mountain.world.assaultState,
    btn: document.getElementById("assault-toggle")?.textContent ?? "",
    enemyCount: window.__mountain.world.enemies.length,
  }));
  // 进入山脚据点触发接敌。
  await page.evaluate(() => {
    const w = window.__mountain.world;
    const c = w.camps[0];
    const b = w.player.body;
    b.x = c.x; b.z = c.z; b.y = w.world.heightAt(c.x, c.z);
    window.__mountain.events.clear();
  });
  await page.waitForFunction(() => window.__mountain.world.assaultState.engaged !== null, undefined, { timeout: 8000, polling: 40 });
  // 阶段 B：首次接敌应抽出一类变局（夹击/林中伏兵/工兵队）并生成对应伏兵。
  await page.waitForFunction(() => window.__mountain.events.all.some((e) => e.kind === "assaultAmbush"), undefined, { timeout: 8000, polling: 40 });
  const ambush = await page.evaluate(() => {
    const w = window.__mountain.world;
    const m = window.__mountain;
    const id = w.assaultState.engaged;
    const ev = m.events.all.find((e) => e.kind === "assaultAmbush");
    return {
      ev,
      events: m.events.all.filter((e) => e.kind === "assaultAmbush").map((e) => ({ campId: e.campId, variant: e.variant, count: e.count })),
      rec: w.assaultState.camps[id]?.ambush ?? null,
      spawned: w.enemies.filter((e) => e.id.startsWith(id + "-a")).map((e) => ({ id: e.id, kind: e.kind, hp: e.hp })),
    };
  });
  const init = await page.evaluate(() => {
    const w = window.__mountain.world;
    const id = w.assaultState.engaged;
    const alive = w.enemies.filter((e) => !e.dead && e.id.startsWith(id + "-")).map((e) => e.id);
    return { id, alive: alive.length, ids: alive };
  });
  // 削到 40% 以下：只留 1 人。
  await page.evaluate((id) => {
    const w = window.__mountain.world;
    let kept = false;
    for (const e of w.enemies) {
      if (e.dead || !e.id.startsWith(id + "-")) continue;
      if (!kept) { kept = true; continue; }
      e.dead = true; e.hp = 0;
    }
  }, init.id);
  await page.waitForFunction(() => window.__mountain.events.all.some((e) => e.kind === "assaultRally"), undefined, { timeout: 8000, polling: 40 });
  const rally = await page.evaluate((id) => {
    const w = window.__mountain.world;
    const m = window.__mountain;
    const rec = w.assaultState.camps[id];
    return {
      rec,
      rallyEvents: m.events.all.filter((e) => e.kind === "assaultRally").map((e) => ({ campId: e.campId, count: e.count })),
      reinforcements: w.enemies.filter((e) => e.id.startsWith(id + "-r")).map((e) => ({ id: e.id, kind: e.kind, hp: e.hp, aggro: e.aggro })),
      alive: w.enemies.filter((e) => !e.dead && e.id.startsWith(id + "-")).length,
      hud: document.getElementById("war-hud").textContent ?? "",
    };
  }, init.id);
  // 再次削到 40% 以下：只留 1 人 → 应触发溃退而不是第二次援兵。
  await page.evaluate((id) => {
    const w = window.__mountain.world;
    let kept = false;
    for (const e of w.enemies) {
      if (e.dead || !e.id.startsWith(id + "-")) continue;
      if (!kept) { kept = true; continue; }
      e.dead = true; e.hp = 0;
    }
  }, init.id);
  await page.waitForFunction(() => window.__mountain.events.all.some((e) => e.kind === "assaultRout"), undefined, { timeout: 8000, polling: 40 });
  await page.waitForTimeout(200);
  const rout = await page.evaluate((id) => {
    const w = window.__mountain.world;
    const m = window.__mountain;
    return {
      rec: w.assaultState.camps[id],
      rallyCount: m.events.all.filter((e) => e.kind === "assaultRally").length,
      routEvents: m.events.all.filter((e) => e.kind === "assaultRout").length,
      survivors: w.enemies.filter((e) => !e.dead && e.id.startsWith(id + "-")).map((e) => ({ id: e.id, aggro: e.aggro, leash: e.leash })),
      hud: document.getElementById("war-hud").textContent ?? "",
    };
  }, init.id);
  await page.screenshot({ path: `${outDir}/assault-mode.png` });
  // 运行时关→开。
  await page.evaluate(() => window.__mountain.flags.set("assault", false));
  const off = await page.evaluate(() => ({ enabled: window.__mountain.world.assaultEnabled, hudHidden: document.getElementById("war-hud").hidden }));
  await page.evaluate(() => window.__mountain.flags.set("assault", true));
  const on = await page.evaluate(() => ({ enabled: window.__mountain.world.assaultEnabled, hudHidden: document.getElementById("war-hud").hidden }));
  await ctx.close();
  const wantCount = ambush.ev?.variant === "engineer" ? 1 : 2;
  const checks = {
    boot: pre.flags.assault === true && pre.flags.full === true && pre.assault === true && pre.btn.includes("开"),
    engaged: init.id === "foothill" && init.alive >= 1,
    ambush: ["pincer", "forest", "engineer"].includes(ambush.ev?.variant)
      && ambush.ev?.campId === "foothill" && ambush.ev?.count === wantCount
      && ambush.rec === ambush.ev?.variant && ambush.events.length === 1
      && ambush.spawned.length === wantCount && ambush.spawned.every((s) => s.hp > 0),
    rally: !!rally.rec && rally.rec.rallied === true && rally.rec.routed === false
      && rally.rallyEvents.length === 1 && rally.rallyEvents[0].count === 2
      && rally.reinforcements.length === 2 && rally.reinforcements.every((r) => r.hp > 0 && r.aggro > 0)
      && rally.alive === 3 && rally.hud.startsWith("攻坚模式"),
    rout: !!rout.rec && rout.rec.routed === true && rout.routEvents === 1 && rout.rallyCount === 1
      && rout.survivors.length === 1 && rout.survivors[0].aggro <= 0.01,
    runtime: off.enabled === false && off.hudHidden === true && on.enabled === true && on.hudHidden === false,
  };
  report.checks = checks;
  report.data = { pre, ambush, init, rally, rout, off, on };
  report.ok = report.errors.length === 0 && Object.values(checks).every(Boolean);
} catch (e) {
  report.error = String(e?.stack ?? e);
} finally {
  writeFileSync(`${outDir}/mountain-assault-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ ok: report.ok, error: report.error, errors: report.errors, checks: report.checks }, null, 1));
  if (browser) await browser.close();
}
