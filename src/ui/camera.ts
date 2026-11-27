import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Ray } from "@babylonjs/core/Culling/ray.core";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { VecXZ } from "../../contracts/v2/realtime.ts";

export type CameraMode = "fixed" | "rear" | "first";

export function makeBattleCamera(
  scene: Scene,
  blockers: readonly AbstractMesh[],
) {
  const camera = new FreeCamera("rear", new Vector3(0, 4, -5.5), scene);
  camera.minZ = 0.08;
  camera.fov = 0.95;
  const fixedCamera = new FreeCamera(
    "courtyard",
    new Vector3(0, 15, -11),
    scene,
  );
  fixedCamera.setTarget(new Vector3(0, 0.35, 0));
  fixedCamera.minZ = camera.minZ;
  fixedCamera.fov = 0.85;
  const pivot = new Vector3();
  const focus = new Vector3();
  const direction = new Vector3();
  const destination = new Vector3();
  const ray = new Ray(pivot, direction);
  const shownFocus = new Vector3();
  const priorPosition = new Vector3();
  const priorFocus = new Vector3();
  const transition = matchMedia("(prefers-reduced-motion: reduce)").matches
    ? 0
    : 180;
  let mode: CameraMode | undefined;
  let changedAt = -Infinity;

  function place(player: VecXZ, yaw: number, nextMode: CameraMode) {
    if (nextMode === "fixed") {
      scene.activeCamera = fixedCamera;
      mode = undefined;
      changedAt = -Infinity;
      return fixedCamera.position.length();
    }
    scene.activeCamera = camera;
    const x = Math.sin(yaw);
    const z = Math.cos(yaw);
    pivot.set(player.x, 1.28, player.z);
    let distance = 0;
    if (nextMode === "first") {
      destination.set(player.x + x * 0.12, 1.53, player.z + z * 0.12);
      focus.set(player.x + x * 5, 1.48, player.z + z * 5);
    } else {
      focus.set(player.x + x * 1.05, 1.12, player.z + z * 1.05);
      direction.set(-x * 5.5, 2.72, -z * 5.5);
      ray.length = direction.length();
      direction.scaleInPlace(1 / ray.length);
      distance = ray.length;
      for (const mesh of blockers) {
        const pick = ray.intersectsMesh(mesh);
        if (pick.hit) {
          distance = Math.min(distance, Math.max(0.45, pick.distance - 0.2));
        }
      }
      destination.copyFrom(direction).scaleInPlace(distance).addInPlace(pivot);
    }
    const now = performance.now();
    if (mode !== nextMode) {
      if (mode) {
        changedAt = now;
        priorPosition.copyFrom(camera.position);
        priorFocus.copyFrom(shownFocus);
      }
      mode = nextMode;
    }
    const blend = transition ? Math.min(1, (now - changedAt) / transition) : 1;
    const eased = blend * blend * (3 - 2 * blend);
    Vector3.LerpToRef(priorPosition, destination, eased, camera.position);
    Vector3.LerpToRef(priorFocus, focus, eased, shownFocus);
    camera.setTarget(shownFocus);
    return distance;
  }
  return { place, fixedCamera };
}
