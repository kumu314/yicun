import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createOpponents } from "../../src/ai/opponents.ts";
import { combatEngine as engine } from "../../src/engine/sim.ts";
import { recapBattle } from "../../src/report/recap.ts";

const routes = JSON.parse(readFileSync(new URL("../../fixtures/v2/encounters.json", import.meta.url)));

function replay(route) {
  let state = engine.start(route.setup);
  const decide = createOpponents();
  const events = [];
  const inputs = new Map(route.inputs.map((frame) => [frame.tick, frame]));
  let frame = inputs.get(0);
  assert(frame, "replay has an initial input");
  let waited = false;
  for (let tick = 0; tick <= route.throughTick; tick++) {
    const world = engine.enemyView(state);
    const proposals = decide(world);
    const times = world.battle.intents.map((intent) => intent.impactAt);
    for (const item of proposals) {
      if (item.kind !== "telegraph") continue;
      assert(times.every((other) => Math.abs(item.intent.impactAt - other) >= 15));
      times.push(item.intent.impactAt);
    }
    if (tick === 0 && route.setup.encounterId === "four") {
      waited = !proposals.some((item) => item.kind === "telegraph" && item.intent.actorId === "bandit-b");
    }
    const fresh = inputs.get(tick);
    frame = { ...(fresh ?? frame), tick, edges: fresh?.edges ?? [] };
    const next = engine.step(state, frame, proposals);
    state = next.state;
    events.push(...next.events);
  }
  if (route.setup.encounterId === "four") {
    assert(waited && events.some((e) => e.kind === "intent" && e.actorId === "bandit-b" && e.tick > 0));
  }
  return { view: engine.view(state), events };
}

// 鞭伤害 18→26 后 four-bow-whip 在 283 步挨 guard-251 一记 52，仍 625 步通关。
// 逐条冻结受击口径：另外两条继续要求满血零伤，这条要求「恰好一次 guard 52」。
const FROZEN_HURT = { "four-bow-whip": { hp: 48, count: 1, actorId: "guard", damage: 52 } };

for (const route of routes) {
  const run = replay(route);
  const frozen = FROZEN_HURT[route.id];
  assert.deepEqual(replay(route), run);
  assert.equal(run.view.outcome, "win");
  assert.equal(run.view.player.hp, frozen?.hp ?? run.view.player.maxHp);
  assert.deepEqual([...new Set(run.events.filter((e) => e.kind === "attackStart").map((e) => e.weapon))].sort(), [...route.setup.weapons].sort());
  const report = recapBattle(run.view, run.events);
  const hits = run.events.filter((e) => e.kind === "hit" && e.targetId === "player");
  assert.equal(report.noHit, frozen === undefined);
  assert.equal(report.hurts, frozen?.count ?? 0);
  if (frozen)
    assert.deepEqual(hits.map((e) => [e.actorId, e.damage]), [[frozen.actorId, frozen.damage]]);
  const landed = run.events.find((event) => event.kind === "hit");
  assert(landed);
  assert.deepEqual(recapBattle(run.view, [...run.events, landed]), report);
  assert(report.lines.every((line) => run.events.some((event) => event.id === line.id)));
  console.log(`${route.id} PASS ${run.view.tick} ticks, ${report.dealt} damage, ` +
    (frozen ? `${frozen.count} hit taken (${frozen.actorId} ${frozen.damage})` : "no damage taken"));
}

// The second whip still hits, while the first interruption temporarily protects that enemy's next tell.
{
  const setup = {
    encounterId: "duel", seed: 1501, weapons: ["whip"],
    duelStart: { player: { position: { x: 0, z: 0 }, yaw: 0 },
      guard: { position: { x: 0, z: 1.8 }, yaw: Math.PI }, selectedWeapon: "whip" },
  };
  let state = engine.start(setup);
  const events = [];
  for (let tick = 0; tick < 65; tick++) {
    const attacks = tick === 0 || tick === 38;
    const intent = { id: `guard-${tick}`, actorId: "guard", targetId: "player", kind: "thrust",
      startsAt: tick, aimYaw: Math.PI, aimLocksAt: tick + 16,
      impactAt: tick + 24, interruptibleUntil: tick + 16 };
    const next = engine.step(state, { tick, move: { x: 0, z: 0 }, aimYaw: 0,
      edges: attacks ? [{ kind: "attack" }] : [] }, attacks ? [{ kind: "telegraph", intent }] : []);
    state = next.state;
    events.push(...next.events);
  }
  assert.deepEqual(events.filter((e) => e.kind === "interrupt").map((e) => e.attackId), ["guard-0"]);
  assert.deepEqual(events.filter((e) => e.kind === "hit" && e.targetId === "player").map((e) => e.attackId), ["guard-38"]);
  console.log("whip PASS interruption and temporary resistance");
}
