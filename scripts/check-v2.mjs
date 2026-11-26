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
assert.equal(new Set(fixture.cases.map(item => item.id)).size, fixture.cases.length, "case IDs must be unique");
const requiredCases = ["spear-reach", "diagonal-attack", "sword-parry", "equip-during-attack"];
assert.deepEqual(fixture.cases.map(item => item.id), requiredCases);
for (const item of fixture.cases) {
  assert.ok(item.actions.length > 0 && item.expect.length > 0, item.id + " must have inputs and expected results");
}
const frame = fixture.inputExample;
assert.ok(Math.abs(Math.hypot(frame.move.x, frame.move.z) - 1) < 0.000001, "diagonal move must be normalized");
assert.deepEqual(frame.edges.map(edge => edge.kind), ["equip", "attack"]);
const events = fixture.eventExample;
assert.equal(new Set(events.map(event => event.id)).size, events.length, "event IDs must be unique");
assert.deepEqual(events.map(event => event.kind), ["equip", "attackStart", "hit"]);
assert.equal(events[0].tick, frame.tick);
assert.equal(events[1].weapon, frame.edges[0].weapon);
assert.equal(events[2].attackId, events[1].attackId);
assert.ok(events[2].tick > events[1].tick);

console.log(paths.length + " Markdown files, " + relativeLinks + " local links, " + fixture.cases.length + " scenarios, " + events.length + " example events checked");
