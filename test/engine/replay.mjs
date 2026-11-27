import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { combatEngine as engine } from "../../src/engine/index.ts";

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

console.log("engine replay: all routes PASS");
