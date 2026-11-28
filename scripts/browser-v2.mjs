import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const executablePath =
  process.env.CHROME_PATH ||
  [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "/usr/bin/google-chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find(existsSync);
if (!executablePath)
  throw Error("Set CHROME_PATH to a desktop Chromium executable");
const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: process.env.GAME_HARDWARE === "1"
    ? []
    : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
try {
  const errors = [];
  const freshPage = async (viewport = { width: 1100, height: 680 }) => {
    const page = await browser.newPage({
      viewport,
      offline: !process.env.GAME_URL,
    });
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    const epoch = new Date("2026-01-01T00:00:00Z");
    await page.clock.install({ time: epoch });
    await page.clock.pauseAt(new Date(+epoch + 1000));
    return page;
  };
  let page = await freshPage();
  const gameUrl = process.env.GAME_URL || pathToFileURL(resolve("dist/index.html")).href;
  const openGame = async (url) => {
    await page.goto(url);
    await page.locator("#stage[data-ready=true]").waitFor({ timeout: 15000 }).catch((error) => {
      throw Error(error.message + "\n" + errors.join("\n"), { cause: error });
    });
  };
  await openGame(gameUrl);
  const click = (id) => page.locator("#" + id).click({ force: true });
  const next = async (ms = 34) => {
    await page.clock.runFor(ms);
  };
  const trace = () => page.locator("#trace").innerText();
  const tick = async () => Number((await trace()).match(/固定步 (\d+)/)[1]);
  const atTick = async (target) => {
    let current = await tick();
    for (let attempts = 0; current < target && attempts < 20; attempts++) {
      await next(Math.max(8, Math.floor((target - current - 1) * 1000 / 60)));
      current = await tick();
    }
    assert.equal(current, target);
  };
  const position = async () => {
    const m = (await trace()).match(/位置 ([-\d.]+) \/ ([-\d.]+)/);
    return m.slice(1).map(Number);
  };
  await click("debug");
  await next(60);
  assert.match(await trace(), /固定步 0/);
  if (process.env.GAME_SHOT)
    await page.screenshot({ path: process.env.GAME_SHOT });
  for (const [h, v, sx, sz] of [
    ["a", "s", -1, -1],
    ["a", "w", -1, 1],
    ["d", "s", 1, -1],
    ["d", "w", 1, 1],
  ]) {
    await click("enter");
    await page.keyboard.down(h);
    await page.keyboard.down(v);
    await page.keyboard.press("2");
    await page.mouse.move(640, 370);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(672, 370);
    await page.mouse.down({ button: "left" });
    await page.mouse.up({ button: "left" });
    await next(120);
    const p = await position();
    assert.deepEqual(p.map(Math.sign), [sx, sz]);
    assert.match(await trace(), /已选 枪　动作 枪 · 起手/);
    assert.match(await trace(), /瞄向 0\.256/);
    assert.match(await trace(), /player attackStart/);
    await page.keyboard.press("1");
    await page.mouse.move(688, 370);
    await next(110);
    const q = await position();
    assert.deepEqual(
      q.map((n, i) => Math.sign(n - p[i])),
      [sx, sz],
    );
    assert.match(await trace(), /已选 剑　动作 枪 · 出招/);
    assert.equal(await page.locator("#action").innerText(), "枪 · 出招");
    assert.match(await trace(), /瞄向 0\.384/);
    await page.mouse.down({ button: "left" });
    await page.mouse.up({ button: "right" });
    await page.mouse.move(720, 370);
    await page.mouse.up({ button: "left" });
    await next(34);
    assert.match(await trace(), /瞄向 0\.384/);
    const r = await position();
    assert.deepEqual(
      r.map((n, i) => Math.sign(n - q[i])),
      [sx, sz],
    );
    await page.keyboard.up(v);
    await page.keyboard.up(h);
    await page.keyboard.press("Escape");
    await next();
    const frozen = await trace();
    await next(120);
    assert.equal(await trace(), frozen);
    await page.keyboard.press("Escape");
    await next(70);
    assert.notEqual(await trace(), frozen);
    await page.keyboard.press("r");
    await next();
    assert.deepEqual(await position(), [0, 0]);
    assert.match(await trace(), /固定步 0/);
    console.log(
      h +
        "+" +
        v +
        " aim and spear while moving " +
        p +
        " -> " +
        q +
        "; switch during strike, pause/resume, retry PASS",
    );
  }
  await click("enter");
  await page.mouse.move(640, 370);
  await page.mouse.down({ button: "left" });
  await page.mouse.down({ button: "right" });
  await page.mouse.move(656, 370);
  await page.mouse.up({ button: "left" });
  await page.mouse.move(672, 370);
  await next(60);
  assert.match(await trace(), /瞄向 0\.256/);
  assert.match(await trace(), /player attackStart/);
  await page.keyboard.down("w");
  await page.keyboard.press("2");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  assert.equal(await page.locator("#headline").innerText(), "歇手");
  await click("enter");
  await page.mouse.move(704, 370);
  await page.mouse.up({ button: "right" });
  await next(100);
  assert.deepEqual(await position(), [0, 0]);
  assert.match(await trace(), /已选 剑/);
  assert.match(await trace(), /瞄向 0\.256/);
  await page.keyboard.up("w");
  await page.keyboard.press("r");
  await next();
  console.log("Left-first chord and blur input cleanup PASS");

  await click("enter");
  await page.mouse.move(640, 370);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(836, 370);
  await page.mouse.up({ button: "right" });
  await page.keyboard.down("w");
  await next(140);
  const [rotatedX, rotatedZ] = await position();
  assert(rotatedX > 0.4 && Math.abs(rotatedZ) < 0.015, "W follows camera heading");
  await page.mouse.wheel(0, 90);
  await next(55);
  assert.match(await trace(), /已选 枪/);
  await page.keyboard.press("Shift");
  await next();
  assert.equal(await page.locator("#dodge").innerText(), "闪步恢复中");
  await page.keyboard.up("w");
  await page.keyboard.press("q");
  await next();
  assert.match(await trace(), /锁定 guard/);
  assert.equal(await page.locator("#lock-state").innerText(), "锁定枪手");
  await page.keyboard.press("q");
  await next();
  assert.match(await trace(), /锁定 —/);
  await page.keyboard.press("r");
  await next();
  console.log("Camera-relative movement, wheel, dodge HUD and soft lock PASS");

  await click("enter");
  await page.keyboard.down("w");
  await next(1400);
  await page.keyboard.up("w");
  const [, farZ] = await position();
  assert(farZ > 5.6, "player reached the far side of the portico");
  const distance = async () => Number((await trace()).match(/镜头距 (\d+\.\d+)/)[1]);
  assert((await distance()) > 5, "camera remains behind the player at the opening");
  await page.keyboard.down("d");
  await next(470);
  await page.keyboard.up("d");
  const [nearX] = await position();
  assert(nearX >= 1.8 && nearX <= 2.2, "player aligned behind a pillar");
  assert((await distance()) < 3, "camera moves in front of the obstructing pillar");
  await page.keyboard.press("r");
  await next();
  console.log("Third-person camera clears portico pillar PASS");

  await click("enter");
  await page.keyboard.press("q");
  await page.keyboard.press("2");
  await page.mouse.click(640, 370);
  await atTick(5);
  const beforeCamera = await position();
  const hpBeforeCamera = await page.locator("#hp").innerText();
  await page.keyboard.press("v");
  await atTick(6);
  assert.match(await trace(), /镜头 第一人称/);
  assert.match(await trace(), /锁定 guard/);
  assert.match(await trace(), /瞄向 0\.000/);
  assert.match(await trace(), /动作 枪 · 起手/);
  assert.equal(await page.locator("#reticle").isVisible(), true);
  assert.equal(await page.locator("#hp").innerText(), hpBeforeCamera);
  assert.deepEqual(await position(), beforeCamera);
  await page.keyboard.press("v");
  await atTick(7);
  assert.match(await trace(), /镜头 第三人称/);
  assert.match(await trace(), /锁定 guard/);
  await page.keyboard.press("r");
  await next();
  console.log("First-person round trip preserves aim, lock, health and attack PASS");

  await click("enter");
  await next(950);
  assert.equal(await page.locator("#hp").innerText(), "48");
  await next(1000);
  assert.equal(await page.locator("#headline").innerText(), "再会一招");
  await click("enter");
  await next(17);
  assert.equal(await tick(), 0);
  await page.keyboard.press("2");
  await page.keyboard.down("s");
  await page.mouse.click(640, 370);
  await atTick(20);
  await page.keyboard.up("s");
  await atTick(32);
  await page.keyboard.down("w");
  await atTick(39);
  await page.mouse.click(640, 370);
  await atTick(40);
  await page.keyboard.up("w");
  await atTick(61);
  await page.keyboard.down("s");
  await atTick(67);
  await page.keyboard.up("s");
  await atTick(78);
  await page.mouse.click(640, 370);
  await atTick(90);
  assert.equal(await page.locator("#headline").innerText(), "过关");
  assert.equal(await page.locator("#hp").innerText(), "100");
  assert.match(await page.locator("#copy").innerText(), /无伤/);
  await page.keyboard.press("r");
  await next();
  await page.locator("#challenge").selectOption("pair");
  for (const weapon of ["sword", "spear", "whip"]) {
    await page.locator(`#loadout input[value=${weapon}]`).uncheck({ force: true });
  }
  assert(await page.locator("#loadout input[value=bow]").isDisabled());
  await next();
  assert.equal(await page.locator("#enemies li").count(), 2);
  assert.equal(await page.locator("#combat-range").innerText(), "交手距离 2.33 米");
  await click("enter");
  await page.keyboard.down("w");
  await atTick(3);
  const unlocked = await trace();
  assert.match(unlocked, /移动 0\.00 \/ 1\.00/);
  assert.match(unlocked, /瞄向 0\.000/);
  assert.match(unlocked, /镜头朝向 0\.000/);
  await page.keyboard.press("q");
  await atTick(6);
  const locked = await trace();
  await page.keyboard.up("w");
  assert.match(locked, /移动 0\.00 \/ 1\.00/);
  assert.match(locked, /瞄向 -0\.976/);
  assert.match(locked, /镜头朝向 0\.000/);
  assert.match(locked, /锁定 bandit/);
  assert.equal(await page.locator("#combat-range").innerText(), "交手距离 2.05 米");
  console.log("Soft lock PASS W=(0,1), camera yaw 0, aim -0.976, nearest range 2.33 m, locked range 2.05 m");
  assert.match(await page.locator("#danger").innerText(), /刀兵横扫/);
  assert.match(await page.locator("#danger").innerText(), /弓手箭路/);
  const beforeHigh = await position();
  await page.keyboard.press("v");
  await atTick(7);
  await page.keyboard.press("v");
  await atTick(8);
  assert.match(await trace(), /镜头 高位俯视/);
  assert.match(await trace(), /锁定 bandit/);
  assert.match(await trace(), /已选 弓/);
  assert.deepEqual(await position(), beforeHigh);
  console.log("Two enemies, one-weapon loadout, distinct danger sources and high camera PASS");

  const routes = JSON.parse(readFileSync(new URL("../fixtures/v2/encounters.json", import.meta.url), "utf8"));
  for (const route of routes) {
    const url = new URL(gameUrl);
    url.hash = `replay=${route.id}`;
    await page.close();
    page = await freshPage({ width: 800, height: 500 });
    await openGame(url.href);
    await click("debug");
    await next(60);
    assert.equal(await page.locator("#headline").innerText(), "实战回放");
    assert.equal(await page.locator("#enemies li").count(), route.setup.encounterId === "pair" ? 2 : 4);
    await click("enter");
    await atTick(route.throughTick + 1);
    assert.equal(await page.locator("#headline").innerText(), "过关");
    assert.equal(await page.locator("#hp").innerText(), "100");
    assert.match(await page.locator("#copy").innerText(), /无伤/);
    assert((await page.locator("#recap-events li[data-event-id]").count()) > 0);
    console.log(`${route.id} rendered to a no-damage victory in ${route.throughTick + 1} ticks`);
  }
  assert.deepEqual(errors, []);
  console.log(
    "Chromium " +
      browser.version() +
      "; loss, retry and repositioned spear victory PASS; 0 browser errors",
  );
} finally {
  await browser.close();
}
