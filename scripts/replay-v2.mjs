import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  practiceEngine as engine,
  practiceOpponent,
  practiceSetup,
} from "../src/integration/practice.ts";

import { threats, sectorMesh } from "../src/integration/threat.ts";

const fixtures = JSON.parse(
  readFileSync(
    new URL("../fixtures/v2/scenarios.json", import.meta.url),
    "utf8",
  ),
);
function replay(drill) {
  let state = engine.start({ ...fixtures.setup, duelStart: drill.duelStart });
  const frames = [],
    events = [];
  let input = drill.inputs[0];
  for (let tick = 0; tick <= drill.throughTick; tick++) {
    const next = drill.inputs.find((frame) => frame.tick === tick);
    input = { ...(next ?? input), tick, edges: next?.edges ?? [] };
    const decisions = drill.decisions
      .filter((row) => row.tick === tick)
      .map((row) => row.decision);
    const result = engine.step(state, input, decisions);
    state = result.state;
    events.push(...result.events);
    frames.push(engine.view(state).player.position);
  }
  function matches(e, pattern) {
    return Object.entries(pattern).every(([key, value]) =>
      key === "attackStartTick"
        ? events.some(
            (start) =>
              start.kind === "attackStart" &&
              start.actorId === e.actorId &&
              start.tick === value &&
              start.attackId === e.attackId,
          )
        : e[key] === value,
    );
  }
  let cursor = -1;
  for (const p of drill.expectEvents) {
    cursor = events.findIndex((e, index) => index > cursor && matches(e, p));
    assert.notEqual(cursor, -1, drill.id + " missing " + JSON.stringify(p));
  }
  for (const p of drill.absentEvents)
    assert.ok(
      !events.some((e) => matches(e, p)),
      drill.id + " unexpected " + JSON.stringify(p),
    );
  if (drill.motion)
    for (let i = drill.motion.fromTick + 1; i <= drill.motion.toTick; i++)
      for (const axis of ["x", "z"])
        assert.equal(
          Math.sign(frames[i][axis] - frames[i - 1][axis]),
          drill.motion.deltaSign[axis],
          drill.id + " " + axis + "@" + i,
        );
  assert.equal(
    new Set(events.map((e) => e.id)).size,
    events.length,
    "event identifiers",
  );
  return { events, frames };
}
for (const drill of fixtures.cases) {
  const result = replay(drill);
  assert.deepEqual(replay(drill), result);
  console.log(
    drill.id +
      " PASS (" +
      result.frames.length +
      " ticks, " +
      result.events.length +
      " events, identical restart)",
  );
}
for (const weapon of practiceSetup.weapons) {
  let state = engine.start(practiceSetup);
  for (
    let tick = 0;
    tick < 600 && engine.view(state).outcome === "running";
    tick++
  ) {
    const result = engine.step(
      state,
      {
        tick,
        move: { x: 0, z: 0 },
        aimYaw: 0,
        edges: [
          ...(tick === 0 ? [{ kind: "equip", weapon }] : []),
          { kind: "attack" },
        ],
      },
      practiceOpponent(engine.enemyView(state)),
    );
    state = result.state;
  }
  assert.equal(
    engine.view(state).outcome,
    "loss",
    weapon + " standing attack spam",
  );
  console.log(
    weapon +
      " default opening, stationary spam loses at tick " +
      engine.view(state).tick,
  );
}

// Cross-check the triangles used by the renderer against actual simulation damage.
function covered(mesh, x, z) {
  const vertex = (i) => [mesh.positions[3 * i], mesh.positions[3 * i + 2]];
  const cross = (a, b) =>
    (b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]);
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [a, b, c] = mesh.indices.slice(i, i + 3).map(vertex);
    if (
      Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) <
      1e-9
    )
      continue;
    const sides = [cross(a, b), cross(b, c), cross(c, a)];
    if (sides.every((n) => n >= -1e-9) || sides.every((n) => n <= 1e-9))
      return true;
  }
  return false;
}
const boundaryCases = [
  ["thrust", 0.55, 2.2, true],
  ["thrust", 0.72, 2.2, false],
  ["thrust", 0, 0.5, false],
  ["thrust", 0, 3.3, false],
  ["sweep", 1.4, 0.25, true],
  ["sweep", 1, -0.8, false],
  ["sweep", 0, 2.8, false],
];
for (const [kind, x, z, hit] of boundaryCases) {
  const setup = {
    ...practiceSetup,
    duelStart: {
      player: { position: { x, z }, yaw: Math.PI },
      guard: { position: { x: 0, z: 0 }, yaw: 0 },
      selectedWeapon: "sword",
    },
  };
  let state = engine.start(setup);
  for (let tick = 0; tick <= 28; tick++) {
    const input = { tick, move: { x: 0, z: 0 }, aimYaw: Math.PI, edges: [] };
    const decisions =
      tick === 0
        ? [
            {
              kind: "telegraph",
              intent: {
                id: "boundary",
                actorId: "guard",
                targetId: "player",
                kind,
                aimYaw: 0,
                startsAt: 0,
                aimLocksAt: 0,
                impactAt: 28,
                interruptibleUntil: null,
              },
            },
          ]
        : [];
    state = engine.step(state, input, decisions).state;
  }
  assert.equal(
    covered(sectorMesh(threats[kind]), x, z),
    hit,
    kind + " warning at " + [x, z],
  );
  assert.equal(
    engine.view(state).player.hp < 100,
    hit,
    kind + " damage at " + [x, z],
  );
}
console.log(boundaryCases.length + " telegraph mesh/damage samples PASS");
