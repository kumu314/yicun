import assert from "node:assert/strict";
import { combatEngine as engine } from "../../src/engine/index.ts";

// 玩家实测：三敌聚堆、在其枪范围内风筝，原版「两枪死三个满血敌人」。
// 这里锁定多目标递减语义：前两目标满伤，第三起 0.4×；命中事件数不变，只改 damage。
const setup = {
  encounterId: "four",
  seed: 1501,
  weapons: ["spear"],
  duelStart: {
    player: { position: { x: 0, z: 0 }, yaw: 0 },
    guard: { position: { x: 0, z: 2.1 }, yaw: Math.PI },
    selectedWeapon: "spear",
  },
};

function replay(enemyPositions, throughTick) {
  let state = engine.start(setup);
  state = {
    ...state,
    enemies: state.enemies.slice(0, enemyPositions.length).map((enemy, i) => ({
      ...enemy,
      id: "target-" + i,
      position: enemyPositions[i],
      hp: 100,
      maxHp: 100,
      nextAttackAt: 1e9,
    })),
  };
  const events = [];
  for (let tick = 0; tick <= throughTick; tick++) {
    const edges = [0, 38].includes(tick) ? [{ kind: "attack" }] : [];
    const result = engine.step(
      state,
      { tick, move: { x: 0, z: 0 }, aimYaw: 0, edges },
      [],
    );
    state = result.state;
    events.push(...result.events);
  }
  return { events, state, view: engine.view(state) };
}

// 三敌同扇面，两枪之后不能全部倒下。
const cluster = [
  { x: -0.45, z: 2.1 },
  { x: 0, z: 2.0 },
  { x: 0.45, z: 2.1 },
];
const group = replay(cluster, 90);
const hits = group.events.filter((event) => event.kind === "hit" && event.actorId === "player");
const damageByTarget = new Map();
for (const hit of hits)
  damageByTarget.set(hit.targetId, (damageByTarget.get(hit.targetId) ?? 0) + hit.damage);
const survived = group.view.enemies.filter((enemy) => enemy.hp > 0).length;
console.log(
  "三敌聚堆两枪：命中 " + hits.length + " 次 / 承伤 " +
    [...damageByTarget.values()].join(" / ") + " / 存活 " + survived,
);
assert.equal(hits.length, 6, "两枪应各命中三个目标，命中事件数不变");
assert.ok(survived >= 1, "两枪后至少留一个敌人存活（不再两枪清三个）");

// 递减只从第 3 目标起：前两目标承伤相同，第三目标明显更低。
const totals = [...damageByTarget.values()].sort((a, b) => b - a);
assert.equal(totals[0], totals[1], "前两目标应同样满伤");
assert.ok(totals[2] < totals[0] * 0.6, "第三目标应显著低于前两目标");

// 单挑仍是满伤直刺：第一目标不打折。
// 第二枪的 31 是既有的 stationaryThrust 站桩衰减（52×0.6），与多目标递减无关。
const single = replay([{ x: 0, z: 2.1 }], 90);
const singleHits = single.events.filter((event) => event.kind === "hit" && event.actorId === "player");
console.log("单挑两枪：命中 " + singleHits.length + " 次 / 单次伤害 " + singleHits.map((hit) => hit.damage).join(" / "));
assert.equal(singleHits[0].damage, 52, "单挑第一枪保持满伤 52");
assert.equal(singleHits[1].damage, 31, "站桩第二枪按既有 0.6× 衰减");

console.log("multi-hit: all checks PASS");
