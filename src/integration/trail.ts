import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { CreatePolyhedron } from "@babylonjs/core/Meshes/Builders/polyhedronBuilder";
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
const PINE_STRIDE = 5;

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
  const soil = flatMat("trail-soil", "#C2B190");
  const shoulderMat = flatMat("trail-shoulder", "#9C9578");
  const flankMat = flatMat("trail-flank", "#727D66");
  const pineTrunk = mat("trail-trunk", "#4E3E2D");
  const pineLeaf = mat("trail-leaf", "#3B6152");
  const stone = flatMat("trail-stone", "#A89E80");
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
    const l = path[i].subtract(side);
    const r = path[i].add(side);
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
  const flankY = (p: Vector3, lateral: number) =>
    p.y - Math.max(0, lateral - ROAD_HALF_WIDTH) * (FLANK_DROP / (FLANK_OUT - ROAD_HALF_WIDTH));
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

  // 路旁岩块：低多边形六棱柱，确定性抖动出高低错落，拼出被凿开的山壁轮廓。
  // 用确定性伪随机而不是 Math.random，否则每次截图的山都不一样，没法比对改动。
  // 岩块：受光材质 + 十二面体。三条都是实机踩出来的：
  // ① 圆柱的平顶 + 直筒身读成一只只倒扣的水桶，换成十二面体 + 非等比缩放 + 三轴旋转才有棱角；
  // ② 顶面朝天吃 1.89 倍光，纯用 diffuse 调色怎么调都偏白——改成 diffuse 压暗、
  //    emissive 单独给中调，暗面才不塌成纯黑多边形、亮面也不糊成一片白；
  // ③ 尺寸控制在 1 米上下，再大就成了挡镜头的巨石阵。
  function rockMat(name: string, base: string, lift: string) {
    const m = new StandardMaterial(name, scene);
    m.diffuseColor = Color3.FromHexString(base);
    m.emissiveColor = Color3.FromHexString(lift);
    m.specularColor = Color3.Black();
    m.backFaceCulling = false;
    return m;
  }
  const boulderMats = [
    rockMat("trail-boulder-a", "#23291F", "#2A3025"),
    rockMat("trail-boulder-b", "#1E241C", "#262C22"),
    rockMat("trail-boulder-c", "#28301F", "#303722"),
  ];
  const nearStage = (i: number) => STAGE_WAYPOINTS.some((w) => Math.abs(w * SUBDIV - i) < 5);
  for (let i = 3; i < samples.length - 3; i += 3) {
    if (nearStage(i)) continue;
    for (const sign of [-1, 1]) {
      const wob = ((i * 37 + (sign > 0 ? 5 : 0)) % 13) / 13;
      if (wob < 0.42) continue;
      // 矮而宽、半埋进侧坡，并且用十二面体而不是圆柱：圆柱的平顶 + 直筒身
      // 在实机里读成一只只倒扣的水桶。十二面体加非等比缩放 + 三轴随机旋转，
      // 才有石头的棱角。
      const lateral = ROAD_HALF_WIDTH + 0.7 + wob * 1.1;
      const size = 0.3 + wob * 0.24;
      const block = CreatePolyhedron("trail-boulder", { type: 2, size }, scene);
      block.scaling.set(1.15 + wob * 0.5, 0.62 + wob * 0.4, 0.95 + wob * 0.45);
      block.rotation.set(wob * 2.7, wob * 6.1, wob * 1.9);
      block.position.set(
        samples[i].x + lateral * sign, flankY(samples[i], lateral) + size * 0.34, samples[i].z,
      );
      block.parent = root;
      block.material = boulderMats[i % 3];
      block.isPickable = false;
    }
  }

  // 远山剪影。原先摆在 x=±24、z 比路还近的位置，直径 27 米、高 34 米，
  // 站在山脚往上一看整屏都是山体，路和树全被挡在后面——实机截图里的「一片灰白」就是它。
  // 第二版推到 ±60 米侧翼又整片跑出视野（水平半视角只有 39°）。
  // 现在摆在路正前方 70–130 米：既是「山还在上面」的指向，也正好落在视野中央。
  // 三档明度分层很关键：同色的几座锥体叠在一起会糊成一整块平墙，
  // 近处压暗、远处提亮，才读得出前后两道山脊。
  const peakMats = [
    mat("trail-peak-a", "#74827E"),
    mat("trail-peak-b", "#84918D"),
    mat("trail-peak-c", "#96A29D"),
  ];
  for (const [x, z, scale, tone] of [
    [-26, 186, 2.0, 0], [16, 208, 2.4, 1], [-58, 168, 1.8, 2], [54, 196, 2.1, 1], [4, 232, 2.6, 2],
  ] as const) {
    const peak = CreateCylinder("trail-peak", {
      diameterTop: 0, diameterBottom: 20 * scale, height: 25 * scale, tessellation: 9,
    }, scene);
    peak.position.set(x, 9 * scale, z);
    peak.parent = root;
    peak.material = peakMats[tone];
    peak.isPickable = false;
  }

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

  // 松树：种在侧坡上（y 由 flankY 算），站在路边看不到树根悬空。
  // 两排：近排 5–8 米贴着路，远排 13–20 米撑起纵深——侧坡加宽到 40 米后，
  // 只种一排的话远处就是一大片空绿。
  function plantPine(base: Vector3, scale: number) {
    const trunk = CreateCylinder("pine-trunk", { height: 1.7 * scale, diameter: 0.22 * scale, tessellation: 6 }, scene);
    trunk.position.set(base.x, base.y + 0.85 * scale, base.z);
    trunk.parent = root;
    trunk.material = pineTrunk;
    trunk.isPickable = false;
    for (let tier = 0; tier < 2; tier++) {
      const crown = CreateCylinder("pine-crown", {
        diameterTop: 0, diameterBottom: (2.0 - tier * 0.45) * scale,
        height: 1.9 * scale, tessellation: 7,
      }, scene);
      crown.position.set(base.x, base.y + (1.9 + tier * 0.9) * scale, base.z);
      crown.parent = root;
      crown.material = pineLeaf;
      crown.isPickable = false;
    }
  }
  for (let i = PINE_STRIDE; i < samples.length - 2; i += PINE_STRIDE) {
    for (const sign of [-1, 1]) {
      const lateral = 5.0 + ((i / PINE_STRIDE) % 4) * 0.9;
      const base = new Vector3(
        samples[i].x + lateral * sign, flankY(samples[i], lateral), samples[i].z,
      );
      plantPine(base, 0.8 + ((i / PINE_STRIDE) % 4) * 0.12);
    }
  }
  for (let i = 2; i < samples.length - 2; i += 4) {
    for (const sign of [-1, 1]) {
      const lateral = 13 + ((i * 3) % 7) * 1.1;
      const base = new Vector3(
        samples[i].x + lateral * sign, flankY(samples[i], lateral), samples[i].z + ((i * 5) % 3) - 1,
      );
      plantPine(base, 0.9 + ((i * 7) % 3) * 0.14);
    }
  }

  // 关卡平台与旗。平台收到 5 米：6.4 米时从 6 米外的机位看是一整块灰色圆盘，
  // 比路面宽出一倍多，像浮在山上的水泥坪。
  const flags: { mesh: ReturnType<typeof CreatePlane>; base: number }[] = [];
  stages.forEach((_stage, k) => {
    const point = samples[stageIndex(k)];
    const disc = CreateCylinder("stage-pad-" + (k + 1), { diameter: 5.0, height: 0.3, tessellation: 18 }, scene);
    disc.position.set(point.x, point.y - 0.15, point.z);
    disc.parent = root;
    disc.material = stone;
    disc.isPickable = false;
    const side = sideAt(stageIndex(k)).scale(2.4);
    const pole = CreateCylinder("stage-pole-" + (k + 1), { height: 3.2, diameter: 0.09, tessellation: 6 }, scene);
    pole.position.set(point.x + side.x, point.y + 1.6, point.z + side.z);
    pole.parent = root;
    pole.material = pineTrunk;
    pole.isPickable = false;
    const texture = new DynamicTexture("stage-label-" + (k + 1), { width: 512, height: 256 }, scene, false);
    const ctx = texture.getContext();
    ctx.fillStyle = "#A64334";
    ctx.fillRect(0, 0, 512, 256);
    ctx.fillStyle = "#F3EAD2";
    ctx.font = "bold 104px sans-serif";
    ctx.fillText("第 " + (k + 1) + " 关", 168, 138);
    texture.update();
    const labelMat = new StandardMaterial("stage-label-mat-" + (k + 1), scene);
    labelMat.diffuseTexture = texture;
    labelMat.emissiveTexture = texture;
    labelMat.backFaceCulling = false;
    const flag = CreatePlane("stage-flag-" + (k + 1), { width: 1.5, height: 0.75 }, scene);
    const n = side.normalize();
    flag.position.set(point.x + side.x - n.x, point.y + 2.35, point.z + side.z - n.z);
    flag.parent = root;
    flag.material = labelMat;
    flag.isPickable = false;
    flags.push({ mesh: flag, base: flag.position.y });
  });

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
  beam.rotation.y = Math.atan2(gateSide.x, gateSide.z);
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
  plaque.rotation.y = Math.atan2(gateSide.x, gateSide.z);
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
