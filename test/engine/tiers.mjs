import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createOpponents } from "../../src/ai/opponents.ts";
import { difficultyList, difficultyTiers, rulesFor } from "../../src/ai/difficulty.ts";
import { createCombatEngine, standardRules } from "../../src/engine/sim.ts";

// #68：四档难度（入门 / 简单 / 标准 / 难）的引擎侧验收。
// 难度只调三件事：玩家直刺伤害、原地刺衰减、敌人出手节奏；人数是「挑战」下拉，与难度正交。
// 下面的读数全部由「档位规则 + 档位敌人决策」跑出来，standard 档（简单）是恒等档，
// 所以三条群战回放必须仍是 272 / 319 / 624 步无伤——它是零回归的锚点。

const routes = JSON.parse(
  readFileSync(new URL("../../fixtures/v2/encounters.json", import.meta.url), "utf8"),
);
const tiers = difficultyList();

// ---------------------------------------------------------------- 档位表口径

assert.deepEqual(tiers.map((tier) => tier.id), ["intro", "standard", "guarded", "origin"]);
assert.deepEqual(tiers.map((tier) => tier.name), ["入门", "简单", "标准", "难"]);

// standard（简单）仍是恒等档：玩家侧与敌人侧都不能有任何一个非 1 / 非 0 的参数。
const identity = difficultyTiers.standard;
assert.equal(identity.playerThrustScale, 1);
assert.equal(identity.stationaryThrustScale, 1);
assert.equal(identity.windupScale, 1);
assert.equal(identity.lockLeadBonus, 0);
assert.equal(identity.standOff, 0);
assert.equal(identity.cooldownBonus, 0);

// 标准（guarded）只压原地刺；敌人侧与简单档完全一致。
const guarded = difficultyTiers.guarded;
assert.equal(guarded.stationaryThrustScale, 0.6);
assert.equal(guarded.playerThrustScale, 1);
for (const key of ["windupScale", "lockLeadBonus", "standOff", "cooldownBonus"])
  assert.equal(guarded[key], identity[key], "标准档的敌人侧必须与简单档一致：" + key);

// 难（origin）：玩家直刺回到 34（52 × 34/52 取整），敌人侧仍与简单档一致。
const origin = difficultyTiers.origin;
assert.equal(Math.round(52 * origin.playerThrustScale), 34);
assert.equal(origin.stationaryThrustScale, 1);
for (const key of ["windupScale", "lockLeadBonus", "standOff", "cooldownBonus"])
  assert.equal(origin[key], identity[key], "难档的敌人侧必须与简单档一致：" + key);

// 入门：玩家侧与简单档同档（满额直刺、不衰减），只放宽敌人节奏。
const intro = difficultyTiers.intro;
assert.equal(intro.playerThrustScale, 1);
assert.equal(intro.stationaryThrustScale, 1);
assert.equal(intro.windupScale, 1.25);

// 档位到引擎规则的映射：标准（guarded）就是引擎默认规则，简单档必须显式关掉衰减。
assert.deepEqual(rulesFor("guarded"), standardRules);
assert.equal(rulesFor("standard").stationaryThrustScale, 1);
assert.equal(Math.round(52 * rulesFor("origin").playerThrustScale), 34);
assert.equal(rulesFor("intro").stationaryThrustScale, 1);
console.log("tiers: 入门/简单/标准/难 — 档位表与 rulesFor 映射一致");

// 准备面板默认选「标准」（guarded），不能默认回简单档。
const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
assert.match(html, /<option value="guarded" selected>标准<\/option>/);
console.log("tiers: 准备面板默认档位是「标准」（guarded）");

// ---------------------------------------------------------------- 站桩读数

const guard = { position: { x: 0, z: 2.1 }, yaw: Math.PI };
const duelSetup = { encounterId: "duel", seed: 1501, weapons: ["sword", "spear"] };

function station(tier, x, z, firstAttack, weapon, rules = rulesFor(tier.id)) {
  const engine = createCombatEngine(rules);
  const aimYaw = Math.atan2(-x, guard.position.z - z);
  let state = engine.start({
    ...duelSetup,
    duelStart: { player: { position: { x, z }, yaw: aimYaw }, selectedWeapon: weapon, guard },
  });
  const decide = createOpponents(firstAttack, tier.id);
  const events = [];
  while (state.tick < 240 && state.outcome === "running") {
    const result = engine.step(
      state,
      { tick: state.tick, move: { x: 0, z: 0 }, aimYaw, edges: [{ kind: "attack" }] },
      decide(engine.enemyView(state)),
    );
    state = result.state;
    events.push(...result.events);
  }
  const view = engine.view(state);
  return {
    reading: view.outcome + "@" + view.tick,
    hits: events.filter((event) => event.kind === "hit" && event.actorId === "player").map((event) => event.damage),
  };
}

const openings = [[0, 0], [-0.45, 0], [0.45, 0], [0, -0.32], [0, 0.55]];

// 每档的站桩读数：剑的落点会因开场不同而分成「够不着」与「三剑 78 打不死」两种，
// 枪的读数则在整个开场集合上一致，所以枪用逐字段对齐，剑只钉住结果集合。
const expected = {
  // 剑收招 14→10 后，0,0.55 处能抢在敌人第二击前收掉它：win@83 → win@71。
  intro: { spear: { reading: "win@50", hits: [52, 48] }, sword: ["loss@88", "win@71"] },
  standard: { spear: { reading: "win@50", hits: [52, 48] }, sword: ["loss@72", "win@71"] },
  guarded: { spear: { reading: "loss@72", hits: [52, 31] }, sword: ["loss@72", "win@71"] },
  origin: { spear: { reading: "loss@72", hits: [34, 34] }, sword: ["loss@72", "win@71"] },
};

for (const tier of tiers) {
  const want = expected[tier.id];
  const swordReadings = new Set();
  for (const [x, z] of openings)
    for (const firstAttack of ["thrust", "sweep"]) {
      const spear = station(tier, x, z, firstAttack, "spear");
      assert.equal(spear.reading, want.spear.reading, `${tier.id} 枪站桩 @${x},${z} ${firstAttack}`);
      assert.deepEqual(spear.hits, want.spear.hits, `${tier.id} 枪站桩两刺伤害 @${x},${z} ${firstAttack}`);
      swordReadings.add(station(tier, x, z, firstAttack, "sword").reading);
    }
  assert.deepEqual([...swordReadings].sort(), [...want.sword].sort(), tier.id + " 剑站桩读数");
}
console.log("tiers: 站桩读数 入门/简单 枪胜 @50（52+48）、标准 负 @72（52+31）、难 负 @72（34+34）");

// ---------------------------------------------------------------- 走位回刺

// 与 test/ai/duel.mjs 的 counter 同一条固定输入：左移让开第一刺，第 32–40 步回中，第 0/39/78 步出刺。
function counter(tier) {
  const engine = createCombatEngine(rulesFor(tier.id));
  let state = engine.start({
    ...duelSetup,
    duelStart: { player: { position: { x: 0, z: 0 }, yaw: 0 }, selectedWeapon: "spear", guard },
  });
  const decide = createOpponents(undefined, tier.id);
  const events = [];
  while (state.tick < 300 && state.outcome === "running") {
    const tick = state.tick;
    const move = { x: 0, z: tick < 20 || (tick >= 61 && tick < 67) ? -1 : tick >= 32 && tick < 40 ? 1 : 0 };
    const result = engine.step(
      state,
      { tick, move, aimYaw: 0, edges: [0, 39, 78].includes(tick) ? [{ kind: "attack" }] : [] },
      decide(engine.enemyView(state)),
    );
    state = result.state;
    events.push(...result.events);
  }
  const view = engine.view(state);
  return { outcome: view.outcome, tick: view.tick, hp: view.player.hp, hits: events.filter((event) => event.kind === "hit" && event.targetId === "guard").map((event) => event.damage) };
}

const countered = {
  intro: { outcome: "win", tick: 51, hp: 48 },
  standard: { outcome: "win", tick: 51, hp: 100 },
  guarded: { outcome: "win", tick: 51, hp: 100 },
  origin: { outcome: "win", tick: 90, hp: 100 },
};
for (const tier of tiers) {
  const run = counter(tier);
  assert.equal(run.outcome, countered[tier.id].outcome, tier.id + " 走位回刺胜负");
  assert.equal(run.tick, countered[tier.id].tick, tier.id + " 走位回刺结束步");
  assert.equal(run.hp, countered[tier.id].hp, tier.id + " 走位回刺剩余血量");
}
assert.deepEqual(counter(difficultyTiers.origin).hits, [34, 34, 32], "难档要三刺才打死敌人");
console.log("tiers: 走位回刺 入门/简单/标准 @51、难 @90（34×3）");

// ---------------------------------------------------------------- 4 × 3 验收矩阵

function replay(route, tier) {
  const engine = createCombatEngine(rulesFor(tier.id));
  let state = engine.start(route.setup);
  const decide = createOpponents(undefined, tier.id);
  const inputs = new Map(route.inputs.map((frame) => [frame.tick, frame]));
  let frame = inputs.get(0);
  const events = [];
  for (let tick = 0; tick <= route.throughTick; tick++) {
    const fresh = inputs.get(tick);
    frame = { ...(fresh ?? frame), tick, edges: fresh?.edges ?? [] };
    const next = engine.step(state, frame, decide(engine.enemyView(state)));
    state = next.state;
    events.push(...next.events);
  }
  const view = engine.view(state);
  const intents = events.filter((event) => event.kind === "intent");
  return {
    view,
    events,
    firstImpact: intents.length ? intents[0].intent.impactAt : null,
    endTick: events.find((event) => event.kind === "end")?.tick ?? null,
  };
}

// 简单 / 标准：敌人节奏与录像一致，三条冻结路线必须原样跑完。
// 难（origin）：#83 起启用群战战术（佯攻/侧后夹击/错峰连击），pair-spear / four-sword-spear
// 仍走位可胜（347 / 363）；four-bow-whip 的 bow/whip 风筝流被侧后夹击压制、不再通关——
// 这是「更难但可解」的预期，走位可胜由 four-sword-spear（同档 win@363 无伤）证明。
const cleared = {
  standard: { "pair-spear": 272, "four-sword-spear": 319, "four-bow-whip": 624 },
  guarded: { "pair-spear": 272, "four-sword-spear": 319, "four-bow-whip": 624 },
  origin: { "pair-spear": 347, "four-sword-spear": 363 },
};
const table = [];
for (const tier of tiers) {
  for (const route of routes) {
    const run = replay(route, tier);
    const again = replay(route, tier);
    assert.deepEqual(again.events, run.events, `${tier.id} × ${route.id} 两次跑出来的事件流不同`);
    const expectedEnd = cleared[tier.id]?.[route.id];
    if (expectedEnd !== undefined) {
      const { view } = run;
      assert.equal(view.outcome, "win", `${tier.id} × ${route.id} 未通关`);
      // 鞭伤害 18→26 后 four-bow-whip 在 standard/guarded 挨 guard-251 一记 52，仍 624 步结束。
      const frozenHp = route.id === "four-bow-whip" ? 48 : view.player.maxHp;
      assert.equal(view.player.hp, frozenHp, `${tier.id} × ${route.id} 剩余血量不符`);
      assert.equal(run.endTick, expectedEnd, `${tier.id} × ${route.id} 结束步`);
      table.push(`${tier.name}×${route.id} 胜 ${run.endTick} 步 / ` +
        (frozenHp === view.player.maxHp ? "无伤" : "1 次 guard 52"));
    } else if (tier.id === "origin" && route.id === "four-bow-whip") {
      // #83：origin 档启用战术后，bow/whip 风筝流被侧后夹击压制，照 standard 节奏录制的 expert
      // 走位不再通关。走位可胜由 four-sword-spear（同档 win@363 无伤）证明，这里只钉「被压制」
      // 与「比 standard 更早结束」，不要求这条路线在 origin 仍赢。
      assert.notEqual(run.view.outcome, "win", `${tier.id} × ${route.id} 应被 #83 战术压制（不再通关）`);
      // 鞭伤害 18→26 后，origin 档在 throughTick=624 内只清掉 3 敌、archer 剩 52 血，
      // 胜负未分（此前是更早落败）；长跑到 1024 步才被 archer 射死。
      // 压制语义仍是「这条路线在该档无法通关」，但「比 standard 更早结束」的读数已过期。
      assert.equal(run.endTick, null, `${tier.id} × ${route.id} 应在 throughTick 内仍未分胜负`);
      table.push(`${tier.name}×${route.id} 战术压制 ${route.throughTick} 步仍未分胜负` +
        `（#83，standard 624 步胜）`);
    } else {
      // 入门档的敌人节奏比录像慢 6 步（横扫 23 → 29），固定输入会错位，
      // 所以这一行不拿「错位路线是否获胜」当验收，只钉住口径：玩家侧与简单档同等、敌人首击更晚。
      assert.equal(run.firstImpact, 29, `入门 × ${route.id} 首次出手应比简单档晚（23 → 29）`);
      const standardFirst = replay(route, difficultyTiers.standard).firstImpact;
      assert(standardFirst < run.firstImpact, `入门 × ${route.id} 首次出手不应早于简单档`);
      table.push(`${tier.name}×${route.id} 首击 29 步（简单 23）/ 玩家侧同简单`);
    }
  }
}

// 玩家侧伤害口径按档位：入门 / 简单 / 标准 都是 52，难是 34——人数变了也不改这个口径。
for (const tier of tiers) {
  const firstHit = station(tier, 0, 0, "thrust", "spear").hits[0];
  assert.equal(firstHit, Math.round(52 * tier.playerThrustScale), tier.id + " 直刺基础伤害");
}
console.log("tiers: 4 × 3 矩阵");
for (const line of table) console.log("  " + line);

// ---------------------------------------------------------------- 变异证据

// 把直刺倍率改回 1（等于撤掉「难」），站桩枪立刻从 34+34 变回 52+48 并获胜。
{
  const engine = createCombatEngine({ ...rulesFor("origin"), playerThrustScale: 1 });
  let state = engine.start({
    ...duelSetup,
    duelStart: { player: { position: { x: 0, z: 0 }, yaw: 0 }, selectedWeapon: "spear", guard },
  });
  const decide = createOpponents("thrust", "origin");
  while (state.tick < 240 && state.outcome === "running")
    state = engine.step(
      state,
      { tick: state.tick, move: { x: 0, z: 0 }, aimYaw: 0, edges: [{ kind: "attack" }] },
      decide(engine.enemyView(state)),
    ).state;
  assert.equal(engine.view(state).outcome, "win", "撤掉直刺倍率后站桩应恢复获胜");
}
// 把原地刺衰减改回 1（等于撤掉「标准」），站桩枪也应恢复获胜。
{
  const result = station(guarded, 0, 0, "thrust", "spear", { ...rulesFor("guarded"), stationaryThrustScale: 1 });
  assert.equal(result.reading, "win@50");
  assert.deepEqual(result.hits, [52, 48]);
}
console.log("tiers: 变异（直刺倍率 → 1 / 原地刺衰减 → 1）都会让站桩恢复获胜，读数不是摆设");
