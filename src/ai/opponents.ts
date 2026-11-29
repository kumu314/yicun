import type { ActorId, DecideEnemies, EnemyDecision, Intent } from "../../contracts/v2/realtime.ts";
import { gap, yawTo } from "../engine/geometry.ts";
import { arrowSpeed } from "../engine/projectiles.ts";
import { tierOf, type DifficultyId } from "./difficulty.ts";

const attacks = {
  thrust: { near: 1.1, far: 2.95, preferred: 2.2, windup: 32, lockLead: 10 },
  sweep: { near: 0, far: 2.5, preferred: 1.4, windup: 23, lockLead: 12 },
  shot: { near: 3.5, far: 9, preferred: 4.4, windup: 42, lockLead: 14 },
};

export function createOpponents(
  firstGuardAttack: "thrust" | "sweep" = "thrust",
  difficulty: DifficultyId = "standard",
): DecideEnemies {
  const nextGuardAttack = new Map<ActorId, "thrust" | "sweep">();
  const nextAllowed = new Map<ActorId, number>();
  const tier = tierOf(difficulty);

  return ({ battle, navigation }) => {
    const { player, tick } = battle;
    const decisions: EnemyDecision[] = [];
    const claimedImpacts = battle.intents.map((intent) => intent.impactAt);
    const busy = new Set(battle.intents.map((intent) => intent.actorId));

    for (const lane of [...navigation].sort((a, b) => a.nextAttackAt - b.nextAttackAt)) {
      const enemy = battle.enemies.find((actor) => actor.id === lane.actorId);
      if (!enemy || enemy.hp <= 0 || busy.has(enemy.id) || tick < lane.nextAttackAt) continue;
      // 难度档的额外间隔只约束 AI 自己的提案，实际冷却仍由引擎的 nextAttackAt 结算。
      if (tick < (nextAllowed.get(lane.actorId) ?? 0)) continue;

      const kind = enemy.archetype === "spear-guard"
        ? nextGuardAttack.get(enemy.id) ?? firstGuardAttack
        : enemy.archetype === "archer" ? "shot" : "sweep";
      const attack = attacks[kind];
      const range = gap(enemy.position, player.position);
      if (lane.seesPlayer && range >= attack.near && range <= attack.far) {
        const lockLead =
          (kind === "shot" ? Math.ceil(range / arrowSpeed) : attack.lockLead) + tier.lockLeadBonus;
        const impactAt = tick + Math.round(attack.windup * tier.windupScale);
        // Keep enough space between expected impacts for a second evasion.
        if (claimedImpacts.some((other) => Math.abs(other - impactAt) < 15)) continue;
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
        nextAllowed.set(enemy.id, impactAt + tier.cooldownBonus);
        if (enemy.archetype === "spear-guard") {
          nextGuardAttack.set(enemy.id, kind === "thrust" ? "sweep" : "thrust");
        }
        continue;
      }

      let best = Infinity;
      let anchorId: string | undefined;
      const preferred = attack.preferred + tier.standOff;
      for (const anchor of lane.reachableAnchors) {
        const crowded = battle.enemies.some((other) =>
          other.id !== enemy.id && other.hp > 0 && gap(other.position, anchor.position) < 0.8,
        );
        const score = Math.abs(gap(anchor.position, player.position) - preferred) * 2
          + gap(anchor.position, enemy.position) * 0.4
          + (anchor.seesPlayer ? 0 : 6)
          + (crowded ? 3 : 0);
        if (score < best) {
          best = score;
          anchorId = anchor.id;
        }
      }
      if (anchorId) decisions.push({ kind: "move", actorId: enemy.id, anchorId });
    }
    return decisions;
  };
}
