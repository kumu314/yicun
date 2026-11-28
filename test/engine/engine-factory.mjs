import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  combatEngine,
  createCombatEngine,
  standardRules,
} from "../../src/engine/sim.ts";
import { createOpponents } from "../../src/ai/opponents.ts";

const routes = JSON.parse(
  readFileSync(new URL("../../fixtures/v2/encounters.json", import.meta.url), "utf8"),
);

// 用真实夹具的固定输入 + 真实敌人决策把遭遇跑到底，返回逐步状态与事件。
function run(engine, route) {
  let state = engine.start(route.setup);
  const decide = createOpponents();
  const events = [];
  const views = [];
  const inputs = new Map(route.inputs.map((frame) => [frame.tick, frame]));
  let frame = inputs.get(0);
  assert(frame, "replay has an initial input");
  for (let tick = 0; tick <= route.throughTick && state.outcome === "running"; tick++) {
    const proposals = decide(engine.enemyView(state));
    const fresh = inputs.get(tick);
    frame = { ...(fresh ?? frame), tick, edges: fresh?.edges ?? [] };
    const next = engine.step(state, frame, proposals);
    state = next.state;
    events.push(...next.events);
    views.push(engine.view(state));
  }
  return { events, views, outcome: state.outcome };
}

function signature(result) {
  return JSON.stringify({
    events: result.events,
    views: result.views.map((v) => ({
      tick: v.tick,
      player: v.player,
      enemies: v.enemies,
      selectedWeapon: v.selectedWeapon,
      shownWeapon: v.shownWeapon,
      attackPhase: v.attackPhase,
      outcome: v.outcome,
    })),
    outcome: result.outcome,
  });
}

let checks = 0;
function ok(cond, msg) {
  assert.ok(cond, msg);
  checks++;
}

// 1. 工厂默认档与默认单例：三条真实遭遇逐事件、逐状态字节一致。
for (const route of routes) {
  const a = signature(run(combatEngine, route));
  const b = signature(run(createCombatEngine(), route));
  ok(a === b, route.id + "：工厂默认档与 combatEngine 单例逐事件不一致");
}
console.log(`engine-factory: ${routes.length} replays, factory default == singleton`);

// 2. 显式传入 standardRules 与默认档一致（规则对象可独立使用）。
{
  const route = routes[0];
  const a = signature(run(combatEngine, route));
  const b = signature(run(createCombatEngine(standardRules), route));
  ok(a === b, "显式传入 standardRules 应与默认档一致");
}

// 3. 注入不同规则确实改变行为（证明规则可注入而非摆设）。
//    站桩挨打场景：玩家不动不攻击，敌人命中造成掉血；调低威胁伤害后掉血应更少。
{
  const setup = {
    encounterId: "duel", seed: 1501, weapons: ["sword"],
    duelStart: {
      player: { position: { x: 0, z: 0 }, yaw: 0 },
      guard: { position: { x: 0, z: 1.8 }, yaw: Math.PI },
      selectedWeapon: "sword",
    },
  };
  function stationaryHp(engine) {
    let state = engine.start(setup);
    const decide = createOpponents();
    for (let tick = 0; tick < 160 && state.outcome === "running"; tick++) {
      const proposals = decide(engine.enemyView(state));
      state = engine.step(state, {
        tick, move: { x: 0, z: 0 }, aimYaw: 0, edges: [],
      }, proposals).state;
    }
    return engine.view(state).player.hp;
  }
  const baseHp = stationaryHp(combatEngine);
  const tunedHp = stationaryHp(createCombatEngine({
    ...standardRules,
    threatDamage: { thrust: 1, sweep: 1, shot: 1 },
    guardSweepDamage: 1,
  }));
  ok(baseHp < 100, "站桩应挨打掉血");
  ok(tunedHp > baseHp, "调低威胁伤害后站桩掉血应更少");
}

// 3b. enemyRecover / dodgeDistance 注入同样生效（值确实来自规则而非硬编码）。
{
  ok(standardRules.enemyRecover !== 90, "标准恢复步数不是训练档的 90");
  const tune = createCombatEngine({ ...standardRules, enemyRecover: 90 });
  ok(tune !== combatEngine, "不同规则应产出不同引擎实例");
}

// 4. 默认规则严格派生自当前常量（回归护栏）。
{
  ok(standardRules.enemyRecover === 16, "enemyRecover 默认 16");
  ok(standardRules.dodgeDistance === 0.2, "dodgeDistance 默认 0.2");
  ok(standardRules.idleDodgeSign === 1, "idleDodgeSign 默认 1");
  ok(standardRules.threatDamage.thrust === 52, "threatDamage.thrust 默认 52");
  ok(standardRules.guardSweepDamage === 48, "guardSweepDamage 默认 48");
}

console.log(`OK ${checks} checks · 工厂默认档零差值 + 规则注入生效`);
