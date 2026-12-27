// 输入健壮性探针（真实浏览器鼠标/键盘）：验证失焦 / 指针锁丢失 / 指针取消时按住输入全部复位，
// 未锁定时右键拖动转视角可用且松手即停（真人反馈：鼠标键像丢在游戏里、移鼠标却拖视野）。
// 用法：MOUNTAIN_HEADED=1 node scripts/mountain-input.mjs [baseUrl]
import { mkdirSync, writeFileSync } from "node:fs";
import { launchGameBrowser } from "./browser-support.mjs";

const base = process.argv[2] ?? process.env.MOUNTAIN_URL ?? "http://127.0.0.1:5392";
const outDir = process.env.SHOT_DIR || "D:/opencode_temp/shots";
mkdirSync(outDir, { recursive: true });
const headed = process.env.MOUNTAIN_HEADED === "1";
const viewport = { width: 1280, height: 720 };
const CHROME_ARGS = [
  "--disable-background-timer-throttling",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
  "--disable-features=CalculateNativeWinOcclusion",
];
const report = { probe: "scripts/mountain-input.mjs", base, startedAt: new Date().toISOString(), steps: {}, errors: [], ok: false };
const inputState = (page) => page.evaluate(() => window.__mountain.input.state);
let browser;
try {
  browser = await launchGameBrowser({ headless: !headed, args: CHROME_ARGS });
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on("pageerror", (e) => report.errors.push("pageerror: " + e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/favicon/.test(m.text())) report.errors.push("console: " + m.text());
  });
  await page.goto(`${base}/mountain.html`, { waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => !document.getElementById("start-go").disabled, undefined, { timeout: 180000 });
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem("yicun.mountain.trainingHint", "1");
  });
  await page.reload({ waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => !document.getElementById("start-go").disabled, undefined, { timeout: 180000 });
  await page.click("#start-go");
  await page.waitForFunction(() => window.__mountain?.running && window.__mountain.world.time > 0.2, undefined, { timeout: 60000, polling: 50 });
  await page.mouse.move(viewport.width / 2, viewport.height / 2);
  await page.waitForTimeout(120);

  // 1) 未锁定时应显示轻提示（若自动化点击已触发锁定则允许已隐藏）。
  const s0 = await inputState(page);
  report.steps.boot = { state: s0 };

  // 2) 左键按住 → 失焦复位（防「攻击键丢在游戏里」）。
  await page.mouse.down({ button: "left" });
  await page.waitForFunction(() => window.__mountain.input.state.attackHeld === true, undefined, { timeout: 3000, polling: 16 });
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  const s2 = await inputState(page);
  await page.waitForFunction(() => window.__mountain.world.player.phase === "idle", undefined, { timeout: 8000, polling: 30 });
  const s2b = await inputState(page);
  await page.mouse.up({ button: "left" });
  report.steps.blurAttack = { afterBlur: s2, settled: s2b, guard: await page.evaluate(() => window.__mountain.world.player.guard) };

  // 3) 右键按住 → 真实退出指针锁（Esc/切窗同一条 pointerlockchange 路径）→ 格挡与拖动一并复位。
  await page.mouse.down({ button: "right" });
  await page.waitForFunction(() => window.__mountain.input.state.guardHeld === true, undefined, { timeout: 3000, polling: 16 });
  const beforeLockLoss = await inputState(page);
  await page.evaluate(() => document.exitPointerLock?.());
  await page.waitForFunction(() => document.pointerLockElement === null, undefined, { timeout: 3000, polling: 30 });
  await page.waitForFunction(() => window.__mountain.input.state.guardHeld === false && window.__mountain.input.state.dragging === false, undefined, { timeout: 3000, polling: 30 });
  const s3 = await inputState(page);
  await page.waitForFunction(() => window.__mountain.world.player.guard === false, undefined, { timeout: 5000, polling: 30 });
  report.steps.lockLoss = { before: beforeLockLoss, after: s3 };

  // 4) 右键取消（pointercancel）→ 复位。
  await page.mouse.down({ button: "right" });
  await page.waitForFunction(() => window.__mountain.input.state.guardHeld === true, undefined, { timeout: 3000, polling: 16 });
  await page.evaluate(() => document.getElementById("stage").dispatchEvent(new PointerEvent("pointercancel", { bubbles: true })));
  const s4 = await inputState(page);
  await page.mouse.up({ button: "right" });
  report.steps.pointerCancel = { after: s4 };

  // 5) 键盘按住 W 移动 → 失焦 → 按键清空、角色停下。
  await page.keyboard.down("w");
  await page.waitForTimeout(400);
  const beforeBlurMove = await page.evaluate(() => {
    const b = window.__mountain.world.player.body;
    return { x: b.x, z: b.z, keys: window.__mountain.input.state.keys };
  });
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.keyboard.up("w");
  await page.waitForTimeout(250);
  const s5 = await inputState(page);
  const afterBlurMove = await page.evaluate(() => {
    const b = window.__mountain.world.player.body;
    return { x: b.x, z: b.z, keys: window.__mountain.input.state.keys, vx: b.vx, vz: b.vz };
  });
  report.steps.blurKeys = { before: beforeBlurMove, after: afterBlurMove, state: s5 };

  // 6) 未锁定时右键拖动转视角可用，松手后移动鼠标不再改视角。
  const viewBefore = await page.evaluate(() => window.__mountain.view.yaw);
  await page.mouse.move(viewport.width / 2, viewport.height / 2);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(viewport.width / 2 + 160, viewport.height / 2, { steps: 6 });
  const midState = await inputState(page);
  const viewDrag = await page.evaluate(() => window.__mountain.view.yaw);
  await page.mouse.up({ button: "right" });
  const viewAfterUp = await page.evaluate(() => window.__mountain.view.yaw);
  await page.mouse.move(viewport.width / 2 + 40, viewport.height / 2, { steps: 4 });
  const viewAfterFreeMove = await page.evaluate(() => window.__mountain.view.yaw);
  const s6 = await inputState(page);
  report.steps.dragLook = { viewBefore, viewDrag, viewAfterUp, viewAfterFreeMove, midState, endState: s6 };

  const checks = {
    attackClearedOnBlur: s2.attackHeld === false && s2.heavyHeld === false && s2b.attackHeld === false,
    guardClearedOnLockLoss: s3.guardHeld === false && s3.dragging === false && s3.attackHeld === false,
    cancelCleared: s4.guardHeld === false && s4.dragging === false,
    keysClearedOnBlur: s5.keys.length === 0 && afterBlurMove.keys.length === 0 && Math.hypot(afterBlurMove.vx, afterBlurMove.vz) < 0.6,
    dragLookWorks: Math.abs(viewDrag - viewBefore) > 0.05 && midState.dragging === (midState.pointerLocked ? false : true),
    freeMoveDoesNotTurn: Math.abs(viewAfterFreeMove - viewAfterUp) < 1e-9,
    releasedAfterUp: s6.guardHeld === false && s6.dragging === false,
    hint: !s0.pointerLocked ? s0.lockHintVisible === true : true,
  };
  report.checks = checks;
  await context.close();
  report.ok = report.errors.length === 0 && Object.values(checks).every(Boolean);
} catch (e) {
  report.error = String(e?.stack ?? e);
} finally {
  report.finishedAt = new Date().toISOString();
  writeFileSync(`${outDir}/mountain-input-report.json`, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ ok: report.ok, error: report.error, errors: report.errors, checks: report.checks }, null, 1));
  if (browser) await browser.close();
}
