// #83 群战战术：在 origin 档给多敌局引入佯攻 / 侧后夹击 / 错峰连击。
//
// 三类行为都只挂在 C 的决策层（src/ai/opponents.ts），引擎结算语义不变——
// thrust / sweep / shot 的伤害、扇面、可躲窗口仍由 src/engine/sim.ts 与 weapons.ts
// 的既有常量决定。这里只决定「敌人什么时候、朝哪个方向、以什么节奏提 intent」，
// 并在 intent.tactic 上留一个标记供战报归因。
//
// standard / intro / guarded 档不进入任何战术分支（difficulty.tactics = false），
// 因此四条无伤回放的逐 tick 零差值不受影响。

import type { VecXZ } from "../../contracts/v2/realtime.ts";
import { angleGap, yawTo } from "../engine/geometry.ts";

export type TacticId = "feint" | "flank" | "press";

// 弓手后撤：origin 档且被贴到 shot.near（3.5 m）以内时，把站位偏好推到最远环（5.6 m），
// 让弓手主动拉开距离而不是往玩家身上凑。只改 anchor 评分，不产生新的 intent.tactic——
// 因此不进 TacticId 联合类型，也不出现在战报归因里（没有对应事件，不能假装有）。
export const RETREAT_PREFERRED_DISTANCE = 5.6;

// 佯攻偏航量（弧度）。threatShapes.thrust.halfAngle = 0.28，偏 0.55 已远超扇面半径，
// 保证预警图形完整、但 impactAt 当步 insideSector 判 false（刺空）。
// 佯攻只挂在 thrust 上：sweep 扇面 halfAngle = 1.65，偏 0.55 仍可能擦中，违背「打不中」。
// 配合 opponents.ts 把 feint 的 aimLocksAt 设为 startsAt：起手即锁定偏航，跳过引擎蓄势期
// 重算（sim.ts 会把 aimYaw 覆盖回直指玩家），让偏移贯穿到结算、真正刺空。
export const FEINT_YAW_OFFSET = 0.55;

// 错峰连击的最小间隔（步）。standard 档 claimedImpacts 间隔下限是 15（见 opponents.ts），
// origin 档压到 14：比标准略紧一拍，足以让第二记 impact 偶尔咬住第一记的收尾，
// 但仍留出一次闪步冷却（30 步）的余量，让连续走位可解、站桩不可解。
export const PRESS_MIN_GAP = 14;

// standard 档的 impact 间隔下限，单独命名便于 press 判定引用「比标准更紧」。
export const STANDARD_IMPACT_GAP = 15;

// 侧后夹角阈值：来源相对玩家朝向的夹角 ≥ π/4 视为侧后/侧方（flank）。
// π/4 = 45°：four 局出生点 bandit-a/b 已落在玩家侧方，开局即构成夹击读数，
// 比 π/2（正后）更贴合「一打多被围」的实际体感。
export const FLANK_REAR_ANGLE = Math.PI / 4;

// 佯攻冷却（步）：同一敌人两次佯攻至少间隔这么多步，避免佯攻泛滥把节奏打散、
// 也避免佯攻把 thrust 的真实威胁稀释成「敌人只会空刺」。
export const FEINT_COOLDOWN = 200;

// origin 档 anchor 评分的侧后偏好（负分让侧后 anchor 更易被选）。0 = 不主动改 anchor 评分，
// flank 仍按 isRearSource 在出招时标记（four 局出生点已在侧方），避免把敌人硬拽到身后、
// 破坏 expert 回放里玩家绕柱卡视野的走位节奏。
export const FLANK_REAR_BIAS = 0;

/**
 * 来源是否处在玩家侧后。用于 flank 判定与 anchor 评分偏好：
 * 玩家看向来源的方向 = yawTo(player, source)，与玩家朝向 playerYaw 的夹角 ≥ π/2 即侧后。
 */
export function isRearSource(source: VecXZ, player: VecXZ, playerYaw: number): boolean {
  return angleGap(yawTo(player, source), playerYaw) >= FLANK_REAR_ANGLE;
}
