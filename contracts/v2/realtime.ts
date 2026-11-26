export const RULESET = "yicun-realtime-v2" as const;
export const TICKS_PER_SECOND = 60;
export type WeaponId = "sword" | "spear" | "whip" | "bow";
export type EncounterId = "duel" | "pair" | "four";
export type ActorId = string;
export type VecXZ = Readonly<{ x: number; z: number }>;

export type InputEdge =
  | Readonly<{ kind: "equip"; weapon: WeaponId }>
  | Readonly<{ kind: "attack" | "dodge" | "parry" }>;

export interface InputFrame {
  readonly tick: number;
  readonly move: VecXZ;
  readonly aimYaw: number;
  readonly edges: readonly InputEdge[];
}

export interface EncounterSetup {
  readonly encounterId: EncounterId;
  readonly seed: number;
  readonly weapons: readonly WeaponId[];
}

export interface Intent {
  readonly id: string;
  readonly actorId: ActorId;
  readonly kind: "thrust" | "sweep" | "shot";
  readonly targetId: ActorId;
  readonly aimYaw: number;
  readonly startsAt: number;
  readonly aimLocksAt: number;
  readonly impactAt: number;
  readonly interruptibleUntil: number | null;
}

export interface ActorView {
  readonly id: ActorId;
  readonly position: VecXZ;
  readonly yaw: number;
  readonly hp: number;
  readonly maxHp: number;
}

export interface BattleView {
  readonly tick: number;
  readonly runId: string;
  readonly player: ActorView;
  readonly enemies: readonly ActorView[];
  readonly selectedWeapon: WeaponId;
  readonly shownWeapon: WeaponId;
  readonly attackPhase: "idle" | "windup" | "active" | "recovery";
  readonly intents: readonly Intent[];
  readonly outcome: "running" | "win" | "loss";
}

type EventData =
  | Readonly<{ kind: "intent"; intent: Intent }>
  | Readonly<{ kind: "equip"; weapon: WeaponId }>
  | Readonly<{ kind: "attackStart"; attackId: string; weapon: WeaponId }>
  | Readonly<{ kind: "hit"; attackId: string; targetId: ActorId; damage: number }>
  | Readonly<{ kind: "parry" | "dodge" | "miss"; attackId: string; targetId: ActorId }>
  | Readonly<{ kind: "end"; outcome: "win" | "loss" }>;

export type BattleEvent = Readonly<{
  id: string;
  tick: number;
  actorId: ActorId;
}> & EventData;

export interface BattleEngine<State> {
  start(setup: EncounterSetup): State;
  step(state: State, input: InputFrame, proposedIntents: readonly Intent[]): Readonly<{
    state: State;
    events: readonly BattleEvent[];
  }>;
  view(state: State): BattleView;
}

export type DecideEnemyIntents = (world: BattleView) => readonly Intent[];
