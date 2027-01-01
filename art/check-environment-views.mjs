// Exercise the actual offline Babylon build; no external art, service or browser session needed.
// Usage: CHROME_PATH=/usr/bin/chromium node art/check-environment-views.mjs [dist/index.html] [output]
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchGameBrowser } from '../scripts/browser-support.mjs';
const html = resolve(process.argv[2] || 'dist/index.html');
const out = resolve(process.argv[3] || 'artifacts/environment-views');
mkdirSync(out, {recursive:true});
const browser=await launchGameBrowser();
try {
  const page=await browser.newPage({viewport:{width:1120,height:630}, deviceScaleFactor:1, reducedMotion:'reduce'});
  const errors=[]; const shots=[];
  page.on('pageerror', e=>errors.push(e.message));
  page.on('console', m=>{if(m.type()==='error') errors.push(m.text());});
  await page.goto(pathToFileURL(html).href,{waitUntil:'domcontentloaded',timeout:150000});
  await page.locator('#stage[data-ready=true]').waitFor({timeout:150000});
  const renderer=await page.evaluate(()=>{ const c=document.querySelector('canvas'); const g=c.getContext('webgl2')||c.getContext('webgl'); if(!g) throw Error('No live WebGL context'); const d=g.getExtension('WEBGL_debug_renderer_info'); return d?g.getParameter(d.UNMASKED_RENDERER_WEBGL):g.getParameter(g.RENDERER); });
  const nextFrames=()=>page.evaluate(()=>new Promise(r=>{let n=0;const tick=()=>++n>=6?r():requestAnimationFrame(tick);requestAnimationFrame(tick);}));
  async function shot(name) { await nextFrames();await page.screenshot({path:resolve(out,name+'.png')});shots.push(name); }
  await page.selectOption('#challenge','pair');
  for(const id of ['station','bridge-snow','mountain-road']) {
    await page.selectOption('#backdrop',id);await nextFrames();
    await page.locator('#panel').evaluate(el=>el.style.visibility='hidden');
    await shot(id+'-rear');
    // External panel may be hidden; the fixed/high camera button lives in HUD.
    await page.locator('#fixed-view').evaluate(el=>el.click());
    await shot(id+'-fixed');
    await page.locator('#fixed-view').evaluate(el=>el.click());
    await page.locator('#panel').evaluate(el=>el.style.visibility='visible');
  }
  await page.selectOption('#challenge','campaign');
  await page.selectOption('#backdrop','station');
  await page.locator('#enter').click();
  await page.locator('#trail:not([hidden])').waitFor({timeout:20000});
  await shot('trail-walk');
  await page.locator('#trail-skip').evaluate(el=>el.click());
  await page.waitForFunction(()=>document.querySelector('#trail').hidden);
  assert.deepEqual(errors,[]);
  const result={browser:browser.version(),renderer,viewport:'1120x630',shots,errors};
  writeFileSync(resolve(out,'runtime.json'),JSON.stringify(result,null,2)+'\n'); console.log(result);
} finally { await browser.close(); }
