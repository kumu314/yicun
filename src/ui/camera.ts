import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { CreatePickingRayToRef, Ray } from "@babylonjs/core/Culling/ray.core";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { VecXZ } from "../../contracts/v2/realtime.ts";

export type CameraMode = "rear" | "first" | "high" | "fixed";
const clearance = 0.2;
const transitionMs = 200;
const holdMs = 240;
const smooth = (t: number) => t * t * (3 - 2 * t);

export function makeBattleCamera(
  scene: Scene,
  blockers: readonly AbstractMesh[],
  canvas: HTMLCanvasElement,
  // Existing obstacle envelopes can supply separate pick geometry; fading still uses the rendered mesh.
  pickGeometry: ReadonlyMap<AbstractMesh, AbstractMesh> = new Map(),
) {
  const camera = new FreeCamera("rear", new Vector3(0, 4, -5.5), scene);
  camera.minZ = 0.08;
  camera.fov = 0.95;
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
  let priorFov = camera.fov;
  let rearDistance = 0;
  let holdUntil = 0;
  let radiusStart = 0;
  let radiusTarget = 0;
  let radiusChangedAt = -Infinity;
  const faded = new Map<AbstractMesh, number>();
  const obscuring = new Set<AbstractMesh>();

  function unobstructed(point: Vector3) {
    point.subtractToRef(pivot, direction);
    ray.length = direction.length();
    if (ray.length === 0) return 0;
    direction.scaleInPlace(1 / ray.length);
    let distance = ray.length;
    for (const mesh of blockers) {
      const pick = ray.intersectsMesh(pickGeometry.get(mesh) ?? mesh);
      if (pick.hit) distance = Math.min(distance, Math.max(0, pick.distance - clearance));
    }
    return distance;
  }

  function place(player: VecXZ, yaw: number, nextMode: CameraMode) {
    const now = performance.now();
    pivot.set(player.x, 1.28, player.z);
    const x = Math.sin(yaw);
    const z = Math.cos(yaw);
    // Wide vertical framing on portrait keeps more of the court in view.
    const portrait = canvas.clientHeight > canvas.clientWidth;
    let fov = 0.95;
    if (nextMode === "fixed") {
      destination.set(0, 15, -11);
      focus.set(0, 0.35, 0);
      fov = portrait ? 1.2 : 0.85;
    } else if (nextMode === "first") {
      destination.set(player.x + x * 0.12, 1.53, player.z + z * 0.12);
      focus.set(player.x + x * 5, 1.48, player.z + z * 5);
    } else if (nextMode === "high") {
      destination.set(player.x - x * 1.5, 11, player.z - z * 1.5);
      focus.set(player.x + x * 0.5, 0.35, player.z + z * 0.5);
      fov = portrait ? 1.2 : 0.95;
    } else {
      focus.set(player.x + x * 1.05, 1.12, player.z + z * 1.05);
      destination.set(player.x - x * 5.5, 4, player.z - z * 5.5);
      const limit = unobstructed(destination);
      if (mode !== "rear") holdUntil = 0;
      const blocked = limit < ray.length - 0.01;
      if (blocked) holdUntil = now + holdMs;
      const target = blocked ? limit : now < holdUntil ? radiusTarget : limit;
      if (mode !== "rear" || reducedMotion.matches) {
        rearDistance = radiusStart = radiusTarget = limit;
        radiusChangedAt = -Infinity;
      } else {
        rearDistance = radiusStart + (radiusTarget - radiusStart) *
          smooth(Math.min(1, (now - radiusChangedAt) / transitionMs));
        if (Math.abs(target - radiusTarget) > 0.01) {
          radiusStart = rearDistance;
          radiusTarget = target;
          radiusChangedAt = now;
        }
      }
      destination.copyFrom(direction).scaleInPlace(rearDistance).addInPlace(pivot);
    }
    if (mode !== nextMode) {
      if (mode) {
        changedAt = now;
        priorPosition.copyFrom(camera.position);
        priorFocus.copyFrom(shownFocus);
        priorFov = camera.fov;
      }
      mode = nextMode;
    }
    const blend = reducedMotion.matches ? 1 : Math.min(1, (now - changedAt) / transitionMs);
    const eased = smooth(blend);
    Vector3.LerpToRef(priorPosition, destination, eased, camera.position);
    camera.fov = priorFov + (fov - priorFov) * eased;
    Vector3.LerpToRef(priorFocus, focus, eased, shownFocus);
    camera.setTarget(shownFocus);
    // Hide intervening meshes during the travel rather than teleporting through the pillar.
    obscuring.clear();
    if (!reducedMotion.matches && (nextMode === "rear" || blend < 1)) {
      camera.position.subtractToRef(pivot, direction);
      ray.length = direction.length();
      if (ray.length > 0) {
        direction.scaleInPlace(1 / ray.length);
        for (const mesh of blockers) {
          if (ray.intersectsMesh(pickGeometry.get(mesh) ?? mesh).hit) {
            obscuring.add(mesh);
          }
        }
      }
    }
    for (const [mesh, visibility] of faded) {
      if (obscuring.has(mesh)) continue;
      mesh.visibility = visibility;
      faded.delete(mesh);
    }
    for (const mesh of obscuring) {
      if (faded.has(mesh)) continue;
      faded.set(mesh, mesh.visibility);
      mesh.visibility = 0;
    }
    return Vector3.Distance(camera.position, pivot);
  }

  function groundPoint(clientX: number, clientY: number): VecXZ | null {
    const bounds = canvas.getBoundingClientRect();
    const x = clientX - bounds.left;
    const y = clientY - bounds.top;
    if (x < 0 || x > bounds.width || y < 0 || y > bounds.height) return null;
    CreatePickingRayToRef(scene, x, y, null, groundRay, camera);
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
      return { position: camera.position, pitch: camera.rotation.x, fov: camera.fov };
    },
  };
}
