import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createOpponents } from "../../src/ai/opponents.ts";
import { combatEngine as engine } from "../../src/engine/sim.ts";
import {
  analyzeBattle,
  buildTimeline,
  computeMetrics,
  eventIdsOf,
  exchangeOf,
} from "../../src/report/index.ts";
import { recapBattle } from "../../src/report/recap.ts";
import { TICKS_PER_SECOND } from "../../contracts/v2/realtime.ts";

// #28 的验证套件。输入只有 fixtures/v2/encounters.json 的三条真实回放，
// 加上 test/report/ 里自己补的五条引擎回放（用于触发三条样例里没有的正样本）。
// 每次跑都重新驱动引擎，不存事件快照，也不手写理想事件流。

const ROUTES = JSON.parse(
  readFileSync(new URL("../../fixtures/v2/encounters.json", import.meta.url), "utf8"),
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

function replayed({ setup, inputs, throughTick, decisions = null }) {
  let state = engine.start(setup);
  const decide = decisions === null ? createOpponents() : null;
  const scripted = new Map();
  for (const row of decisions ?? []) {
    const rows = scripted.get(row.tick) ?? [];
    rows.push(row.decision);
    scripted.set(row.tick, rows);
  }
  const frames = new Map(inputs.map((frame) => [frame.tick, frame]));
  const events = [];
  const trace = [];
  let frame = frames.get(0) ?? { tick: 0, move: { x: 0, z: 0 }, aimYaw: 0, edges: [] };
  for (let tick = 0; tick <= throughTick; tick++) {
    const proposals = decide ? decide(engine.enemyView(state)) : scripted.get(tick) ?? [];
    const fresh = frames.get(tick);
    frame = { ...(fresh ?? frame), tick, edges: fresh?.edges ?? [] };
    const next = engine.step(state, frame, proposals);
    state = next.state;
    events.push(...next.events);
    const view = engine.view(state);
    // 复盘层的坐标与阶段只能来自按步采集，这一步不能省。
    trace.push({
      tick,
      player: { ...view.player.position },
      attackPhase: view.attackPhase,
      enemies: view.enemies.map((enemy) => ({
        id: enemy.id,
        position: { ...enemy.position },
        hp: enemy.hp,
      })),
      projectiles: view.projectiles.map((arrow) => ({
        id: arrow.id,
        actorId: arrow.actorId,
        position: { ...arrow.position },
        yaw: arrow.yaw,
      })),
    });
  }
  return { view: engine.view(state), events, trace };
}

function distribution(events) {
  const counts = {};
  for (const event of events) counts[event.kind] = (counts[event.kind] ?? 0) + 1;
  return counts;
}

function idsOf(events, kind) {
  return new Set(events.filter((event) => event.kind === kind).map((event) => event.attackId));
}

// 落空要按 actorId 归因：玩家打空时 actorId="player"、targetId=敌人；
// 按 targetId 归因会把玩家自己的落空算成"被玩家打空"，这正是 recap.ts 现存的口径缺陷。
function playerIdsOf(events, kind) {
  return new Set(
    events
      .filter((event) => event.kind === kind && event.actorId === "player")
      .map((event) => event.attackId),
  );
}

function analyse(route, options = {}) {
  const run = replayed(route);
  return {
    ...run,
    ...analyzeBattle({
      view: run.view,
      events: run.events,
      trace: run.trace,
      weapons: options.weapons ?? route.setup.weapons,
    }),
  };
}

// ---------------------------------------------------------------- 三条样例基线

// #28 给的三组数字，逐项对齐；对不上就是统计口径错了，不是数据错了。
// #48 直刺伤害 34 → 52 后按实际读数更新 pair-spear / four-sword-spear 的事件与分兵器数字，
// 口径与输入均未改动；four-bow-whip 不受影响。
const BASELINES = {
  "pair-spear": {
    outcome: "win",
    hp: 100,
    events: 34,
    kinds: { intent: 8, attackStart: 7, hit: 6, miss: 7, equip: 5, end: 1 },
    attacks: 7,
    hitIds: 6,
    missIds: 1,
    dealt: 200,
    byWeapon: { spear: [4, 3, 1, 128, 3], bow: [3, 3, 0, 72, 3] },
  },
  "four-sword-spear": {
    outcome: "win",
    hp: 100,
    events: 41,
    kinds: { equip: 3, intent: 10, attackStart: 9, hit: 8, miss: 10, end: 1 },
    attacks: 9,
    hitIds: 7,
    missIds: 2,
    dealt: 400,
    byWeapon: { sword: [1, 0, 1, 0, 0], spear: [8, 7, 1, 400, 8] },
  },
  // 鞭伤害 18→26 后两个 bandit 提前倒下，AI 攻击占位冲突变化，guard-251 在 283 步命中一记 52。
  // 事件数 83→76、箭命中 9→7、诊断多一条 unanswered；按实跑读数重录，口径不变。
  "four-bow-whip": {
    outcome: "win",
    hp: 48,
    events: 76,
    kinds: { equip: 8, intent: 17, attackStart: 15, hit: 18, interrupt: 3, miss: 14, end: 1 },
    attacks: 15,
    hitIds: 12,
    missIds: 3,
    dealt: 400,
    byWeapon: { bow: [9, 7, 2, 148, 7], whip: [6, 5, 1, 252, 10] },
  },
};

// 鞭伤害 18→26 后只有 four-bow-whip 挨打；把受击逐字段冻结，不允许「随便挨一下」混过去。
const FROZEN_HURT = {
  "four-bow-whip": {
    ticks: [283], sourceId: "guard", damages: [52], attackIds: ["guard-251"],
  },
};

for (const route of ROUTES) {
  const baseline = BASELINES[route.id];
  assert(baseline, "未知回放：" + route.id);
  const run = analyse(route);

  test(`${route.id} 事件总数与分布对得上基线`, () => {
    assert.equal(run.view.outcome, baseline.outcome);
    assert.equal(run.view.player.hp, baseline.hp);
    assert.equal(run.events.length, baseline.events);
    assert.deepEqual(distribution(run.events), baseline.kinds);
  });

  test(`${route.id} 出手按 attackId 去重后自洽（出手 = 命中 + 打空）`, () => {
    const starts = idsOf(run.events, "attackStart");
    const hits = playerIdsOf(run.events, "hit");
    const misses = playerIdsOf(run.events, "miss");
    assert.equal(starts.size, baseline.attacks);
    assert.equal(hits.size, baseline.hitIds);
    assert.equal(misses.size, baseline.missIds);
    assert.equal(starts.size, hits.size + misses.size);
    assert.equal(run.metrics.attackBalance.consistent, true);
    assert.equal(run.metrics.attacks, baseline.attacks);
    assert.equal(run.metrics.hits, baseline.hitIds);
    assert.equal(run.metrics.misses, baseline.missIds);
  });

  test(`${route.id} 受击口径与基线一致，伤害全部来自玩家`, () => {
    const frozen = FROZEN_HURT[route.id];
    const taken = frozen ? frozen.damages.reduce((sum, damage) => sum + damage, 0) : 0;
    assert.equal(run.metrics.hurts, frozen ? frozen.damages.length : 0);
    assert.equal(run.metrics.taken, taken);
    assert.equal(run.metrics.noHit, !frozen);
    assert.deepEqual(
      run.metrics.hurtLog.map((row) => [row.tick, row.sourceId, row.damage, row.attackId]),
      frozen
        ? frozen.damages.map((damage, index) => [frozen.ticks[index], frozen.sourceId, damage, frozen.attackIds[index]])
        : [],
    );
    assert.deepEqual(
      run.metrics.dangerSources,
      frozen ? [{ actorId: frozen.sourceId, hits: frozen.damages.length, damage: taken }] : [],
    );
    assert.equal(run.metrics.dealt, baseline.dealt);
  });

  test(`${route.id} 按兵器分列，合计与总数一致`, () => {
    const byWeapon = Object.fromEntries(
      run.metrics.byWeapon.map((row) => [row.weapon, row]),
    );
    let attacks = 0;
    let hits = 0;
    let misses = 0;
    for (const [weapon, [expectedAttacks, expectedHits, expectedMisses, damage, rows]] of Object.entries(baseline.byWeapon)) {
      const row = byWeapon[weapon];
      assert(row, `${route.id} 缺少兵器分列：${weapon}`);
      assert.equal(row.attacks, expectedAttacks, `${weapon} 出手数`);
      assert.equal(row.hits, expectedHits, `${weapon} 命中数`);
      assert.equal(row.misses, expectedMisses, `${weapon} 落空数`);
      assert.equal(row.damage, damage, `${weapon} 总伤害`);
      assert.equal(row.damageRows, rows, `${weapon} 命中事件条数`);
      attacks += row.attacks;
      hits += row.hits;
      misses += row.misses;
    }
    assert.equal(attacks, baseline.attacks);
    assert.equal(hits, baseline.hitIds);
    assert.equal(misses, baseline.missIds);
  });

  test(`${route.id} 每条事件都能回到唯一一次交锋`, () => {
    const { timeline } = run;
    const starts = run.events.filter((event) => event.kind === "attackStart").length;
    const intents = run.events.filter((event) => event.kind === "intent").length;
    assert.equal(timeline.exchanges.length, starts + intents);
    const seen = new Set();
    for (const exchange of timeline.exchanges) {
      assert(exchange.eventIds.length > 0);
      for (const id of exchange.eventIds) {
        assert(timeline.eventById.has(id), "交锋里出现不存在的事件：" + id);
        assert(!seen.has(id), "事件被两次交锋同时引用：" + id);
        seen.add(id);
        assert.equal(exchangeOf(timeline, id), exchange);
      }
      assert.deepEqual(eventIdsOf(timeline, exchange.attackId), exchange.eventIds);
    }
    // 换兵器与结束不属于任何交锋，其余事件必须全部落进交锋。
    const loose = run.events.filter(
      (event) => event.kind === "equip" || event.kind === "end",
    );
    assert.equal(seen.size, run.events.length - loose.length);
    for (const event of loose) assert.equal(exchangeOf(timeline, event.id), undefined);
  });
}

// ---------------------------------------------------------------- 箭矢

// 落空只分「有证据撞柱」与「没有证据」；玩家动过是事实，不归因（#28 补充验收）。
const ARROW_BASELINES = {
  "pair-spear": {
    counts: { total: 8, hit: 3, blocked: 0, unresolved: 4, pending: 1, interrupted: 0, notLaunched: 0 },
    notLaunchedIds: [],
  },
  "four-sword-spear": {
    counts: { total: 5, hit: 0, blocked: 1, unresolved: 4, pending: 0, interrupted: 0, notLaunched: 0 },
    notLaunchedIds: [],
  },
  "four-bow-whip": {
    counts: { total: 19, hit: 7, blocked: 0, unresolved: 11, pending: 0, interrupted: 0, notLaunched: 1 },
    notLaunchedIds: ["archer-618"],
  },
};

for (const route of ROUTES) {
  const expected = ARROW_BASELINES[route.id];
  const run = analyse(route);

  test(`${route.id} 每支箭都有状态，落空不编原因`, () => {
    assert.deepEqual(
      {
        total: run.arrows.counts.total,
        hit: run.arrows.counts.hit,
        blocked: run.arrows.counts.blocked,
        unresolved: run.arrows.counts.unresolved,
        pending: run.arrows.counts.pending,
        interrupted: run.arrows.counts.interrupted,
        notLaunched: run.arrows.counts.notLaunched,
      },
      expected.counts,
    );
    for (const arrow of run.arrows.arrows) {
      assert(arrow.attackId);
      assert(
        ["hit", "blocked", "unresolved", "pending", "interrupted", "not-launched"].includes(arrow.status),
        arrow.attackId + " 状态不明：" + arrow.status,
      );
      assert(arrow.note.length > 0, arrow.attackId + " 没有说明");
      if (arrow.status === "hit") assert.equal(arrow.attribution, null);
      if (arrow.status === "blocked") assert.equal(arrow.attribution, "blocked");
      if (arrow.status === "unresolved") assert.equal(arrow.attribution, "unknown");
      if (["pending", "interrupted", "not-launched"].includes(arrow.status))
        assert.equal(arrow.attribution, null);
    }
    // 射手在离弦前倒下的那两支，必须能被点名，不能算成「未结算的箭」。
    assert.deepEqual(
      run.arrows.arrows
        .filter((arrow) => arrow.status === "not-launched")
        .map((arrow) => arrow.attackId),
      expected.notLaunchedIds,
    );
    assert.equal(
      run.arrows.counts.hit + run.arrows.counts.blocked + run.arrows.counts.unresolved +
        run.arrows.counts.pending + run.arrows.counts.interrupted + run.arrows.counts.notLaunched,
      run.arrows.counts.total,
    );
  });
}

test("飞行期间玩家动过只记事实，不归成「走位躲开」", () => {
  const run = analyse(ROUTES.find((route) => route.id === "pair-spear"));
  assert.equal(run.arrows.counts.unresolvedWithMovement, 4);
  for (const arrow of run.arrows.arrows.filter((row) => row.status === "unresolved")) {
    assert.equal(arrow.attribution, "unknown");
    assert.equal(arrow.playerMovedDuringFlight, true);
    assert(arrow.playerTravel > 0);
  }
  assert(run.arrows.notes.some((note) => note.includes("没有证据")));
});

test("four-sword-spear 有一支箭确实被门廊挡住", () => {
  const run = analyse(ROUTES.find((route) => route.id === "four-sword-spear"));
  const blocked = run.arrows.arrows.find((arrow) => arrow.status === "blocked");
  assert(blocked, "应当有一支被遮挡的箭");
  assert(blocked.blockedAt !== null && blocked.blockedAt < 1, "遮挡距离应当很近");
  assert.equal(blocked.playerMovedDuringFlight, false);
});

test("群战一次打空发多条 miss 时，不把第一个敌人当真实目标", () => {
  const run = analyse(ROUTES.find((route) => route.id === "pair-spear"));
  const misses = run.timeline.exchanges.filter(
    (exchange) => exchange.origin === "attackStart" && exchange.result === "miss",
  );
  assert.equal(misses.length, 1);
  assert.equal(misses[0].targetId, null);
  assert.deepEqual(misses[0].targetIds, []);
  const row = run.metrics.reach.find((reach) => reach.attackId === misses[0].attackId);
  assert.equal(row.basis, "nearest-enemy");
});

// ---------------------------------------------------------------- 诊断

test("换武器后落空按实际读数记录，不编原因", () => {
  const pair = analyse(ROUTES.find((route) => route.id === "pair-spear"));
  assert.deepEqual(pair.diagnosis.items.map((item) => item.code), ["equip-miss"]);
  assert.deepEqual(pair.diagnosis.items[0].ticks, [168, 168]);
  // 措辞只描述事实：不断言是换兵器或收招造成的。
  assert(!/造成|导致|因为/.test(pair.diagnosis.items[0].detail));
  // #48 后四枪一战的两条换武器后落空也进入诊断，均按事件回指。
  const four = analyse(ROUTES.find((route) => route.id === "four-sword-spear"));
  assert.deepEqual(four.diagnosis.items.map((item) => item.code), ["equip-miss", "equip-miss"]);
  assert.deepEqual(four.diagnosis.items.map((item) => item.ticks), [[200, 200], [228, 228]]);
  const bow = analyse(ROUTES.find((route) => route.id === "four-bow-whip"));
  // 鞭加强后这条路线多出一条 unanswered：guard 251 步预告、283 步命中，中间没有拨挡或闪避。
  // 另外三条 equip-miss 的 ticks 不变；逐条冻结 code/ticks，措辞仍只描述事实。
  assert.deepEqual(
    bow.diagnosis.items.map((item) => [item.code, item.ticks]),
    [
      ["unanswered", [251, 283]],
      ["equip-miss", [248, 248]],
      ["equip-miss", [332, 332]],
      ["equip-miss", [464, 464]],
    ],
    "four-bow-whip 诊断条目应按鞭加强后的实跑读数冻结",
  );
  assert(bow.diagnosis.items.every((item) => !/造成|导致|因为/.test(item.detail)));
});

test("每条诊断都能用 eventIds 回到原始事件", () => {
  for (const route of ROUTES) {
    const run = analyse(route);
    for (const item of run.diagnosis.items) {
      assert(item.eventIds.length > 0);
      for (const id of item.eventIds)
        assert(run.timeline.eventById.has(id), item.code + " 引用了不存在的事件：" + id);
      assert(item.ticks.length > 0);
    }
  }
});

// ---------------------------------------------------------------- 自己补的回放
// 三条样例里 dodge=0、parry=0、受伤=0，下面这五条用来补正样本。
// 仍然是真引擎跑出来的事件，只是输入和敌人的提案是写死的，放在本目录当夹具。

const thrust = (id, impactAt) => ({
  kind: "telegraph",
  intent: {
    id,
    actorId: "guard",
    targetId: "player",
    kind: "thrust",
    aimYaw: Math.PI,
    // 第 0 步就提案：startsAt 不能晚于提案步，否则 sim 会当作次序倒置直接丢掉。
    startsAt: 0,
    aimLocksAt: impactAt - 16,
    impactAt,
    interruptibleUntil: impactAt - 16,
  },
});

const duel = (guardZ, weapons, selected = weapons[0]) => ({
  encounterId: "duel",
  seed: 28,
  weapons,
  duelStart: {
    player: { position: { x: 0, z: 0 }, yaw: 0 },
    guard: { position: { x: 0, z: guardZ }, yaw: Math.PI },
    selectedWeapon: selected,
  },
});

const CUSTOM = {
  "dodge-negative": {
    setup: duel(2.1, ["sword"]),
    inputs: [
      { tick: 0, move: { x: 0, z: 0 }, aimYaw: 0, edges: [] },
      { tick: 28, move: { x: 1, z: 0 }, aimYaw: 0, edges: [{ kind: "dodge" }] },
    ],
    decisions: [{ tick: 0, decision: thrust("g0", 40) }],
    throughTick: 50,
  },
  "parry-sample": {
    setup: duel(2.1, ["sword"]),
    inputs: [
      { tick: 0, move: { x: 0, z: 0 }, aimYaw: 0, edges: [] },
      { tick: 36, move: { x: 0, z: 0 }, aimYaw: 0, edges: [{ kind: "parry" }] },
    ],
    decisions: [{ tick: 0, decision: thrust("g0", 40) }],
    throughTick: 50,
  },
  "hurt-twice": {
    setup: duel(2.1, ["sword"]),
    inputs: [{ tick: 0, move: { x: 0, z: 0 }, aimYaw: 0, edges: [] }],
    decisions: [
      { tick: 0, decision: thrust("g0", 40) },
      {
        tick: 56,
        decision: {
          kind: "telegraph",
          intent: {
            id: "g1",
            actorId: "guard",
            targetId: "player",
            kind: "thrust",
            aimYaw: Math.PI,
            startsAt: 56,
            aimLocksAt: 80,
            impactAt: 96,
            interruptibleUntil: 80,
          },
        },
      },
    ],
    throughTick: 110,
  },
  "far-three-misses": {
    setup: duel(3.0, ["sword"]),
    inputs: [0, 30, 60].map((tick) => ({
      tick,
      move: { x: 0, z: 0 },
      aimYaw: 0,
      edges: [{ kind: "attack" }],
    })),
    decisions: [],
    throughTick: 85,
  },
  "equip-then-miss": {
    setup: duel(3.6, ["sword", "spear"]),
    inputs: [
      {
        tick: 0,
        move: { x: 0, z: 0 },
        aimYaw: 0,
        edges: [{ kind: "equip", weapon: "spear" }, { kind: "attack" }],
      },
    ],
    decisions: [],
    throughTick: 25,
  },
};

const customRuns = Object.fromEntries(
  Object.entries(CUSTOM).map(([id, route]) => [id, { ...replayed(route), route }]),
);

test("闪避正样本：躲开一次直刺且不判未应对", () => {
  const run = customRuns["dodge-negative"];
  assert.equal(run.events.filter((event) => event.kind === "dodge").length, 1);
  assert.equal(run.events.filter((event) => event.kind === "hit").length, 0);
  const analysis = analyzeBattle({
    view: run.view,
    events: run.events,
    trace: run.trace,
    weapons: run.route.setup.weapons,
  });
  assert.equal(analysis.metrics.dodges, 1);
  assert.equal(analysis.metrics.hurts, 0);
  assert.deepEqual(
    analysis.diagnosis.items.map((item) => item.code),
    [],
    "躲开了就不该提示未应对",
  );
});

test("拨枪正样本：拨开一次刺击且不判未应对", () => {
  const run = customRuns["parry-sample"];
  assert.equal(run.events.filter((event) => event.kind === "parry").length, 1);
  const analysis = analyzeBattle({
    view: run.view,
    events: run.events,
    trace: run.trace,
    weapons: run.route.setup.weapons,
  });
  assert.equal(analysis.metrics.parries, 1);
  assert.equal(analysis.metrics.hurts, 0);
  assert.deepEqual(analysis.diagnosis.items.map((item) => item.code), []);
});

test("受伤正样本：未应对与同招重复被吃都要触发", () => {
  const run = customRuns["hurt-twice"];
  const analysis = analyzeBattle({
    view: run.view,
    events: run.events,
    trace: run.trace,
    weapons: run.route.setup.weapons,
  });
  assert.equal(analysis.metrics.hurts, 2);
  assert.equal(analysis.metrics.taken, 100);
  assert.deepEqual(
    analysis.metrics.hurtLog.map((row) => [row.tick, row.sourceId, row.damage]),
    [
      [40, "guard", 52],
      [96, "guard", 48],
    ],
  );
  assert.deepEqual(
    analysis.diagnosis.items.map((item) => item.code).sort(),
    ["repeat-intent", "unanswered", "unanswered"],
  );
  const repeat = analysis.diagnosis.items.find((item) => item.code === "repeat-intent");
  assert.equal(repeat.ticks.length, 2);
  assert.equal(repeat.eventIds.length, 4);
  for (const item of analysis.diagnosis.items) {
    for (const id of item.eventIds)
      assert(analysis.timeline.eventById.has(id), "诊断引用了不存在的事件：" + id);
  }
});

test("距离不足正样本：剑在 3 米外连续三次落空", () => {
  const run = customRuns["far-three-misses"];
  const analysis = analyzeBattle({
    view: run.view,
    events: run.events,
    trace: run.trace,
    weapons: run.route.setup.weapons,
  });
  assert.equal(analysis.metrics.attacks, 3);
  assert.equal(analysis.metrics.misses, 3);
  assert(analysis.metrics.reach.every((row) => row.withinRange === false));
  assert.deepEqual(
    analysis.metrics.reach.map((row) => row.distance.toFixed(2)),
    ["3.00", "3.00", "3.00"],
  );
  assert.deepEqual(
    analysis.diagnosis.items.map((item) => [item.code, item.ticks]),
    [["distance", [0, 30, 60]]],
  );
});

test("换武器后落空正样本：换武器当步出手落空", () => {
  const run = customRuns["equip-then-miss"];
  const analysis = analyzeBattle({
    view: run.view,
    events: run.events,
    trace: run.trace,
    weapons: run.route.setup.weapons,
  });
  assert.deepEqual(
    analysis.diagnosis.items.map((item) => [item.code, item.ticks]),
    [["equip-miss", [0, 0]]],
  );
  assert.equal(analysis.diagnosis.items[0].eventIds.length, 3);
});

// ---------------------------------------------------------------- 复验补的边界样例

test("边界：离弦当步就撞柱，仍然算被遮挡", () => {
  // 弓手在 (2.6, 3.4)，玩家站在门廊东柱后面：锁向后的箭路正好穿过柱子，离弦第一步就撞上。
  // 这一步不会留下飞行快照（flightTicks=0），不能因为「没有快照」就判成没证据。
  const run = replayed({
    setup: {
      encounterId: "pair",
      seed: 404,
      weapons: ["bow"],
      duelStart: {
        player: { position: { x: 1.4, z: 4.4 }, yaw: 0 },
        guard: { position: { x: -1.7, z: 1.6 }, yaw: Math.PI },
        selectedWeapon: "bow",
      },
    },
    inputs: [],
    decisions: [
      {
        tick: 0,
        decision: {
          kind: "telegraph",
          intent: {
            id: "archer-0",
            actorId: "archer",
            targetId: "player",
            kind: "shot",
            aimYaw: -0.8763,
            startsAt: 0,
            aimLocksAt: 30,
            impactAt: 72,
            interruptibleUntil: 30,
          },
        },
      },
    ],
    throughTick: 40,
  });
  const analysis = analyzeBattle({ view: run.view, events: run.events, trace: run.trace });
  assert.equal(analysis.arrows.counts.total, 1);
  const arrow = analysis.arrows.arrows[0];
  assert.equal(arrow.status, "blocked");
  assert.equal(arrow.attribution, "blocked");
  assert.equal(arrow.flightTicks, 0, "这支箭不该有飞行快照");
  assert.equal(arrow.launchTick, 30);
  assert.equal(arrow.impactTick, 30);
  assert(arrow.blockedAt !== null && arrow.blockedAt > 0.3 && arrow.blockedAt < 0.6);
  assert.equal(analysis.arrows.counts.unresolved, 0);
});

test("边界：回放结束时箭还在飞，算未结算而不是落空", () => {
  const run = replayed({
    setup: { encounterId: "pair", seed: 406, weapons: ["bow"] },
    inputs: [],
    decisions: [
      {
        tick: 0,
        decision: {
          kind: "telegraph",
          intent: {
            id: "archer-0",
            actorId: "archer",
            targetId: "player",
            kind: "shot",
            aimYaw: 0,
            startsAt: 0,
            aimLocksAt: 30,
            impactAt: 72,
            interruptibleUntil: 30,
          },
        },
      },
    ],
    // 箭在 30 步离弦，5 步后还在飞，回放就结束了。
    throughTick: 35,
  });
  const analysis = analyzeBattle({ view: run.view, events: run.events, trace: run.trace });
  assert.equal(analysis.arrows.counts.pending, 1);
  assert.equal(analysis.arrows.counts.unresolved, 0);
  assert.equal(analysis.arrows.arrows[0].status, "pending");
  assert.equal(analysis.arrows.arrows[0].attribution, null);
  assert(analysis.arrows.arrows[0].flightTicks > 0);
});

test("边界：蓄招在离弦前被打断，不算未结算的箭", () => {
  // 鞭子在 1.8 米处抽中弓手，打断它的蓄招：这支箭根本没射出去。
  const run = replayed({
    setup: {
      encounterId: "pair",
      seed: 405,
      weapons: ["whip"],
      duelStart: {
        player: { position: { x: 2.6, z: 1.6 }, yaw: 0 },
        guard: { position: { x: -1.7, z: 1.6 }, yaw: Math.PI },
        selectedWeapon: "whip",
      },
    },
    inputs: [{ tick: 0, move: { x: 0, z: 0 }, aimYaw: 0, edges: [{ kind: "attack" }] }],
    decisions: [
      {
        tick: 0,
        decision: {
          kind: "telegraph",
          intent: {
            id: "archer-0",
            actorId: "archer",
            targetId: "player",
            kind: "shot",
            aimYaw: Math.PI,
            startsAt: 0,
            aimLocksAt: 30,
            impactAt: 72,
            interruptibleUntil: 30,
          },
        },
      },
    ],
    throughTick: 40,
  });
  assert.equal(run.events.filter((event) => event.kind === "interrupt").length, 1);
  const analysis = analyzeBattle({ view: run.view, events: run.events, trace: run.trace });
  assert.equal(analysis.arrows.counts.interrupted, 1);
  assert.equal(analysis.arrows.counts.pending, 0);
  assert.equal(analysis.arrows.counts.unresolved, 0);
  assert.equal(analysis.arrows.arrows[0].status, "interrupted");
  assert.equal(analysis.arrows.arrows[0].attribution, null);
});

test("边界：调换群战敌人列表顺序，读数不变", () => {
  const route = ROUTES.find((row) => row.id === "four-bow-whip");
  const run = replayed(route);
  const base = analyzeBattle({
    view: run.view,
    events: run.events,
    trace: run.trace,
    weapons: route.setup.weapons,
  });
  const flippedView = { ...run.view, enemies: [...run.view.enemies].reverse() };
  const flippedTrace = run.trace.map((sample) => ({
    ...sample,
    enemies: [...sample.enemies].reverse(),
  }));
  const flipped = analyzeBattle({
    view: flippedView,
    events: run.events,
    trace: flippedTrace,
    weapons: route.setup.weapons,
  });
  assert.deepEqual(flipped.metrics.byWeapon, base.metrics.byWeapon);
  assert.deepEqual(flipped.metrics.reach, base.metrics.reach);
  assert.deepEqual(flipped.metrics.hurtLog, base.metrics.hurtLog);
  assert.deepEqual(flipped.metrics.dangerSources, base.metrics.dangerSources);
  assert.deepEqual(flipped.arrows.counts, base.arrows.counts);
  assert.deepEqual(flipped.arrows.arrows, base.arrows.arrows);
  assert.deepEqual(flipped.diagnosis.items, base.diagnosis.items);
});

// ---------------------------------------------------------------- 口径陷阱

test("样本不足返回 null 并写明原因，不返回 0", () => {
  const route = ROUTES.find((row) => row.id === "pair-spear");
  const run = replayed(route);
  const metrics = computeMetrics({
    view: run.view,
    events: run.events,
    trace: run.trace,
    // 干脆把没上过场的兵器也列进来，看它是不是老老实实返回 null。
    weapons: [...route.setup.weapons, "whip"],
  });
  const whip = metrics.byWeapon.find((row) => row.weapon === "whip");
  assert(whip);
  assert.equal(whip.attacks, 0);
  assert.equal(whip.hitRate, null);
  assert.equal(whip.averageDamagePerHit, null);
  assert.match(whip.hitRateNote ?? "", /null/);
  assert(metrics.notes.some((note) => note.includes("whip")));
});

test("没有逐步快照时距离与阶段返回 null，不拿终点坐标冒充", () => {
  const route = ROUTES.find((row) => row.id === "pair-spear");
  const run = replayed(route);
  const metrics = computeMetrics({ view: run.view, events: run.events });
  assert(metrics.reach.length > 0);
  assert(metrics.reach.every((row) => row.distance === null && row.basis === "missing"));
  assert(metrics.notes.some((note) => note.includes("逐步快照")));
  // 核心计数不依赖快照，仍然是上面的基线。
  assert.equal(metrics.attacks, 7);
  assert.equal(metrics.hits, 6);
});

test("事件被重复喂进来不会重复计数", () => {
  const route = ROUTES.find((row) => row.id === "pair-spear");
  const run = replayed(route);
  const twice = [...run.events, ...run.events];
  const timeline = buildTimeline(twice, { view: run.view });
  assert.equal(timeline.events.length, run.events.length);
  const metrics = computeMetrics({ view: run.view, events: twice, trace: run.trace });
  assert.equal(metrics.dealt, 200);
  assert.equal(metrics.attacks, 7);
  const recap = recapBattle(run.view, twice);
  assert.equal(recap.dealt, 200);
});

test("recapBattle 原有行为不变（main.ts 还在用）", () => {
  const route = ROUTES.find((row) => row.id === "pair-spear");
  const run = replayed(route);
  const report = recapBattle(run.view, run.events);
  assert.deepEqual(Object.keys(report).sort(), [
    "dealt", "dodges", "equips", "hurts", "lines", "noHit", "parries", "seconds", "taken",
  ]);
  assert.equal(report.dealt, 200);
  assert.equal(report.taken, 0);
  assert.equal(report.hurts, 0);
  assert.equal(report.noHit, true);
  // 秒数由合约里的 TICKS_PER_SECOND 决定，不写死 60：#78 把 tick 率改成 30 之后这里得跟着走。
  assert.equal(report.seconds, run.view.tick / TICKS_PER_SECOND);
  assert.equal(new Set(report.lines.map((line) => line.id)).size, report.lines.length);
  for (const line of report.lines)
    assert(run.events.some((event) => event.id === line.id), "复盘文字指回了不存在的事件");
});

// ---------------------------------------------------------------- 结果

console.log("");
if (failures.length > 0) {
  console.log(`FAILED ${failures.length} / ${passed + failures.length}`);
  for (const failure of failures) console.log(" - " + failure.name);
  process.exitCode = 1;
} else {
  console.log(`OK ${passed} checks`);
  process.exitCode = 0;
}
