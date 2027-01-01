// No public or private account required: this starts a local Vite preview and reads the existing DEV-only __yicunScene hook.
// Measures runtime Babylon world bounds (with the GLB root conversion applied), not JSON accessor bounds.
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {launchGameBrowser} from '../scripts/browser-support.mjs';
import {yard,obstacles} from '../src/engine/yard.ts';
import {createServer} from 'vite';
const serve=await createServer({server:{host:'127.0.0.1',port:0},logLevel:'warn'});
await serve.listen();
const url='http://127.0.0.1:'+serve.httpServer.address().port+'/';
const report=process.argv[2];
const browser=await launchGameBrowser();
try{
  const p=await browser.newPage({viewport:{width:900,height:570},deviceScaleFactor:1,reducedMotion:'reduce'});
  const errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.goto(url,{waitUntil:'domcontentloaded',timeout:150000});
  await p.waitForFunction(()=>document.querySelector('#stage')?.dataset.ready==='true' && !!window.__yicunScene,null,{timeout:150000});
  const baseline=await p.evaluate(() => {
    const s=window.__yicunScene;
    const marks=s.getMeshByName('yard-pavement').getVerticesData('normal');
    if(!marks || Array.from(marks).some((v,i)=>i%3===1 && v<.999))throw Error('Misoriented horizontal ground marks');
    const records={};
    for(const id of ['courtyard','portico-west','portico-east','low-wall','portico-beam','roof-ridge','tiled_eave-batch']){
      const m=s.getMeshByName(id);if(!m)throw Error(id);m.computeWorldMatrix(true);
      const box=m.getBoundingInfo().boundingBox;
      records[id]=[...box.minimumWorld.asArray(),...box.maximumWorld.asArray()].map(x=>Math.round(x*1e5)/1e5);
    }return records;
  });
  const expected={courtyard:[yard.minX,-.17,yard.minZ,yard.maxX,0,yard.maxZ]};
  for(const o of obstacles)expected[o.id]=[o.x-o.width/2,0,o.z-o.depth/2,o.x+o.width/2,o.height,o.z+o.depth/2];
  Object.assign(expected,{'portico-beam':[-2.825,2.77,3.57,2.825,3.05,4.23],'roof-ridge':[-3.13,3.445,3.8,3.13,3.615,4.0],'tiled_eave-batch':[-3.13,3.1035,2.88,3.13,3.5325,4.92]});
  for(const [name,a] of Object.entries(expected))assert(a.every((v,i)=>Math.abs(v-baseline[name][i])<.006),'world AABB: '+name);
  const snapshots=[];
  for(const id of ['station','bridge-snow','mountain-road','station','mountain-road','bridge-snow','station']){
    await p.selectOption('#backdrop',id);
    await p.waitForFunction(id=>!!window.__yicunScene.getMeshByName('render-only-'+id),id);
    const stats=await p.evaluate(id=>{
      const s=window.__yicunScene,m=s.getMeshByName('render-only-'+id);m.computeWorldMatrix(true);const a=m.getBoundingInfo().boundingBox;
      const coords=m.getVerticesData('position');let raisedInCourt=0;
      for (let i=0;i<coords.length;i+=3)if(Math.abs(coords[i])<9 && Math.abs(coords[i+2])<6.2 && coords[i+1]>.007)raisedInCourt++;
      return {theme:id,raisedInCourt,triangles:m.getTotalIndices()/3,vertices:m.getTotalVertices(),pickable:m.isPickable,collidable:m.checkCollisions,
        batchCount:s.meshes.filter(n=>n.name.startsWith('render-only-')).length,matCount:s.materials.filter(n=>n.name.startsWith('landscape-pigment-')).length,
        footprintMin:a.minimumWorld.asArray(),footprintMax:a.maximumWorld.asArray()};
    },id);
    assert.equal(stats.raisedInCourt,0);assert(!stats.pickable && !stats.collidable);assert.equal(stats.batchCount,1);assert.equal(stats.matCount,1);
    assert(stats.triangles>300 && stats.triangles<12000);
    snapshots.push(stats);
  }
  // Inspect actual flag/landmark layout; empty centerline through an uphill stage must stay open.
  const trail=await p.evaluate(()=>{
    const s=window.__yicunScene,root=s.getTransformNodeByName('mountain-trail');
    const children=root.getChildMeshes(), figs=[...Array(5)].map((_,i)=>{
      const pole=s.getMeshByName('stage-pole-'+(i+1)),flag=s.getMeshByName('stage-flag-'+(i+1));return Math.hypot(pole.position.x-flag.position.x,pole.position.z-flag.position.z);
    });
    const groups=children.filter(n=>n.name.startsWith('trail-wayside-carving-'));
    return {crossingPads:children.filter(n=>n.name.startsWith('stage-pad-')).length,flagCentreToPole:figs, waysideBatches:groups.length,
      waysideTriangles:groups.reduce((a,n)=>a+n.getTotalIndices()/3,0),artPickable:groups.some(n=>n.isPickable),otherTriangleCount:children.find(n=>n.name==='trail-distant-folds')?.getTotalIndices()/3};
  });
  assert.equal(trail.crossingPads,0);assert.equal(trail.waysideBatches,5);assert(trail.waysideTriangles<16000);assert.equal(trail.artPickable,false);
  assert(trail.flagCentreToPole.every(d=>Math.abs(d-.67)<.01));
  await p.selectOption('#challenge','campaign');
  const groundTrace=await p.evaluate(()=>new Promise((resolve,reject)=>{
    const s=window.__yicunScene,hero=s.getTransformNodeByName('trail-hero'), road=s.getMeshByName('trail-road');
    const pos=road.getVerticesData('position'),ind=road.getIndices(),values=[];
    const timer=setTimeout(()=>{s.onAfterRenderObservable.remove(obs);reject(Error('Too few walking frames'));},18000);
    function ground(x,z){
      for(let k=0;k<ind.length;k+=3){
        const a=ind[k]*3,b=ind[k+1]*3,c=ind[k+2]*3;
        const den=(pos[b+2]-pos[c+2])*(pos[a]-pos[c])+(pos[c]-pos[b])*(pos[a+2]-pos[c+2]);if(Math.abs(den)<1e-7)continue;
        const u=((pos[b+2]-pos[c+2])*(x-pos[c])+(pos[c]-pos[b])*(z-pos[c+2]))/den;
        const v=((pos[c+2]-pos[a+2])*(x-pos[c])+(pos[a]-pos[c])*(z-pos[c+2]))/den,w=1-u-v;
        if(Math.min(u,v,w)>-.0001)return u*pos[a+1]+v*pos[b+1]+w*pos[c+1];
      }
      return undefined;
    }
    const obs=s.onAfterRenderObservable.add(()=>{
      if(s.activeCamera.name!=='trail-camera')return;
      const h=ground(hero.position.x,hero.position.z);if(h===undefined)return;
      values.push([hero.position.y,h]);if(values.length<14)return;
      clearTimeout(timer);s.onAfterRenderObservable.remove(obs);
      resolve({frames:values.length,rootElevationRange:[values[0][0],values.at(-1)[0]],
        maxRootToRoadMetres:Math.max(...values.map(([y,h])=>Math.abs(y-h)))});
    });
    document.querySelector('#enter').click();
  }));
  assert(groundTrace.maxRootToRoadMetres<.025,'Walking root left visible ground: '+JSON.stringify(groundTrace));
  assert.deepEqual(errors,[]);
  const r={browser:browser.version(),basis:'current Babylon world matrices; live Vite preview',bounds:baseline,snapshots,trail,groundTrace,errors};
  if(report)writeFileSync(report,JSON.stringify(r,null,2)+'\n');console.log(JSON.stringify(r,null,2));
}finally{await browser.close();await serve.close();}
