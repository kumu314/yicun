import type {
  ActorId,
  DecideEnemies,
  EnemyDecision,
  Intent,
} from "../../contracts/v2/realtime.ts";
import { gap, yawTo } from "../engine/geometry.ts";

const attacks = {
  thrust: { near: 1.1, far: 2.95, preferred: 2.2, windup: 32, lockLead: 10 },
  sweep: { near: 0, far: 2.5, preferred: 1.4, windup: 23, lockLead: 12 },
  shot: { near: 3.5, far: 9, preferred: 4.4, windup: 42, lockLead: 14 },
};

export function createOpponents(
  firstGuardAttack: "thrust" | "sweep" = "thrust",
  practice?: Readonly<{
    openingDelay: number;
    thrustWindup: number;
    thrustLockLead: number;
    sweepWindup: number;
  }>,
): DecideEnemies {
  const nextGuardAttack = new Map<ActorId, "thrust" | "sweep">();

  return ({ battle, navigation }) => {
    const { player, tick } = battle;
    if (practice && tick < practice.openingDelay) return [];
    const decisions: EnemyDecision[] = [];
    const claimedImpacts = battle.intents.map((intent) => intent.impactAt);
    const busy = new Set(battle.intents.map((intent) => intent.actorId));

    for (const lane of [...navigation].sort(
      (a, b) => a.nextAttackAt - b.nextAttackAt,
    )) {
      const enemy = battle.enemies.find((actor) => actor.id === lane.actorId);
      if (
        !enemy ||
        enemy.hp <= 0 ||
        busy.has(enemy.id) ||
        tick < lane.nextAttackAt
      )
        continue;

      const kind =
        enemy.archetype === "spear-guard"
          ? (nextGuardAttack.get(enemy.id) ?? firstGuardAttack)
          : enemy.archetype === "archer"
            ? "shot"
            : "sweep";
      const attack = attacks[kind];
      const range = gap(enemy.position, player.position);
      if (lane.seesPlayer && range >= attack.near && range <= attack.far) {
        const windup = !practice
          ? attack.windup
          : kind === "thrust"
            ? practice.thrustWindup
            : kind === "sweep"
              ? practice.sweepWindup
              : attack.windup;
        const lockLead =
          practice && kind === "thrust"
            ? practice.thrustLockLead
            : attack.lockLead;
        const impactAt = tick + windup;
        // Keep enough space between expected impacts for a second evasion.
        if (claimedImpacts.some((other) => Math.abs(other - impactAt) < 15))
          continue;
        const intent: Intent = {
          id: enemy.id + "-" + tick,
          actorId: enemy.id,
          targetId: player.id,
          kind,
          startsAt: tick,
          aimYaw: yawTo(enemy.position, player.position),
          aimLocksAt: impactAt - lockLead,
          impactAt,
          interruptibleUntil: impactAt - lockLead,
        };
        claimedImpacts.push(impactAt);
        decisions.push({ kind: "telegraph", intent });
        if (enemy.archetype === "spear-guard") {
          nextGuardAttack.set(enemy.id, kind === "thrust" ? "sweep" : "thrust");
        }
        continue;
      }

      let best = Infinity;
      let anchorId: string | undefined;
      for (const anchor of lane.reachableAnchors) {
        const crowded = battle.enemies.some(
          (other) =>
            other.id !== enemy.id &&
            other.hp > 0 &&
            gap(other.position, anchor.position) < 0.8,
        );
        const score =
          Math.abs(gap(anchor.position, player.position) - attack.preferred) *
            2 +
          gap(anchor.position, enemy.position) * 0.4 +
          (anchor.seesPlayer ? 0 : 6) +
          (crowded ? 3 : 0);
        if (score < best) {
          best = score;
          anchorId = anchor.id;
        }
      }
      if (anchorId)
        decisions.push({ kind: "move", actorId: enemy.id, anchorId });
    }
    return decisions;
  };
}
