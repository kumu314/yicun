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
  // 先让义军退到远处待命（避免在阶段 D 夹具前把将军打死），再进入山脚据点触发接敌。
  await page.evaluate(() => {
    const w = window.__mountain.world;
    w.setAssaultOrder("hold");
    for (const e of w.enemies) if (e.id.startsWith("ally-")) { e.body.x = 900; e.body.z = 900; e.body.vx = 0; e.body.vz = 0; }
  });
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
  // 让义军先退到寨外待命，避免干扰士气/将军夹具。
  await page.evaluate(() => {
    const w = window.__mountain.world;
    w.setAssaultOrder("hold");
    for (const e of w.enemies) if (e.id.startsWith("ally-")) { e.body.x = 900; e.body.z = 900; e.body.vx = 0; e.body.vz = 0; }
  });
  // 削到 40% 以下：普通兵全灭，只留将军 g0（避免提前触发斩将溃退）。
  await page.evaluate((id) => {
    const w = window.__mountain.world;
    for (const e of w.enemies) {
      if (e.dead || !e.id.startsWith(id + "-") || e.id.endsWith("-g0")) continue;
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
  // 再次削到 40% 以下：普通兵全灭，只留将军 → 应触发溃退而不是第二次援兵。
  await page.evaluate((id) => {
    const w = window.__mountain.world;
    for (const e of w.enemies) {
      if (e.dead || !e.id.startsWith(id + "-") || e.id.endsWith("-g0")) continue;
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
  // 阶段 D：将军存在 → 半血召 2 亲卫 → 斩将降士气 45 → 事件与溃退评估。
  const general0 = await page.evaluate(() => {
    const g = window.__mountain.world.enemies.find((e) => e.id === "foothill-g0");
    return g ? { id: g.id, name: g.name, hp: g.hp, boss: g.boss } : null;
  });
  await page.evaluate(() => { const g = window.__mountain.world.enemies.find((e) => e.id === "foothill-g0"); if (g) g.hp = 60; });
  await page.waitForFunction(() => window.__mountain.world.enemies.filter((e) => /^foothill-g[12]$/.test(e.id)).length === 2, undefined, { timeout: 8000, polling: 40 });
  const guards = await page.evaluate(() => window.__mountain.world.enemies.filter((e) => /^foothill-g[12]$/.test(e.id)).map((e) => ({ id: e.id, name: e.name, hp: e.hp })));
  const moralesBefore = await page.evaluate(() => {
    const w = window.__mountain.world;
    const rec = w.assaultState.camps.foothill;
    const alive = w.enemies.filter((e) => !e.dead && e.id.startsWith("foothill-")).length;
    return { morale: rec?.morale ?? null, alive, initial: rec?.initial ?? null };
  });
  await page.evaluate(() => {
    const w = window.__mountain.world;
    const g = w.enemies.find((e) => e.id === "foothill-g0");
    if (g) { g.hp = 0; g.dead = true; }
  });
  await page.waitForFunction(() => window.__mountain.events.all.some((e) => e.kind === "assaultGeneralDown" && e.campId === "foothill"), undefined, { timeout: 8000, polling: 40 });
  const generalDown = await page.evaluate(() => {
    const w = window.__mountain.world;
    const rec = w.assaultState.camps.foothill;
    const alive = w.enemies.filter((e) => !e.dead && e.id.startsWith("foothill-")).length;
    return { rec, alive, events: window.__mountain.events.all.filter((e) => e.kind === "assaultGeneralDown").length };
  });
  // 阶段 E：Boss 三阶段（66% 唤弓，33% 死战）+ 山道工事/寨外郭网格存在。
  const e1 = await page.evaluate(() => {
    const w = window.__mountain.world;
    const boss = w.enemies.find((e) => e.boss);
    if (!boss) return { boss: null };
    const b = w.player.body;
    b.x = boss.body.x + 2.2; b.z = boss.body.z; b.y = w.world.heightAt(b.x, b.z);
    boss.hp = Math.round(boss.maxHp * 0.6);
    return { boss: { id: boss.id, hp: boss.hp, maxHp: boss.maxHp }, phase0: w.bossPhase };
  });
  await page.waitForFunction(() => window.__mountain.world.bossPhase >= 2, undefined, { timeout: 25000, polling: 40 });
  const e2 = await page.evaluate(() => {
    const w = window.__mountain.world;
    return { phase: w.bossPhase, archers: w.enemies.filter((e) => /^summit-b[01]$/.test(e.id)).map((e) => ({ id: e.id, hp: e.hp })), events: window.__mountain.events.all.filter((e) => e.kind === "bossPhase").map((e) => e.phase) };
  });
  await page.evaluate(() => {
    const w = window.__mountain.world;
    const boss = w.enemies.find((e) => e.boss);
    if (boss) boss.hp = Math.round(boss.maxHp * 0.2);
  });
  await page.waitForFunction(() => window.__mountain.world.bossPhase >= 3, undefined, { timeout: 25000, polling: 40 });
  const e3 = await page.evaluate(() => {
    const m = window.__mountain;
    const w = m.world;
    return {
      phase: w.bossPhase,
      phases: m.events.all.filter((e) => e.kind === "bossPhase").map((e) => e.phase),
      forts: m.renderer.scene.meshes.filter((x) => x.name.startsWith("fort-")).length,
    };
  });
  // 阶段 C 前把义军拉回玩家身边并给幸存敌兵贴脸，让 charge 能命中。
  await page.evaluate(() => {
    const w = window.__mountain.world;
    w.setAssaultOrder("follow");
    const p = w.player.body;
    let k = 0;
    for (const e of w.enemies) {
      if (!e.id.startsWith("ally-")) continue;
      e.hp = e.maxHp; e.body.x = p.x + 1.1 * (k - 1); e.body.z = p.z + 1.2; e.body.y = w.world.heightAt(e.body.x, e.body.z); e.body.vx = 0; e.body.vz = 0;
      k++;
    }
    const foe = w.enemies.find((e) => e.team === "bandit" && !e.dead && e.id.startsWith("foothill-"));
    if (foe) { foe.body.x = p.x + 0.6; foe.body.z = p.z - 1.6; foe.body.y = w.world.heightAt(foe.body.x, foe.body.z); foe.aggro = 0.01; foe.leash = 0.01; }
    // 阶段 E 夹具已验完：其余敌兵（山顶 Boss/弓手等）移走，避免拉起义军时玩家被围攻。
    for (const e of w.enemies) if (e.team === "bandit" && !e.id.startsWith("foothill-")) { e.dead = true; e.hp = 0; e.body.x = 900; e.body.z = 900; }
  });
  // 阶段 C：义军三兵种 + Q 指令 + 接敌 + 倒地/拉起 + 集火。
  const allies0 = await page.evaluate(() => window.__mountain.world.assaultState.allies.map((a) => ({ id: a.id, name: a.name, hp: a.hp })));
  const order0 = await page.evaluate(() => window.__mountain.world.assaultState.order);
  await page.keyboard.press("q");
  await page.waitForFunction(() => window.__mountain.world.assaultState.order === "charge", undefined, { timeout: 3000, polling: 30 });
  await page.waitForFunction(() => window.__mountain.events.all.some((e) => e.kind === "hit" && e.fighter && String(e.fighter).startsWith("ally-")), undefined, { timeout: 20000, polling: 40 }).catch(() => {});
  const c1 = await page.evaluate(() => {
    const m = window.__mountain;
    const hits = m.events.all.filter((e) => e.kind === "hit" && e.fighter && String(e.fighter).startsWith("ally-"));
    const w = m.world;
    return { order: w.assaultState.order, allyHits: hits.length, by: [...new Set(hits.map((h) => h.fighter))], allies: w.assaultState.allies };
  });
  // 倒地 → 玩家靠近拉起。
  const allyPos = await page.evaluate(() => {
    const m = window.__mountain;
    const a = m.world.enemies.find((e) => e.id === "ally-0");
    a.hp = 0;
    const b = m.world.player.body;
    b.x = a.body.x + 0.8; b.z = a.body.z; b.y = m.world.world.heightAt(b.x, b.z);
    return { x: a.body.x, z: a.body.z };
  });
  await page.waitForFunction(() => window.__mountain.world.assaultState.allies.find((a) => a.id === "ally-0")?.hp > 0, undefined, { timeout: 30000, polling: 100 });
  const c2 = await page.evaluate(() => {
    const w = window.__mountain.world;
    const a = w.assaultState.allies.find((x) => x.id === "ally-0");
    return { hp: a?.hp ?? 0, down: a?.down ?? -1 };
  });
  // Q → hold → focus：集火自动锁最近敌兵。
  await page.keyboard.press("q");
  await page.waitForFunction(() => window.__mountain.world.assaultState.order === "hold", undefined, { timeout: 3000, polling: 30 });
  await page.keyboard.press("q");
  await page.waitForFunction(() => window.__mountain.world.assaultState.order === "focus", undefined, { timeout: 3000, polling: 30 });
  const c3 = await page.evaluate(() => ({ order: window.__mountain.world.assaultState.order, focus: window.__mountain.world.assaultState.focus }));
  await page.screenshot({ path: `${outDir}/assault-mode.png` });
  // 运行时关→开（HUD 在下一渲染帧刷新，等一帧再读）。
  await page.evaluate(() => window.__mountain.flags.set("assault", false));
  await page.waitForFunction(() => document.getElementById("war-hud").hidden === true, undefined, { timeout: 15000, polling: 30 });
  const off = await page.evaluate(() => ({ enabled: window.__mountain.world.assaultEnabled, hudHidden: document.getElementById("war-hud").hidden }));
  await page.evaluate(() => window.__mountain.flags.set("assault", true));
  await page.waitForFunction(() => document.getElementById("war-hud").hidden === false, undefined, { timeout: 15000, polling: 30 });
  const on = await page.evaluate(() => ({ enabled: window.__mountain.world.assaultEnabled, hudHidden: document.getElementById("war-hud").hidden }));
  await ctx.close();
  const wantCount = 1;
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
      && rally.alive >= 3 && rally.hud.startsWith("攻坚模式"),
    rout: !!rout.rec && rout.rec.routed === true && rout.routEvents === 1 && rout.rallyCount === 1
      && rout.survivors.length === 1 && rout.survivors[0].aggro <= 0.01,
    runtime: off.enabled === false && off.hudHidden === true && on.enabled === true && on.hudHidden === false,
    allies: allies0.length === 8 && ["刀勇", "枪勇", "弓勇", "旗手"].every((n) => allies0.some((a) => a.name === n))
      && allies0.filter((a) => a.name === "刀勇").length === 4 && order0 === "follow",
    qOrder: c1.order === "charge" && c1.allyHits >= 1 && c1.by.every((id) => id.startsWith("ally-")),
    revive: c2.hp > 0 && c2.down === 0,
    focus: c3.order === "focus" && !!c3.focus,
    general: !!general0 && general0.id === "foothill-g0" && general0.name === "将军" && general0.hp === 150 && general0.boss !== true,
    generalSummon: guards.length === 2 && guards.every((g) => g.hp > 0 && g.name === "亲卫"),
    generalDown: !!generalDown.rec && generalDown.rec.generalDead === true && generalDown.events === 1
      && generalDown.rec.morale === Math.max(0, Math.round((generalDown.alive / generalDown.rec.initial) * 100) - 45)
      && generalDown.rec.morale <= (moralesBefore.morale ?? 100) - 45,
    bossPhase: !!e1.boss && e1.phase0 === 1 && e2.phase === 2 && e2.archers.length === 2 && e2.archers.every((a) => a.hp > 0)
      && e3.phase === 3 && e3.phases.join(",") === "2,3",
    forts: e3.forts >= 20,
  };
  report.checks = checks;
  report.data = { pre, ambush, init, rally, rout, general0, guards, moralesBefore, generalDown, e1, e2, e3, allies0, c1, c2, c3, off, on };
  report.ok = report.errors.length === 0 && Object.values(checks).every(Boolean);
} catch (e) {
  report.error = String(e?.stack ?? e);
} finally {
  writeFileSync(`${outDir}/mountain-assault-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ ok: report.ok, error: report.error, errors: report.errors, checks: report.checks }, null, 1));
  if (browser) await browser.close();
}
