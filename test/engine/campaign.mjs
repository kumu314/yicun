import assert from "node:assert/strict";
import { createCombatEngine } from "../../src/engine/sim.ts";
import { campaignSetup, campaignStages } from "../../src/engine/campaign.ts";
import { spawnsByEncounter } from "../../src/engine/encounters.ts";
import { tuning } from "../../src/engine/weapons.ts";

const engine = createCombatEngine();
const allWeapons = ["sword", "spear", "whip", "bow"];

// 关卡表：五关，敌人数量各不相同，末关恰有一个 boss。
assert.equal(campaignStages.length, 5, "上山剿匪应有五关");
const counts = campaignStages.map((stage) => stage.spawns.length);
assert.deepEqual(counts, [1, 2, 3, 4, 5], "每关敌人数逐关递增");
assert.equal(new Set(counts).size, counts.length, "每关敌人数应不同");
assert.equal(campaignStages[4].spawns.filter((spawn) => spawn.boss).length, 1, "末关恰有一个 boss");
assert.ok(
  campaignStages.every((stage) => stage.id && stage.name && stage.intro && stage.heal >= 0 && stage.spawns.length),
  "每关都要有名称、说明、回复值与敌人",
);

// 每关都能起一局：数量 / 顺序 / 血量 / boss 标记逐项核对。
for (const [index, stage] of campaignStages.entries()) {
  const setup = campaignSetup(index, allWeapons);
  const state = engine.start(setup);
  assert.equal(state.enemies.length, stage.spawns.length, `${stage.name} 敌人数`);
  assert.deepEqual(state.enemies.map((e) => e.id), stage.spawns.map((s) => s.id), `${stage.name} 敌人顺序`);
  for (const [i, spawn] of stage.spawns.entries()) {
    assert.equal(state.enemies[i].maxHp, spawn.hp ?? tuning.enemyHp, `${spawn.id} 血量`);
    assert.equal(state.enemies[i].boss, spawn.boss ?? false, `${spawn.id} boss 标记`);
  }
  const view = engine.view(state);
  assert.equal(view.enemies.filter((e) => e.boss).length, stage.spawns.filter((s) => s.boss).length,
    `${stage.name} view 的 boss 标记`);
  assert.equal(view.player.hp, tuning.playerHp, `${stage.name} 默认满血`);
}

// 玩家血量覆盖：跨关带入与失败重试都走这条路径。
const hurt = engine.start(campaignSetup(4, allWeapons, 48));
assert.equal(engine.view(hurt).player.hp, 48, "入关血量应被覆盖");
assert.equal(engine.view(hurt).player.maxHp, tuning.playerHp, "上限仍为满血口径");
assert.equal(Math.min(hurt.player.maxHp, 48 + campaignStages[0].heal), 83, "过关回复按本关 heal 计算");
assert.equal(Math.min(tuning.playerHp, 90 + campaignStages[0].heal), 100, "回复封顶不超过 100");

// 自定义遭遇可以在 step 里正常推进，boss 不会让模拟停摆。
let state = engine.start(campaignSetup(4, allWeapons));
for (let tick = 0; tick < 30; tick++) {
  state = engine.step(state, { tick, move: { x: 0, z: 0 }, aimYaw: 0, edges: [] }, []).state;
}
assert.equal(engine.view(state).tick, 30, "boss 关应能推进 30 步");

// 既有遭遇零影响：默认站位、默认血量、无 boss。
for (const [id, spawns] of Object.entries(spawnsByEncounter)) {
  const state = engine.start({ encounterId: id, seed: 1, weapons: allWeapons });
  assert.equal(state.enemies.length, spawns.length, `${id} 默认敌人数`);
  assert.ok(state.enemies.every((e) => e.maxHp === tuning.enemyHp && !e.boss), `${id} 默认敌人无覆盖`);
}

const boss = campaignStages[4].spawns.find((spawn) => spawn.boss);
console.log(`campaign: ${campaignStages.length} stages, ${counts.join("/")} enemies, boss ${boss.hp} hp; legacy encounters unchanged`);
