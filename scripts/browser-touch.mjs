// E · 触控自动化回归（#86，从 B 的 #49 拆出）。
//
// 把真机上核过的触控交互固化成可复现的灰盒用例，纳入 `npm test`，不再靠手工点验。
// 与 scripts/browser-v2.mjs 共用同一套基建：playwright-core + file:// + offline +
// SwiftShader + 假时钟。断言只认「交互结果」（body[data-mode]、触控层可见性、
// 诊断读数、HUD 文案、热区矩形），不碰 pointerId / 边沿队列等实现细节，避免脆弱。
//
// 覆盖 #86 的四类交互 + #76 那类遮挡回归：
//   1. 触控层只在 data-mode=play/paused 挂载；准备/结算界面没有热区盖住按钮。
//   2. 摇杆方向（上/右推→位移读数，松手归零）。
//   3. 主键出招（action HUD + attackStart 事件）。
//   4. 副键：换兵器（已选变化）、闪避可连续（HUD 恢复中→可用→恢复中）、
//      拨可连续（敌人攻击窗口内两次「拨开枪尖」反馈）、竖屏热区不重叠且可点。
//
// 本地无 WebGL 的 headless 环境下用 `GAME_HEADFUL=1 xvfb-run -a node scripts/browser-touch.mjs`；
// CI 沿用默认 headless + 随包分发的 chromium（同 browser-v2.mjs）。
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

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
    headless: process.env.GAME_HEADFUL !== "1",
    args,
  });
let browser;
try {
  browser = await launch(process.env.CHROME_PATH || undefined);
} catch (error) {
  const fallback = [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "/usr/bin/google-chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find(existsSync);
  if (!fallback) throw error;
  console.log("bundled chromium unavailable, falling back to " + fallback);
  browser = await launch(fallback);
}

// 摇杆/按钮的触摸走 Playwright 的 touch API：tap() 用真正的 touchscreen，
// 摇杆拖动需要按下-移动-抬起，用 CDP 的 dispatchTouchEvent 走多指指针通道。
// 两者在页面里都表现为 pointerType='touch'，与 mountTouch 的门控一致。
try {
  const errors = [];
  const gameUrl = (process.env.GAME_URL || pathToFileURL(resolve("dist/index.html")).href)
    + "?d=intro";

  // 每个用例开独立 context，避免上一局的 mode/冷却串味。
  const fresh = async (viewport) => {
    const ctx = await browser.newContext({
      viewport,
      hasTouch: true, // 让 (pointer: coarse) 命中，触控层才会挂载
      isMobile: true,
      offline: !process.env.GAME_URL,
    });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    const epoch = new Date("2026-01-01T00:00:00Z");
    await page.clock.install({ time: epoch });
    await page.clock.pauseAt(new Date(+epoch + 1000));
    await page.goto(gameUrl);
    await page.locator("#stage[data-ready=true]").waitFor({ timeout: 15000 });
    return { ctx, page };
  };

  // #76 把 tick 率降到 30；沿用 browser-v2 的写法：脚本按 60 tick/s 掂毫秒，
  // 只在这里统一乘 2 换算，跑起来落到同样的模拟步数。
  const CLOCK_SCALE = 2;
  const mode = (page) => page.evaluate(() => document.body.dataset.mode);
  const padDisplay = (page) => page.evaluate(
    () => getComputedStyle(document.querySelector(".touch-pad")).display,
  );
  const trace = (page) => page.locator("#trace").innerText();
  const tick = async (page) => Number((await trace(page)).match(/固定步 (\d+)/)[1]);
  const next = (page, ms = 34) => page.clock.runFor(ms * CLOCK_SCALE);
  const reachTick = async (page, target) => {
    for (let attempts = 0; (await tick(page)) < target && attempts < 20; attempts++) {
      await next(page, Math.max(17, Math.floor((target - (await tick(page)) - 1) * 1000 / 30)));
    }
    assert.equal(await tick(page), target);
  };
  const openDebug = async (page) => {
    await page.locator("#debug").tap();
    await next(page, 60);
  };
  const enter = async (page) => {
    await page.locator("#enter").tap();
    await next(page, 60);
  };
  // 把一段 CDP 触摸拖动封装成「按下→若干移动→抬起」，用于摇杆。
  const dragStick = async (ctx, page, dx, dy) => {
    const box = await page.locator(".touch-stick").boundingBox();
    assert(box, "摇杆热区应当可见可测");
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: cx, y: cy, id: 1 }],
    });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: cx + dx, y: cy + dy, id: 1 }],
    });
    await next(page, 120);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  };

  const landscape = { width: 844, height: 390 };
  const portrait = { width: 390, height: 844 };

  // ── 1. 触控层挂载条件 + #76 遮挡回归 ────────────────────────
  {
    const { ctx, page } = await fresh(landscape);
    // 准备界面：不挂触控层，「入场试兵」必须能被直接点到（#76 根因）。
    assert.equal(await mode(page), "ready");
    assert.equal(await padDisplay(page), "none", "准备界面不能有触控热区遮挡按钮");
    await enter(page); // 若被遮挡，这步 tap 会超时失败——正是要捕获的回归
    assert.equal(await mode(page), "play", "点「入场试兵」应进入战斗");
    assert.equal(await padDisplay(page), "block", "战斗中应挂载触控层");

    // 暂停：触控层**收起**，恢复入口是面板上的「继续对练」。
    // （#86 原先断言「暂停时触控层仍在」，但 #49 收编后的产品行为是暂停即弹面板；
    //  触控层留着既没有恢复键、还会把摇杆按钮压在面板旁边。以 #49 为准，
    //  下面改为断言「暂停时触控层收起 + 面板可点」。）
    await page.locator('.touch-actions button[data-act="pause"]').tap();
    await next(page, 60);
    assert.equal(await mode(page), "paused");
    assert.equal(await padDisplay(page), "none", "暂停时触控层应收起，让面板可用");
    // 暂停面板的「继续对练」必须能被直接点到（不能被残留热区盖住）。
    await page.locator("#enter").tap();
    await next(page, 60);
    assert.equal(await mode(page), "play");
    assert.equal(await padDisplay(page), "block", "恢复战斗后触控层重新挂载");
    await ctx.close();
    console.log("touch mount PASS  ready=none / play=block / paused=none(panel), enter tappable (#76)");
  }

  // ── 2. 摇杆方向 ─────────────────────────────────────────────
  {
    const { ctx, page } = await fresh(landscape);
    await openDebug(page);
    await enter(page);
    const read = async () => {
      const t = await trace(page);
      return {
        move: t.match(/移动 ([-\d.]+) \/ ([-\d.]+)/).slice(1).map(Number),
        pos: t.match(/位置 ([-\d.]+) \/ ([-\d.]+)/).slice(1).map(Number),
      };
    };
    // 上推（dy<0）→ 游戏 +z（前）；读数在拖动期间采样，松手后归零。
    await dragStick(ctx, page, 0, -50);
    // 拖动已经在内部推进；松手后位置应留下 +z 位移。
    const afterUp = await read();
    assert(afterUp.pos[1] > 0.2, "上推摇杆应向前(+z)移动，实际 " + afterUp.pos);
    await next(page, 60);
    const settled = await read();
    assert.deepEqual(settled.move, [0, 0], "松手后移动向量应归零");

    // 右推（dx>0）→ +x。
    const beforeRight = await read();
    await dragStick(ctx, page, 50, 0);
    const afterRight = await read();
    assert(afterRight.pos[0] > beforeRight.pos[0], "右推摇杆应向右(+x)移动");
    await ctx.close();
    console.log("touch stick PASS  up→+z, right→+x, release→0");
  }

  // ── 3. 主键出招 ─────────────────────────────────────────────
  {
    const { ctx, page } = await fresh(landscape);
    await openDebug(page);
    await enter(page);
    const before = await trace(page);
    assert.match(before, /动作 剑 · 准备|候招/);
    await page.locator('.touch-actions button[data-act="attack"]').tap();
    await reachTick(page, (await tick(page)) + 2);
    const after = await trace(page);
    assert.match(after, /动作 剑 · (起手|出招)/, "点出招键应进入起手/出招");
    assert.match(after, /最近事件 \d+ player attackStart/, "应产生玩家 attackStart 事件");
    await ctx.close();
    console.log("touch attack PASS  action HUD 起手/出招 + player attackStart");
  }

  // ── 4. 副键：换兵器 / 闪避连续 / 拨连续 ──────────────────────
  {
    const { ctx, page } = await fresh(landscape);
    await openDebug(page);
    await enter(page);

    // 换兵器：已选从剑切到枪。
    const selected = async () => (await trace(page)).match(/已选 (\S+)/)[1];
    assert.equal(await selected(), "剑");
    await page.locator('.touch-actions button[data-act="equip"]').tap();
    await next(page, 34);
    assert.equal(await selected(), "枪", "点换兵器键应切到下一把");
    assert.match(await trace(page), /最近事件 \d+ player equip/);

    // 闪避可连续：恢复中 → 等冷却可用 → 再触发又恢复中。
    const dodgeHud = () => page.locator("#dodge").innerText();
    await page.locator('.touch-actions button[data-act="dodge"]').tap();
    await next(page, 34);
    assert.equal(await dodgeHud(), "闪步恢复中", "首次闪避应进入冷却");
    // 冷却 30 tick（30 tick/s ≈ 1s），等到「可用」再按第二次。
    for (let i = 0; i < 60 && (await dodgeHud()) !== "闪步可用"; i++) await next(page, 34);
    assert.equal(await dodgeHud(), "闪步可用", "冷却结束应恢复可用");
    await page.locator('.touch-actions button[data-act="dodge"]').tap();
    await next(page, 34);
    assert.equal(await dodgeHud(), "闪步恢复中", "第二次闪避应能再次触发（可连续）");

    // 拨可连续：密集拨若干次，在敌人攻击窗口内出现两次「拨开枪尖」。
    const feedback = () => page.locator("#feedback").innerText();
    let parried = 0;
    let lastFeedback = "";
    for (let i = 0; i < 120; i++) {
      if ((await mode(page)) === "ended") break;
      await page.locator('.touch-actions button[data-act="parry"]').tap();
      await next(page, 17);
      const f = await feedback();
      if (/拨开枪尖/.test(f) && f !== lastFeedback) parried++;
      lastFeedback = f;
      if (parried >= 2) break;
    }
    assert(parried >= 2, "连续拨键应在攻击窗口内至少拨开两次，实际 " + parried);
    await ctx.close();
    console.log("touch secondary PASS  equip 剑→枪 / dodge 连续两次 / parry 拨开两次");
  }

  // ── 5. 竖屏热区 + 结算卸载 ──────────────────────────────────
  {
    const { ctx, page } = await fresh(portrait);
    assert.equal(await page.evaluate(() => matchMedia("(orientation: portrait)").matches), true);

    // 触屏指南：准备界面有可点入口；打开后只显示触屏键位，不出现键鼠键位。
    await page.locator("#guide-open").tap();
    assert.equal(await page.locator("#guide").isVisible(), true, "触屏应能从按钮打开指南");
    assert.equal(await page.locator("#guide-title").innerText(), "交手与触屏操作");
    const touchKeys = await page.locator("#guide .guide-touch-only").first().isVisible();
    const desktopKeys = await page.locator("#guide .guide-desktop-only").first().isVisible();
    assert.equal(touchKeys, true, "触屏指南应显示摇杆与斩/兵/拨/闪");
    assert.equal(desktopKeys, false, "触屏指南不应出现 WASD/鼠标键位");
    // 顺序按 DOM 实际排列：摇杆→拖动场景→斩→兵→闪→拨→锁镜→停重。
    assert.match(await page.locator("#guide").innerText(), /摇杆[\s\S]*斩[\s\S]*兵[\s\S]*闪[\s\S]*拨[\s\S]*锁 \/ 镜/);
    await page.locator("#guide-close").tap();
    assert.equal(await page.locator("#guide").isVisible(), false, "指南应能关闭");

    await enter(page);
    assert.equal(await padDisplay(page), "block");

    // 收集热区矩形：两两不重叠、全部落在视口内。
    const rects = await page.evaluate(() => {
      const q = (s) => {
        const r = document.querySelector(s).getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      };
      return {
        stick: q(".touch-stick"),
        attack: q('[data-act="attack"]'),
        dodge: q('[data-act="dodge"]'),
        parry: q('[data-act="parry"]'),
        equip: q('[data-act="equip"]'),
        lock: q('[data-act="lock"]'),
      };
    });
    const overlap = (a, b) => !(
      a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y
    );
    const keys = Object.keys(rects);
    const pairs = [];
    for (let i = 0; i < keys.length; i++)
      for (let j = i + 1; j < keys.length; j++)
        if (overlap(rects[keys[i]], rects[keys[j]])) pairs.push(keys[i] + "/" + keys[j]);
    assert.deepEqual(pairs, [], "竖屏热区不得重叠：" + pairs.join(","));
    for (const [name, r] of Object.entries(rects)) {
      assert(r.x >= 0 && r.y >= 0 && r.x + r.w <= portrait.width + 1 && r.y + r.h <= portrait.height + 1,
        "竖屏热区 " + name + " 应完整落在视口内: " + JSON.stringify(r));
    }
    // 竖屏收窄生效：摇杆 ≤140px、出招键 ≤70px（横屏是 168/78）。
    assert(rects.stick.w <= 140, "竖屏摇杆应收窄");
    assert(rects.attack.w <= 70, "竖屏出招键应收窄");

    // 竖屏下热区仍可点：点出招键能看到 HUD 变化。
    await page.locator('[data-act="attack"]').tap();
    await next(page, 34);
    assert.match(await page.locator("#action").innerText(), /起手|出招/, "竖屏出招键应可点");

    // 结算后触控层卸载：等到分出胜负，pad 必须隐藏。
    for (let i = 0; i < 240 && (await mode(page)) !== "ended"; i++) await page.clock.fastForward(250);
    assert.equal(await mode(page), "ended", "战斗应能分出胜负");
    assert.equal(await padDisplay(page), "none", "结算界面不能有触控热区遮挡");
    await ctx.close();
    console.log("touch portrait PASS  指南触屏键位/热区不重叠/在视口内/收窄生效, 结算后触控层卸载");
  }

  assert.deepEqual(errors, [], "不应有浏览器错误: " + errors.join(" | "));
  console.log(
    "Chromium " + browser.version() +
      "; touch automation (mount/stick/attack/secondary/portrait) PASS, 0 browser errors",
  );
} finally {
  await browser.close();
}
