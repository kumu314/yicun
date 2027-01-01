import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { InkBatch, inkPigment, pineInk, crag, grassClump, rootWash } from "./ink-landscape.ts";
import { CreateRibbon } from "@babylonjs/core/Meshes/Builders/ribbonBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import type { Scene } from "@babylonjs/core/scene";
import { mountFigure } from "./artwork.ts";
import type { CampaignStage } from "../engine/campaign.ts";

// Procedural mountain trail from foothill (y=0) to the bandit chief (y=17).
// Pure geometry: no new GLB, no engine changes; combat stays a flat XZ plane.
// The trail is offset far along +Z so the two worlds never share a camera frustum;
// switching worlds is then just an activeCamera swap, without touching battle nodes.
const Z_OFFSET = 120;
const WAYPOINTS = [
  new Vector3(0, 0.25, -17),
  new Vector3(-1.6, 1.7, -11),
  new Vector3(2.3, 3.5, -6.5),
  new Vector3(3.0, 5.4, -1.5),
  new Vector3(-1.4, 7.2, 3.5),
  new Vector3(-3.1, 9.2, 8),
  new Vector3(0.8, 11.0, 12.5),
  new Vector3(3.3, 12.9, 17),
  new Vector3(1.0, 14.9, 21.5),
  new Vector3(0, 17.0, 26),
].map((p) => p.add(new Vector3(0, 0, Z_OFFSET)));
const STAGE_WAYPOINTS = [1, 3, 5, 7, 9];
const SUBDIV = 10;
const ROAD_HALF_WIDTH = 1.35;
const PINE_STRIDE = 9;

function catmull(p0: Vector3, p1: Vector3, p2: Vector3, p3: Vector3, t: number) {
  const t2 = t * t;
  const t3 = t2 * t;
  const axis = (a: number, b: number, c: number, d: number) =>
    0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
  return new Vector3(axis(p0.x, p1.x, p2.x, p3.x), axis(p0.y, p1.y, p2.y, p3.y), axis(p0.z, p1.z, p2.z, p3.z));
}

function sampleTrail() {
  const out: Vector3[] = [];
  for (let i = 0; i < WAYPOINTS.length - 1; i++) {
    const p0 = WAYPOINTS[Math.max(0, i - 1)];
    const p1 = WAYPOINTS[i];
    const p2 = WAYPOINTS[i + 1];
    const p3 = WAYPOINTS[Math.min(WAYPOINTS.length - 1, i + 2)];
    for (let j = 0; j < SUBDIV; j++) out.push(catmull(p0, p1, p2, p3, j / SUBDIV));
  }
  out.push(WAYPOINTS[WAYPOINTS.length - 1].clone());
  return out;
}

export function makeTrail(scene: Scene, figures: AssetContainer, stages: readonly CampaignStage[]) {
  const root = new TransformNode("mountain-trail", scene);
  const samples = sampleTrail();
  const stageIndex = (stage: number) => STAGE_WAYPOINTS[stage] * SUBDIV;

  // emissive 兜底：ribbon 的法线方向由顶点顺序决定，背面受光为负会渲染成纯黑。
  // 给每个材质加一点自发光，任何朝向都能读出本色，同时保留漫反射的明暗层次。
  // glow 从 0.32 收到 0.18：0.32 时自发光盖过漫反射，松树和岩块全被拉平成色块。
  function mat(name: string, hex: string, alpha = 1, glow = 0.18) {
    const m = new StandardMaterial(name, scene);
    const c = Color3.FromHexString(hex);
    m.diffuseColor = c;
    m.emissiveColor = c.scale(glow);
    m.specularColor = Color3.Black();
    m.alpha = alpha;
    m.backFaceCulling = false;
    return m;
  }
  // 路面与路肩走「无光照」：山路是低多边形色块造型，交给光照只有两种坏结果——
  // 朝上的路面被天光 + 日光叠到 1.9 倍、过曝成一片白板；背光的坡面塌成纯黑。
  // 固定本色 + 明度分层（路亮、肩暗、岩更暗），配合雾就能读出远近与厚度。
  function flatMat(name: string, hex: string) {
    const m = new StandardMaterial(name, scene);
    m.disableLighting = true;
    m.emissiveColor = Color3.FromHexString(hex);
    m.specularColor = Color3.Black();
    m.backFaceCulling = false;
    return m;
  }
  const soil = flatMat("trail-soil", "#BCB29B");
  const shoulderMat = flatMat("trail-shoulder", "#9E9983");
  const flankMat = flatMat("trail-flank", "#85907B");
  const pineTrunk = mat("trail-trunk", "#4E3E2D");
  const banner = mat("trail-banner", "#A64334");

  function tangentAt(index: number) {
    const a = samples[Math.max(0, index - 1)];
    const b = samples[Math.min(samples.length - 1, index + 1)];
    return b.subtract(a).normalize();
  }
  function sideAt(index: number) {
    return Vector3.Cross(tangentAt(index), Vector3.Up()).normalize();
  }

  // 路面 + 两侧窄路肩。原先还做了「下切崖壁」和「上翻山脊」两条 2.4 米宽的带子，
  // 但山路本身在 5 米内横摆 ±3 米，外扩出去的法线会互相穿越，几何自交成
  // 一大片翻卷的三角面——实机截图里那块占半屏的黑色楔形就是它。
  // 现在只留 0.6 米宽、0.35 米深的路肩当厚度，山壁改用路旁岩块表现。
  //
  // 另外往前多铺 5 米「引导段」：相机在主角后 6 米，路面若正好从脚下开始，
  // 画面下缘会露出一块空底，山脚看起来像悬空起步。
  const APRON = 10;
  const path: Vector3[] = [];
  {
    const t0 = tangentAt(0);
    for (let k = APRON; k >= 1; k--) {
      path.push(samples[0].subtract(t0.scale(k * 0.5)).add(new Vector3(0, -k * 0.04, 0)));
    }
    path.push(...samples);
  }
  const sideFor = (i: number) => sideAt(Math.min(samples.length - 1, Math.max(0, i - APRON)));
  const left: Vector3[] = [], right: Vector3[] = [];
  const shoulderL: Vector3[] = [], shoulderR: Vector3[] = [];
  for (let i = 0; i < path.length; i++) {
    const side = sideFor(i).scale(ROAD_HALF_WIDTH);
    // tangent × up points toward world -X here. Keep shoulders outside their own verge.
    const l = path[i].add(side);
    const r = path[i].subtract(side);
    left.push(l); right.push(r);
    shoulderL.push(l.add(side.scale(0.42)).add(new Vector3(0, -0.35, 0)));
    shoulderR.push(r.subtract(side.scale(0.42)).add(new Vector3(0, -0.35, 0)));
  }
  const ribbons: [string, Vector3[][], StandardMaterial][] = [
    ["trail-road", [left, right], soil],
    ["trail-shoulder-l", [left, shoulderL], shoulderMat],
    ["trail-shoulder-r", [right, shoulderR], shoulderMat],
  ];

  // 山体侧坡。这是第三版才想清楚的地方：
  // 用「局部法线」往外扩一定会翻卷——路在 5 米内横摆 ±3 米，左右法线互相穿越，
  // 面片自交成一大片三角面。改成「固定世界 X 方向」外扩就永远单调，不可能自交。
  // 侧坡从路肩外沿一路降到 ±20 米、下沉 8.5 米，山脚不再是一块悬空的布。
  // 侧坡要够宽。40 米时坡的外沿在画面左上露出一条硬边的亮楔形（天空），
  // 80 米仍然看得见；拉到 240 米之后外沿彻底出画，且远超雾的终点（150 米），
  // 坡地自己就淡进雾里，和天空接得上。
  const FLANK_OUT = 240;
  const FLANK_DROP = 60;
  const flankL: Vector3[] = [], flankR: Vector3[] = [];
  for (const p of path) {
    flankL.push(p.add(new Vector3(-FLANK_OUT, -FLANK_DROP, 0)));
    flankR.push(p.add(new Vector3(FLANK_OUT, -FLANK_DROP, 0)));
  }
  ribbons.push(["trail-flank-l", [shoulderL, flankL], flankMat]);
  ribbons.push(["trail-flank-r", [shoulderR, flankR], flankMat]);

  for (const [name, paths, finish] of ribbons) {
    // sideOrientation 2 = DOUBLESIDE：正面背面都生成正确法线，避免单面朝向导致整条路发黑。
    const mesh = CreateRibbon(name, { pathArray: paths, sideOrientation: 2 }, scene);
    mesh.parent = root;
    mesh.material = finish;
    mesh.isPickable = false;
  }

  // Sample the same triangulated flank we actually draw (local normal offsets change Z near bends).
  // This avoids hovering trees and buried boulders. Never used by movement/AI.
  const surfaceY = (x: number, z: number, fallback: number) => {
    function sampleTri(a:Vector3,b:Vector3,c:Vector3) {
      const den=(b.z-c.z)*(a.x-c.x)+(c.x-b.x)*(a.z-c.z);
      if(Math.abs(den)<1e-8)return undefined;
      const u=((b.z-c.z)*(x-c.x)+(c.x-b.x)*(z-c.z))/den;
      const v=((c.z-a.z)*(x-c.x)+(a.x-c.x)*(z-c.z))/den,w=1-u-v;
      return Math.min(u,v,w)<-.00001?undefined:u*a.y+v*b.y+w*c.y;
    }
    for(const [inner,outer] of [[shoulderL,flankL],[shoulderR,flankR],[left,right]])for(let i=0;i<inner.length-1;i++) {
      const h=sampleTri(inner[i],outer[i],inner[i+1])??sampleTri(inner[i+1],outer[i],outer[i+1]);
      if(h!==undefined)return h;
    }
    return fallback;
  };
  const pigment=inkPigment(scene,"trail-carved-pigment"), strips=Array.from({length:5},()=>new InkBatch());
  const strip=(index:number)=>strips[Math.min(4,Math.floor(index/20))];
  const nearStage = (i: number) => STAGE_WAYPOINTS.some(w=>Math.abs(w*SUBDIV-i)<4);
  for(let i=3;i<samples.length-3;i+=3)for(const sign of [-1,1]){
    const phase=((i*37+(sign>0?5:0))%13)/13;
    if(phase<.26 || nearStage(i))continue;
    const p=samples[i],lateral=ROAD_HALF_WIDTH+1.07+phase*1.16;
    const x=p.x+lateral*sign, z=p.z+.2*sign,y=surfaceY(x,z,p.y-.44);
    rootWash(strip(i),x,z,.62,.45,(xx,zz)=>surfaceY(xx,zz,y),i*29);
    crag(strip(i),x,y-.11,z,.40+phase*.43,.41+phase*.28,.29+phase*.37,sign===1?0x7f8973:0x87917d,Math.round(i*41+sign));
    grassClump(strip(i),x+sign*.27,y,z+.21,.94,i*37);
  }
  // Broken streaks of exposed mineral along one shoulder, never a transverse step or obstacle.
  for(let i=4;i<samples.length-2;i+=4){
    if (nearStage(i))continue;
    const p=samples[i],q=samples[i+1],s=sideAt(i),t=sideAt(i+1),a=i%8?.71:-.83;
    const v=(p:Vector3,s:Vector3,k:number,h:number):[number,number,number]=>[p.x+s.x*k,p.y+h,p.z+s.z*k];
    strip(i).face([v(p,s,a,.007),v(q,t,a+.07,.007),v(q,t,a+.29,.007),v(p,s,a+.18,.007)],0xb7ac92);
  }
  // Four original folded karst shoulders behind the trail; no cone tips or vertical billboard seams.
  const distant=new InkBatch();
  for(const [x,z,w,h,d,seed] of [[-23,191,23,30,16,42],[15,199,24,34,19,73],[-49,180,23,26,15,7],[47,202,30,39,22,138],[1,234,32,40,24,98]])
    crag(distant,x,-1,z,w,h,d,seed%2?0x8fa49a:0x82978e,seed);
  distant.finish(scene,root,pigment,"trail-distant-folds");

  // 天空穹顶：战斗世界共用 scene.clearColor（浅灰绿），山路一带没有背景层次，
  // 远看就是一块灰板。这里给山路世界单独罩一个渐变穹顶——它挂在 root 下，
  // 战斗世界看不见；直径 700 米，永远在所有山体之后，不需要关深度写入。
  const skyTex = new DynamicTexture("trail-sky", { width: 4, height: 256 }, scene, false);
  {
    const sctx = skyTex.getContext();
    const grad = sctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, "#8FA7AC");
    grad.addColorStop(0.45, "#BDCCC6");
    grad.addColorStop(1, "#EFE7D2");
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 4, 256);
    skyTex.update();
  }
  const skyMat = new StandardMaterial("trail-sky-mat", scene);
  skyMat.disableLighting = true;
  skyMat.emissiveTexture = skyTex;
  skyMat.backFaceCulling = false;
  skyMat.fogEnabled = false;
  const sky = CreateSphere("trail-sky", { diameter: 700, segments: 12 }, scene);
  sky.position.set(0, 20, Z_OFFSET + 20);
  sky.parent = root;
  sky.material = skyMat;
  sky.isPickable = false;

  // Sparse near pines are taller and more branched; distant plantings simplify to three crowns.
  for(let i=4;i<samples.length-3;i+=PINE_STRIDE)for(const sign of [-1,1]){
    const p=samples[i],lat=4.9+((i+sign*2)%4)*.85,x=p.x+lat*sign,z=p.z+.41*sign;
    rootWash(strip(i),x,z,.78,.64,(xx,zz)=>surfaceY(xx,zz,p.y-.9),i*23+sign);
    pineInk(strip(i),x,surfaceY(x,z,p.y-.9)-.05,z,2.6+((i*7+sign)%5)*.21,79+i*31+sign);
  }
  for(let i=3;i<samples.length-3;i+=10)for(const sign of [-1,1]){
    const p=samples[i],lat=11.3+(i*3%6)*1.23,x=p.x+lat*sign,z=p.z+(i%3)*.33;
    pineInk(strip(i),x,surfaceY(x,z,p.y-3.3)-.05,z,2.9+(i%4)*.29,i*23+sign+109,true);
  }
  // Wayfinding markers stand off the path: a horizontal stage disc was formerly intersecting the
  // ascending path and hiding the walker's lower body on approach. No geometry crosses the hero line.
  const flags: { mesh: ReturnType<typeof CreatePlane>; base: number }[] = [];
  stages.forEach((_stage, k) => {
    const point = samples[stageIndex(k)];
    const side = sideAt(stageIndex(k)).scale(2.35);
    const px=point.x+side.x,pz=point.z+side.z,py=surfaceY(px,pz,point.y-.30);
    const tray=strip(stageIndex(k));
    crag(tray,px,py-.09,pz,.44,.42,.34,0x868b77,401+k*25);
    crag(tray,px+.09,py+.18,pz-.02,.30,.23,.20,0x949983,509+k*41);
    const pole = CreateCylinder("stage-pole-" + (k + 1), { height: 2.75, diameter: 0.085, tessellation: 6 }, scene);
    pole.position.set(px,py+1.375,pz);
    pole.parent = root; pole.material = pineTrunk; pole.isPickable = false;
    const texture = new DynamicTexture("stage-label-" + (k + 1), { width: 512, height: 256 }, scene, false);
    const ctx = texture.getContext();
    // Draw a notched, hemmed cloth standard, not a floating rectangular HUD label.
    ctx.clearRect(0,0,512,256);ctx.fillStyle="#93503F";ctx.beginPath();ctx.moveTo(0,5);
    ctx.lineTo(490,17);ctx.lineTo(453,120);ctx.lineTo(500,234);ctx.lineTo(0,247);ctx.closePath();ctx.fill();
    ctx.strokeStyle="#B88960";ctx.lineWidth=5;ctx.beginPath();ctx.moveTo(11,21);ctx.lineTo(465,32);ctx.stroke();
    ctx.fillStyle="#F0E3C8";ctx.font="bold 83px sans-serif";
    const label="第 "+(k+1)+" 关";ctx.fillText(label,230-ctx.measureText(label).width/2,160);
    texture.hasAlpha=true;texture.update();
    const labelMat = new StandardMaterial("stage-label-mat-" + (k + 1), scene);
    labelMat.diffuseTexture=texture;labelMat.emissiveTexture=texture;labelMat.useAlphaFromDiffuseTexture=true;
    labelMat.specularColor=Color3.Black();labelMat.backFaceCulling=false;
    const flag = CreatePlane("stage-flag-" + (k + 1), { width: 1.38, height: 0.69 }, scene);
    const n = side.normalizeToNew();
    flag.position.set(px-.67*n.x,py+2.32,pz-.67*n.z);
    flag.rotation.y=Math.atan2(n.z,-n.x);
    flag.parent=root;flag.material=labelMat;flag.isPickable=false;
    flags.push({ mesh: flag, base: flag.position.y });
  });

  strips.forEach((b,i)=>b.finish(scene,root,pigment,"trail-wayside-carving-"+i));

  // Gate before the final stage: a red bandit stronghold entrance.
  const gateIndex = stageIndex(4) - 12;
  const gatePoint = samples[gateIndex];
  const gateSide = sideAt(gateIndex).scale(2.5);
  for (const sign of [-1, 1]) {
    const pillar = CreateCylinder("gate-pillar", { height: 4.4, diameter: 0.34, tessellation: 8 }, scene);
    pillar.position.set(gatePoint.x + gateSide.x * sign, gatePoint.y + 2.2, gatePoint.z + gateSide.z * sign);
    pillar.parent = root;
    pillar.material = banner;
    pillar.isPickable = false;
  }
  const beam = CreateBox("gate-beam", { width: 5.6, height: 0.42, depth: 0.42 }, scene);
  beam.position.set(gatePoint.x, gatePoint.y + 4.2, gatePoint.z);
  beam.rotation.y = Math.atan2(gateSide.z, -gateSide.x);
  beam.parent = root;
  beam.material = banner;
  beam.isPickable = false;
  const plaqueTex = new DynamicTexture("gate-plaque", { width: 512, height: 160 }, scene, false);
  const pctx = plaqueTex.getContext();
  pctx.fillStyle = "#7A2E22";
  pctx.fillRect(0, 0, 512, 160);
  pctx.fillStyle = "#E5C86A";
  pctx.font = "bold 96px sans-serif";
  pctx.fillText("黑风寨", 166, 88);
  plaqueTex.update();
  const plaqueMat = new StandardMaterial("gate-plaque-mat", scene);
  plaqueMat.diffuseTexture = plaqueTex;
  plaqueMat.emissiveTexture = plaqueTex;
  plaqueMat.backFaceCulling = false;
  const plaque = CreatePlane("gate-plaque", { width: 2.6, height: 0.8 }, scene);
  plaque.position.set(gatePoint.x, gatePoint.y + 3.65, gatePoint.z);
  plaque.rotation.y = Math.atan2(gateSide.z, -gateSide.x);
  plaque.parent = root;
  plaque.material = plaqueMat;
  plaque.isPickable = false;

  // 云雾：用球体拼的「云」在实机里是一块边缘锐利的灰椭圆，像贴了个飞碟在画面上。
  // 空气感交给线性雾和天空渐变就够，这里整段删掉。

  // Hero uses the shipped rig: idle upper body + step gait on legs.
  const heroRoot = new TransformNode("trail-hero", scene);
  heroRoot.parent = root;
  const hero = mountFigure(figures, "trail-hero", heroRoot);
  // 接地影：战斗世界的角色脚下都有一片压扁的球当接触阴影，山路这边原先没有，
  // 实机截图里人像是飘在路面上。这里补一片跟着 heroRoot 走的暗斑。
  const shadowMat = new StandardMaterial("trail-hero-shadow", scene);
  shadowMat.disableLighting = true;
  shadowMat.emissiveColor = Color3.Black();
  shadowMat.alpha = 0.32;
  const heroShadow = CreateSphere("trail-hero-shadow", { segments: 10, diameter: 1 }, scene);
  heroShadow.scaling.set(0.8, 0.016, 0.52);
  heroShadow.position.y = 0.016;
  heroShadow.material = shadowMat;
  heroShadow.parent = heroRoot;
  heroShadow.isPickable = false;

  const camera = new FreeCamera("trail-camera", new Vector3(0, 4, Z_OFFSET - 22), scene);
  camera.minZ = 0.08;
  camera.fov = 0.85;
  const lookAt = new Vector3();

  type Walk = { from: number; to: number; t: number; gait: number; duration: number; onArrive: () => void };
  let walk: Walk | null = null;
  let clock = 0;

  function placeHero(index: number) {
    const i = Math.max(0, Math.min(samples.length - 1, index));
    const p = samples[i];
    const t = tangentAt(i);
    heroRoot.position.set(p.x, p.y, p.z);
    heroRoot.rotation.y = Math.atan2(t.x, t.z);
    heroShadow.rotation.x = -Math.atan2(t.y, Math.hypot(t.x,t.z));
    // 跟随机位：后 6 米、上 3 米、视线落在前方 2 米、离地 0.85 米。
    // 3.8 米太近——路面在画面上被放大成一整块白板，人物下摆还会被底部题签挡住。
    camera.position.set(p.x - t.x * 6.0, p.y + 3.0, p.z - t.z * 6.0);
    lookAt.set(p.x + t.x * 2.0, p.y + 0.85, p.z + t.z * 2.0);
    camera.setTarget(lookAt);
  }
  placeHero(stageIndex(0));

  // 预编译着色器。山路世界第一次被启用时，这批材质要现场编译；编译没完成的网格
  // Babylon 会整帧跳过——软渲染下这个窗口有几百毫秒，实机截图里山脚第一帧
  // 「只剩几块石头浮在空中、路面和树全没了」就是这个。趁玩家还在准备面板，
  // 先把每个材质对着一个网格编译掉，行走段一开始就是完整画面。
  {
    const seen = new Set<unknown>();
    for (const mesh of root.getChildMeshes()) {
      const finish = mesh.material;
      if (!finish || seen.has(finish)) continue;
      seen.add(finish);
      finish.forceCompilation(mesh);
    }
  }

  return {
    scene,
    root,
    camera,
    stageIndex,
    show() { root.setEnabled(true); },
    hide() { root.setEnabled(false); },
    standAt(stage: number) {
      placeHero(stageIndex(Math.max(0, Math.min(stages.length - 1, stage))));
    },
    standAtFoot() { placeHero(0); },
    beginWalk(from: number, to: number, onArrive: () => void) {
      const a = from < 0 ? 0 : stageIndex(from);
      const b = stageIndex(to);
      const distance = Vector3.Distance(samples[a], samples[b]);
      walk = { from: a, to: b, t: 0, gait: 0, duration: Math.max(1600, distance * 260), onArrive };
      placeHero(a);
      root.setEnabled(true);
    },
    walking() { return !!walk; },
    skip() {
      if (!walk) return;
      const done = walk.onArrive;
      const target = walk.to;
      walk = null;
      placeHero(target);
      done();
    },
    update(dtMs: number) {
      clock += dtMs;
      for (const [i, f] of flags.entries()) f.mesh.position.y = f.base + Math.sin(clock / 620 + i) * 0.06;
      if (!walk) return false;
      walk.t = Math.min(1, walk.t + dtMs / walk.duration);
      const at = walk.from + (walk.to - walk.from) * walk.t;
      const i0 = Math.floor(at);
      const i1 = Math.min(samples.length - 1, i0 + 1);
      const p = Vector3.Lerp(samples[i0], samples[i1], at - i0);
      const t = tangentAt(i0);
      heroRoot.position.set(p.x, p.y, p.z);
      heroRoot.rotation.y = Math.atan2(t.x, t.z);
    heroShadow.rotation.x = -Math.atan2(t.y, Math.hypot(t.x,t.z));
      walk.gait += dtMs / 520;
      hero.animate("idle", (clock % 3600) / 3600, walk.gait % 1);
      const want = new Vector3(p.x - t.x * 6.0, p.y + 3.0, p.z - t.z * 6.0);
      Vector3.LerpToRef(camera.position, want, Math.min(1, dtMs / 220), camera.position);
      lookAt.set(p.x + t.x * 2.0, p.y + 0.85, p.z + t.z * 2.0);
      camera.setTarget(lookAt);
      if (walk.t >= 1) {
        const done = walk.onArrive;
        walk = null;
        done();
      }
      return true;
    },
    progress() {
      return { elevation: heroRoot.position.y, ratio: walk ? walk.t : 0 };
    },
  };
}
