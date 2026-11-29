import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { combatEngine as engine, findAnchor } from "../../src/engine/index.ts";
import { clearWalk } from "../../src/engine/yard.ts";
import { threatDamage, tuning } from "../../src/engine/weapons.ts";

// A 的回放台：与 scripts/replay-v2.mjs 相同的稀疏输入语义，跑真引擎而不是练习替身。
const scenarios = JSON.parse(
  readFileSync(new URL("../../fixtures/v2/scenarios.json", import.meta.url), "utf8"),
);
const loadout = ["sword", "spear", "whip", "bow"];

function replay({ setup, duelStart, inputs, decisions = [], throughTick }) {
  let state = engine.start({ ...setup, duelStart });
  const frames = [];
  const events = [];
  let frame = inputs[0];
  for (let tick = 0; tick <= throughTick; tick++) {
    const next = inputs.find((item) => item.tick === tick);
    frame = { ...(next ?? frame), tick, edges: next?.edges ?? [] };
    const rows = decisions.filter((row) => row.tick === tick).map((row) => row.decision);
    const result = engine.step(state, frame, rows);
    state = result.state;
    events.push(...result.events);
    frames.push(engine.view(state).player.position);
  }
  return { state, events, frames, view: engine.view(state) };
}

function matches(event, pattern, events) {
  return Object.entries(pattern).every(([key, value]) =>
    key === "attackStartTick"
      ? events.some(
          (start) =>
            start.kind === "attackStart" &&
            start.actorId === event.actorId &&
            start.tick === value &&
            start.attackId === event.attackId,
        )
      : event[key] === value,
  );
}

function checkRoute(id, run, drill) {
  const { events, frames } = run;
  let cursor = -1;
  for (const pattern of drill.expectEvents) {
    cursor = events.findIndex((event, index) => index > cursor && matches(event, pattern, events));
    assert.notEqual(cursor, -1, id + " 缺少 " + JSON.stringify(pattern));
  }
  for (const pattern of drill.absentEvents)
    assert.ok(!events.some((event) => matches(event, pattern, events)), id + " 多出 " + JSON.stringify(pattern));
  if (drill.motion)
    for (let tick = drill.motion.fromTick + 1; tick <= drill.motion.toTick; tick++)
      for (const axis of ["x", "z"])
        assert.equal(
          Math.sign(frames[tick][axis] - frames[tick - 1][axis]),
          drill.motion.deltaSign[axis],
          id + " " + axis + "@" + tick,
        );
  assert.equal(new Set(events.map((event) => event.id)).size, events.length, id + " 事件 ID 重复");
  const hits = events.filter((event) => event.kind === "hit");
  console.log(
    `${id} PASS  ${frames.length} 步 / ${events.length} 事件 / ${hits.length} 命中 / ` +
      `终点 (${frames.at(-1).x.toFixed(2)}, ${frames.at(-1).z.toFixed(2)}) / ` +
      `血量 player ${run.view.player.hp} guard ${run.view.enemies[0].hp}`,
  );
}

for (const drill of scenarios.cases) {
  const setup = { ...scenarios.setup, weapons: loadout };
  const first = replay({ setup, duelStart: drill.duelStart, inputs: drill.inputs, decisions: drill.decisions, throughTick: drill.throughTick });
  const second = replay({ setup, duelStart: drill.duelStart, inputs: drill.inputs, decisions: drill.decisions, throughTick: drill.throughTick });
  assert.deepEqual(second, first, drill.id + " 二次回放不一致");
  checkRoute(drill.id, first, drill);
}

const base = { ...scenarios.setup, weapons: loadout };
const guardAt = (x, z) => ({ position: { x, z }, yaw: Math.PI });
const thrustAt = (impactAt, id = "g1") => ({
  tick: Math.max(0, impactAt - 24),
  decision: {
    kind: "telegraph",
    intent: {
      id,
      actorId: "guard",
      targetId: "player",
      kind: "thrust",
      aimYaw: Math.PI,
      startsAt: Math.max(0, impactAt - 24),
      aimLocksAt: Math.max(0, impactAt - 24),
      impactAt,
      interruptibleUntil: impactAt - 6,
    },
  },
});

// 剑短枪长：2.1 米出剑打空，枪内圈（0.9 米）直刺同样无效。
{
  const far = replay({
    setup: base,
    duelStart: { player: { position: { x: 0, z: 0 }, yaw: 0 }, guard: guardAt(0, 2.1), selectedWeapon: "sword" },
    inputs: [{ tick: 0, move: { x: 0, z: 0 }, aimYaw: 0, edges: [{ kind: "attack" }] }],
    throughTick: 12,
  });
  assert.ok(far.events.some((event) => event.kind === "miss" && event.actorId === "player"), "2.1 米出剑应打空");
  const close = replay({
    setup: base,
    duelStart: { player: { position: { x: 0, z: 0 }, yaw: 0 }, guard: guardAt(0, 0.9), selectedWeapon: "spear" },
    inputs: [{ tick: 0, move: { x: 0, z: 0 }, aimYaw: 0, edges: [{ kind: "attack" }] }],
    throughTick: 20,
  });
  assert.ok(!close.events.some((event) => event.kind === "hit" && event.actorId === "player"), "0.9 米枪刺应落在内圈");
  assert.equal(close.view.enemies[0].hp, 100, "内圈枪刺不应扣血");
  console.log("reach PASS  剑 2.1m=打空，枪 0.9m=内圈无效（guard hp " + close.view.enemies[0].hp + "）");
}

// 误按与动作重叠：每步连按攻击，同一个 attackId 对同一目标只结算一次。
{
  const inputs = [];
  for (let tick = 0; tick <= 90; tick++)
    inputs.push({ tick, move: { x: 0, z: 0 }, aimYaw: 0, edges: [{ kind: "attack" }] });
  const spam = replay({
    setup: base,
    duelStart: { player: { position: { x: 0, z: 0 }, yaw: 0 }, guard: guardAt(0, 0.9), selectedWeapon: "sword" },
    inputs,
    throughTick: 90,
  });
  const starts = spam.events.filter((event) => event.kind === "attackStart");
  const hits = spam.events.filter((event) => event.kind === "hit" && event.actorId === "player");
  const perAttack = new Map();
  for (const hit of hits) perAttack.set(hit.attackId, (perAttack.get(hit.attackId) ?? 0) + 1);
  for (const [attackId, count] of perAttack) assert.equal(count, 1, attackId + " 重复结算");
  assert.ok(new Set(hits.map((hit) => hit.attackId)).size === hits.length, "命中重复读取同一招");
  assert.ok(starts.length >= 3 && starts.length < 90, "连按应被收招窗口节流");
  console.log(
    `spam PASS  90 步连按 = ${starts.length} 次起手 / ${hits.length} 次命中 / 每招最多 1 次`,
  );
}

// 贴墙斜走：法向归零，切向照常推进。
{
  const inputs = [];
  for (let tick = 0; tick <= 12; tick++)
    inputs.push({ tick, move: { x: -0.70710678, z: -0.70710678 }, aimYaw: 0, edges: [] });
  const slide = replay({
    setup: base,
    duelStart: { player: { position: { x: -3.2, z: 1.6 }, yaw: 0 }, guard: guardAt(0, 4.4), selectedWeapon: "sword" },
    inputs,
    throughTick: 12,
  });
  const frames = slide.frames;
  let blocked = false;
  for (let tick = 1; tick < frames.length; tick++) {
    if (frames[tick].x === frames[tick - 1].x && frames[tick].z < frames[tick - 1].z) blocked = true;
  }
  assert.ok(blocked, "贴墙时应保留切向位移");
  console.log(
    `wall-slide PASS  法向停住后仍向 -Z 推进 ${(frames[0].z - frames.at(-1).z).toFixed(2)} 米`,
  );
}

// 闪步靠真实位移离开刺线，并给出 dodge 事件而不是 miss。
{
  const inputs = [
    { tick: 0, move: { x: 0, z: 0 }, aimYaw: 0, edges: [] },
    ...Array.from({ length: 12 }, (_, index) => ({
      tick: 18 + index,
      move: { x: 1, z: 0 },
      aimYaw: 0,
      edges: index === 0 ? [{ kind: "dodge" }] : [],
    })),
  ];
  const dodged = replay({
    setup: base,
    duelStart: { player: { position: { x: 0, z: 0 }, yaw: 0 }, guard: guardAt(0, 2.1), selectedWeapon: "sword" },
    inputs,
    decisions: [thrustAt(24)],
    throughTick: 30,
  });
  assert.ok(!dodged.events.some((event) => event.kind === "hit" && event.targetId === "player"), "闪步后不该中招");
  assert.ok(dodged.events.some((event) => event.kind === "dodge"), "应报 dodge");
  assert.equal(dodged.view.player.hp, 100, "闪步后血量不变");
  console.log(
    `dodge PASS  侧移 ${(dodged.frames[30].x - dodged.frames[17].x).toFixed(2)} 米躲开 24 步刺击，hp ${dodged.view.player.hp}`,
  );
}

// 鞭的扇面：一次出招命中两名刀兵，各自一次。
{
  const whip = replay({
    setup: { ...scenarios.setup, encounterId: "four", weapons: loadout },
    inputs: [
      {
        tick: 0,
        move: { x: 0, z: 0 },
        aimYaw: 0,
        edges: [
          { kind: "equip", weapon: "whip" },
          { kind: "attack" },
        ],
      },
    ],
    throughTick: 20,
  });
  const hits = whip.events.filter((event) => event.kind === "hit");
  const ids = hits.map((hit) => hit.attackId);
  assert.equal(hits.length, 2, "鞭应命中两名刀兵");
  assert.deepEqual([...new Set(hits.map((hit) => hit.targetId))].sort(), ["bandit-a", "bandit-b"]);
  assert.equal(new Set(ids).size, 1, "同一招");
  console.log(
    `whip PASS  一次扇面命中 ${hits.map((hit) => hit.targetId + " -" + hit.damage).join(" / ")}`,
  );
}

// 弓：柱子挡箭，同一位置移开柱子即可命中。
{
  const shot = (guardX) =>
    replay({
      setup: base,
      duelStart: {
        player: { position: { x: 2, z: 0.5 }, yaw: 0 },
        guard: guardAt(guardX, 5.0),
        selectedWeapon: "bow",
      },
      inputs: [{ tick: 0, move: { x: 0, z: 0 }, aimYaw: Math.atan2(guardX - 2, 4.5), edges: [{ kind: "attack" }] }],
      throughTick: 42,
    });
  const blocked = shot(2);
  const open = shot(4.4);
  assert.ok(!blocked.events.some((event) => event.kind === "hit"), "柱子后面的目标不该中箭");
  assert.ok(open.events.some((event) => event.kind === "hit"), "移开柱子应命中");
  assert(open.events.find((event) => event.kind === "hit").tick > 18, "箭要飞到目标后才命中");
  console.log(
    `bow PASS  柱子后 guard hp ${blocked.view.enemies[0].hp} / 空档 guard hp ${open.view.enemies[0].hp}`,
  );
}

// 玩家被击倒与胜利都只结算一次 end。
{
  const loss = replay({
    setup: base,
    duelStart: { player: { position: { x: 0, z: 0 }, yaw: 0 }, guard: guardAt(0, 2.1), selectedWeapon: "sword" },
    inputs: [{ tick: 0, move: { x: 0, z: 0 }, aimYaw: 0, edges: [] }],
    decisions: [20, 80, 140].map((impactAt, index) => thrustAt(impactAt, "g" + index)),
    throughTick: 200,
  });
  const ends = loss.events.filter((event) => event.kind === "end");
  assert.equal(ends.length, 1, "只结算一次胜负");
  assert.equal(ends[0].outcome, "loss");
  console.log(`outcome PASS  玩家 hp ${loss.view.player.hp}，end=${ends[0].outcome}，共 ${ends.length} 条`);
}

// 过期提案：冲击步已经过去的旧意图不进预告，也不占冷却。
{
  const stale = {
    tick: 20,
    decision: {
      kind: "telegraph",
      intent: {
        id: "stale",
        actorId: "guard",
        targetId: "player",
        kind: "thrust",
        aimYaw: Math.PI,
        startsAt: 20,
        aimLocksAt: 20,
        impactAt: 10,
        interruptibleUntil: 4,
      },
    },
  };
  const fresh = {
    tick: 21,
    decision: {
      kind: "telegraph",
      intent: {
        id: "fresh",
        actorId: "guard",
        targetId: "player",
        kind: "thrust",
        aimYaw: Math.PI,
        startsAt: 21,
        aimLocksAt: 21,
        impactAt: 45,
        interruptibleUntil: 39,
      },
    },
  };
  const run = replay({
    setup: base,
    duelStart: { player: { position: { x: 0, z: 0 }, yaw: 0 }, guard: guardAt(0, 2.1), selectedWeapon: "sword" },
    inputs: [{ tick: 0, move: { x: 0, z: 0 }, aimYaw: 0, edges: [] }],
    decisions: [stale, fresh],
    throughTick: 47,
  });
  const intents = run.events.filter((event) => event.kind === "intent");
  assert.deepEqual(intents.map((event) => event.intent.id), ["fresh"], "过期提案不该进预告");
  assert.ok(!run.events.some((event) => event.attackId === "stale"), "过期提案不该结算");
  assert.ok(run.events.some((event) => event.attackId === "fresh" && event.kind === "hit"), "冷却未被旧提案占用");
  console.log("stale-intent PASS  过期提案被丢弃，同一步后仍可正常起刺");
}

// 重复攻击 ID：两次提案同 ID 只能结算一次。
{
  const twin = (at, impactAt) => ({
    tick: at,
    decision: {
      kind: "telegraph",
      intent: {
        id: "dup",
        actorId: "guard",
        targetId: "player",
        kind: "thrust",
        aimYaw: Math.PI,
        startsAt: at,
        aimLocksAt: at,
        impactAt,
        interruptibleUntil: impactAt - 6,
      },
    },
  });
  const run = replay({
    setup: base,
    duelStart: { player: { position: { x: 0, z: 0 }, yaw: 0 }, guard: guardAt(0, 2.1), selectedWeapon: "sword" },
    inputs: [{ tick: 0, move: { x: 0, z: 0 }, aimYaw: 0, edges: [] }],
    decisions: [twin(0, 30), twin(55, 80)],
    throughTick: 85,
  });
  const hits = run.events.filter((event) => event.attackId === "dup" && event.kind === "hit");
  const announces = run.events.filter((event) => event.kind === "intent" && event.intent.id === "dup");
  assert.equal(hits.length, 1, "同 ID 重复提案只能命中一次");
  assert.equal(announces.length, 1, "同 ID 只预告一次");
  // 断言只关心「扣一次」，伤害值随平衡调整，从常量取，避免硬编码血量。
  assert.equal(
    run.view.player.hp,
    tuning.playerHp - threatDamage.thrust,
    "只扣一次伤害",
  );
  console.log(`dup-id PASS  同 ID 两次提案 = ${announces.length} 次预告 / ${hits.length} 次命中 / hp ${run.view.player.hp}`);
}

// 拨枪只在枪刺真进身时才成立：侧移出枪路时按 F 仍是空刺。
{
  const sideways = replay({
    setup: base,
    duelStart: {
      player: { position: { x: 0.85, z: 2.1 }, yaw: Math.atan2(-0.85, -2.1) },
      guard: { position: { x: 0, z: 0 }, yaw: 0 },
      selectedWeapon: "sword",
    },
    inputs: [
      { tick: 0, move: { x: 0, z: 0 }, aimYaw: Math.atan2(-0.85, -2.1), edges: [] },
      { tick: 20, move: { x: 0, z: 0 }, aimYaw: Math.atan2(-0.85, -2.1), edges: [{ kind: "parry" }] },
    ],
    decisions: [
      {
        tick: 0,
        decision: {
          kind: "telegraph",
          intent: {
            id: "offline",
            actorId: "guard",
            targetId: "player",
            kind: "thrust",
            aimYaw: 0,
            startsAt: 0,
            aimLocksAt: 0,
            impactAt: 24,
            interruptibleUntil: 18,
          },
        },
      },
    ],
    throughTick: 26,
  });
  const kinds = sideways.events.filter((event) => event.attackId === "offline").map((event) => event.kind);
  assert.deepEqual(kinds, ["miss"], "枪刺没进身，不该记 parry");
  assert.equal(sideways.view.player.hp, 100, "空刺不扣血");
  console.log("parry-reach PASS  站到枪路外按 F 记为 miss，hp 100");
}

// 导航点：墙另一侧的点不列为可达，跟随后不会卡在墙边。
{
  const setup = { ...scenarios.setup, weapons: loadout };
  const opening = {
    player: { position: { x: -3, z: 0.6 }, yaw: 0 },
    guard: guardAt(-4.8, 0.6),
    selectedWeapon: "sword",
  };
  let state = engine.start({ ...setup, duelStart: opening });
  const nav = engine.enemyView(state).navigation[0];
  const far = nav.reachableAnchors.find((anchor) => anchor.id === "a0-2");
  assert.equal(far, undefined, "墙另一侧的 a0-2 不该出现在可达列表");
  for (const anchor of nav.reachableAnchors)
    assert.ok(
      Math.abs(anchor.position.x + 3.9) > 0.28 || Math.abs(anchor.position.z - 0.6) > 2.38,
      "可达点不能落在矮墙里：" + JSON.stringify(anchor.position),
    );
  for (let tick = 0; tick <= 120; tick++) {
    const rows = tick === 0 ? [{ kind: "move", actorId: "guard", anchorId: "a0-2" }] : [];
    const result = engine.step(
      state,
      { tick, move: { x: 0, z: 0 }, aimYaw: 0, edges: [] },
      rows,
    );
    state = result.state;
  }
  const guard = engine.view(state).enemies[0];
  assert.deepEqual(guard.position, { x: -4.8, z: 0.6 }, "不可达落点不应让枪手动起来");
  console.log(
    `nav PASS  可达点 ${nav.reachableAnchors.length} 个（不含墙后），120 步后枪手停在 (${guard.position.x}, ${guard.position.z})`,
  );
}

// 重选当前兵器不算换兵器；攻击者死亡后它的未发意图清掉，不再出现在 view 里。
{
  const repeats = replay({
    setup: base,
    duelStart: { player: { position: { x: 0, z: 0 }, yaw: 0 }, guard: guardAt(0, 2.1), selectedWeapon: "sword" },
    inputs: [
      { tick: 0, move: { x: 0, z: 0 }, aimYaw: 0, edges: [{ kind: "equip", weapon: "sword" }] },
      { tick: 2, move: { x: 0, z: 0 }, aimYaw: 0, edges: [{ kind: "equip", weapon: "sword" }] },
    ],
    throughTick: 3,
  });
  assert.equal(repeats.events.filter((event) => event.kind === "equip").length, 0, "重选当前兵器不该记换兵器");

  const inputs = [
    { tick: 0, move: { x: 0, z: 0 }, aimYaw: 0, edges: [{ kind: "attack" }] },
    { tick: 27, move: { x: 0, z: 0 }, aimYaw: 0, edges: [{ kind: "attack" }] },
    { tick: 54, move: { x: 0, z: 0 }, aimYaw: 0, edges: [{ kind: "attack" }] },
    { tick: 81, move: { x: 0, z: 0 }, aimYaw: 0, edges: [{ kind: "attack" }] },
  ];
  const telegraphed = replay({
    setup: base,
    duelStart: { player: { position: { x: 0, z: 0 }, yaw: 0 }, guard: guardAt(0, 0.9), selectedWeapon: "sword" },
    inputs,
    decisions: [thrustAt(140, "late")],
    throughTick: 150,
  });
  assert.equal(telegraphed.view.enemies[0].hp, 0, "四刀应打死枪手");
  assert.deepEqual(telegraphed.view.intents, [], "死亡攻击者的预警应清掉");
  assert.ok(!telegraphed.events.some((event) => event.attackId === "late"), "死亡后不该再结算");
  assert.equal(telegraphed.view.player.hp, 100, "残留意图不该伤人");
  console.log("cleanup PASS  重选当前兵器 0 次换兵器；枪手第 88 步倒下后预警清空");
}

// 提案必须在自己的启动步被消费：第 1 步补交 startsAt=0 的迟到提案不预告、不占冷却。
{
  const staged = (id, startsAt, impactAt) => ({
    tick: 1,
    decision: {
      kind: "telegraph",
      intent: {
        id,
        actorId: "guard",
        targetId: "player",
        kind: "thrust",
        aimYaw: Math.PI,
        startsAt,
        aimLocksAt: startsAt,
        impactAt,
        interruptibleUntil: impactAt - 6,
      },
    },
  });
  const run = (decisions) =>
    replay({
      setup: base,
      duelStart: { player: { position: { x: 0, z: 0 }, yaw: 0 }, guard: guardAt(0, 2.1), selectedWeapon: "sword" },
      inputs: [{ tick: 0, move: { x: 0, z: 0 }, aimYaw: 0, edges: [] }],
      decisions,
      throughTick: 30,
    });
  const withLate = run([staged("late", 0, 24), staged("legal", 1, 25)]);
  const clean = run([staged("legal", 1, 25)]);
  assert.deepEqual(withLate, clean, "迟到提案不该改变预告、发势与冷却");
  assert.deepEqual(
    withLate.events.filter((event) => event.kind === "intent").map((event) => event.intent.id),
    ["legal"],
    "同一步只接受本步启动的提案",
  );
  assert.equal(withLate.view.player.hp, tuning.playerHp - threatDamage.thrust, "同一步的合法提案应正常出招");
  console.log(
    `late-intent PASS  第 1 步的迟到提案被丢弃，同一步 legal 照常预告并命中，hp ${withLate.view.player.hp}`,
  );
}

// 同一条箭矢的 ID 只被接受、结算一次：第 0、50 步同 ID 的 shot 最多一条预告、一次伤害。
{
  const shotAt = (tick) => ({
    tick,
    decision: {
      kind: "telegraph",
      intent: {
        id: "arrowdup",
        actorId: "guard",
        targetId: "player",
        kind: "shot",
        aimYaw: Math.PI,
        startsAt: tick,
        aimLocksAt: tick + 2,
        impactAt: tick + 30,
        interruptibleUntil: null,
      },
    },
  });
  const run = replay({
    setup: base,
    duelStart: { player: { position: { x: 0, z: 0 }, yaw: 0 }, guard: guardAt(0, 5), selectedWeapon: "sword" },
    inputs: [{ tick: 0, move: { x: 0, z: 0 }, aimYaw: 0, edges: [] }],
    decisions: [shotAt(0), shotAt(50)],
    throughTick: 70,
  });
  const announces = run.events.filter((event) => event.kind === "intent" && event.intent.id === "arrowdup");
  const hits = run.events.filter((event) => event.kind === "hit" && event.attackId === "arrowdup");
  assert.equal(announces.length, 1, "同 ID 只预告一次");
  assert.equal(hits.length, 1, "同 ID 只结算一次");
  assert.equal(run.view.player.hp, tuning.playerHp - threatDamage.shot, "只扣一次箭伤");
  console.log(
    `dup-shot PASS  第 0、50 步同箭 ID = ${announces.length} 次预告 / ${hits.length} 次命中 / hp ${run.view.player.hp}`,
  );
}

// 东柱两侧：枪刺被柱子挡住落空；同侧、距离与朝向相当时命中。
{
  const thrust = (guardPosition, playerPosition) =>
    replay({
      setup: base,
      duelStart: { player: { position: playerPosition, yaw: 0 }, guard: { position: guardPosition, yaw: Math.PI }, selectedWeapon: "sword" },
      inputs: [{ tick: 0, move: { x: 0, z: 0 }, aimYaw: 0, edges: [] }],
      decisions: [
        {
          tick: 0,
          decision: {
            kind: "telegraph",
            intent: {
              id: "pillar",
              actorId: "guard",
              targetId: "player",
              kind: "thrust",
              aimYaw: Math.PI,
              startsAt: 0,
              aimLocksAt: 0,
              impactAt: 24,
              interruptibleUntil: 18,
            },
          },
        },
      ],
      throughTick: 26,
    });
  const blocked = thrust({ x: 2, z: 5.2 }, { x: 2, z: 2.6 });
  const open = thrust({ x: 3.2, z: 5.2 }, { x: 3.2, z: 2.6 });
  assert.ok(!blocked.events.some((event) => event.kind === "hit"), "柱两侧的枪刺不该命中");
  assert.equal(blocked.view.player.hp, tuning.playerHp, "柱后不该掉血");
  assert.ok(open.events.some((event) => event.kind === "hit" && event.attackId === "pillar"), "同侧应命中");
  assert.equal(open.view.player.hp, tuning.playerHp - threatDamage.thrust, "同侧只结算一次");
  console.log(`pillar PASS  东柱两侧 hp ${blocked.view.player.hp} / 同侧 hp ${open.view.player.hp}`);
}

// 矮墙边界：向外走合法，穿墙仍拒绝；可达锚点只给墙外侧。
{
  const edge = { x: -4.46, z: 0.6 };
  const outside = { x: -5, z: 0.6 };
  const across = { x: -2.8, z: 0.6 };
  assert.ok(clearWalk(edge, outside), "贴墙边界向外应可走");
  assert.ok(clearWalk(outside, edge), "反向走到边界也应可走");
  assert.ok(!clearWalk(edge, across), "穿墙仍应拒绝");
  const state = engine.start({
    ...base,
    duelStart: { player: { position: edge, yaw: 0 }, guard: guardAt(-4.46, 2.4), selectedWeapon: "sword" },
  });
  const nav = engine.enemyView(state).navigation[0];
  assert.ok(nav.reachableAnchors.some((anchor) => anchor.position.x < edge.x - 0.5), "矮墙边界向外应有可达锚点");
  assert.equal(findAnchor("a2-1", edge)?.id, "a2-1", "墙另一侧的 a2-1 是合法落点");
  assert.ok(nav.reachableAnchors.every((anchor) => anchor.id !== "a2-1"), "墙另一侧的点不该可达");
  console.log(
    `wall-edge PASS  向外可达锚点 ${nav.reachableAnchors.filter((anchor) => anchor.position.x < edge.x - 0.5).length} 个，墙后 a2-1 仍拒绝`,
  );
}

// 四敌：玩家箭杀最后一人时，胜利视图不残留死敌的未发预告，已离弦的箭仍在飞。
{
  const aim = Math.atan2(3.1, 4.4);
  const setup = { ...scenarios.setup, encounterId: "four", weapons: loadout };
  let state = engine.start({
    ...setup,
    duelStart: {
      player: { position: { x: 0, z: 0 }, yaw: aim },
      guard: { position: { x: -1.8, z: 1.5 }, yaw: Math.PI },
      selectedWeapon: "bow",
    },
  });
  state = {
    ...state,
    enemies: state.enemies.map((enemy) => ({ ...enemy, hp: enemy.id === "archer" ? 20 : 0 })),
  };
  const events = [];
  let view = engine.view(state);
  let beforeKill = null;
  for (let tick = 0; tick <= 40; tick++) {
    const rows =
      tick === 0
        ? [
            {
              kind: "telegraph",
              intent: {
                id: "archer-tell",
                actorId: "archer",
                targetId: "player",
                kind: "shot",
                aimYaw: Math.atan2(-3.1, -4.4),
                startsAt: 0,
                aimLocksAt: 24,
                impactAt: 400,
                interruptibleUntil: null,
              },
            },
          ]
        : [];
    const result = engine.step(
      state,
      { tick, move: { x: 0, z: 0 }, aimYaw: aim, edges: tick === 0 ? [{ kind: "attack" }] : [] },
      rows,
    );
    state = result.state;
    events.push(...result.events);
    view = engine.view(state);
    if (tick === 20) beforeKill = view;
  }
  const volley = events.filter(
    (event) => event.kind === "hit" && event.actorId === "player" && event.targetId === "archer",
  );
  assert.equal(volley.length, 1, "玩家箭应击杀最后的弓手");
  assert.ok(beforeKill.intents.some((intent) => intent.id === "archer-tell"), "击杀前弓手仍有未发预告");
  assert.equal(view.outcome, "win", "最后一敌倒下即胜利");
  assert.deepEqual(view.intents, [], "胜利视图不残留死敌的未发预告");
  assert.deepEqual(view.projectiles.map((arrow) => arrow.actorId), ["archer"], "已离弦的箭保留在飞");
  console.log(
    `dead-tell PASS  箭杀最后一人：预告 ${beforeKill.intents.length} 条 → 胜利 ${view.intents.length} 条，在途箭 ${view.projectiles.length} 支`,
  );
}

// 箭在本步触到柱面就落空：离弦当步即 miss，不能滑到下一步再判。
{
  const shot = replay({
    setup: base,
    duelStart: {
      player: { position: { x: 2, z: 3.13 }, yaw: 0 },
      guard: guardAt(2, 5.2),
      selectedWeapon: "bow",
    },
    inputs: [{ tick: 0, move: { x: 0, z: 0 }, aimYaw: 0, edges: [{ kind: "attack" }] }],
    throughTick: 40,
  });
  const start = shot.events.find((event) => event.kind === "attackStart");
  const miss = shot.events.find((event) => event.kind === "miss" && event.attackId === start.attackId);
  assert.equal(miss?.tick, 18, "箭应在离弦当步就撞柱落空");
  assert.equal(shot.view.enemies[0].hp, 100, "柱后目标不该中箭");
  console.log(`arrow-touch PASS  第 ${miss.tick} 步离弦当步撞柱落空，guard hp ${shot.view.enemies[0].hp}`);
}

// 同号箭在离弦前被鞭打断后不能再提：第 0 步预告、第 10 步打断、第 40 步同 ID 再提应被拒。
{
  const shotTell = (tick, aimLocksAt, impactAt, interruptibleUntil) => ({
    tick,
    decision: {
      kind: "telegraph",
      intent: {
        id: "pw",
        actorId: "guard",
        targetId: "player",
        kind: "shot",
        aimYaw: Math.PI,
        startsAt: tick,
        aimLocksAt,
        impactAt,
        interruptibleUntil,
      },
    },
  });
  const run = replay({
    setup: base,
    duelStart: { player: { position: { x: 0, z: 0 }, yaw: 0 }, guard: guardAt(0, 2.1), selectedWeapon: "whip" },
    inputs: [{ tick: 0, move: { x: 0, z: 0 }, aimYaw: 0, edges: [{ kind: "attack" }] }],
    decisions: [shotTell(0, 20, 40, 15), shotTell(40, 42, 60, null)],
    throughTick: 70,
  });
  assert.ok(run.events.some((event) => event.kind === "interrupt" && event.attackId === "pw"), "鞭应打断蓄力");
  const announces = run.events.filter((event) => event.kind === "intent" && event.intent.id === "pw");
  assert.equal(announces.length, 1, "被打断的箭 ID 不能再被受理");
  assert.ok(!run.events.some((event) => event.kind === "hit" && event.attackId === "pw"), "同号箭不得再命中");
  assert.equal(run.view.player.hp, 100, "玩家不该掉血");
  console.log(`shot-interrupt PASS  第 10 步鞭打断后同号箭不再受理，hp ${run.view.player.hp}`);
}

console.log("engine replay: all routes PASS");
