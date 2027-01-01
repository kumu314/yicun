// Run with the ordinary dev server up. Character-only evidence, not device FPS.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { launchGameBrowser } from "./browser-support.mjs";
const url=process.argv[2]??"http://127.0.0.1:5173/";
const dir=process.argv[3]??".character-proof";
const browser=await launchGameBrowser();
try {
 await mkdir(dir,{recursive:true});
 const page=await browser.newPage({viewport:{width:220,height:300},deviceScaleFactor:1});
 const errors=[];page.on("pageerror",e=>errors.push(String(e)));
 await page.goto(new URL("art/character-proof.html?audit",url).href,{timeout:90000});
 await page.waitForSelector("body[data-ready=true]",{timeout:90000});
 const pose=p=>page.evaluate(o=>window.characterPose(o),p);
 const norm=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
 const packed=o=>Object.values(o.skinSamples).flat(2);
 const frames={idle:61,step:33,sword_cut:26,spear_thrust:39,whip_cast:39,bow_draw:44,sword_parry:15,hit:15};
 const summary={};
 let lo=Infinity,hi=-Infinity;
 for(const [clip,total] of Object.entries(frames)){
   const set=await page.evaluate(({clip,total})=>Array.from({length:total},(_,i)=>window.characterPose({clip,phase:i/(total-1)})),{clip,total});
   const start=set[0],end=set.at(-1);
   for(const v of set){
     assert.equal(v.bones,14); assert.ok(v.skinSamples.hair&&v.skinSamples.robe&&v.skinSamples.shoes);
     assert.ok(packed(v).every(Number.isFinite)); assert.ok(norm(v.root,start.root)<1e-5);
     lo=Math.min(lo,v.gapR,v.gapL);hi=Math.max(hi,v.gapR,v.gapL);
   }
   const skinMotion=Math.max(...set.map(v=>norm(packed(v),packed(start))));
   assert.ok(skinMotion>.002,clip+" skin geometry did not change");
   const endDelta=norm(packed(start),packed(end));assert.ok(endDelta<.001,clip+" endpoints");
   summary[clip]={frames:total,maxSkinProbeDelta:+skinMotion.toFixed(5),endpointDelta:+endDelta.toFixed(6)};
 }
 // Mixed pose: changing gait must affect shoes but not the head/weapon sockets.
 const mixA=await pose({clip:"sword_cut",phase:.38,gait:0}), mixB=await pose({clip:"sword_cut",phase:.38,gait:.25});
 assert.ok(norm(mixA.r,mixB.r)<1e-5);assert.ok(norm(mixA.l,mixB.l)<1e-5);
 assert.ok(norm(mixA.skinSamples.shoes.flat(),mixB.skinSamples.shoes.flat())>.04);
 const roles={};
 for(const role of ["hero","rival"]){
    const v=await pose({role});roles[role]=v.visible.filter(n=>n.includes("role-"));
    assert.equal(v.visible.some(n=>n.includes("role-courier-")),role==="hero");
    assert.equal(v.visible.some(n=>n.includes("role-rival-")),role==="rival");
 }
 assert.ok(hi-lo<.0002,"hand-to-socket length changed under animation");
 assert.ok(hi<.06 && lo>.01,"unexpected socket rest offset");
 const shots=[["front",{view:"front"}],["back",{view:"back"}],["portrait",{view:"detail",phase:.42}],
  ["step-L",{view:"motion",clip:"step",phase:.25}],["step-R",{view:"motion",clip:"step",phase:.75}],
  ["acting",{view:"motion",clip:"hit",phase:.2}],["rear-portrait",{view:"headback",phase:.32}],["rival",{role:"rival",view:"back"}],["compare",{view:"pair"}]];
 await page.setViewportSize({width:540,height:660});
 for(const [name,params] of shots){
   const data=await page.evaluate(o=>{
     window.characterPose(o);return document.querySelector("canvas").toDataURL("image/png").split(",")[1];
   },params);
   await writeFile(join(dir,name+".png"),Buffer.from(data,"base64"));
 }
 assert.deepEqual(errors,[]);
 const report={runtime:"BabylonJS shipped mountFigure; Chromium (software unless GAME_HARDWARE=1)",frames:summary,
   mixedLegsOnly:true,socketOffsetRange:[lo,hi],roles,errors,shots:shots.map(([x])=>x)};
 await writeFile(join(dir,"character-runtime.json"),JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify(report));
} finally {await browser.close();}
