import assert from "node:assert/strict";
import { createOpponents } from "../../src/ai/opponents.ts";
import { combatEngine as engine } from "../../src/engine/sim.ts";

const setup = { encounterId: "duel", seed: 1501, weapons: ["sword", "spear"] };
const guard = { position: { x: 0, z: 2.1 }, yaw: Math.PI };
const attack = { kind: "attack" };
const still = { x: 0, z: 0 };

function run(duelStart, frameAt, firstAttack) {
  let state = engine.start({ ...setup, duelStart });
  const decide = createOpponents(firstAttack);
  const events = [];
  while (state.tick < 240 && state.outcome === "running") {
    const frame = { tick: state.tick, ...frameAt(state.tick) };
    const result = engine.step(state, frame, decide(engine.enemyView(state)));
    state = result.state;
    events.push(...result.events);
  }
  return { view: engine.view(state), events };
}

for (const [x, z] of [[0, 0], [-0.45, 0], [0.45, 0], [0, -0.32], [0, 0.55]]) {
  for (const firstAttack of ["thrust", "sweep"]) {
    for (const selectedWeapon of setup.weapons) {
      const aimYaw = Math.atan2(-x, guard.position.z - z);
      const result = run(
        { player: { position: { x, z }, yaw: aimYaw }, selectedWeapon, guard },
        () => ({ move: still, aimYaw, edges: [attack] }),
        firstAttack,
      );
      assert.equal(result.events.find((e) => e.kind === "intent").intent.kind, firstAttack);
      assert.equal(result.view.outcome, "loss", `${x},${z} ${firstAttack} ${selectedWeapon}`);
    }
  }
}
console.log("duel: 5 openings × 2 enemy openings × sword and spear, stationary attacks lose");

const counter = () => run(
  { player: { position: still, yaw: 0 }, selectedWeapon: "spear", guard },
  (tick) => ({
    move: { x: 0, z: tick < 20 || (tick >= 61 && tick < 67) ? -1 : tick >= 32 && tick < 40 ? 1 : 0 },
    aimYaw: 0,
    edges: [0, 39, 78].includes(tick) ? [attack] : [],
  }),
);
const won = counter();
assert.equal(won.view.outcome, "win");
assert.equal(won.view.player.hp, 100);
assert.deepEqual(won.events.filter((e) => e.kind === "miss" && e.actorId === "guard").map((e) => e.tick), [32, 81]);
assert.deepEqual(counter(), won);
console.log(`duel: repositioned spear counter wins without damage in ${won.view.tick} ticks`);

let state = engine.start(setup);
const decide = createOpponents();
let startYaw, lockedYaw;
for (let tick = 0; tick < 32; tick++) {
  const frame = { tick, move: { x: tick > 0 ? 1 : 0, z: 0 }, aimYaw: 0, edges: [] };
  state = engine.step(state, frame, decide(engine.enemyView(state))).state;
  const intent = engine.view(state).intents[0];
  assert.ok(intent, "the warning stays present through the final step before impact");
  if (tick === 0) startYaw = intent.aimYaw;
  if (tick === intent.aimLocksAt) lockedYaw = intent.aimYaw;
  if (tick > intent.aimLocksAt) assert.equal(intent.aimYaw, lockedYaw);
}
assert.notEqual(lockedYaw, startYaw);
console.log("duel: guard tracks until lock, then the warning and aim stay fixed until impact");
