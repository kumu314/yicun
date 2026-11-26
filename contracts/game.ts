export type Distance = "near" | "middle" | "far";
export type Stance = "强劲" | "重劲" | "柔劲";
export type School = "spear" | "saber" | "whip";
export type Weapon = "枪" | "刀" | "剑" | "鞭" | "弓" | "锤";
export type Start = Readonly<{
  seed: number; school: School; mode: "tutorial" | "campaign"; profile?: "demo-v15";
}>;

export type Action =
  | { type: "chooseStance"; stance: Stance }
  | { type: "play"; cardInstanceId: string }
  | { type: "adjustDistance"; direction: "nearer" | "farther" }
  | { type: "pickReward"; cardId: string }
  | { type: "undo" | "endTurn" | "retryBattle" | "restart" };

export type Effect = "rootEnemy" | "retreatOne" | "advanceOne" | "drawOne" | "stay";
export interface CardDefinition {
  readonly id: string; readonly name: string; readonly weapon: Weapon;
  readonly range: readonly Distance[]; readonly cost: number; readonly baseDamage: number;
  readonly effects: readonly Effect[]; readonly artKey: string;
  readonly bonusWhenRangeAdvantage?: number; readonly nearBonus?: number;
  readonly ignoresArmor?: boolean;
}
export interface Intent {
  readonly id: string; readonly movement: "advanceOne" | "retreatOne" | "stay";
  readonly kind: "attack" | "armor"; readonly damage: number;
}
export interface EnemyDefinition {
  readonly id: string; readonly name: string; readonly hp: number; readonly weapon: Weapon;
  readonly range: readonly Distance[]; readonly startDistance: Distance;
  readonly intents: readonly Intent[]; readonly openingArrowShield?: boolean;
}
export interface ArtAsset {
  readonly key: string; readonly path: string; readonly width: number; readonly height: number;
  readonly transparent: boolean; readonly source: string;
}
export interface Catalog {
  readonly cards: readonly CardDefinition[]; readonly enemies: readonly EnemyDefinition[];
  readonly art: readonly ArtAsset[];
}

export interface HandCard {
  readonly cardId: string; readonly instanceId: string; readonly name: string;
  readonly playable: boolean; readonly reason?: string;
}
export interface BattleView {
  readonly battleId: string; readonly turn: number;
  readonly phase: "chooseStance" | "action" | "reward" | "victory" | "defeat";
  readonly playerHp: number; readonly enemyHp: number; readonly distance: Distance;
  readonly energy: number; readonly stance: Stance | null; readonly enemyRooted: boolean;
  readonly intent: (Intent & { readonly projectedDistance: Distance }) | null;
  readonly hand: readonly HandCard[]; readonly canUndo: boolean;
  readonly result: "win" | "loss" | null; readonly rewards: readonly string[];
}
export type Transition<S> =
  | { readonly accepted: true; readonly state: S }
  | { readonly accepted: false; readonly reason: string; readonly state: S };
export interface Engine<S> {
  start(options: Start): S;
  dispatch(state: S, action: Action): Transition<S>;
  view(state: S): BattleView;
  events(state: S): readonly BattleEvent[];
}

export interface BattleEvent {
  readonly id: string; readonly turn: number; readonly actor: "player" | "enemy" | "system";
  readonly kind: "intent" | "attack" | "movement" | "status" | "reward" | "battleEnd";
  readonly cardId?: string; readonly distanceBefore?: Distance; readonly distanceAfter?: Distance;
  readonly damage?: number; readonly playerHpDelta?: number; readonly enemyHpDelta?: number;
  readonly hit?: boolean; readonly result?: "win" | "loss";
  readonly allowedToneKeys: readonly string[];
}
export interface ReportRequest {
  readonly rulesVersion: string; readonly runId: string; readonly battleId: string;
  readonly requestId: string; readonly kind: "intent" | "recap"; readonly events: readonly BattleEvent[];
}
export interface ReportReply {
  readonly runId: string; readonly battleId: string; readonly requestId: string;
  readonly eventId: string; readonly toneKey: string; readonly source: "model" | "template";
}
export type MakeReport = (request: ReportRequest) => Promise<ReportReply>;
