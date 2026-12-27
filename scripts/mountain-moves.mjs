// 四兵器招式验收：真实键鼠切换 1–4，鼠标左键连出 4 招，核对 strike 0→1→2→3，
// 并在每招的 active/recover 帧截图；另测按住 W 的真实位移。
//
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-moves.mjs [baseUrl]
// 产物：D:/opencode_temp/shots/mountain-moves-report.json + moves-<weapon>-<strike>.png
import { mkdirSync, writeFileSync } from "node:fs";
import { launchGameBrowser } from "./browser-support.mjs";
import { WEAPON_MOVES, moveSpec } from "../src/mountain/moves.ts";

const base = process.argv[2] ?? process.env.MOUNTAIN_URL ?? "http://127.0.0.1:5391";
const outDir = process.env.SHOT_DIR || "D:/opencode_temp/shots";
mkdirSync(outDir, { recursive: true });
const SHOT = { path: "", timeout: 120000 };

const browser = await launchGameBrowser({ headless: process.env.MOUNTAIN_HEADED !== "1" });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => {
  if (m.type() === "error" && !/favicon/.test(m.text())) errors.push("console: " + m.text());
});

await page.goto(`${base}/mountain.html?classic=1`, { waitUntil: "load", timeout: 180000 });
await page.waitForFunction(
  () => {
    const b = document.getElementById("start-go");
    return b && !b.disabled;
  },
  { timeout: 180000 },
);
await page.bringToFront();
await page.click("#start-go");
await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.2, {
  timeout: 60000,
  polling: 50,
});
await page.evaluate(() => window.__mountain.world.reset());
await page.waitForTimeout(250);
await page.mouse.move(640, 400);

const playerState = () =>
  page.evaluate(() => {
    const w = window.__mountain.world;
    const p = w.player;
    return {
      weapon: w.weapon,
      strike: p.strike,
      phase: p.phase,
      timer: +p.timer.toFixed(3),
      cooldown: +p.cooldown.toFixed(3),
      x: +p.body.x.toFixed(3),
      y: +p.body.y.toFixed(3),
      z: +p.body.z.toFixed(3),
      arrows: w.arrows.length,
      time: +w.time.toFixed(2),
    };
  });

// 先测行走：按住 W 推进 2.0 s 世界时间。
const before = await playerState();
await page.keyboard.down("w");
await page.waitForFunction((t0) => (window.__mountain?.world.time ?? 0) >= t0 + 2.0, before.time, {
  timeout: 60000,
  polling: 50,
});
await page.keyboard.up("w");
const after = await playerState();
const walk = {
  before: { x: before.x, z: before.z },
  after: { x: after.x, z: after.z },
  simSeconds: +(after.time - before.time).toFixed(2),
  distance: +Math.hypot(after.x - before.x, after.z - before.z).toFixed(3),
};

const weapons = ["sword", "spear", "whip", "bow"];
const keyFor = { sword: "1", spear: "2", whip: "3", bow: "4" };
const results = [];

for (const weapon of weapons) {
  await page.keyboard.press(keyFor[weapon]);
  await page.waitForFunction(
    (id) => {
      const w = window.__mountain.world;
      return w.weapon === id && w.player.phase === "idle";
    },
    weapon,
    { timeout: 10000, polling: 30 },
  );
  await page.waitForTimeout(120);
  const seq = [];
  for (let i = 0; i < WEAPON_MOVES[weapon].length; i++) {
    const prev = await playerState();
    await page.mouse.down({ button: "left" });
    await page.waitForFunction(
      (old) => {
        const p = window.__mountain.world.player;
        return p.phase !== "idle" || p.strike !== old;
      },
      prev.strike,
      { timeout: 10000, polling: 16 },
    );
    const started = await playerState();
    // 立即松手：否则低帧率下截图/等待期间 attackHeld 仍为真，收招后会立刻自动接下一招。
    await page.mouse.up({ button: "left" });
    let shot = null;
    try {
      await page.waitForFunction(
        () => {
          const p = window.__mountain.world.player;
          return p.phase === "active" || p.phase === "recover" || p.phase === "idle";
        },
        { timeout: 1500, polling: 16 },
      );
      shot = await playerState();
      await page.screenshot({ ...SHOT, path: `${outDir}/moves-${weapon}-${started.strike}.png` });
    } catch {
      shot = await playerState();
    }
    await page.waitForFunction(() => window.__mountain.world.player.phase === "idle", {
      timeout: 10000,
      polling: 30,
    });
    await page.waitForTimeout(60);
    const spec = moveSpec(weapon, started.strike);
    seq.push({
      strike: started.strike,
      name: spec.name,
      label: spec.label,
      startedPhase: started.phase,
      shotPhase: shot.phase,
      shotTimer: shot.timer,
      arrowsAtStart: started.arrows,
      arrowsAtShot: shot.arrows,
    });
  }
  results.push({
    weapon,
    key: keyFor[weapon],
    expected: WEAPON_MOVES[weapon].map((m) => m.name),
    strikes: seq.map((s) => s.strike),
    moves: seq,
    pass: seq.map((s) => s.strike).join(",") === "0,1,2,3" && seq.map((s) => s.name).join(",") === WEAPON_MOVES[weapon].map((m) => m.name).join(","),
  });
  console.log(`[moves] ${weapon}: strikes=${seq.map((s) => s.strike).join(">")} names=${seq.map((s) => s.name).join(",")} pass=${results.at(-1).pass}`);
}

const pass = results.every((r) => r.pass) && walk.distance > 4 && errors.length === 0;
const report = {
  date: new Date().toISOString(),
  script: "scripts/mountain-moves.mjs",
  url: `${base}/mountain.html?classic=1`,
  viewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
  mode: process.env.MOUNTAIN_HEADED === "1" ? "headed" : "headless",
  browser: browser.version(),
  walk,
  weapons: results,
  errors,
  pass,
};
writeFileSync(`${outDir}/mountain-moves-report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ walk, pass, errors }, null, 2));
await browser.close();
process.exit(pass ? 0 : 1);
