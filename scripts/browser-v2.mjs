import assert from "node:assert/strict";
import { existsSync } from "node:fs";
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
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1100, height: 680 },
    offline: true,
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  const epoch = new Date("2026-01-01T00:00:00Z");
  await page.clock.install({ time: epoch });
  await page.clock.pauseAt(new Date(+epoch + 1000));
  await page.goto(
    process.env.GAME_URL || pathToFileURL(resolve("dist/index.html")).href,
  );
  const text = (id) => page.locator("#" + id).innerText();
  const click = (id) => page.locator("#" + id).click({ force: true });
  const next = (ms = 34) => page.clock.runFor(ms);
  const tick = async () =>
    Number((await text("trace")).match(/固定步 (\d+)/)[1]);
  const at = async (target) => {
    let current = await tick();
    for (let attempt = 0; current < target && attempt < 20; attempt++) {
      await next(Math.max(8, Math.floor(((target - current - 1) * 1000) / 60)));
      current = await tick();
    }
    assert.equal(current, target);
  };
  const position = async () =>
    (await text("trace"))
      .match(/位置 ([-\d.]+) \/ ([-\d.]+)/)
      .slice(1)
      .map(Number);
  const reset = async () => {
    await page.keyboard.press("r");
    await next();
    assert.deepEqual(await position(), [0, 0]);
    assert.equal(await tick(), 0);
    await click("enter");
    await page.mouse.move(590, 355);
    await page.mouse.move(590, 356);
  };
  await click("debug");
  await next(60);
  assert.match(await text("trace"), /镜头 固定全景/);
  const cameraPosition = async () =>
    (await text("trace")).match(/镜头位置 (.*)/)[1];
  const fixedPosition = await cameraPosition();
  if (process.env.GAME_SHOT)
    await page.screenshot({ path: process.env.GAME_SHOT });
  await reset();
  await page.mouse.move(735, 330);
  await page.keyboard.down("a");
  await page.keyboard.down("s");
  await page.mouse.click(735, 330, { button: "right" });
  await at(6);
  const aimedRight = (await text("trace")).match(/瞄向 ([-\d.]+)/)[1];
  assert.ok(Number(aimedRight) > 0.3);
  assert.deepEqual((await position()).map(Math.sign), [-1, -1]);
  await page.mouse.click(365, 330);
  await at(14);
  assert.ok(Number((await text("trace")).match(/瞄向 ([-\d.]+)/)[1]) < -0.3);
  assert.match(await text("trace"), /player attackStart/);
  assert.equal(await cameraPosition(), fixedPosition);
  await page.keyboard.up("s");
  await page.keyboard.up("a");
  await click("camera");
  await next();
  assert.match(await text("trace"), /镜头 第三人称跟随/);
  assert.notEqual(await cameraPosition(), fixedPosition);
  console.log(
    "Fixed camera holds position while moving, pointing, switching weapons and attacking",
  );
  for (const [horizontal, vertical, xSign, zSign] of [
    ["a", "s", -1, -1],
    ["a", "w", -1, 1],
    ["d", "s", 1, -1],
    ["d", "w", 1, 1],
  ]) {
    await reset();
    await page.keyboard.down(horizontal);
    await page.keyboard.down(vertical);
    await page.mouse.move(620, 356);
    await page.mouse.down({ button: "right" });
    await page.mouse.down({ button: "left" });
    await page.mouse.up({ button: "left" });
    await page.mouse.up({ button: "right" });
    await at(7);
    const before = await position();
    assert.deepEqual(before.map(Math.sign), [xSign, zSign]);
    assert.match(await text("trace"), /已选 枪　动作 枪 · 起手/);
    assert.match(await text("trace"), /瞄向 0\.210/);
    await page.mouse.click(620, 356, { button: "right" });
    await at(14);
    const after = await position();
    assert.match(await text("trace"), /已选 剑　动作 枪 · 出招/);
    assert.deepEqual(
      after.map((value, i) => Math.sign(value - before[i])),
      [xSign, zSign],
    );
    await page.keyboard.up(horizontal);
    await page.keyboard.up(vertical);
    console.log(
      horizontal + "+" + vertical + " aim, right-switch and left-attack PASS",
    );
  }
  await reset();
  await page.keyboard.press("Shift");
  await at(3);
  assert.deepEqual(await position(), [0, -0.65]);
  await reset();
  await page.keyboard.down("a");
  await at(10);
  await page.keyboard.up("a");
  await page.keyboard.press("q");
  await page.keyboard.down("w");
  await at(15);
  await page.keyboard.up("w");
  const lockedPosition = await position();
  assert.deepEqual(lockedPosition, [-0.75, 0.375]);
  assert.match(await text("trace"), /锁定 guard/);
  assert.match(await text("trace"), /相机朝向 0\.000/);
  assert.doesNotMatch(await text("trace"), /瞄向 0\.000/);
  await page.keyboard.press("v");
  await at(17);
  assert.match(await text("trace"), /镜头 第一人称/);
  assert.deepEqual(await position(), lockedPosition);
  await page.keyboard.press("v");
  await at(19);
  assert.match(await text("trace"), /镜头 固定全景/);
  assert.deepEqual(await position(), lockedPosition);
  await page.keyboard.press("v");
  await at(20);
  assert.match(await text("trace"), /镜头 第三人称跟随/);
  await page.keyboard.down("s");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  assert.equal(await text("headline"), "歇手");
  await click("enter");
  await at(22);
  await page.keyboard.up("s");
  assert.deepEqual(await position(), lockedPosition);
  console.log("Backstep, aim-only soft lock, camera round trip and blur PASS");

  for (const [weapon, attackAt, endAt] of [
    ["sword", [115, 141, 167, 193], 201],
    ["spear", [115, 153, 191], 203],
  ]) {
    await reset();
    if (weapon === "sword") await page.keyboard.press("q");
    else await page.mouse.click(590, 356, { button: "right" });
    await at(78);
    assert.match(await text("danger"), /枪路已锁/);
    await page.keyboard.down("a");
    await at(90);
    await page.keyboard.up("a");
    if (weapon === "sword") {
      await page.keyboard.down("w");
      await at(105);
      await page.keyboard.up("w");
      assert.match(await text("range"), /剑距离合适/);
    } else {
      await page.mouse.move(648, 356);
      await at(92);
      assert.match(await text("trace"), /瞄向 0\.406/);
    }
    for (const start of attackAt) {
      await at(start);
      assert.match(await text("danger"), /收枪空档/);
      await page.mouse.click(weapon === "sword" ? 590 : 648, 356);
    }
    await at(endAt);
    assert.equal(await text("headline"), "过关");
    assert.equal(await text("hp"), "100");
    console.log(
      weapon +
        " counter won without damage in " +
        endAt +
        " ticks using " +
        (weapon === "sword" ? "aim assist" : "manual aim"),
    );
  }
  assert.deepEqual(errors, []);
  console.log("Chrome " + browser.version() + "; 0 page errors");
} finally {
  await browser.close();
}
