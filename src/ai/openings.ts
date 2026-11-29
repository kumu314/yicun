import type {
  ActorId,
  DecideEnemies,
  EnemyDecision,
  EnemyThinkView,
} from "../../contracts/v2/realtime.ts";
import { createOpponents } from "./opponents.ts";
import { createSpearOpeningOpponent, type SpearOpeningOptions } from "./spear-opening.ts";

// #42：把「枪手第二开局」安全接进现有敌人实现。
//
// #41 的 createSpearOpeningOpponent 只接管 spear-guard，对其他原型直接跳过；
// 直接拿它替换默认敌人实现，会丢掉弓手与刀兵的决策，三条群战无伤回放立刻变形。
//
// 这个工厂把两边合起来：
// - spear-guard 的决策来自开局模块（默认关闭，开启后才生效）
// - 其他原型原封不动委托给 createOpponents
// - 合并后按 actor 去重，同一个 actor 同一步只留一条
//
// 默认不开枪手开局，因此 createOpeningAwareOpponents() 与 createOpponents() 逐事件等价；
// 接线由 E 在 #9 的后续里做，本模块不改任何调用点。

export type OpeningAwareOptions = Readonly<{
  /** 枪手是否走突进-回拉开局。默认 false = 与 createOpponents 完全等价。 */
  spearOpening?: boolean;
  /** 传给 createOpponents 的枪手第一招，默认 thrust。 */
  firstGuardAttack?: "thrust" | "sweep";
  /** 传给开局模块的参数（蓄势步数、回拉区间、onPlan 等）。 */
  opening?: SpearOpeningOptions;
}>;

function actorOf(decision: EnemyDecision): ActorId {
  return decision.kind === "move" ? decision.actorId : decision.intent.actorId;
}

/**
 * 同一 actor 同一步只留第一条，保持原有顺序。
 *
 * 现在两边的 actor 集合本来不相交（legacy 剔掉枪手、opening 只产枪手），所以这一步是防御性的：
 * 将来 opening 若开始替非枪手原型出主意，或者有人把过滤条件放宽，合并处也不会出现"同一步两条命令"。
 * 单独导出是为了让测试能直接喂重复 actor 进去，验证它真的会去重。
 */
export function dedupeByActor(decisions: readonly EnemyDecision[]): EnemyDecision[] {
  const seen = new Set<ActorId>();
  const kept: EnemyDecision[] = [];
  for (const decision of decisions) {
    const actor = actorOf(decision);
    if (seen.has(actor)) continue;
    seen.add(actor);
    kept.push(decision);
  }
  return kept;
}

export function createOpeningAwareOpponents(options: OpeningAwareOptions = {}): DecideEnemies {
  const legacy = createOpponents(options.firstGuardAttack);
  const opening = options.spearOpening
    ? createSpearOpeningOpponent(options.opening)
    : null;

  // 默认档直接把旧实现交出去：没有包装、没有合并，逐事件等价。
  if (opening === null) return legacy;

  return (world: EnemyThinkView) => {
    const guardIds = new Set(
      world.battle.enemies
        .filter((enemy) => enemy.archetype === "spear-guard" && enemy.hp > 0)
        .map((enemy) => enemy.id),
    );
    const fromLegacy = legacy(world).filter((decision) => !guardIds.has(actorOf(decision)));
    const fromOpening = opening(world).filter((decision) => guardIds.has(actorOf(decision)));
    return dedupeByActor([...fromLegacy, ...fromOpening]);
  };
}
