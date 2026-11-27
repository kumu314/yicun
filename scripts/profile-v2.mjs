import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const executablePath = process.env.CHROME_PATH || [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find(existsSync);
if (!executablePath) throw Error("Set CHROME_PATH to a desktop Chromium executable");

const inputs = process.argv.slice(2);
const files = inputs.length ? inputs : ["dist/index.html"];
const browser = await chromium.launch({ executablePath, headless: true });
try {
  for (const file of files) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, offline: true });
    const url = pathToFileURL(resolve(file));
    url.hash = "replay=four-bow-whip";
    await page.goto(url.href);
    await page.locator("#enter").click();
    const sample = await page.evaluate(async () => {
      const canvas = document.getElementById("stage");
      const gl = canvas.getContext("webgl2");
      if (!gl) throw Error("Expected a WebGL 2 context");
      const debug = gl.getExtension("WEBGL_debug_renderer_info");
      const renderer = gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
      const samples = [];
      await new Promise((finish) => {
        const start = performance.now();
        let prior = start;
        function frame(now) {
          if (now - start >= 700) samples.push(now - prior);
          prior = now;
          if (now - start < 6700) requestAnimationFrame(frame);
          else finish();
        }
        requestAnimationFrame(frame);
      });
      samples.sort((a, b) => a - b);
      const p95 = samples[Math.ceil(0.95 * samples.length) - 1];
      return { renderer, width: canvas.width, height: canvas.height, frames: samples.length, p95Ms: Number(p95.toFixed(2)) };
    });
    console.log(JSON.stringify({ file, chromium: browser.version(), ...sample }));
    await page.close();
  }
} finally {
  await browser.close();
}
