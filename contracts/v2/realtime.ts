export const RULESET = "yicun-realtime-v2" as const;
// #76：60 → 30。/ 原节奏下一场决斗 72 步就结束（1.2 秒），玩家反应时间 0.25 秒只够
// 反应一次；降到 30 后同一段逻辑变成 2.4 秒、敌人蓄势 0.77 秒，判定与回放全部不变。
export const TICKS_PER_SECOND = 30;
export type WeaponId = "sword" | "spear" | "whip" | "bow";
export type MoveId = "sword-quick" | "sword-wide" | "spear-quick" | "spear-far";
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

// 闯关用的敌人规格。hp / boss 缺省时回落到兵器表的 enemyHp 与普通敌人外观，
// 因此既有 duel/pair/four 遭遇不传 spawns 时行为逐字节不变。
export interface SpawnSpec {
  readonly id: ActorId;
  readonly archetype: "spear-guard" | "saber-bandit" | "archer";
  readonly position: VecXZ;
  readonly yaw: number;
  readonly hp?: number;
  readonly boss?: boolean;
}

export interface EncounterSetup {
  readonly encounterId: EncounterId;
  // 只拼进 runId，不驱动随机；换 seed 不改变模拟，见 contracts/v2/README.md 约定。
  readonly seed: number;
  readonly weapons: readonly WeaponId[];
  // 原型期的换招钩子：按兵器指定招式；缺省时回落到兵器表，既有客户端不受影响。
  readonly moves?: Readonly<Partial<Record<WeaponId, MoveId>>>;
  // 闯关：显式指定敌人列表，覆盖 encounterId 的默认站位。
  readonly spawns?: readonly SpawnSpec[];
  // 闯关：进入本关时玩家的血量，用于跨关延续与失败重试；缺省为满血。
  readonly playerHp?: number;
  readonly duelStart?: Readonly<{
    player: Readonly<{ position: VecXZ; yaw: number }>;
    guard: Readonly<{ position: VecXZ; yaw: number }>;
    selectedWeapon: WeaponId;
  }>;
}

// #83 群战战术标记。仅在 origin 档由 C 的决策层产生，standard 档恒为 undefined，
// 因此零差值回放的事件流里这一字段不存在、不影响逐 tick 对照。
//   feint = 佯攻后撤（预警完整但刺空，诱玩家闪/拨，把资源让给夹击同伴）
//   flank = 侧后夹击（从玩家侧后方向发起的协同突进）
//   press = 错峰连击（紧跟前一记 impact 的压迫出手，逼玩家连续躲避）
export type TacticId = "feint" | "flank" | "press";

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
  readonly tactic?: TacticId;
}

export interface ActorView {
  readonly id: ActorId;
  readonly position: VecXZ;
  readonly yaw: number;
  readonly hp: number;
  readonly maxHp: number;
}

export interface ProjectileView {
  readonly id: string;
  readonly actorId: ActorId;
  readonly position: VecXZ;
  readonly yaw: number;
}

export interface BattleView {
  readonly tick: number;
  readonly runId: string;
  readonly player: ActorView;
  readonly enemies: readonly (ActorView & Readonly<{
    archetype: "spear-guard" | "saber-bandit" | "archer";
    // 闯关 boss：仅影响渲染辨识度（体型/称谓），不改判定与 AI。
    readonly boss?: boolean;
  }>)[];
  readonly selectedWeapon: WeaponId;
  readonly shownWeapon: WeaponId;
  readonly dodgeReady: boolean;
  readonly attackPhase: "idle" | "windup" | "active" | "recovery";
  readonly intents: readonly Intent[];
  readonly projectiles?: readonly ProjectileView[];
  readonly outcome: "running" | "win" | "loss";
}

export interface NavigationAnchor {
  readonly id: string;
  readonly position: VecXZ;
  readonly seesPlayer: boolean;
}

export interface EnemyNavigation {
  readonly actorId: ActorId;
  readonly seesPlayer: boolean;
  readonly nextAttackAt: number;
  readonly reachableAnchors: readonly NavigationAnchor[];
}

export interface EnemyThinkView {
  readonly battle: BattleView;
  readonly navigation: readonly EnemyNavigation[];
}

export type EnemyDecision =
  | Readonly<{ kind: "move"; actorId: ActorId; anchorId: string }>
  | Readonly<{ kind: "telegraph"; intent: Intent }>;

type EventData =
  | Readonly<{ kind: "intent"; intent: Intent }>
  | Readonly<{ kind: "equip"; weapon: WeaponId }>
  | Readonly<{ kind: "attackStart"; attackId: string; weapon: WeaponId; moveId?: MoveId }>
  | Readonly<{ kind: "hit"; attackId: string; targetId: ActorId; damage: number }>
  | Readonly<{ kind: "parry" | "dodge" | "miss" | "interrupt"; attackId: string; targetId: ActorId }>
  | Readonly<{ kind: "end"; outcome: "win" | "loss" }>;

export type BattleEvent = Readonly<{
  id: string;
  tick: number;
  actorId: ActorId;
}> & EventData;

export interface BattleEngine<State> {
  start(setup: EncounterSetup): State;
  step(state: State, input: InputFrame, enemyDecisions: readonly EnemyDecision[]): Readonly<{
    state: State;
    events: readonly BattleEvent[];
  }>;
  view(state: State): BattleView;
  enemyView(state: State): EnemyThinkView;
}

export type DecideEnemies = (world: EnemyThinkView) => readonly EnemyDecision[];
