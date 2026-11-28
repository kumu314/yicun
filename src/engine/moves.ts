import type { MoveId, WeaponId } from "../../contracts/v2/realtime.ts";
import type { Sector } from "./geometry.ts";
import { weapons } from "./weapons.ts";

// #33 的四式判定原型：剑两式、枪两式。
// 兵器表仍以 weapons.ts 为准，这里只叠加「同一兵器换招」的计时与空间参数，
// 供固定步回放和 A/E 联调挑选，正式接线走 #23。
export type BladeWeapon = "sword" | "spear";

export type AttackProfile = Readonly<{
  windup: number;
  active: number;
  recovery: number;
  min: number;
  max: number;
  halfAngle: number;
  damage: number;
  kind: "thrust" | "sweep" | "shot";
}>;

export type MoveSpec = AttackProfile &
  Readonly<{
    id: MoveId;
    weapon: BladeWeapon;
    name: string;
    // 给 D 的动作标记：起手与接触沿用 windup/active，扫掠方向单独标注。
    sweep: "right-to-left" | "left-to-right" | "straight";
    note: string;
  }>;

export const moves: Record<MoveId, MoveSpec> = {
  "sword-quick": {
    id: "sword-quick",
    weapon: "sword",
    name: "剑·近身快斩",
    windup: 4,
    active: 3,
    recovery: 8,
    min: 0.3,
    max: 1.2,
    halfAngle: 0.55,
    damage: 18,
    kind: "sweep",
    sweep: "right-to-left",
    note: "四式里起手最短，贴身抢刀；收招 8 步，打完能立刻再压。",
  },
  "sword-wide": {
    id: "sword-wide",
    weapon: "sword",
    name: "剑·横斩",
    windup: 9,
    active: 5,
    recovery: 18,
    min: 0.35,
    max: 1.85,
    halfAngle: 1.05,
    damage: 30,
    kind: "sweep",
    sweep: "left-to-right",
    note: "扇面更宽，能斩到偏侧目标；起手 9 步与收招 18 步是明确的暴露窗口。",
  },
  "spear-quick": {
    id: "spear-quick",
    weapon: "spear",
    name: "枪·快刺",
    windup: 7,
    active: 3,
    recovery: 14,
    min: 0.9,
    max: 2.5,
    halfAngle: 0.3,
    damage: 24,
    kind: "thrust",
    sweep: "straight",
    note: "中距直线快刺，起手短，抢在对手横移前出手。",
  },
  "spear-far": {
    id: "spear-far",
    weapon: "spear",
    name: "枪·远刺",
    windup: 14,
    active: 4,
    recovery: 26,
    min: 1.3,
    max: 3.6,
    halfAngle: 0.22,
    damage: 40,
    kind: "thrust",
    sweep: "straight",
    note: "最远单线重刺；起手 14 步里对手横移半步，枪尖就落空。",
  },
};

export function moveList(weapon: BladeWeapon): readonly MoveSpec[] {
  return Object.values(moves).filter((move) => move.weapon === weapon);
}

export function moveOf(weapon: WeaponId, id: MoveId): MoveSpec {
  const move = moves[id];
  if (!move) throw Error("未知招式：" + id);
  if (move.weapon !== weapon) throw Error("招式与兵器不匹配：" + weapon + " / " + id);
  return move;
}

// 没配招式时回落到兵器表，四式之外的兵器与既有回放保持原样。
export function profileOf(
  weapon: WeaponId,
  moveId: MoveId | null | undefined,
): AttackProfile {
  return moveId ? moveOf(weapon, moveId) : weapons[weapon];
}

export function moveShape(move: AttackProfile): Sector {
  return { near: move.min, far: move.max, halfAngle: move.halfAngle };
}
