import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const folder = resolve(root, "docs/v2");
const paths = [
  "README.md",
  "CONTRIBUTING.md",
  "contracts/v2/README.md",
  ...readdirSync(folder).filter(name => name.endsWith(".md")).map(name => "docs/v2/" + name)
];
const markdownLinks = /\]\(([^)]+)\)/g;
let relativeLinks = 0;
for (const path of paths) {
  const file = resolve(root, path);
  const source = readFileSync(file, "utf8");
  for (const [, target] of source.matchAll(markdownLinks)) {
    if (/^[a-z]+:/i.test(target) || target.startsWith("#")) continue;
    const dest = decodeURIComponent(target.split("#")[0]);
    assert.ok(existsSync(resolve(dirname(file), dest)), path + " has a broken link: " + target);
    relativeLinks += 1;
  }
}

const fixture = JSON.parse(readFileSync(resolve(root, "fixtures/v2/scenarios.json"), "utf8"));
assert.equal(fixture.ruleset, "yicun-realtime-v2");
assert.equal(fixture.ticksPerSecond, 60);
const weapons = new Set(["sword", "spear", "whip", "bow"]);
const stringId = value => typeof value === "string" && value.length > 0;
const tick = value => Number.isInteger(value) && value >= 0;
const vector = value => Number.isFinite(value?.x) && Number.isFinite(value?.z);
const pose = value => vector(value?.position) && Number.isFinite(value?.yaw);
const kinds = ["intent", "equip", "attackStart", "hit", "parry", "dodge", "miss", "end"];
const setup = fixture.setup;
assert.ok(["duel", "pair", "four"].includes(setup.encounterId));
assert.ok(tick(setup.seed), "seed must be a nonnegative integer");
assert.ok(Array.isArray(setup.weapons) && setup.weapons.length >= 1 && setup.weapons.length <= 4);
assert.ok(setup.weapons.every(weapon => weapons.has(weapon)));
assert.equal(new Set(setup.weapons).size, setup.weapons.length, "loadout entries must be unique");
function checkFrame(frame) {
  assert.ok(tick(frame?.tick) && Number.isFinite(frame.aimYaw), "input needs a nonnegative integer tick and a finite yaw");
  assert.ok(vector(frame.move) && Math.hypot(frame.move.x, frame.move.z) <= 1.000001, "invalid movement vector");
  assert.ok(Array.isArray(frame.edges), "input edges must be a list");
  for (const edge of frame.edges) {
    if (edge.kind === "equip") assert.ok(setup.weapons.includes(edge.weapon), "equip requires a carried weapon");
    else assert.ok(["attack", "dodge", "parry"].includes(edge.kind), "unknown input edge");
  }
}
function checkDecisions(decisions, throughTick) {
  assert.ok(Array.isArray(decisions), "enemy decisions must be a list");
  for (const { tick: at, decision } of decisions) {
    assert.ok(tick(at) && at <= throughTick, "invalid enemy decision tick");
    if (decision.kind === "move") {
      assert.ok(stringId(decision.actorId) && stringId(decision.anchorId));
      continue;
    }
    assert.equal(decision.kind, "telegraph");
    const intent = decision.intent;
    assert.ok(["thrust", "sweep", "shot"].includes(intent.kind));
    assert.ok([intent.id, intent.actorId, intent.targetId].every(stringId));
    assert.ok(Number.isFinite(intent.aimYaw));
    assert.ok([intent.startsAt, intent.aimLocksAt, intent.impactAt].every(tick));
    assert.ok(at <= intent.startsAt && intent.startsAt <= intent.aimLocksAt && intent.aimLocksAt < intent.impactAt);
    assert.ok(intent.interruptibleUntil === null || (tick(intent.interruptibleUntil) && intent.interruptibleUntil <= intent.impactAt));
  }
}
const requiredCases = ["spear-reach", "diagonal-attack", "sword-parry", "equip-during-attack", "thrust-parry-counter", "guard-sweep-close"];
assert.ok(Array.isArray(fixture.cases));
assert.deepEqual(fixture.cases.map(item => item.id), requiredCases);
for (const item of fixture.cases) {
  const opening = item.duelStart;
  assert.ok(pose(opening?.player) && pose(opening.guard), item.id + " requires player and guard poses");
  assert.ok(setup.weapons.includes(opening.selectedWeapon), item.id + " has an unavailable weapon");
  assert.ok(tick(item.throughTick) && item.throughTick > 0);
  assert.ok(Array.isArray(item.inputs) && item.inputs[0]?.tick === 0, item.id + " requires a tick-0 input");
  let previous = -1;
  for (const frame of item.inputs) {
    checkFrame(frame);
    assert.ok(previous < frame.tick && frame.tick <= item.throughTick, item.id + " has an invalid input order");
    previous = frame.tick;
  }
  checkDecisions(item.decisions, item.throughTick);
  assert.ok(Array.isArray(item.expectEvents) && item.expectEvents.length > 0 && Array.isArray(item.absentEvents));
  for (const pattern of [...item.expectEvents, ...item.absentEvents]) {
    assert.ok(kinds.includes(pattern.kind) && stringId(pattern.actorId), item.id + " has an invalid event pattern");
    if ("weapon" in pattern) assert.ok(weapons.has(pattern.weapon));
    if ("targetId" in pattern) assert.ok(stringId(pattern.targetId));
    if ("tick" in pattern) assert.ok(tick(pattern.tick) && pattern.tick <= item.throughTick);
    if ("attackStartTick" in pattern) {
      assert.equal(pattern.kind, "hit");
      assert.ok(tick(pattern.attackStartTick) && item.expectEvents.some(
        event => event.kind === "attackStart" && event.actorId === pattern.actorId && event.tick === pattern.attackStartTick
      ), "hit must reference an expected attack start");
    }
  }
  if (item.motion) {
    const { fromTick, toTick, deltaSign } = item.motion;
    assert.ok(tick(fromTick) && tick(toTick) && fromTick < toTick && toTick <= item.throughTick);
    assert.ok([-1, 0, 1].includes(deltaSign.x) && [-1, 0, 1].includes(deltaSign.z));
  }
}
const frame = fixture.inputExample;
checkFrame(frame);
assert.ok(Math.abs(Math.hypot(frame.move.x, frame.move.z) - 1) < 0.000001, "diagonal move must be normalized");
assert.deepEqual(frame.edges.map(edge => edge.kind), ["equip", "attack"]);
const events = fixture.eventExample;
assert.ok(Array.isArray(events));
for (const event of events) {
  assert.ok(stringId(event.id) && stringId(event.actorId) && tick(event.tick), "events need an ID, actor, and nonnegative integer tick");
}
assert.equal(new Set(events.map(event => event.id)).size, events.length, "event IDs must be unique");
assert.deepEqual(events.map(event => event.kind), ["equip", "attackStart", "hit"]);
assert.equal(events[0].tick, frame.tick);
assert.equal(events[1].tick, frame.tick);
assert.equal(events[0].weapon, frame.edges[0].weapon);
assert.equal(events[1].weapon, frame.edges[0].weapon);
assert.ok(stringId(events[1].attackId) && stringId(events[2].targetId), "attack and hit require identifiers");
assert.equal(events[2].attackId, events[1].attackId);
assert.ok(Number.isFinite(events[2].damage) && events[2].damage >= 0, "hit damage must be a nonnegative number");
assert.ok(events[2].tick > events[1].tick);

console.log(paths.length + " Markdown files, " + relativeLinks + " local links, " + fixture.cases.length + " scenarios, " + events.length + " example events checked");
