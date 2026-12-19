import { existsSync } from "node:fs";
import { chromium } from "playwright-core";

export async function launchGameBrowser(options = {}) {
  // 无头默认走 swiftshader（CI 无 GPU）；本地肉眼验收可用 { headless: false } 走真显卡。
  const headless = options.headless ?? true;
  const extra = Array.isArray(options.args) ? options.args : [];
  const args = [
    ...(process.env.GAME_HARDWARE === "1" || !headless
      ? ["--no-sandbox", "--disable-dev-shm-usage"]
      : [
          "--no-sandbox",
          "--disable-dev-shm-usage",
          "--use-angle=swiftshader",
          "--enable-unsafe-swiftshader",
        ]),
    ...extra,
  ];
  const launch = (path) =>
    chromium.launch({
      ...(path ? { executablePath: path } : {}),
      headless,
      args,
    });

  try {
    return await launch(process.env.CHROME_PATH || undefined);
  } catch (error) {
    // bundled 未下载时回落到系统浏览器：CI 会先装 bundled，本地则常见于未装。
    const fallback = [
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
      "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
      "/usr/bin/google-chrome",
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ].find(existsSync);
    if (!fallback) throw error;
    console.log("bundled chromium unavailable, falling back to " + fallback);
    return launch(fallback);
  }
}
