import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { difficultyTiers } from "../../src/ai/difficulty.ts";
import { createOpponents } from "../../src/ai/opponents.ts";
import { combatEngine as engine } from "../../src/engine/sim.ts";

// #50 的验证：显式难度参数层。
// 默认档必须与现有回放逐事件一致；入门档必须可切换、可复现，而且只会更缓。

const encounters = JSON.parse(
  readFileSync(new URL("../../fixtures/v2/encounters.json", import.meta.url), "utf8"),
);
const difficultyRoutes = JSON.parse(
  readFileSync(new URL("../../fixtures/v2/difficulty.json", import.meta.url), "utf8"),
);

let passed = 0;
const failures = [];

function test(name, body) {
  try {
    body();
    passed += 1;
    console.log("PASS " + name);
  } catch (error) {
    failures.push({ name, error });
    console.log("FAIL " + name);
    console.log("     " + String(error?.message ?? error).split("\n").join("\n     "));
  }
}

function replay(route, decide) {
  let state = engine.start(route.setup);
  const frames = new Map(route.inputs.map((frame) => [frame.tick, frame]));
  let frame = frames.get(0);
  const events = [];
  for (let tick = 0; tick <= route.throughTick; tick++) {
    const fresh = frames.get(tick);
    frame = { ...(fresh ?? frame), tick, edges: fresh?.edges ?? [] };
    const next = engine.step(state, frame, decide(engine.enemyView(state)));
    state = next.state;
    events.push(...next.events);
  }
  return { view: engine.view(state), events };
}

const standstill = difficultyRoutes.find((row) => row.id === "duel-standstill");
assert(standstill, "缺少 fixture：duel-standstill");

// 基线：三条群战回放的结束步，与 #28 记录一致。
const baselineTicks = { "pair-spear": 348, "four-sword-spear": 360, "four-bow-whip": 625 };

test("默认档与现有实现逐事件一致（三条群战）", () => {
  for (const route of encounters) {
    const plain = replay(route, createOpponents());
    const explicit = replay(route, createOpponents(undefined, "standard"));
    assert.deepEqual(explicit.events, plain.events, route.id + " 事件流变了");
    assert.equal(explicit.view.tick, baselineTicks[route.id], route.id + " 结束步变了");
    assert.equal(explicit.view.outcome, "win");
    assert.equal(explicit.view.player.hp, explicit.view.player.maxHp);
  }
});

test("入门档可切换：同一份输入，标准档与入门档读数不同", () => {
  const endTick = (run) => run.events.find((event) => event.kind === "end")?.tick ?? Infinity;
  const standard = replay(standstill, createOpponents(undefined, "standard"));
  const intro = replay(standstill, createOpponents(undefined, "intro"));
  assert.equal(standard.view.outcome, "loss");
  assert.equal(intro.view.outcome, "loss");
  assert.notDeepEqual(intro.events, standard.events, "两档事件流一样，等于没切换");
  assert(
    endTick(intro) > endTick(standard),
    `入门档反而更早结束：${endTick(intro)} ≤ ${endTick(standard)}`,
  );
});

test("入门档预警更长、锁向更早", () => {
  const firstIntent = (run) => run.events.find((event) => event.kind === "intent");
  const standard = firstIntent(replay(standstill, createOpponents(undefined, "standard")));
  const intro = firstIntent(replay(standstill, createOpponents(undefined, "intro")));
  const span = (event) => event.intent.impactAt - event.tick;
  assert.equal(span(standard), Math.round(32 * difficultyTiers.standard.windupScale));
  assert.equal(span(intro), Math.round(32 * difficultyTiers.intro.windupScale));
  assert(span(intro) > span(standard));
  const lockLead = (event) => event.intent.impactAt - event.intent.aimLocksAt;
  assert(lockLead(intro) > lockLead(standard), "入门档没有更早锁定");
});

test("入门档是确定的：跑两次逐事件相同", () => {
  const once = replay(standstill, createOpponents(undefined, "intro"));
  const twice = replay(standstill, createOpponents(undefined, "intro"));
  assert.deepEqual(twice.events, once.events);
  assert.deepEqual(twice.view, once.view);
});

test("难度也作用在非枪手原型上", () => {
  const route = encounters.find((row) => row.id === "pair-spear");
  const standard = replay(route, createOpponents(undefined, "standard"));
  const intro = replay(route, createOpponents(undefined, "intro"));
  assert.notDeepEqual(intro.events, standard.events, "弓手/刀兵没有吃到难度参数");
});


console.log("");
if (failures.length > 0) {
  console.log(`FAILED ${failures.length} / ${passed + failures.length}`);
  for (const failure of failures) console.log(" - " + failure.name);
  process.exitCode = 1;
} else {
  console.log(`OK ${passed} checks`);
  process.exitCode = 0;
}
