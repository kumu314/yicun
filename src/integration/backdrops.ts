import { Color3 } from "@babylonjs/core/Maths/math.color";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { Scene } from "@babylonjs/core/scene";
import { buildInkBackdrop } from "./ink-landscape";

// All scenery is render-only; the engine alone owns yard, obstacles and attack geometry.
export const backdropIds = ["station", "bridge-snow", "mountain-road"] as const;
export type BackdropId = (typeof backdropIds)[number];

export const backdropNames: Record<BackdropId, string> = {
  station: "驿站",
  "bridge-snow": "断桥残雪",
  "mountain-road": "崎岖山道",
};

export function backdropOf(value: string | null | undefined): BackdropId {
  return (backdropIds as readonly string[]).includes(value ?? "")
    ? (value as BackdropId)
    : "station";
}

type Atmosphere = {
  clear: string;
  fog: string;
  fogStart: number;
  fogEnd: number;
  sky: string;
  skyGround: string;
  skyIntensity: number;
  sun: string;
  sunIntensity: number;
};

const atmospheres: Record<BackdropId, Atmosphere> = {
  station: {
    clear: "#cfd6cc",
    fog: "#c7d4c9",
    fogStart: 14,
    fogEnd: 52,
    sky: "#ffffff",
    skyGround: "#000000",
    skyIntensity: 1.18,
    sun: "#ffffff",
    sunIntensity: 0.85,
  },
  "bridge-snow": {
    clear: "#e6eceb",
    fog: "#dce6e5",
    fogStart: 13,
    fogEnd: 70,
    sky: "#e8f0f1",
    skyGround: "#94a2a3",
    skyIntensity: 1.06,
    sun: "#eef4f4",
    sunIntensity: 0.55,
  },
  "mountain-road": {
    clear: "#d6dcd1",
    fog: "#c8d0c5",
    fogStart: 14,
    fogEnd: 90,
    sky: "#eef0e4",
    skyGround: "#8b907f",
    skyIntensity: 1.02,
    sun: "#f2f0df",
    sunIntensity: 0.8,
  },
};

function findLights(scene: Scene) {
  const sky = scene.getLightByName("sky");
  const sun = scene.getLightByName("sun");
  return {
    sky: sky instanceof HemisphericLight ? sky : null,
    sun: sun instanceof DirectionalLight ? sun : null,
  };
}

function atmosphere(scene: Scene, id: BackdropId) {
  const theme = atmospheres[id];
  scene.clearColor = Color3.FromHexString(theme.clear).toColor4(1);
  scene.fogColor = Color3.FromHexString(theme.fog);
  scene.fogStart = theme.fogStart;
  scene.fogEnd = theme.fogEnd;
  const { sky, sun } = findLights(scene);
  if (sky) {
    sky.diffuse = Color3.FromHexString(theme.sky);
    sky.groundColor = Color3.FromHexString(theme.skyGround);
    sky.intensity = theme.skyIntensity;
  }
  if (sun) {
    sun.diffuse = Color3.FromHexString(theme.sun);
    sun.intensity = theme.sunIntensity;
  }
}

export type Backdrop = Readonly<{
  id: BackdropId;
  dispose: () => void;
}>;

export function applyBackdrop(scene: Scene, id: BackdropId): Backdrop {
  atmosphere(scene, id);
  const root = new TransformNode("backdrop-" + id, scene);
  const releaseArt = buildInkBackdrop(scene, root, id);
  return {
    id,
    dispose() {
      releaseArt();
      root.dispose();
    },
  };
}

// 供调试与验收脚本读取当前主题的雾/光线，不参与战斗逻辑。
export function atmosphereOf(id: BackdropId) {
  return atmospheres[id];
}

