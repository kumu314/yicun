import type { EncounterSetup, WeaponId } from "../../contracts/v2/realtime.ts";
import type { Spawn } from "./encounters.ts";

export type CampaignStage = Readonly<{
  id: string;
  name: string;
  intro: string;
  spawns: readonly Spawn[];
  // 过关后回复的血量（上限 100）：给连续闯关一点喘息，但不抹掉受伤代价。
  heal: number;
}>;

// 上山剿匪：从山道哨兵打到匪首。敌人数量与种类逐关增加，最后一关是 boss。
// 站位沿用已验收的 yard 坐标，避开门柱（x=±2, z=3.9）与矮墙（x=-3.9, z=0.6）。
export const campaignStages: readonly CampaignStage[] = [
  {
    id: "trail",
    name: "山道哨兵",
    intro: "山脚下的第一个哨兵。观察预警，离开刀路，在收招时回击。",
    heal: 35,
    spawns: [
      { id: "bandit-a", archetype: "saber-bandit", position: { x: 0, z: 2.2 }, yaw: Math.PI },
    ],
  },
  {
    id: "grove",
    name: "林间伏击",
    intro: "两名刀兵一左一右。保持退路，别被夹在中间。",
    heal: 30,
    spawns: [
      { id: "bandit-a", archetype: "saber-bandit", position: { x: -1.7, z: 1.6 }, yaw: Math.PI },
      { id: "bandit-b", archetype: "saber-bandit", position: { x: 1.8, z: 1.8 }, yaw: Math.PI },
    ],
  },
  {
    id: "creek",
    name: "溪边伏兵",
    intro: "弓手在远处放箭，枪手守住正面。借门柱挡箭，先绕开枪路。",
    heal: 30,
    spawns: [
      { id: "bandit-a", archetype: "saber-bandit", position: { x: -1.5, z: 1.5 }, yaw: Math.PI },
      { id: "guard", archetype: "spear-guard", position: { x: 0.4, z: 2.8 }, yaw: Math.PI },
      { id: "archer", archetype: "archer", position: { x: 2.8, z: 4.4 }, yaw: Math.PI },
    ],
  },
  {
    id: "gate",
    name: "山寨前哨",
    intro: "刀兵、枪手与弓手齐到。留意错峰出手，逐个击破。",
    heal: 25,
    spawns: [
      { id: "bandit-a", archetype: "saber-bandit", position: { x: -1.8, z: 1.5 }, yaw: Math.PI },
      { id: "bandit-b", archetype: "saber-bandit", position: { x: 1.9, z: 1.4 }, yaw: Math.PI },
      { id: "guard", archetype: "spear-guard", position: { x: 0, z: 3.2 }, yaw: Math.PI },
      { id: "archer", archetype: "archer", position: { x: 3.1, z: 4.4 }, yaw: Math.PI },
    ],
  },
  {
    id: "chief",
    name: "匪首 · 黑风寨主",
    intro: "匪首血厚力沉，四名喽啰护在四周。先清杂兵，再集火匪首。",
    heal: 0,
    spawns: [
      {
        id: "chief",
        archetype: "spear-guard",
        position: { x: 0, z: 2.9 },
        yaw: Math.PI,
        hp: 220, // 普通敌人 100；匪首约八记剑/鞭的耐久，是真正的收尾战。
        boss: true,
      },
      { id: "guard", archetype: "spear-guard", position: { x: -0.8, z: 3.3 }, yaw: Math.PI },
      { id: "bandit-a", archetype: "saber-bandit", position: { x: -2.0, z: 1.5 }, yaw: Math.PI },
      { id: "bandit-b", archetype: "saber-bandit", position: { x: 2.0, z: 1.5 }, yaw: Math.PI },
      { id: "archer", archetype: "archer", position: { x: 3.1, z: 4.4 }, yaw: Math.PI },
    ],
  },
];

// 闯关 setup：encounterId 仅为满足契约的合法值，实际站位一律由 spawns 覆盖。
export function campaignSetup(
  stageIndex: number,
  weapons: readonly WeaponId[],
  playerHp?: number,
): EncounterSetup {
  const stage = campaignStages[stageIndex];
  if (!stage) throw Error("未知关卡：" + stageIndex);
  return {
    encounterId: "four",
    seed: 2000 + stageIndex,
    weapons: [...weapons],
    spawns: stage.spawns,
    playerHp,
  };
}
