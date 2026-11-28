import type { BattleEngine } from "../../contracts/v2/realtime.ts";
import type { CombatState } from "./sim.ts";
import { createCombatEngine, standardRules } from "./sim.ts";

// 入门/训练档：只覆盖引擎侧规则，服务 #23 的「走位与反击收益」。
// - 敌人两次攻击之间留更长恢复，给玩家可读的反击窗口；
// - 威胁伤害降低，让首次试玩者有时间读懂受伤来源而非立刻落败。
// 核心物理、判定语义、共享契约与 AI 均不改动。
// 注意：首招观察时间属于敌人决策（createOpponents 的练习参数），
// 由 C 的显式难度参数工单（#50）提供，本模块不重复实现，避免职责冲突。
export const trainingRules = {
  ...standardRules,
  enemyRecover: 90,
  threatDamage: { thrust: 18, sweep: 20, shot: 20 },
  guardSweepDamage: 22,
} as const;

export const trainingEngine: BattleEngine<CombatState> =
  createCombatEngine(trainingRules);
