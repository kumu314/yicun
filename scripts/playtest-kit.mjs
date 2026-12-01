#!/usr/bin/env node
// #55 试玩采集工具链（只读）
//
// 一条命令采集「本次构建」的环境指纹：提交号、浏览器版本、分辨率、图形设备，
// 输出可直接粘进 docs/v2/playtest.md 的记录行 + 环境块。
//
// 明确边界：
//   - 零游戏逻辑改动，不写任何文件，不开游戏（只探 WebGL 能力）。
//   - 不代替真人填写试玩结论；本工具只交付「环境记录」这一半。
//   - 软渲染（SwiftShader）下能跑，但「软渲染通过 ≠ 真机帧表现」，产物里如实标注。
//
// 复用 scripts/browser-support.mjs 的约定：
//   GAME_HARDWARE=1  真显卡（不加 swiftshader 参数）
//   CHROME_PATH      指定浏览器可执行文件
//   PLAYTEST_HEADFUL=1  有头模式（无 GPU 的 Linux 上配合 xvfb-run 才能拿到 WebGL）
//
// 用法：
//   node scripts/playtest-kit.mjs
//   node scripts/playtest-kit.mjs --viewport 844x390
//   node scripts/playtest-kit.mjs --commit fe10189b --json

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";

const argv = process.argv.slice(2);
const argValue = (flag) => {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
};
const hasFlag = (flag) => argv.includes(flag);

function shortCommit() {
  const explicit = argValue("--commit") || process.env.GIT_COMMIT;
  if (explicit) return explicit.replace(/\s+/g, "").slice(0, 7);
  try {
    return execFileSync("git", ["rev-parse", "--short=7", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "(unknown)";
  }
}

function parseViewport(raw) {
  if (!raw) return { width: 1100, height: 680 };
  const m = /^(\d+)\s*[x×]\s*(\d+)$/i.exec(String(raw).trim());
  if (!m) throw new Error(`--viewport 需要 WIDTHxHEIGHT（如 844x390），收到：${raw}`);
  return { width: Number(m[1]), height: Number(m[2]) };
}

// 与 browser-support.mjs 同一开关语义；这里单独实现是为了多一个 PLAYTEST_HEADFUL，
// 让无 GPU 的 Linux 上能用 `xvfb-run` 跑有头模式、拿到真实 WebGL renderer。
async function launch() {
  const headful = process.env.PLAYTEST_HEADFUL === "1";
  const args =
    process.env.GAME_HARDWARE === "1"
      ? []
      : ["--no-sandbox", "--disable-dev-shm-usage", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
  const launchWith = (path) =>
    chromium.launch({
      ...(path ? { executablePath: path } : {}),
      headless: !headful,
      args,
    });
  try {
    return await launchWith(process.env.CHROME_PATH || undefined);
  } catch (error) {
    const fallback = [
      "/usr/bin/google-chrome",
      "/usr/bin/chromium",
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
    ].find(existsSync);
    if (!fallback) throw error;
    console.log(`bundled chromium 不可用，回落系统浏览器：${fallback}`);
    return launchWith(fallback);
  }
}

const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render|mesa offscreen/i;

const viewport = parseViewport(argValue("--viewport") || process.env.PLAYTEST_VIEWPORT);
const commit = shortCommit();
const stamp = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

const browser = await launch();
let out;
try {
  const page = await browser.newPage({ viewport });
  await page.setContent("<!doctype html><meta charset=utf-8><title>playtest-kit</title><canvas id=c></canvas>");
  const env = await page.evaluate(() => {
    const canvas = document.getElementById("c");
    const gl2 = canvas.getContext("webgl2");
    const gl = gl2 || canvas.getContext("webgl");
    let renderer = null;
    let vendor = null;
    let webgl = "none";
    if (gl) {
      webgl = gl2 ? "WebGL2" : "WebGL1";
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      vendor = ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
      renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    }
    return {
      width: window.innerWidth,
      height: window.innerHeight,
      dpr: window.devicePixelRatio,
      webgl,
      vendor,
      renderer,
    };
  });

  const software = env.renderer ? SOFTWARE.test(env.renderer) : false;
  const renderKind =
    env.webgl === "none"
      ? "WebGL 不可用（连软渲染都没起来：无 GPU 的 Linux 请用 PLAYTEST_HEADFUL=1 xvfb-run 重跑）"
      : software
        ? "软渲染（SwiftShader，非真显卡）"
        : "硬件加速（真显卡）";

  out = {
    stamp,
    commit,
    browser: `Chromium ${browser.version()}`,
    viewport: `${env.width}×${env.height}`,
    dpr: env.dpr,
    webgl: env.webgl,
    vendor: env.vendor,
    renderer: env.renderer,
    renderKind,
    software,
  };
} finally {
  await browser.close();
}

if (hasFlag("--json")) {
  console.log(JSON.stringify(out, null, 2));
  process.exit(0);
}

const lines = [];
lines.push("## 试玩记录（由 scripts/playtest-kit.mjs 生成环境行）");
lines.push("");
lines.push("| 玩家 | 独立完成斜走出招 | 能说出首次受伤来源 | 主动重开 | 卡住的操作或画面 |");
lines.push("| --- | --- | --- | --- | --- |");
lines.push("| 1 |  |  |  |  |");
lines.push("");
lines.push("环境（本次采集）：");
lines.push("");
lines.push(`- 时间戳：${out.stamp}`);
lines.push(`- 构建：${out.commit}`);
lines.push(`- 浏览器：${out.browser}`);
lines.push(`- 分辨率：${out.viewport}（DPR ${out.dpr}）`);
lines.push(`- 图形：${out.webgl} · ${out.vendor ?? "(未知厂商)"} · ${out.renderer ?? "(无 renderer)"}`);
lines.push(`- 渲染类型：${out.renderKind}`);
lines.push("");
lines.push(
  out.software
    ? "> 注意：以上在**软渲染（SwiftShader）**下采集。软渲染通过 ≠ 真机帧表现——手机/真显卡的帧时间、发热、触控跟随仍需真人试玩确认，不要把这里的 PASS 当成真机结论。"
    : "> 真机在硬件加速下采集时，仍建议手机端单独跑一次 #23，记录发热与掉帧。",
);

console.log(lines.join("\n"));
