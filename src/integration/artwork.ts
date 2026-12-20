import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import type { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";
import "@babylonjs/loaders/glTF/glTFFileLoader";
import "@babylonjs/loaders/glTF/2.0/glTFLoader";
import { installActorClips, eulerDelta, type LegTrack } from "./actorClips.ts";
import type { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import stationUri from "../../public/assets/v2/station.glb?inline";
import figureUri from "../../public/assets/v2/traveller.glb?inline";
import weaponsUri from "../../public/assets/v2/arms.glb?inline";

// 内联 GLB 以 base64 形式随单文件打包；解码是冷启动热点，优先走原生 fromBase64，
// 不支持时用紧循环（比 Uint8Array.from(…, mapper) 逐字节回调快一个量级）。
function decodeBase64(b64: string): Uint8Array {
  const fromBase64 = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array }).fromBase64;
  if (typeof fromBase64 === "function") {
    try {
      return fromBase64(b64);
    } catch {
      /* 非法字符等异常回退到 atob 路径 */
    }
  }
  const bin = atob(b64);
  const len = bin.length;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function readGlb(uri: string, name: string, scene: Scene) {
  const bytes = decodeBase64(uri.slice(uri.indexOf(",") + 1));
  const asset = await LoadAssetContainerAsync(bytes, scene, {
    name,
    pluginExtension: ".glb",
  });
  // Preserve authored world coordinates on Babylon's left-handed scene root.
  for (const node of asset.rootNodes) {
    if (node instanceof TransformNode) node.scaling.x *= -1;
  }
  return asset;
}

export async function loadArtwork(scene: Scene) {
  const station = await readGlb(stationUri, "station.glb", scene);
  station.addAllToScene();
  const figures = await readGlb(figureUri, "traveller.glb", scene);
  const arms = await readGlb(weaponsUri, "arms.glb", scene);
  return { station, figures, arms };
}

/** 山地模式只要人物与兵器，不加载驿站资产。 */
export async function loadActors(scene: Scene) {
  const figures = await readGlb(figureUri, "traveller.glb", scene);
  const arms = await readGlb(weaponsUri, "arms.glb", scene);
  return { figures, arms };
}

function mountedNode(roots: readonly TransformNode[], name: string) {
  const node = roots.flatMap((root) => [root, ...root.getDescendants()])
    .find((item) => item.name.endsWith("/" + name));
  if (!(node instanceof TransformNode)) throw Error("Missing art node: " + name);
  return node;
}

export function mountFigure(
  figures: AssetContainer,
  label: string,
  parent: TransformNode,
  tint?: Color3,
) {
  const entries = figures.instantiateModelsToScene((name) => `${label}/${name}`, !!tint);
  const roots = entries.rootNodes.filter((node) => node instanceof TransformNode);
  for (const root of roots) root.parent = parent;
  const meshes = roots.flatMap((root) => root.getChildMeshes());
  if (tint) {
    for (const mesh of meshes) {
      const material = mesh.material;
      if (material instanceof PBRMaterial && material.name.includes("indigo")) {
        material.albedoColor = tint.toLinearSpace().scale(material.name.includes("dark") ? 0.7 : 1);
      }
    }
  }
  const clips = new Map<string, AnimationGroup>();
  const rawClips = new Map<string, AnimationGroup>();
  for (const clip of entries.animationGroups) {
    const name = clip.name.slice(clip.name.lastIndexOf("/") + 1);
    rawClips.set(name, clip);
    clips.set(name, clip);
  }
  // 先记下原始 idle 的腿骨旋转轨：过滤会从 idle 上摘掉腿，派生招式需要它们来摆弓步。
  const legTracks: LegTrack[] = [];
  const idleClip = rawClips.get("idle");
  if (idleClip) {
    for (const track of idleClip.targetedAnimations) {
      if (/(?:thigh|shin)\.[LR]$/.test(track.target.name)) {
        legTracks.push({ animation: track.animation, target: track.target });
      }
    }
  }
  for (const [name, clip] of rawClips) {
    for (const track of [...clip.targetedAnimations]) {
      const leg = /(?:thigh|shin)\.[LR]$/.test(track.target.name);
      if (leg !== (name === "step")) clip.removeTargetedAnimation(track.animation);
    }
  }
  const scene = parent.getScene();
  if (scene) installActorClips(clips, scene, legTracks);

  const clipLegs = new Map<AnimationGroup, boolean>();
  const hasLegs = (clip: AnimationGroup) => {
    let value = clipLegs.get(clip);
    if (value === undefined) {
      value = clip.targetedAnimations.some((track) => /(?:thigh|shin)\.[LR]$/.test(track.target.name));
      clipLegs.set(clip, value);
    }
    return value;
  };

  // 程序化叠加只动躯干与上臂（幅度 < 4°），不改骨架结构；time 不传时完全跳过，
  // 这样驿站模式与 #40 验收台的既有读数不受影响。
  type JointNode = { rotationQuaternion: Quaternion | null; position: Vector3 };
  const descendants = roots.flatMap((root) => [root, ...root.getDescendants()]);
  const joints = new Map<string, JointNode>();
  for (const joint of ["spine", "head", "hips", "upper.R", "upper.L"]) {
    const node = descendants.find((item) => item.name.endsWith("/" + joint));
    if (node) joints.set(joint, node as unknown as JointNode);
  }
  const addDelta = (joint: string, rx: number, ry: number, rz: number) => {
    const node = joints.get(joint);
    if (!node?.rotationQuaternion) return;
    node.rotationQuaternion = eulerDelta(rx, ry, rz).multiply(node.rotationQuaternion).normalize();
  };

  let upper: AnimationGroup | undefined;
  const legs = clips.get("step");
  if (!legs) throw Error("Missing step clip");
  legs.start(true).pause();
  return {
    meshes,
    socket: mountedNode(roots, "weapon_socket_r"),
    socketL: mountedNode(roots, "weapon_socket_l"),
    animate(name: string, progress: number, gait: number, time?: number) {
      const clip = clips.get(name);
      if (!clip) throw Error("Missing animation: " + name);
      if (clip !== upper) {
        upper?.stop();
        clip.start(true).pause();
        upper = clip;
      }
      clip.goToFrame(clip.from + (clip.to - clip.from) * progress);
      const drivenLegs = hasLegs(clip);
      if (!drivenLegs) legs.goToFrame(legs.from + (legs.to - legs.from) * gait);
      if (time === undefined) return;
      if (name === "idle") {
        const breath = Math.sin(time * 1.7);
        const shift = Math.sin(time * 0.85);
        const walking = gait !== 0;
        const phase = gait * Math.PI * 2;
        // 呼吸：胸背轻起伏、肩头随动；站定时重心缓慢左右换脚。
        addDelta("spine", 1.1 * breath + (walking ? 1.4 * Math.sin(phase * 2) : 0), walking ? -2.0 * Math.sin(phase) : 0.6 * shift, 0);
        addDelta("head", -0.7 * breath, walking ? 1.2 * Math.sin(phase) : -0.5 * shift, 0);
        addDelta("hips", 0, walking ? 2.4 * Math.sin(phase) : 0.5 * shift, walking ? 0.8 * Math.sin(phase) : 0);
        // 走路时双臂与步态反向摆动，躯干不再像根棍子。
        addDelta("upper.R", 1.6 * Math.sin(time * 1.7 + 0.6) + (walking ? 3.5 * Math.sin(phase + Math.PI) : 0), 0, 0);
        addDelta("upper.L", 1.6 * Math.sin(time * 1.7 + 1.1) + (walking ? 3.5 * Math.sin(phase) : 0), 0, 0);
        if (walking) {
          const hips = joints.get("hips");
          if (hips) hips.position.y += 0.018 * Math.abs(Math.sin(phase));
        }
      }
    },
    dispose() {
      entries.dispose();
    },
  };
}

export function mountArms(arms: AssetContainer, label: string, parent: TransformNode) {
  const entries = arms.instantiateModelsToScene((name) => `${label}/${name}`);
  const roots = entries.rootNodes.filter((node) => node instanceof TransformNode);
  for (const root of roots) root.parent = parent;
  // #51 验收约定：弓挂 weapon_socket_l（bow_draw 左手持弓、右手拉弦），
  // 鞭挂 weapon_socket_r（whip_cast 右手甩击），与 art/README.md 动作表一致。
  return {
    sword: mountedNode(roots, "sword"),
    spear: mountedNode(roots, "spear"),
    bow: mountedNode(roots, "bow"),
    whip: mountedNode(roots, "whip"),
  };
}
