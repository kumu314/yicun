// 山地模式的渲染层。
//
// 只做呈现：环境（天空/远山/地形/湖/植被/阴影/后处理）、建筑（山顶寨与据点）、
// 人物与兵器、跟随镜头。位置、碰撞、命中全部来自 terrain / physics / combat；
// 这里不重新解释规则。
//
// 模块分工：
//   - materials.ts   程序化贴图与材质（木/石/茅草/泥墙/金属/岩石/水/火/旗幡…）
//   - environment.ts 地形分块、湖面、植被岩石草丛（thin instance）、级联阴影、HDR 后处理
//   - outpostModel.ts 山顶寨与五个据点地标的细节几何 + 每帧动态（旗、火、烟、灯）
//   - render.ts      编排以上模块，并负责人物、箭、飘字与镜头。

import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { loadActors, mountArms, mountFigure } from "../integration/artwork.ts";
import type { WeaponId } from "../../contracts/v2/realtime.ts";
import { phaseSeconds, type Fighter } from "./combat.ts";
import { moveSpec, sampleHand } from "./moves.ts";
import type { World } from "./world.ts";
import { SUMMIT_OUTPOST } from "./outpost.ts";
import { heightAt } from "./terrain.ts";
import { createMaterials } from "./materials.ts";
import { createEnvironment } from "./environment.ts";
import { createArchitecture, type Architecture } from "./outpostModel.ts";
import { createProp, type PropKind } from "./props.ts";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { SECRETS, secretY } from "./secrets.ts";
import { mark } from "./perf.ts";
import { configFor, pickDeviceTier, renderPixelRatio, resolveTier, shortRendererName, type QualityChoice, type QualityConfig, type Tier } from "./quality.ts";
import { CLEAR_WEATHER, snowCapacity, stepWeather, weatherTargetAt, type WeatherState } from "./weather.ts";
import { nextRandom, seed } from "./rng.ts";
import { createBattlefield, type BattlefieldRender } from "./battlefieldRender.ts";
import type { BattleState } from "./battlefield.ts";

export type View = Readonly<{
  yaw: number;
  pitch: number;
  distance: number;
  moving: boolean;
}>;

export type Renderer = Readonly<{
  scene: Scene;
  engine: Engine;
  camera: FreeCamera;
  render(world: World, view: View, dt: number): void;
  /** 世界坐标 → 屏幕像素；给 HUD 的准星与目标指示用。 */
  project(x: number, y: number, z: number): { x: number; y: number; visible: boolean };
  resize(): void;
  /** 调试用：设定后跳过跟随镜头，直接摆相机（截图验收/排查）。 */
  debugCamera(position: Readonly<{ x: number; y: number; z: number }> | null, target?: Readonly<{ x: number; y: number; z: number }>): void;
  /** 1.3 打击反馈：命中停顿、镜头轻震、刀光、受击方向、慢镜/定格。 */
  feedback(event: Readonly<{
    kind: "swing" | "hit" | "block" | "shieldBlock" | "shieldBreak" | "disarm" | "parry" | "guardBreak" | "execute" | "kill" | "campCleared" | "bossIntro" | "hurt";
    x?: number; y?: number; z?: number;
    damage?: number;
    fromX?: number; fromZ?: number;
    riposte?: boolean;
    interrupt?: boolean;
  }>): void;
  /** 推进视觉反馈计时，返回本帧世界时间缩放（0=命中停顿/定格）。 */
  feedbackStep(dt: number): number;
  /** 镜头震动开关（手机端默认减幅，玩家可彻底关闭）。 */
  setShakeEnabled(enabled: boolean): void;
  /** WP1 资产预览：在玩家周围摆一组新道具，只用于截图/预算核对。 */
  previewProps(world: World): void;
  /** WP7 天气开关（只影响视觉：雾/雪；默认关）。 */
  setWeatherEnabled(enabled: boolean): void;
  /** 会战沙盘（battle 模式）：每帧由 main 传入数据层状态；null = 关闭并拆掉会战网格（只有 battle 开启才建）。 */
  syncBattle(state: BattleState | null, dt: number): void;
  /** 会战渲染只读快照（探针验收用）。 */
  battle: Readonly<{ enabled: boolean; meshes: number; instances: number; activeInstances: number; squads: number; templates: number; variants: string[]; factions: string[]; matrixUpdates: number; updatedSquads: number; time: number }>;
  /** WP7 天气只读快照（探针验收用）。 */
  weather: Readonly<{ enabled: boolean; zone: string; fogStart: number; fogEnd: number; snow: number; snowActive: number; snowCount: number }>;
  /** WP5 隐藏点线索/物件启用状态（探针验收用，只读）。 */
  secrets(): readonly Readonly<{ id: string; kind: string; dist: number; propEnabled: boolean; clueEnabled: boolean; discovered: boolean }>[];
  /** 画质档位：自动档的初判与运行中降档（只降不升）。 */
  quality: Readonly<{
    choice: QualityChoice;
    tier: Tier;
    deviceTier: Tier;
    rendererName: string;
    config: QualityConfig;
    applyTier(tier: Tier): void;
  }>;
}>;

function clamp(v: number, lo: number, hi: number) {
  return v < lo ? lo : v > hi ? hi : v;
}

const DEG = Math.PI / 180;

// WP5：隐藏点线索只在这些距离内启用（硬上限 80 m）；烟柱与鸟群合批实例数一次定好。
const SECRET_RANGE = 80;
const SHRINE_PUFFS = 22;
const COLUMN_HEIGHT = 34;
const BIRDS_PER_RELIC = 6;

type SecretNode = {
  id: string;
  kind: "shrine" | "stele" | "gourd" | "bones";
  x: number;
  y: number;
  z: number;
  prop: Mesh[];
  clue: Mesh;
  data: Float32Array;
  discovered: boolean;
};

type Actor = {
  fighter: Fighter;
  root: TransformNode;
  model: ReturnType<typeof mountFigure>;
  hand: TransformNode;
  handL: TransformNode;
  weaponNodes: Record<WeaponId, TransformNode>;
  shadow: Mesh;
  lastX: number;
  lastZ: number;
  walk: number;
  hitFlash: number;
  lastHp: number;
  tag: HTMLDivElement | null;
  /** WP6 盾匪：圆盾根节点（破盾时垂下）；快刀手：头巾飘带。 */
  shield: TransformNode | null;
  sash: TransformNode | null;
};

export async function createRenderer(canvas: HTMLCanvasElement, tagLayer: HTMLElement, choice: QualityChoice): Promise<Renderer> {
  const engine = new Engine(canvas, true, { stencil: true, preserveDrawingBuffer: false, powerPreference: "high-performance" });
  const isTouch = matchMedia("(pointer: coarse)").matches || "ontouchstart" in window;
  // ANGLE/D3D11 下首次 getUniformBlockIndex/uniformBlockBinding 会强迫着色器同步编译，
  // 本机冷启动中占 100+ ms；关闭 UBO 走普通 uniform，效果相同且首帧更快。
  engine.disableUniformBuffers = true;
  mark("engine-ready");
  const info = engine.getGlInfo();
  const deviceInfo = { renderer: info.renderer, vendor: info.vendor };
  const deviceTier = pickDeviceTier(deviceInfo);
  const tier = resolveTier(choice, deviceInfo);
  let currentConfig = configFor(tier);
  const applyResolution = (config: QualityConfig) => {
    // setHardwareScalingLevel 内部就会 resize()，不要再显式调一次（冷启动里白付一遍画布重建）。
    engine.setHardwareScalingLevel(1 / renderPixelRatio(config, window.devicePixelRatio));
  };
  applyResolution(currentConfig);
  const scene = new Scene(engine);
  mark("scene-ready");

  // —— 镜头（先建，后处理管线与级联阴影都要挂到它上面） ——
  const camera = new FreeCamera("mountain-cam", new Vector3(0, 40, 220), scene);
  camera.minZ = 0.1;
  camera.maxZ = 3600;
  camera.fov = 0.92;
  scene.activeCamera = camera;

  // —— 程序化材质与环境（天空/远山/地形/湖/植被/阴影/后处理） ——
  mark("materials-start");
  const M = createMaterials(scene);
  mark("materials-done");
  mark("env-start");
  const env = createEnvironment(scene, engine, camera, M, currentConfig);
  mark("env-done");

  // —— 会战沙盘（battle 模式）：按需创建/销毁；默认关时完全是 no-op ——
  let battleRender: BattlefieldRender | null = null;
  const BATTLE_OFF = {
    enabled: false,
    meshes: 0,
    instances: 0,
    activeInstances: 0,
    squads: 0,
    templates: 0,
    variants: [] as string[],
    factions: [] as string[],
    matrixUpdates: 0,
    updatedSquads: 0,
    time: 0,
  };

  // —— WP7 天气：线性雾 + 山顶薄实例雪；默认关，只改视觉，不动地形/巡逻/判定 ——
  let weatherEnabled = false;
  let weatherState: WeatherState = { ...CLEAR_WEATHER, fog: [...CLEAR_WEATHER.fog] as [number, number, number] };
  let snowMesh: Mesh | null = null;
  let snowCount = 0;
  let snowActive = 0;
  let snowPos = new Float32Array(0);
  let snowData = new Float32Array(0);
  let snowRng = seed("weather", "snow", 0, 0);
  const snowMat = new StandardMaterial("weather-snow", scene);
  snowMat.disableLighting = true;
  snowMat.emissiveColor = Color3.White();
  snowMat.diffuseColor = Color3.Black();
  snowMat.alpha = 0.82;
  snowMat.backFaceCulling = false;
  const snowScale = new Vector3(1, 1, 1);
  const snowQuat = Quaternion.Identity();
  const snowTmp = new Vector3();
  const snowMat4 = new Matrix();
  const snowRand = () => {
    const r = nextRandom(snowRng);
    snowRng = r.state;
    return r.value;
  };

  function ensureSnow(player: Readonly<{ body: Readonly<{ x: number; y: number; z: number }> }>) {
    const count = snowCapacity(currentConfig.tier);
    if (snowMesh && snowCount === count) return;
    snowMesh?.dispose();
    snowCount = count;
    snowPos = new Float32Array(count * 3);
    snowData = new Float32Array(count * 16);
    snowRng = seed("weather", "snow", 0, 0);
    for (let i = 0; i < count; i++) {
      snowPos[i * 3] = player.body.x + (snowRand() * 2 - 1) * 18;
      snowPos[i * 3 + 1] = player.body.y + 3 + snowRand() * 11;
      snowPos[i * 3 + 2] = player.body.z + (snowRand() * 2 - 1) * 18;
    }
    const mesh = CreateSphere("weather-snow", { diameter: 0.12, segments: 3 }, scene);
    mesh.material = snowMat;
    mesh.isPickable = false;
    mesh.receiveShadows = false;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.thinInstanceSetBuffer("matrix", snowData, 16, false);
    snowMesh = mesh;
  }

  function updateSnow(player: Readonly<{ body: Readonly<{ x: number; y: number; z: number }> }>, dt: number) {
    ensureSnow(player);
    if (!snowMesh) return;
    const active = Math.max(1, Math.round(snowCount * clamp(weatherState.snow, 0, 1)));
    const p = player.body;
    for (let i = 0; i < active; i++) {
      let x = snowPos[i * 3];
      let y = snowPos[i * 3 + 1];
      let z = snowPos[i * 3 + 2];
      y -= (1.9 + (i % 9) * 0.08) * dt;
      x += weatherState.wind * 1.15 * dt;
      z += weatherState.wind * 0.45 * dt;
      if (y < p.y - 2) {
        y = p.y + 12 + snowRand() * 3;
        x = p.x + (snowRand() * 2 - 1) * 18;
        z = p.z + (snowRand() * 2 - 1) * 18;
      }
      if (x < p.x - 18) x += 36;
      else if (x > p.x + 18) x -= 36;
      if (z < p.z - 18) z += 36;
      else if (z > p.z + 18) z -= 36;
      snowPos[i * 3] = x;
      snowPos[i * 3 + 1] = y;
      snowPos[i * 3 + 2] = z;
      Matrix.ComposeToRef(snowScale, snowQuat, snowTmp.set(x, y, z), snowMat4);
      snowMat4.copyToArray(snowData, i * 16);
    }
    snowMesh.thinInstanceSetBuffer("matrix", snowData, 16, false);
    snowMesh.thinInstanceCount = active;
    snowMesh.setEnabled(true);
    snowActive = active;
  }

  function applyWeather(player: Readonly<{ body: Readonly<{ x: number; y: number; z: number }> }>, dt: number) {
    const target = weatherEnabled ? weatherTargetAt(player.body.x, player.body.z, player.body.y) : CLEAR_WEATHER;
    weatherState = stepWeather(weatherState, target, dt);
    scene.fogStart = weatherState.fogStart;
    scene.fogEnd = weatherState.fogEnd;
    scene.fogColor.copyFromFloats(weatherState.fog[0], weatherState.fog[1], weatherState.fog[2]);
    if (weatherState.snow > 0.02) {
      updateSnow(player, dt);
    } else {
      snowActive = 0;
      snowMesh?.setEnabled(false);
    }
  }

  // —— 画质：点光源开关与运行中降档（手动切换由 main.ts 重建渲染器完成） ——
  const setPointLights = (enabled: boolean) => {
    for (const light of scene.lights) {
      if (light.getClassName() === "PointLight") light.setEnabled(enabled);
    }
  };
  function applyTier(nextTier: Tier) {
    if (nextTier === currentConfig.tier) return;
    currentConfig = configFor(nextTier);
    applyResolution(currentConfig);
    env.applyQuality(currentConfig);
    setPointLights(currentConfig.pointLights);
  }

  // —— 人物 ——
  mark("actors-start");
  const art = await loadActors(scene);
  mark("actors-done");
  const mkMat = (name: string, hex: string, glow = 0) => {
    const mat = new StandardMaterial(name, scene);
    const color = Color3.FromHexString(hex);
    mat.diffuseColor = color;
    mat.specularColor = Color3.Black();
    if (glow) mat.emissiveColor = color.scale(glow);
    return mat;
  };
  const shadowMat = mkMat("contact", "#3a3a30");
  shadowMat.alpha = 0.24;

  const enemyTint = {
    "spear-guard": Color3.FromHexString("#A34F38"),
    "saber-bandit": Color3.FromHexString("#866739"),
    archer: Color3.FromHexString("#505D7E"),
    "shield-bandit": Color3.FromHexString("#4C7A74"),
    "swift-bandit": Color3.FromHexString("#C25A2E"),
  };
  const bossTint = Color3.FromHexString("#C8A23C");
  const bossCapeMat = mkMat("boss-cape", "#7c2a1e");
  const bossGoldMat = mkMat("boss-gold", "#c8a23c", 0.12);
  const bossIronMat = mkMat("boss-iron", "#4a4e55");
  // WP6：盾匪的漆木盾面 + 快刀手的朱红头巾（非颜色提示：盾牌几何与飘带本身可辨）。
  const shieldFaceMat = mkMat("shield-face", "#3e6a63");
  const swiftSashMat = mkMat("swift-sash", "#c0442c", 0.16);
  const nameOf: Record<string, { tint: Color3; boss: Color3 }> = {
    "spear-guard": { tint: enemyTint["spear-guard"], boss: bossTint },
    "saber-bandit": { tint: enemyTint["saber-bandit"], boss: bossTint },
    archer: { tint: enemyTint.archer, boss: bossTint },
    "shield-bandit": { tint: enemyTint["shield-bandit"], boss: bossTint },
    "swift-bandit": { tint: enemyTint["swift-bandit"], boss: bossTint },
  };

  const actors = new Map<string, Actor>();

  function tintOf(f: Fighter) {
    // 攻坚义军：与玩家同阵营但按兵种换衣色（刀勇橄榄绿/枪勇青蓝/弓勇土黄/旗手赭橙），一眼区分兵种。
    if (f.team === "player") {
      if (!f.id.startsWith("ally-")) return undefined;
      if (f.name === "枪勇") return Color3.FromHexString("#5f8f96");
      if (f.name === "弓勇") return Color3.FromHexString("#b29a55");
      if (f.name === "旗手") return Color3.FromHexString("#b5713c");
      return Color3.FromHexString("#87955a");
    }
    const key = f.kind in nameOf ? f.kind : f.weapon === "spear" ? "spear-guard" : f.weapon === "bow" ? "archer" : "saber-bandit";
    return f.boss ? nameOf[key].boss : nameOf[key].tint;
  }

  function addActor(f: Fighter): Actor {
    const root = new TransformNode(`actor-${f.id}`, scene);
    const shadow = CreateSphere(`shadow-${f.id}`, { diameter: 1, segments: 8 }, scene);
    shadow.scaling.set(0.72, 0.014, 0.48);
    shadow.position.y = 0.02;
    shadow.material = shadowMat;
    shadow.parent = root;

    const model = mountFigure(art.figures, `actor-${f.id}`, root, tintOf(f));
    const hand = new TransformNode(`hand-${f.id}`, scene);
    hand.parent = root;
    const handL = new TransformNode(`handL-${f.id}`, scene);
    handL.parent = root;
    handL.rotationQuaternion = new Quaternion();
    const arms = mountArms(art.arms, `actor-${f.id}`, hand);
    arms.bow.parent = handL;
    const weaponNodes: Record<WeaponId, TransformNode> = {
      sword: arms.sword,
      spear: arms.spear,
      whip: arms.whip,
      bow: arms.bow,
    };
    for (const node of Object.values(weaponNodes)) node.setEnabled(false);

    root.scaling.setAll(f.boss ? 1.5 : 1);
    // 匪首：比杂兵高一头，肩上披风、金护肩、铁盔红缨——远看就知道不是普通枪手。
    if (f.boss) {
      const part = (mesh: Mesh, mat: StandardMaterial, x: number, y: number, z: number) => {
        mesh.position.set(x, y, z);
        mesh.material = mat;
        mesh.isPickable = false;
        mesh.parent = root;
      };
      const cape = CreateBox(`boss-cape-${f.id}`, { width: 0.8, height: 1.02, depth: 0.05 }, scene);
      part(cape, bossCapeMat, 0, 1.06, -0.255);
      cape.rotation.x = 0.1;
      const capeHem = CreateBox(`boss-cape-hem-${f.id}`, { width: 0.82, height: 0.08, depth: 0.07 }, scene);
      part(capeHem, bossGoldMat, 0, 0.57, -0.31);
      capeHem.rotation.x = 0.1;
      const collar = CreateBox(`boss-collar-${f.id}`, { width: 0.64, height: 0.1, depth: 0.36 }, scene);
      part(collar, bossGoldMat, 0, 1.56, -0.02);
      for (const side of [-1, 1] as const) {
        const pauldron = CreateSphere(`boss-pauldron-${f.id}`, { diameter: 0.3, segments: 8 }, scene);
        pauldron.scaling.set(1.2, 0.74, 1.06);
        part(pauldron, bossGoldMat, side * 0.3, 1.44, 0);
        // 护肩边缘的尖刺：两边各一片小三角棱。
        const spike = CreateBox(`boss-spike-${f.id}`, { width: 0.07, height: 0.22, depth: 0.09 }, scene);
        part(spike, bossIronMat, side * 0.39, 1.55, 0);
        spike.rotation.z = side * -0.55;
      }
      const breast = CreateBox(`boss-breast-${f.id}`, { width: 0.44, height: 0.34, depth: 0.07 }, scene);
      part(breast, bossIronMat, 0, 1.22, 0.16);
      const belt = CreateBox(`boss-belt-${f.id}`, { width: 0.5, height: 0.09, depth: 0.1 }, scene);
      part(belt, bossGoldMat, 0, 0.94, 0.15);
      const helm = CreateSphere(`boss-helm-${f.id}`, { diameter: 0.34, segments: 8 }, scene);
      helm.scaling.set(1, 0.8, 1.05);
      part(helm, bossIronMat, 0, 1.8, 0.01);
      const plume = CreateBox(`boss-plume-${f.id}`, { width: 0.07, height: 0.17, depth: 0.36 }, scene);
      part(plume, bossCapeMat, 0, 1.99, -0.04);
      plume.rotation.x = -0.18;
    }
    // 盾匪：左手圆盾（铁边 + 漆木面 + 铜脐），平时护在胸前，破盾时垂到身侧。
    let shield: TransformNode | null = null;
    if (f.shield) {
      shield = new TransformNode(`shield-${f.id}`, scene);
      shield.parent = root;
      shield.position.set(-0.34, 1.05, 0.34);
      shield.rotation.set(0.08, -0.28, 0.12);
      const rim = CreateCylinder(`shield-rim-${f.id}`, { height: 0.06, diameter: 1.0, tessellation: 10 }, scene);
      rim.rotation.x = Math.PI / 2;
      rim.material = bossIronMat;
      rim.parent = shield;
      const face = CreateCylinder(`shield-face-${f.id}`, { height: 0.08, diameter: 0.9, tessellation: 10 }, scene);
      face.rotation.x = Math.PI / 2;
      face.position.z = 0.025;
      face.material = shieldFaceMat;
      face.parent = shield;
      const boss = CreateSphere(`shield-boss-${f.id}`, { diameter: 0.2, segments: 8 }, scene);
      boss.scaling.set(1, 1, 0.55);
      boss.position.z = 0.085;
      boss.material = bossGoldMat;
      boss.parent = shield;
      for (const m of [rim, face, boss]) m.isPickable = false;
    }
    // 快刀手：朱红头巾 + 两条脑后飘带（跑动时轻轻摆），远看轮廓就与刀匪不同。
    let sash: TransformNode | null = null;
    if (f.kind === "swift-bandit") {
      sash = new TransformNode(`sash-${f.id}`, scene);
      sash.parent = root;
      const band = CreateBox(`sash-band-${f.id}`, { width: 0.34, height: 0.07, depth: 0.34 }, scene);
      band.position.set(0, 1.52, 0.0);
      band.material = swiftSashMat;
      band.parent = sash;
      const tail = CreateBox(`sash-tail-${f.id}`, { width: 0.08, height: 0.46, depth: 0.05 }, scene);
      tail.position.set(-0.05, 1.28, -0.3);
      tail.rotation.x = 0.42;
      tail.material = swiftSashMat;
      tail.parent = sash;
      const tail2 = CreateBox(`sash-tail2-${f.id}`, { width: 0.07, height: 0.38, depth: 0.05 }, scene);
      tail2.position.set(0.08, 1.31, -0.28);
      tail2.rotation.x = 0.55;
      tail2.rotation.z = 0.2;
      tail2.material = swiftSashMat;
      tail2.parent = sash;
      for (const m of [band, tail, tail2]) m.isPickable = false;
    }
    // 给人物（与匪首配件、盾、头巾）登记投影。
    const casters = root
      .getChildMeshes(false)
      .filter((m): m is Mesh => m instanceof Mesh && !m.name.startsWith("shadow-"));
    env.addCasters(casters);

    const actor: Actor = {
      fighter: f,
      root,
      model,
      hand,
      handL,
      weaponNodes,
      shadow,
      lastX: f.body.x,
      lastZ: f.body.z,
      walk: 0,
      hitFlash: 0,
      lastHp: f.hp,
      tag: null,
      shield,
      sash,
    };
    if (f.team === "bandit" || f.id.startsWith("ally-")) {
      const tag = document.createElement("div");
      tag.className = f.team === "player" ? "enemy-tag ally" : f.boss
        ? "enemy-tag boss"
        : f.kind === "shield-bandit"
          ? "enemy-tag shield"
          : f.kind === "swift-bandit"
            ? "enemy-tag swift"
            : f.kind === "gong-ringer"
              ? "enemy-tag ringer"
              : f.kind === "posted-archer"
                ? "enemy-tag posted"
                : "enemy-tag";
      tag.innerHTML = `<span>${f.name}</span><s class="slip-word"></s><u></u><i><b></b></i><em><b></b></em>`;
      tagLayer.appendChild(tag);
      actor.tag = tag;
    }
    return actor;
  }

  function clipFor(f: Fighter, actor: Actor, moving: boolean, time: number): { name: string; progress: number; gait: number; hand?: [number, number, number] } {
    const timing = phaseSeconds(f.weapon);
    const total = timing.windup + timing.active + timing.recover;
    if (f.phase !== "idle") {
      let elapsed = 0;
      if (f.phase === "windup") elapsed = timing.windup - f.timer;
      else if (f.phase === "active") elapsed = timing.windup + (timing.active - f.timer);
      else elapsed = timing.windup + timing.active + (timing.recover - f.timer);
      const progress = clamp(total > 0 ? elapsed / total : 0, 0, 1);
      const spec = moveSpec(f.weapon, f.strike);
      // 手部朝向轨与派生招式同名：同一进度同时驱动骨架动作与兵器指向。
      return { name: spec.name, progress, gait: 0, hand: sampleHand(spec.hand, progress) };
    }
    if (actor.hitFlash > 0) return { name: "hit", progress: 1 - actor.hitFlash / 0.35, gait: 0 };
    return { name: "idle", progress: time % 1, gait: moving ? actor.walk % 1 : 0 };
  }

  function pose(actor: Actor, dt: number, time: number) {
    const f = actor.fighter;
    actor.root.position.set(f.body.x, f.body.y, f.body.z);
    actor.root.rotation.y = f.yaw;
    const speed = Math.hypot(f.body.vx, f.body.vz);
    const moving = speed > 0.35;
    if (moving) actor.walk += dt * (1.4 + speed * 0.28);
    for (const [id, node] of Object.entries(actor.weaponNodes)) node.setEnabled(id === f.weapon);
    const clip = clipFor(f, actor, moving, time);
    actor.model.animate(clip.name, clip.progress, clip.gait, time);
    actor.model.socket.computeWorldMatrix(true);
    actor.model.socketL.computeWorldMatrix(true);
    const inverted = actor.root.computeWorldMatrix(true).clone().invert();
    Vector3.TransformCoordinatesToRef(actor.model.socket.getAbsolutePosition(), inverted, actor.hand.position);
    Vector3.TransformCoordinatesToRef(actor.model.socketL.getAbsolutePosition(), inverted, actor.handL.position);
    if (clip.hand && f.weapon === "bow") {
      // 左手持弓：yaw/pitch/roll（roll 为弓的横倾角，基础 24°）。
      actor.hand.rotation.set(-0.19, 0, 0);
      Quaternion.RotationYawPitchRollToRef(clip.hand[0] * DEG, clip.hand[1] * DEG, clip.hand[2] * DEG, actor.handL.rotationQuaternion!);
    } else {
      // 右手兵器：rx<0 抬尖向上、rx>0 压尖向下，ry>0 偏右、ry<0 偏左。
      if (clip.hand) actor.hand.rotation.set(clip.hand[0] * DEG, clip.hand[1] * DEG, clip.hand[2] * DEG);
      else actor.hand.rotation.set(-0.19, 0, 0);
      Quaternion.RotationYawPitchRollToRef(0, 0, 0.42, actor.handL.rotationQuaternion!);
    }
    // tempo：滑步准备/滑步中——上身前倾 + 兵器尖压低（非文字前兆；不影响判定）。
    const slipStance = f.slipReady || f.slipT > 0;
    const stanceK = Math.min(1, dt * 12);
    actor.root.rotation.x += ((slipStance ? 0.12 : 0) - actor.root.rotation.x) * stanceK;
    if (slipStance && f.weapon !== "bow") actor.hand.rotation.x += 0.45;
    if (f.hp < actor.lastHp) {
      actor.hitFlash = 0.35;
      floatText(f.body.x, f.body.y + 1.7, f.body.z, String(Math.round(actor.lastHp - f.hp)), "damage");
    }
    actor.lastHp = f.hp;
    if (actor.hitFlash > 0) actor.hitFlash = Math.max(0, actor.hitFlash - dt);
    if (actor.shield) {
      // 举盾护胸；破盾时盾垂下偏向身侧，重新举起时平滑回位。
      const broken = f.shieldBroken > 0;
      const targetY = broken ? 0.58 : 1.05;
      const targetX = broken ? -0.6 : -0.34;
      const targetZ = broken ? 0.24 : 0.34;
      const targetPitch = broken ? 0.35 : f.phase !== "idle" ? -0.1 : 0.08;
      const targetRoll = broken ? 0.45 : 0.12;
      const k = Math.min(1, dt * 12);
      actor.shield.position.x += (targetX - actor.shield.position.x) * k;
      actor.shield.position.y += (targetY - actor.shield.position.y) * k;
      actor.shield.position.z += (targetZ - actor.shield.position.z) * k;
      actor.shield.rotation.x += (targetPitch - actor.shield.rotation.x) * k;
      actor.shield.rotation.z += (targetRoll - actor.shield.rotation.z) * k;
    }
    if (actor.sash) {
      // 飘带随跑动摆尾：纯视觉，不影响判定。
      actor.sash.rotation.x = moving ? Math.sin(time * 9 + f.body.x) * 0.08 : Math.sin(time * 2.2) * 0.025;
      actor.sash.rotation.z = moving ? Math.sin(time * 7.5 + f.body.z) * 0.06 : 0;
    }
  }

  // —— 箭 ——
  const arrowMat = new StandardMaterial("arrow-mat", scene);
  arrowMat.diffuseColor = Color3.FromHexString("#d8d2b8");
  arrowMat.emissiveColor = Color3.FromHexString("#4c4a3a");
  const arrowMeshes = new Map<string, Mesh>();

  // —— 练习木人：木桩 + 横臂 + 头，外加一块小木牌 ——
  let dummyRoot: TransformNode | null = null;
  let propPreview: Mesh[] = [];
  const gongMeshes = new Map<string, { root: TransformNode; disc: Mesh; halo: Mesh; beam: Mesh; beamMat: StandardMaterial }>();
  function ensureGongs(world: World) {
    for (const gong of world.gongs) {
      if (gongMeshes.has(gong.campId)) continue;
      const root = new TransformNode(`gong-${gong.campId}`, scene);
      root.position.set(gong.x, gong.y, gong.z);
      const rope = CreateCylinder(`gong-rope-${gong.campId}`, { height: 0.55, diameter: 0.03, tessellation: 5 }, scene);
      rope.position.y = 0.55;
      rope.material = M.rope;
      rope.parent = root;
      const disc = CreateCylinder(`gong-disc-${gong.campId}`, { height: 0.08, diameter: 1.2, tessellation: 20 }, scene);
      disc.rotation.x = Math.PI / 2;
      disc.material = M.gold;
      disc.parent = root;
      // WP3 静音可见：望楼/铜锣高亮光柱 + 柔光晕（加性、无光照；默认关时隐藏）。
      const beamMat = new StandardMaterial(`gong-beam-mat-${gong.campId}`, scene);
      beamMat.diffuseColor = Color3.Black();
      beamMat.specularColor = Color3.Black();
      beamMat.emissiveColor = Color3.FromHexString("#ffd27a");
      beamMat.disableLighting = true;
      beamMat.backFaceCulling = false;
      beamMat.alpha = 0.22;
      beamMat.alphaMode = Engine.ALPHA_ADD;
      beamMat.disableDepthWrite = true;
      const beam = CreateCylinder(`gong-beam-${gong.campId}`, { height: 11, diameterTop: 0.16, diameterBottom: 0.95, tessellation: 10 }, scene);
      beam.position.y = 5.2;
      beam.material = beamMat;
      beam.parent = root;
      beam.isPickable = false;
      beam.alwaysSelectAsActiveMesh = true;
      beam.setEnabled(false);
      const halo = CreatePlane(`gong-halo-${gong.campId}`, { size: 2.3, sideOrientation: Mesh.DOUBLESIDE }, scene);
      halo.material = M.spark;
      halo.billboardMode = Mesh.BILLBOARDMODE_ALL;
      halo.parent = root;
      halo.isPickable = false;
      halo.alwaysSelectAsActiveMesh = true;
      halo.setEnabled(false);
      for (const m of [rope, disc]) m.isPickable = false;
      gongMeshes.set(gong.campId, { root, disc, halo, beam, beamMat });
    }
  }
  function ensureDummy(world: World) {
    if (dummyRoot || !world.training) return;
    dummyRoot = new TransformNode("training-dummy-root", scene);
    const post = CreateBox("dummy-post", { width: 0.4, height: 1.9, depth: 0.4 }, scene);
    post.position.y = 0.95;
    post.material = M.bark;
    post.parent = dummyRoot;
    const arms = CreateBox("dummy-arms", { width: 1.5, height: 0.22, depth: 0.22 }, scene);
    arms.position.y = 1.45;
    arms.material = M.bark;
    arms.parent = dummyRoot;
    const head = CreateSphere("dummy-head", { diameter: 0.46, segments: 8 }, scene);
    head.position.y = 2.05;
    head.material = M.pale;
    head.parent = dummyRoot;
    const signPost = CreateBox("dummy-sign-post", { width: 0.12, height: 1.2, depth: 0.12 }, scene);
    signPost.position.set(-1.35, 0.6, 0.6);
    signPost.material = M.bark;
    signPost.parent = dummyRoot;
    const signBoard = CreateBox("dummy-sign-board", { width: 0.95, height: 0.42, depth: 0.08 }, scene);
    signBoard.position.set(-1.35, 1.25, 0.6);
    signBoard.material = M.pale;
    signBoard.parent = dummyRoot;
  }

  // —— WP5 隐藏点：神龛（直烟柱）+ 遗物（石碑/葫芦/遗骨 + 盘旋鸟群） ——
  // 节点只在开关打开后第一次渲染时懒建；80 m 外整体 setEnabled(false)。
  const secretNodes: SecretNode[] = [];
  let secretsBuilt = false;
  let secretPlayerX = 0;
  let secretPlayerZ = 0;
  const secretScale = new Vector3();
  const secretQuat = new Quaternion();
  const secretPos = new Vector3();
  const secretMat = new Matrix();
  const SECRET_UP = new Vector3(0, 1, 0);

  function buildSecrets() {
    if (secretsBuilt) return;
    secretsBuilt = true;
    const smokeMat = M.columnSmoke;
    const birdMat = M.bird;
    for (const def of SECRETS) {
      const y = secretY(def);
      const prop = createProp(scene, M, def.kind as PropKind, def.x, y, def.z);
      prop.forEach((mesh, i) => {
        mesh.name = `secret-prop-${def.id}-${i}`;
        mesh.isPickable = false;
        mesh.setEnabled(false);
      });
      const shrine = def.kind === "shrine";
      const count = shrine ? SHRINE_PUFFS : BIRDS_PER_RELIC;
      const clue = CreatePlane(`secret-clue-${def.id}`, { width: 1, height: 1, sideOrientation: Mesh.DOUBLESIDE }, scene);
      clue.material = shrine ? smokeMat : birdMat;
      clue.isPickable = false;
      clue.alwaysSelectAsActiveMesh = true;
      clue.doNotSyncBoundingInfo = true;
      const data = new Float32Array(count * 16);
      clue.thinInstanceSetBuffer("matrix", data, 16, false);
      clue.setEnabled(false);
      secretNodes.push({ id: def.id, kind: def.kind, x: def.x, y, z: def.z, prop, clue, data, discovered: false });
    }
  }

  function updateSecretClue(node: SecretNode, time: number, camX: number, camZ: number) {
    const data = node.data;
    const n = data.length / 16;
    if (node.kind === "shrine") {
      // 直烟柱：从龛顶铁炉口笔直上行约 32 m，越往上越宽、越淡。
      const baseY = node.y + 1.5;
      const seed = ((node.x * 0.37 + node.z * 0.21) % 1 + 1) % 1;
      for (let i = 0; i < n; i++) {
        const cyc = (time * 0.075 + seed + i / n) % 1;
        const py = baseY + cyc * COLUMN_HEIGHT;
        const wobble = Math.sin(time * 0.8 + i * 1.7 + seed * 9) * (0.05 + 0.16 * cyc);
        const px = node.x + wobble;
        const pz = node.z + Math.cos(time * 0.6 + i * 1.3) * (0.04 + 0.09 * cyc);
        const fade = cyc < 0.08 ? cyc / 0.08 : cyc > 0.82 ? (1 - cyc) / 0.18 : 1;
        const s = (0.95 + cyc * 2.35) * fade;
        Quaternion.RotationAxisToRef(SECRET_UP, Math.atan2(camX - px, camZ - pz), secretQuat);
        secretScale.set(s * 1.05, s * 1.95, s);
        secretPos.set(px, py, pz);
        Matrix.ComposeToRef(secretScale, secretQuat, secretPos, secretMat);
        secretMat.copyToArray(data, i * 16);
      }
    } else {
      // 盘旋鸟群：6 只绕着遗物上方 8–12 m 错落盘旋，翅膀扇动、入弯略倾。
      const seed = ((node.x * 0.13 + node.z * 0.29) % 1 + 1) % 1;
      for (let i = 0; i < n; i++) {
        const a = time * (0.42 + (i % 2) * 0.08) + (i / n) * Math.PI * 2 + seed * 6.28;
        const radius = 4.4 + (i % 3) * 1.2;
        const px = node.x + Math.cos(a) * radius;
        const pz = node.z + Math.sin(a) * radius;
        const py = node.y + 8.5 + (i % 3) * 1.5 + Math.sin(time * 0.8 + i * 1.9) * 0.55;
        // 翼展从 1.35–1.65 缩到 0.9–1.05：不再大过远处松树、像贴上去的蝙蝠（评审意见）。
        const span = 0.9 + (i % 2) * 0.15;
        const flap = 0.72 + 0.28 * Math.abs(Math.sin(time * 7.2 + i * 1.7 + seed * 5));
        const yaw = Math.atan2(camX - px, camZ - pz);
        const bank = 0.28 * Math.sin(time * 0.6 + i * 2.1);
        Quaternion.RotationYawPitchRollToRef(yaw, 0, bank, secretQuat);
        secretScale.set(span * flap, span * 0.82, span);
        secretPos.set(px, py, pz);
        Matrix.ComposeToRef(secretScale, secretQuat, secretPos, secretMat);
        secretMat.copyToArray(data, i * 16);
      }
    }
    node.clue.thinInstanceBufferUpdated("matrix");
  }

  function updateSecrets(world: World) {
    if (!world.secretsEnabled) {
      for (const node of secretNodes) {
        for (const mesh of node.prop) mesh.setEnabled(false);
        node.clue.setEnabled(false);
      }
      return;
    }
    buildSecrets();
    const p = world.player.body;
    secretPlayerX = p.x;
    secretPlayerZ = p.z;
    const cam = scene.activeCamera;
    const camX = cam ? cam.position.x : p.x;
    const camZ = cam ? cam.position.z : p.z;
    for (const node of secretNodes) {
      const dist = Math.hypot(node.x - p.x, node.z - p.z);
      const near = dist <= SECRET_RANGE;
      const discovered = world.hidden.includes(node.id);
      node.discovered = discovered;
      for (const mesh of node.prop) mesh.setEnabled(near);
      if (!near) {
        node.clue.setEnabled(false);
        continue;
      }
      // 神龛烟柱一直在；遗物被找到后鸟群散去（线索完成使命）。
      if (node.kind !== "shrine" && discovered) {
        node.clue.setEnabled(false);
        continue;
      }
      node.clue.setEnabled(true);
      updateSecretClue(node, world.time, camX, camZ);
    }
  }

  // —— 飘字 ——
  const floaters: { el: HTMLDivElement; x: number; y: number; z: number; life: number; vy: number }[] = [];
  // 命中火花/闪光（DOM 叠加，屏幕空间）：不需要 3D 粒子系统也有清晰的一帧打击反馈。
  function hitSpark(x: number, y: number, z: number, big = false) {
    const p = project(x, y, z);
    if (!p.visible) return;
    const s = document.createElement("div");
    s.className = "hit-spark" + (big ? " big" : "");
    s.style.setProperty("--x", `${p.x}px`);
    s.style.setProperty("--y", `${p.y}px`);
    s.addEventListener("animationend", () => s.remove());
    tagLayer.appendChild(s);
  }

  function floatText(x: number, y: number, z: number, text: string, kind: string) {
    const el = document.createElement("div");
    el.className = "float-number " + kind;
    el.textContent = text;
    tagLayer.appendChild(el);
    floaters.push({ el, x, y, z, life: 1, vy: 1.6 });
  }

  // —— 1.3 打击反馈状态 ——
  const fx = {
    hitstop: 0,
    shake: 0,
    shakeX: 0,
    shakeY: 0,
    slowmo: 0,
    freeze: 0,
    trail: 0,
    trailKind: "sword" as WeaponId,
    hitDir: 0,
    hitDirLife: 0,
    shakeEnabled: true,
  };
  const trailMat = new StandardMaterial("trail-mat", scene);
  trailMat.emissiveColor = Color3.FromHexString("#f0d9a0");
  trailMat.diffuseColor = Color3.Black();
  trailMat.disableLighting = true;
  trailMat.backFaceCulling = false;
  const trail = CreateBox("hit-trail", { width: 0.08, height: 0.08, depth: 1.6 }, scene);
  trail.material = trailMat;
  trail.isPickable = false;
  trail.setEnabled(false);
  const hitDirEl = document.createElement("div");
  hitDirEl.className = "hit-direction";
  tagLayer.appendChild(hitDirEl);
  // WP3 静音可见：屏幕上的铜锣方位标（不在画面内时贴屏幕边缘，带朝向环）。
  const gongEdgeEl = document.createElement("div");
  gongEdgeEl.id = "gong-edge";
  gongEdgeEl.innerHTML = `<i></i><span>锣</span>`;
  document.body.appendChild(gongEdgeEl);
  const gongEdgeRing = gongEdgeEl.querySelector("i") as HTMLElement;

  function updateGongEdge(
    world: World,
    view: View,
    active: { x: number; y: number; z: number; alerted: boolean; channel: number } | null,
  ) {
    if (!active) {
      gongEdgeEl.classList.remove("show", "alerted", "ringing");
      delete gongEdgeEl.dataset.state;
      return;
    }
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    const p = project(active.x, active.y, active.z);
    const dx = active.x - world.player.body.x;
    const dz = active.z - world.player.body.z;
    const len = Math.hypot(dx, dz) || 1;
    const fwd = (dx * Math.sin(view.yaw) + dz * Math.cos(view.yaw)) / len;
    const right = (dx * Math.cos(view.yaw) - dz * Math.sin(view.yaw)) / len;
    const mx = 52;
    const my = 52;
    let sx: number;
    let sy: number;
    const onScreen = p.visible && p.x > mx && p.x < w - mx && p.y > my + 22 && p.y < h - my;
    if (onScreen) {
      // 已在画面内：标在铜锣上方，不挡锣面。
      sx = p.x;
      sy = p.y - 62;
    } else {
      // 不在画面内：按镜头朝向投到安全矩形边缘。
      const kx = (w / 2 - mx) / Math.max(0.001, Math.abs(right));
      const ky = (h / 2 - my) / Math.max(0.001, Math.abs(fwd));
      const k = Math.min(kx, ky);
      sx = w / 2 + right * k;
      sy = h / 2 - fwd * k;
    }
    const deg = (Math.atan2(right, fwd) * 180) / Math.PI;
    gongEdgeEl.style.left = `${sx.toFixed(1)}px`;
    gongEdgeEl.style.top = `${sy.toFixed(1)}px`;
    gongEdgeRing.style.transform = `rotate(${deg.toFixed(1)}deg)`;
    gongEdgeEl.classList.add("show");
    gongEdgeEl.classList.toggle("alerted", active.alerted);
    gongEdgeEl.classList.toggle("ringing", active.channel > 0);
    gongEdgeEl.dataset.state = active.alerted ? "alerted" : active.channel > 0 ? "ringing" : "silent";
  }

  // —— 跟随镜头 ——
  const pivot = new Vector3();
  const target = new Vector3();
  const desired = new Vector3();

  function placeCamera(player: Fighter, view: View, dt: number) {
    pivot.set(player.body.x, player.body.y + 1.55, player.body.z);
    const yaw = view.yaw;
    const pitch = clamp(view.pitch, 0.04, 1.15);
    const cos = Math.cos(pitch);
    const distance = view.distance;
    desired.set(
      pivot.x - Math.sin(yaw) * cos * distance,
      pivot.y + Math.sin(pitch) * distance,
      pivot.z - Math.cos(yaw) * cos * distance,
    );

    // 地形遮挡：从支点向相机步进，遇到山体就把镜头拉近。
    let allowed = distance;
    const steps = 14;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = pivot.x + (desired.x - pivot.x) * t;
      const y = pivot.y + (desired.y - pivot.y) * t;
      const z = pivot.z + (desired.z - pivot.z) * t;
      if (y < heightAt(x, z) + 0.45) {
        allowed = Math.max(1.4, distance * ((i - 1) / steps) - 0.15);
        break;
      }
    }
    const px = pivot.x - Math.sin(yaw) * cos * allowed;
    const py = pivot.y + Math.sin(pitch) * allowed;
    const pz = pivot.z - Math.cos(yaw) * cos * allowed;
    const blend = 1 - Math.exp(-14 * dt);
    camera.position.x += (px + fx.shakeX - camera.position.x) * blend;
    camera.position.y += (py + fx.shakeY - camera.position.y) * blend;
    camera.position.z += (pz - camera.position.z) * blend;
    const floor = heightAt(camera.position.x, camera.position.z) + 0.5;
    if (camera.position.y < floor) camera.position.y = floor;
    target.set(pivot.x + Math.sin(yaw) * 1.2, pivot.y + 0.15, pivot.z + Math.cos(yaw) * 1.2);
    camera.setTarget(target);
  }

  const worldMatrix = Matrix.Identity();

  function project(x: number, y: number, z: number) {
    const engineWidth = engine.getRenderWidth();
    const engineHeight = engine.getRenderHeight();
    const transform = scene.getTransformMatrix();
    const viewport = camera.viewport.toGlobal(engineWidth, engineHeight);
    const p = Vector3.Project(new Vector3(x, y, z), worldMatrix, transform, viewport);
    const sx = (p.x / engineWidth) * canvas.clientWidth;
    const sy = (p.y / engineHeight) * canvas.clientHeight;
    return { x: sx, y: sy, visible: p.z > 0 && p.z < 1 };
  }

  let planted = false;
  // 建筑分批懒建：开局只建玩家附近的据点（旗杆/旗幡/火盆）与看得见的山头寨；
  // 其余据点与山顶寨等玩家走近（或调试相机对准）时再建，冷启动不再为 300 米外的建筑买单。
  const architectures: Architecture[] = [];
  const campsBuilt = new Set<string>();
  let summitBuilt = false;
  const CAMP_ARCH_RADIUS = 100;
  const SUMMIT_ARCH_RADIUS = 140;
  let debug: { position: Vector3; target: Vector3 } | null = null;

  function addArchPart(part: Architecture) {
    architectures.push(part);
    env.addCasters(part.casters);
    setPointLights(currentConfig.pointLights);
  }

  function buildArchitectureNear(world: World, x: number, z: number) {
    for (const camp of world.camps) {
      if (campsBuilt.has(camp.id)) continue;
      if (Math.hypot(camp.x - x, camp.z - z) > CAMP_ARCH_RADIUS) continue;
      campsBuilt.add(camp.id);
      addArchPart(createArchitecture(scene, M, [camp], SUMMIT_OUTPOST, "camps"));
    }
    if (!summitBuilt && Math.hypot(SUMMIT_OUTPOST.x - x, SUMMIT_OUTPOST.z - z) <= SUMMIT_ARCH_RADIUS) {
      summitBuilt = true;
      addArchPart(createArchitecture(scene, M, [], SUMMIT_OUTPOST, "summit"));
    }
  }

  function render(world: World, view: View, dt: number) {
    if (!planted) {
      mark("plant-start");
      env.plant(world.scatter.props);
      mark("plant-done");
      mark("architecture-start");
      buildArchitectureNear(world, world.player.body.x, world.player.body.z);
      mark("architecture-done");
      planted = true;
    } else if (debug) {
      buildArchitectureNear(world, debug.target.x, debug.target.z);
      buildArchitectureNear(world, debug.position.x, debug.position.z);
    } else {
      buildArchitectureNear(world, world.player.body.x, world.player.body.z);
    }
    const siege = world.siege;
    const summitCleared = world.camps.some((c) => c.id === "summit" && c.cleared);
    for (const part of architectures) part.update(world.time, dt);
    for (const part of architectures) {
      for (const camp of world.camps) {
        part.setCleared(camp.id, camp.cleared);
        // WP3 寨门：门板开合 + 门闩倒下（只有寨门据点的 camps 批次有门）。
        if (camp.id === "stockade") part.setGate(siege.enabled, siege.gate.open, siege.gate.barBroken);
      }
      // WP4 望楼灯：清寨后单独熄灭，不跟着火盆只压暗。
      part.setTowerLampOff(siege.enabled && summitCleared);
    }

    const player = world.player;
    applyWeather(player, dt);
    ensureDummy(world);
    ensureGongs(world);
    const ringerInfo = siege.enabled ? siege.ringer : null;
    let edgeGong: { x: number; y: number; z: number; alerted: boolean; channel: number } | null = null;
    let edgeDist = Infinity;
    for (const gong of world.gongs) {
      const m = gongMeshes.get(gong.campId);
      if (!m) continue;
      const camp = world.camps.find((c) => c.id === gong.campId);
      const campCleared = !!camp?.cleared;
      const channel = gong.campId === "stockade" && ringerInfo && ringerInfo.alive ? ringerInfo.channel : 0;
      const alerted = gong.state === "alerted";
      m.root.setEnabled(gong.state !== "broken");
      m.disc.rotation.z = alerted ? Math.sin(world.time * 7) * 0.35 : 0;
      const gd = Math.hypot(gong.x - player.body.x, gong.z - player.body.z);
      // WP3 静音可见：默认关不显示；开启后 60 m 内未破的锣/望楼有高亮光柱与光晕（响锣/读条时更急）。
      // 7.5 m 内铜锣本身已在眼前，收起光柱/光晕，免得贴脸时糊住门楼。
      const highlight = siege.enabled && gong.state !== "broken" && !campCleared && gd <= 60;
      const showBeacon = highlight && gd >= 7.5;
      m.beam.setEnabled(showBeacon);
      m.halo.setEnabled(showBeacon);
      if (showBeacon) {
        const urgent = alerted || channel > 0;
        m.beamMat.alpha = urgent ? 0.36 + 0.1 * Math.sin(world.time * 9) : 0.17 + 0.04 * Math.sin(world.time *2.4);
        const pulse = urgent ? 0.9 + 0.14 * Math.sin(world.time * 8.5) : 0.62 + 0.06 * Math.sin(world.time * 3.1);
        m.halo.scaling.set(pulse, pulse, pulse);
        m.halo.rotation.z = world.time * (urgent ? 1.6 : 0.5);
      }
      if (highlight && gd < edgeDist) {
        edgeDist = gd;
        edgeGong = { x: gong.x, y: gong.y, z: gong.z, alerted, channel };
      }
    }
    updateGongEdge(world, view, edgeGong);
    if (dummyRoot && world.training) {
      dummyRoot.position.set(world.training.body.x, world.training.body.y, world.training.body.z);
      dummyRoot.setEnabled(!world.training.dead);
    }
    const seen = new Set<string>();
    for (const f of [player, ...world.enemies]) {
      if (f.dead) {
        const actor = actors.get(f.id);
        if (actor) {
          actor.root.setEnabled(false);
          if (actor.tag) actor.tag.style.display = "none";
        }
        continue;
      }
      seen.add(f.id);
      const distance = Math.hypot(f.body.x - player.body.x, f.body.z - player.body.z);
      if (f.team === "bandit" && distance > 72) {
        const hidden = actors.get(f.id);
        if (hidden) {
          hidden.root.setEnabled(false);
          if (hidden.tag) hidden.tag.style.display = "none";
        }
        continue;
      }
      let actor = actors.get(f.id);
      // 重生/重填后敌人是同 id 的新 Fighter 对象：旧 actor 绑着旧对象，必须丢弃重建，
      // 否则模型停在旧位置而新对象在出生点隐形攻击（玩家看到「没建模的敌人还能打到我」）。
      if (actor && actor.fighter !== f) {
        actor.root.dispose();
        if (actor.tag) actor.tag.remove();
        actors.delete(f.id);
        actor = undefined;
      }
      if (!actor) {
        actor = addActor(f);
        actors.set(f.id, actor);
      }
      actor.root.setEnabled(true);
      pose(actor, dt, world.time);
      if (actor.tag) {
        const p = project(f.body.x, f.body.y + (f.boss ? 2.85 : 1.95), f.body.z);
        const dist = Math.hypot(f.body.x - player.body.x, f.body.z - player.body.z);
        actor.tag.style.display = p.visible && dist < 55 ? "block" : "none";
        actor.tag.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -100%)`;
        const bar = actor.tag.querySelector("i b") as HTMLElement;
        if (bar) bar.style.width = `${Math.max(0, (f.hp / f.maxHp) * 100)}%`;
        const posture = actor.tag.querySelector("em b") as HTMLElement;
        if (posture) posture.style.width = `${Math.min(100, (f.posture / f.postureMax) * 100)}%`;
        actor.tag.classList.toggle("executable", f.executable > 0);
        // WP6 状态字：文字信号（不只靠颜色）——盾举/破、快刀连斩。
        if (f.kind === "shield-bandit" || f.kind === "swift-bandit") {
          const state = actor.tag.querySelector("u");
          if (state) {
            if (f.kind === "shield-bandit") {
              const up = f.shieldBroken <= 0;
              state.textContent = up ? "举盾" : "破盾";
              actor.tag.classList.toggle("shield-up", up);
              actor.tag.classList.toggle("shield-down", !up);
            } else {
              // 红刀收尾（第三刀不可格挡）是纯文字提示，不只靠音效/颜色。
              const finisher = f.phase === "windup" && f.attackKind === "red";
              state.textContent = finisher ? "红刀" : f.comboLeft > 0 ? "连斩" : "";
              actor.tag.classList.toggle("combo", f.comboLeft > 0 || finisher);
              actor.tag.classList.toggle("finisher", finisher);
            }
          }
        }
        // WP3 锣手头顶标记：守锣 / 敲锣读条（秒）/ 锣破——文字信号，不只靠声音。
        if (f.kind === "gong-ringer") {
          const state = actor.tag.querySelector("u");
          if (state) {
            const info = world.siege.ringer;
            const broken = world.gongs.find((g) => g.campId === "stockade")?.state === "broken";
            const channeling = !!info && info.alive && info.channel > 0 && !broken;
            state.textContent = broken ? "锣破" : channeling ? `敲锣 ${info.channel.toFixed(1)}` : "守锣";
            actor.tag.classList.toggle("ringing", channeling);
          }
        }
        // 寨门 PROBE：墙上弓手头顶标记，和普通弓手可区分（文字 + 蓝白色）。
        if (f.posted) {
          const state = actor.tag.querySelector("u");
          if (state) state.textContent = "墙上";
          actor.tag.classList.add("posted");
        }
        // v2 鞭缴械：状态字显示「缴械」（文字信号，不只靠颜色）；结束后还原为空。
        if (f.disarmed > 0 && f.kind !== "shield-bandit" && f.kind !== "swift-bandit" && f.kind !== "gong-ringer" && !f.posted) {
          const state = actor.tag.querySelector("u");
          if (state) state.textContent = "缴械";
          actor.tag.classList.add("disarmed");
        } else {
          actor.tag.classList.remove("disarmed");
        }
        // tempo：读枪·滑步准备态/滑步中显示独立药丸；不占用状态字 <u>，默认关恒空。
        const slipEl = actor.tag.querySelector("s.slip-word") as HTMLElement | null;
        if (slipEl) {
          const showSlip = world.tempoEnabled && f.team === "bandit"
            && (f.slipT > 0 || (f.slipReady && world.player.weapon === "spear" && dist <= 16));
          const slipText = showSlip ? "滑步" : "";
          if (slipEl.textContent !== slipText) slipEl.textContent = slipText;
        }
      }
    }
    for (const [id, actor] of actors) {
      if (seen.has(id)) continue;
      if (actor.fighter.team === "bandit" && actor.fighter.dead) continue;
      actor.root.setEnabled(false);
    }

    // 箭
    const live = new Set(world.arrows.map((a) => a.id));
    for (const [id, mesh] of arrowMeshes) {
      if (live.has(id)) continue;
      mesh.dispose();
      arrowMeshes.delete(id);
    }
    for (const arrow of world.arrows) {
      let mesh = arrowMeshes.get(arrow.id);
      if (!mesh) {
        mesh = CreateBox("arrow-" + arrow.id, { width: 0.04, height: 0.04, depth: 0.72 }, scene);
        mesh.material = arrowMat;
        arrowMeshes.set(arrow.id, mesh);
      }
      mesh.position.set(arrow.x, arrow.y, arrow.z);
      mesh.rotation.y = Math.atan2(arrow.vx, arrow.vz);
      mesh.rotation.x = -Math.atan2(arrow.vy, Math.hypot(arrow.vx, arrow.vz));
    }

    // 飘字
    for (let i = floaters.length - 1; i >= 0; i--) {
      const f = floaters[i];
      f.life -= dt;
      f.y += f.vy * dt;
      f.vy -= 1.2 * dt;
      if (f.life <= 0) {
        f.el.remove();
        floaters.splice(i, 1);
        continue;
      }
      const p = project(f.x, f.y, f.z);
      f.el.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -50%)`;
      f.el.style.opacity = String(Math.min(1, f.life * 1.6));
    }

    // 刀光：一次挥砍/弹反在镜头前划一道加性条带，不新增外部资产。
    if (fx.trail > 0) {
      const dirX = Math.sin(view.yaw);
      const dirZ = Math.cos(view.yaw);
      trail.setEnabled(true);
      trail.position.set(
        player.body.x + dirX * 1.15,
        player.body.y + 1.35,
        player.body.z + dirZ * 1.15,
      );
      trail.rotation.y = view.yaw;
      trail.rotation.z = Math.sin(world.time * 34) * 0.45;
      trail.scaling.set(1 + fx.trail * 5, 1, 1);
      trailMat.alpha = Math.min(0.75, fx.trail * 4);
    } else {
      trail.setEnabled(false);
    }

    // 受击方向弧形提示：相对镜头朝向旋转，不用颜色单独表意。
    if (fx.hitDirLife > 0) {
      const rel = fx.hitDir - view.yaw;
      hitDirEl.style.display = "block";
      hitDirEl.style.transform = `translate(-50%, -50%) rotate(${rel}rad)`;
      hitDirEl.style.opacity = String(Math.min(1, fx.hitDirLife));
    } else {
      hitDirEl.style.display = "none";
    }

    placeCamera(player, view, dt);
    if (debug) {
      camera.position.copyFrom(debug.position);
      camera.setTarget(debug.target);
    }
    updateSecrets(world);
    env.update(world.time, dt);
    scene.render();
  }

  function feedback(event: Readonly<{
    kind: "swing" | "hit" | "block" | "shieldBlock" | "shieldBreak" | "disarm" | "parry" | "guardBreak" | "execute" | "kill" | "campCleared" | "bossIntro" | "hurt";
    x?: number; y?: number; z?: number;
    damage?: number;
    fromX?: number; fromZ?: number;
    riposte?: boolean;
    interrupt?: boolean;
  }>) {
    const strong = isTouch;
    const shake = (amount: number) => {
      if (!fx.shakeEnabled) return;
      fx.shake = Math.max(fx.shake, strong ? amount * 0.4 : amount);
    };
    switch (event.kind) {
      case "swing":
        fx.trail = Math.max(fx.trail, 0.12);
        break;
      case "hit":
        if (event.x !== undefined && event.y !== undefined && event.z !== undefined) hitSpark(event.x, event.y, event.z, !!event.riposte || !!event.interrupt);
        if (event.riposte) {
          // v2 剑反击：更重的顿帧 + 飘字「反击」，让弹反后的那一刀有回报感。
          fx.hitstop = Math.max(fx.hitstop, 0.08);
          shake(0.3);
          fx.trail = 0.22;
          if (event.x !== undefined && event.y !== undefined && event.z !== undefined) {
            floatText(event.x, event.y + 0.98, event.z, `反击 -${Math.round(event.damage ?? 0)}`, "riposte");
          }
        } else {
          fx.hitstop = Math.max(fx.hitstop, event.interrupt ? 0.055 : 0.035);
          shake(event.interrupt ? 0.2 : 0.12);
          fx.trail = 0.14;
          if (event.x !== undefined && event.y !== undefined && event.z !== undefined) {
            floatText(event.x, event.y + 0.72, event.z, event.interrupt ? `打断 -${Math.round(event.damage ?? 0)}` : `-${Math.round(event.damage ?? 0)}`, event.interrupt ? "interrupt" : "hit");
          }
        }
        break;
      case "hurt":
        fx.hitstop = Math.max(fx.hitstop, 0.05);
        shake(0.2);
        if (event.fromX !== undefined && event.fromZ !== undefined) {
          fx.hitDir = Math.atan2(event.fromX - (event.x ?? 0), event.fromZ - (event.z ?? 0));
          fx.hitDirLife = 1.1;
        }
        break;
      case "block":
        fx.hitstop = Math.max(fx.hitstop, 0.045);
        shake(0.16);
        break;
      case "shieldBlock":
        // 被盾挡下：短促金属声 + 飘字「盾挡」，告诉玩家换重击/绕后/鞭扫。
        fx.hitstop = Math.max(fx.hitstop, 0.03);
        if (event.x !== undefined && event.y !== undefined && event.z !== undefined) {
          floatText(event.x, event.y + 0.55, event.z, "盾挡", "block");
        }
        break;
      case "shieldBreak":
        fx.hitstop = Math.max(fx.hitstop, 0.07);
        shake(0.24);
        if (event.x !== undefined && event.y !== undefined && event.z !== undefined) {
          floatText(event.x, event.y + 0.55, event.z, "破盾", "shield");
        }
        break;
      case "disarm":
        // v2 鞭缴械：短促顿帧 + 飘字「缴械」。
        fx.hitstop = Math.max(fx.hitstop, 0.07);
        shake(0.24);
        if (event.x !== undefined && event.y !== undefined && event.z !== undefined) {
          floatText(event.x, event.y + 0.98, event.z, "缴械", "disarm");
        }
        break;
      case "parry":
        fx.hitstop = Math.max(fx.hitstop, 0.09);
        shake(0.28);
        fx.trail = 0.2;
        if (event.x !== undefined && event.y !== undefined && event.z !== undefined) hitSpark(event.x, event.y, event.z, true);
        break;
      case "guardBreak":
        fx.hitstop = Math.max(fx.hitstop, 0.12);
        shake(0.35);
        break;
      case "execute":
        fx.slowmo = Math.max(fx.slowmo, 0.4);
        shake(0.4);
        break;
      case "kill":
        fx.hitstop = Math.max(fx.hitstop, 0.06);
        shake(0.18);
        break;
      case "campCleared":
        fx.freeze = Math.max(fx.freeze, 1.0);
        break;
      case "bossIntro":
        fx.freeze = Math.max(fx.freeze, 0.8);
        shake(0.3);
        break;
    }
  }

  function feedbackStep(dt: number) {
    if (fx.hitstop > 0) {
      fx.hitstop = Math.max(0, fx.hitstop - dt);
      return 0;
    }
    if (fx.freeze > 0) {
      fx.freeze = Math.max(0, fx.freeze - dt);
      return 0;
    }
    fx.shake = Math.max(0, fx.shake - dt * 0.9);
    fx.shakeX = (Math.random() - 0.5) * fx.shake;
    fx.shakeY = (Math.random() - 0.5) * fx.shake;
    fx.trail = Math.max(0, fx.trail - dt);
    fx.hitDirLife = Math.max(0, fx.hitDirLife - dt);
    if (fx.slowmo > 0) {
      fx.slowmo = Math.max(0, fx.slowmo - dt);
      return 0.35;
    }
    return 1;
  }

  return {
    scene,
    engine,
    camera,
    render,
    project,
    feedback,
    feedbackStep,
    setShakeEnabled(enabled: boolean) {
      fx.shakeEnabled = enabled;
      if (!enabled) fx.shake = 0;
    },
    secrets() {
      return secretNodes.map((node) => ({
        id: node.id,
        kind: node.kind,
        dist: Math.hypot(node.x - secretPlayerX, node.z - secretPlayerZ),
        propEnabled: node.prop.some((m) => m.isEnabled()),
        clueEnabled: node.clue.isEnabled(),
        discovered: node.discovered,
      }));
    },
    previewProps(world: World) {
      for (const mesh of propPreview) mesh.dispose();
      propPreview = [];
      const kinds: PropKind[] = ["signpost", "gong", "shrine", "stele", "gourd", "bones", "gate-flag"];
      const p = world.player.body;
      kinds.forEach((kind, i) => {
        const a = (i / kinds.length) * Math.PI * 2;
        const x = p.x + Math.cos(a) * 3.2;
        const z = p.z + Math.sin(a) * 3.2;
        const y = heightAt(x, z);
        propPreview.push(...createProp(scene, M, kind, x, y, z));
      });
    },
    resize: () => engine.resize(),
    setWeatherEnabled(enabled: boolean) {
      weatherEnabled = enabled;
    },
    syncBattle(state: BattleState | null, dt: number) {
      if (!state) {
        if (battleRender) {
          battleRender.dispose();
          battleRender = null;
        }
        return;
      }
      if (!battleRender) battleRender = createBattlefield(scene, M);
      battleRender.setEnabled(true);
      battleRender.update(dt, state);
    },
    get battle() {
      return battleRender ? battleRender.snapshot : BATTLE_OFF;
    },
    get weather() {
      return {
        enabled: weatherEnabled,
        zone: weatherState.zone,
        fogStart: weatherState.fogStart,
        fogEnd: weatherState.fogEnd,
        snow: weatherState.snow,
        snowActive,
        snowCount,
      };
    },
    debugCamera(position, target = { x: 0, y: 0, z: 0 }) {
      debug = position ? { position: new Vector3(position.x, position.y, position.z), target: new Vector3(target.x, target.y, target.z) } : null;
    },
    quality: {
      choice,
      get tier() {
        return currentConfig.tier;
      },
      deviceTier,
      rendererName: shortRendererName(deviceInfo),
      get config() {
        return currentConfig;
      },
      applyTier,
    },
  };
}
