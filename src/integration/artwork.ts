import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import type { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";
import "@babylonjs/loaders/glTF/glTFFileLoader";
import "@babylonjs/loaders/glTF/2.0/glTFLoader";
import stationUri from "../../public/assets/v2/station.glb?inline";
import figureUri from "../../public/assets/v2/traveller.glb?inline";
import weaponsUri from "../../public/assets/v2/arms.glb?inline";

async function readGlb(uri: string, name: string, scene: Scene) {
  const bytes = Uint8Array.from(atob(uri.slice(uri.indexOf(",") + 1)), (c) => c.charCodeAt(0));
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
  for (const clip of entries.animationGroups) {
    const name = clip.name.slice(clip.name.lastIndexOf("/") + 1);
    for (const track of [...clip.targetedAnimations]) {
      const leg = /(?:thigh|shin)\.[LR]$/.test(track.target.name);
      if (leg !== (name === "step")) clip.removeTargetedAnimation(track.animation);
    }
    clips.set(name, clip);
  }
  let upper: AnimationGroup | undefined;
  const legs = clips.get("step");
  if (!legs) throw Error("Missing step clip");
  legs.start(true).pause();
  return {
    meshes,
    socket: mountedNode(roots, "weapon_socket_r"),
    socketL: mountedNode(roots, "weapon_socket_l"),
    animate(name: string, progress: number, gait: number) {
      const clip = clips.get(name);
      if (!clip) throw Error("Missing animation: " + name);
      if (clip !== upper) {
        upper?.stop();
        clip.start(true).pause();
        upper = clip;
      }
      clip.goToFrame(clip.from + (clip.to - clip.from) * progress);
      legs.goToFrame(legs.from + (legs.to - legs.from) * gait);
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
