import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createOpponents } from "../../src/ai/opponents.ts";
import { createOpeningAwareOpponents, dedupeByActor } from "../../src/ai/openings.ts";
import { createSpearOpeningOpponent, spearOpeningDefaults } from "../../src/ai/spear-opening.ts";
import { anchorsAround } from "../../src/engine/navigation.ts";
import { recapBattle } from "../../src/report/recap.ts";
import { combatEngine as engine } from "../../src/engine/sim.ts";

// #34 的验证：枪手第二种开局「突进-回拉」。
// 用的是 fixtures/v2/spear-openings.json 里的真回放，跑真引擎，
// 不手写事件流；所有断言只读引擎产出的事件、位置与 AI 自己的计划记录。

const routes = JSON.parse(
  readFileSync(new URL("../../fixtures/v2/spear-openings.json", import.meta.url), "utf8"),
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

const route = routes.find((row) => row.id === "duel-spear-lunge");
assert(route, "缺少 fixture：duel-spear-lunge");

function replay() {
  const plans = [];
  const decide = createSpearOpeningOpponent({ onPlan: (plan) => plans.push(plan) });
  let state = engine.start(route.setup);
  const frames = new Map(route.inputs.map((frame) => [frame.tick, frame]));
  let frame = frames.get(0);
  const events = [];
  const trace = [];
  for (let tick = 0; tick <= route.throughTick; tick++) {
    const fresh = frames.get(tick);
    frame = { ...(fresh ?? frame), tick, edges: fresh?.edges ?? [] };
    const next = engine.step(state, frame, decide(engine.enemyView(state)));
    state = next.state;
    events.push(...next.events);
    const view = engine.view(state);
    trace.push({
      tick,
      player: { ...view.player.position },
      guard: { ...view.enemies[0].position },
      distance: Math.hypot(
        view.player.position.x - view.enemies[0].position.x,
        view.player.position.z - view.enemies[0].position.z,
      ),
      intents: view.intents.map((intent) => intent.id),
    });
  }
  return { view: engine.view(state), events, plans, trace };
}

const first = replay();
const second = replay();
const intents = first.events.filter((event) => event.kind === "intent");
const guardHits = first.events.filter((event) => event.kind === "hit" && event.actorId === "guard");
const dodge = first.events.find((event) => event.kind === "dodge");
const attackIntent = intents[0];

test("回放能跑出至少一次枪手蓄招", () => {
  assert(intents.length >= 1, "没有 intent 事件");
  assert.equal(attackIntent.actorId, "guard");
  assert.equal(attackIntent.intent.kind, "thrust");
});

test("同一份输入跑两次，计划与事件完全一致", () => {
  assert.deepEqual(second.plans, first.plans);
  assert.deepEqual(second.events, first.events);
  assert.deepEqual(
    second.trace.map((row) => row.distance.toFixed(6)),
    first.trace.map((row) => row.distance.toFixed(6)),
  );
});

test("蓄势至少 6 步，且计划里提前给出 windupAt", () => {
  const span = attackIntent.intent.impactAt - attackIntent.tick;
  assert(span >= 6, `蓄势只有 ${span} 步`);
  assert.equal(span, spearOpeningDefaults.windup);
  const opening = first.plans.find((plan) => plan.windupAt !== null);
  assert(opening, "计划里没有 windupAt");
  assert.equal(opening.windupAt, attackIntent.tick);
  assert.equal(opening.phase, "lunge");
});

test("突进：蓄势期间敌人持续逼近", () => {
  const start = first.trace.find((row) => row.tick === attackIntent.tick);
  const impact = first.trace.find((row) => row.tick === attackIntent.intent.impactAt);
  assert(start && impact, "缺少蓄势起止步的坐标");
  const closed = start.distance - impact.distance;
  assert(closed >= 0.3, `蓄势期间只逼近了 ${closed.toFixed(2)} 米`);
});

test("收势后可读到 recoverUntil，回拉 1.2–2.0 米", () => {
  const impactTick = attackIntent.intent.impactAt;
  const recovering = first.plans.find((plan) => plan.tick === impactTick && plan.phase === "recover");
  assert(recovering, "结算当步没有进入 recover");
  assert.equal(recovering.recoverUntil, impactTick + spearOpeningDefaults.recover);

  const pullPlans = first.plans.filter((plan) => plan.phase === "pull");
  assert(pullPlans.length > 0, "没有回拉阶段");
  assert(pullPlans[0].tick >= recovering.recoverUntil, "回拉在收势结束前就开始了");

  // 回拉位移从"开始退"的那一步算到"最后一步还在退"，量的是这一段主动后撤的距离。
  const pullStart = pullPlans[0].tick;
  const pullEnd = pullPlans.at(-1).tick;
  const from = first.trace.find((row) => row.tick === pullStart).guard;
  const to = first.trace.find((row) => row.tick === pullEnd).guard;
  const pulled = Math.hypot(to.x - from.x, to.z - from.z);
  assert(
    pulled >= 1.2 && pulled <= 2.0,
    `回拉位移 ${pulled.toFixed(2)} 米，不在 1.2–2.0 之内`,
  );
});

test("出手后每一步走位都带可达落点，且落点有视线", () => {
  const impactTick = attackIntent.intent.impactAt;
  const moves = first.plans.filter(
    (plan) => plan.tick > impactTick && plan.moveTarget !== null,
  );
  assert(moves.length > 0, "出手后没有任何走位意图");
  for (const plan of moves) {
    assert.match(plan.moveTarget, /^a\d-\d$/, "落点 id 不是 navigation 的锚点");
    assert.equal(plan.moveTargetSeesPlayer, true, `${plan.tick} 步的落点看不见玩家`);
    assert.equal(plan.hold, null);
  }
});

test("被打断时跳过收势直接走位", () => {
  // 同一个 AI 实例连跑两步：第 0 步蓄招，第 5 步意图消失（被打断），应当直接进 pull。
  const anchors = anchorsAround({ x: 0, z: 0 });
  const world = (tick, intents) => ({
    battle: {
      tick,
      runId: "synthetic-interrupt",
      player: { id: "player", position: { x: 0, z: 0 }, yaw: 0, hp: 100, maxHp: 100 },
      enemies: [
        {
          id: "guard",
          archetype: "spear-guard",
          position: { x: 0, z: 2.1 },
          yaw: Math.PI,
          hp: 100,
          maxHp: 100,
        },
      ],
      selectedWeapon: "sword",
      shownWeapon: "sword",
      dodgeReady: true,
      attackPhase: "idle",
      intents,
      outcome: "running",
    },
    navigation: [{ actorId: "guard", seesPlayer: true, nextAttackAt: 0, reachableAnchors: anchors }],
  });
  const plans = [];
  const decide = createSpearOpeningOpponent({ onPlan: (plan) => plans.push(plan) });
  const firstDecision = decide(world(0, []));
  assert.equal(firstDecision[0].kind, "telegraph");
  assert.equal(plans.at(-1).phase, "lunge");

  const secondDecision = decide(world(5, []));
  const plan = plans.at(-1);
  assert.equal(plan.phase, "pull", "被打断后应当跳过收势直接走位");
  assert(secondDecision.some((row) => row.kind === "move"), "被打断后没有给出走位决策");
  assert.equal(plan.moveTarget, secondDecision.find((row) => row.kind === "move").anchorId);
});

test("没有可达落点时写 hold 与原因", () => {
  const world = {
    battle: {
      tick: 10,
      runId: "synthetic",
      player: { id: "player", position: { x: 0, z: 0 }, yaw: 0, hp: 100, maxHp: 100 },
      enemies: [
        {
          id: "guard",
          archetype: "spear-guard",
          position: { x: 0, z: 5 },
          yaw: Math.PI,
          hp: 100,
          maxHp: 100,
        },
      ],
      selectedWeapon: "sword",
      shownWeapon: "sword",
      dodgeReady: true,
      attackPhase: "idle",
      intents: [],
      outcome: "running",
    },
    navigation: [
      { actorId: "guard", seesPlayer: true, nextAttackAt: 0, reachableAnchors: [] },
    ],
  };
  const plans = [];
  const decide = createSpearOpeningOpponent({ onPlan: (plan) => plans.push(plan) });
  const decisions = decide(world);
  assert.deepEqual(decisions, []);
  assert.equal(plans.length, 1);
  assert.equal(plans[0].moveTarget, null);
  assert.match(plans[0].hold, /没有任何可达落点/);
});

test("复盘只消费真实事件：突进没命中就没有命中摘要", () => {
  assert.equal(guardHits.length, 0, "这一局枪手不该命中");
  assert.equal(first.view.player.hp, first.view.player.maxHp);
  assert(dodge, "缺闪避事件");
  assert.equal(dodge.attackId, attackIntent.intent.id, "闪避没有挂回那一次蓄招");

  const report = recapBattle(first.view, first.events);
  assert.equal(report.hurts, 0);
  assert.equal(report.taken, 0);
  assert.equal(report.dealt, 0);
  assert.equal(report.dodges, 1);
  assert(
    !report.lines.some((line) => line.text.includes("受伤")),
    "没有命中却写了受伤摘要",
  );
  for (const line of report.lines)
    assert(first.events.some((event) => event.id === line.id), "复盘文字指回了不存在的事件");
});

test("事件 ID 唯一且全部可追", () => {
  const ids = first.events.map((event) => event.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.equal(typeof id, "string");
});

// ---------------------------------------------------------------- #42 安全接线工厂

const encounters = JSON.parse(
  readFileSync(new URL("../../fixtures/v2/encounters.json", import.meta.url), "utf8"),
);

function actorOf(decision) {
  return decision.kind === "move" ? decision.actorId : decision.intent.actorId;
}

function replayRoute(route, decide, captureWorlds = false) {
  let state = engine.start(route.setup);
  const frames = new Map(route.inputs.map((frame) => [frame.tick, frame]));
  let frame = frames.get(0);
  const events = [];
  const decisions = [];
  const worlds = [];
  for (let tick = 0; tick <= route.throughTick; tick++) {
    const fresh = frames.get(tick);
    frame = { ...(fresh ?? frame), tick, edges: fresh?.edges ?? [] };
    const world = engine.enemyView(state);
    if (captureWorlds) worlds.push(world);
    const proposals = decide(world);
    decisions.push({ tick, rows: proposals });
    const next = engine.step(state, frame, proposals);
    state = next.state;
    events.push(...next.events);
  }
  return { view: engine.view(state), events, decisions, worlds };
}

test("默认工厂与 createOpponents 逐事件一致（三条群战 + 单挑）", () => {
  for (const row of [...encounters, route]) {
    const legacy = replayRoute(row, createOpponents());
    const factory = replayRoute(row, createOpeningAwareOpponents());
    assert.deepEqual(factory.events, legacy.events, row.id + " 事件流不一致");
    assert.deepEqual(factory.decisions, legacy.decisions, row.id + " 决策不一致");
    if (row.setup.encounterId !== "duel") {
      assert.equal(factory.view.outcome, "win", row.id + " 不再是胜利");
      // 鞭伤害 18→26 后 four-bow-whip 固定挨 guard-251 一记 52，仍通关；其余两条维持满血。
      const frozenHp = row.id === "four-bow-whip" ? 48 : factory.view.player.maxHp;
      assert.equal(factory.view.player.hp, frozenHp, row.id + " 剩余血量不符");
    }
  }
});

test("开启工厂：枪手的意图序列与开局模块逐字段一致", () => {
  const solo = replayRoute(route, createSpearOpeningOpponent());
  const merged = replayRoute(route, createOpeningAwareOpponents({ spearOpening: true }));
  const guardIntents = (run) =>
    run.events.filter((event) => event.kind === "intent" && event.actorId === "guard");
  assert.deepEqual(guardIntents(merged), guardIntents(solo));
});

test("开启工厂：非枪手原型的决策逐条不变", () => {
  for (const row of encounters) {
    const legacy = replayRoute(row, createOpponents(), true);
    const guards = new Set(
      engine
        .start(row.setup)
        .enemies.filter((enemy) => enemy.archetype === "spear-guard")
        .map((enemy) => enemy.id),
    );
    const legacyDecide = createOpponents();
    const factoryDecide = createOpeningAwareOpponents({ spearOpening: true });
    for (let index = 0; index < legacy.worlds.length; index += 1) {
      const world = legacy.worlds[index];
      const expected = legacyDecide(world).filter((decision) => !guards.has(actorOf(decision)));
      const actual = factoryDecide(world).filter((decision) => !guards.has(actorOf(decision)));
      assert.deepEqual(actual, expected, `${row.id} 第 ${index} 步非枪手决策变了`);
    }
  }
});

test("合并后同一 actor 同一步只有一条决策", () => {
  for (const row of [...encounters, route]) {
    const run = replayRoute(row, createOpeningAwareOpponents({ spearOpening: true }));
    for (const row of run.decisions) {
      const actors = row.rows.map(actorOf);
      assert.equal(new Set(actors).size, actors.length, `第 ${row.tick} 步同一 actor 出现多次`);
    }
  }
});

test("合并去重对重复 actor 真的生效", () => {
  // 生产路径上两边的 actor 集合不相交，所以这一步是防御性的；
  // 直接喂重复 actor 进去，验证它确实按"同一步只留一条"处理。
  const move = (actorId, anchorId) => ({ kind: "move", actorId, anchorId });
  const telegraph = (actorId) => ({
    kind: "telegraph",
    intent: {
      id: actorId + "-0",
      actorId,
      targetId: "player",
      kind: "thrust",
      aimYaw: 0,
      startsAt: 0,
      aimLocksAt: 0,
      impactAt: 10,
      interruptibleUntil: 0,
    },
  });
  const merged = dedupeByActor([
    move("guard", "a0-0"),
    telegraph("guard"),
    move("bandit", "a1-1"),
  ]);
  assert.equal(merged.length, 2, "重复 actor 没有被去掉");
  assert.equal(merged[0].kind, "move", "应保留先出现的那一条");
  assert.equal(merged[0].actorId, "guard");
  assert.equal(merged[1].actorId, "bandit");
});

console.log("");
if (failures.length > 0) {
  console.log(`FAILED ${failures.length} / ${passed + failures.length}`);
  for (const failure of failures) console.log(" - " + failure.name);
  process.exitCode = 1;
} else {
  console.log(`OK ${passed} checks · ${first.events.length} events · ${first.plans.length} plan rows`);
  process.exitCode = 0;
}
