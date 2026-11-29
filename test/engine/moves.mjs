import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { combatEngine as engine } from "../../src/engine/index.ts";
import { moves } from "../../src/engine/moves.ts";
import { stationaryThrust } from "../../src/engine/weapons.ts";

// #33 四式原型回放：剑两式（近身快斩 / 横斩）、枪两式（快刺 / 远刺）。
// 与 test/engine/replay.mjs 分开跑，招式只通过 EncounterSetup.moves 选择，
// 不改输入边与既有兵器表，正式接线留给 #23。
const scenarios = JSON.parse(
  readFileSync(new URL("../../fixtures/v2/scenarios.json", import.meta.url), "utf8"),
);
const loadout = ["sword", "spear", "whip", "bow"];
const base = { ...scenarios.setup, weapons: loadout };

function replay({ moveMap = {}, player, guard, inputs, decisions = [], throughTick, selectedWeapon }) {
  let state = engine.start({
    ...base,
    moves: moveMap,
    duelStart: { player, guard, selectedWeapon },
  });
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
    frames.push({
      player: engine.view(state).player.position,
      guard: engine.view(state).enemies[0].position,
    });
  }
  return { state, events, frames, view: engine.view(state) };
}

const at = (x, z) => ({ position: { x, z }, yaw: Math.PI });
const origin = { position: { x: 0, z: 0 }, yaw: 0 };
const attackOnce = (tick, aimYaw = 0, edges = []) => ({
  tick,
  move: { x: 0, z: 0 },
  aimYaw,
  edges: [{ kind: "attack" }, ...edges],
});
const spam = (throughTick, aimYaw = 0) =>
  Array.from({ length: throughTick + 1 }, (_, tick) => attackOnce(tick, aimYaw));
const playerHits = (run) => run.events.filter((event) => event.kind === "hit" && event.actorId === "player");
const playerMisses = (run) =>
  run.events.filter((event) => event.kind === "miss" && event.actorId === "player");
const startsOf = (run) => run.events.filter((event) => event.kind === "attackStart");

const total = (move) => move.windup + move.active + move.recovery;
const arrow = { "right-to-left": "右→左", "left-to-right": "左→右", straight: "直线" };

// 先打印四式参数，作为 PR 正文动作标记表的机读来源。
console.log("四式原型参数");
for (const move of Object.values(moves)) {
  console.log(
    `${move.id.padEnd(12)} ${move.name}  起手 ${move.windup} / 有效 ${move.active} / 收招 ${move.recovery} / 总 ${total(move)} 步` +
      `  内圈 ${move.min.toFixed(2)}–${move.max.toFixed(2)} m  覆盖角 ±${move.halfAngle} rad` +
      `  伤害 ${move.damage}  扫掠 ${arrow[move.sweep]}`,
  );
}

// 1) 四式各自的合适距离命中、接触步与收招步；再各补一个明确落空。
{
  const suitable = { "sword-quick": 0.9, "sword-wide": 1.6, "spear-quick": 2.2, "spear-far": 3.3 };
  const whiff = { "sword-quick": 2.0, "sword-wide": 2.4, "spear-quick": 0.6, "spear-far": 1.0 };
  for (const move of Object.values(moves)) {
    const distance = suitable[move.id];
    const hitRun = replay({
      moveMap: { [move.weapon]: move.id },
      player: origin,
      guard: at(0, distance),
      inputs: spam(total(move) + move.windup + 2),
      throughTick: total(move) + move.windup + 2,
      selectedWeapon: move.weapon,
    });
    const starts = startsOf(hitRun).filter((event) => event.actorId === "player");
    assert.deepEqual(
      starts.map((event) => event.tick),
      [0, total(move)],
      move.id + " 固定步起手应为 0 与 " + total(move),
    );
    assert.ok(starts.every((event) => event.moveId === move.id), move.id + " 起手要带招式 ID");
    const hits = playerHits(hitRun);
    assert.equal(hits[0].tick, move.windup, move.id + " 接触步应等于起手步");
    assert.equal(hits[0].damage, move.damage, move.id + " 伤害应与表一致");
    // 这套输入是原地连刺：#68 之后，直刺的第二刺按「原地刺」结算（×0.6），横扫不受影响。
    const expected = hits.map((_, index) =>
      index > 0 && move.kind === "thrust"
        ? Math.round(move.damage * stationaryThrust.scale)
        : move.damage,
    );
    assert.deepEqual(hits.map((hit) => hit.damage), expected, move.id + " 每刺伤害应可核");
    assert.equal(
      hitRun.view.enemies[0].hp,
      100 - expected.reduce((sum, damage) => sum + damage, 0),
      move.id + " 两招扣血应可核",
    );

    const missRun = replay({
      moveMap: { [move.weapon]: move.id },
      player: origin,
      guard: at(0, whiff[move.id]),
      inputs: [attackOnce(0)],
      throughTick: move.windup + move.active + 1,
      selectedWeapon: move.weapon,
    });
    assert.equal(playerHits(missRun).length, 0, move.id + " 不该命中");
    assert.ok(playerMisses(missRun).length > 0, move.id + " 应报落空");
    assert.equal(missRun.view.enemies[0].hp, 100, move.id + " 落空不掉血");

    console.log(
      `timing PASS ${move.id} 起手 ${starts[0].tick} / 接触 ${hits[0].tick} / 收招 ${total(move)} / ` +
        `下一招起手 @${starts[1].tick} / 命中 ${move.damage} / ${distance}m 打中、${whiff[move.id]}m 落空`,
    );
  }
}

// 2) 剑近身、枪距离优势：同一站距换兵器，结果与内外圈一致。
{
  const nearSword = replay({
    moveMap: { sword: "sword-quick", spear: "spear-far" },
    player: origin,
    guard: at(0, 0.9),
    inputs: [attackOnce(0)],
    throughTick: 8,
    selectedWeapon: "sword",
  });
  const nearSpear = replay({
    moveMap: { sword: "sword-quick", spear: "spear-far" },
    player: origin,
    guard: at(0, 0.9),
    inputs: [attackOnce(0)],
    throughTick: 18,
    selectedWeapon: "spear",
  });
  assert.equal(playerHits(nearSword).length, 1, "0.9 米快斩应命中");
  assert.equal(playerHits(nearSpear).length, 0, "0.9 米远刺应落在内圈外");
  assert.equal(nearSpear.view.enemies[0].hp, 100, "内圈远刺不掉血");

  const farSpear = replay({
    moveMap: { sword: "sword-wide", spear: "spear-far" },
    player: origin,
    guard: at(0, 3.3),
    inputs: [attackOnce(0)],
    throughTick: 18,
    selectedWeapon: "spear",
  });
  const farSword = replay({
    moveMap: { sword: "sword-wide", spear: "spear-far" },
    player: origin,
    guard: at(0, 3.3),
    inputs: [attackOnce(0)],
    throughTick: 14,
    selectedWeapon: "sword",
  });
  assert.equal(playerHits(farSpear).length, 1, "3.3 米远刺应命中");
  assert.equal(playerHits(farSpear)[0].damage, moves["spear-far"].damage, "远刺伤害");
  assert.equal(playerHits(farSword).length, 0, "3.3 米横斩应落空");

  console.log(
    `reach PASS  0.9m 快斩 -${playerHits(nearSword)[0].damage} / 远刺落空；3.3m 远刺 -${playerHits(farSpear)[0].damage} / 横斩落空`,
  );
}

// 3) 相同站位、相同输入，只换招式：剑偏侧 1 米，快斩角度不够，横斩够。
{
  const guard = at(0.717, 0.697);
  const quick = replay({
    moveMap: { sword: "sword-quick" },
    player: origin,
    guard,
    inputs: [attackOnce(0)],
    throughTick: 8,
    selectedWeapon: "sword",
  });
  const wide = replay({
    moveMap: { sword: "sword-wide" },
    player: origin,
    guard,
    inputs: [attackOnce(0)],
    throughTick: 15,
    selectedWeapon: "sword",
  });
  assert.equal(playerHits(quick).length, 0, "快斩覆盖角 0.55 不该够到 0.8 rad");
  assert.equal(playerHits(wide).length, 1, "横斩覆盖角 1.05 应命中");
  console.log(
    `swap-angle PASS  同站位 1.0m / 0.8 rad：快斩 0 命中，横斩 -${playerHits(wide)[0].damage}`,
  );
}

// 4) 相同站位、相同输入，只换招式：3.3 米快刺够不着，远刺够。
{
  const quick = replay({
    moveMap: { spear: "spear-quick" },
    player: origin,
    guard: at(0, 3.3),
    inputs: [attackOnce(0)],
    throughTick: 12,
    selectedWeapon: "spear",
  });
  const far = replay({
    moveMap: { spear: "spear-far" },
    player: origin,
    guard: at(0, 3.3),
    inputs: [attackOnce(0)],
    throughTick: 18,
    selectedWeapon: "spear",
  });
  assert.equal(playerHits(quick).length, 0, "3.3 米快刺应在 2.5 米外圈落空");
  assert.equal(playerHits(far).length, 1, "3.3 米远刺应命中");
  console.log(
    `swap-reach PASS  同站位 3.3m：快刺 0 命中，远刺 -${playerHits(far)[0].damage}`,
  );
}

// 5) 敌人横移躲直刺：起手越长越吃亏，快刺在横移前就到点。
{
  const walkAside = {
    tick: 0,
    decision: { kind: "move", actorId: "guard", anchorId: "a1-2" },
  };
  const quick = replay({
    moveMap: { spear: "spear-quick" },
    player: origin,
    guard: at(0, 2.2),
    inputs: [attackOnce(0)],
    decisions: [walkAside],
    throughTick: 20,
    selectedWeapon: "spear",
  });
  const far = replay({
    moveMap: { spear: "spear-far" },
    player: origin,
    guard: at(0, 2.2),
    inputs: [attackOnce(0)],
    decisions: [walkAside],
    throughTick: 20,
    selectedWeapon: "spear",
  });
  assert.ok(quick.view.enemies[0].position.x > 0.2, "枪手应已横移");
  assert.equal(playerHits(quick).length, 1, "快刺应在横移前命中");
  assert.equal(playerHits(quick)[0].tick, moves["spear-quick"].windup, "快刺接触步");
  assert.equal(playerHits(far).length, 0, "远刺应被横移躲开");
  assert.equal(far.view.enemies[0].hp, 100, "躲开后不掉血");
  console.log(
    `sidestep PASS  枪手横移 ${far.view.enemies[0].position.x.toFixed(2)}m：快刺 @${playerHits(quick)[0].tick} 命中，远刺 @${moves["spear-far"].windup} 落空`,
  );
}

// 6) 斜移同时出招：位移每步都在跑，横斩照样在接触步结算。
{
  const aimYaw = Math.PI / 4;
  const inputs = Array.from({ length: 10 }, (_, tick) => ({
    tick,
    move: { x: 0.70710678, z: 0.70710678 },
    aimYaw,
    edges: tick === 0 ? [{ kind: "attack" }] : [],
  }));
  const run = replay({
    moveMap: { sword: "sword-wide" },
    player: { position: { x: 0, z: 0 }, yaw: aimYaw },
    guard: at(1.2, 1.2),
    inputs,
    throughTick: 9,
    selectedWeapon: "sword",
  });
  for (let tick = 1; tick < run.frames.length; tick++)
    for (const axis of ["x", "z"])
      assert.equal(
        Math.sign(run.frames[tick].player[axis] - run.frames[tick - 1].player[axis]),
        1,
        "斜移 " + axis + "@" + tick,
      );
  assert.ok(playerHits(run).length === 1, "斜移出招应命中");
  assert.equal(playerHits(run)[0].tick, moves["sword-wide"].windup, "接触步不受移动影响");
  console.log(
    `diagonal PASS  斜移 ${(run.frames.at(-1).player.x - 0).toFixed(2)}m 同时出招，接触 @${playerHits(run)[0].tick}`,
  );
}

// 7) 出招后切兵器：这一招仍按起手时的招式与计时结算，下一招才换新招式。
{
  const run = replay({
    moveMap: { sword: "sword-quick", spear: "spear-quick" },
    player: origin,
    guard: at(0, 0.9),
    inputs: [
      attackOnce(0),
      { tick: 2, move: { x: 0, z: 0 }, aimYaw: 0, edges: [{ kind: "equip", weapon: "spear" }] },
      attackOnce(15),
    ],
    throughTick: 23,
    selectedWeapon: "sword",
  });
  const starts = startsOf(run).filter((event) => event.actorId === "player");
  assert.deepEqual(
    starts.map((event) => [event.weapon, event.moveId]),
    [["sword", "sword-quick"], ["spear", "spear-quick"]],
    "起手时冻结招式",
  );
  const hits = playerHits(run);
  // 这套输入也是原地出招：第二刺（枪）按「原地刺」结算（#68），剑招与计时不受影响。
  assert.deepEqual(
    hits.map((event) => [event.tick, event.damage]),
    [
      [4, moves["sword-quick"].damage],
      [22, Math.round(moves["spear-quick"].damage * stationaryThrust.scale)],
    ],
    "两招各自按起手时的招式结算",
  );
  assert.ok(run.events.some((event) => event.kind === "equip" && event.weapon === "spear"), "换兵器仍要记事件");
  console.log(
    `handover PASS  第 2 步换枪，第 4 步仍按快斩 -${hits[0].damage}；第 22 步快刺 -${hits[1].damage}`,
  );
}

// 8) 回放可复现：同一输入两次结果完全一致。
{
  const options = {
    moveMap: { sword: "sword-wide", spear: "spear-far" },
    player: origin,
    guard: at(0, 2.2),
    inputs: spam(50),
    throughTick: 50,
    selectedWeapon: "spear",
  };
  assert.deepEqual(replay(options), replay(options), "四式回放应可复现");
  console.log("determinism PASS  四式回放二次结果一致");
}

console.log("engine moves: all routes PASS");
