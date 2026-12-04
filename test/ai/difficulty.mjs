import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { difficultyTiers } from "../../src/ai/difficulty.ts";
import { createOpponents, preferredDistance } from "../../src/ai/opponents.ts";
import { gap, yawTo } from "../../src/engine/geometry.ts";
import { arrowSpeed } from "../../src/engine/projectiles.ts";
import { combatEngine as engine } from "../../src/engine/sim.ts";

// #50 / #65 的验证：显式难度参数层。
// 关键是把"标准档零差值"做成真正的对照：下面内联一份 #50 改造前的决策逻辑当基线，
// 而不是拿同一个实现的默认参数跟自己的显式参数比（那是同义反复）。

const encounters = JSON.parse(
  readFileSync(new URL("../../fixtures/v2/encounters.json", import.meta.url), "utf8"),
);
const difficultyRoutes = JSON.parse(
  readFileSync(new URL("../../fixtures/v2/difficulty.json", import.meta.url), "utf8"),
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

// ---------------------------------------------------------------- 改造前基线

// 这段是 #50 合入之前 src/ai/opponents.ts 的决策逻辑，照抄一份放在测试里当对照。
// 常量写死、不 import 被测实现，改坏实现时基线不会跟着变。
const legacyAttacks = {
  thrust: { near: 1.1, far: 2.95, preferred: 2.2, windup: 32, lockLead: 10 },
  sweep: { near: 0, far: 2.5, preferred: 1.4, windup: 23, lockLead: 12 },
  shot: { near: 3.5, far: 9, preferred: 4.4, windup: 42, lockLead: 14 },
};

function legacyOpponents(firstGuardAttack = "thrust") {
  const nextGuardAttack = new Map();
  return ({ battle, navigation }) => {
    const { player, tick } = battle;
    const decisions = [];
    const claimedImpacts = battle.intents.map((intent) => intent.impactAt);
    const busy = new Set(battle.intents.map((intent) => intent.actorId));

    for (const lane of [...navigation].sort((a, b) => a.nextAttackAt - b.nextAttackAt)) {
      const enemy = battle.enemies.find((actor) => actor.id === lane.actorId);
      if (!enemy || enemy.hp <= 0 || busy.has(enemy.id) || tick < lane.nextAttackAt) continue;

      const kind = enemy.archetype === "spear-guard"
        ? nextGuardAttack.get(enemy.id) ?? firstGuardAttack
        : enemy.archetype === "archer" ? "shot" : "sweep";
      const attack = legacyAttacks[kind];
      const range = gap(enemy.position, player.position);
      if (lane.seesPlayer && range >= attack.near && range <= attack.far) {
        const lockLead = kind === "shot" ? Math.ceil(range / arrowSpeed) : attack.lockLead;
        const impactAt = tick + attack.windup;
        if (claimedImpacts.some((other) => Math.abs(other - impactAt) < 15)) continue;
        const intent = {
          id: enemy.id + "-" + tick,
          actorId: enemy.id,
          targetId: player.id,
          kind,
          startsAt: tick,
          aimYaw: yawTo(enemy.position, player.position),
          aimLocksAt: impactAt - lockLead,
          impactAt,
          interruptibleUntil: impactAt - lockLead,
        };
        claimedImpacts.push(impactAt);
        decisions.push({ kind: "telegraph", intent });
        if (enemy.archetype === "spear-guard") {
          nextGuardAttack.set(enemy.id, kind === "thrust" ? "sweep" : "thrust");
        }
        continue;
      }

      let best = Infinity;
      let anchorId;
      for (const anchor of lane.reachableAnchors) {
        const crowded = battle.enemies.some((other) =>
          other.id !== enemy.id && other.hp > 0 && gap(other.position, anchor.position) < 0.8,
        );
        const score = Math.abs(gap(anchor.position, player.position) - attack.preferred) * 2
          + gap(anchor.position, enemy.position) * 0.4
          + (anchor.seesPlayer ? 0 : 6)
          + (crowded ? 3 : 0);
        if (score < best) {
          best = score;
          anchorId = anchor.id;
        }
      }
      if (anchorId) decisions.push({ kind: "move", actorId: enemy.id, anchorId });
    }
    return decisions;
  };
}

// ---------------------------------------------------------------- 回放工具

function replay(route, decide) {
  let state = engine.start(route.setup);
  const frames = new Map(route.inputs.map((frame) => [frame.tick, frame]));
  let frame = frames.get(0);
  const events = [];
  const decisions = [];
  for (let tick = 0; tick <= route.throughTick; tick++) {
    const fresh = frames.get(tick);
    frame = { ...(fresh ?? frame), tick, edges: fresh?.edges ?? [] };
    const proposals = decide(engine.enemyView(state));
    decisions.push({ tick, rows: proposals });
    const next = engine.step(state, frame, proposals);
    state = next.state;
    events.push(...next.events);
  }
  return { view: engine.view(state), events, decisions };
}

const standstill = difficultyRoutes.find((row) => row.id === "duel-standstill");
assert(standstill, "缺少 fixture：duel-standstill");

// 基线：三条群战回放的结束步，与 #28 记录一致。
// #79 两翼放宽到 18 米后 four-sword-spear 的 throughTick 重出为 363（跑满 364 步）。
const baselineTicks = { "pair-spear": 348, "four-sword-spear": 364, "four-bow-whip": 625 };
// 鞭伤害 18→26 后这条路线 283 步挨 guard-251 一记 52；AI 决策与事件流仍逐 tick 与改造前一致。
const baselineHp = { "four-bow-whip": 48 };

// ---------------------------------------------------------------- 零差值

test("标准档与改造前的决策逻辑逐 tick 一致（三条群战 + 站桩）", () => {
  for (const row of [...encounters, standstill]) {
    const before = replay(row, legacyOpponents());
    const after = replay(row, createOpponents(undefined, "standard"));
    assert.deepEqual(
      after.decisions.map((row) => row.rows),
      before.decisions.map((row) => row.rows),
      row.id + " 决策序列变了",
    );
    assert.deepEqual(after.events, before.events, row.id + " 事件流变了");
    if (baselineTicks[row.id]) {
      assert.equal(after.view.tick, baselineTicks[row.id], row.id + " 结束步变了");
      assert.equal(after.view.outcome, "win");
      assert.equal(after.view.player.hp, baselineHp[row.id] ?? after.view.player.maxHp,
        row.id + " 剩余血量变了");
    }
  }
});

test("标准档的意图时间戳全是整数步", () => {
  for (const row of [...encounters, standstill]) {
    const run = replay(row, createOpponents(undefined, "standard"));
    for (const event of run.events) {
      if (event.kind !== "intent") continue;
      for (const field of ["startsAt", "aimLocksAt", "impactAt"]) {
        assert(
          Number.isInteger(event.intent[field]),
          `${row.id} 第 ${event.tick} 步的 ${field} = ${event.intent[field]}，不是整数`,
        );
      }
    }
  }
});

// ---------------------------------------------------------------- 档位参数

test("standOff 直接抬高站位偏好，且不会被圈位掩盖", () => {
  // 只看锚点选择是不够的：圈位只有 1.4/2.2/3.0/4.4/5.6 这几档，
  // standOff 改成 0 或 9 都可能仍挑中同一个圈，所以这里直接盯参数本身。
  assert.equal(preferredDistance("sweep", difficultyTiers.standard), 1.4);
  assert.equal(preferredDistance("sweep", difficultyTiers.intro), 1.9);
  assert.equal(preferredDistance("thrust", difficultyTiers.standard), 2.2);
  assert.equal(preferredDistance("thrust", difficultyTiers.intro), 2.7);
  assert.equal(preferredDistance("shot", difficultyTiers.standard), 4.4);
  assert.equal(preferredDistance("shot", difficultyTiers.intro), 4.9);
});

test("入门档可切换：同一份输入，标准档与入门档读数不同", () => {
  const endTick = (run) => run.events.find((event) => event.kind === "end")?.tick ?? Infinity;
  const standard = replay(standstill, createOpponents(undefined, "standard"));
  const intro = replay(standstill, createOpponents(undefined, "intro"));
  assert.equal(standard.view.outcome, "loss");
  assert.equal(intro.view.outcome, "loss");
  assert.notDeepEqual(intro.events, standard.events, "两档事件流一样，等于没切换");
  assert(
    endTick(intro) > endTick(standard),
    `入门档反而更早结束：${endTick(intro)} ≤ ${endTick(standard)}`,
  );
});

test("入门档预警更长、锁向更早", () => {
  const firstIntent = (run) => run.events.find((event) => event.kind === "intent");
  const standard = firstIntent(replay(standstill, createOpponents(undefined, "standard")));
  const intro = firstIntent(replay(standstill, createOpponents(undefined, "intro")));
  const span = (event) => event.intent.impactAt - event.tick;
  assert.equal(span(standard), Math.round(32 * difficultyTiers.standard.windupScale));
  assert.equal(span(intro), Math.round(32 * difficultyTiers.intro.windupScale));
  assert(span(intro) > span(standard));
  const lockLead = (event) => event.intent.impactAt - event.intent.aimLocksAt;
  assert(lockLead(intro) > lockLead(standard), "入门档没有更早锁定");
});

test("入门档是确定的：跑两次逐事件相同", () => {
  const once = replay(standstill, createOpponents(undefined, "intro"));
  const twice = replay(standstill, createOpponents(undefined, "intro"));
  assert.deepEqual(twice.events, once.events);
  assert.deepEqual(twice.view, once.view);
});

test("难度也作用在非枪手原型上", () => {
  const route = encounters.find((row) => row.id === "pair-spear");
  const standard = replay(route, createOpponents(undefined, "standard"));
  const intro = replay(route, createOpponents(undefined, "intro"));
  assert.notDeepEqual(intro.events, standard.events, "弓手/刀兵没有吃到难度参数");
});

// ---------------------------------------------------------------- 实例复用

test("同一个 decide 实例跑第二局时，第 0 步不会因为上一局的间隔而哑火", () => {
  const fresh = replay(standstill, createOpponents(undefined, "intro"));
  const reused = createOpponents(undefined, "intro");
  replay(standstill, reused);
  const second = replay(standstill, reused);
  assert.deepEqual(
    second.decisions[0].rows,
    fresh.decisions[0].rows,
    "复用实例的第二局第 0 步决策与全新实例不同",
  );
  assert.deepEqual(second.events, fresh.events, "复用实例的第二局事件流与全新实例不同");
});

console.log("");
if (failures.length > 0) {
  console.log(`FAILED ${failures.length} / ${passed + failures.length}`);
  for (const failure of failures) console.log(" - " + failure.name);
  process.exitCode = 1;
} else {
  console.log(`OK ${passed} checks`);
  process.exitCode = 0;
}
