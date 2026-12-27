// 山顶寨专测：reset 校验后直接把玩家放到南门外 8 m，从寨门一路打到匪首。
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-summit-check.mjs [lives] [secondsPerCamp] [http://127.0.0.1:5391]
// 与 mountain-campaign.mjs 共用探针逻辑，只是 ORDER 只含 summit、并额外把玩家摆到门外。
import { launchGameBrowser } from "./browser-support.mjs";

const ORDER = ["summit"];
const LIVES = Number(process.argv[2] || 3);
const CAMP_BUDGET = Number(process.argv[3] || 240);
const BASE = process.argv[4] ?? process.env.MOUNTAIN_URL ?? "http://127.0.0.1:5391";

const browser = await launchGameBrowser({ headless: process.env.MOUNTAIN_HEADED !== "1" });
const page = await browser.newPage({ viewport: { width: 1000, height: 620 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.bringToFront(); // headed 窗口被遮挡时 Chrome 会节流 rAF，探针会假性超时
const say = (line) => console.log(line);

const snap = (campId) =>
  page.evaluate(([id, order]) => {
    const w = window.__mountain.world;
    const path = window.__mountain.path;
    const pb = w.player.body;
    let near = 0;
    let bestD = Infinity;
    for (let i = 0; i < path.length; i++) {
      const d = Math.hypot(path[i].x - pb.x, path[i].z - pb.z);
      if (d < bestD) {
        bestD = d;
        near = i;
      }
    }
    const foes = id
      ? w.enemies
          .filter((e) => !e.dead && e.id.startsWith(id))
          .map((e) => ({
            x: e.body.x,
            z: e.body.z,
            y: e.body.y,
            d: Math.hypot(e.body.x - pb.x, e.body.z - pb.z),
            hp: Math.round(e.hp),
            phase: e.phase,
          }))
          .sort((a, b) => a.d - b.d)
      : [];
    const camp = id ? w.camps.find((c) => c.id === id) : null;
    return {
      x: +pb.x.toFixed(1),
      z: +pb.z.toFixed(1),
      y: +pb.y.toFixed(1),
      hp: Math.round(w.player.hp),
      phase: w.player.phase,
      cool: +w.player.cooldown.toFixed(2),
      near,
      pathLen: path.length,
      foes,
      camp: camp ? { x: camp.x, z: camp.z } : null,
      cleared: w.camps.filter((c) => c.cleared).map((c) => c.id),
      missing: order.filter((c) => !w.camps.find((x) => x.id === c).cleared),
    };
  }, [campId, ORDER]);

let forward = false;
let sprinting = false;
let guarding = false;
let attacking = false;
const setForward = async (on) => {
  if (on === forward) return;
  forward = on;
  if (on) await page.keyboard.down("w");
  else await page.keyboard.up("w");
};
const setSprint = async (on) => {
  if (on === sprinting) return;
  sprinting = on;
  if (on) await page.keyboard.down("Shift");
  else await page.keyboard.up("Shift");
};
const setGuard = async (on) => {
  if (on === guarding) return;
  guarding = on;
  if (on) await page.mouse.down({ button: "right" });
  else await page.mouse.up({ button: "right" });
};
const setAttack = async (on) => {
  if (on === attacking) return;
  attacking = on;
  if (on) await page.mouse.down({ button: "left" });
  else await page.mouse.up({ button: "left" });
};
const hold = async (key, ms) => {
  await page.keyboard.down(key);
  await page.waitForTimeout(ms);
  await page.keyboard.up(key);
};
const idle = async () => {
  await setForward(false);
  await setSprint(false);
  await setAttack(false);
  await setGuard(false);
};

/** 沿 PATH 朝目标走一帧；离目标 5 m 内就直着走。 */
async function stepToward(target, campId) {
  const s = await snap(null);
  let aimX = target.x;
  let aimZ = target.z;
  const straight = Math.hypot(target.x - s.x, target.z - s.z);
  // 山顶寨有栅栏围墙：走到寨外 30 m 内先对到寨门正前方，再沿中线穿门，别贴着寨墙磨。
  const nearSummit = campId === "summit" && straight < 30;
  if (nearSummit) {
    const aligned = Math.abs(s.x) <= 2.3;
    aimX = aligned ? target.x : 0;
    aimZ = aligned ? target.z : -132.5;
  } else if (straight > 5 && s.pathLen > 4) {
    const idx = Math.min(s.pathLen - 1, s.near + 7);
    const pt = await page.evaluate((i) => window.__mountain.path[i], idx);
    aimX = pt.x;
    aimZ = pt.z;
  }
  await page.evaluate(([x, z]) => window.__mountain.aimAt(x, z), [aimX, aimZ]);
  await setGuard(false);
  await setAttack(false);
  await setForward(true);
  await setSprint(straight > 14);
  await page.waitForTimeout(160);
  return s;
}

/** 打一个据点，返回 { cleared, deaths }。 */
async function fight(campId) {
  let deaths = 0;
  let lastPos = null;
  let stall = 0;
  let side = "a";
  const t0 = Date.now();
  while (Date.now() - t0 < CAMP_BUDGET * 1000) {
    const s = await snap(campId);
    if (Math.floor((Date.now()-t0)/5000) !== globalThis.__lastLog) {
      globalThis.__lastLog = Math.floor((Date.now()-t0)/5000);
      say(`  t=${Math.floor((Date.now()-t0)/1000)}s pos=${s.x},${s.z},${s.y} hp=${s.hp} phase=${s.phase} cool=${s.cool} foes=${JSON.stringify(s.foes.map(f=>({x:+f.x.toFixed(1),z:+f.z.toFixed(1),y:+f.y.toFixed(1),d:+f.d.toFixed(1),hp:f.hp,ph:f.phase})))}`);
    }
    if (s.cleared.includes(campId)) return { cleared: true, deaths };

    if (s.hp <= 0) {
      deaths++;
      say(`  died#${deaths} at ${s.x},${s.z} foes=${s.foes.map((f) => f.hp).join("/") || "-"}`);
      await idle();
      // 游戏内 0.9 s 后自动回检查点复活。
      const r0 = Date.now();
      while (Date.now() - r0 < 6000) {
        await page.waitForTimeout(200);
        if ((await snap(campId)).hp > 0) break;
      }
      if (deaths >= LIVES) return { cleared: false, deaths };
      lastPos = null;
      stall = 0;
      continue;
    }

    const nearest = s.foes[0] ?? null;

    // 被陡坎、树干或木栅顶住时侧移半步，一直按住 W 只会在原地磨。
    if (forward) {
      if (lastPos && Math.hypot(s.x - lastPos.x, s.z - lastPos.z) < 0.3) stall++;
      else stall = 0;
      lastPos = { x: s.x, z: s.z };
      if (stall >= 7) {
        stall = 0;
        await setForward(false);
        await setSprint(false);
        await hold(side, 520);
        side = side === "a" ? "d" : "a";
        lastPos = null;
        continue;
      }
    } else {
      stall = 0;
      lastPos = null;
    }

    if (!nearest || nearest.d > 14) {
      await setGuard(false);
      await setAttack(false);
      await stepToward(s.camp, campId);
      continue;
    }

    // 只在近身范围内集火：否则会盯着远处的弓手空捅，被身边的刀匪砍死。
    const inRange = s.foes.filter((f) => f.d < 6);
    const focus = (inRange.length ? inRange : s.foes).reduce((a, c) =>
      a.hp < c.hp || (a.hp === c.hp && a.d <= c.d) ? a : c,
    );
    await page.evaluate(([x, z]) => window.__mountain.aimAt(x, z), [focus.x, focus.z]);

    const ready = s.phase === "idle" && s.cool <= 0.03;
    if (!ready) {
      await setAttack(false);
      await setForward(false);
      await setSprint(false);
      await setGuard(true);
      await page.waitForTimeout(120);
      continue;
    }

    await setGuard(false);
    if (focus.d > 2.7) {
      await setAttack(false);
      await setForward(true);
      await setSprint(focus.d > 8);
      await page.waitForTimeout(150);
    } else {
      await setForward(false);
      await setSprint(false);
      await setAttack(true);
      // 枪有近身死角：贴得太近就退半步再捅。
      if (focus.d < 1.3) await hold("s", 130);
      await page.waitForTimeout(150);
    }
  }
  return { cleared: false, deaths };
}

await page.goto(`${BASE}/mountain.html?classic=1`, { waitUntil: "load", timeout: 60000 });
await page.waitForFunction(
  () => document.getElementById("start-go") && !document.getElementById("start-go").disabled,
  { timeout: 90000 },
);
await page.evaluate(() => {
  const cont = document.getElementById("start-continue");
  if (cont && !cont.disabled) cont.click();
  else document.getElementById("start-go").click();
});
await page.waitForTimeout(700);
// 不管上次存到哪，一律从山脚重来，保证每次挑战都从同一状态比较。
await page.evaluate(() => window.__mountain.world.reset());
await page.waitForTimeout(300);
const start = await page.evaluate(() => ({
  x: window.__mountain.world.player.body.x,
  z: window.__mountain.world.player.body.z,
  cleared: window.__mountain.world.camps.filter((c) => c.cleared).length,
}));
if (Math.abs(start.x) > 0.01 || Math.abs(start.z - 196) > 0.01 || start.cleared) {
  console.error("reset failed", JSON.stringify(start));
  await browser.close();
  process.exit(1);
}
// 山顶寨专测：直接放到南门外 8 m，从寨门一路打到匪首。
await page.evaluate(() => {
  const w = window.__mountain.world;
  const p = w.player.body;
  p.x = 0; p.z = -118; p.y = w.world.heightAt(0, -118); p.vx = 0; p.vz = 0; p.vy = 0;
});
await page.keyboard.press("2"); // 枪
await page.waitForTimeout(150);
await page.evaluate(() => document.querySelector("canvas").click());
await page.mouse.move(500, 300);

let totalDeaths = 0;
let failedCamp = null;
for (const campId of ORDER) {
  const s0 = await snap(campId);
  say(`${campId}: walking from ${s0.x},${s0.z} (camp ${s0.camp.x},${s0.camp.z})`);
  const walkStart = Date.now();
  while (Date.now() - walkStart < 300000) {
    const s = await snap(campId);
    if (s.foes.some((f) => f.d < 16) || Math.hypot(s.camp.x - s.x, s.camp.z - s.z) < 10) break;
    await stepToward(s.camp, campId);
  }
  const arrive = await snap(campId);
  say(`${campId}: arrived ${arrive.x},${arrive.z} y=${arrive.y} hp=${arrive.hp} foes=${arrive.foes.length}`);
  const res = await fight(campId);
  totalDeaths += res.deaths;
  const end = await snap(campId);
  say(`${campId}: ${res.cleared ? "CLEARED" : "FAILED"} hp=${end.hp} deaths=${res.deaths}`);
  if (!res.cleared) {
    failedCamp = campId;
    break;
  }
}

await idle();
const end = await snap(null);
say(`end: cleared=${end.cleared.join(",") || "-"} missing=${end.missing.join(",") || "-"} deaths=${totalDeaths} pos=${end.x},${end.z},${end.y}`);
say(`errors ${JSON.stringify(errors.slice(0, 3))}`);
await browser.close();
process.exit(failedCamp || errors.length ? 1 : 0);
