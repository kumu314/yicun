import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createOpponents } from "../../src/ai/opponents.ts";
import { rulesFor } from "../../src/ai/difficulty.ts";
import { createCombatEngine } from "../../src/engine/sim.ts";
import { computeMetrics } from "../../src/report/metrics.ts";

// #83 群战战术性升级的验收：
// 1. origin 档一打四走位可胜（expert 走位 win + 无伤）+ 战术行为落地
// 2. 简单档（standard）一打四仍可胜 + 战术行为不出现（零差值延伸）
// 3. origin 档比 standard 更费力（同套走位，origin 结束步更长）
// 4. origin 档被夹击读数 >= standard
// 5. origin 档一打四站桩必败
//
// 战术参数（src/ai/tactics.ts）已调到「站桩必败、走位可胜」的平衡点：
// PRESS_MIN_GAP=14 / FEINT_COOLDOWN=200 / FLANK_REAR_BIAS=0 / FLANK_REAR_ANGLE=π/4。
// four-sword-spear 的 expert 走位用 sword（sweep 不受 origin 直刺倍率影响）为主，
// 因此 origin 档（spear thrust 降到 34）仍能无伤通关，证明走位可解。

const encounters = JSON.parse(
  readFileSync(new URL("../../fixtures/v2/encounters.json", import.meta.url)),
);

function replay(route, tierId) {
  const engine = createCombatEngine(rulesFor(tierId));
  const decide = createOpponents(undefined, tierId);
  let state = engine.start(route.setup);
  const frames = new Map(route.inputs.map((frame) => [frame.tick, frame]));
  let frame = frames.get(0);
  const events = [];
  for (let tick = 0; tick <= route.throughTick; tick += 1) {
    const fresh = frames.get(tick);
    frame = { ...(fresh ?? frame), tick, edges: fresh?.edges ?? [] };
    const next = engine.step(state, frame, decide(engine.enemyView(state)));
    state = next.state;
    events.push(...next.events);
  }
  return { view: engine.view(state), events };
}

function tacticCounts(events) {
  const c = { feint: 0, flank: 0, press: 0 };
  for (const event of events)
    if (event.kind === "intent" && event.intent.tactic) c[event.intent.tactic] += 1;
  return c;
}

const endTick = (events) => events.find((event) => event.kind === "end")?.tick ?? null;

const fourSwordSpear = encounters.find((route) => route.id === "four-sword-spear");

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

// 1 + 战术落地：origin 档一打四 expert 走位可胜，且 feint/flank/press 都出现。
test("origin 档一打四走位可胜（four-sword-spear expert win + 无伤）", () => {
  const run = replay(fourSwordSpear, "origin");
  assert.equal(run.view.outcome, "win", "origin 档一打四应能走位获胜");
  assert.equal(run.view.player.hp, run.view.player.maxHp, "origin 档走位应无伤");
  const tc = tacticCounts(run.events);
  assert(tc.feint > 0, "origin 档应出现佯攻 feint");
  assert(tc.flank > 0, "origin 档应出现侧后夹击 flank");
  assert(tc.press > 0, "origin 档应出现错峰连击 press");
});

// 2 + 零战术：standard 档一打四仍可胜，且不出现任何战术行为（与 legacy 逐 tick 一致）。
test("standard 档一打四仍可胜，且战术行为不出现（tactic 全 0）", () => {
  const run = replay(fourSwordSpear, "standard");
  assert.equal(run.view.outcome, "win");
  assert.equal(run.view.player.hp, run.view.player.maxHp);
  const tc = tacticCounts(run.events);
  assert.equal(tc.feint + tc.flank + tc.press, 0, "standard 档不应出现战术行为");
});

// 3：同套 expert 走位，origin 比 standard 更费力（结束步更长）。
test("origin 档比 standard 更费力（同套走位结束步更长）", () => {
  const o = replay(fourSwordSpear, "origin");
  const s = replay(fourSwordSpear, "standard");
  assert(endTick(o.events) > endTick(s.events), `origin(${endTick(o.events)}) 应比 standard(${endTick(s.events)}) 更费力`);
});

// 4：origin 档被夹击读数 >= standard（战术让多敌围攻更密）。
test("origin 档被夹击读数 >= standard", () => {
  const o = replay(fourSwordSpear, "origin");
  const s = replay(fourSwordSpear, "standard");
  const om = computeMetrics({ view: o.view, events: o.events });
  const sm = computeMetrics({ view: s.view, events: s.events });
  assert(om.pinchTicks >= sm.pinchTicks, `origin 被夹击(${om.pinchTicks}) 应 >= standard(${sm.pinchTicks})`);
});

// 5：origin 档一打四站桩必败（玩家不动 → loss）。
test("origin 档一打四站桩必败", () => {
  const setup = { encounterId: "four", seed: 1, weapons: ["sword"] };
  const standstill = (tierId) => {
    const engine = createCombatEngine(rulesFor(tierId));
    const decide = createOpponents(undefined, tierId);
    let state = engine.start(setup);
    let t = 0;
    while (state.outcome === "running" && t < 400) {
      const view = engine.view(state);
      const next = engine.step(
        state,
        { tick: view.tick, move: { x: 0, z: 0 }, aimYaw: 0, edges: [] },
        decide(engine.enemyView(state)),
      );
      state = next.state;
      t += 1;
    }
    return { outcome: state.outcome, tick: state.tick };
  };
  const o = standstill("origin");
  assert.equal(o.outcome, "loss", "origin 一打四站桩必须落败");
  const s = standstill("standard");
  assert.equal(s.outcome, "loss", "standard 一打四站桩也败（站桩本就无解，作为对照）");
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
