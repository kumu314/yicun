import type { EncounterSetup } from "../../contracts/v2/realtime.ts";
import { createOpponents } from "../ai/opponents.ts";
import { createCombatEngine } from "../engine/sim.ts";

export const trainingSetup: EncounterSetup = {
  encounterId: "duel",
  seed: 1501,
  weapons: ["sword", "spear"],
};

export const trainingRecovery = 90;
export const guardedDamage = 3;
export const trainingEngine = createCombatEngine({
  enemyRecover: trainingRecovery,
  threatDamage: { thrust: 18, sweep: 20, shot: 20 },
  guardSweepDamage: 22,
  idleDodgeSign: -1,
  dodgeDistance: 0.65,
  frontalGuardDamage: guardedDamage,
});

export function createTrainingOpponent() {
  return createOpponents("thrust", {
    openingDelay: 48,
    thrustWindup: 66,
    thrustLockLead: 40,
    sweepWindup: 58,
  });
}
