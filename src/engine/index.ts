export { ContentError, parseBattleContent } from './content.ts';
export { dispatch, start, view } from './battle.ts';
export type { StartOptions } from './battle.ts';
export {
  computeDamage,
  distanceLabel,
  energyCap,
  energyOf,
  intentText,
  rangeLabel,
  stepDistance,
} from './rules.ts';
export type {
  ActionResult,
  BattleAction,
  BattleContent,
  BattleEvent,
  BattleMode,
  BattlePhase,
  BattleResult,
  BattleSetup,
  BattleSnapshot,
  BattleState,
  BattleView,
  CardDef,
  CardEffect,
  CardInstance,
  CardPreview,
  CardView,
  ContentInitial,
  Distance,
  EnemyDef,
  EnemyIntent,
  EventKind,
  HpPair,
  IntentView,
  Movement,
  RejectionReason,
  Stance,
} from './types.ts';
export { DISTANCE_ORDER, STANCES, STANCE_ENERGY } from './types.ts';
