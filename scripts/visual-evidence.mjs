// Captures presentation evidence through the real, offline game entry.
// An identical deterministic clock and viewport are used for each before/after run.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { launchGameBrowser } from "./browser-support.mjs";
import { weapons } from "../src/engine/weapons.ts";

const out = resolve(process.argv[2] || "art-evidence");
const html = pathToFileURL(resolve(process.argv[3] || "dist/index.html")).href;
mkdirSync(out, { recursive: true });
const errors = [], captures = [];
const browser = await launchGameBrowser();
async function fresh(tier = "intro") {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, offline: true });
  page.on("pageerror", e => errors.push(String(e)));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(html + "?d=" + tier, { waitUntil: "domcontentloaded", timeout: 150000 });
  await page.locator("#stage[data-ready=true]").waitFor({ timeout: 150000 });
  const epoch = new Date("2026-01-01T00:00:00Z");
  await page.clock.install({time:epoch});
  await page.clock.pauseAt(new Date(+epoch+1000));
  return page;
}
async function capture(page, name) {
  await page.screenshot({ path: resolve(out, name + ".png") });
  const mode = await page.evaluate(() => document.body.dataset.mode);
  captures.push({name, mode});
}
async function advance(page, ms) { await page.clock.runFor(ms); }
try {
  // Start the actual campaign rather than synthesizing its landscape.
  const trail = await fresh();
  await trail.selectOption("#challenge", "campaign", {force:true});
  await trail.locator("#enter").click({force:true});
  await advance(trail, 400);
  assert.equal(await trail.evaluate(() => document.body.dataset.mode), "trail");
  await capture(trail, "campaign-path");
  await advance(trail, 800);
  assert.equal(await trail.evaluate(() => document.body.dataset.mode), "trail");
  await capture(trail, "campaign-path-mid");
  await trail.locator("#trail-skip").click({force:true});
  await advance(trail, 100);
  assert.equal(await trail.evaluate(() => document.body.dataset.mode), "play");
  await capture(trail, "campaign-first-stage");
  await trail.close();
  // Each cosmetic prop at rest, then at a representative point in its authored animation.
  for (const id of ["sword","spear","whip","bow"]) {
    const page = await fresh();
    for (const weapon of Object.keys(weapons)) {
      if (weapon === id) continue;
      const checkbox = page.locator(`#loadout input[value="${weapon}"]`);
      if (await checkbox.isChecked()) await checkbox.uncheck({force:true});
    }
    await page.locator("#enter").click({force:true});
    await advance(page, 100);
    assert.equal(await page.evaluate(() => document.body.dataset.mode), "play");
    await capture(page, id+"-idle");
    const canvas = await page.locator("canvas").boundingBox();
    await page.mouse.click(canvas.x+canvas.width*.5, canvas.y+canvas.height*.60);
    await advance(page, Math.max(100, weapons[id].windup * 1000/30 * .75));
    await capture(page, id+"-pose");
    await advance(page, (weapons[id].active + weapons[id].windup*.25 + weapons[id].recovery/2) * 1000/30);
    await capture(page, id+"-recovery");
    await page.close();
  }
  assert.deepEqual(errors, []);
} finally {
  writeFileSync(resolve(out,"capture.json"), JSON.stringify({browser:browser.version(),offline:true,captures,errors},null,2));
  await browser.close();
}
console.log(JSON.stringify({browser:browser.version(),captures,errors},null,2));
