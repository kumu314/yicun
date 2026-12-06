import type {
  BattleEngine,
  BattleEvent,
  BattleView,
  DecideEnemies,
  EncounterSetup,
  InputFrame,
  VecXZ,
} from "../../contracts/v2/realtime.ts";
import { threats } from "./threat.ts";
import { walk } from "./yard.ts";

// E's scripted integration double. A and C plug into the same BattleEngine and DecideEnemies ports.
export const practiceSetup: EncounterSetup = {
  encounterId: "duel",
  seed: 1501,
  weapons: ["sword", "spear"],
};
type Blade = "sword" | "spear";
// 替身只保留实现上的简化，时序/空间参数从兵器表派生，避免数值打磨后与真引擎分叉
// （曾因剑收招 14→10 导致真引擎第 22 步出枪、替身仍是第 25 步，同一 fixture 两套读数）。
import { guardSweepDamage, threatDamage, weapons } from "../engine/weapons.ts";
const bladeTiming = (id: Blade) => {
  const spec = weapons[id];
  return {
    windup: spec.windup,
    active: spec.active,
    total: spec.windup + spec.active + spec.recovery,
    min: spec.min,
    max: spec.max,
  };
};
const timings = {
  sword: bladeTiming("sword"),
  spear: bladeTiming("spear"),
};
type Strike = {
  id: string;
  start: number;
  weapon: Blade;
  yaw: number;
  connected: boolean;
};
type State = {
  weapons: readonly import("../../contracts/v2/realtime.ts").WeaponId[];
  v: BattleView;
  strike: Strike | null;
  queuedUntil: number;
  parryUntil: number;
  dodgeAt: number;
  seq: number;
};
const atan = (a: VecXZ, b: VecXZ) => Math.atan2(b.x - a.x, b.z - a.z);
function inArc(
  a: VecXZ,
  b: VecXZ,
  yaw: number,
  min: number,
  max: number,
  halfAngle: number,
) {
  const d = Math.hypot(a.x - b.x, a.z - b.z);
  return (
    d >= min && d <= max && Math.cos(atan(a, b) - yaw) >= Math.cos(halfAngle)
  );
}
type Payload<T> = T extends unknown
  ? Omit<T, "id" | "actorId" | "tick">
  : never;
export const practiceEngine: BattleEngine<State> = {
  start(setup) {
    if (
      setup.encounterId !== "duel" ||
      setup.weapons.some((w) => w !== "sword" && w !== "spear") ||
      !setup.weapons.length
    )
      throw Error("练习替身仅支持剑枪单挑");
    const start = setup.duelStart ?? {
      player: { position: { x: 0, z: 0 }, yaw: 0 },
      guard: { position: { x: 0, z: 2.1 }, yaw: Math.PI },
      selectedWeapon: setup.weapons[0],
    };
    const actor = (id: string, pose: typeof start.player) => ({
      id,
      ...pose,
      hp: 100,
      maxHp: 100,
    });
    return {
      weapons: setup.weapons,
      strike: null,
      queuedUntil: -1,
      parryUntil: -1,
      dodgeAt: 0,
      seq: 0,
      v: {
        tick: 0,
        runId: "practice-" + setup.seed,
        player: actor("player", start.player),
        enemies: [{ ...actor("guard", start.guard), archetype: "spear-guard" }],
        selectedWeapon: start.selectedWeapon,
        shownWeapon: start.selectedWeapon,
        dodgeReady: true,
        attackPhase: "idle",
        intents: [],
        outcome: "running",
      },
    };
  },
  view: (s) => s.v,
  enemyView: (s) => ({ battle: s.v, navigation: [] }),
  step(s, input: InputFrame, decisions) {
    const prev = s.v;
    const tick = input.tick;
    if (tick !== prev.tick) throw Error("输入步与模拟步不一致");
    if (prev.outcome !== "running") return { state: s, events: [] };
    const events: BattleEvent[] = [];
    function emit(actorId: string, e: Payload<BattleEvent>) {
      events.push({ ...e, actorId, tick, id: prev.runId + ":" + s.seq++ });
    }
    let weapon = prev.selectedWeapon;
    for (const edge of input.edges)
      if (edge.kind === "equip" && s.weapons.includes(edge.weapon)) {
        weapon = edge.weapon;
        emit("player", { kind: "equip", weapon });
      }
    const pressed = (kind: string) => input.edges.some((e) => e.kind === kind);
    const dodge = pressed("dodge") && tick >= s.dodgeAt;
    if (dodge) s.dodgeAt = tick + 48;
    const norm = Math.max(1, Math.hypot(input.move.x, input.move.z));
    const speed = dodge ? 0.7 : 0.075;
    const player = {
      ...prev.player,
      yaw: input.aimYaw,
      position: walk(prev.player.position, {
        x: (input.move.x * speed) / norm,
        z: (input.move.z * speed) / norm,
      }),
    };
    const guard = { ...prev.enemies[0] };
    const intents = [...prev.intents];
    for (const decision of decisions)
      if (decision.kind === "telegraph" && !intents.length) {
        intents.push(decision.intent);
        guard.yaw = decision.intent.aimYaw;
        emit(guard.id, { kind: "intent", intent: decision.intent });
      }
    if (s.strike && tick >= s.strike.start + timings[s.strike.weapon].total)
      s.strike = null;
    const parry = !dodge && !s.strike && pressed("parry") && weapon === "sword";
    if (parry) s.parryUntil = tick + 5;
    if (!dodge && !parry && (pressed("attack") || tick <= s.queuedUntil)) {
      if (!s.strike) {
        const blade = weapon as Blade;
        s.strike = {
          id: "p-" + tick,
          start: tick,
          weapon: blade,
          yaw: input.aimYaw,
          connected: false,
        };
        s.queuedUntil = -1;
        emit("player", {
          kind: "attackStart",
          attackId: s.strike.id,
          weapon: blade,
        });
      } else if (
        pressed("attack") &&
        tick + 6 >= s.strike.start + timings[s.strike.weapon].total
      )
        s.queuedUntil = tick + 6;
    }
    let phase: BattleView["attackPhase"] = "idle";
    if (s.strike) {
      const k = s.strike,
        t = timings[k.weapon],
        age = tick - k.start;
      phase =
        age < t.windup
          ? "windup"
          : age < t.windup + t.active
            ? "active"
            : "recovery";
      if (
        phase === "active" &&
        !k.connected &&
        inArc(
          player.position,
          guard.position,
          k.yaw,
          t.min,
          t.max,
          k.weapon === "sword" ? 0.85 : 0.35,
        )
      ) {
        k.connected = true;
        guard.hp = Math.max(0, guard.hp - 26);
        emit("player", {
          kind: "hit",
          attackId: k.id,
          targetId: "guard",
          damage: prev.enemies[0].hp - guard.hp,
        });
      }
      if (age === t.windup + t.active && !k.connected)
        emit("player", { kind: "miss", attackId: k.id, targetId: "guard" });
    }
    for (const i of intents)
      if (i.impactAt === tick && guard.hp > 0) {
        if (i.kind === "shot") continue;
        const shape = threats[i.kind];
        if (
          !inArc(
            guard.position,
            player.position,
            i.aimYaw,
            shape.near,
            shape.far,
            shape.halfAngle,
          )
        )
          emit("guard", { kind: "miss", attackId: i.id, targetId: "player" });
        else if (
          i.kind === "thrust" &&
          tick <= s.parryUntil &&
          Math.cos(atan(player.position, guard.position) - player.yaw) > 0.5
        )
          emit("player", { kind: "parry", attackId: i.id, targetId: "guard" });
        else {
          // 伤害从兵器表派生，别写死：真引擎的枪卫横扫是 48，和 threatDamage.sweep 的通用值不同。
          const power = i.kind === "sweep" ? guardSweepDamage : threatDamage[i.kind];
          player.hp = Math.max(0, player.hp - power);
          emit("guard", {
            kind: "hit",
            attackId: i.id,
            targetId: "player",
            damage: prev.player.hp - player.hp,
          });
        }
      }
    const outcome =
      guard.hp === 0 ? "win" : player.hp === 0 ? "loss" : "running";
    if (outcome !== "running") emit("player", { kind: "end", outcome });
    s.v = {
      ...prev,
      tick: tick + 1,
      player,
      enemies: [guard],
      selectedWeapon: weapon,
      shownWeapon: s.strike && phase !== "recovery" ? s.strike.weapon : weapon,
      dodgeReady: tick + 1 >= s.dodgeAt,
      attackPhase: phase,
      intents: intents.filter((i) => i.impactAt > tick),
      outcome,
    };
    return { state: s, events };
  },
};

export const practiceOpponent: DecideEnemies = ({ battle }) => {
  // Drills alternate a locked thrust and a sweep. The guard holds this spot for input testing.
  if (battle.tick % 56 !== 24) return [];
  const tick = battle.tick;
  const aimYaw = atan(battle.enemies[0].position, battle.player.position);
  return [
    {
      kind: "telegraph",
      intent: {
        id: "g-" + tick,
        actorId: "guard",
        targetId: "player",
        kind: Math.floor(tick / 56) % 2 === 0 ? "thrust" : "sweep",
        aimYaw,
        startsAt: tick,
        aimLocksAt: tick,
        impactAt: tick + 28,
        interruptibleUntil: null,
      },
    },
  ];
};
