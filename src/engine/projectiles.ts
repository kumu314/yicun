import type { ActorId, ProjectileView, VecXZ } from "../../contracts/v2/realtime.ts";
import { arrowBlockAt, yard } from "./yard.ts";

export const arrowSpeed = 0.52;
const arrowRange = 12;
const targetRadius = 0.34;

export interface Arrow extends ProjectileView {
  readonly power: number;
  readonly remaining: number;
  readonly targetId: ActorId;
}

export function launchArrow(
  id: string, actorId: ActorId, targetId: ActorId, position: VecXZ, yaw: number, power: number,
): Arrow {
  return { id, actorId, targetId, position, yaw, power, remaining: arrowRange };
}

export function advanceArrow(arrow: Arrow, targets: readonly { id: ActorId; position: VecXZ }[]) {
  const x = Math.sin(arrow.yaw);
  const z = Math.cos(arrow.yaw);
  const step = Math.min(arrow.remaining, arrowSpeed);
  const from = arrow.position;
  const to = { x: from.x + x * step, z: from.z + z * step };
  const obstruction = arrowBlockAt(from, to) * step;
  let first = obstruction;
  let hitId: ActorId | undefined;
  for (const target of targets) {
    const dx = target.position.x - from.x;
    const dz = target.position.z - from.z;
    const along = dx * x + dz * z;
    const lateral = dx * z - dz * x;
    if (Math.abs(lateral) > targetRadius) continue;
    const chord = Math.sqrt(targetRadius ** 2 - lateral ** 2);
    const enter = Math.max(0, along - chord);
    if (along + chord >= 0 && enter <= step && enter < first) {
      first = enter;
      hitId = target.id;
    }
  }
  if (hitId) return { kind: "hit", targetId: hitId } as const;
  if (obstruction <= step || arrow.remaining <= step ||
      to.x < yard.minX || to.x > yard.maxX || to.z < yard.minZ || to.z > yard.maxZ) {
    return { kind: "miss" } as const;
  }
  return { kind: "fly", arrow: { ...arrow, position: to, remaining: arrow.remaining - step } } as const;
}
