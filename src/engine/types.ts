export type Distance = 'near' | 'middle' | 'far';
export type Stance = '强劲' | '重劲' | '柔劲';
export type Movement = 'advanceOne' | 'retreatOne' | 'stay';
export type CardEffect = Movement | 'rootEnemy';
export type BattleMode = 'tutorial' | 'formal';

export const DISTANCE_ORDER: readonly Distance[] = ['near', 'middle', 'far'];
export const STANCES: readonly Stance[] = ['强劲', '重劲', '柔劲'];
export const STANCE_ENERGY: Record<Stance, number> = { 强劲: 3, 重劲: 3, 柔劲: 4 };

export interface CardDef {
  id: string;
  name: string;
  weapon: string;
  range: Distance[];
  cost: number;
  baseDamage: number;
  afterHit?: CardEffect;
  bonusWhenRangeAdvantage?: number;
}

export interface EnemyIntent {
  movement: Movement;
  damage: number;
  note?: string;
}

export interface EnemyDef {
  id: string;
  weapon: string;
  range: Distance[];
  intents: EnemyIntent[];
}

export interface ContentInitial {
  turn?: number;
  playerHp: number;
  enemyHp: number;
  distance: Distance;
  stance: Stance | null;
  energy?: number;
  enemyRooted?: boolean;
  hand: string[];
  drawPile?: string[];
  discardPile?: string[];
  enemy: EnemyDef;
}

export interface BattleContent {
  version: number;
  initial: ContentInitial;
  cards: CardDef[];
}

export interface CardInstance {
  instanceId: string;
  cardId: string;
}

export interface BattleSetup {
  mode: BattleMode;
  seed: number;
  school?: string;
  battleId: string;
  content: BattleContent;
}

export type RejectionReason =
  | 'battleOver'
  | 'stanceNotChosen'
  | 'stanceInvalid'
  | 'cannotChangeStance'
  | 'cardNotInHand'
  | 'outOfRange'
  | 'notEnoughEnergy'
  | 'nothingToUndo'
  | 'adjustNotAvailable'
  | 'adjustAlreadyUsed'
  | 'distanceBoundary'
  | 'notAvailable'
  | 'unknownAction';

export type EventKind =
  | 'stance'
  | 'play'
  | 'adjustDistance'
  | 'enemyRooted'
  | 'enemyMove'
  | 'enemyAttack'
  | 'enemyMiss'
  | 'result';

export interface HpPair {
  player: number;
  enemy: number;
}

export interface BattleEvent {
  id: string;
  turn: number;
  actor: 'player' | 'enemy' | 'system';
  kind: EventKind;
  cardInstanceId?: string;
  cardId?: string;
  distanceBefore: Distance;
  distanceAfter: Distance;
  damage: number;
  hit?: boolean;
  hpBefore: HpPair;
  hpAfter: HpPair;
  result?: 'win' | 'lose';
  note?: string;
}

export type BattleResult = 'win' | 'lose';
export type BattlePhase = 'player' | 'over';

export interface BattleState {
  setup: BattleSetup;
  turn: number;
  phase: BattlePhase;
  distance: Distance;
  playerHp: number;
  playerMaxHp: number;
  enemyHp: number;
  enemyMaxHp: number;
  stance: Stance | null;
  energySpent: number;
  hand: CardInstance[];
  drawPile: CardInstance[];
  discardPile: CardInstance[];
  enemyRooted: boolean;
  intentIndex: number;
  playedThisTurn: number;
  adjustUsed: boolean;
  result: BattleResult | null;
  lastAttackDamageBeforeHpClamp: number | null;
  log: BattleEvent[];
  eventSeq: number;
  undoStack: BattleSnapshot[];
  retries: number;
}

export type BattleSnapshot = Omit<BattleState, 'setup' | 'stance' | 'undoStack'>;

export type BattleAction =
  | { type: 'chooseStance'; stance: Stance }
  | { type: 'play'; cardInstanceId: string }
  | { type: 'adjustDistance'; direction: 'near' | 'far' }
  | { type: 'undo' }
  | { type: 'endTurn' }
  | { type: 'pickReward'; cardId: string }
  | { type: 'retryBattle' }
  | { type: 'restart' };

export interface ActionResult {
  accepted: boolean;
  state: BattleState;
  reason?: RejectionReason;
  detail?: string;
  events: BattleEvent[];
}

export interface CardPreview {
  damage: number;
  distanceAfter: Distance;
  lethal: boolean;
  advantage: boolean;
}

export interface CardView {
  instanceId: string;
  cardId: string;
  name: string;
  weapon: string;
  cost: number;
  baseDamage: number;
  range: Distance[];
  playable: boolean;
  rejection?: RejectionReason;
  detail?: string;
  preview?: CardPreview;
}

export interface IntentView {
  movement: Movement;
  damage: number;
  note?: string;
  text: string;
  predictedDistance: Distance;
  predictedHit: boolean;
  rooted: boolean;
}

export interface BattleView {
  battleId: string;
  turn: number;
  phase: BattlePhase;
  distance: Distance;
  playerHp: number;
  playerMaxHp: number;
  enemyHp: number;
  enemyMaxHp: number;
  stance: Stance | null;
  energy: number;
  energyCap: number;
  enemyRooted: boolean;
  enemy: { id: string; weapon: string; range: Distance[] };
  intent: IntentView;
  hand: CardView[];
  canUndo: boolean;
  result: BattleResult | null;
  log: BattleEvent[];
}
