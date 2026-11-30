import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

// 默认用 playwright-core 自带的 Chromium：版本与 lock 的 1.56.1 精确匹配，
// 且随包分发 SwiftShader，不依赖 runner 上会自动升级的系统 google-chrome。
// 之前固定取系统 Chrome，runner 升到 144 后 headless 下拿不到 WebGL，
// 页面 boot 中断，整条灰盒测试变红，失败信息只剩一句 waitFor 超时。
// 本地开发可用 CHROME_PATH 指定，或在本机没装 bundled 时自动回落到系统 Chrome。
const args = process.env.GAME_HARDWARE === "1"
  ? []
  : [
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ];
const launch = (path) =>
  chromium.launch({
    ...(path ? { executablePath: path } : {}),
    headless: true,
    args,
  });
let browser;
try {
  browser = await launch(process.env.CHROME_PATH || undefined);
} catch (error) {
  // bundled 未下载时回落到系统浏览器：CI 会先装 bundled，本地则常见于未装。
  const fallback = [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "/usr/bin/google-chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find(existsSync);
  if (!fallback) throw error;
  console.log("bundled chromium unavailable, falling back to " + fallback);
  browser = await launch(fallback);
}
console.log(`browser ${browser.version()}`);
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
  // #76 起页面带三档试玩难度（?d=easy|standard|hard，默认 easy）。灰盒断言里的
  // 交手距离、敌人伤害、决斗步数都是标准档的读数，所以验收固定走 standard，
  // 否则手机默认的宽松档会把一整套数字全打偏。
  const standardUrl = pathToFileURL(resolve("dist/index.html")).href + "?d=standard";
  const gameUrl = process.env.GAME_URL || standardUrl;
  const openGame = async (url) => {
    await page.goto(url);
    await page.locator("#stage[data-ready=true]").waitFor({ timeout: 15000 }).catch(async (error) => {
      // 启动失败时把「WebGL 是否可用」一并打出来：灰盒测试九成红在这一条上，
      // 只报一个 waitFor 超时没法判断是缺 GL、缺依赖还是断言真的坏了。
      const webgl = await page
        .evaluate(() => {
          const canvas = document.createElement("canvas");
          const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
          return gl ? gl.getParameter(gl.RENDERER) : null;
        })
        .catch(() => null);
      throw Error(
        error.message +
          "\nWebGL: " + (webgl ?? "unavailable") +
          "\nPage errors:\n" + (errors.join("\n") || "(none)"),
        { cause: error },
      );
    });
  };
  await openGame(gameUrl);
  const click = (id) => page.locator("#" + id).click({ force: true });
  // 下面所有等待值都是按 60 tick/s 掂出来的（34ms ≈ 2 步、120ms ≈ 7 步…#76 把 tick
  // 率降到 30 后，同样的毫秒只走一半步数，#76 的 CI 就是在「该出招了还是起手」上红的）。
  // 只在这一个地方换算：脚本继续用 60 tick/s 的写法，跑起来才落到同样的步数。
  const CLOCK_SCALE = 2;
  const next = async (ms = 34) => {
    await page.clock.runFor(ms * CLOCK_SCALE);
  };
  const trace = () => page.locator("#trace").innerText();
  const tick = async () => Number((await trace()).match(/固定步 (\d+)/)[1]);
  const atTick = async (target) => {
    let current = await tick();
    for (let attempts = 0; current < target && attempts < 240; attempts++) {
      const remaining = target - current;
      // 渲染循环的累加器里常驻不到一步的余量，所以最后两步必须半步半步挪：
      // 按整步跑一旦余量凑够，会一步穿过目标（#76 的 CI 就在 11 !== 10 上红过）。
      const step = remaining > 2 ? Math.floor((remaining - 1.2) * 1000 / 30) : 17;
      if (attempts > 0 && attempts % 40 === 0) console.log(`atTick ${target} 停在 ${current}（第 ${attempts} 次推进）`);
      await page.clock.runFor(Math.max(17, step));
      current = await tick();
    }
    assert.equal(current, target);
  };
  // 等「过关 / 再会一招」出现，而不是用固定 tick 追战斗结束：
  // 平衡性改动会改变战斗长度，写死 tick 的断言一改就红（#48 的 CI 就是这么红的）。
  const waitEnded = async (label) => {
    for (let attempts = 0; attempts < 240; attempts++) {
      if (/^(过关|再会一招)$/.test(await page.locator("#headline").innerText()))
        return tick();
      if (attempts > 0 && attempts % 60 === 0) console.log(`waitEnded ${label} 第 ${attempts} 轮，tick ${await tick()}`);
      await page.clock.fastForward(250);
    }
    assert.fail(label + " 在 60 秒模拟时间内没有分出胜负");
  };
  const position = async () => {
    const m = (await trace()).match(/位置 ([-\d.]+) \/ ([-\d.]+)/);
    return m.slice(1).map(Number);
  };
  const distance = async () => Number((await trace()).match(/镜头距 (\d+\.\d+)/)[1]);
  const cameraPose = async () => (await trace()).split("\n")
    .filter((line) => /^镜头坐标 |^镜头俯仰 /.test(line));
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
  const stage = page.locator("#stage");
  await stage.evaluate((canvas) => {
    canvas.addEventListener("pointerdown", (event) => {
      canvas.dataset.testPointerId = String(event.pointerId);
    }, { once: true });
    canvas.addEventListener("lostpointercapture", () => {
      canvas.dataset.testCaptureLost = "true";
    }, { once: true });
  });
  await page.mouse.move(600, 370);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(632, 370);
  await atTick(3);
  const beforeCaptureLoss = await position();
  assert.match(await trace(), /瞄向 0\.256/);
  await page.keyboard.down("w");
  await page.mouse.down({ button: "left" });
  await stage.evaluate((canvas) => {
    const pointer = Number(canvas.dataset.testPointerId);
    if (!canvas.hasPointerCapture(pointer)) throw Error("Expected a captured mouse");
    canvas.releasePointerCapture(pointer);
  });
  await page.mouse.move(664, 370);
  await next();
  assert.equal(await stage.getAttribute("data-test-capture-lost"), "true");
  assert.equal(await page.locator("#headline").innerText(), "歇手");
  assert.equal(await tick(), 3);
  assert.match(await trace(), /瞄向 0\.256/);
  await page.mouse.up({ button: "left" });
  await page.mouse.up({ button: "right" });
  await click("enter");
  await atTick(7);
  assert.deepEqual(await position(), beforeCaptureLoss);
  assert.doesNotMatch(await trace(), /player attackStart/);
  await page.keyboard.up("w");
  await page.mouse.click(640, 370);
  await atTick(10);
  assert.match(await trace(), /player attackStart/);
  await page.keyboard.press("r");
  await next();
  console.log("Native capture loss PASS aim 0.256, queued attack and W cleared, fresh click attacks");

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
  assert((await distance()) > 5, "camera remains behind the player at the opening");
  await page.keyboard.down("d");
  await next(470);
  await page.keyboard.up("d");
  const [nearX] = await position();
  assert(nearX >= 1.8 && nearX <= 2.2, "player aligned behind a pillar");
  await page.clock.runFor(220);
  const pulledIn = await distance();
  assert(pulledIn < 3, "camera moves in front of the obstructing pillar");
  for (let i = 0; i < 2; i++) {
    await page.keyboard.down("d");
    await atTick((await tick()) + 5);
    await page.keyboard.up("d");
    assert((await position())[0] > 2.24);
    assert((await distance()) <= pulledIn + 0.05, "briefly clearing the pillar keeps the close camera");
    await page.keyboard.down("a");
    await atTick((await tick()) + 5);
    await page.keyboard.up("a");
    const returned = await distance();
    assert(returned < 3, `pillar re-entry at ${await position()}: ${returned} m`);
  }
  await page.clock.runFor(220);
  const heldDistance = await distance();
  // hold 由 camera.ts 的 `holdUntil = now + 240` 决定，窗口是 240ms 虚拟毫秒。
  // 这里必须让采样落在窗口内：5 tick 在虚拟时钟上合计约 167ms，稳在窗口内；
  // 原来 hold 是 120ms、采样 5 tick 约 90ms，正好卡在窗口内侧。后来 tick 率
  // 从 60 降到 30（#76），同样的 5 tick 变成 167ms，hold 也同步放大到 240ms，
  // 否则同一提交 push / pull_request 两次运行会一次绿一次红（run 111 红 / 112 绿，
  // 同 sha cae36b2d）。这里额外断言采样窗口本身，避免以后有人把 tick 数调大又踩回边界。
  const holdStart = await page.evaluate(() => Date.now());
  await page.keyboard.down("d");
  await atTick((await tick()) + 5);
  await page.keyboard.up("d");
  const afterClear = await distance();
  const holdMs = (await page.evaluate(() => Date.now())) - holdStart;
  assert(holdMs < 235, `hold sample must stay inside the 240ms window (was ${holdMs}ms)`);
  assert(afterClear <= heldDistance + 0.05, "camera holds at the obstruction edge");
  const release = [afterClear];
  for (let i = 0; i < 20; i++) {
    await page.clock.runFor(24);
    release.push(await distance());
    if (release.at(-1) >= 6.13) break;
  }
  const easing = release.filter((d) => d > afterClear + 0.1 && d < 6);
  assert(easing.length >= 3, `camera has intermediate positions: ${release}`);
  assert(release.every((d, i) => i === 0 || (d >= release[i - 1] - 0.02 && d - release[i - 1] < 1.35)));
  const settled = release.at(-1);
  assert(settled > 6.05 && settled <= 6.15, "camera returns to the normal follow length");
  await page.keyboard.press("r");
  await next();
  console.log(`Third-person pillar PASS hold ${heldDistance} → ${afterClear} @${holdMs}ms, intermediate ${easing.join(", ")} → ${settled} m`);

  await click("fixed-view");
  await page.clock.runFor(220);
  const fixedPose = await cameraPose();
  assert.match(await trace(), /镜头 固定全景/);
  assert.equal(await page.locator("#fixed-view").getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#aim-hint").innerText(), "鼠标指向地面瞄准");
  await click("enter");
  await page.mouse.move(810, 380);
  await atTick(4);
  const rightAim = Number((await trace()).match(/瞄向 ([-\d.]+)/)[1]);
  assert(rightAim > 0.6, "right ground cursor turns aim east");
  await page.keyboard.down("w");
  await page.mouse.move(340, 380);
  await atTick(12);
  await page.keyboard.up("w");
  const fixedPosition = await position(), fixedHealth = await page.locator("#hp").innerText();
  assert(fixedPosition[0] === 0 && fixedPosition[1] > 0.5, "fixed W uses world +Z");
  const leftAim = (await trace()).match(/瞄向 ([-\d.]+)/)[1];
  assert(Number(leftAim) < -0.6, "left ground cursor turns aim west");
  assert.deepEqual(await cameraPose(), fixedPose);
  await page.keyboard.press("2");
  await page.mouse.click(340, 380);
  await atTick(15);
  assert.match(await trace(), /动作 枪 · 起手/);
  await page.keyboard.press("v");
  await atTick(16);
  assert.match(await trace(), /镜头 第三人称/);
  assert.match(await trace(), /动作 枪 · 起手/);
  assert.equal((await trace()).match(/瞄向 ([-\d.]+)/)[1], leftAim);
  assert.equal(await page.locator("#hp").innerText(), fixedHealth);
  assert.deepEqual(await position(), fixedPosition);
  await page.keyboard.press("r");
  await next();
  console.log(`Fixed panorama PASS unchanged pose ${fixedPose.join("; ")}, mouse aims ${rightAim} → ${leftAim}, V keeps strike`);

  await page.emulateMedia({ reducedMotion: "reduce" });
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
  assert((await distance()) < 0.35, "reduced motion snaps directly to the first-person pose");
  assert.match(await trace(), /锁定 guard/);
  assert.match(await trace(), /瞄向 0\.000/);
  assert.match(await trace(), /动作 枪 · 起手/);
  assert.equal(await page.locator("#reticle").isVisible(), true);
  assert.equal(await page.locator("#hp").innerText(), hpBeforeCamera);
  assert.deepEqual(await position(), beforeCamera);
  await page.keyboard.press("v");
  await atTick(7);
  assert.match(await trace(), /镜头 第三人称/);
  assert((await distance()) > 5, "reduced motion snaps directly back to follow view");
  assert.match(await trace(), /锁定 guard/);
  await page.keyboard.press("r");
  await next();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  console.log("First-person round trip preserves aim, lock, health and attack PASS, reduced motion snaps");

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
  // #48：直刺 34 → 52 后两连刺在敌人第二次出手前结束，本局第 51 步过关（原 90）。
  // 这里只等结果出现，不再写死结束步，后续平衡改动改时长也不会让这条变红。
  const duelTicks = await waitEnded("决斗");
  assert.equal(await page.locator("#headline").innerText(), "过关");
  assert.equal(await page.locator("#hp").innerText(), "100");
  assert.match(await page.locator("#copy").innerText(), /无伤/);
  assert(duelTicks > 40 && duelTicks < 90, `#48 后决斗应更早结束（实际 ${duelTicks} 步）`);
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
  await page.keyboard.press("v");
  await page.mouse.move(840, 370);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(615, 370);
  await page.mouse.up({ button: "right" });
  await atTick(12);
  assert.match(await page.locator('#danger [data-side="right"]').innerText(), /右侧 · 刀兵横扫/);
  assert.match(await page.locator('#danger [data-side="rear"]').innerText(), /后方 · 弓手箭路/);
  await atTick(26);
  assert.doesNotMatch(await page.locator("#danger").textContent(), /刀兵横扫/);
  console.log("Side and rear warnings PASS right saber, rear archer, expired sweep cleared");

  const routes = JSON.parse(readFileSync(new URL("../fixtures/v2/encounters.json", import.meta.url), "utf8"));
  const advanceReplay = async (target) => {
    for (let n = 0; (await tick()) + 12 < target && n < Math.ceil(target / 8) + 2; n++) {
      // Fixed inputs still consume each simulation tick under the render loop's 200 ms cap.
      await page.clock.fastForward(175);
    }
    await atTick(target);
  };
  const playReplay = async (route, switching = false) => {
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
    const snapshots = [];
    if (route.setup.encounterId === "pair") {
      await page.keyboard.press("q");
      const cameras = new Set();
      // 检查点落在战斗结束前：#48 后 pair-spear 第 272 步就打完，原 345 的检查点已不可达。
      for (const checkpoint of [18, 72, 127, 190, 250, 270]) {
        if (switching) await page.keyboard.press("v");
        console.log(`${route.id} 检查点 ${checkpoint}`);
        await advanceReplay(checkpoint);
        const lines = (await trace()).split("\n");
        cameras.add(lines.find((line) => line.startsWith("镜头 ")));
        snapshots.push({
          state: lines.filter((line) => !line.startsWith("镜头")),
          health: await page.locator("#hp, #enemies b").allTextContents(),
        });
      }
      assert.equal(cameras.size, switching ? 3 : 1);
    }
    const endTick = await waitEnded(route.id);
    assert.equal(await page.locator("#headline").innerText(), "过关");
    assert.equal(await page.locator("#hp").innerText(), "100");
    assert.match(await page.locator("#copy").innerText(), /无伤/);
    assert((await page.locator("#recap-events li[data-event-id]").count()) > 0);
    const events = JSON.parse(await page.locator("#trace").getAttribute("data-events"));
    assert(events.some((event) => event.kind === "end" && event.outcome === "win"));
    return { snapshots, events, endTick };
  };
  for (const route of routes) {
    const baseline = await playReplay(route);
    if (route.setup.encounterId === "pair") {
      assert.deepEqual(await playReplay(route, true), baseline);
      console.log(`Camera invariance PASS 6 snapshots, ${baseline.events.length} identical events across 3 cameras`);
    }
    console.log(`${route.id} rendered to a no-damage victory in ${baseline.endTick} ticks`);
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
