// 下一轮打磨：origin 档弓手贴脸后撤（retreat）。
// 直接构造 EnemyThinkView，只盯 anchor 选择——不动引擎、不动回放基线。
// 判据：
//   1. origin 档 archer 贴脸（1.5m < shot.near 3.5）选最远 anchor（5.6m 环）
//   2. standard 档同样的贴脸场景仍按 preferred=4.4 选 4.4m 环（恒等档零差值）
//   3. origin 档 archer 不在贴脸距离时，行为与 standard 一致（不误触发后撤）
import assert from "node:assert/strict";
import { createOpponents } from "../../src/ai/opponents.ts";
import { anchorsAround } from "../../src/engine/navigation.ts";

const playerPos = { x: 0, z: 0 };
const anchors = anchorsAround(playerPos);

function view(archerDistance) {
  const enemy = {
    id: "archer",
    archetype: "archer",
    position: { x: 0, z: archerDistance },
    yaw: Math.PI,
    hp: 100,
    maxHp: 100,
  };
  return {
    battle: {
      tick: 0,
      runId: "retreat-test",
      player: { id: "player", position: playerPos, yaw: 0, hp: 100, maxHp: 100 },
      enemies: [enemy],
      selectedWeapon: "sword",
      shownWeapon: "sword",
      dodgeReady: true,
      attackPhase: "idle",
      intents: [],
      outcome: "running",
    },
    navigation: [{
      actorId: "archer",
      seesPlayer: true,
      nextAttackAt: 0,
      reachableAnchors: anchors,
    }],
  };
}

function chosenAnchor(tierId, distance) {
  const decisions = createOpponents(undefined, tierId)(view(distance));
  const move = decisions.find((d) => d.kind === "move");
  assert(move, `${tierId} 在距离 ${distance} 应有一个 move 决策`);
  const anchor = anchors.find((a) => a.id === move.anchorId);
  assert(anchor, `anchor ${move.anchorId} 应存在`);
  return Math.hypot(anchor.position.x, anchor.position.z);
}

let passed = 0;
const failures = [];
function test(name, body) {
  try {
    body();
    passed += 1;
    console.log("PASS " + name);
  } catch (error) {
    failures.push(name);
    console.log("FAIL " + name);
    console.log("     " + String(error?.message ?? error).split("\n").join("\n     "));
  }
}

test("origin 档贴脸弓手后撤到 5.6m 环", () => {
  const ring = chosenAnchor("origin", 1.5);
  assert.equal(ring, 5.6, `origin 贴脸应后撤到 5.6m 环，实际 ${ring}`);
});

test("standard 档贴脸弓手仍按 preferred=4.4 选位（恒等档零差值）", () => {
  const ring = chosenAnchor("standard", 1.5);
  assert.equal(ring, 4.4, `standard 不应触发后撤，实际 ${ring}`);
});

test("origin 档非贴脸弓手不误触发后撤", () => {
  // 距离 1.0 也是贴脸；非贴脸要选一个不进 attack 分支的场景：
  // archer 距 12m > shot.far(9)，不提 intent，走 anchor 分支。
  const origin = chosenAnchor("origin", 12);
  const standard = chosenAnchor("standard", 12);
  assert.equal(origin, standard, `非贴脸时两档 anchor 应相同（origin ${origin} / standard ${standard}）`);
});

console.log("");
if (failures.length > 0) {
  console.log(`FAILED ${failures.length} / ${passed + failures.length}`);
  process.exitCode = 1;
} else {
  console.log(`OK ${passed} checks`);
  process.exitCode = 0;
}
