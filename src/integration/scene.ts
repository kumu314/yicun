import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { CreateTube } from "@babylonjs/core/Meshes/Builders/tubeBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { sectorMesh } from "./threat";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { ActorId, BattleView, Intent, WeaponId } from "../../contracts/v2/realtime.ts";
import { makeBattleCamera, type CameraMode } from "../ui/camera";
import { obstacles, threatShapes, yard } from "../engine/index.ts";

export function makeStage(canvas: HTMLCanvasElement) {
  const engine = new Engine(canvas, true, {
    stencil: true,
    powerPreference: "high-performance",
  });
  engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio, 1.5));
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0.82, 0.85, 0.81, 1);
  scene.fogMode = Scene.FOGMODE_LINEAR;
  scene.fogStart = 14;
  scene.fogEnd = 51;
  scene.fogColor = new Color3(0.75, 0.8, 0.76);
  new HemisphericLight("sky", new Vector3(0, 1, 0), scene).intensity = 0.73;
  new DirectionalLight("sun", new Vector3(-0.5, -1, 0.4), scene).intensity =
    0.46;
  function material(name: string, hex: string) {
    const mat = new StandardMaterial(name, scene);
    mat.diffuseColor = Color3.FromHexString(hex);
    mat.specularColor = Color3.Black();
    return mat;
  }
  const ink = material("charcoal", "#343F3C"),
    slate = material("tile", "#515F5B");
  const stone = material("stone", "#ADB1A0"),
    paper = material("linen", "#E5D9BA");
  const earth = material("packed-earth", "#C5BDA4"),
    red = material("vermilion", "#AB4334");
  const timber = material("aged-timber", "#6E6050"),
    blue = material("teal-robe", "#384F53");
  const iron = material("steel", "#C1CDCA"),
    shadow = material("contact-shadow", "#928F7C");
  const enemyRobes = {
    "spear-guard": red,
    "saber-bandit": material("bandit-ochre", "#805735"),
    archer: material("archer-slate", "#4C5769"),
  };
  const enemyWeapons: Record<keyof typeof enemyRobes, WeaponId> = {
    "spear-guard": "spear", "saber-bandit": "sword", archer: "bow",
  };
  function box(
    name: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    mat: StandardMaterial,
    parent?: TransformNode,
  ) {
    const m = CreateBox(name, { width: w, height: h, depth: d }, scene);
    m.position.set(x, y, z);
    m.material = mat;
    if (parent) m.parent = parent;
    return m;
  }
  function cone(
    name: string,
    x: number,
    y: number,
    z: number,
    bottom: number,
    top: number,
    h: number,
    mat: StandardMaterial,
    segments = 8,
    parent?: TransformNode,
  ) {
    const m = CreateCylinder(
      name,
      {
        diameterBottom: bottom,
        diameterTop: top,
        height: h,
        tessellation: segments,
      },
      scene,
    );
    m.position.set(x, y, z);
    m.material = mat;
    if (parent) m.parent = parent;
    return m;
  }
  function oval(
    name: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    mat: StandardMaterial,
    parent?: TransformNode,
  ) {
    const m = CreateSphere(name, { segments: 10, diameter: 1 }, scene);
    m.scaling.set(w, h, d);
    m.position.set(x, y, z);
    m.material = mat;
    if (parent) m.parent = parent;
    return m;
  }
  box("mountain-path", 0, -0.32, 0, 120, 0.45, 110, stone);
  box(
    "courtyard",
    0,
    -0.085,
    0,
    yard.halfWidth * 2,
    0.17,
    yard.halfDepth * 2,
    earth,
  );
  const blockers = obstacles.map((o) =>
    box(
      o.id,
      o.x,
      o.height / 2,
      o.z,
      o.width,
      o.height,
      o.depth,
      o.height > 2 ? timber : stone,
    ),
  );
  for (const side of [-1, 1]) {
    box(
      "yard-edge",
      side * yard.halfWidth,
      0.05,
      0,
      0.15,
      0.1,
      yard.halfDepth * 2,
      slate,
    );
    box(
      "end-cap",
      0,
      0.05,
      side * yard.halfDepth,
      yard.halfWidth * 2,
      0.1,
      0.15,
      slate,
    );
    box("lintel", side * 1.65, 2.57, 3.9, 0.85, 0.18, 0.65, timber).rotation.z =
      side * 0.42;
  }
  for (let i = 0; i < 11; i++) {
    for (const side of [-1, 1])
      box(
        "stone-path-edge",
        side * 2.85,
        0.011,
        -5.0 + i * 0.92,
        0.15,
        0.022,
        0.55,
        stone,
      );
  }
  blockers.push(
    box("portico-beam", 0, 2.91, 3.9, 5.65, 0.28, 0.66, timber),
  );
  for (const side of [-1, 1]) {
    const roof = box(
      "portico-eaves",
      0,
      3.3,
      3.9 + side * 0.44,
      6.1,
      0.19,
      1.1,
      slate,
    );
    roof.rotation.x = side * 0.32;
    blockers.push(roof);
  }
  blockers.push(box("ridge", 0, 3.53, 3.9, 6.26, 0.17, 0.2, ink));
  for (const x of [-1.58, 1.58]) {
    box("lantern-cord", x, 2.62, 3.55, 0.028, 0.55, 0.028, timber);
    cone("lantern", x, 2.27, 3.55, 0.28, 0.28, 0.38, red);
    box("lantern-base", x, 2.06, 3.55, 0.25, 0.06, 0.25, ink);
  }
  // Scenery beyond the walkable court. It never enters simulation collision.
  const mists = ["#677C78", "#81948C", "#9CAA9E"].map((c, i) =>
    material("ridge-" + i, c),
  );
  for (let i = 0; i < 39; i++) {
    const angle = i * 2.39996,
      radius = 20 + (i % 3) * 7,
      h = 8 + ((i * 17) % 9);
    const peak = cone(
      "distant-crag",
      Math.sin(angle) * radius,
      h * 0.36 - 2,
      Math.cos(angle) * radius,
      10 + (i % 5) * 1.7,
      1,
      h,
      mists[i % 3],
      5,
    );
    peak.rotation.z = Math.sin(i * 7) * 0.2;
    peak.rotation.y = angle;
  }
  for (const x of [-8, 8.5, -11, 11]) {
    const z = x < 0 ? 5 : 9;
    box("pine-trunk", x, 2.2, z, 0.28, 4.4, 0.3, timber).rotation.z = 0.1;
    for (let i = 0; i < 4; i++)
      oval(
        "pine-canopy",
        x + 0.45 * Math.sin(i * 1.9),
        2.7 + i * 0.55,
        z,
        3 - i * 0.48,
        0.8,
        1.4,
        ink,
      );
  }
  function fighter(label: string, robe: StandardMaterial, enemy: boolean) {
    const root = new TransformNode(label, scene);
    oval("foot-shadow", 0, 0.022, 0, 0.75, 0.025, 0.48, shadow, root);
    const legs = [-0.15, 0.15].map((x) =>
      box("boot", x, 0.25, 0, 0.18, 0.5, 0.22, ink, root),
    );
    cone("robe", 0, 0.82, 0, 0.66, 0.4, 0.86, robe, 8, root);
    box("sash", 0, 0.91, 0, 0.49, 0.095, 0.39, enemy ? ink : red, root);
    oval("head", 0, 1.46, 0, 0.35, 0.43, 0.35, paper, root);
    cone(
      "hat",
      0,
      1.71,
      0,
      enemy ? 0.47 : 0.85,
      0.09,
      0.24,
      enemy ? ink : timber,
      10,
      root,
    );
    box(
      "left-sleeve",
      -0.26,
      1.08,
      0.1,
      0.18,
      0.44,
      0.22,
      robe,
      root,
    ).rotation.x = -0.36;
    const body = root.getChildMeshes();
    const hand = new TransformNode("weapon-hand", scene);
    hand.parent = root;
    hand.position.set(0.27, 1.07, 0.14);
    box("right-sleeve", 0, 0.01, 0.02, 0.2, 0.24, 0.32, robe, hand);
    const shaft = box("shaft", 0, 0, 0.65, 0.045, 0.045, 1.85, timber, hand);
    const blade = cone("point", 0, 0, 1.64, 0.12, 0, 0.32, iron, 4, hand);
    blade.rotation.x = Math.PI / 2;
    const sword = box("sword", 0, 0, 0.52, 0.09, 0.048, 0.89, iron, hand);
    const hilt = box("guard", 0, 0, 0.1, 0.22, 0.07, 0.06, timber, hand);
    const bow = CreateTube("bow-stave", {
      path: [
        new Vector3(0, -0.49, 0.16), new Vector3(0, -0.32, 0.32),
        new Vector3(0, 0, 0.41), new Vector3(0, 0.32, 0.32), new Vector3(0, 0.49, 0.16),
      ], radius: 0.019, tessellation: 5,
    }, scene);
    bow.parent = hand;
    bow.material = timber;
    const string = box("bowstring", 0, 0, 0.16, 0.012, 0.98, 0.012, paper, hand);
    const whip = CreateTube("whip", {
      path: [new Vector3(0, 0, 0.05), new Vector3(0.02, 0, 0.52),
        new Vector3(0.18, -0.04, 0.91), new Vector3(0.47, -0.09, 1.28),
        new Vector3(0.81, -0.16, 1.46)], radius: 0.026, tessellation: 5,
    }, scene);
    whip.parent = hand;
    whip.material = ink;
    const equipment: Record<WeaponId, Mesh[]> = {
      spear: [shaft, blade], sword: [sword, hilt], whip: [whip], bow: [bow, string],
    };
    return { root, body, legs, hand, equipment };
  }
  const hero = fighter("traveller", blue, false);
  const fighters = new Map<ActorId, {
    body: typeof hero;
    warnings: Map<Intent["kind"], Mesh>;
    intent?: Intent;
    impactTick: number;
    lastX: number;
    lastZ: number;
  }>();
  const arrows = new Map<string, Mesh>();
  const warning = material("danger-ink", "#BA4B36");
  warning.alpha = 0.66;
  warning.backFaceCulling = false;
  warning.emissiveColor = Color3.FromHexString("#763125");
  function warningMesh(kind: keyof typeof threatShapes) {
    const mesh = new Mesh(kind + "-warning", scene);
    const { positions, indices } = sectorMesh(threatShapes[kind]);
    const data = new VertexData();
    data.positions = positions;
    data.indices = indices;
    data.normals = Array.from({ length: positions.length }, (_, i) =>
      i % 3 === 1 ? 1 : 0,
    );
    data.applyToMesh(mesh);
    mesh.material = warning;
    return mesh;
  }
  function pose(
    f: typeof hero,
    actor: BattleView["player"],
    weapon: WeaponId,
    extension: number,
    gait: number,
    weaponYaw = actor.yaw,
  ) {
    f.root.position.set(actor.position.x, 0, actor.position.z);
    f.root.rotation.y = actor.yaw;
    for (const [id, meshes] of Object.entries(f.equipment)) {
      for (const mesh of meshes) mesh.setEnabled(id === weapon);
    }
    f.hand.position.z = 0.14 + extension * 0.43;
    f.hand.rotation.x = -0.15 + extension * 0.3;
    f.hand.rotation.y =
      weaponYaw - actor.yaw + (weapon === "sword" || weapon === "whip" ? -0.75 + extension * 1.3 : 0);
    f.legs[0].rotation.x = gait;
    f.legs[1].rotation.x = -gait;
  }
  const placeCamera = makeBattleCamera(scene, blockers);
  function render(
    v: BattleView,
    moving: boolean,
    strikeYaw: number,
    viewYaw: number,
    cameraMode: CameraMode,
  ) {
    const p = v.player;
    pose(
      hero,
      p,
      v.shownWeapon,
      v.attackPhase === "active" ? 1 : v.attackPhase === "windup" ? -0.45 : 0,
      moving ? Math.sin(v.tick * 0.32) * 0.38 : 0,
      v.attackPhase === "windup" || v.attackPhase === "active"
        ? strikeYaw
        : p.yaw,
    );
    for (const mesh of hero.body) mesh.setEnabled(cameraMode !== "first");
    for (const [id, actor] of fighters) {
      if (v.enemies.some((enemy) => enemy.id === id)) continue;
      actor.body.root.dispose();
      for (const mesh of actor.warnings.values()) mesh.dispose();
      fighters.delete(id);
    }
    for (const enemy of v.enemies) {
      const { x, z } = enemy.position;
      let actor = fighters.get(enemy.id);
      if (!actor) {
        actor = { body: fighter(enemy.id, enemyRobes[enemy.archetype], true),
          warnings: new Map(), impactTick: -100, lastX: x, lastZ: z };
        fighters.set(enemy.id, actor);
      }
      const intent = v.intents.find((intent) => intent.actorId === enemy.id);
      if (!v.tick) actor.impactTick = -100;
      else if (!intent && actor.intent?.impactAt === v.tick - 1) actor.impactTick = v.tick;
      actor.intent = intent;
      actor.body.root.setEnabled(enemy.hp > 0);
      const walking = x !== actor.lastX || z !== actor.lastZ;
      actor.lastX = x;
      actor.lastZ = z;
      pose(
        actor.body, enemy, enemyWeapons[enemy.archetype],
        intent ? -0.4 : Math.max(0, 1 - (v.tick - actor.impactTick) / 10),
        walking ? Math.sin(v.tick * 0.32) * 0.3 : 0,
      );
      for (const mesh of actor.warnings.values()) mesh.setEnabled(false);
      if (intent && enemy.hp > 0 && (intent.kind !== "shot" || v.tick <= intent.aimLocksAt)) {
        let mesh = actor.warnings.get(intent.kind);
        if (!mesh) {
          mesh = warningMesh(intent.kind);
          actor.warnings.set(intent.kind, mesh);
        }
        mesh.setEnabled(true);
        mesh.position.set(x, 0.036, z);
        mesh.rotation.y = intent.aimYaw;
      }
    }
    const flying = v.projectiles ?? [];
    for (const [id, mesh] of arrows) {
      if (!flying.some((arrow) => arrow.id === id)) {
        mesh.dispose();
        arrows.delete(id);
      }
    }
    for (const arrow of flying) {
      let mesh = arrows.get(arrow.id);
      if (!mesh) {
        mesh = box("arrow", 0, 1.2, 0, 0.035, 0.035, 0.65, arrow.actorId === "player" ? iron : red);
        arrows.set(arrow.id, mesh);
      }
      mesh.position.set(arrow.position.x, 1.2, arrow.position.z);
      mesh.rotation.y = arrow.yaw;
    }
    const distance = placeCamera(p.position, viewYaw, cameraMode);
    scene.render();
    return distance;
  }
  return {
    render,
    loop: (frame: () => void) => engine.runRenderLoop(frame),
    resize: () => engine.resize(),
  };
}
