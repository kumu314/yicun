import type { ActorId, EncounterId, VecXZ } from "../../contracts/v2/realtime.ts";

export type Archetype = "spear-guard" | "saber-bandit" | "archer";

export type Spawn = Readonly<{
  id: ActorId;
  archetype: Archetype;
  position: VecXZ;
  yaw: number;
}>;

// 首轮灰盒站位。正式关卡数据由 C 的波次模块经同一接口换入。
export const spawnsByEncounter: Record<EncounterId, readonly Spawn[]> = {
  duel: [
    { id: "guard", archetype: "spear-guard", position: { x: 0, z: 2.1 }, yaw: Math.PI },
  ],
  pair: [
    { id: "bandit", archetype: "saber-bandit", position: { x: -1.7, z: 1.6 }, yaw: Math.PI },
    { id: "archer", archetype: "archer", position: { x: 2.6, z: 3.4 }, yaw: Math.PI },
  ],
  four: [
    { id: "bandit-a", archetype: "saber-bandit", position: { x: -1.8, z: 1.5 }, yaw: Math.PI },
    { id: "bandit-b", archetype: "saber-bandit", position: { x: 1.9, z: 1.4 }, yaw: Math.PI },
    { id: "guard", archetype: "spear-guard", position: { x: 0, z: 3.2 }, yaw: Math.PI },
    { id: "archer", archetype: "archer", position: { x: 3.1, z: 4.4 }, yaw: Math.PI },
  ],
};
