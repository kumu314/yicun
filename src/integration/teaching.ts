import fixture from "../../fixtures/first-battle.json" with { type: "json" };
import type { Action, BattleEvent, BattleView, Distance, Engine, Stance, Transition } from "../../contracts/game.ts";

// Named snapshots belong to the integration fixture. No damage formula or AI lives here.
type Point = "opening" | "whipped" | "retreated" | "pinnedFar" | "caught" | "missed" | "aimed" | "won" | "wonNext";
interface Frame {
  playerHp: number; enemyHp: number; distance: Distance; energy: number;
  hand: readonly string[]; text: string; turn?: number; rooted?: boolean; stance?: Stance | null;
}
const frames: Record<Point, Frame> = {
  opening: { playerHp: 20, enemyHp: 10, distance: "middle", energy: 3, hand: fixture.initial.hand, text: "莽刀兵将进一格。试试用枪退远，或者先用鞭定住他。" },
  whipped: { playerHp: 20, enemyHp: 8, distance: "middle", energy: 2, hand: ["spear","arrow"], rooted: true, text: "鞭梢锁住了脚步。趁他追不上，试试探马枪。" },
  retreated: { playerHp: 20, enemyHp: 7, distance: "far", energy: 2, hand: ["whip","arrow"], text: "你退到了远处。结束回合，看他能不能追上。" },
  pinnedFar: { playerHp: 20, enemyHp: 5, distance: "far", energy: 1, hand: ["arrow"], rooted: true, text: "敌人被定在远处。出箭可以收招，结束回合可以查看刀兵的落点。" },
  caught: { playerHp: 16, enemyHp: 7, distance: "middle", energy: 0, hand: [], turn: 2, stance: null, text: "刀兵追到中距，砍中你 4 点。此条样例到此结束，可重试另一种顺序。" },
  missed: { playerHp: 20, enemyHp: 5, distance: "far", energy: 0, hand: ["arrow"], turn: 2, stance: null, text: "定身挡下追击，刀在远处落空。下一回合可选重劲再出箭。" },
  aimed: { playerHp: 20, enemyHp: 5, distance: "far", energy: 3, hand: ["arrow"], turn: 2, text: "重劲已定。穿云箭够得着远处的莽刀兵。" },
  won: { playerHp: 20, enemyHp: 0, distance: "far", energy: 0, hand: [], text: "穿云箭命中，莽刀兵未及出刀。你在第一回合收下这一战。" },
  wonNext: { playerHp: 20, enemyHp: 0, distance: "far", energy: 2, hand: [], turn: 2, text: "刀兵上一回合扑空。你在远处一箭收招，仍有 20 点气血。" }
};
export interface TeachingState { readonly point: Point; readonly history: readonly Point[]; readonly trail: readonly Point[] }
export const startTeaching = (): TeachingState => ({ point: "opening", history: [], trail: [] });
export const message = (state: TeachingState) => frames[state.point].text;
const next: Partial<Record<Point, Record<string, Point>>> = {
  opening: { whip: "whipped", spear: "retreated" }, whipped: { spear: "pinnedFar" },
  retreated: { endTurn: "caught" }, pinnedFar: { arrow: "won", endTurn: "missed" },
  missed: { "重劲": "aimed" }, aimed: { arrow: "wonNext" }
};
export function viewTeaching(state: TeachingState): BattleView {
  const f = frames[state.point];
  const settled = f.enemyHp === 0;
  const intent = state.point === "caught" || state.point === "missed" || state.point === "aimed" ? "stay" : "advanceOne";
  const projectedDistance = intent === "stay" || f.rooted ? f.distance : f.distance === "far" ? "middle" : "near";
  return {
    battleId: "fixture-bandit", playerHp: f.playerHp, enemyHp: f.enemyHp, distance: f.distance,
    energy: f.energy, turn: f.turn ?? 1, stance: f.stance === undefined ? "重劲" : f.stance,
    phase: settled ? "victory" : f.stance === null ? "chooseStance" : "action",
    result: settled ? "win" : null, rewards: [], enemyRooted: !!f.rooted, canUndo: state.history.length > 0,
    intent: settled ? null : { id: intent, kind: "attack", movement: intent, damage: 4, projectedDistance },
    hand: f.hand.map(id => {
      const card = fixture.cards.find(c => c.id === id)!;
      const reachable = card.range.includes(f.distance);
      const playable = !!next[state.point]?.[id];
      return { cardId: id, instanceId: "t-" + id, name: card.name, playable,
        reason: playable ? undefined : !reachable ? "outOfRange" : "outsideFixture" };
    })
  };
}
export function stepTeaching(state: TeachingState, action: Action): Transition<TeachingState> {
  const reject = (reason: string): Transition<TeachingState> => ({ accepted: false, reason, state });
  if (action.type === "restart" || action.type === "retryBattle") return { accepted: true, state: startTeaching() };
  if (action.type === "undo") {
    const prior = state.history.at(-1);
    return prior ? { accepted: true, state: { point: prior, history: state.history.slice(0,-1), trail: state.trail.slice(0,-1) } } : reject("undoBoundary");
  }
  let key: string = action.type;
  if (action.type === "play") {
    const card = viewTeaching(state).hand.find(c => c.instanceId === action.cardInstanceId);
    if (!card) return reject("cardNotInHand");
    if (!card.playable) return reject(card.reason!);
    key = card.cardId;
  } else if (action.type === "chooseStance") key = action.stance;
  const point = next[state.point]?.[key];
  if (!point) return reject("outsideFixture");
  const history = action.type === "play" && frames[point].enemyHp > 0 ? [...state.history, state.point] : [];
  return { accepted: true, state: { point, history, trail: [...state.trail, point] } };
}

const facts: Partial<Record<Point, Omit<BattleEvent, "id" | "turn">>> = {
  whipped: { kind: "attack", actor: "player", cardId: "whip", damage: 2, enemyHpDelta: -2, hit: true, allowedToneKeys: ["calm"] },
  retreated: { kind: "attack", actor: "player", cardId: "spear", damage: 3, enemyHpDelta: -3, hit: true, distanceBefore: "middle", distanceAfter: "far", allowedToneKeys: ["calm"] },
  pinnedFar: { kind: "attack", actor: "player", cardId: "spear", damage: 3, enemyHpDelta: -3, hit: true, distanceBefore: "middle", distanceAfter: "far", allowedToneKeys: ["calm"] },
  caught: { kind: "attack", actor: "enemy", damage: 4, playerHpDelta: -4, hit: true, distanceBefore: "far", distanceAfter: "middle", allowedToneKeys: ["tense"] },
  missed: { kind: "attack", actor: "enemy", damage: 0, playerHpDelta: 0, hit: false, distanceBefore: "far", distanceAfter: "far", allowedToneKeys: ["calm"] }
};
const finalArrow = { kind: "attack", actor: "player", cardId: "arrow", damage: 7, enemyHpDelta: -5, hit: true, allowedToneKeys: ["decisive"] } as const;
export function eventsTeaching(state: TeachingState): readonly BattleEvent[] {
  const events: BattleEvent[] = [];
  for (const point of state.trail) {
    const win = point === "won" || point === "wonNext";
    const turn = point === "wonNext" ? 2 : 1;
    const fact = win ? finalArrow : facts[point];
    if (fact) events.push({ ...fact, id: "fixture-" + point, turn });
    if (win) events.push({ kind: "battleEnd", actor: "system", result: "win", turn,
      id: "fixture-victory", allowedToneKeys: ["decisive"] });
  }
  return events;
}
export const teachingEngine: Engine<TeachingState> = {
  start(options) {
    if (options.mode !== "tutorial") throw new RangeError("首战样例仅支持 tutorial");
    return startTeaching();
  },
  dispatch: stepTeaching, view: viewTeaching, events: eventsTeaching
};
