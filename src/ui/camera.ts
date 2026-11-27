import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Ray } from "@babylonjs/core/Culling/ray.core";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { VecXZ } from "../../contracts/v2/realtime.ts";

export function makeRearCamera(scene: Scene, blockers: readonly AbstractMesh[]) {
  const camera = new FreeCamera("rear", new Vector3(0, 4, -5.5), scene);
  camera.minZ = 0.08;
  camera.fov = 0.95;
  const pivot = new Vector3();
  const focus = new Vector3();
  const direction = new Vector3();
  const ray = new Ray(pivot, direction);

  return (player: VecXZ, yaw: number) => {
    const x = Math.sin(yaw);
    const z = Math.cos(yaw);
    pivot.set(player.x, 1.28, player.z);
    focus.set(player.x + x * 1.05, 1.12, player.z + z * 1.05);
    direction.set(-x * 5.5, 2.72, -z * 5.5);
    ray.length = direction.length();
    direction.scaleInPlace(1 / ray.length);
    let distance = ray.length;
    for (const mesh of blockers) {
      const pick = ray.intersectsMesh(mesh);
      if (pick.hit) {
        distance = Math.min(distance, Math.max(0.45, pick.distance - 0.2));
      }
    }
    camera.position.copyFrom(direction).scaleInPlace(distance).addInPlace(pivot);
    camera.setTarget(focus);
    return distance;
  };
}
