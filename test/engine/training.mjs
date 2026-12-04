import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { combatEngine, standardRules } from "../../src/engine/sim.ts";
import { trainingEngine, trainingRules } from "../../src/engine/training.ts";
import { createOpponents } from "../../src/ai/opponents.ts";

const routes = JSON.parse(
  readFileSync(new URL("../../fixtures/v2/encounters.json", import.meta.url), "utf8"),
);
// #79 把两翼放宽到 18 米后，难档四敌的最后一刺晚 4 步落下，four-sword-spear 的 throughTick
// 从 359 重出为 363（`npm run record`），跑到 throughTick 的步数随之 360 → 364。
const FROZEN_NOHIT = { "pair-spear": 348, "four-sword-spear": 364, "four-bow-whip": 625 };
// #48：直刺 34 → 52 后枪两连刺更早打满血量，前两条回放在到达 throughTick 前就结束。
// 上面是「按固定输入跑到 throughTick」的步数，下面是战斗真正结束的步（end 事件步号）。
const FROZEN_END = { "pair-spear": 272, "four-sword-spear": 319, "four-bow-whip": 624 };
// 鞭伤害 18→26 让两个 bandit 提前倒下，AI 攻击占位冲突变化，guard-251 的刺击得以放出。
// 该路线 283 步挨一记 52，仍 625 步通关；另外两条维持满血。逐条冻结血量，不把「无伤」当全局口径。
const FROZEN_HP = { "pair-spear": 100, "four-sword-spear": 100, "four-bow-whip": 48 };

let checks = 0;
function ok(cond, msg) {
  assert.ok(cond, msg);
  checks++;
}

// 用真实夹具的固定输入 + 真实敌人决策跑一条遭遇到底。
function replay(engine, route) {
  let state = engine.start(route.setup);
  const decide = createOpponents();
  const inputs = new Map(route.inputs.map((f) => [f.tick, f]));
  let frame = inputs.get(0);
  assert(frame, "replay has an initial input");
  let endTick = null;
  const hits = [];
  for (let tick = 0; tick <= route.throughTick; tick++) {
    const fresh = inputs.get(tick);
    frame = { ...(fresh ?? frame), tick, edges: fresh?.edges ?? [] };
    const result = engine.step(state, frame, decide(engine.enemyView(state)));
    state = result.state;
    for (const event of result.events) {
      if (event.kind === "end") endTick = event.tick;
      if (event.kind === "hit" && event.targetId === "player") hits.push(event.damage);
    }
  }
  const v = engine.view(state);
  return { outcome: v.outcome, tick: v.tick, hp: v.player.hp, endTick, hits };
}

// 站桩：玩家不动不出招，跑到落败或到 untilTick 为止。
const standSetup = {
  encounterId: "duel", seed: 1501, weapons: ["sword"],
  duelStart: {
    player: { position: { x: 0, z: 0 }, yaw: 0 },
    guard: { position: { x: 0, z: 1.8 }, yaw: Math.PI },
    selectedWeapon: "sword",
  },
};
function standstill(engine, untilTick) {
  let state = engine.start(standSetup);
  const decide = createOpponents();
  const hits = [];
  for (let tick = 0; tick < untilTick && state.outcome === "running"; tick++) {
    const r = engine.step(state, { tick, move: { x: 0, z: 0 }, aimYaw: 0, edges: [] },
      decide(engine.enemyView(state)));
    state = r.state;
    for (const e of r.events)
      if (e.kind === "hit" && e.targetId === "player") hits.push(e.damage);
  }
  const v = engine.view(state);
  return { outcome: v.outcome, tick: v.tick, hp: v.player.hp, hits };
}

// 走位反击：复刻 duel.mjs 的 counter 走法（#48 后默认档 51 步无伤 win）。
const guard = { position: { x: 0, z: 2.1 }, yaw: Math.PI };
const counterSetup = {
  encounterId: "duel", seed: 1501, weapons: ["sword", "spear"],
  duelStart: { player: { position: { x: 0, z: 0 }, yaw: 0 }, selectedWeapon: "spear", guard },
};
function counter(engine) {
  let state = engine.start(counterSetup);
  const decide = createOpponents();
  const hits = [];
  for (let tick = 0; tick < 240 && state.outcome === "running"; tick++) {
    const frame = {
      tick,
      move: { x: 0, z: tick < 20 || (tick >= 61 && tick < 67) ? -1 : tick >= 32 && tick < 40 ? 1 : 0 },
      aimYaw: 0,
      edges: [0, 39, 78].includes(tick) ? [{ kind: "attack" }] : [],
    };
    const r = engine.step(state, frame, decide(engine.enemyView(state)));
    state = r.state;
    for (const e of r.events)
      if (e.kind === "hit" && e.targetId === "player") hits.push(e.tick);
  }
  const v = engine.view(state);
  return { outcome: v.outcome, tick: v.tick, hp: v.player.hp, hits };
}

// 1. 默认档冻结基线：三条遭遇无伤，步数逐一对上 348/360/625，战斗结束步对上 #48 后的读数。
for (const route of routes) {
  const r = replay(combatEngine, route);
  ok(r.outcome === "win" && r.hp === FROZEN_HP[route.id] && r.tick === FROZEN_NOHIT[route.id],
    `${route.id}：默认档应 win 于 ${FROZEN_NOHIT[route.id]} 步、剩余 ${FROZEN_HP[route.id]} hp，实际 ${JSON.stringify(r)}`);
  ok(r.hits.length === (100 - FROZEN_HP[route.id] === 0 ? 0 : 1) &&
    r.hits.every((damage) => damage === 100 - FROZEN_HP[route.id]),
    `${route.id}：受击次数与伤害应冻为 ${JSON.stringify(FROZEN_HP[route.id])}，实际 ${JSON.stringify(r.hits)}`);
  ok(r.endTick === FROZEN_END[route.id],
    `${route.id}：应在第 ${FROZEN_END[route.id]} 步结束（#48 枪伤 52 提前），实际 ${r.endTick}`);
}
console.log("training: default engine keeps frozen replays 348 / 364 / 625 (hp 100 / 100 / 48) " +
  `(fight ends @${Object.values(FROZEN_END).join(" / @")})`);

// 2. 训练档规则值确实更宽容（更长恢复 + 更低威胁伤害），且不改默认档规则。
ok(trainingRules.enemyRecover > standardRules.enemyRecover, "训练档敌人恢复步数应更长");
ok(trainingRules.threatDamage.thrust < standardRules.threatDamage.thrust, "训练档枪刺威胁伤害应更低");
ok(trainingRules.guardSweepDamage < standardRules.guardSweepDamage, "训练档枪手横扫伤害应更低");
ok(standardRules.enemyRecover === 16 && standardRules.threatDamage.thrust === 52,
  "默认档规则不应被训练档污染");
console.log("training: rules are strictly more forgiving, defaults untouched");

// 3. 站桩对比：默认档落败；同 60 步窗口训练档血量更高（规则注入生效）。
//    用固定 60 步做同 tick 对比，避免以「已落败的 0 血」作弱基准；
//    命中数组加 length>0 前置，防止空数组让 every() 假绿。
const dStand = standstill(combatEngine, 600);
const tStand = standstill(trainingEngine, 600);
ok(dStand.outcome === "loss", "默认档站桩应落败");
const dAt60 = standstill(combatEngine, 60);
const tAt60 = standstill(trainingEngine, 60);
ok(dAt60.hp < 100 && tAt60.hp < 100, "两档 60 步内都应已吃到伤害，同窗口对比才有意义");
ok(tAt60.hp > dAt60.hp,
  `同 60 步训练档应更耐打：默认 ${dAt60.hp} vs 训练 ${tAt60.hp}`);
ok(tAt60.hits.length > 0 && tAt60.hits.every((h) => h <= 22),
  "训练档站桩应有命中，且单击伤害压到 22 及以下");
console.log(`training: standstill default loss@${dStand.tick} (hits ${dStand.hits.join("+")}); ` +
  `tick60 hp default ${dAt60.hp} vs training ${tAt60.hp}; training@600 hp=${tStand.hp}`);

// 4. 已知副作用（如实读数，不作失败断言）：enemyRecover=90 改变了敌人攻击节奏，
//    固定时间轴的无伤路线与反击走法在训练档下错位——这是训练档迭代 / C 的 #50 的输入。
const dCounter = counter(combatEngine);
const tCounter = counter(trainingEngine);
const tRoutes = routes.map((route) => ({ id: route.id, ...replay(trainingEngine, route) }));
ok(dCounter.outcome === "win" && dCounter.hp === 100 && dCounter.tick === 51,
  "默认档走位反击应保持 51 步无伤 win 的冻结读数（#48 直刺 52 后缩短）");
console.log("training: KNOWN — enemyRecover=90 shifts enemy cadence; fixed-timeline routes desync:");
console.log("  counter default", JSON.stringify(dCounter), "training", JSON.stringify(tCounter));
for (const r of tRoutes) console.log("  " + r.id + " training", JSON.stringify(r));
console.log("  训练档的节奏错位留给 #50 难度层与训练档迭代，本工单不改规则、不碰 AI");

console.log(`OK ${checks} checks · 默认档零回归 + 训练档更宽容 + 副作用如实记录`);
