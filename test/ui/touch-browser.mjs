import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { launchGameBrowser } from "../../scripts/browser-support.mjs";

const evidence = process.env.TOUCH_EVIDENCE_DIR;
if (evidence) mkdirSync(evidence, { recursive: true });
const browser = await launchGameBrowser();
const errors = [];
const endpoint = process.env.GAME_URL || pathToFileURL(resolve("dist/index.html")).href + "?d=standard";

async function exercise(viewport, label) {
  const page = await browser.newPage({ viewport, offline: !process.env.GAME_URL,
    isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  try {
    const epoch = new Date("2026-01-01T00:00:00Z");
    await page.clock.install({ time: epoch });
    await page.clock.pauseAt(new Date(+epoch + 1000));
    await page.goto(endpoint);
    await page.locator("#stage[data-ready=true]").waitFor({ timeout: 15000 });
    assert(await page.evaluate(() => matchMedia("(pointer: coarse)").matches));
    const advance = (ms = 40) => page.clock.runFor(ms);
    const trace = () => page.locator("#trace").innerText();
    const position = async () => (await trace()).match(/位置 ([-\d.]+) \/ ([-\d.]+)/).slice(1).map(Number);
    const assertDiagonal = async () => {
      const vector = (await trace()).match(/移动 ([-\d.]+) \/ ([-\d.]+)/).slice(1).map(Number);
      assert(vector.every((axis) => Math.abs(axis - Math.SQRT1_2) <= 0.02),
        `touch diagonal must match normalized D+W: ${vector}`);
    };
    const pad = page.locator(".touch-pad");
    const button = (name) => pad.locator(`[data-act="${name}"]`);
    const tap = (id) => page.locator("#" + id).tap({ force: true });
    const cdp = await page.context().newCDPSession(page);
    const send = (type, touchPoints = []) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
    const point = async (locator, id) => {
      const box = await locator.boundingBox();
      assert(box);
      return { id, x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
    };
    async function joystick() {
      const center = await point(pad.locator(".touch-stick"), 1);
      const diagonal = { ...center, x: center.x + 55, y: center.y - 55 };
      await send("touchStart", [center]);
      await advance();
      await send("touchMove", [diagonal]);
      await advance(75);
      await assertDiagonal();
      return diagonal;
    }
    async function pressAlongside(held, label) {
      await send("touchStart", [held, await point(button(label), 2)]);
      await advance(45);
    }
    await tap("debug");
    await advance();
    assert(await pad.isHidden());
    await tap("enter");
    await advance();
    assert(await pad.isVisible());
    const canvasPoint = { x: Math.round(viewport.width / 2), y: Math.round(viewport.height * 0.4), id: 1 };
    await send("touchStart", [canvasPoint]);
    await advance();
    await send("touchMove", [{ ...canvasPoint, x: canvasPoint.x + 40 }]);
    await advance(65);
    await send("touchEnd");
    assert.doesNotMatch(await trace(), /player attackStart/);
    const draggedAim = (await trace()).match(/瞄向 ([-\d.]+)/)[1];
    assert.notEqual(Number(draggedAim), 0, "touch drag must be delivered as aim");

    await tap("restart");
    await advance();
    assert(await pad.isHidden());
    await tap("enter");
    await button("lock").tap({ force: true });
    await advance();
    assert.match(await trace(), /锁定 guard/);
    assert.match(await trace(), /镜头朝向 0\.000/);
    let held = await joystick();
    const diagonal = await position();
    assert(diagonal[0] > 0 && diagonal[1] > 0);
    await pressAlongside(held, "equip");
    assert.match(await trace(), /已选 枪/);
    await assertDiagonal();
    await send("touchEnd");
    await advance();
    held = await joystick();
    await pressAlongside(held, "attack");
    assert.match(await trace(), /player attackStart/);
    await assertDiagonal();
    await send("touchEnd");
    await advance(460);
    assert(Number(await page.locator("#enemies b").innerText()) < 100, "locked target takes spear damage");

    held = await joystick();
    const beforeDodge = await position();
    await pressAlongside(held, "dodge");
    const afterDodge = await position();
    assert.equal(await page.locator("#dodge").innerText(), "闪步恢复中");
    assert(afterDodge.every((v, i) => v - beforeDodge[i] > 0.13),
      `diagonal dodge must apply the 0.20m impulse from ${beforeDodge} to ${afterDodge}`);
    await send("touchEnd");
    await advance();
    held = await joystick();
    await pressAlongside(held, "pause");
    assert(await pad.isHidden());
    assert.equal(await page.locator("#headline").innerText(), "歇手");
    await send("touchEnd");
    const pausedAt = await position();
    await tap("enter");
    await advance(100);
    assert.deepEqual(await position(), pausedAt);
    assert.match(await trace(), /移动 0\.00 \/ 0\.00/);
    if (label === "portrait") {
      const rotateTo = async (size, type, angle) => {
        await cdp.send("Emulation.setDeviceMetricsOverride", {
          ...size, mobile: true, deviceScaleFactor: 1, screenOrientation: { type, angle },
        });
        let actual;
        for (let i = 0; i < 20; i++) {
          await advance(35);
          actual = await page.evaluate(() => ({
            width: innerWidth, height: innerHeight, portrait: matchMedia("(orientation: portrait)").matches,
          }));
          if (actual.portrait === (size.width < size.height) &&
              /移动 0\.00 \/ 0\.00/.test(await trace())) return;
        }
        assert.fail(`rotation to ${type} did not settle and clear the stick: ${JSON.stringify(actual)}\n${await trace()}`);
      };
      await joystick();
      await rotateTo({ width: 844, height: 390 }, "landscapePrimary", 90);
      await send("touchEnd");
      await rotateTo(viewport, "portraitPrimary", 0);
    }

    await tap("restart");
    await page.locator("#challenge").selectOption("pair");
    await tap("enter");
    await advance(120);
    const groups = await page.evaluate(() => {
      const selectors = [".vitals", ".lower-hud", ".touch-stick", ".touch-actions",
        ...["left", "right", "rear", "front"].map((side) => `#danger [data-side="${side}"]`)];
      return selectors.flatMap((selector) => {
        const el = document.querySelector(selector);
        if (!el.getClientRects().length) return [];
        const { left, top, right, bottom } = el.getBoundingClientRect();
        return [{ selector, left, top, right, bottom }];
      });
    });
    const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    for (const [i, a] of groups.entries()) {
      assert(a.left >= 0 && a.top >= 0 && a.right <= viewport.width && a.bottom <= viewport.height,
        `${label} out of viewport ${JSON.stringify(a)}`);
      for (const b of groups.slice(i + 1)) {
        assert(!overlaps(a, b), `${label} overlap ${JSON.stringify([a, b])}`);
      }
    }
    assert.equal(await page.locator("#combat-range").innerText(), "交手距离 2.33 米");
    assert.match(await page.locator("#danger").innerText(), /刀兵横扫/);
    assert.match(await page.locator("#danger").innerText(), /弓手箭路/);
    if (evidence) {
      await tap("debug");
      await advance();
      await page.screenshot({ path: resolve(evidence, label + ".jpg"), type: "jpeg", quality: 86 });
    }
    const insets = { top: 12, left: 32, right: 28, bottom: 27 };
    let safeArea = true;
    try {
      await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets });
    } catch (error) {
      if (!/wasn't found|not found/i.test(error.message)) throw error;
      safeArea = false;
    }
    if (safeArea) {
      const stick = await pad.locator(".touch-stick").boundingBox();
      const actions = await pad.locator(".touch-actions").boundingBox();
      assert(stick.x >= insets.left - 1 && viewport.width - actions.x - actions.width >= insets.right - 1);
      assert(viewport.height - stick.y - stick.height >= insets.bottom - 1);
      assert(viewport.height - actions.y - actions.height >= insets.bottom - 1);
      console.log(`${label} safe-area override PASS (left ${stick.x.toFixed(1)}, right ${(viewport.width - actions.x - actions.width).toFixed(1)})`);
    } else {
      console.log(`${label} safe-area override unavailable in this Chromium`);
    }
    console.log(`${label} ${viewport.width}×${viewport.height} coarse: touch aim ${draggedAim}, diagonal ${diagonal}; equip, hit locked guard, dodge, pause and HUD PASS`);
  } finally {
    await page.close();
  }
}

try {
  await exercise({ width: 390, height: 844 }, "portrait");
  await exercise({ width: 844, height: 390 }, "landscape");
  assert.deepEqual(errors, []);
  console.log(`Touch browser PASS ${browser.version()}, 0 browser errors`);
} finally {
  await browser.close();
}
