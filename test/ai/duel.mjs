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

// #48：直刺伤害 34 → 52 后，枪的两连刺可在第二次敌人出手前结束战斗，
// 站桩连打一度变成「全数获胜」。#68 之后原地直刺按 ×0.6 结算（52 → 31），
// 两刺合计 83 打不死敌人，站桩恢复与剑一致的 10/10 落败 @72。
const STATIONARY = { sword: { outcome: "loss", tick: 72 }, spear: { outcome: "loss", tick: 72 } };
// 剑收招 14→10 后，唯一变化的站位是 0,0.55：原本两刺来不及，现在 win@71。
// 其余 4 个站位仍是 loss@72；拿整表当「剑一律站桩落败」会掩盖这个读数变化。
const SWORD_CLOSE = { outcome: "win", tick: 71 };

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
      const expected = z === 0.55 && selectedWeapon === "sword"
        ? SWORD_CLOSE
        : STATIONARY[selectedWeapon];
      assert.equal(result.view.outcome, expected.outcome, `${x},${z} ${firstAttack} ${selectedWeapon}`);
      assert.equal(result.view.tick, expected.tick, `${x},${z} ${firstAttack} ${selectedWeapon} 步数`);
      if (selectedWeapon === "spear") {
        // 第一刺打出时还没走位，按全额；第二刺起手前 8 步没位移，按原地刺。
        const hits = result.events.filter((e) => e.kind === "hit" && e.actorId === "player");
        assert.deepEqual(hits.slice(0, 2).map((e) => e.damage), [52, 31],
          `${x},${z} ${firstAttack} 原地两刺的伤害口径`);
      }
    }
  }
}
console.log("duel: 5 openings × 2 enemy openings — stationary sword and spear both lose @72 (#68 原地直刺 ×0.6)");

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
assert.deepEqual(won.events.filter((e) => e.kind === "miss" && e.actorId === "guard").map((e) => e.tick), [32]);
assert.deepEqual(counter(), won);
console.log(`duel: repositioned spear counter wins without damage in ${won.view.tick} ticks`);

// #48 对照：52 之后仍有无伤反击。左移躲开第一刺，回中后两次直刺，51 步结束。
const thrust52 = run(
  { player: { position: still, yaw: 0 }, selectedWeapon: "spear", guard },
  (tick) => ({
    move: { x: 0, z: tick < 20 ? -1 : tick >= 32 && tick < 40 ? 1 : 0 },
    aimYaw: 0,
    edges: [0, 39].includes(tick) ? [attack] : [],
  }),
);
assert.equal(thrust52.view.outcome, "win");
assert.equal(thrust52.view.player.hp, 100);
assert.equal(thrust52.view.tick, 51);
assert.deepEqual(
  thrust52.events.filter((e) => e.kind === "hit").map((e) => [e.tick, e.damage]),
  [[11, 52], [50, 48]],
);
console.log("duel: #48 control — sidestep then two thrusts still wins without damage @51");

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
