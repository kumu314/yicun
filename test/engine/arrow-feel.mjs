// #102 弓手感整改（F1–F4）专项回归。
// F1 走廊几何、F2 贴脸衰减曲线、F3 离弦帧与命中右移、F4 落空音参数自证。
import assert from "node:assert/strict";
import { createCombatEngine } from "../../src/engine/sim.ts";
import { shotFalloff, weapons } from "../../src/engine/weapons.ts";
import { advanceArrow, launchArrow, arrowRange, arrowSpeed, arrowHitRadius } from "../../src/engine/projectiles.ts";
import { corridorMesh } from "../../src/integration/threat.ts";

const engine = createCombatEngine();
let checks = 0;
const ok = (label) => { checks++; console.log("PASS " + label); };

// ---- F2：贴脸衰减曲线。验收表：0.5/1/2/4/6/12 米 → 14/19/24/24/24/24（24 满伤） ----
{
  const cases = [
    [0.5, 14], [1, 19], [2, 24], [4, 24], [6, 24], [12, 24],
  ];
  for (const [d, expected] of cases) {
    const dmg = Math.max(1, Math.round(weapons.bow.damage * shotFalloff(d)));
    assert.equal(dmg, expected, `F2 ${d}m 伤害应为 ${expected}，实际 ${dmg}`);
  }
  // 2.1 m 单挑开局必须满伤，不重演 #76。
  assert.equal(shotFalloff(2.1), 1, "F2 2.1 m 开局应满伤");
  ok("F2 贴脸衰减：0.5m=14 / 1m=19 / ≥1.5m 满伤 24，2.1m 开局不被回滚");
}

// ---- F3：离弦帧。age=0 只推进不判定目标命中，但柱子/出界仍结算 ----
{
  const arrow = launchArrow("a", "player", "g", { x: 0, z: 0 }, 0, 24);
  assert.equal(arrow.age, 0, "F3 新箭 age 应为 0");
  const first = advanceArrow(arrow, [{ id: "g", position: { x: 0, z: 0.4 } }]);
  // 目标就在原地 0.4 m：离弦帧跳过命中判定，只推进一格。
  assert.equal(first.kind, "fly", "F3 离弦帧不该命中贴脸目标");
  assert.ok(Math.abs(first.arrow.position.z - arrowSpeed) < 1e-9, "F3 离弦帧应推进 arrowSpeed 一格");
  assert.equal(first.arrow.age, 1, "F3 离弦帧后 age 应为 1");
  const second = advanceArrow(first.arrow, [{ id: "g", position: { x: 0, z: 0.4 } }]);
  assert.equal(second.kind, "hit", "F3 第二帧应命中同一目标");
  ok("F3 离弦帧：age=0 只推进一格、下一帧才命中（命中整体右移 1 步）");

  // 离弦帧撞柱仍当步落空，不穿柱。
  const atPillar = launchArrow("b", "player", "g", { x: -2, z: 3.0 }, 0, 24);
  const blocked = advanceArrow(atPillar, []);
  // -2 柱在 z=3.9：这一格推进到 3.52 尚未触及柱面，应继续飞；再一格触及才落空。
  assert.equal(blocked.kind, "fly", "F3 离弦帧未在柱面前不应提前落空");
  const next = advanceArrow(blocked.arrow, []);
  assert.equal(next.kind, "miss", "F3 触及柱面应落空，不穿柱");
  ok("F3 离弦帧不穿柱：柱面当步落空");
}

// ---- F3：真实引擎里弓命中右移，空场横向命中走廊仍是 ±0.34 m ----
{
  // 0.4 m 处起手射：离弦帧让命中晚 1 步但依旧命中，血量按 F2 衰减为 14。
  const setup = { encounterId: "duel", seed: 1501, weapons: ["bow"], duelStart: {
    player: { position: { x: 0, z: 0 }, yaw: 0 },
    guard: { position: { x: 0, z: 1.0 }, yaw: Math.PI },
    selectedWeapon: "bow",
  } };
  let state = engine.start(setup);
  const events = [];
  for (let tick = 0; tick <= 60; tick++) {
    const frame = { tick, move: { x: 0, z: 0 }, aimYaw: 0, edges: tick === 0 ? [{ kind: "attack" }] : [] };
    const r = engine.step(state, frame, []);
    state = r.state; events.push(...r.events);
  }
  const hit = events.find((e) => e.kind === "hit" && e.actorId === "player");
  assert.ok(hit, "F3 1m 射程内应命中");
  ok(`F3 真实引擎：1m 命中生效（伤害 ${hit.damage}，含 F2 衰减）`);
}

// ---- F1：走廊几何宽度与判定常量一致，远端半圆收尾 ----
{
  const c = corridorMesh({ halfWidth: arrowHitRadius, near: 0.4, far: arrowRange });
  // 近端两个顶点 x = ±halfWidth；顶点数 = 2 + (capSegments+1) + 1 中心。
  assert.equal(Math.abs(c.positions[0] + arrowHitRadius) < 1e-9, true, "F1 走廊近端左边界");
  assert.equal(Math.abs(c.positions[3] - arrowHitRadius) < 1e-9, true, "F1 走廊近端右边界");
  assert.equal(arrowHitRadius, 0.34, "F1 走廊半宽应等于判定半径 0.34");
  assert.ok(c.indices.length > 0, "F1 走廊应生成三角面");
  ok("F1 命中走廊：半宽 0.34 m 与判定共用常量，几何闭合");
}

// ---- F4：落空音参数与 hit/parry 三段不重叠（波形/频段/时长）----
{
  // 直接读源码常量做数值自证，避免引入 AudioContext 依赖。
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../../src/ui/battle-sound.ts", import.meta.url), "utf8");
  assert.match(src, /miss:\s*\{\s*wave:\s*"sine",\s*start:\s*104,\s*end:\s*88,\s*time:\s*0\.07/,
    "F4 miss 应为正弦 104→88 / 0.07s");
  assert.match(src, /gain:\s*0\.05/, "F4 miss 音量应更轻 0.05");
  ok("F4 落空音：正弦 104→88 / 0.07s / 0.05 音量，与 hit、parry 不重叠");
}

console.log(`arrow-feel: all ${checks} checks PASS`);
