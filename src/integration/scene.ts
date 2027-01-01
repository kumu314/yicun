import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { ActorId, BattleEvent, BattleView, Intent, WeaponId } from "../../contracts/v2/realtime.ts";
import { makeBattleCamera, type CameraMode } from "../ui/camera";
import { obstacles, threatShapes, totalTicks, yard } from "../engine/index.ts";
import { bladeShape, weapons } from "../engine/weapons.ts";
import { arrowHitRadius, arrowRange } from "../engine/projectiles.ts";
import { campaignStages } from "../engine/campaign.ts";
import type { Sector } from "../engine/geometry.ts";
import { corridorMesh, sectorMesh } from "./threat";
import { loadArtwork, mountArms, mountFigure } from "./artwork";
import { applyBackdrop, type BackdropId } from "./backdrops";
import { makeTrail } from "./trail.ts";

const clipNames = { sword: "sword_cut", spear: "spear_thrust", whip: "whip_cast", bow: "bow_draw" };

export async function makeStage(canvas: HTMLCanvasElement, backdropId: BackdropId = "station") {
  const engine = new Engine(canvas, true, { stencil: true, powerPreference: "high-performance" });
  engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio, 1.5));
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0.81, 0.84, 0.80, 1);
  scene.fogMode = Scene.FOGMODE_LINEAR;
  scene.fogStart = 14;
  scene.fogEnd = 52;
  scene.fogColor = new Color3(0.78, 0.83, 0.79);
  new HemisphericLight("sky", new Vector3(0, 1, 0), scene).intensity = 1.18;
  new DirectionalLight("sun", new Vector3(-0.5, -1, 0.4), scene).intensity = 0.85;

  // 战斗背景只换渲染氛围与场地外装饰：yard / obstacles / 扇区一概不动。
  let backdrop = applyBackdrop(scene, backdropId);

  const art = await loadArtwork(scene);
  const cameraPickGeometry = new Map<AbstractMesh, AbstractMesh>();
  const blockers = obstacles.map((obstacle) => {
    const mesh = art.station.meshes.find((item) => item.name === obstacle.id);
    if (!mesh) throw Error("Missing station collision reference: " + obstacle.id);
    mesh.computeWorldMatrix(true);
    const { centerWorld, extendSizeWorld } = mesh.getBoundingInfo().boundingBox;
    const errors = [
      centerWorld.x - obstacle.x, centerWorld.z - obstacle.z,
      centerWorld.y - obstacle.height / 2, extendSizeWorld.x * 2 - obstacle.width,
      extendSizeWorld.z * 2 - obstacle.depth, extendSizeWorld.y * 2 - obstacle.height,
    ];
    if (errors.some((error) => Math.abs(error) > 0.006)) {
      throw Error("Station collision reference differs from the engine: " + obstacle.id);
    }
    // The art can bevel/recess the pillar surface without altering its documented
    // logical envelope. Keep the camera's original rectangular ray geometry;
    // actual visual mesh is still the fade target and the engine owns collision.
    const proxy = CreateBox("camera-contract-" + obstacle.id, {
      width: obstacle.width, height: obstacle.height, depth: obstacle.depth,
    }, scene);
    proxy.position.set(obstacle.x, obstacle.height / 2, obstacle.z);
    proxy.isVisible = false;
    proxy.isPickable = false;
    proxy.checkCollisions = false;
    proxy.computeWorldMatrix(true);
    cameraPickGeometry.set(mesh, proxy);
    return mesh;
  });
  blockers.push(...art.station.meshes.filter((mesh) => /^(portico-beam|roof-ridge|tiled_eave)/.test(mesh.name)));

  // 院子地台按碰撞边界拉伸（#79）。站点资产仍按 13.6 × 12.4 导出，
  // 两翼放宽后地面要跟着长到新墙根，否则玩家会走出土色地台。
  // 用实模世界包围盒做基准：D 以后按新尺寸重导 station.glb，这里自动退化为 1 倍。
  const courtyard = art.station.meshes.find((mesh) => mesh.name === "courtyard");
  if (!courtyard) throw Error("Missing station ground: courtyard");
  courtyard.computeWorldMatrix(true);
  const ground = courtyard.getBoundingInfo().boundingBox.extendSizeWorld;
  courtyard.scaling.x *= (yard.maxX - yard.minX) / (ground.x * 2);
  courtyard.scaling.z *= (yard.maxZ - yard.minZ) / (ground.z * 2);

  const camera = makeBattleCamera(scene, blockers, canvas, cameraPickGeometry);
  // 山路世界与战斗世界共用 scene，但空间上远隔（+Z 120），切相机即可换场，
  // 战斗节点与回放基线完全不动。trail 默认隐藏，只有闯关行走段启用。
  const trail = makeTrail(scene, art.figures, campaignStages);
  const battleCamera = scene.activeCamera;
  // 雾是 scene 级参数，两个世界必须各用一套：
  // 战斗世界 14–52 米用来收边、藏住背景板接缝；山路是远景山峦，
  // 沿用同一套雾会把 20 米外的山头整片刷成背景色（实机截图上表现为一片灰白）。
  const battleFog = { start: scene.fogStart, end: scene.fogEnd };
  const trailFog = { start: 34, end: 150 };
  trail.hide();
  function enterTrail() {
    trail.show();
    scene.activeCamera = trail.camera;
    scene.fogStart = trailFog.start;
    scene.fogEnd = trailFog.end;
  }
  function leaveTrail() {
    trail.hide();
    scene.activeCamera = battleCamera;
    scene.fogStart = battleFog.start;
    scene.fogEnd = battleFog.end;
  }

  function material(name: string, hex: string) {
    const mat = new StandardMaterial(name, scene);
    mat.diffuseColor = Color3.FromHexString(hex);
    mat.specularColor = Color3.Black();
    return mat;
  }
  const linen = material("linen", "#E5D9BA");
  const iron = material("steel", "#CBD8CF");
  const cinnabar = material("vermilion", "#AB4334");
  const shadow = material("contact-shadow", "#797766");
  shadow.alpha = 0.35;
  const enemyRobes = {
    "spear-guard": Color3.FromHexString("#A34F38"),
    "saber-bandit": Color3.FromHexString("#866739"),
    archer: Color3.FromHexString("#505D7E"),
  };
  // 闯关匪首：金袍 + 放大体型，和普通枪手一眼可分。
  const bossRobe = Color3.FromHexString("#C8A23C");
  const enemyWeapons: Record<keyof typeof enemyRobes, WeaponId> = {
    "spear-guard": "spear",
    "saber-bandit": "sword",
    archer: "bow",
  };

  function fighter(label: string, tint?: Color3) {
    const root = new TransformNode(label, scene);
    const footprint = CreateSphere("contact-shadow", { segments: 10, diameter: 1 }, scene);
    footprint.position.y = 0.012;
    footprint.scaling.set(0.75, 0.016, 0.48);
    footprint.material = shadow;
    footprint.parent = root;
    const model = mountFigure(art.figures, label, root, tint);
    const hand = new TransformNode("weapon-hand-r", scene);
    hand.parent = root;
    const handL = new TransformNode("weapon-hand-l", scene);
    handL.parent = root;
    handL.rotationQuaternion = new Quaternion();
    const arms = mountArms(art.arms, label, hand);
    // #51 验收约定：弓挂左手（bow_draw 左手持弓、右手拉弦）。
    // 之前这里用 CreateTube 拼了一根 0.98 m 的管 + 一块方板当弦，成品弓一直没用上。
    arms.bow.parent = handL;
    // 成品弦只有 6 mm 粗，游戏镜头下角色约 190 px 高，换算不到 1 像素，等于没有弦——
    // 弓于是读起来像一根弯棍。这里用两段细杆拼出可见的弦，同时用它表现拉弦。
    const string = [
      CreateBox("bow-string-a", { width: 0.013, height: 0.013, depth: 1 }, scene),
      CreateBox("bow-string-b", { width: 0.013, height: 0.013, depth: 1 }, scene),
    ];
    for (const segment of string) {
      segment.parent = arms.bow;
      segment.material = linen;
      segment.rotationQuaternion = new Quaternion();
      segment.isPickable = false;
    }
    for (const mesh of arms.bow.getChildMeshes()) {
      if (mesh.name.endsWith("bow_string")) mesh.setEnabled(false);
    }
    const nocked = CreateBox("bow-arrow", { width: 0.025, height: 0.025, depth: 0.62 }, scene);
    nocked.parent = arms.bow;
    nocked.material = tint ? cinnabar : iron;
    nocked.isPickable = false;
    // 鞭同样改用 arms.glb 的成品件（#51 一并推迟的那半）：鞭挂右手。
    arms.whip.parent = hand;
    const equipment: Record<WeaponId, TransformNode[]> = {
      spear: [arms.spear], sword: [arms.sword], whip: [arms.whip],
      bow: [arms.bow, ...string, nocked],
    };
    return { root, model, hand, handL, equipment, string, nocked };
  }

  const hero = fighter("traveller");
  const fighters = new Map<ActorId, {
    body: typeof hero;
    warnings: Map<Intent["kind"], Mesh>;
    lastX: number;
    lastZ: number;
    walkAt: number;
  }>();
  const arrows = new Map<string, Mesh>();
  const warning = material("danger-ink", "#BA4B36");
  warning.alpha = 0.58;
  warning.backFaceCulling = false;
  warning.emissiveColor = Color3.FromHexString("#763125");
  const slash = material("blade-ink", "#E6EAD5");
  slash.alpha = 0.48;
  slash.backFaceCulling = false;
  slash.emissiveColor = Color3.FromHexString("#9EB2A2");
  // #76：弓的射程指示。弓的判定是 12 米长、半角 0.12 弧度的窄条，
  // 之前只在「有效步」画一帧就消失，玩家无从判断能不能射中。
  const aimTrace = material("aim-trace", "#7FD6C2");
  aimTrace.alpha = 0.3;
  aimTrace.backFaceCulling = false;
  aimTrace.emissiveColor = Color3.FromHexString("#3E8C7C");

  function groundSector(name: string, shape: Sector, finish: StandardMaterial) {
    const mesh = new Mesh(name, scene);
    const { positions, indices } = sectorMesh(shape);
    const data = new VertexData();
    data.positions = positions;
    data.indices = indices;
    data.normals = Array.from({ length: positions.length }, (_, i) => i % 3 === 1 ? 1 : 0);
    data.applyToMesh(mesh);
    mesh.material = finish;
    return mesh;
  }
  // #102 F1：弓瞄准带用命中走廊（贴地矩形 + 远端半圆），宽度与判定共用 arrowHitRadius。
  function groundCorridor(name: string, corridor: { halfWidth: number; near: number; far: number }, finish: StandardMaterial) {
    const mesh = new Mesh(name, scene);
    const { positions, indices } = corridorMesh(corridor);
    const data = new VertexData();
    data.positions = positions;
    data.indices = indices;
    data.normals = Array.from({ length: positions.length }, (_, i) => i % 3 === 1 ? 1 : 0);
    data.applyToMesh(mesh);
    mesh.material = finish;
    return mesh;
  }
  const bladeMarks = new Map<WeaponId, Mesh>();
  let bowAim: Mesh | null = null;
  const attacks = new Map<ActorId, { tick: number; weapon: WeaponId }>();
  const reactions = new Map<ActorId, { tick: number; clip: "sword_parry" | "hit" }>();
  const inverse = new Matrix();

  // 弓的局部尺寸取自 arms.glb：弓弭在 y=±0.69，弦在 z=-0.098，弓腹朝 +Z（箭道）。
  const BOW_TIP_Y = 0.69;
  const BOW_STRING_Z = -0.098;
  const BOW_DRAW_Z = 0.26; // 满弦时弦心向 -Z 后移的距离
  const BOW_CANT = 0.42;   // 弓的横倾角（弧度），让正后方也能看见弓面
  const bowA = new Vector3();
  const bowB = new Vector3();
  const bowMid = new Vector3();
  const bowDir = new Vector3();
  function stretch(segment: Mesh, a: Vector3, b: Vector3) {
    bowDir.copyFrom(b).subtractInPlace(a);
    const length = bowDir.length();
    segment.position.copyFrom(a).addInPlace(b).scaleInPlace(0.5);
    Vector3.NormalizeToRef(bowDir, bowDir);
    Quaternion.FromUnitVectorsToRef(Vector3.Forward(), bowDir, segment.rotationQuaternion!);
    segment.scaling.z = Math.max(length, 0.001);
  }

  function pose(
    figure: typeof hero,
    actor: BattleView["player"],
    weapon: WeaponId,
    step: number,
    walking: boolean,
    weaponYaw: number,
    action?: { name: string; progress: number },
    draw = 0,
  ) {
    figure.root.position.set(actor.position.x, 0, actor.position.z);
    figure.root.rotation.y = actor.yaw;
    for (const [id, nodes] of Object.entries(figure.equipment)) {
      for (const node of nodes) node.setEnabled(id === weapon);
    }

    const reaction = reactions.get(actor.id);
    const age = reaction ? step - reaction.tick : Infinity;
    const clip = action ?? (reaction && age >= 0 && age < 13
      ? { name: reaction.clip, progress: (age + 2) / 15 }
      : { name: "idle", progress: (step % 60) / 60 });
    figure.model.animate(clip.name, clip.progress, walking ? (step % 32) / 32 : 0);
    figure.root.computeWorldMatrix(true).invertToRef(inverse);
    figure.model.socket.computeWorldMatrix(true);
    Vector3.TransformCoordinatesToRef(figure.model.socket.getAbsolutePosition(), inverse, figure.hand.position);
    figure.model.socketL.computeWorldMatrix(true);
    Vector3.TransformCoordinatesToRef(figure.model.socketL.getAbsolutePosition(), inverse, figure.handL.position);
    figure.hand.rotation.x = action ? -0.22 + 0.35 * Math.sin(Math.PI * action.progress) : -0.19;
    const sway = action && (weapon === "sword" || weapon === "whip") ? -0.8 + 1.6 * action.progress : 0;
    figure.hand.rotation.y = weaponYaw - actor.yaw + sway;
    // 弓不参与挥砍式的前后俯仰：弓身保持竖直、只跟随瞄准朝向，否则读起来像在挥棍。
    // 再叠一点横倾（cant）：正后方看过去竖直的弓只有一个侧棱（实测屏幕上仅 9 px 宽），
    // 倾斜后弓面才露出来，玩家才认得出那是弓。
    Quaternion.RotationYawPitchRollToRef(
      weaponYaw - actor.yaw, 0, BOW_CANT, figure.handL.rotationQuaternion!,
    );

    // 拉弦：弦心按 draw 后移，两段细杆拼成 V；开弓期间箭在弦上。
    if (weapon === "bow") {
      const pull = BOW_STRING_Z - BOW_DRAW_Z * draw;
      bowA.set(0, BOW_TIP_Y, BOW_STRING_Z);
      bowB.set(0, -BOW_TIP_Y, BOW_STRING_Z);
      bowMid.set(0, 0, pull);
      stretch(figure.string[0], bowA, bowMid);
      stretch(figure.string[1], bowMid, bowB);
      figure.nocked.setEnabled(draw > 0.02);
      figure.nocked.position.set(0, 0, pull + 0.31);
    }
  }

  function render(
    view: BattleView, moving: boolean, strikeYaw: number, viewYaw: number, cameraMode: CameraMode,
  ) {
    if (!view.tick) {
      attacks.clear();
      reactions.clear();
    }
    const step = Math.max(0, view.tick - 1);
    const player = view.player;
    const attack = attacks.get(player.id);
    const playerAction = attack && view.attackPhase !== "idle" ? {
      name: clipNames[attack.weapon],
      progress: Math.min(1, (step - attack.tick) / totalTicks(attack.weapon)),
    } : undefined;
    const showingStrike = view.attackPhase === "windup" || view.attackPhase === "active";
    // 开弓进度：只在起手窗内累积，放箭（active）瞬间归零，箭随即交给弹道层。
    const playerDraw = attack && attack.weapon === "bow" && view.attackPhase === "windup"
      ? Math.min(1, Math.max(0, (step - attack.tick) / weapons.bow.windup))
      : 0;
    pose(hero, player, view.shownWeapon, step, moving, showingStrike ? strikeYaw : player.yaw, playerAction, playerDraw);
    for (const mesh of hero.model.meshes) mesh.isVisible = cameraMode !== "first";

    for (const mesh of bladeMarks.values()) mesh.setEnabled(false);
    // 持弓时常显真实命中走廊：出招中不显示（此时已冻结落点，别再给假信号）。
    if (view.shownWeapon === "bow" && !attack) {
      if (!bowAim) bowAim = groundCorridor("bow-aim", {
        halfWidth: arrowHitRadius,
        near: 0.4,
        far: arrowRange,
      }, aimTrace);
      bowAim.setEnabled(true);
      bowAim.position.set(player.position.x, 0.033, player.position.z);
      bowAim.rotation.y = player.yaw;
    } else if (bowAim) {
      bowAim.setEnabled(false);
    }
    if (attack && view.attackPhase === "active" && attack.weapon !== "bow") {
      let mark = bladeMarks.get(attack.weapon);
      if (!mark) {
        mark = groundSector(attack.weapon + "-sweep", bladeShape(attack.weapon), slash);
        bladeMarks.set(attack.weapon, mark);
      }
      mark.setEnabled(true);
      mark.position.set(player.position.x, 0.039, player.position.z);
      mark.rotation.y = strikeYaw;
    }

    for (const [id, actor] of fighters) {
      if (view.enemies.some((enemy) => enemy.id === id)) continue;
      actor.body.model.dispose();
      actor.body.root.dispose();
      for (const mesh of actor.warnings.values()) mesh.dispose();
      fighters.delete(id);
    }
    for (const enemy of view.enemies) {
      const { x, z } = enemy.position;
      let actor = fighters.get(enemy.id);
      if (!actor) {
        actor = {
          body: fighter(enemy.id, enemy.boss ? bossRobe : enemyRobes[enemy.archetype]),
          warnings: new Map(), lastX: x, lastZ: z, walkAt: -2,
        };
        actor.body.root.scaling.setAll(enemy.boss ? 1.28 : 1);
        fighters.set(enemy.id, actor);
      }
      actor.body.root.setEnabled(enemy.hp > 0);
      if (x !== actor.lastX || z !== actor.lastZ) actor.walkAt = step;
      actor.lastX = x;
      actor.lastZ = z;
      if (!view.tick) actor.walkAt = -2;
      const intent = view.intents.find((item) => item.actorId === enemy.id);
      const weapon = enemyWeapons[enemy.archetype];
      const contact = intent?.kind === "shot" ? intent.aimLocksAt : intent?.impactAt;
      const action = intent && contact !== undefined ? {
        name: intent.kind === "sweep" ? "sword_cut" : clipNames[weapon],
        progress: Math.min(0.44, 0.32 * (step - intent.startsAt) / Math.max(1, contact - intent.startsAt)),
      } : undefined;
      const enemyDraw = intent?.kind === "shot" && step < intent.aimLocksAt
        ? Math.min(1, Math.max(0, (step - intent.startsAt) / Math.max(1, intent.aimLocksAt - intent.startsAt)))
        : 0;
      pose(actor.body, enemy, weapon, step, step - actor.walkAt < 2, enemy.yaw, action, enemyDraw);
      for (const mesh of actor.warnings.values()) mesh.setEnabled(false);
      if (intent && enemy.hp > 0 && (intent.kind !== "shot" || step < intent.aimLocksAt)) {
        let mesh = actor.warnings.get(intent.kind);
        if (!mesh) {
          mesh = groundSector(intent.kind + "-warning", threatShapes[intent.kind], warning);
          actor.warnings.set(intent.kind, mesh);
        }
        mesh.setEnabled(true);
        mesh.position.set(x, 0.036, z);
        mesh.rotation.y = intent.aimYaw;
      }
    }

    const flying = view.projectiles ?? [];
    for (const [id, mesh] of arrows) {
      if (flying.some((arrow) => arrow.id === id)) continue;
      mesh.dispose();
      arrows.delete(id);
    }
    for (const arrow of flying) {
      let mesh = arrows.get(arrow.id);
      if (!mesh) {
        mesh = CreateBox("arrow", { width: 0.025, height: 0.025, depth: 0.65 }, scene);
        mesh.material = arrow.actorId === player.id ? iron : cinnabar;
        arrows.set(arrow.id, mesh);
      }
      mesh.position.set(arrow.position.x, 1.2, arrow.position.z);
      mesh.rotation.y = arrow.yaw;
    }
    const distance = camera.place(player.position, viewYaw, cameraMode);
    scene.render();
    return distance;
  }

  return {
    scene,
    get backdropId() {
      return backdrop.id;
    },
    setBackdrop(id: BackdropId) {
      if (id === backdrop.id) return;
      backdrop.dispose();
      backdrop = applyBackdrop(scene, id);
    },
    render,
    trail,
    enterTrail,
    leaveTrail,
    renderTrail(dtMs: number) {
      trail.update(dtMs);
      scene.render();
    },
    groundPoint: camera.groundPoint,
    cameraPose: camera.pose,
    record(events: readonly BattleEvent[]) {
      for (const event of events) {
        if (event.kind === "attackStart") attacks.set(event.actorId, event);
        if (event.kind === "hit") reactions.set(event.targetId, { tick: event.tick, clip: "hit" });
        if (event.kind === "parry") reactions.set(event.actorId, { tick: event.tick, clip: "sword_parry" });
      }
    },
    loop: (frame: () => void) => engine.runRenderLoop(frame),
    resize: () => engine.resize(),
  };
}
