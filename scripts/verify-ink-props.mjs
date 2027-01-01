import {launchGameBrowser} from "./browser-support.mjs";
import {mkdirSync,writeFileSync} from "node:fs";
import {resolve} from "node:path";
const host=(process.argv[2]||"http://127.0.0.1:5173").replace(/\/$/,"");
const report=resolve(process.argv[3]||"docs/v2/evidence/ink-props");
mkdirSync(report,{recursive:true});
const browser=await launchGameBrowser();
try{
 const page=await browser.newPage({viewport:{width:1250,height:890},deviceScaleFactor:1.5});
 const errors=[];page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error')console.error('BROWSER:',m.text())});
 await page.goto(host+'/art/ink-props-gallery.html',{timeout:120000,waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.documentElement.dataset.ready || document.documentElement.dataset.error,null,{timeout:120000});
 const result=await page.evaluate(()=>({ready:document.documentElement.dataset.ready,error:document.documentElement.dataset.error,images:document.querySelectorAll("article img").length,resultSHA256:document.documentElement.dataset.artHash,docHeight:document.body.scrollHeight}));
 console.log('gallery',result);
 if(result.error||result.images!==12)throw Error(JSON.stringify(result));
 await page.locator("main").screenshot({path:report+'/props-before-after.png'});
 await page.close();
 const game=await browser.newPage({viewport:{width:960,height:600},deviceScaleFactor:1});
 const errs=[];game.on('pageerror',e=>errs.push(String(e)));
 const epoch=new Date("2027-01-01T00:00:00Z");await game.clock.install({time:epoch});await game.clock.pauseAt(new Date(+epoch+1000));
 await game.goto(host+'/',{waitUntil:'domcontentloaded',timeout:120000});await game.locator("#stage[data-ready=true]").waitFor({timeout:120000});
 await game.locator("#enter").click({force:true});await game.clock.runFor(120);
 const captures=[];
 for(const [i,id] of ['sword','spear','whip','bow'].entries()){
   await game.keyboard.press('Digit'+(i+1));await game.clock.runFor(140);
   const row=await game.evaluate(id=>{
     const s=window.__yicunScene;
     const who=(x)=>s.transformNodes.find(n=>n.name==='traveller/'+x);
     const active=['sword','spear','whip','bow'].filter(n=>who(n)?.isEnabled());
     const n=who(id),h=who(id==='bow'?'weapon_socket_l':'weapon_socket_r');
     h.computeWorldMatrix(true);n.computeWorldMatrix(true);
     const a=n.getAbsolutePosition(),b=h.getAbsolutePosition();
     const colors=n.getChildMeshes().filter(m=>m.isEnabled()&&m.isVerticesDataPresent("color")).length;
     const originalString=n.getChildMeshes().find(m=>m.name.endsWith('/bow_string'))?.isEnabled()??null;
     const liveString=n.getChildMeshes().filter(m=>(m.name==='bow-string-a'||m.name==='bow-string-b')&&m.isEnabled()).length;
     return {id,active,socket:h.name,rootToHand:Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z),visibleVertexPaintMeshes:colors,originalString,liveString};
   },id);
   if(row.active.join(',')!==id||row.rootToHand>1e-5||!row.visibleVertexPaintMeshes||(id==='bow'&&(row.originalString!==false||row.liveString!==2)))throw Error(JSON.stringify(row));
   console.log('game',row);captures.push(row);
   await game.screenshot({path:report+'/hand-'+id+'.png'});
 }
 const stats={engine:'Babylon.js 8.26.0',browser:browser.version(),renderer:'Chromium SwiftShader (not device GPU)',gallery:result,
   build:'development game build at supplied URL; four real input selections Digit1..4',socketCheck:'distance of selected visual root to the active hand anchor in world space; one idle/ready sample per prop',game:captures,pageErrors:[...errors,...errs]};
 writeFileSync(report+'/props-browser.json',JSON.stringify(stats,null,2));
 if(errors.length||errs.length)throw Error(JSON.stringify([...errors,...errs]));
} finally{await browser.close()}
