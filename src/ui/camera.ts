import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { CreatePickingRayToRef, Ray } from "@babylonjs/core/Culling/ray.core";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { VecXZ } from "../../contracts/v2/realtime.ts";

export type CameraMode = "rear" | "first" | "high" | "fixed";

export function makeBattleCamera(
  scene: Scene,
  blockers: readonly AbstractMesh[],
  canvas: HTMLCanvasElement,
) {
  const camera = new FreeCamera("rear", new Vector3(0, 4, -5.5), scene);
  camera.minZ = 0.08;
  camera.fov = 0.95;
  const fixed = new FreeCamera("courtyard", new Vector3(0, 15, -11), scene);
  fixed.minZ = camera.minZ;
  fixed.fov = 0.85;
  fixed.setTarget(new Vector3(0, 0.35, 0));
  const pivot = new Vector3();
  const focus = new Vector3();
  const direction = new Vector3();
  const destination = new Vector3();
  const ray = new Ray(pivot, direction);
  const groundRay = Ray.Zero();
  const shownFocus = new Vector3();
  const priorPosition = new Vector3();
  const priorFocus = new Vector3();
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let mode: CameraMode | undefined;
  let changedAt = -Infinity;
  let lastFrame = performance.now();
  let rearDistance = 0;
  let holdUntil = 0;

  function unobstructed(point: Vector3) {
    point.subtractToRef(pivot, direction);
    ray.length = direction.length();
    if (ray.length === 0) return 0;
    direction.scaleInPlace(1 / ray.length);
    let distance = ray.length;
    for (const mesh of blockers) {
      const pick = ray.intersectsMesh(mesh);
      if (pick.hit) distance = Math.min(distance, Math.max(0, pick.distance - 0.2));
    }
    return distance;
  }

  function place(player: VecXZ, yaw: number, nextMode: CameraMode) {
    const now = performance.now();
    const elapsed = Math.min(50, Math.max(0, now - lastFrame));
    lastFrame = now;
    pivot.set(player.x, 1.28, player.z);
    if (nextMode === "fixed") {
      if (scene.activeCamera !== fixed) scene.activeCamera = fixed;
      mode = undefined;
      changedAt = -Infinity;
      return Vector3.Distance(fixed.position, pivot);
    }

    if (scene.activeCamera !== camera) scene.activeCamera = camera;
    const x = Math.sin(yaw);
    const z = Math.cos(yaw);
    if (nextMode === "first") {
      destination.set(player.x + x * 0.12, 1.53, player.z + z * 0.12);
      focus.set(player.x + x * 5, 1.48, player.z + z * 5);
    } else if (nextMode === "high") {
      destination.set(player.x - x * 1.5, 11, player.z - z * 1.5);
      focus.set(player.x + x * 0.5, 0.35, player.z + z * 0.5);
    } else {
      focus.set(player.x + x * 1.05, 1.12, player.z + z * 1.05);
      destination.set(player.x - x * 5.5, 4, player.z - z * 5.5);
      const limit = unobstructed(destination);
      // Clamp immediately, then give the player time to clear the edge before pulling back.
      if (mode !== "rear") holdUntil = 0;
      // 保持 7 步的语义：@60 时 120ms，@30 时 240ms（#76 改 tick 率后同步）。
      if (limit < ray.length - 0.01) holdUntil = now + 240;
      if (mode !== "rear" || reducedMotion.matches || limit < rearDistance) {
        rearDistance = limit;
      } else if (now >= holdUntil) {
        rearDistance += (limit - rearDistance) * (1 - Math.exp(-elapsed / 190));
        if (limit - rearDistance < 0.005) rearDistance = limit;
      }
      destination.copyFrom(direction).scaleInPlace(rearDistance).addInPlace(pivot);
    }
    if (mode !== nextMode) {
      if (mode) {
        changedAt = now;
        priorPosition.copyFrom(camera.position);
        priorFocus.copyFrom(shownFocus);
      }
      mode = nextMode;
    }
    const blend = reducedMotion.matches ? 1 : Math.min(1, (now - changedAt) / 180);
    const eased = blend * blend * (3 - 2 * blend);
    Vector3.LerpToRef(priorPosition, destination, eased, camera.position);
    if (nextMode === "rear" && blend < 1) {
      const limit = unobstructed(camera.position);
      camera.position.copyFrom(direction).scaleInPlace(limit).addInPlace(pivot);
    }
    Vector3.LerpToRef(priorFocus, focus, eased, shownFocus);
    camera.setTarget(shownFocus);
    return Vector3.Distance(camera.position, pivot);
  }

  function groundPoint(clientX: number, clientY: number): VecXZ | null {
    const bounds = canvas.getBoundingClientRect();
    const x = clientX - bounds.left;
    const y = clientY - bounds.top;
    if (x < 0 || x > bounds.width || y < 0 || y > bounds.height) return null;
    CreatePickingRayToRef(scene, x, y, null, groundRay, fixed);
    if (groundRay.direction.y >= -0.001) return null;
    const t = -groundRay.origin.y / groundRay.direction.y;
    if (t <= 0) return null;
    return {
      x: groundRay.origin.x + t * groundRay.direction.x,
      z: groundRay.origin.z + t * groundRay.direction.z,
    };
  }

  return {
    place,
    groundPoint,
    pose() {
      const active = scene.activeCamera === fixed ? fixed : camera;
      return { position: active.position, pitch: active.rotation.x };
    },
  };
}
