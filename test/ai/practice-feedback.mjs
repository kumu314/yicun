import assert from "node:assert/strict";
import {
  createTrainingOpponent,
  trainingEngine as engine,
  trainingSetup as setup,
} from "../../src/integration/training.ts";

const counterAttacks = {
  sword: [115, 141, 167, 193],
  spear: [115, 153, 191],
};
function play(weapon, strategy) {
  const decide = createTrainingOpponent();
  let state = engine.start(setup);
  const events = [];
  for (
    let tick = 0;
    tick < 1600 && engine.view(state).outcome === "running";
    tick++
  ) {
    const {
      player,
      enemies: [guard],
    } = engine.view(state);
    const edges =
      tick === 0 && weapon === "spear" ? [{ kind: "equip", weapon }] : [];
    if (strategy === "spam" || counterAttacks[weapon].includes(tick))
      edges.push({ kind: "attack" });
    const move = {
      x: strategy === "counter" && tick >= 78 && tick < 90 ? -1 : 0,
      z:
        strategy === "counter" && weapon === "sword" && tick >= 90 && tick < 105
          ? 1
          : 0,
    };
    const aimYaw = Math.atan2(
      guard.position.x - player.position.x,
      guard.position.z - player.position.z,
    );
    const result = engine.step(
      state,
      { tick, move, aimYaw, edges },
      decide(engine.enemyView(state)),
    );
    state = result.state;
    events.push(...result.events);
  }
  return { view: engine.view(state), events };
}

for (const weapon of setup.weapons) {
  const standing = play(weapon, "spam");
  const taken = standing.events.filter(
    (e) => e.kind === "hit" && e.targetId === "player",
  );
  assert.equal(taken[0].tick, 114);
  assert.equal(taken[0].damage, 18);
  assert.equal(standing.view.outcome, "loss");

  const counter = play(weapon, "counter");
  assert.equal(counter.view.outcome, "win");
  assert.equal(counter.view.player.hp, 100);
  const hitSteps = counter.events
    .filter((e) => e.kind === "hit" && e.actorId === "player")
    .map((e) => e.tick);
  assert.equal(hitSteps.length, counterAttacks[weapon].length);
  assert.ok(
    counter.events.some(
      (e) => e.kind === "miss" && e.tick === 114 && e.actorId === "guard",
    ),
  );
  console.log(
    weapon +
      ": standing loses at " +
      standing.view.tick +
      ", counter wins unhurt at " +
      counter.view.tick +
      " (" +
      hitSteps.join(", ") +
      ")",
  );
}

const idle = engine.start(setup);
const waiting = {
  tick: 0,
  move: { x: 0, z: 0 },
  aimYaw: 0,
  edges: [{ kind: "dodge" }],
};
const step = engine.step(idle, waiting, []).state;
assert.equal(engine.view(step).player.position.z, -0.65);
const moving = engine.step(
  idle,
  { ...waiting, move: { x: 1, z: 0 } },
  [],
).state;
assert.equal(engine.view(moving).player.position.x, 0.65);
console.log("idle dodge: -0.65m, directional dodge: +0.65m");
