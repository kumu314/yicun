// 山地模式的确定性测试：地形、物理、战斗、世界推进。
//
// 只跑纯逻辑层（terrain / physics / combat / world），不需要浏览器，
// 也不读 DOM。跑法：node test/mountain/logic.mjs

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  LAKE,
  START,
  WORLD_HALF,
  heightAt,
  inWater,
  normalAt,
  pathDistanceAt,
  pathSamples,
  raycastTerrain,
  slopeAt,
  walkableAt,
  waterDepthAt,
  MAX_WALK_SLOPE,
  heights,
  VERTS,
  GRID_STEP,
} from "../../src/mountain/terrain.ts";
import {
  JUMP_SPEED,
  SAFE_FALL,
  makeBody,
  stepBody,
} from "../../src/mountain/physics.ts";
import {
  ballisticPitch,
  launchArrow,
  makeFighter,
  meleeReach,
  PARRY_WINDOW_DESKTOP,
  PARRY_WINDOW_TOUCH,
  pickTarget,
  resolveMelee,
  ROLL_STAMINA,
  SHIELD_ARC,
  SHIELD_BREAK_TIME,
  SLOPE_CONE_MIN,
  SLOPE_FULL,
  SLOPE_START,
  spearSlopeScale,
  SLIP_EXPOSED_SEC,
  SLIP_LEN,
  SLIP_MOVE_MIN,
  SLIP_MOVE_SEC,
  slipOffset,
  slipReadiness,
  SWIFT_CHAIN_GAP,
  SWIFT_COMBO,
  SWIFT_COOLDOWN,
  startAttack,
  startRoll,
  stepArrows,
  stepFighter,
  tryExecute,
  updateAI,
  V2_PLAYER_STAGGER,
  V2_SWIFT_STAGGER,
  V2_RIPOSTE_WINDOW,
  V2_RIPOSTE_DAMAGE,
  V2_RIPOSTE_POSTURE,
  V2_DISARM_TIME,
  V2_SPEAR_BREAK_SCALE,
  V2_SPEAR_POSTURE,
  V2_SPEAR_SHOVE,
  V2_ARROW_HEAVY_SCALE,
  V2_ARROW_INTERRUPT_STAGGER,
  V2_ARROW_HEAVY_STAGGER,
  V2_ARROW_INTERRUPT_POSTURE,
  V2_ARROW_HEAVY_POSTURE,
  V2_ENEMY_COOLDOWN_SWORD,
  V2_ENEMY_COOLDOWN_SWIFT,
  V2_ENEMY_COOLDOWN_OTHER,
  V2_ARROW_DEFLECT_DAMAGE,
  V2_ARROW_INTERRUPT_COOLDOWN,
} from "../../src/mountain/combat.ts";
import {
  DIRECTOR_ATTACK_GAP,
  DIRECTOR_MAX_ATTACKERS,
  RING_SLOTS,
  beginAttack,
  canStartAttack,
  createDirector,
  ringAngle,
  ringPoint,
  ringRadius,
  snapshotDirector,
  tickDirector,
  updateRing,
} from "../../src/mountain/director.ts";
import { hashSeed, nextRandom, rngFrom, seed } from "../../src/mountain/rng.ts";
import { weapons } from "../../src/engine/weapons.ts";
import { WEAPON_MOVES, moveCount, moveSpec, sampleHand } from "../../src/mountain/moves.ts";
import { CAMPS, SAVE_KEY, SAVE_KEY_V2, campEnemies, createWorld, migrateSave } from "../../src/mountain/world.ts";
import { DEATH_LESSONS, DEATH_LESSON_IDS, diagnoseDeath } from "../../src/mountain/lessons.ts";
import { soundForWorldEvent } from "../../src/mountain/audio.ts";
import { flatDuelWorld, runDuelMatrix } from "./duel.mjs";
import { CLEAR_FOG, CLEAR_WEATHER, fogFactorAt, snowCapacity, stepWeather, weatherTargetAt, weatherZoneAt } from "../../src/mountain/weather.ts";
import { MUSIC_STATES, musicStateFor, musicStepSeconds } from "../../src/mountain/music.ts";
import { scatterProps } from "../../src/mountain/scatter.ts";
import { SUMMIT_OUTPOST, outpostBlocksSegment } from "../../src/mountain/outpost.ts";
import { ATLAS_SIZE, MINIMAP_SPAN, mapPoint } from "../../src/mountain/map.ts";
import {
  BASE_QUIVER,
  SECRETS,
  SECRET_RELICS,
  SECRET_SHRINES,
  SHRINE_STATS,
  SHRINE_STAT_CODE,
  SHRINE_UPGRADE,
  isShrineStat,
  sanitizeHidden,
  sanitizeShrine,
  secretById,
  secretY,
  shrineBonuses,
} from "../../src/mountain/secrets.ts";
import {
  ALLY_DEFS,
  AMBUSH_VARIANTS,
  ASSAULT_ORDERS,
  GENERAL_MORALE_PENALTY,
  MORALE_MAX,
  allyDecision,
  allyDownTick,
  allyFormationPoint,
  allyRespawnPoint,
  allyTarget,
  ambushSpawns,
  assaultMorale,
  assaultTick,
  bossCooldownScale,
  bossPhaseFor,
  bossRedSlashWanted,
  bossTick,
  chooseAmbush,
  generalGuardSpawnCondition,
  generalGuardSpawns,
  generalRedSlashWanted,
  generalSpawn,
  isAssaultOrder,
  newAssaultRecord,
  routLine,
  warGarrisonActive,
} from "../../src/mountain/assault.ts";

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.log(`  FAIL ${name}\n       ${error.message}`);
  }
}

const flat = (x, z) => {
  void x;
  void z;
  return 0;
};

/** 用真实地形包一个 TerrainWorld。 */
function realWorld(extra = {}) {
  return {
    heightAt,
    slopeAt,
    walkableAt,
    waterDepthAt,
    waterLevel: LAKE.level,
    blocksSight(ax, ay, az, bx, by, bz) {
      return raycastTerrain(ax, ay, az, bx, by, bz) !== null;
    },
    ...extra,
  };
}

function input(over = {}) {
  return {
    forward: 0,
    right: 0,
    yaw: 0,
    jump: false,
    climb: false,
    sprint: false,
    ...over,
  };
}

function run(body, world, frames, over = {}) {
  const events = [];
  for (let i = 0; i < frames; i++) {
    events.push(...stepBody(body, input(over), world, 1 / 60));
  }
  return events;
}

console.log("地形");

test("高度场与导出网格逐点一致", () => {
  for (let i = 0; i < 60; i++) {
    const x = -240 + i * 8;
    const z = 200 - i * 6;
    const gx = Math.round((x + WORLD_HALF) / GRID_STEP);
    const gz = Math.round((z + WORLD_HALF) / GRID_STEP);
    const fromGrid = heights[gz * VERTS + gx];
    assert.ok(Math.abs(heightAt(x, z) - fromGrid) < 1e-6, `${x},${z}`);
  }
});

test("确定性：同一调用顺序下结果完全重复", () => {
  const a = [];
  for (let i = 0; i < 200; i++) a.push(heightAt((i * 37) % 512 - 256, (i * 91) % 512 - 256));
  const b = [];
  for (let i = 0; i < 200; i++) b.push(heightAt((i * 37) % 512 - 256, (i * 91) % 512 - 256));
  assert.deepEqual(a, b);
  assert.ok(a.every((h) => Number.isFinite(h)));
});

test("法线是单位向量且朝上", () => {
  for (let i = 0; i < 40; i++) {
    const n = normalAt(-200 + i * 10, -180 + i * 9);
    const len = Math.hypot(n.x, n.y, n.z);
    assert.ok(Math.abs(len - 1) < 1e-6, `len=${len}`);
    assert.ok(n.y > 0, `ny=${n.y}`);
  }
});

test("起点在山脚、主峰显著更高", () => {
  const start = heightAt(START.x, START.z);
  const summit = heightAt(0, -148);
  assert.ok(Math.abs(start - 5) < 4, `起点 ${start.toFixed(1)}`);
  assert.ok(summit > 120, `山顶 ${summit.toFixed(1)}`);
  assert.ok(summit - start > 110, `落差 ${(summit - start).toFixed(1)}`);
});

test("山路连续可走，最大坡度不超过 43°", () => {
  assert.ok(pathSamples.length > 200);
  let worst = 0;
  for (let i = 1; i < pathSamples.length; i++) {
    const a = pathSamples[i - 1];
    const b = pathSamples[i];
    const run = Math.hypot(b.x - a.x, b.z - a.z);
    if (run < 1e-6) continue;
    const grade = Math.atan2(Math.abs(b.y - a.y), run);
    worst = Math.max(worst, grade);
    assert.ok(grade <= MAX_WALK_SLOPE + 0.02, `第 ${i} 段 ${(grade * 180 / Math.PI).toFixed(1)}°`);
  }
  assert.ok(worst > 0.25, "路要有起伏");
  assert.ok(pathSamples[0].y < 12, `路口 ${pathSamples[0].y.toFixed(1)} m`);
  assert.ok(pathSamples.at(-1).y > 125, `路口终点 ${pathSamples.at(-1).y.toFixed(1)} m`);
});

test("路面比路外好走：路面坡度显著低于同高处的野坡", () => {
  let onPath = 0;
  let offPath = 0;
  for (const p of pathSamples) {
    if (p.y < 20 || p.y > 100) continue;
    onPath += Math.cos(slopeAt(p.x, p.z));
    const offX = p.x + 18;
    offPath += Math.cos(slopeAt(offX, p.z));
  }
  assert.ok(onPath > offPath * 1.08, `路面 ${onPath.toFixed(1)} vs 野坡 ${offPath.toFixed(1)}`);
});

test("冰蚀湖：盆底低于水面，全周盆缘高于水面", () => {
  assert.ok(waterDepthAt(LAKE.x, LAKE.z) > 5, `湖心深 ${waterDepthAt(LAKE.x, LAKE.z).toFixed(1)}`);
  let minRim = Infinity;
  let at = 0;
  for (let a = 0; a < 360; a += 3) {
    const rad = (a * Math.PI) / 180;
    const x = LAKE.x + Math.cos(rad) * (LAKE.radius + 6);
    const z = LAKE.z + Math.sin(rad) * (LAKE.radius + 6);
    const h = heightAt(x, z);
    if (h < minRim) {
      minRim = h;
      at = a;
    }
  }
  assert.ok(minRim > LAKE.level + 0.3, `最低盆缘 ${minRim.toFixed(1)} @ ${at}°, 水位 ${LAKE.level}`);
  // 水面圆盘不能戳出岸外：半径内一圈都该在水面之上（除了湖心本身）。
  for (let a = 0; a < 360; a += 15) {
    const rad = (a * Math.PI) / 180;
    const x = LAKE.x + Math.cos(rad) * (LAKE.radius + 4);
    const z = LAKE.z + Math.sin(rad) * (LAKE.radius + 4);
    assert.ok(heightAt(x, z) > LAKE.level - 1.5, `岸线 ${a}°`);
  }
});

test("湖心在水里，山脚不在水里", () => {
  assert.ok(inWater(LAKE.x, LAKE.z));
  assert.ok(!inWater(START.x, START.z));
});

test("地形射线：隔着山看不到山后", () => {
  const a = { x: 0, z: 200, y: heightAt(0, 200) + 1.6 };
  const b = { x: 0, z: -160, y: heightAt(0, -160) + 1.6 };
  assert.notEqual(raycastTerrain(a.x, a.y, a.z, b.x, b.y, b.z), null);
  const near = raycastTerrain(a.x, a.y, a.z, a.x, a.y, a.z + 40);
  assert.equal(near, null);
});

test("路距场与路-sample 一致", () => {
  for (const p of pathSamples.filter((_, i) => i % 30 === 0)) {
    assert.ok(pathDistanceAt(p.x, p.z) < 1.2, `${p.x},${p.z}`);
  }
});

console.log("物理");

test("站立时贴地，不抖", () => {
  const body = makeBody(START.x, heightAt(START.x, START.z), START.z);
  const world = realWorld();
  run(body, world, 120);
  assert.ok(body.grounded);
  assert.ok(Math.abs(body.y - heightAt(body.x, body.z)) < 0.02);
});

test("跳跃高度接近 v²/2g（约 1.15 m）", () => {
  const ground = heightAt(START.x, START.z);
  const body = makeBody(START.x, ground, START.z);
  const world = realWorld();
  let apex = ground;
  const expected = (JUMP_SPEED * JUMP_SPEED) / (2 * 9.81);
  for (let i = 0; i < 45; i++) {
    stepBody(body, input({ jump: i === 0 }), world, 1 / 60);
    apex = Math.max(apex, body.y);
  }
  assert.ok(Math.abs(apex - ground - expected) < 0.12, `跳 ${(apex - ground).toFixed(2)} vs ${expected.toFixed(2)}`);
});

test("摔落超过 5 m 会受伤，越高越重", () => {
  const ground = heightAt(START.x, START.z);
  const small = makeBody(START.x, ground + SAFE_FALL - 1, START.z);
  const big = makeBody(START.x, ground + 14, START.z);
  const world = realWorld();
  const smallEvents = run(small, world, 180);
  const bigEvents = run(big, world, 180);
  assert.ok(!smallEvents.some((e) => e.kind === "landed" && e.damage > 0), "5 m 内不该受伤");
  const hit = bigEvents.find((e) => e.kind === "landed" && e.damage > 0);
  assert.ok(hit, "14 m 应该摔伤");
  assert.ok(hit.damage > 20, `伤害 ${hit.damage}`);
});

test("陡坡走不上去，按住攀爬才能上", () => {
  const steepX = -92;
  const steepZ = -60; // 湖盆北侧的冰斗后壁
  assert.ok(slopeAt(steepX, steepZ) > MAX_WALK_SLOPE, "取点要够陡");
  const body = makeBody(steepX, heightAt(steepX, steepZ), steepZ);
  const world = realWorld();
  const before = body.y;
  run(body, world, 90, { forward: 1, yaw: Math.PI });
  assert.ok(body.y - before < 0.6, `硬走升高 ${(body.y - before).toFixed(2)} m`);

  const climber = makeBody(steepX, heightAt(steepX, steepZ), steepZ);
  run(climber, world, 90, { forward: 1, yaw: Math.PI, climb: true });
  assert.ok(climber.y > before + 0.4, `攀爬升高 ${(climber.y - before).toFixed(2)} m`);
});

test("站在陡坡上不会被钉死：能下坡横切，但走不上去", () => {
  // 用一块恒定 55° 的斜面把「方向规则」和地形噪声隔离开。
  const T = Math.tan((55 * Math.PI) / 180);
  const plane = {
    heightAt: (x) => -x * T,
    slopeAt: () => (55 * Math.PI) / 180,
    walkableAt: () => false,
    waterDepthAt: () => 0,
    waterLevel: -999,
  };
  // yaw = -π/2 朝 -X，是上坡；+π/2 朝 +X，是下坡。
  const up = makeBody(0, 0, 0);
  run(up, plane, 150, { forward: 1, yaw: -Math.PI / 2 });
  assert.ok(Math.hypot(up.x, up.z) < 0.05, `上坡挪了 ${Math.hypot(up.x, up.z).toFixed(2)} m`);
  assert.ok(up.y < 0.05, `上坡升高 ${up.y.toFixed(2)} m`);

  const down = makeBody(0, 0, 0);
  run(down, plane, 150, { forward: 1, yaw: Math.PI / 2 });
  assert.ok(down.x > 1.5, `下坡只挪了 ${down.x.toFixed(2)} m`);

  // 真实山体上同样不能钉死：找一处陡坡，朝最低的方向必须走得动。
  const x = -92;
  const z = -60;
  assert.ok(slopeAt(x, z) > MAX_WALK_SLOPE, "取点要够陡");
  const world = realWorld();
  const down2 = [
    { yaw: 0, dx: 0, dz: 1 },
    { yaw: Math.PI, dx: 0, dz: -1 },
    { yaw: Math.PI / 2, dx: 1, dz: 0 },
    { yaw: -Math.PI / 2, dx: -1, dz: 0 },
  ].map((d) => ({ ...d, h: heightAt(x + d.dx * 2, z + d.dz * 2) }))
    .sort((a, b) => a.h - b.h)[0];
  const go = makeBody(x, heightAt(x, z), z);
  run(go, world, 150, { forward: 1, yaw: down2.yaw });
  const moved = Math.hypot(go.x - x, go.z - z);
  assert.ok(moved > 0.8, `下坡只挪了 ${moved.toFixed(2)} m`);
});

test("湖里会游泳，且不会沉底", () => {  const body = makeBody(LAKE.x, LAKE.level + 0.6, LAKE.z);
  const world = realWorld();
  run(body, world, 120);
  assert.ok(body.swimming, "应进入游泳");
  assert.ok(body.y > LAKE.level - 1.5, `水面下 ${body.y.toFixed(2)}`);
  assert.ok(!body.grounded);
});

test("岸边不会被吸进湖心（水平移动被地形约束）", () => {
  const body = makeBody(LAKE.x + LAKE.radius + 12, heightAt(LAKE.x + LAKE.radius + 12, LAKE.z), LAKE.z);
  const world = realWorld();
  const startDepth = waterDepthAt(body.x, body.z);
  run(body, world, 60, { forward: 1, yaw: -Math.PI / 2 });
  assert.ok(waterDepthAt(body.x, body.z) <= Math.max(startDepth, 0.4) + 0.2);
});

test("世界边界挡住人", () => {
  const body = makeBody(WORLD_HALF - 8, heightAt(WORLD_HALF - 8, 0), 0);
  const world = realWorld();
  run(body, world, 90, { forward: 1, yaw: Math.PI / 2 });
  assert.ok(body.x > WORLD_HALF - 12);
  assert.ok(body.x <= WORLD_HALF - 5.9);
});

test("树干会挡住人", () => {
  const scatter = scatterProps([]);
  const trees = scatter.props.filter((p) => p.kind === "pine");
  assert.ok(trees.length > 40, `松树 ${trees.length}`);
  const tree = trees[0];
  const body = makeBody(tree.x - 2.4, heightAt(tree.x - 2.4, tree.z), tree.z);
  const world = realWorld({ blockedAt: scatter.blockedAt });
  run(body, world, 90, { forward: 1, yaw: Math.PI / 2 });
  assert.ok(body.x < tree.x - tree.radius, "不应穿过树干");
});

console.log("战斗");

test("兵器长度按高差扣减：站在下方够不到上方", () => {
  const flatReach = meleeReach("spear", 0);
  const upReach = meleeReach("spear", 2.2);
  assert.ok(flatReach > upReach);
  assert.ok(Math.abs(upReach - (Math.sqrt(3.15 ** 2 - 2.2 ** 2) + 0.3)) < 0.02);
  assert.ok(meleeReach("sword", 2.2) < 0.9, "高差 2.2 m 时剑几乎够不着");
});

test("近战按三维距离与扇面结算", () => {
  const world = realWorld();
  const events = [];
  const attacker = makeFighter({ id: "a", team: "player", x: 0, z: 0, y: heightAt(0, 0), weapon: "sword", hp: 100 });
  const target = makeFighter({ id: "b", team: "bandit", x: 0, z: 1.6, y: heightAt(0, 1.6), weapon: "sword", hp: 100 });
  attacker.yaw = 0;
  resolveMelee(attacker, [attacker, target], world, events);
  assert.ok(events.some((e) => e.kind === "hit"), "正前方 1.6 m 应命中");
  assert.ok(target.hp < 100);

  const behind = makeFighter({ id: "c", team: "bandit", x: 0, z: -1.6, y: heightAt(0, -1.6), weapon: "sword", hp: 100 });
  const events2 = [];
  resolveMelee(attacker, [attacker, behind], world, events2);
  assert.equal(events2.filter((e) => e.kind === "hit").length, 0, "背后不该命中");
});

test("高差过大时同一把剑够不着", () => {
  const world = realWorld();
  const attacker = makeFighter({ id: "a", team: "player", x: 0, z: 0, y: heightAt(0, 0), weapon: "sword" });
  const high = makeFighter({ id: "h", team: "bandit", x: 0, z: 1.5, y: heightAt(0, 0) + 3.2, weapon: "sword" });
  const events = [];
  resolveMelee(attacker, [attacker, high], world, events);
  assert.equal(events.filter((e) => e.kind === "hit").length, 0);
});

test("格挡把伤害压到两成", () => {
  const world = realWorld();
  const attacker = makeFighter({ id: "a", team: "player", x: 0, z: 0, y: heightAt(0, 0), weapon: "sword" });
  const target = makeFighter({ id: "b", team: "bandit", x: 0, z: 1.6, y: heightAt(0, 1.6), weapon: "sword" });
  target.guard = true;
  target.yaw = Math.PI; // 面对攻击者
  const events = [];
  resolveMelee(attacker, [attacker, target], world, events);
  assert.ok(events.some((e) => e.kind === "block"));
  assert.ok(target.hp > 88, `格挡后 ${target.hp}`);
});

test("高差吃掉水平射程时，敌人会贴上来而不是原地空挥", () => {
  const world = realWorld();
  // 断崖隘口是 44° 坡：水平 2.55 m，高差就有 2.4 m，枪的有效水平距离只剩 2.26 m。
  const player = makeFighter({ id: "p", team: "player", x: -32, z: -42, y: heightAt(-32, -42), weapon: "spear" });
  const foe = makeFighter({ id: "e", team: "bandit", x: -32, z: -39.45, y: heightAt(-32, -39.45), weapon: "spear", aggro: 30, leash: 30 });
  const before = Math.hypot(foe.body.x - player.body.x, foe.body.z - player.body.z);
  const reach = meleeReach("spear", player.body.y - foe.body.y);
  assert.ok(before > reach, `起手 ${before.toFixed(2)} m 已超出折算后的 ${reach.toFixed(2)} m`);
  let attackedAt = null;
  for (let i = 0; i < 60; i++) {
    updateAI(foe, player, [player, foe], world, 1 / 60, []);
    if (attackedAt === null && foe.phase !== "idle") {
      attackedAt = Math.hypot(foe.body.x - player.body.x, foe.body.z - player.body.z);
    }
  }
  assert.ok(attackedAt !== null, "贴进射程后才出手");
  assert.ok(attackedAt <= reach + 0.05, `出手距离 ${attackedAt.toFixed(2)} 应在射程 ${reach.toFixed(2)} 内`);
});

test("撞上陡坎的敌人会沿等高线绕上去，而不是原地顶", () => {
  const world = realWorld();
  // (-90,-180) 到 (-78,-180) 是一条 12 m 内抬升 11 m 的陡坎：直线走不上去。
  const ax = -90;
  const az = -180;
  const bx = -78;
  const bz = -180;
  const player = makeFighter({ id: "p", team: "player", x: bx, z: bz, y: heightAt(bx, bz), weapon: "spear" });
  const foe = makeFighter({ id: "e", team: "bandit", x: ax, z: az, y: heightAt(ax, az), weapon: "sword", aggro: 18, leash: 22 });
  const d0 = Math.hypot(bx - ax, bz - az);
  const ux = (bx - ax) / d0;
  const uz = (bz - az) / d0;
  let maxOff = 0;
  for (let i = 0; i < 600; i++) {
    updateAI(foe, player, [player, foe], world, 1 / 60, []);
    const cross = Math.abs((foe.body.x - ax) * uz - (foe.body.z - az) * ux);
    if (cross > maxOff) maxOff = cross;
  }
  const left = Math.hypot(player.body.x - foe.body.x, player.body.z - foe.body.z);
  assert.ok(maxOff > 2.5, `应该横向绕开坎，实际最大偏离 ${maxOff.toFixed(1)} m`);
  assert.ok(left < d0 * 0.7, `十秒内应明显靠近，实际 ${d0.toFixed(1)} → ${left.toFixed(1)} m`);
  assert.ok(foe.body.y > heightAt(ax, az) + 4, `应该爬上去了，实际只到 ${foe.body.y.toFixed(1)} m`);
  assert.ok(foe.detourCount > 0, "绕行计数应被触发");
});

test("敌人只在真脱战时回血，玩家在旁边时不会偷偷回满", () => {
  const world = realWorld();
  const player = makeFighter({ id: "p", team: "player", x: 0, z: 156, y: heightAt(0, 156), weapon: "spear" });
  const foe = makeFighter({ id: "e", team: "bandit", x: 0, z: 160, y: heightAt(0, 160), weapon: "sword", aggro: 30, leash: 30 });
  foe.hp = 40;
  foe.lastHitAt = 20;
  updateAI(foe, player, [player, foe], world, 0.5, []);
  assert.equal(Math.round(foe.hp), 40, "玩家还在 4 m 内，不该回血");

  foe.hp = 40;
  foe.lastHitAt = 20;
  foe.phase = "idle";
  player.body.z = 190;
  updateAI(foe, player, [player, foe], world, 0.5, []);
  assert.ok(foe.hp > 41, `脱战后应回血，实际 ${foe.hp}`);
});

test("弹道解算：给定距离与高差能命中", () => {
  for (const [d, rise] of [[6, 0], [14, 3], [20, -4], [10, 8]]) {
    const pitch = ballisticPitch(d, rise);
    assert.ok(pitch !== null, `${d} m 高差 ${rise}`);
    const speed = 38;
    const vh = Math.cos(pitch) * speed;
    const vy = Math.sin(pitch) * speed;
    const t = d / vh;
    const y = vy * t - 0.5 * 9.81 * t * t;
    assert.ok(Math.abs(y - rise) < 0.05, `落点偏差 ${(y - rise).toFixed(3)}`);
  }
});

test("超出射程返回 null", () => {
  assert.equal(ballisticPitch(220, 0), null);
});

test("箭矢会被山体挡住，命中判定按球体", () => {
  const world = realWorld();
  const owner = makeFighter({ id: "o", team: "bandit", x: 0, z: 200, y: heightAt(0, 200), weapon: "bow" });
  const events = [];
  const arrow = launchArrow("x", owner, { x: 0, y: heightAt(0, 200) + 1.2, z: 260 }, 24);
  for (let i = 0; i < 120 && events.length === 0; i++) {
    stepArrows([arrow], [owner], world, 1 / 60, events);
  }
  assert.ok(events.length > 0, "箭应落地或命中");
});

test("寨墙挡住近战与箭矢，门洞放行", () => {
  const onlyWalls = (...p) => outpostBlocksSegment(SUMMIT_OUTPOST, ...p);
  const world = realWorld({ blocksSight: onlyWalls });
  const y0 = heightAt(23.1, -148) + 1;
  const y1 = heightAt(21.4, -148) + 1;
  const events = [];
  const attacker = makeFighter({ id: "a", team: "player", x: 23.1, z: -148, y: y0, weapon: "sword" });
  const target = makeFighter({ id: "b", team: "bandit", x: 21.4, z: -148, y: y1, weapon: "sword" });
  attacker.yaw = -Math.PI / 2; // 朝 -x，面向墙后的目标
  resolveMelee(attacker, [attacker, target], world, events);
  assert.equal(events.filter((e) => e.kind === "hit").length, 0, "隔着东墙不该砍到人");
  assert.equal(target.hp, 100);

  // 南门洞（角度 0）在同一条线上则放行。
  const gateY = heightAt(0, -129) + 1;
  const gateEvents = [];
  const gateA = makeFighter({ id: "ga", team: "player", x: 0, z: -128, y: gateY, weapon: "sword" });
  const gateB = makeFighter({ id: "gb", team: "bandit", x: 0, z: -129.6, y: gateY, weapon: "sword" });
  gateA.yaw = Math.PI; // 朝 -z
  resolveMelee(gateA, [gateA, gateB], world, gateEvents);
  assert.ok(gateEvents.some((e) => e.kind === "hit"), "门洞里近战应命中");

  // 箭矢一步跨过同一道墙：钉在墙上，不能再隔墙射人。
  const arrowEvents = [];
  const arrow = {
    id: "wall-arrow", team: "player", owner: "o",
    x: 23.1, y: y0, z: -148,
    vx: -19, vy: 0, vz: 0, ttl: 2.6, damage: 20,
  };
  stepArrows([arrow], [target], world, 0.1, arrowEvents);
  assert.ok(arrowEvents.some((e) => e.kind === "arrowMiss"), "箭应被寨墙挡下");
  assert.equal(arrowEvents.filter((e) => e.kind === "arrowHit").length, 0);

  const gateArrowEvents = [];
  const gateArrow = {
    id: "gate-arrow", team: "player", owner: "o",
    x: 0, y: gateY + 1.05, z: -125.5,
    vx: 0, vy: 0, vz: -19, ttl: 2.6, damage: 20,
  };
  const arrowTarget = makeFighter({ id: "gate-arrow-target", team: "bandit", x: 0, z: -127.2, y: gateY, weapon: "sword" });
  stepArrows([gateArrow], [arrowTarget], world, 0.1, gateArrowEvents);
  assert.ok(gateArrowEvents.some((e) => e.kind === "arrowHit"), "门洞里箭应命中");

  // 高过墙头的箭仍可飞过（判定带高度，不是纯 2D 圆）。
  assert.equal(onlyWalls(23.1, heightAt(22, -148) + 5, -148, 20.9, heightAt(22, -148) + 5, -148), false);
});

test("长崖绕不过去时敌人放弃追击，不原地顶墙", () => {
  const world = {
    heightAt: () => 0,
    slopeAt: () => 0,
    walkableAt: () => true,
    inWater: () => false,
    waterDepthAt: () => 0,
    waterLevel: -100,
    blockedAt: (x, z, r) => Math.abs(z - 2) < 0.45 + r,
    blocksSight: () => true,
  };
  const player = makeFighter({ id: "p", team: "player", x: 0, z: 8, y: 0, weapon: "sword" });
  const enemy = makeFighter({ id: "e", team: "bandit", x: 0, z: 0, y: 0, weapon: "sword", aggro: 30, leash: 40 });
  const events = [];
  for (let i = 0; i < 780; i++) {
    updateAI(enemy, player, [player, enemy], world, 1 / 60, events);
  }
  assert.equal(enemy.ai, "return", "连续绕行无进展应放弃追击");
  assert.equal(enemy.detourStreak, 0);
  assert.ok(enemy.body.z < 1.2, `不该停在墙前磨：z=${enemy.body.z}`);
  assert.equal(events.filter((e) => e.kind === "swing").length, 0, "隔墙不应出手");
});

test("完美弹反窗口：桌面 0.15 s、触屏 0.20–0.22 s，红光不可格挡、破防招崩架势", () => {
  const world = realWorld();
  const duel = (age, window = PARRY_WINDOW_DESKTOP, kind = "normal") => {
    const a = makeFighter({ id: "a", team: "bandit", x: 0, z: 0, y: heightAt(0, 0), weapon: "sword" });
    const t = makeFighter({ id: "t", team: "player", x: 0, z: 1.6, y: heightAt(0, 1.6), weapon: "sword" });
    a.yaw = 0;
    t.yaw = Math.PI;
    t.guard = true;
    t.guardAge = age;
    t.parryWindow = window;
    a.attackKind = kind;
    const events = [];
    resolveMelee(a, [a, t], world, events);
    return { a, t, events };
  };
  const p1 = duel(0.14);
  assert.ok(p1.events.some((e) => e.kind === "parry"), "桌面 0.14 s 应完美弹反");
  assert.ok(p1.a.stagger > 0 && p1.t.hp === 100 && p1.t.posture > 0);

  const b1 = duel(0.16);
  assert.ok(b1.events.some((e) => e.kind === "block"), "桌面 0.16 s 应普通格挡");
  assert.ok(b1.t.hp < 100 && !b1.events.some((e) => e.kind === "parry"));

  const p2 = duel(0.20, PARRY_WINDOW_TOUCH);
  assert.ok(p2.events.some((e) => e.kind === "parry"), "触屏 0.20 s 应完美弹反");
  const b2 = duel(0.22, PARRY_WINDOW_TOUCH);
  assert.ok(b2.events.some((e) => e.kind === "block"), "触屏 0.22 s 应普通格挡");

  const red = duel(0.02, PARRY_WINDOW_DESKTOP, "red");
  assert.ok(red.events.some((e) => e.kind === "hit" && e.unblockable), "红光不可格挡/弹反");
  assert.ok(red.t.hp < 100);

  const brk = duel(0.02, PARRY_WINDOW_DESKTOP, "break");
  assert.ok(brk.events.some((e) => e.kind === "guardBreak"), "破防招格挡应崩架势");
  assert.ok(brk.t.stagger > 0 && brk.t.hp === 100);
});

test("翻滚有无敌帧与体力代价，破绽满可处决", () => {
  const world = realWorld({ blocksSight: () => false });
  const target = makeFighter({ id: "t", team: "player", x: 0, z: 1.6, y: heightAt(0, 1.6), weapon: "sword" });
  target.body.stamina = 100;
  assert.ok(startRoll(target, Math.PI));
  assert.ok(Math.abs(target.body.stamina - (100 - ROLL_STAMINA)) < 1e-6);
  assert.ok(target.invulnerable > 0);
  const attacker = makeFighter({ id: "a", team: "bandit", x: 0, z: 0, y: heightAt(0, 0), weapon: "sword" });
  attacker.yaw = 0;
  const e1 = [];
  resolveMelee(attacker, [attacker, target], world, e1);
  assert.equal(e1.filter((e) => e.kind === "hit").length, 0, "翻滚无敌帧应穿过攻击");
  stepFighter(target, [attacker, target], world, 0.3, []);
  assert.equal(target.invulnerable, 0);
  const e2 = [];
  resolveMelee(attacker, [attacker, target], world, e2);
  assert.ok(e2.some((e) => e.kind === "hit"), "无敌帧结束后应命中");

  target.body.stamina = 5;
  assert.equal(startRoll(target, 0), false, "体力不足不能翻滚");

  const p = makeFighter({ id: "p", team: "player", x: 0, z: 0, y: heightAt(0, 0), weapon: "sword" });
  p.yaw = 0;
  const foe = makeFighter({ id: "e", team: "bandit", x: 0, z: 1.2, y: heightAt(0, 1.2), weapon: "sword" });
  foe.executable = 2;
  foe.stagger = 1;
  const e3 = [];
  assert.equal(tryExecute(p, [p, foe], world, e3), true);
  assert.ok(foe.dead && e3.some((e) => e.kind === "execute"));
});

test("重击标记与输入缓冲：收招后兑现攻击", () => {
  const world = createWorld(null);
  const p = world.player;
  assert.ok(startAttack(p, 0, "break", true));
  assert.equal(p.attackKind, "break");
  assert.equal(p.heavy, true);
  // 手动制造收招末尾 + 缓冲攻击，世界推进到 idle 后应自动起手。
  p.phase = "recover";
  p.timer = 0.04;
  p.cooldown = 0;
  p.buffer = "attack";
  p.bufferTimer = 0.18;
  const control = { forward: 0, right: 0, sprint: false, jump: false, climb: false, attack: false, guard: false, aimYaw: 0, weapon: null };
  for (let i = 0; i < 12; i++) world.update(1 / 60, control);
  assert.notEqual(p.phase, "idle", "缓冲的攻击应在收招后兑现");
});

test("战斗/世界事件映射到音效名", () => {
  assert.equal(soundForWorldEvent({ kind: "parry", fighter: "p", target: "e", x: 0, y: 0, z: 0 }), "parry");
  assert.equal(soundForWorldEvent({ kind: "hit", fighter: "e", target: "player", damage: 5, x: 0, y: 0, z: 0 }), "hurt");
  assert.equal(soundForWorldEvent({ kind: "hit", fighter: "p", target: "e", damage: 5, x: 0, y: 0, z: 0 }), "hit");
  assert.equal(soundForWorldEvent({ kind: "swing", fighter: "p", weapon: "sword", attackKind: "red" }), "telegraph");
  assert.equal(soundForWorldEvent({ kind: "camp", camp: {}, state: "cleared" }), "campCleared");
  assert.equal(soundForWorldEvent({ kind: "message", text: "x" }), null);
});

test("练习木人可反复打，不计入据点清剿，也不回档", () => {
  const world = createWorld(null);
  const dummy = world.training;
  assert.ok(dummy);
  assert.equal(world.enemies.some((e) => e.id === dummy.id), false);
  const enemyCount = world.enemies.length;
  const p = world.player.body;
  p.x = dummy.body.x - 1.2;
  p.z = dummy.body.z;
  p.y = heightAt(p.x, p.z);
  world.player.yaw = Math.PI / 2;
  const control = { forward: 0, right: 0, sprint: false, jump: false, climb: false, attack: true, guard: false, aimYaw: Math.PI / 2, weapon: null };
  const events = [];
  for (let i = 0; i < 60; i++) events.push(...world.update(1 / 60, control));
  assert.equal(dummy.hp, dummy.maxHp, "木人应始终满血");
  assert.equal(dummy.dead, false);
  assert.equal(world.enemies.length, enemyCount);
  assert.equal(events.some((e) => e.kind === "camp"), false, "打木人不应触发据点事件");
  assert.equal(events.some((e) => e.kind === "respawn"), false);
  assert.equal(world.player.hp, 100, "木人不反击");
});

test("轻松模式降低受伤并加密检查点", () => {
  const plain = createWorld(null);
  const easy = createWorld(null);
  assert.equal(plain.easy, false);
  easy.setEasy(true);
  assert.equal(easy.easy, true);
  assert.equal(easy.player.damageTaken, 0.6);
  const control = { forward: 0, right: 0, sprint: false, jump: false, climb: false, attack: false, guard: false, aimYaw: 0, weapon: null };
  for (let i = 0; i < 660; i++) easy.update(1 / 60, control);
  assert.ok(Math.hypot(easy.checkpoint.x - easy.player.body.x, easy.checkpoint.z - easy.player.body.z) < 0.01, "轻松模式脱战应把当前站位记为检查点");
  for (let i = 0; i < 660; i++) plain.update(1 / 60, control);
  assert.deepEqual(plain.checkpoint, { x: START.x, z: START.z }, "普通模式不自动前移检查点");
});

test("六片路引齐全后可选三结局", () => {
  const world = createWorld(null);
  const ids = ["foothill", "pine-ambush", "creek-ford", "cliff-pass", "stockade", "summit"];
  for (const id of ids) assert.equal(world.awardFragment(id), true);
  assert.equal(world.fragments.length, 6);
  assert.equal(world.awardFragment("summit"), false, "重复路引不重复发");
  assert.equal(world.setEnding("give"), true);
  assert.equal(world.ending, "give");
  assert.equal(world.setEnding("unknown"), false);
  assert.equal(world.ending, "give");
});

test("铜锣：寨门/山顶可响可射落，破锣后敌人散开", () => {
  const world = createWorld(null);
  const gong = world.gongs.find((g) => g.campId === "stockade");
  assert.ok(gong);
  assert.equal(gong.state, "silent");
  assert.equal(world.ringGong("stockade"), true);
  assert.equal(gong.state, "alerted");
  assert.equal(world.ringGong("stockade"), false, "同一面锣不重复响");
  const foe = world.enemies.find((e) => e.id.startsWith("stockade-"));
  assert.ok(foe && foe.aggro > 20, "锣响后敌人警戒范围扩大");
  assert.equal(world.strikeGong("stockade"), true);
  assert.equal(gong.state, "broken");
  assert.ok(foe.giveUp >= 3, "破锣后敌人应散开/放弃追击");

  // 箭矢可以射中锣：从锣前 2 m 朝锣飞。
  const w2 = createWorld(null);
  const g2 = w2.gongs.find((g) => g.campId === "stockade");
  const events = [];
  const arrow = { id: "gong-arrow", team: "player", owner: "p", x: g2.x - 2, y: g2.y, z: g2.z, vx: 20, vy: 0, vz: 0, ttl: 1, damage: 1 };
  stepArrows([arrow], [], w2.world, 0.2, events);
  assert.ok(events.some((e) => e.kind === "gongHit" && e.campId === "stockade"));

  // 破锣后从门洞穿过 = 过门，不必清光。
  const w3 = createWorld(null);
  w3.strikeGong("stockade");
  const p3 = w3.player.body;
  p3.x = 18;
  p3.z = -98;
  p3.y = heightAt(p3.x, p3.z);
  const control = { forward: 0, right: 0, sprint: false, jump: false, climb: false, attack: false, guard: false, aimYaw: 0, weapon: null };
  const ev3 = w3.update(1 / 60, control);
  const stockade = w3.camps.find((c) => c.id === "stockade");
  assert.equal(stockade.cleared, true, "破锣后过门应算清寨");
  assert.ok(w3.fragments.includes("stockade"));
  assert.ok(w3.enemies.some((e) => e.id.startsWith("stockade-") && !e.dead), "不清光也可以过门");
  assert.ok(ev3.some((e) => e.kind === "camp" && e.state === "cleared"));
});

console.log("世界");

test("体力耗尽、撞墙的提示走事件通道且节流", () => {
  const world = createWorld(null);
  const p = world.player.body;
  p.x = -92;
  p.z = -60; // 湖盆北侧冰斗后壁，与攀爬测试同一个陡坡
  p.y = heightAt(p.x, p.z);
  p.stamina = 1.2;
  const control = {
    forward: 1, right: 0, sprint: false, jump: false, climb: true,
    attack: false, guard: false, aimYaw: Math.PI, weapon: null,
  };
  const texts = [];
  for (let i = 0; i < 180; i++) {
    for (const e of world.update(1 / 60, control)) {
      if (e.kind === "message") texts.push(e.text);
    }
  }
  const exhausted = texts.filter((t) => t.includes("体力耗尽"));
  assert.ok(exhausted.length > 0, "体力耗尽应有可见提示");
  assert.ok(exhausted.length <= 2, `提示应节流，实际 ${exhausted.length} 条`);

  const blockedWorld = {
    heightAt: () => 0, slopeAt: () => 0, walkableAt: () => true,
    waterDepthAt: () => 0, waterLevel: -100, blockedAt: () => true,
  };
  const body = makeBody(0, 0, 0, 100);
  const events = stepBody(body, input({ forward: 1, yaw: 0 }), blockedWorld, 1 / 60);
  assert.ok(events.some((e) => e.kind === "blocked"), "撞墙应发出 blocked 事件供上层提示");
});

test("六个据点、敌人数量正确", () => {
  const world = createWorld(null);
  assert.equal(world.camps.length, CAMPS.length);
  const expected = CAMPS.reduce((n, c) => n + c.enemies.length, 0);
  assert.equal(world.enemies.length, expected);
  assert.ok(world.enemies.every((e) => Number.isFinite(e.body.y)));
});

test("据点内部清剿后存档、检查点前移", () => {
  const world = createWorld(null);
  const camp = world.camps[0];
  // 把玩家挪到据点中心，并直接清掉这伙人，模拟打完。
  const p = world.player.body;
  p.x = camp.x;
  p.z = camp.z;
  p.y = heightAt(camp.x, camp.z);
  for (const enemy of world.enemies) {
    if (enemy.id.startsWith(camp.id + "-")) enemy.dead = true;
  }
  const events = world.update(1 / 60, {
    forward: 0, right: 0, sprint: false, jump: false, climb: false,
    attack: false, guard: false, aimYaw: 0, weapon: null,
  });
  assert.ok(events.some((e) => e.kind === "camp" && e.state === "cleared"));
  assert.ok(camp.cleared);
  assert.deepEqual(world.checkpoint, { x: camp.x, z: camp.z });
});

test("向前走 8 秒不会穿地、不会 NaN、会靠近山脚哨卡", () => {
  const world = createWorld(null);
  const control = {
    forward: 1, right: 0, sprint: false, jump: false, climb: false,
    attack: false, guard: false, aimYaw: Math.PI, weapon: null,
  };
  let engaged = false;
  for (let i = 0; i < 480; i++) {
    const events = world.update(1 / 60, control);
    if (events.some((e) => e.kind === "camp" && e.state === "engaged")) engaged = true;
    assert.ok(Number.isFinite(world.player.body.x));
    assert.ok(Number.isFinite(world.player.body.y));
  }
  assert.ok(world.player.body.z < START.z - 20, `z=${world.player.body.z.toFixed(1)}`);
  assert.ok(engaged, "走到哨卡应触发战斗");
});

test("玩家脱战会缓慢回血，刚挨打时不回", () => {
  const world = createWorld(null);
  const idle = {
    forward: 0, right: 0, sprint: false, jump: false, climb: false,
    attack: false, guard: false, aimYaw: 0, weapon: null,
  };
  world.player.hp = 50;
  world.player.lastHitAt = 0;
  for (let i = 0; i < 120; i++) world.update(1 / 60, idle);
  assert.equal(Math.round(world.player.hp), 50, "刚挨过打，两秒内不回血");

  world.player.lastHitAt = 30;
  for (let i = 0; i < 120; i++) world.update(1 / 60, idle);
  assert.ok(world.player.hp > 55, `脱战两秒应回约 6 点，实际 ${world.player.hp.toFixed(1)}`);
});

test("死亡会回到检查点、未清据点复原", () => {
  const world = createWorld(null);
  world.player.hp = 0;
  world.player.dead = true;
  for (let i = 0; i < 90; i++) {
    world.update(1 / 60, {
      forward: 0, right: 0, sprint: false, jump: false, climb: false,
      attack: false, guard: false, aimYaw: 0, weapon: null,
    });
  }
  assert.equal(world.player.hp, world.player.maxHp);
  assert.ok(!world.player.dead);
  assert.ok(world.enemies.length > 0, "未清据点应复原");
  assert.ok(Math.hypot(world.player.body.x - world.checkpoint.x, world.player.body.z - world.checkpoint.z) < 1);
});

test("存档 v3：键名固定、旧 v2 可迁移、坏档被丢弃", () => {
  assert.equal(SAVE_KEY, "yicun.mountain.save.v3");
  assert.equal(SAVE_KEY_V2, "yicun.mountain.save.v2");
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const world = createWorld(null);
  world.player.body.x = 12;
  world.player.body.z = 180;
  assert.equal(world.save(), true);
  const raw = JSON.parse(store.get(SAVE_KEY));
  assert.equal(raw.version, 3);
  assert.equal(raw.x, 12);
  assert.deepEqual(raw.fragments, []);
  assert.equal(raw.ending, null);

  // 旧 v2 键应能读入，缺的新字段补默认值。
  store.delete(SAVE_KEY);
  store.set(SAVE_KEY_V2, JSON.stringify({ version: 2, x: 3, z: 170, hp: 80, weapon: "spear", cleared: ["foothill"], checkpoint: { x: 3, z: 170 }, playSeconds: 5 }));
  const migrated = createWorld();
  assert.equal(migrated.player.body.x, 3);
  assert.equal(migrated.player.weapon, "spear");
  assert.deepEqual(migrated.fragments, []);
  assert.equal(migrated.ending, null);

  // 未知版本/坏档回退。
  store.set(SAVE_KEY, JSON.stringify({ version: 99, x: 1, z: 1 }));
  assert.equal(migrateSave({ version: 99, x: 1, z: 1 }), null);
  store.set(SAVE_KEY, "{坏数据");
  const second = createWorld();
  assert.equal(second.player.body.x, START.x);
  delete globalThis.localStorage;
});

test("山顶寨：栅栏成圈、门朝南、三间茅屋与望楼确定", () => {
  const o = SUMMIT_OUTPOST;
  assert.equal(o.id, "summit");
  assert.equal(o.radius, 22, "山顶寨扩为 44 m 直径的双层山寨");
  assert.ok(o.stakes.length >= 200, `外墙木桩 ${o.stakes.length} 根`);
  assert.ok(o.innerStakes.length >= 100, `内墙木桩 ${o.innerStakes.length} 根`);
  assert.ok(o.innerRadius < o.radius && o.innerRadius > o.radius * 0.4, "内寨在外墙之内");
  assert.equal(o.huts.length, 3);
  assert.equal(o.fires.length, 1);
  assert.equal(o.crates.length, 3);
  assert.equal(o.annexes.length, 6, "聚义厅/营房/粮仓/马厩/铁匠铺/库房");
  assert.ok(o.annexes.some((a) => a.kind === "hall"), "有聚义厅");
  assert.ok(o.flagpoles.length >= 8, "寨墙旗杆");
  assert.equal(o.cornerTowers.length, 4, "四座角楼");
  assert.equal(o.gateZ, o.z + o.radius, "寨门在南侧圆环上");
  assert.ok(o.tower.deck > o.tower.base + 3.5, "望楼楼板高出地面");
  // 所有木桩都在圆环附近，没有飞出去的。
  for (const s of o.stakes) {
    const d = Math.hypot(s.x - o.x, s.z - o.z);
    assert.ok(Math.abs(d - o.radius) < 0.4, `木桩离圆心 ${d.toFixed(2)}`);
    assert.ok(s.h > 2.1);
  }
  for (const s of o.innerStakes) {
    const d = Math.hypot(s.x - o.x, s.z - o.z);
    assert.ok(Math.abs(d - o.innerRadius) < 0.4, `内墙木桩离圆心 ${d.toFixed(2)}`);
    assert.ok(s.h > 1.6);
  }
  // 茅屋台基都压在自己的场地上，且高过地面。
  for (const h of o.huts) {
    assert.ok(h.padTop > heightAt(h.x, h.z), "台基顶面高于地面");
    assert.ok(h.padBase < h.padTop - 1);
  }
  // 同一个据点生成两次完全一致。
  const again = SUMMIT_OUTPOST.stakes[7];
  assert.equal(again.x, o.stakes[7].x);
  assert.equal(again.h, o.stakes[7].h);
});

test("山顶寨碰撞：门洞放行，寨墙、茅屋、望楼、火堆挡人", () => {
  const o = SUMMIT_OUTPOST;
  const r = 0.3;
  // 门洞中心与两侧净空都能过。
  for (const x of [-2.8, 0, 2.8]) {
    assert.equal(o.blockedAt(x, o.gateZ, r), false, `门洞 x=${x} 应放行`);
  }
  // 圆环其余方向是墙。
  for (const [x, z] of [[o.x, o.z - o.radius], [o.x + o.radius, o.z], [o.x - o.radius, o.z], [o.x + 9, o.z + Math.sqrt(o.radius ** 2 - 81)]]) {
    assert.equal(o.blockedAt(x, z, r), true, `寨墙 (${x},${z}) 应挡人`);
  }
  assert.equal(o.blockedAt(o.x, o.z + o.innerRadius, r), false, "内门放行");
  // 内寨北面不设桩、由聚义厅门脸封口：沿中轴从内门一路走到厅前台阶，厅身本身挡人。
  for (const dz of [2, 5, 8, 10]) {
    assert.equal(o.blockedAt(o.x, o.z - dz, r), false, `中轴 z=${o.z - dz} 应能走到聚义厅前`);
  }
  assert.equal(o.blockedAt(o.x, o.z - 11.2, r), true, "聚义厅门脸挡人");
  // 开口两端的木桩已经在厅身两侧，不能漏人能绕进内寨北侧。
  assert.equal(o.blockedAt(5.2, o.z - o.innerRadius + 0.4, r), true, "聚义厅与内墙之间封死");
  assert.equal(o.blockedAt(o.x + o.innerRadius, o.z, r), true, "内墙挡人");
  // 门柱挡人：紧贴门洞边缘（±(radius·sin(gateHalf)+0.1)）。
  const post = o.radius * Math.sin(o.gateHalf);
  assert.equal(o.blockedAt(post, o.gateZ, r), true, "门柱应挡人");
  assert.equal(o.blockedAt(-post, o.gateZ, r), true, "门柱应挡人");
  // 屋内、望楼脚、火堆、木箱都不能站。
  for (const h of o.huts) assert.equal(o.blockedAt(h.x, h.z, r), true, "茅屋挡人");
  for (const a of o.annexes) assert.equal(o.blockedAt(a.x, a.z, r), true, "功能建筑挡人");
  for (const tw of o.cornerTowers) assert.equal(o.blockedAt(tw.x, tw.z, r), true, "角楼挡人");
  assert.equal(o.blockedAt(o.tower.x, o.tower.z, r), true, "望楼挡人");
  assert.equal(o.blockedAt(o.fires[0].x, o.fires[0].z, r), true, "火堆挡人");
  assert.equal(o.blockedAt(o.crates[0].x, o.crates[0].z, r), true, "木箱挡人");
  // 寨内院子是空的，boss 与弓手出生点不卡碰撞。
  assert.equal(o.blockedAt(o.x, o.z - 2, r), false);
  assert.equal(o.blockedAt(0.4, -149.4, 0.42), false, "匪首出生点不卡");
  assert.equal(o.blockedAt(3.6, -155.2, 0.42), false, "弓手出生点不卡");
  assert.equal(o.inside(o.x, o.z), true);
  assert.equal(o.inside(o.x, o.z + o.radius + 4), false);
});

test("世界碰撞把山顶寨算进去：穿门能进，撞墙被挡", () => {
  const world = createWorld(null);
  // 只测碰撞：把山顶寨标成已清、守军放倒，免得走到半路被匪首拖进战斗。
  world.camps.find((c) => c.id === "summit").cleared = true;
  for (const e of world.enemies) if (e.id.startsWith("summit-")) e.dead = true;
  assert.equal(world.world.blockedAt(0, SUMMIT_OUTPOST.gateZ, 0.3), false, "门洞不挡");
  assert.equal(world.world.blockedAt(SUMMIT_OUTPOST.x, SUMMIT_OUTPOST.z - SUMMIT_OUTPOST.radius, 0.3), true, "北寨墙挡人");
  assert.equal(world.world.blockedAt(SUMMIT_OUTPOST.huts[0].x, SUMMIT_OUTPOST.huts[0].z, 0.3), true, "茅屋挡人");

  const walk = (x, z, yaw, frames) => {
    const p = world.player.body;
    p.x = x;
    p.z = z;
    p.y = heightAt(x, z);
    p.vx = 0; p.vy = 0; p.vz = 0;
    for (let i = 0; i < frames; i++) {
      world.update(1 / 60, {
        forward: 1, right: 0, sprint: false, jump: false, climb: false,
        attack: false, guard: false, aimYaw: yaw, weapon: null,
      });
    }
    return world.player.body;
  };

  // 从寨门外 4 m 朝北（yaw=π 走向 -z）走 3 秒，应穿过门洞进到寨内。
  const inside = walk(0, SUMMIT_OUTPOST.gateZ + 4, Math.PI, 180);
  assert.ok(inside.z < SUMMIT_OUTPOST.gateZ - 3, `应穿过寨门，实际 z=${inside.z.toFixed(2)}`);

  // 从南墙外（x=5，非门洞）朝北走 3 秒，应被寨墙拦在外面。
  const wallZ = SUMMIT_OUTPOST.z + Math.sqrt(SUMMIT_OUTPOST.radius ** 2 - 5 ** 2);
  const stopped = walk(5, wallZ + 4, Math.PI, 180);
  assert.ok(stopped.z > wallZ + 0.2, `应被寨墙挡住，实际 z=${stopped.z.toFixed(2)} 墙在 ${wallZ.toFixed(2)}`);
});

test("山顶匪首：名牌叫「匪首」、唯一且不是杂兵", () => {
  const world = createWorld(null);
  const bosses = world.enemies.filter((e) => e.boss);
  assert.equal(bosses.length, 1);
  assert.equal(bosses[0].name, "匪首");
  assert.ok(bosses[0].maxHp >= 160);
  // 其余敌人都不叫匪首。
  assert.equal(world.enemies.filter((e) => e.name === "匪首").length, 1);
  // 所有敌人出生点都不在寨子碰撞里。
  for (const e of world.enemies) {
    assert.equal(SUMMIT_OUTPOST.blockedAt(e.body.x, e.body.z, 0.42), false, `${e.name} 出生点卡住`);
  }
  // 山顶据点清剿半径要装得下整座寨子。
  const summit = world.camps.find((c) => c.id === "summit");
  assert.ok(summit.radius > SUMMIT_OUTPOST.radius + 6);
});

test("山海图：世界坐标投到全图，北在上、南在下", () => {
  assert.equal(ATLAS_SIZE, 320);
  assert.equal(MINIMAP_SPAN, 150);
  const size = 640;
  const nw = mapPoint(-WORLD_HALF, -WORLD_HALF, size);
  assert.deepEqual(nw, { x: 0, y: 0 });
  const center = mapPoint(0, 0, size);
  assert.deepEqual(center, { x: 320, y: 320 });
  // 山脚（z=+196）在下方，山顶寨（z=-148）在上方。
  const foot = mapPoint(START.x, START.z, size);
  const summit = mapPoint(0, -148, size);
  assert.ok(foot.y > summit.y);
  assert.ok(summit.y > 0 && summit.y < size / 2);
});

test("四兵器各四招轮换，换兵器从看家招重新起手", () => {
  const weapons = ["sword", "spear", "whip", "bow"];
  for (const weapon of weapons) {
    assert.equal(moveCount(weapon), 4, `${weapon} 应有 4 招`);
    const names = WEAPON_MOVES[weapon].map((m) => m.name);
    assert.equal(new Set(names).size, 4, `${weapon} 招式名不应重复`);
    for (const move of WEAPON_MOVES[weapon]) {
      // 手部朝向轨必须首尾闭合（出招收招回到站姿），且采样值有限。
      assert.deepEqual(move.hand[0].slice(1), move.hand[move.hand.length - 1].slice(1));
      for (let i = 0; i <= 10; i++) {
        assert.ok(sampleHand(move.hand, i / 10).every(Number.isFinite));
      }
    }
    const fighter = makeFighter({ id: "m", team: "player", x: 0, z: 0, y: 0, weapon });
    const seen = [];
    for (let i = 0; i < 5; i++) {
      fighter.phase = "idle";
      fighter.cooldown = 0;
      assert.equal(startAttack(fighter, 0), true);
      seen.push(moveSpec(weapon, fighter.strike).name);
    }
    assert.deepEqual(seen, [names[0], names[1], names[2], names[3], names[0]]);
    // 负数/越界序号按取模回绕，不返回 undefined。
    assert.equal(moveSpec(weapon, -1).name, names[3]);
    assert.equal(moveSpec(weapon, 7).name, names[3]);
  }
});

console.log("WP5 隐藏点与神龛");

test("WP5 隐藏点：3 座神龛 + 6 件遗物，位置合法且与主路/据点保持距离", () => {
  assert.equal(SECRET_SHRINES.length, 3);
  assert.equal(SECRET_RELICS.length, 6);
  assert.equal(SECRETS.length, 9);
  assert.equal(new Set(SECRETS.map((s) => s.id)).size, 9);
  assert.equal(new Set(SECRETS.map((s) => s.name)).size, 9);
  const clearings = [
    ...CAMPS.map((camp) => ({
      x: camp.x,
      z: camp.z,
      radius: camp.id === SUMMIT_OUTPOST.id ? SUMMIT_OUTPOST.radius + 6 : camp.radius * 0.42,
    })),
    { x: START.x, z: START.z, radius: 13 },
  ];
  const scatter = scatterProps(clearings);
  const kinds = new Set();
  for (const s of SECRETS) {
    assert.equal(secretById(s.id), s);
    assert.ok(walkableAt(s.x, s.z), `${s.id} 不可走`);
    assert.equal(inWater(s.x, s.z), false, `${s.id} 落水`);
    assert.equal(scatter.blockedAt(s.x, s.z, 1.3), false, `${s.id} 被树石挡住`);
    assert.equal(SUMMIT_OUTPOST.blockedAt(s.x, s.z, 1.3), false, `${s.id} 在山顶寨墙里`);
    assert.ok(pathDistanceAt(s.x, s.z) >= 12, `${s.id} 离主路太近 ${pathDistanceAt(s.x, s.z).toFixed(1)}`);
    assert.ok(Math.abs(secretY(s) - heightAt(s.x, s.z)) < 1e-9, `${s.id} 高度应现取 heightAt`);
    for (const camp of CAMPS) {
      const d = Math.hypot(s.x - camp.x, s.z - camp.z);
      assert.ok(d > camp.radius + 4.5, `${s.id} 离据点 ${camp.id} 太近 ${d.toFixed(1)}`);
    }
    if (s.kind === "shrine") {
      assert.equal(s.clue, "smoke-column", `${s.id} 神龛线索应为直烟柱`);
      assert.ok(s.radius >= 4 && s.radius <= 6);
      assert.ok(s.lines.length >= 1 && s.lines.length <= 2);
    } else {
      assert.equal(s.clue, "birds", `${s.id} 遗物线索应为盘旋鸟群`);
      assert.ok(s.radius >= 3 && s.radius <= 5);
      kinds.add(s.kind);
      assert.ok(s.lines.length >= 3 && s.lines.length <= 5, `${s.id} 文本 ${s.lines.length} 句`);
      assert.ok(s.lines.every((line) => typeof line === "string" && line.length >= 6));
    }
  }
  assert.deepEqual([...kinds].sort(), ["bones", "gourd", "stele"]);
  // 80 m 启用上限的几何上界：任意站位同时启用的隐藏点里，道具合并网格（神龛 4 / 石碑 2 / 葫芦 2 / 遗骨 1）+ 每条线索 1 个薄实例面，最坏 ≤ 20 draw call。
  const PROP_MESHES = { shrine: 4, stele: 2, gourd: 2, bones: 1 };
  let worst = 0;
  let worstIds = [];
  for (let x = -110; x <= 110; x += 3) {
    for (let z = -190; z <= 210; z += 3) {
      let calls = 0;
      let ids = [];
      for (const s of SECRETS) {
        if (Math.hypot(s.x - x, s.z - z) <= 80) {
          calls += PROP_MESHES[s.kind] + 1;
          ids.push(s.id);
        }
      }
      if (calls > worst) { worst = calls; worstIds = ids; }
    }
  }
  assert.ok(worst <= 20, `最坏 draw call 上界 ${worst} 应 ≤ 20（${worstIds.join(", ")}）`);
  // 线索颜色/声音分工：神龛直烟柱、遗物鸟群，互不重复。
  assert.equal(SECRET_SHRINES.every((s) => s.clue === "smoke-column"), true);
  assert.equal(SECRET_RELICS.every((s) => s.clue === "birds"), true);
  // 升级只有血/体力/箭袋三项，没有第五招。
  assert.deepEqual([...SHRINE_STATS].sort(), ["hp", "quiver", "stamina"]);
  assert.deepEqual(shrineBonuses({}), { maxHp: 100, maxStamina: 100, quiverCap: BASE_QUIVER });
  assert.equal(isShrineStat("hp") && isShrineStat("stamina") && isShrineStat("quiver"), true);
  assert.equal(isShrineStat("move5"), false);
  // 读档清洗：未知/越界的神龛与隐藏点被丢掉。
  assert.deepEqual(sanitizeShrine({ "shrine-foot": 2, "shrine-creek": 9, bogus: 1 }), { "shrine-foot": 2 });
  assert.deepEqual(sanitizeHidden(["relic-stele-foothill", "ghost", "relic-stele-foothill"]), ["relic-stele-foothill"]);
});

test("WP5：开关关闭时不触发；开启后遗物入档、神龛存档回气、刷新后保留、重置清空", () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const idle = { forward: 0, right: 0, sprint: false, jump: false, climb: false, attack: false, guard: false, aimYaw: 0, weapon: null };
  const place = (world, x, z) => {
    const b = world.player.body;
    b.x = x; b.z = z; b.y = heightAt(x, z); b.vx = 0; b.vy = 0; b.vz = 0;
  };
  const relic = SECRET_RELICS[0];
  const shrine = SECRET_SHRINES[0];

  // 1) 默认关闭：站到遗物/神龛上也不触发，主线状态（路引/检查点）不变。
  const off = createWorld(null);
  assert.equal(off.secretsEnabled, false);
  place(off, relic.x, relic.z);
  assert.equal(off.update(1 / 60, idle).some((e) => e.kind === "relic"), false);
  place(off, shrine.x, shrine.z);
  assert.equal(off.update(1 / 60, idle).some((e) => e.kind === "shrine"), false);
  assert.equal(off.hidden.length, 0);
  assert.deepEqual(off.shrine, {});
  assert.equal(off.fragments.length, 0);
  assert.deepEqual(off.checkpoint, { x: START.x, z: START.z });

  // 2) 打开开关：走到遗物 → 一次发现事件入档；再站一帧不重复触发。
  const world = createWorld(null, true);
  assert.equal(world.secretsEnabled, true);
  assert.equal(world.fragments.length, 0, "主线不依赖隐藏点");
  place(world, relic.x, relic.z);
  const relicEvents = world.update(1 / 60, idle).filter((e) => e.kind === "relic");
  assert.equal(relicEvents.length, 1);
  assert.equal(relicEvents[0].id, relic.id);
  assert.equal(relicEvents[0].relicKind, relic.kind);
  assert.deepEqual([...relicEvents[0].lines], [...relic.lines]);
  assert.deepEqual(world.hidden, [relic.id]);
  assert.ok(world.notes.includes(relic.id));
  assert.equal(world.update(1 / 60, idle).some((e) => e.kind === "relic"), false);

  // 3) 受伤后走进神龛：回满气血、检查点移到神龛、首次待选升级。
  world.player.hp = 30;
  world.player.body.hp = 30;
  place(world, shrine.x, shrine.z);
  const shrineEvents = world.update(1 / 60, idle).filter((e) => e.kind === "shrine");
  assert.equal(shrineEvents.length, 1);
  assert.equal(shrineEvents[0].id, shrine.id);
  assert.equal(shrineEvents[0].first, true);
  assert.equal(shrineEvents[0].pending, true);
  assert.equal(world.shrine[shrine.id], 0);
  assert.equal(world.player.hp, world.player.maxHp);
  assert.deepEqual(world.checkpoint, { x: shrine.x, z: shrine.z });
  // 离开再进：再次回气，但不再是首次；升级仍待选。
  place(world, shrine.x, shrine.z + 24);
  world.update(1 / 60, idle);
  world.player.hp = 40;
  world.player.body.hp = 40;
  place(world, shrine.x, shrine.z);
  const again = world.update(1 / 60, idle).filter((e) => e.kind === "shrine");
  assert.equal(again.length, 1);
  assert.equal(again[0].first, false);
  assert.equal(again[0].pending, true);
  assert.equal(world.player.hp, world.player.maxHp);

  // 4) 一次性升级：选气血 → 上限 +25 并当刻补满；再选/非法项/别的龛一律拒绝。
  assert.equal(world.upgradeShrine(shrine.id, "hp"), true);
  assert.equal(world.shrine[shrine.id], SHRINE_STAT_CODE.hp);
  assert.equal(world.player.maxHp, 100 + SHRINE_UPGRADE.hp);
  assert.equal(world.player.hp, world.player.maxHp);
  assert.equal(world.player.body.maxHp, world.player.maxHp);
  assert.equal(world.upgradeShrine(shrine.id, "stamina"), false);
  assert.equal(world.upgradeShrine("shrine-cliff", "hp"), false);
  assert.equal(world.upgradeShrine(relic.id, "hp"), false);
  assert.equal(world.upgradeShrine(shrine.id, "fifth-move"), false);
  assert.equal(world.upgradeShrine(shrine.id, "hp"), false);

  // 5) 存档 → 刷新（createWorld(undefined, true) 读 localStorage）：隐藏点/神龛/加成保留。
  assert.equal(world.save(), true);
  const raw = JSON.parse(store.get(SAVE_KEY));
  assert.deepEqual(raw.hidden, [relic.id]);
  assert.equal(raw.shrine[shrine.id], SHRINE_STAT_CODE.hp);
  const loaded = createWorld(undefined, true);
  assert.deepEqual(loaded.hidden, [relic.id]);
  assert.equal(loaded.shrine[shrine.id], SHRINE_STAT_CODE.hp);
  assert.equal(loaded.player.maxHp, 125);
  assert.equal(loaded.player.hp, 125);
  assert.deepEqual(loaded.checkpoint, { x: shrine.x, z: shrine.z });
  // 刷新后不重复发现遗物；再过神龛只回气、不再弹待选。
  place(loaded, relic.x, relic.z);
  assert.equal(loaded.update(1 / 60, idle).some((e) => e.kind === "relic"), false);
  place(loaded, shrine.x, shrine.z);
  const loadedShrine = loaded.update(1 / 60, idle).filter((e) => e.kind === "shrine");
  assert.equal(loadedShrine.length, 1);
  assert.equal(loadedShrine[0].first, false);
  assert.equal(loadedShrine[0].pending, false);

  // 6) 重新开始：路引/笔记/隐藏点/神龛/结局/加成全部清空。
  loaded.awardFragment("foot");
  loaded.setEnding("give");
  loaded.reset();
  assert.deepEqual(loaded.hidden, []);
  assert.deepEqual(loaded.notes, []);
  assert.deepEqual(loaded.fragments, []);
  assert.equal(loaded.ending, null);
  assert.deepEqual(loaded.shrine, {});
  assert.equal(loaded.player.maxHp, 100);
  assert.equal(loaded.player.hp, 100);
  assert.equal(loaded.player.body.maxStamina, 100);
  assert.equal(loaded.quiver.cap, BASE_QUIVER);
  assert.equal(loaded.quiver.count, BASE_QUIVER);
  delete globalThis.localStorage;
});

test("WP5 神龛升级：体力上限真能回满、箭袋上限生效且缺箭时只限玩家自己的弓", () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const idle = { forward: 0, right: 0, sprint: false, jump: false, climb: false, attack: false, guard: false, aimYaw: 0, weapon: null };
  const place = (world, x, z) => {
    const b = world.player.body;
    b.x = x; b.z = z; b.y = heightAt(x, z); b.vx = 0; b.vy = 0; b.vz = 0;
  };
  const world = createWorld(null, true);

  // 第二座神龛选体力：上限 100 → 125，且 stepBody 的回复真的能回到新上限。
  place(world, SECRET_SHRINES[1].x, SECRET_SHRINES[1].z);
  world.update(1 / 60, idle);
  assert.equal(world.upgradeShrine(SECRET_SHRINES[1].id, "stamina"), true);
  assert.equal(world.player.body.maxStamina, 125);
  assert.equal(world.player.body.stamina, 125);
  const body = world.player.body;
  body.stamina = 0;
  const terrain = realWorld();
  for (let i = 0; i < 720; i++) stepBody(body, input(), terrain, 1 / 60);
  assert.ok(body.stamina > 118 && body.stamina <= 125.001, `体力应回到新上限，实际 ${body.stamina.toFixed(1)}`);

  // 刷新后体力上限保留。
  world.save();
  const loaded = createWorld(undefined, true);
  assert.equal(loaded.player.body.maxStamina, 125);
  assert.equal(loaded.player.body.stamina, 125);

  // 第三座神龛选箭袋：上限 12 → 18，当前箭数同步 +6。
  place(loaded, SECRET_SHRINES[2].x, SECRET_SHRINES[2].z);
  loaded.update(1 / 60, idle);
  assert.equal(loaded.quiver.cap, BASE_QUIVER);
  assert.equal(loaded.quiver.count, BASE_QUIVER);
  assert.equal(loaded.upgradeShrine(SECRET_SHRINES[2].id, "quiver"), true);
  assert.equal(loaded.quiver.cap, BASE_QUIVER + SHRINE_UPGRADE.quiver);
  assert.equal(loaded.quiver.count, BASE_QUIVER + SHRINE_UPGRADE.quiver);

  // 玩家持弓连射 60 秒：开关打开时耗箭、回箭封顶新上限，射出的箭比关闭时少；升级后更多。
  const volley = (secrets, quiverUpgrade) => {
    const w = createWorld(null, secrets);
    if (quiverUpgrade) {
      w.setSecretsEnabled(true);
      place(w, SECRET_SHRINES[2].x, SECRET_SHRINES[2].z);
      w.update(1 / 60, idle);
      assert.equal(w.upgradeShrine(SECRET_SHRINES[2].id, "quiver"), true);
    }
    w.setWeapon("bow");
    const ctrl = { ...idle, attack: true, aimYaw: Math.PI };
    let shots = 0;
    let minCount = 999;
    let maxCap = 0;
    const seenArrows = new Set();
    for (let i = 0; i < 3600; i++) {
      w.update(1 / 60, ctrl);
      // 只数真正发射出去的箭（箭袋空时那一箭被拦下，不会生成箭矢）。
      for (const a of w.arrows) {
        if (!seenArrows.has(a.id)) {
          seenArrows.add(a.id);
          shots++;
        }
      }
      minCount = Math.min(minCount, w.quiver.count);
      maxCap = Math.max(maxCap, w.quiver.cap);
    }
    return { shots, minCount, maxCap };
  };
  const infinite = volley(false, false);
  const base = volley(true, false);
  const upgraded = volley(true, true);
  assert.equal(infinite.maxCap, BASE_QUIVER);
  assert.ok(infinite.shots >= 30, `关闭开关时弓不耗箭，60 秒应射出不少箭，实际 ${infinite.shots}`);
  assert.equal(base.maxCap, BASE_QUIVER);
  assert.ok(base.minCount >= 0 && base.minCount <= 2, `连射应把箭袋打到见底，最低 ${base.minCount}`);
  assert.ok(base.shots < infinite.shots, `耗箭后连射总数应更少：${base.shots} vs ${infinite.shots}`);
  assert.equal(upgraded.maxCap, BASE_QUIVER + SHRINE_UPGRADE.quiver);
  assert.ok(upgraded.shots > base.shots, `箭袋升级后同时间应多射：${upgraded.shots} vs ${base.shots}`);
  delete globalThis.localStorage;
});

test("WP5 音频：神龛钵音、遗物三音磬、升级两音与路引/铜锣互不混淆", () => {
  const shrine = soundForWorldEvent({ kind: "shrine", id: "shrine-foot", name: "n", first: true, pending: true });
  const relic = soundForWorldEvent({ kind: "relic", id: "relic-stele-foothill", name: "n", relicKind: "stele", lines: [] });
  const fragment = soundForWorldEvent({ kind: "fragment", id: "foot", title: "t", text: "x" });
  const gong = soundForWorldEvent({ kind: "gong", campId: "stockade", state: "alerted" });
  assert.equal(shrine, "shrineBell");
  assert.equal(relic, "relicFind");
  assert.equal(fragment, null);
  assert.equal(gong, "gong");
  assert.equal(new Set([shrine, relic, gong]).size, 3);
});

// ——— WP6：盾匪 / 快刀手 / 群战导演 / 种子 PRNG ———

test("WP6 高度场冻结：terrain.ts 黄金哈希不变", () => {
  assert.equal(heights.length, 66049);
  let h = 0x811c9dc5 >>> 0;
  for (let i = 0; i < heights.length; i++) {
    const q = Math.round(heights[i] * 1000) | 0;
    h ^= q & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
    h ^= (q >>> 8) & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
    h ^= (q >>> 16) & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
    h ^= (q >>> 24) & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  assert.equal((h >>> 0).toString(16).padStart(8, "0"), "4c7322f4", "terrain.ts 高度场被改动：WP1–WP6 不许碰地形");
  assert.equal(Math.round(heightAt(START.x, START.z) * 1000), 5282);
  assert.equal(Math.round(heightAt(-200, -150) * 1000), 5994);
});

test("WP6 种子 PRNG：同种子同序列，判定路径无 Math.random", () => {
  assert.equal(seed("creek-ford", "ai", 0, 0), 341301573);
  assert.equal(seed("creek-ford", "ai", 0, 0), seed("creek-ford", "ai", 0, 0));
  assert.notEqual(seed("creek-ford", "ai", 1, 0), seed("creek-ford", "ai", 0, 0));
  assert.notEqual(seed("cliff-pass", "ai", 0, 0), seed("creek-ford", "ai", 0, 0));
  assert.equal(hashSeed("a", 1, "b"), hashSeed("a", 1, "b"));
  const seq1 = Array.from({ length: 5 }, rngFrom(seed("creek-ford", "ai", 0, 0)));
  const seq2 = Array.from({ length: 5 }, rngFrom(seed("creek-ford", "ai", 0, 0)));
  assert.deepEqual(seq1, seq2, "同种子必须同序列");
  assert.ok(Math.abs(seq1[0] - 0.92363) < 1e-5, `首值变了：${seq1[0]}`);
  const seq3 = Array.from({ length: 5 }, rngFrom(seed("creek-ford", "ai", 1, 0)));
  assert.notDeepEqual(seq1, seq3);
  // nextRandom 纯函数：不改入参，值落在 [0,1)
  const s0 = 12345;
  const r1 = nextRandom(s0);
  assert.equal(s0, 12345);
  assert.equal(r1.state, nextRandom(s0).state);
  assert.equal(r1.value, nextRandom(s0).value);
  assert.ok(r1.value >= 0 && r1.value < 1);
  let sum = 0;
  let state = hashSeed("dist");
  for (let i = 0; i < 1000; i++) {
    const step = nextRandom(state);
    state = step.state;
    sum += step.value;
  }
  assert.ok(sum / 1000 > 0.45 && sum / 1000 < 0.55, `分布均值应接近 0.5，实际 ${(sum / 1000).toFixed(3)}`);
  // 静态扫描：判定路径（含 rng/director/world/combat/secrets/physics）去注释后不得出现 Math.random。
  const strip = (p) =>
    readFileSync(new URL(p, import.meta.url), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
  for (const file of [
    "../../src/mountain/combat.ts",
    "../../src/mountain/world.ts",
    "../../src/mountain/director.ts",
    "../../src/mountain/rng.ts",
    "../../src/mountain/secrets.ts",
    "../../src/mountain/physics.ts",
    "../../src/mountain/weather.ts",
    "../../src/mountain/music.ts",
    "../../src/mountain/lessons.ts",
  ]) {
    assert.equal(/Math\s*\.\s*random/.test(strip(file)), false, `${file} 判定路径不应出现 Math.random`);
  }
});

test("WP6 功能开关：默认关仍是 16 人原编组；打开后溪谷渡口出盾匪、断崖隘口出快刀手", () => {
  const base = createWorld(null, false, false);
  assert.equal(base.enemiesEnabled, false);
  assert.equal(base.enemies.length, 16);
  assert.deepEqual(base.enemies.map((e) => e.kind), CAMPS.flatMap((c) => c.enemies.map((e) => e.kind)));
  assert.equal(base.enemies.some((e) => e.kind === "shield-bandit" || e.kind === "swift-bandit"), false);
  assert.equal(base.enemies.some((e) => e.name === "盾匪" || e.name === "快刀手"), false);

  assert.equal(campEnemies(CAMPS[2], false)[1].kind, "saber-bandit");
  assert.equal(campEnemies(CAMPS[2], true)[1].kind, "shield-bandit");
  assert.equal(campEnemies(CAMPS[3], false)[2].kind, "saber-bandit");
  assert.equal(campEnemies(CAMPS[3], true)[2].kind, "swift-bandit");

  const on = createWorld(null, false, true);
  assert.equal(on.enemiesEnabled, true);
  assert.equal(on.enemies.length, 16, "只换种类不改人数");
  assert.deepEqual(on.enemies.map((e) => e.id), base.enemies.map((e) => e.id));
  const shield = on.enemies.find((e) => e.kind === "shield-bandit");
  const swift = on.enemies.find((e) => e.kind === "swift-bandit");
  assert.ok(shield && swift);
  assert.ok(shield.id.startsWith("creek-ford-"));
  assert.ok(swift.id.startsWith("cliff-pass-"));
  assert.equal(shield.name, "盾匪");
  assert.equal(swift.name, "快刀手");
  assert.equal(shield.weapon, "sword");
  assert.equal(swift.weapon, "sword");
  assert.equal(shield.hp, 110);
  assert.equal(swift.hp, 85);
  assert.equal(shield.shield, true);
  assert.equal(shield.shieldBroken, 0);
  for (const e of [shield, swift]) {
    assert.ok(walkableAt(e.body.x, e.body.z), `${e.name} 出生点必须可走`);
    assert.ok(e.body.y >= LAKE.level || waterDepthAt(e.body.x, e.body.z) < 0.8, "不能生在深水里");
  }

  // 运行时开关：关 → 开 → 关，编组与基线一致。
  base.setEnemiesEnabled(true);
  assert.equal(base.enemiesEnabled, true);
  assert.equal(base.enemies.filter((e) => e.kind === "shield-bandit").length, 1);
  assert.equal(base.enemies.filter((e) => e.kind === "swift-bandit").length, 1);
  assert.equal(base.enemies.length, 16);
  base.setEnemiesEnabled(false);
  assert.equal(base.enemiesEnabled, false);
  assert.deepEqual(base.enemies.map((e) => e.kind), CAMPS.flatMap((c) => c.enemies.map((e) => e.kind)));
  assert.equal(base.enemies.length, 16);
});

test("WP6 盾匪：正面轻击/箭矢被盾挡，重击、绕后、鞭扫破防，硬直时盾护不住", () => {
  const world = flatDuelWorld();
  const strike = ({ x = 0, z = 1.5, weapon = "sword", heavy = false, kind = "normal", targetStagger = 0 } = {}) => {
    const attacker = makeFighter({ id: "p", kind: "player", team: "player", x, z, y: 0, weapon });
    const target = makeFighter({ id: "shield-0", kind: "shield-bandit", name: "盾匪", team: "bandit", x: 0, z: 0, y: 0, weapon: "sword", hp: 100 });
    attacker.yaw = Math.atan2(-x, -z);
    target.yaw = 0; // 面向 +z：攻击者位于 +z 一侧时算正面
    attacker.attackKind = kind;
    attacker.heavy = heavy;
    target.stagger = targetStagger;
    const events = [];
    resolveMelee(attacker, [attacker, target], world, events);
    return { attacker, target, events };
  };

  // 正面轻击：被盾挡，零伤害，攻击者反震。
  const light = strike();
  assert.ok(light.events.some((e) => e.kind === "shieldBlock"), "正面轻击应被盾挡");
  assert.equal(light.events.some((e) => e.kind === "hit"), false);
  assert.equal(light.target.hp, 100);
  assert.equal(light.target.shieldBroken, 0);
  assert.ok(light.attacker.stagger > 0, "被盾挡会反震");
  assert.equal(soundForWorldEvent(light.events.find((e) => e.kind === "shieldBlock")), "shieldBlock");

  // 举盾走位时盾仍正对玩家（侧移/绕环不会把背露给正面站着的玩家）。
  const faceBandit = makeFighter({ id: "face-0", kind: "shield-bandit", team: "bandit", x: 0, z: 1.4, y: 0, weapon: "sword", hp: 110, aggro: 999, leash: 999 });
  faceBandit.yaw = Math.PI; // 面向南边的玩家（-z）：atan2(0, -1.4) = π
  const facePlayer = makeFighter({ id: "face-p", kind: "player", team: "player", x: 0, z: 0, y: 0, weapon: "sword" });
  facePlayer.yaw = 0;
  let faceErr = 0;
  for (let i = 0; i < 90; i++) {
    const tick = [];
    stepFighter(faceBandit, [facePlayer, faceBandit], world, 1 / 60, tick);
    updateAI(faceBandit, facePlayer, [facePlayer, faceBandit], world, 1 / 60, tick);
    const toPlayer = Math.atan2(facePlayer.body.x - faceBandit.body.x, facePlayer.body.z - faceBandit.body.z);
    let gap = Math.abs(toPlayer - faceBandit.yaw);
    while (gap > Math.PI) gap = Math.abs(gap - Math.PI * 2);
    faceErr = Math.max(faceErr, gap);
  }
  assert.ok(faceErr < 0.15, `盾匪走位时应保持正面朝玩家，最大偏角 ${faceErr.toFixed(3)} rad`);
  assert.ok(Math.abs(faceBandit.body.x) > 0.2, "盾匪进入射程后应会侧移（不是站桩）");

  // 正面重击（长按斩）：破盾 + 伤害。
  const heavy = strike({ heavy: true, kind: "break" });
  assert.ok(heavy.events.some((e) => e.kind === "shieldBreak"), "重击应破盾");
  assert.ok(heavy.events.some((e) => e.kind === "hit"));
  assert.equal(heavy.target.hp, 100 - Math.round(26 * 1.35));
  assert.ok(heavy.target.shieldBroken > 0 && heavy.target.shieldBroken <= SHIELD_BREAK_TIME);
  assert.ok(heavy.target.stagger > 0);
  assert.equal(soundForWorldEvent(heavy.events.find((e) => e.kind === "shieldBreak")), "shieldBreak");

  // 盾破后（SHIELD_BREAK_TIME 内）正面轻击能打中；超时后盾重新举起。
  const afterBreak = strike();
  afterBreak.target.shieldBroken = 1.5;
  afterBreak.events.length = 0;
  afterBreak.target.hp = 100;
  resolveMelee(afterBreak.attacker, [afterBreak.attacker, afterBreak.target], world, afterBreak.events);
  assert.ok(afterBreak.events.some((e) => e.kind === "hit"), "破盾窗口内正面轻击应命中");
  assert.equal(afterBreak.target.hp, 100 - 26);
  const duringBreak = heavy.target;
  for (let i = 0; i < 200; i++) stepFighter(duringBreak, [duringBreak], world, 1 / 60, []);
  assert.equal(duringBreak.shieldBroken, 0, "SHIELD_BREAK_TIME 后盾应重新举起");

  // 侧面与背后：盾只护正面 ±60°，侧/后直接命中。
  const flank = strike({ x: 1.5, z: 0 });
  assert.equal(flank.events.some((e) => e.kind === "shieldBlock"), false, "侧面不该被盾挡");
  assert.ok(flank.events.some((e) => e.kind === "hit"));
  assert.equal(flank.target.hp, 100 - 26);
  const rear = strike({ x: 0, z: -1.5 });
  assert.equal(rear.events.some((e) => e.kind === "shieldBlock"), false, "背后不该被盾挡");
  assert.ok(rear.events.some((e) => e.kind === "hit"));
  assert.equal(rear.target.hp, 100 - 26);

  // 鞭扫（正面轻挥）：无视盾挡，直接破盾并命中。
  const whip = strike({ weapon: "whip" });
  assert.ok(whip.events.some((e) => e.kind === "shieldBreak"), "鞭扫应破盾");
  assert.ok(whip.events.some((e) => e.kind === "hit"));
  assert.equal(whip.target.hp, 100 - 26);
  assert.ok(whip.target.shieldBroken > 0);

  // 被弹反/打崩硬直时，盾仍然护着正面（弹反不能变成绕盾捷径；破盾靠重击/鞭扫/绕侧）。
  const staggered = strike({ targetStagger: 0.6 });
  assert.ok(staggered.events.some((e) => e.kind === "shieldBlock"), "硬直中盾仍护正面");
  assert.equal(staggered.target.hp, 100);
  // 处决（破绽满且硬直）绕开盾：tryExecute 直接带走。
  const execTarget = makeFighter({ id: "shield-exec", kind: "shield-bandit", team: "bandit", x: 0, z: 0, y: 0, weapon: "sword", hp: 100 });
  execTarget.stagger = 1;
  execTarget.executable = 1;
  execTarget.posture = execTarget.postureMax;
  const execPlayer = makeFighter({ id: "exec-p", kind: "player", team: "player", x: 0, z: 1.2, y: 0, weapon: "sword" });
  execPlayer.yaw = Math.PI;
  const execEvents = [];
  assert.equal(tryExecute(execPlayer, [execPlayer, execTarget], world, execEvents), true, "对盾匪的处决应绕开盾");
  assert.equal(execTarget.dead, true);

  // 箭矢：正面被盾挡、侧面命中。
  const shoot = (shooterX, shooterZ) => {
    const shooter = makeFighter({ id: "archer-p", kind: "player", team: "player", x: shooterX, z: shooterZ, y: 0, weapon: "bow" });
    const target = makeFighter({ id: "shield-arrow", kind: "shield-bandit", team: "bandit", x: 0, z: 0, y: 0, weapon: "sword", hp: 100 });
    target.yaw = 0;
    const arrows = [launchArrow("arrow-test", shooter, { x: target.body.x, y: target.body.y + 1.05, z: target.body.z }, 20)];
    const events = [];
    for (let i = 0; i < 240 && arrows.length; i++) stepArrows(arrows, [shooter, target], world, 1 / 60, events);
    return { target, events };
  };
  const frontArrow = shoot(0, 4);
  assert.ok(frontArrow.events.some((e) => e.kind === "shieldBlock"), "正面箭矢应被盾挡");
  assert.equal(frontArrow.events.some((e) => e.kind === "arrowHit"), false);
  assert.equal(frontArrow.target.hp, 100);
  const sideArrow = shoot(4, 0);
  assert.ok(sideArrow.events.some((e) => e.kind === "arrowHit"), "侧面箭矢应命中");
  assert.ok(sideArrow.target.hp < 100);
  assert.equal(sideArrow.events.some((e) => e.kind === "shieldBlock"), false);
});

test("WP6 快刀手：一套三连斩（续斩不刷新名额），弹反断连并长冷却，翻滚无敌帧可躲", () => {
  const world = flatDuelWorld();
  const dt = 1 / 60;
  const makeDuel = () => {
    const enemy = makeFighter({
      id: "swift-0", kind: "swift-bandit", name: "快刀手", team: "bandit",
      x: 0, z: 0, y: 0, weapon: "sword", hp: 85, damageScale: 1.1, aggro: 999, leash: 999,
    });
    const player = makeFighter({ id: "player", kind: "player", team: "player", x: 0, z: 1.4, y: 0, weapon: "sword", hp: 100000 });
    player.yaw = Math.PI;
    enemy.yaw = 0;
    return { enemy, player, fighters: [player, enemy] };
  };
  const run = (mode, seconds) => {
    const { enemy, player, fighters } = makeDuel();
    const events = [];
    const starts = [];
    let prevPhase = "idle";
    let t = 0;
    let parryAt = -1;
    let parryCombo = null;
    while (t < seconds && !player.dead) {
      if (mode === "guard") {
        player.guard = true;
        player.guardAge = 1;
      }
      if (mode === "parry" && enemy.phase === "windup" && enemy.timer <= 0.1 && !player.guard) {
        player.guard = true;
        player.guardAge = 0;
      }
      if (mode === "roll" && enemy.phase === "windup" && enemy.timer <= 0.08 && player.rollTimer <= 0) {
        player.body.stamina = 100;
        startRoll(player, Math.PI);
      }
      const tick = [];
      stepFighter(enemy, fighters, world, dt, tick);
      updateAI(enemy, player, fighters, world, dt, tick);
      stepFighter(player, fighters, world, dt, tick);
      for (const ev of tick) {
        events.push({ ...ev, t });
        if (ev.kind === "parry" && parryAt < 0) {
          parryAt = t;
          parryCombo = enemy.comboLeft;
        }
      }
      if (enemy.phase === "windup" && prevPhase !== "windup") starts.push(t);
      prevPhase = enemy.phase;
      t += dt;
    }
    return { enemy, player, events, starts, parryAt, parryCombo };
  };

  // 普通对砍：首斩 + 续斩共三刀，间隔很短；三刀后进入长冷却。
  const plain = run("none", 6);
  assert.ok(plain.starts.length >= 4, `6 秒内应至少打出 4 次起手（含连招），实际 ${plain.starts.length}`);
  assert.equal(SWIFT_COMBO, 3);
  // 一刀总时长 0.7 s + 续斩间隙 0.06 s + 1~2 帧量化 ≈ 0.82 s；远小于长冷却 1.15 s。
  assert.ok(plain.starts[1] - plain.starts[0] < 0.95, `续斩应紧接上一刀，实际隔 ${(plain.starts[1] - plain.starts[0]).toFixed(2)}s`);
  assert.ok(plain.starts[2] - plain.starts[1] < 0.95, `第三刀应紧接第二刀，实际隔 ${(plain.starts[2] - plain.starts[1]).toFixed(2)}s`);
  assert.ok(plain.starts[3] - plain.starts[2] > SWIFT_COOLDOWN + 0.5, `第三刀收招后应等长冷却 ≥ ${SWIFT_COOLDOWN}s，实际 ${(plain.starts[3] - plain.starts[2]).toFixed(2)}s`);
  const plainHits = plain.events.filter((e) => e.kind === "hit" && e.target === "player");
  const earlyHits = plainHits.length;
  assert.ok(earlyHits >= 3, `第一套连招应命中 3 刀，实际 ${earlyHits}`);
  assert.equal(plain.player.hp, 100000 - plainHits.reduce((n, e) => n + e.damage, 0));

  // 弹反：第一刀被弹反 → 攻击者硬直、连招清零、不刷新续斩；下一刀要等硬直与冷却之后。
  const parried = run("parry", 6);
  assert.ok(parried.parryAt >= 0, "应触发弹反");
  assert.equal(parried.parryCombo, 0, "弹反应打断快刀手连招");
  const afterParry = parried.starts.filter((s) => s > parried.parryAt + 1e-6);
  assert.ok(afterParry.length >= 1, "弹反后快刀手应能重新起手");
  assert.ok(afterParry[0] - parried.parryAt >= 0.85, `弹反硬直期间不该起手：隔 ${(afterParry[0] - parried.parryAt).toFixed(2)}s`);
  const hitsBeforeRecover = parried.events.filter((e) => e.kind === "hit" && e.target === "player" && afterParry.length === 0);
  assert.equal(hitsBeforeRecover.length, 0);
  // 第一套连招被弹反打断：弹反后到长冷却结束前不会出现连珠三刀。
  // 被弹反后的 0.9 s 硬直窗口里快刀手一刀都砍不出来（不弹反时同窗口会挨第二刀）。
  const swingsIn = (r, from, to) => r.events.filter((e) => e.kind === "swing" && e.fighter === "swift-0" && e.t > from && e.t <= to).length;
  const parriedWindow = swingsIn(parried, parried.parryAt, parried.parryAt + 0.9);
  const plainWindow = swingsIn(plain, parried.parryAt, parried.parryAt + 0.9);
  assert.equal(parriedWindow, 0, "弹反硬直窗口内不该再出刀");
  assert.ok(plainWindow >= 1, "对照：不弹反时同一窗口应有续斩");

  // 只站桩格挡：前两刀白招被挡（各吃 20% 伤害），第三刀红刀收尾不可格挡、吃满重击伤害。
  const guarded = run("guard", 4);
  const firstCombo = guarded.events
    .filter((e) => (e.kind === "hit" || e.kind === "block") && e.target === "player")
    .slice(0, 3);
  assert.deepEqual(firstCombo.map((e) => e.kind), ["block", "block", "hit"], "站桩格挡：两白挡下、红刀收尾挡不住");
  assert.equal(firstCombo[2].unblockable, true, "第三刀应标记为不可格挡（红刀）");
  assert.equal(firstCombo[2].damage, Math.round(26 * 1.1 * 1.35), "红刀收尾应吃重击倍率");
  const finisherSwings = guarded.events.filter((e) => e.kind === "swing" && e.attackKind === "red");
  assert.ok(finisherSwings.length >= 1, "快刀手第三刀应为红刀");

  // 翻滚：每一刀都在无敌帧里穿过，4 秒内 0 次命中。
  const rolled = run("roll", 4);
  const rollSwings = rolled.events.filter((e) => e.kind === "swing" && e.fighter === "swift-0").length;
  assert.ok(rollSwings >= 3, `翻滚测试里快刀手仍应出刀，实际 ${rollSwings}`);
  assert.equal(rolled.events.filter((e) => e.kind === "hit" && e.target === "player").length, 0, "翻滚无敌帧应躲开连斩每刀");
  assert.equal(rolled.player.hp, 100000);
  assert.ok(rolled.events.filter((e) => e.kind === "roll").length >= 1 || rolled.player.invulnerable >= 0);
  assert.ok(SWIFT_CHAIN_GAP < 0.1);
});

test("WP6 群战导演：名额 2、起手间隔 ≥ 0.7 s、环位互不重复且确定性", () => {
  // 1) 纯导演状态机
  const d = createDirector();
  assert.equal(d.maxAttackers, DIRECTOR_MAX_ATTACKERS);
  assert.equal(d.gap, DIRECTOR_ATTACK_GAP);
  const mk = (id, x, z) => makeFighter({ id, team: "bandit", x, z, y: 0, weapon: "sword" });
  // 导演只在 startAttack 成功（phase=windup）后登记名额；单测直接构造 windup 状态。
  const a = mk("e-a", 0, 2);
  const b = mk("e-b", 0.5, 2);
  const c = mk("e-c", -0.5, 2);
  a.phase = "windup";
  b.phase = "windup";
  c.phase = "windup";
  assert.equal(canStartAttack(d, a), true);
  beginAttack(d, a);
  assert.deepEqual(snapshotDirector(d).attackers, ["e-a"]);
  assert.equal(canStartAttack(d, b), false, "0.7 s 间隔内第二人不能起手");
  tickDirector(d, 0.69);
  assert.equal(canStartAttack(d, b), false);
  tickDirector(d, 0.02);
  assert.equal(canStartAttack(d, b), true);
  beginAttack(d, b);
  assert.deepEqual(snapshotDirector(d).attackers, ["e-a", "e-b"]);
  tickDirector(d, 0.8);
  assert.equal(canStartAttack(d, c), false, "名额满 2 人时第三人不能起手");
  // 快刀手连招：占着名额、recover 中 comboLeft>0 → 不释放名额，续斩直接放行。
  a.phase = "recover";
  a.comboLeft = 2;
  assert.equal(canStartAttack(d, c), false, "连招中的快刀手仍占名额");
  assert.equal(canStartAttack(d, a), true, "已占名额的快刀手续斩不再受间隔限制");
  // 收招回到 idle 且没有续斩 → 释放名额。
  a.phase = "idle";
  a.comboLeft = 0;
  b.phase = "idle";
  assert.equal(canStartAttack(d, c), true, "idle 后释放名额，间隔已过第三人可起手");
  beginAttack(d, c);
  assert.deepEqual(snapshotDirector(d).attackers, ["e-c"]);
  // 死亡也释放名额。
  c.dead = true;
  tickDirector(d, 0.71);
  const e = mk("e-d", 1, 2);
  e.phase = "windup";
  assert.equal(canStartAttack(d, e), true);
  assert.deepEqual(snapshotDirector(d).attackers, []);

  // 2) 环位：同侧三人分到不同槽位，且同一布置重复计算一致。
  const player = makeFighter({ id: "player", kind: "player", team: "player", x: 0, z: 0, y: 0, weapon: "sword" });
  const near = [mk("r-1", 0, 3), mk("r-2", 0.5, 2.9), mk("r-3", -0.5, 2.9)];
  const archer = makeFighter({ id: "r-bow", kind: "archer", team: "bandit", x: 0, z: 2.5, y: 0, weapon: "bow" });
  const far = mk("r-far", 0, 60);
  const returning = mk("r-back", 0, 2.6);
  returning.ai = "return";
  const ringDir = createDirector();
  updateRing(ringDir, [...near, archer, far, returning], player);
  const ringA = snapshotDirector(ringDir).ring;
  const slots = near.map((f) => ringA[f.id]);
  assert.equal(slots.every((s) => Number.isInteger(s) && s >= 0 && s < RING_SLOTS), true);
  assert.equal(new Set(slots).size, 3, "同侧三个人应分到三个不同环位");
  assert.equal(ringA["r-bow"], undefined, "弓手不占环位");
  assert.equal(ringA["r-far"], undefined, "太远不占环位");
  assert.equal(ringA["r-back"], undefined, "回营敌人不占环位");
  const ringDir2 = createDirector();
  updateRing(ringDir2, [...near, archer, far, returning], player);
  assert.deepEqual(snapshotDirector(ringDir2).ring, ringA, "同一布置环位必须确定性一致");
  // 环位落脚点：在自己槽位角度上、距离 = ringRadius。
  const p1 = ringPoint(ringDir, near[0], player);
  const r1 = ringRadius(near[0]);
  assert.ok(p1 && Math.abs(Math.hypot(p1.x, p1.z) - r1) < 1e-9);
  assert.ok(Math.abs(Math.atan2(p1.x, p1.z) - ringAngle(ringA[near[0].id])) < 1e-9);
  // 离开后释放环位。
  const p2 = ringPoint(ringDir, far, player);
  assert.equal(p2, null);
  near[0].body.x = 80;
  near[0].body.z = 80;
  updateRing(ringDir, [...near, archer, far, returning], player);
  assert.equal(snapshotDirector(ringDir).ring["r-1"], undefined, "离开范围后环位应释放");

  // 3) 实战模拟：三名刀匪围殴，任意时刻出手者 ≤ 2，任意两次新起手间隔 ≥ 0.7 s。
  const sim = (seconds) => {
    const w = flatDuelWorld();
    const pl = makeFighter({ id: "player", kind: "player", team: "player", x: 0, z: 0, y: 0, weapon: "sword", hp: 1000000 });
    const foes = [
      makeFighter({ id: "g-1", kind: "saber-bandit", team: "bandit", x: 0, z: 1.5, y: 0, weapon: "sword", hp: 100000, damageScale: 0.34, aggro: 999, leash: 999 }),
      makeFighter({ id: "g-2", kind: "saber-bandit", team: "bandit", x: 0.4, z: 1.4, y: 0, weapon: "sword", hp: 100000, damageScale: 0.34, aggro: 999, leash: 999 }),
      makeFighter({ id: "g-3", kind: "saber-bandit", team: "bandit", x: -0.4, z: 1.4, y: 0, weapon: "sword", hp: 100000, damageScale: 0.34, aggro: 999, leash: 999 }),
    ];
    for (const f of foes) { f.home = { x: 0, z: 0 }; f.yaw = Math.PI; f.ai = "chase"; }
    const dir = createDirector();
    const fighters = [pl, ...foes];
    const dt = 1 / 60;
    const starts = [];
    let maxBusy = 0;
    let prev = new Map(foes.map((f) => [f.id, "idle"]));
    let t = 0;
    const log = [];
    const tick = [];
    while (t < seconds) {
      tickDirector(dir, dt);
      updateRing(dir, foes, pl);
      tick.length = 0;
      for (const f of foes) {
        stepFighter(f, fighters, w, dt, tick);
        updateAI(f, pl, fighters, w, dt, tick, dir);
      }
      stepFighter(pl, fighters, w, dt, tick);
      for (const ev of tick) log.push(ev.kind + ":" + (ev.fighter ?? ev.target ?? ""));
      const busy = foes.filter((f) => f.phase !== "idle").length;
      if (busy > maxBusy) maxBusy = busy;
      for (const f of foes) {
        const was = prev.get(f.id);
        if (f.phase === "windup" && was !== "windup") starts.push(t);
        prev.set(f.id, f.phase);
      }
      t += dt;
    }
    return { starts, maxBusy, log, foes, player: pl, dir: snapshotDirector(dir) };
  };
  const r = sim(16);
  assert.ok(r.starts.length >= 4, `16 秒内应有多次起手，实际 ${r.starts.length}`);
  assert.ok(r.maxBusy <= DIRECTOR_MAX_ATTACKERS, `同时出手者不得超过 ${DIRECTOR_MAX_ATTACKERS} 人，实际最大 ${r.maxBusy}`);
  for (let i = 1; i < r.starts.length; i++) {
    const gap = r.starts[i] - r.starts[i - 1];
    assert.ok(gap >= DIRECTOR_ATTACK_GAP - 1e-5, `第 ${i} 次起手距上一次只有 ${gap.toFixed(3)} s`);
  }
  assert.equal(r.foes.every((f) => f.hp > 0), true);
  assert.ok(r.player.hp < 1000000, "站着不动的玩家应被打到");
  // 同种子/同初态重跑一次：起手时刻与事件序列完全一致。
  const r2 = sim(16);
  assert.deepEqual(r2.starts, r.starts, "同初态重跑起手时刻必须一致");
  assert.deepEqual(r2.log, r.log, "同初态重跑事件序列必须一致");
});

test("WP6 敌人×武器矩阵（朴素打法：只轻击+普通格挡）：盾匪挡下三把武器（鞭可破盾），快刀手压制慢鞭/站桩剑；没有武器通吃", () => {
  const { matrix, weapons: weaponsList, enemies } = runDuelMatrix();
  const rows = weaponsList.map((w) => {
    const cells = enemies.map((kind) => {
      const r = matrix[w][kind];
      return r.win ? `胜${r.time.toFixed(1)}s` : `败(敌${r.enemyHp})`;
    });
    return `${w}: ${cells.join(" | ")}`;
  });
  console.log("       " + rows.join("\n       "));
  // 盾匪：只轻击不破盾的剑/枪/弓被挡下；鞭扫破盾能赢。
  assert.equal(matrix.sword["shield-bandit"].win, false, "剑只轻击不该打赢盾匪");
  assert.equal(matrix.spear["shield-bandit"].win, false, "枪轻击正面不该打赢盾匪");
  assert.equal(matrix.bow["shield-bandit"].win, false, "弓正面射不该打赢盾匪");
  assert.equal(matrix.whip["shield-bandit"].win, true, "鞭扫应能破盾打赢盾匪");
  // 快刀手：慢收招的鞭/只站桩轻击的剑被三连斩（第三刀红刀）压制；长枪抢攻与远程弓能赢。
  assert.equal(matrix.whip["swift-bandit"].win, false, "慢鞭硬拼不该打赢快刀手");
  assert.equal(matrix.sword["swift-bandit"].win, false, "只轻击+普通格挡的剑不该打赢快刀手");
  assert.equal(matrix.spear["swift-bandit"].win, true, "长枪应能抢死快刀手");
  assert.equal(matrix.bow["swift-bandit"].win, true, "远程弓应能在快刀手贴身前射杀");
  // 没有一把武器能通吃全部五种敌人。
  const universal = weaponsList.filter((w) => enemies.every((k) => matrix[w][k].win));
  assert.equal(universal.length, 0, `不应有武器通吃全部敌人：${universal.join(",")}`);
  // 至少两把武器各有赢不了的敌人（不通吃）。
  const nonUniversal = weaponsList.filter((w) => enemies.some((k) => !matrix[w][k].win));
  assert.ok(nonUniversal.length >= 2, `至少两把武器不该通吃：${nonUniversal.join(",")}`);
  // 每一种敌人都至少有一把朴素打法能赢（没有无解敌人）。
  for (const kind of enemies) {
    assert.ok(weaponsList.some((w) => matrix[w][kind].win), `敌人 ${kind} 在朴素打法下无解`);
  }
});

test("WP7 天气：松林雾/山顶雪分区、近身起手不被雾遮、低档仍有雪、平滑且无随机", () => {
  assert.equal(weatherZoneAt(0, 196, 5.28), "clear");
  assert.equal(weatherZoneAt(24, 84, 20.3), "pine");
  assert.equal(weatherZoneAt(0, -148, 128), "summit");
  assert.equal(weatherZoneAt(0, -124, 100), "summit", "山顶最后一段山脊按 z 门槛起雪");
  assert.equal(weatherZoneAt(-12, 2, 56), "clear");
  const pine = weatherTargetAt(24, 84, 20.3);
  const summit = weatherTargetAt(0, -148, 128);
  const clear = weatherTargetAt(0, 196, 5.28);
  assert.equal(pine.zone, "pine");
  assert.equal(pine.snow, 0);
  assert.ok(pine.fogEnd < 200 && pine.fogEnd > 90);
  assert.equal(summit.zone, "summit");
  assert.equal(summit.snow, 1);
  assert.ok(summit.fogEnd < 260 && summit.fogEnd >= 90);
  assert.equal(clear.fogStart, CLEAR_FOG.start);
  assert.equal(clear.fogEnd, CLEAR_FOG.end);
  // 所有天气在 8 m（近身起手距离）都几乎无雾；50 m 才明显。
  for (const target of [pine, summit, clear]) {
    assert.ok(target.fogStart >= 10, "雾起点必须给近身留出可读区");
    assert.ok(target.fogEnd >= 90, "雾终点不能把中距离压成白墙");
    assert.ok(fogFactorAt(8, target) < 0.05, `${target.zone} 在 8 m 的雾浓度过高`);
  }
  assert.ok(fogFactorAt(50, pine) > fogFactorAt(8, pine));
  const low = snowCapacity("low");
  const mid = snowCapacity("mid");
  const high = snowCapacity("high");
  assert.ok(low > 0 && low < mid && mid < high, "低档也要有雪，但数量少于中/高档");

  // 从晴天切到松林/山顶：指数趋近、不越界，3 s 内基本到位；再回晴天也能回到基线。
  let state = { ...CLEAR_WEATHER };
  for (let i = 0; i < 180; i++) state = stepWeather(state, pine, 1 / 60);
  assert.equal(state.zone, "pine");
  assert.ok(Math.abs(state.fogEnd - pine.fogEnd) < 1, `3 s 后雾终点应接近目标，实际 ${state.fogEnd.toFixed(2)}`);
  assert.ok(state.fogEnd >= pine.fogEnd - 1e-6, "趋近不得越过目标");
  for (let i = 0; i < 180; i++) state = stepWeather(state, clear, 1 / 60);
  assert.ok(Math.abs(state.fogEnd - CLEAR_FOG.end) < 1 && state.snow < 0.02, "回晴天应回到基线并停雪");

  // 判定路径静态扫描：天气也不能用 Math.random。
  const strip = (p) =>
    readFileSync(new URL(p, import.meta.url), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
  assert.equal(/Math\s*\.\s*random/.test(strip("../../src/mountain/weather.ts")), false);
});

test("WP8 配乐状态机：标题/平静/战斗/匪首/胜利/败北的优先级与节拍", () => {
  assert.deepEqual(MUSIC_STATES, ["title", "calm", "battle", "boss", "victory", "defeat"]);
  const base = { running: true, dead: false, ending: false, summitCleared: false, bossNear: false, foeNear: false };
  assert.equal(musicStateFor({ ...base, running: false }), "title");
  assert.equal(musicStateFor({ ...base, dead: true, summitCleared: true, ending: true }), "defeat");
  assert.equal(musicStateFor({ ...base, ending: true }), "victory");
  assert.equal(musicStateFor({ ...base, summitCleared: true }), "victory");
  assert.equal(musicStateFor({ ...base, bossNear: true, foeNear: true }), "boss");
  assert.equal(musicStateFor({ ...base, foeNear: true }), "battle");
  assert.equal(musicStateFor(base), "calm");
  // 战斗/匪首的节拍明显更密；平静最疏。
  assert.ok(musicStepSeconds("boss") < musicStepSeconds("battle"));
  assert.ok(musicStepSeconds("battle") < musicStepSeconds("calm"));
  assert.ok(musicStepSeconds("calm") < musicStepSeconds("title"));
  assert.ok(musicStepSeconds("victory") > 0 && musicStepSeconds("defeat") > 0);
  // 状态机不引入随机；静态扫描与 WP6 共用。
  const strip = (p) =>
    readFileSync(new URL(p, import.meta.url), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
  assert.equal(/Math\s*\.\s*random/.test(strip("../../src/mountain/music.ts")), false);
});

console.log("WP3/WP4 寨门（siege 默认关）");

const SIEGE_IDLE = { forward: 0, right: 0, sprint: false, jump: false, climb: false, attack: false, guard: false, aimYaw: 0, weapon: null };

function siegeWorld() {
  const w = createWorld(null, false, false, true);
  w.player.maxHp = 100000;
  w.player.hp = 100000;
  w.player.body.maxHp = 100000;
  w.player.body.hp = 100000;
  return w;
}

function placePlayer(w, x, z) {
  const p = w.player.body;
  p.x = x;
  p.z = z;
  p.y = heightAt(x, z);
  p.vx = 0;
  p.vy = 0;
  p.vz = 0;
}

function runIdle(w, seconds, extra = {}) {
  const out = [];
  const frames = Math.round(seconds * 60);
  for (let i = 0; i < frames; i++) out.push(...w.update(1 / 60, { ...SIEGE_IDLE, ...extra }));
  return out;
}

test("siege 默认关：无锣手、无门闩碰撞、进寨即响锣（旧行为不变）", () => {
  const w = createWorld(null);
  assert.equal(w.siegeEnabled, false);
  assert.equal(w.siege.enabled, false);
  assert.equal(w.siege.gate.open, false);
  assert.equal(w.enemies.some((e) => e.kind === "gong-ringer"), false);
  assert.equal(w.world.blockedAt(18, -85.8, 0.42), false, "默认关时寨门不挡人");
  placePlayer(w, 18, -82);
  const ev = w.update(1 / 60, SIEGE_IDLE);
  assert.equal(w.gongs.find((g) => g.campId === "stockade").state, "alerted", "旧逻辑进圈立刻响锣");
  assert.equal(ev.some((e) => e.kind === "gongChannel"), false);
  assert.equal(w.siege.reinforcements.every((r) => r.state === "idle"), true);
  // 旧“破锣后穿门”仍只在破锣后生效。
  assert.equal(w.siege.gate.open, false);
});

test("siege：寨门关着挡人；轻击 4 下破门闩开门，记检查点并发路引", () => {
  const w = siegeWorld();
  placePlayer(w, 18, -84.3);
  w.player.yaw = Math.PI;
  const ringer = w.enemies.find((e) => e.kind === "gong-ringer");
  ringer.dead = true; // 隔离门闩：不让锣响干扰
  // 朝门走 40 帧应被门板挡住（门在 z=-85.8，门洞挡到约 z=-85.05）。
  for (let i = 0; i < 40; i++) w.update(1 / 60, { ...SIEGE_IDLE, forward: 1, aimYaw: Math.PI });
  assert.ok(w.player.body.z > -85.3, `应被寨门挡住，实际 z=${w.player.body.z.toFixed(2)}`);
  assert.ok(w.player.body.z < -84.5, "玩家应已贴近寨门");
  assert.equal(w.siege.gate.open, false);
  assert.equal(w.world.blockedAt(22, -85.8, 0.42), true, "寨门短栅翼挡人（不能贴门边绕过去）");
  assert.equal(w.world.blockedAt(24.2, -85.8, 0.42), false, "短栅翼之外可绕行（但会惊动守军）");

  // 面朝寨门连砍 4 刀轻击：门闩 80 → 60 → 40 → 20 → 0。
  const hpLog = [];
  const kinds = [];
  let gateEvents = 0;
  let cleared = false;
  for (let i = 0; i < 60 * 6 && !w.siege.gate.open; i++) {
    const ev = w.update(1 / 60, { ...SIEGE_IDLE, attack: i % 54 < 3, aimYaw: Math.PI });
    for (const e of ev) {
      if (e.kind === "bar") hpLog.push(e.hp);
      if (e.kind === "gate") gateEvents++;
      if (e.kind === "camp" && e.state === "cleared" && e.camp.id === "stockade") cleared = true;
      kinds.push(e.kind);
    }
  }
  assert.deepEqual(hpLog, [60, 40, 20, 0], "4 下轻击正好破 80 耐久门闩");
  assert.equal(w.siege.gate.open, true);
  assert.equal(w.siege.gate.openReason, "bar");
  assert.equal(w.siege.gate.barBroken, true);
  assert.equal(gateEvents, 1, "开门事件只报一次");
  const camp = w.camps.find((c) => c.id === "stockade");
  assert.equal(camp.cleared, true, "门开即通关");
  assert.equal(cleared, true);
  assert.ok(kinds.includes("fragment"));
  assert.ok(w.fragments.includes("stockade"));
  assert.deepEqual(w.checkpoint, { x: camp.x, z: camp.z }, "开门后检查点记在寨门据点");
  assert.equal(w.world.blockedAt(18, -85.8, 0.42), false, "门开后门洞放行");
  assert.equal(w.world.blockedAt(22, -85.8, 0.42), true, "门开后短栅翼仍挡人");
  // 门开后可以从门洞穿过去。
  for (let i = 0; i < 150; i++) w.update(1 / 60, { ...SIEGE_IDLE, forward: 1, aimYaw: Math.PI });
  assert.ok(w.player.body.z < -89, `门开后应能穿过门洞，实际 z=${w.player.body.z.toFixed(2)}`);
  // 重击 2 下也能破闩（另开一局验证）。
  const w2 = siegeWorld();
  placePlayer(w2, 18, -84.3);
  w2.player.yaw = Math.PI;
  w2.enemies.find((e) => e.kind === "gong-ringer").dead = true;
  const heavyHp = [];
  for (let i = 0; i < 60 * 5 && !w2.siege.gate.open; i++) {
    const ev = w2.update(1 / 60, { ...SIEGE_IDLE, attack: i % 70 < 3, heavy: i % 70 < 3, aimYaw: Math.PI });
    for (const e of ev) if (e.kind === "bar") heavyHp.push(e.hp);
  }
  assert.deepEqual(heavyHp, [35, 0], "2 下重击（45+45）破闩");
  assert.equal(w2.siege.gate.openReason, "bar");
});

test("siege：锣手读条 3.2 s 响锣并排援兵；7 s 内破锣取消援兵、门开", () => {
  const w = siegeWorld();
  placePlayer(w, 18, -82);
  let ev = w.update(1 / 60, SIEGE_IDLE);
  assert.equal(w.engaged?.id, "stockade");
  assert.ok(ev.some((e) => e.kind === "camp" && e.state === "engaged"));
  assert.ok(ev.some((e) => e.kind === "gongChannel" && e.campId === "stockade"));
  assert.equal(w.gongs.find((g) => g.campId === "stockade").state, "silent", "刚进圈锣还没响，先读条");
  const s0 = w.siege.ringer;
  assert.ok(s0 && s0.alive && s0.channel > 3.0 && s0.channel <= 3.2);

  ev = runIdle(w, 3.1);
  assert.equal(w.gongs.find((g) => g.campId === "stockade").state, "silent", "3.1 s 还没到点");
  assert.equal(w.siege.ringer.channel > 0, true);
  ev = runIdle(w, 0.2);
  assert.equal(w.gongs.find((g) => g.campId === "stockade").state, "alerted");
  assert.ok(ev.some((e) => e.kind === "gong" && e.state === "alerted"));
  const r1 = w.siege.reinforcements.find((r) => r.campId === "stockade");
  assert.equal(r1.state, "pending");
  assert.ok(r1.remaining > 6.7 && r1.remaining <= 7);
  assert.equal(r1.count, 2);
  assert.equal(w.enemies.some((e) => e.id.startsWith("stockade-rein-")), false, "援兵还没到场");

  // 7 s 内破锣：门开、通关、援兵取消，之后也不会再刷出来。
  assert.equal(w.strikeGong("stockade"), true);
  ev = runIdle(w, 0.05);
  assert.equal(w.siege.gate.open, true);
  assert.equal(w.siege.gate.openReason, "gong");
  assert.equal(w.camps.find((c) => c.id === "stockade").cleared, true);
  assert.ok(ev.some((e) => e.kind === "gate" && e.reason === "gong"));
  assert.ok(ev.some((e) => e.kind === "camp" && e.state === "cleared"));
  const r2 = w.siege.reinforcements.find((r) => r.campId === "stockade");
  assert.equal(r2.state, "cancelled");
  assert.equal(r2.arrived, 0);
  const later = runIdle(w, 7.5);
  assert.equal(later.some((e) => e.kind === "reinforce"), false, "取消后不再来援兵");
  assert.equal(w.enemies.some((e) => e.id.startsWith("stockade-rein-")), false);
  assert.equal(later.filter((e) => e.kind === "gate").length, 0, "开门事件不重复");
});

test("siege：援兵到场 2 人；随后破锣/开门，残敌逃散且 5 s 内消失", () => {
  const w = siegeWorld();
  placePlayer(w, 18, -82);
  w.update(1 / 60, SIEGE_IDLE);
  runIdle(w, 3.3);
  const arrived = runIdle(w, 7.2);
  const r = w.siege.reinforcements.find((x) => x.campId === "stockade");
  assert.equal(r.state, "arrived");
  assert.equal(r.arrived, 2);
  assert.ok(arrived.some((e) => e.kind === "reinforce" && e.campId === "stockade" && e.count === 2));
  const rein = w.enemies.filter((e) => e.id.startsWith("stockade-rein-"));
  assert.equal(rein.length, 2);
  assert.ok(rein.every((e) => !e.dead && e.team === "bandit" && e.kind === "saber-bandit"));

  // 破锣：门开、通关；活着的 6 名寨门守军（含 2 援兵）全部转入逃散。
  w.strikeGong("stockade");
  runIdle(w, 0.1);
  assert.equal(w.camps.find((c) => c.id === "stockade").cleared, true);
  assert.equal(w.siege.flee.fleeing, 7);
  assert.equal(w.siege.flee.despawned, 0);
  // 逃散期间不再出手：记录清寨后 1 s 内寨门系敌人的 swing/shot 事件数应为 0。
  const after = runIdle(w, 1.0);
  const attacks = after.filter((e) => (e.kind === "swing" || e.kind === "shot") && String(e.fighter ?? e.owner).startsWith("stockade-"));
  assert.equal(attacks.length, 0, "逃散敌不还手");
  assert.ok(w.siege.flee.fleeing > 0, "1 s 时还在逃");
  runIdle(w, 4.4);
  assert.equal(w.siege.flee.fleeing, 0);
  assert.equal(w.siege.flee.despawned, 7, "5 s 后逃散敌全部消失（含墙上弓手）");
  assert.equal(w.enemies.filter((e) => e.id.startsWith("stockade-") && !e.dead).length, 0);
});

test("siege：侧路潜行——走廊里守军不追不看，绕到寨后从里侧开门", () => {
  const w = siegeWorld();
  placePlayer(w, 31, -80);
  let ev = runIdle(w, 0.5);
  assert.equal(w.siege.stealth.hidden, true);
  assert.equal(w.siege.stealth.hintShown, true);
  assert.equal(ev.filter((e) => e.kind === "sidepath").length, 1, "侧路提示只弹一次");
  assert.equal(w.engaged, null);
  assert.equal(w.gongs.find((g) => g.campId === "stockade").state, "silent");
  assert.equal(w.siege.ringer.channel, 0);
  const posBefore = w.enemies.filter((e) => e.id.startsWith("stockade-")).map((e) => [e.body.x, e.body.z]);
  const ev2 = runIdle(w, 1.0);
  const posAfter = w.enemies.filter((e) => e.id.startsWith("stockade-")).map((e) => [e.body.x, e.body.z]);
  assert.deepEqual(posAfter, posBefore, "潜行中守军原地不动、不追人");
  assert.equal(ev2.some((e) => e.kind === "camp" || e.kind === "gong" || e.kind === "gongChannel"), false);
  assert.equal(ev2.filter((e) => e.kind === "sidepath").length, 0, "侧路提示不重复");

  // 绕到寨后落点：从里侧开门（不破锣、不破门闩、不杀一人）。
  placePlayer(w, 30.5, -101.5);
  ev = runIdle(w, 0.1);
  assert.equal(w.siege.gate.open, true);
  assert.equal(w.siege.gate.openReason, "stealth");
  assert.equal(w.siege.gate.barBroken, false, "侧路开门不靠砍门闩");
  const camp = w.camps.find((c) => c.id === "stockade");
  assert.equal(camp.cleared, true);
  assert.ok(w.fragments.includes("stockade"));
  assert.deepEqual(w.checkpoint, { x: camp.x, z: camp.z });
  assert.ok(ev.some((e) => e.kind === "gate" && e.reason === "stealth"));
  assert.ok(ev.some((e) => e.kind === "camp" && e.state === "cleared"));
  assert.equal(w.siege.flee.fleeing, 5, "5 名守军逃散（含墙上弓手）");
  runIdle(w, 5.3);
  assert.equal(w.siege.flee.despawned, 5);
  assert.equal(w.enemies.filter((e) => e.id.startsWith("stockade-") && !e.dead).length, 0);
});

test("siege：偷锣——潜行两箭射杀锣手，锣始终不响；再射落铜锣开门", () => {
  const w = siegeWorld();
  placePlayer(w, 31, -82.5);
  const ringer = w.enemies.find((e) => e.kind === "gong-ringer");
  const yaw = Math.atan2(ringer.body.x - w.player.body.x, ringer.body.z - w.player.body.z);
  w.player.yaw = yaw;
  w.setWeapon("bow");
  const ev = [];
  for (let i = 0; i < 240; i++) {
    ev.push(...w.update(1 / 60, { ...SIEGE_IDLE, attack: i === 2 || i === 100, aimYaw: yaw, weapon: "bow" }));
  }
  assert.equal(ringer.dead, true, "两箭（24×2）应射杀 40 血锣手");
  assert.ok(ev.some((e) => e.kind === "gongDefused"), "杀锣手给出静音提示事件");
  assert.equal(ev.some((e) => e.kind === "camp" || e.kind === "gongChannel"), false, "全程没惊动守军");
  assert.equal(ev.some((e) => e.kind === "gong"), false, "锣没响");
  assert.equal(w.gongs.find((g) => g.campId === "stockade").state, "silent");
  assert.equal(w.engaged, null);
  assert.equal(w.siege.stealth.hidden, true, "仍在潜行");
  assert.equal(w.siege.gate.open, false, "杀锣手本身不开门");

  // 再对准门楼铜锣射一箭（自动瞄准铜锣、抛物线解算）。
  const gong = w.gongs.find((g) => g.campId === "stockade");
  const yawG = Math.atan2(gong.x - w.player.body.x, gong.z - w.player.body.z);
  w.player.yaw = yawG;
  const ev2 = [];
  for (let i = 0; i < 150; i++) {
    ev2.push(...w.update(1 / 60, { ...SIEGE_IDLE, attack: i === 2, aimYaw: yawG, weapon: "bow" }));
  }
  assert.equal(gong.state, "broken");
  assert.ok(ev2.some((e) => e.kind === "gongHit" && e.campId === "stockade"));
  assert.equal(w.siege.gate.open, true);
  assert.equal(w.siege.gate.openReason, "gong");
  assert.equal(w.camps.find((c) => c.id === "stockade").cleared, true);
  assert.ok(ev2.some((e) => e.kind === "gate" && e.reason === "gong"));
});

test("siege：山顶铜锣响后排援兵，破锣取消；读档已通寨门保持打开", () => {
  const w = siegeWorld();
  placePlayer(w, 0, -140);
  let ev = w.update(1 / 60, SIEGE_IDLE);
  assert.equal(w.engaged?.id, "summit");
  assert.equal(w.gongs.find((g) => g.campId === "summit").state, "alerted");
  assert.ok(ev.some((e) => e.kind === "gong" && e.campId === "summit" && e.state === "alerted"));
  const r = w.siege.reinforcements.find((x) => x.campId === "summit");
  assert.equal(r.state, "pending");
  assert.equal(w.siege.gate.open, false, "山顶响锣不应开寨门");
  assert.equal(w.strikeGong("summit"), true);
  assert.equal(w.siege.reinforcements.find((x) => x.campId === "summit").state, "cancelled");
  const later = runIdle(w, 7.3);
  assert.equal(later.some((e) => e.kind === "reinforce" && e.campId === "summit"), false);
  assert.equal(w.enemies.some((e) => e.id.startsWith("summit-rein-")), false);

  // 存档里 stockade 已清：读档后门保持打开、无锣手、不再弹开门事件。
  const save = migrateSave({
    version: 3, x: 18, z: -80, hp: 100, weapon: "sword",
    cleared: ["stockade"], checkpoint: { x: 18, z: -92 }, playSeconds: 30,
  });
  const loaded = createWorld(save, false, false, true);
  assert.equal(loaded.siege.gate.open, true);
  assert.equal(loaded.siege.gate.openReason, "cleared");
  assert.equal(loaded.siege.gate.barBroken, true);
  assert.equal(loaded.enemies.some((e) => e.kind === "gong-ringer"), false);
  const evLoaded = runIdle(loaded, 0.2);
  assert.equal(evLoaded.some((e) => e.kind === "gate"), false);
  assert.equal(loaded.world.blockedAt(18, -85.8, 0.42), false, "已开的寨门不再挡人");
});

test("siege：死亡重生/重开复原寨门、门闩与铜锣；reset 后锣手重新出现", () => {
  const w = siegeWorld();
  placePlayer(w, 18, -82);
  w.update(1 / 60, SIEGE_IDLE);
  assert.ok(w.siege.ringer.channel > 0);
  w.respawn();
  assert.equal(w.siege.gate.open, false);
  assert.equal(w.siege.gate.hp, w.siege.gate.maxHp);
  assert.equal(w.siege.ringer.channel, 0);
  assert.equal(w.siege.ringer.alive, true, "重生后锣手重新站岗");
  assert.equal(w.gongs.find((g) => g.campId === "stockade").state, "silent");
  assert.equal(w.siege.reinforcements.every((r) => r.state === "idle"), true);

  // 侧路开门通关后 reset：全部复原。
  placePlayer(w, 31, -80);
  runIdle(w, 0.1);
  placePlayer(w, 30.5, -101.5);
  runIdle(w, 0.1);
  assert.equal(w.siege.gate.open, true);
  w.reset();
  assert.equal(w.camps.find((c) => c.id === "stockade").cleared, false);
  assert.equal(w.siege.gate.open, false);
  assert.equal(w.siege.gate.hp, w.siege.gate.maxHp);
  assert.equal(w.gongs.find((g) => g.campId === "stockade").state, "silent");
  assert.equal(w.enemies.some((e) => e.kind === "gong-ringer" && !e.dead), true, "重开后锣手重新站岗");
  assert.deepEqual(w.siege.flee, { fleeing: 0, despawned: 0 });
});

test("siege：运行时开关切换补/撤锣手且不改默认关状态；新事件不误触发旧音效", () => {
  const w = createWorld(null);
  assert.equal(w.enemies.some((e) => e.kind === "gong-ringer"), false);
  w.setSiegeEnabled(true);
  assert.equal(w.siegeEnabled, true);
  assert.equal(w.enemies.some((e) => e.kind === "gong-ringer"), true);
  assert.equal(w.world.blockedAt(18, -85.8, 0.42), true);
  w.setSiegeEnabled(false);
  assert.equal(w.enemies.some((e) => e.kind === "gong-ringer"), false);
  assert.equal(w.world.blockedAt(18, -85.8, 0.42), false);
  assert.equal(soundForWorldEvent({ kind: "gate", campId: "stockade", reason: "bar" }), null);
  assert.equal(soundForWorldEvent({ kind: "bar", campId: "stockade", hp: 60, maxHp: 80 }), null);
  assert.equal(soundForWorldEvent({ kind: "sidepath" }), null);
  assert.equal(soundForWorldEvent({ kind: "gong", campId: "stockade", state: "alerted" }), "gong");
});

test("siege PROBE：墙上弓手固定高处放冷箭，潜行中不反应，默认关不存在", () => {
  const off = createWorld(null);
  assert.equal(off.enemies.some((e) => e.kind === "posted-archer"), false);
  assert.equal(off.siege.posted, null);

  const w = siegeWorld();
  const posted = w.enemies.find((e) => e.kind === "posted-archer");
  assert.ok(posted && posted.posted === true);
  assert.equal(posted.name, "墙上弓手");
  assert.equal(posted.weapon, "bow");
  const ground = heightAt(posted.body.x, posted.body.z);
  assert.ok(posted.body.y > ground + 3.5, `应站在门楼高处，实际 y=${posted.body.y.toFixed(2)} / 地面 ${ground.toFixed(2)}`);
  // 其它守军挪远（仍存活，避免自动清寨），隔离墙上弓手读数。
  for (const e of w.enemies) {
    if (!e.id.startsWith("stockade-") || e === posted) continue;
    e.body.x = 50;
    e.body.z = -60;
    e.body.y = heightAt(50, -60);
    e.home = { x: 50, z: -60 };
    e.aggro = 0;
    e.leash = 0;
  }
  // 潜行走廊里：不追、不放箭、位置不动。
  placePlayer(w, 31, -82.5);
  const p0 = [posted.body.x, posted.body.y, posted.body.z];
  runIdle(w, 1.5);
  assert.equal(w.siege.stealth.hidden, true);
  assert.equal(w.siege.posted.shots, 0, "潜行中不放冷箭");
  assert.deepEqual([posted.body.x, posted.body.y, posted.body.z], p0, "固定站位不动");

  // 正面进入射界：从高处放冷箭，站位仍不动。
  placePlayer(w, 18, -80.4);
  const shots = runIdle(w, 3.0).filter((e) => e.kind === "shot" && e.owner === posted.id).length;
  assert.ok(shots >= 1, `3 s 内至少放一箭，实际 ${shots}`);
  assert.ok(w.siege.posted.shots >= 1);
  assert.deepEqual([posted.body.x, posted.body.y, posted.body.z], p0, "放箭也不离开门楼");

  // 玩家可主动射落：高处目标进入 pickTarget，弓箭伤害足够。
  w.setWeapon("bow");
  const yaw = Math.atan2(posted.body.x - w.player.body.x, posted.body.z - w.player.body.z);
  w.player.yaw = yaw;
  // 玩家主动射落：每次等攻击就绪再按一下，不用固定节奏（弓的收招+冷却会吞掉固定短按）。
  for (let n = 0; n < 5 && !posted.dead; n++) {
    for (let k = 0; k < 360 && !(w.player.phase === "idle" && w.player.cooldown <= 0 && w.player.stagger <= 0); k++) {
      w.update(1 / 60, { ...SIEGE_IDLE, aimYaw: yaw, weapon: "bow" });
    }
    w.update(1 / 60, { ...SIEGE_IDLE, attack: true, aimYaw: yaw, weapon: "bow" });
    for (let k = 0; k < 150 && !posted.dead; k++) {
      w.update(1 / 60, { ...SIEGE_IDLE, aimYaw: yaw, weapon: "bow" });
    }
  }
  assert.equal(posted.dead, true, "三箭内应能射落墙上弓手");
  assert.equal(w.siege.posted.alive, false);

  // 重生后重新站岗、射击计数归零。
  w.respawn();
  assert.equal(w.siege.posted.alive, true);
  assert.equal(w.siege.posted.shots, 0);
});

console.log("玩法骨架（tempo/learning）");

test("玩法 flag 骨架：默认关、运行时开关不重填敌人、learned 存档往返/清洗/重置", () => {
  const off = createWorld(null);
  assert.equal(off.tempoEnabled, false);
  assert.equal(off.learningEnabled, false);
  assert.deepEqual(off.learned, []);
  assert.equal(off.world.tempo, false);
  const same = createWorld(null, false, false, false, false, false);
  assert.equal(same.tempoEnabled, false);
  assert.equal(same.learningEnabled, false);

  const on = createWorld(null, false, false, false, true, true);
  assert.equal(on.tempoEnabled, true);
  assert.equal(on.learningEnabled, true);
  assert.equal(on.world.tempo, true);
  // 运行时开关：不重填敌人（元素引用/顺序不变）、不清 learned、不消费随机。
  const enemiesBefore = on.enemies.slice();
  const rngBefore = on.enemies.map((e) => e.rngState);
  on.learned.push("kept-id");
  on.setTempoEnabled(false);
  on.setLearningEnabled(false);
  assert.equal(on.world.tempo, false);
  assert.equal(on.enemies.length, enemiesBefore.length);
  assert.ok(on.enemies.every((e, i) => e === enemiesBefore[i]));
  assert.deepEqual(on.enemies.map((e) => e.rngState), rngBefore);
  assert.deepEqual(on.learned, ["kept-id"]);
  on.setTempoEnabled(true);
  assert.equal(on.world.tempo, true);
  on.setLearningEnabled(true);
  assert.equal(on.learningEnabled, true);

  // 迁移：v2 无 learned → []；v3 里非字符串/空串/重复被清洗。
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const v2 = migrateSave({ version: 2, x: 3, z: 170, hp: 80, weapon: "spear", cleared: [], checkpoint: { x: 3, z: 170 } });
  assert.deepEqual(v2?.learned, []);
  const v3 = migrateSave({ version: 3, x: 3, z: 170, hp: 80, weapon: "sword", cleared: [], checkpoint: { x: 3, z: 170 }, learned: ["a", "a", "", 3, "b"] });
  assert.deepEqual(v3?.learned, ["a", "b"]);

  // 存档往返：learned 写入，读档恢复；respawn 保留；reset 清空内存与存储。
  const w = createWorld(v3, false, false, false, false, true);
  assert.deepEqual(w.learned, ["a", "b"]);
  w.player.body.x = 10;
  w.player.body.z = 180;
  w.player.body.y = heightAt(10, 180);
  assert.equal(w.save(), true);
  const raw = JSON.parse(store.get(SAVE_KEY));
  assert.deepEqual(raw.learned, ["a", "b"]);
  const loaded = createWorld(migrateSave(raw), false, false, false, false, true);
  assert.deepEqual(loaded.learned, ["a", "b"]);
  loaded.respawn();
  assert.deepEqual(loaded.learned, ["a", "b"], "respawn 保留 learned");
  loaded.reset();
  assert.deepEqual(loaded.learned, [], "reset 清空 learned");
  const rawAfter = JSON.parse(store.get(SAVE_KEY) ?? "null");
  assert.equal(rawAfter, null);
  delete globalThis.localStorage;
});

console.log("死亡余韵（learning）");

test("死亡余韵：判定表、优先级与文案冻结（禁词/长度）", () => {
  assert.deepEqual([...DEATH_LESSON_IDS], ["red", "arrow", "back", "fall", "reinforce"]);
  // 文案冻结：与 §12.2 表逐字相等。
  assert.deepEqual(DEATH_LESSONS, {
    red: { short: "红刀难挡", text: "红刀不能格挡。翻滚可穿过，或退出刀圈。" },
    arrow: { short: "远处冷箭", text: "这一箭来自弓手。掩体可挡，也可先射弓手。" },
    back: { short: "背后受敌", text: "这一刀来自背后。" },
    fall: { short: "失足坠落", text: "摔落会受伤。下坡可走缓坡或石阶。" },
    reinforce: { short: "援兵合围", text: "锣响七秒后援兵到场。可先射锣或杀锣手。" },
  });
  assert.equal(diagnoseDeath(null), null);
  assert.equal(diagnoseDeath({ kind: null }), null);
  assert.equal(diagnoseDeath({ kind: "melee" }), null, "正面普通近战无证据 → null");
  assert.equal(diagnoseDeath({ kind: "melee", attacker: "foothill-0" }), null);
  assert.equal(diagnoseDeath({ kind: "melee", unblockable: true }), "red");
  assert.equal(diagnoseDeath({ kind: "melee", unblockable: true, fromBack: false, attacker: "foothill-0" }), "red", "去掉背后/援兵仍是红刀");
  assert.equal(diagnoseDeath({ kind: "melee", unblockable: true, fromBack: true, attacker: "foothill-rein-0" }), "red", "红刀优先于背后/援兵");
  assert.equal(diagnoseDeath({ kind: "melee", fromBack: true }), "back");
  assert.equal(diagnoseDeath({ kind: "melee", unblockable: false, fromBack: true }), "back", "去掉红刀后落到背后");
  assert.equal(diagnoseDeath({ kind: "melee", fromBack: true, attacker: "foothill-rein-0" }), "back", "背后优先于援兵");
  assert.equal(diagnoseDeath({ kind: "melee", fromBack: false, attacker: "foothill-rein-0" }), "reinforce", "去掉背后后落到援兵");
  assert.equal(diagnoseDeath({ kind: "melee", attacker: "foothill-rein-0" }), "reinforce");
  assert.equal(diagnoseDeath({ kind: "melee", attacker: "summit-rein-12" }), "reinforce");
  assert.equal(diagnoseDeath({ kind: "melee", attacker: "stockade-ringer" }), null);
  assert.equal(diagnoseDeath({ kind: "melee", attacker: "foothill-rein-pending" }), null, "援兵 id 必须已到场且带数字后缀");
  assert.equal(diagnoseDeath({ kind: "melee", attacker: "foothill-rein-0-pending" }), null, "待出发援兵不算已到场");
  assert.equal(diagnoseDeath({ kind: "arrow" }), "arrow");
  assert.equal(diagnoseDeath({ kind: "arrow", unblockable: true, fromBack: true, attacker: "foothill-rein-0" }), "arrow");
  assert.equal(diagnoseDeath({ kind: "fall" }), "fall", "坠落是直接死因，不会被环境/援兵覆盖");
  assert.equal(diagnoseDeath({ kind: "fall", attacker: "foothill-rein-0" }), "fall", "坠落带援兵攻击者也不改判援兵");
  assert.equal(diagnoseDeath({ kind: "blocked" }), null, "格挡致死不猜");
  assert.equal(diagnoseDeath({ kind: "blocked", unblockable: true, fromBack: true, attacker: "foothill-rein-0" }), null, "blocked 即使带其它字段也不出句");
  for (const id of DEATH_LESSON_IDS) {
    const c = DEATH_LESSONS[id];
    assert.ok(c.short.length >= 4 && c.short.length <= 6, `${id} 短句 4–6 字：${c.short}`);
    assert.equal(/[你]|下次|又|应该|必须|记得/.test(c.text), false, `${id} 完整句不得带第二人称/催逼词：${c.text}`);
    assert.ok(c.text.length > 0);
  }
  assert.equal(soundForWorldEvent({ kind: "deathLesson", lessonId: "back" }), null, "deathLesson 不映射音效");
});

test("死亡余韵：fromBack 真后锥（背后 true / 侧面 false）与 block 伤害字段", () => {
  const world = realWorld();
  const mk = () => makeFighter({ id: "p", team: "player", x: 0, z: 0, y: heightAt(0, 0), weapon: "sword" });
  const at = (x, z, yaw, facing) => {
    const t = makeFighter({ id: "b", team: "bandit", x, z, y: heightAt(x, z), weapon: "sword" });
    t.yaw = yaw;
    const a = mk();
    a.yaw = facing;
    const events = [];
    resolveMelee(a, [a, t], world, events);
    return events.find((e) => e.kind === "hit") ?? null;
  };
  // 攻击者 (0,0) 朝 +z；目标在 (0,1.6)。
  const back = at(0, 1.6, 0, 0);
  assert.ok(back, "背后应命中");
  assert.equal(back.fromBack, true, "目标背对攻击者 → fromBack");
  const front = at(0, 1.6, Math.PI, 0);
  assert.ok(front);
  assert.equal(front.fromBack, undefined, "目标正面面对攻击者 → 不是 fromBack");
  const side = at(1.6, 0, 0, Math.PI / 2);
  assert.ok(side, "侧面应命中");
  assert.equal(side.fromBack, undefined, "侧面不算背后");

  // block 事件带 damage，且等于实际扣血；默认关也无碍。
  const a = mk();
  a.yaw = 0;
  const t = makeFighter({ id: "g", team: "bandit", x: 0, z: 1.6, y: heightAt(0, 1.6), weapon: "sword" });
  t.guard = true;
  t.guardAge = 0.5;
  t.yaw = Math.PI;
  const before = t.hp;
  const events = [];
  resolveMelee(a, [a, t], world, events);
  const blk = events.find((e) => e.kind === "block");
  assert.ok(blk);
  assert.equal(blk.damage, before - t.hp);
  assert.ok(blk.damage > 0);
  assert.equal(events.some((e) => e.kind === "hit"), false);
});

function strikeWorld(learning, mode) {
  const w = createWorld(null, false, false, false, false, learning);
  const foe = w.enemies.find((e) => e.id === "foothill-0");
  for (const e of w.enemies) {
    if (e === foe) continue;
    e.body.x = 80;
    e.body.z = 120;
    e.body.y = heightAt(80, 120);
    e.home = { x: 80, z: 120 };
    e.aggro = 0;
    e.leash = 0;
  }
  foe.body.x = 0;
  foe.body.z = 180;
  foe.body.y = heightAt(0, 180);
  foe.body.vx = 0;
  foe.body.vz = 0;
  foe.home = { x: 0, z: 180 };
  foe.aggro = 99;
  foe.leash = 99;
  foe.stagger = 0;
  foe.cooldown = 0;
  foe.yaw = 0;
  const p = w.player.body;
  p.x = 0;
  p.z = 181.2;
  p.y = heightAt(0, 181.2);
  p.vx = 0;
  p.vy = 0;
  p.vz = 0;
  w.player.hp = mode === "block" ? 1 : 5;
  w.player.body.hp = w.player.hp;
  w.player.yaw = mode === "back" || mode === "arrow" ? 0 : Math.PI;
  if (mode === "reinforce") foe.id = "foothill-rein-0";
  if (mode === "arrow") {
    w.arrows.push({ id: "t-arrow", team: "bandit", owner: "e", x: p.x, y: p.y + 1.05, z: p.z, vx: 0, vy: 0, vz: 0, ttl: 1, damage: 10 });
  } else {
    foe.phase = "windup";
    foe.timer = 0.001;
    foe.attackKind = mode === "red" ? "red" : "normal";
  }
  const events = [];
  const control = { ...SIEGE_IDLE, guard: mode === "block", guardAge: mode === "block" ? 0.5 : undefined, aimYaw: mode === "block" ? Math.PI : SIEGE_IDLE.aimYaw };
  for (let i = 0; i < 8; i++) {
    events.push(...w.update(1 / 60, control));
    if (events.some((e) => e.kind === "died")) break;
  }
  return { w, events };
}

test("死亡余韵：world 锁存致命事件并发 deathLesson；默认关零事件；格挡致死 null", () => {
  const off = strikeWorld(false, "back");
  assert.ok(off.events.some((e) => e.kind === "died"));
  assert.equal(off.events.some((e) => e.kind === "deathLesson"), false, "learning 关不发 deathLesson");

  const back = strikeWorld(true, "back");
  const idxLesson = back.events.findIndex((e) => e.kind === "deathLesson");
  const idxDied = back.events.findIndex((e) => e.kind === "died");
  assert.ok(idxLesson >= 0 && idxLesson < idxDied, "deathLesson 应在 died 前");
  assert.equal(back.events[idxLesson].lessonId, "back");

  const red = strikeWorld(true, "red");
  assert.equal(red.events.find((e) => e.kind === "deathLesson")?.lessonId, "red", "红刀优先于背后");

  const rein = strikeWorld(true, "reinforce");
  assert.equal(rein.events.find((e) => e.kind === "deathLesson")?.lessonId, "reinforce", "仅已到场援兵实体 id 触发援兵句");

  const arrow = strikeWorld(true, "arrow");
  assert.equal(arrow.events.find((e) => e.kind === "deathLesson")?.lessonId, "arrow");

  const blocked = strikeWorld(true, "block");
  assert.ok(blocked.events.some((e) => e.kind === "died"));
  assert.equal(blocked.events.filter((e) => e.kind === "deathLesson").map((e) => e.lessonId).join(","), "", "格挡致死 → null");

  // 死后 0.9 s 保持期不再锁存/重发：继续跑若干帧只应出现一次 deathLesson。
  const extra = [];
  for (let i = 0; i < 20; i++) extra.push(...back.w.update(1 / 60, SIEGE_IDLE));
  assert.equal(extra.filter((e) => e.kind === "deathLesson").length, 0);
  // 重生后 fatal 清空：再次把玩家打到 0 仍能正常判新死因。
  for (let i = 0; i < 80; i++) back.w.update(1 / 60, SIEGE_IDLE);
  const afterRespawn = strikeWorld(true, "back");
  assert.equal(afterRespawn.events.find((e) => e.kind === "deathLesson")?.lessonId, "back");
});

console.log("读枪·滑步（tempo）");

test("滑步准备态：侧后斜向路径、状态门槛、预留/占位与单双侧选择", () => {
  const world = flatDuelWorld();
  const player = makeFighter({ id: "p", team: "player", x: 0, z: 2, y: 0, weapon: "spear" });
  player.yaw = Math.PI;
  const foe = makeFighter({ id: "foe", team: "bandit", x: 0, z: 0, y: 0, weapon: "sword", hp: 100 });
  foe.yaw = 0;

  let r = slipReadiness(foe, player, [player, foe], world);
  assert.equal(r.ready, true);
  assert.deepEqual(r.dirs, [1, -1]);

  // 正后方一堵墙（z < -0.2）：斜后侧落脚/中点都过不去 → 不能滑（这就是“背靠岩壁”的真实几何）。
  const wallBehind = { ...world, blockedAt: (x, z) => z < -0.2 };
  r = slipReadiness(foe, player, [player, foe], wallBehind);
  assert.equal(r.ready, false, "侧后路径被墙封死 → 不能滑");
  // 单侧墙（x < -0.2）：只剩另一侧。
  const wallLeft = { ...world, blockedAt: (x) => x < -0.2 };
  r = slipReadiness(foe, player, [player, foe], wallLeft);
  assert.equal(r.ready, true);
  assert.deepEqual(r.dirs, [-1], "单侧封死只留可用侧");
  // 陡坡/水/界外/高差封死同样不可用（封左 → 只剩右 dir=-1）。
  const steepLeft = { ...world, slopeAt: (x) => (x < -0.2 ? 0.6 : 0), heightAt: () => 0 };
  assert.deepEqual(slipReadiness(foe, player, [player, foe], steepLeft).dirs, [-1], "陡坡（>0.35）封死");
  assert.deepEqual(slipReadiness(foe, player, [player, foe], { ...world, waterDepthAt: (x) => (x < -0.2 ? 0.1 : 0) }).dirs, [-1], "深水封死");
  assert.deepEqual(slipReadiness(foe, player, [player, foe], { ...world, bounds: { minX: -0.2, maxX: 250, minZ: -250, maxZ: 250 } }).dirs, [-1], "界外封死");
  const highLeft = { ...world, heightAt: (x) => (x < -0.2 ? 0.5 : 0) };
  assert.deepEqual(slipReadiness(foe, player, [player, foe], highLeft).dirs, [-1], "侧后高差（>0.35 / >0.45）封死");
  assert.equal(slipReadiness(foe, player, [player, foe], { ...world, blockedAt: () => true }).ready, false);
  assert.equal(slipReadiness(foe, player, [player, foe], { ...world, walkableAt: () => false }).ready, false, "不可走封死");

  // 预留落点 / 其他战斗者占位：顺序规划时不会叠在同一格。
  const offPlus = slipOffset(foe.body.x, foe.body.z, player.body.x, player.body.z, 1);
  const offMinus = slipOffset(foe.body.x, foe.body.z, player.body.x, player.body.z, -1);
  assert.ok(Math.abs(Math.hypot(offPlus.x, offPlus.z) - SLIP_LEN) < 1e-9);
  assert.ok(offPlus.z < 0 && offMinus.z < 0, "落脚点恒含远离玩家的分量");
  assert.ok(offPlus.x < 0 && offMinus.x > 0);
  assert.deepEqual(slipReadiness(foe, player, [player, foe], world, [{ x: foe.body.x + offPlus.x, z: foe.body.z + offPlus.z }]).dirs, [-1], "落点被预留 → 只能走另一侧");
  const blocker = makeFighter({ id: "blk", team: "bandit", x: foe.body.x + offMinus.x, z: foe.body.z + offMinus.z, y: 0, weapon: "sword" });
  assert.deepEqual(slipReadiness(foe, player, [player, foe, blocker], world).dirs, [1], "另一侧被其他战斗者占住 → 只剩一侧");
  assert.deepEqual(slipReadiness(foe, player, [player, foe], world, [{ x: foe.body.x + offPlus.x, z: foe.body.z + offPlus.z }, { x: foe.body.x + offMinus.x, z: foe.body.z + offMinus.z }]).dirs, [], "两侧都占 → 不能滑");

  // 新字段默认值（哨兵：0 / false / dir=1）。
  assert.equal(foe.attackSeq, 0);
  assert.equal(foe.slipSeq, 0);
  assert.equal(foe.slipSeen, 0);
  assert.equal(foe.slipT, 0);
  assert.equal(foe.slipExposed, 0);
  assert.equal(foe.slipReady, false);
  assert.equal(foe.slipMoved, 0);
  assert.equal(foe.slipDir, 1);

  // 状态门槛：硬直 / 出招 / 冷却 / 弓手 / 墙上弓手 / 露出期 / 锣手 / 陪练 / 同队 都不能滑。
  const variants = [
    ["stagger", (f) => { f.stagger = 0.05; }],
    ["phase", (f) => { f.phase = "windup"; }],
    ["cooldown", (f) => { f.cooldown = 0.05; }],
    ["bow", (f) => { f.weapon = "bow"; }],
    ["posted", (f) => { f.posted = true; }],
    ["exposed", (f) => { f.slipExposed = 0.1; }],
    ["ringer", (f) => { f.kind = "gong-ringer"; }],
    ["training", (f) => { f.kind = "training-dummy"; }],
    ["same-team", (f) => { f.team = "player"; }],
    ["sliping", (f) => { f.slipT = 0.1; }],
  ];
  for (const [name, mutate] of variants) {
    const f = makeFighter({ id: "v", team: "bandit", x: 0, z: 0, y: 0, weapon: "sword" });
    mutate(f);
    assert.equal(slipReadiness(f, player, [player, f], world).ready, false, `${name} 不应 ready`);
  }
});

test("resolveMelee：只让触发它的那次枪击按实际位移跳过；不影响其他目标与哨兵", () => {
  const world = flatDuelWorld();
  const attacker = makeFighter({ id: "p", team: "player", x: 0, z: 0, y: 0, weapon: "spear" });
  attacker.yaw = 0;
  attacker.attackSeq = 1;
  const mkTarget = (id, x, z) => {
    const t = makeFighter({ id, team: "bandit", x, z, y: 0, weapon: "sword", hp: 100 });
    t.yaw = Math.PI;
    return t;
  };
  // 位移不足（被挡/没滑走）→ 照常命中。
  let a = mkTarget("a", 0, 2.4);
  a.slipSeq = 1;
  a.slipMoved = SLIP_MOVE_MIN - 0.01;
  let events = [];
  resolveMelee(attacker, [attacker, a], world, events);
  assert.ok(events.some((e) => e.kind === "hit" && e.target === "a"), "位移不够 → 命中");
  // 位移足够 → 该目标本次枪击被跳过。
  a = mkTarget("b", 0, 2.4);
  a.slipSeq = 1;
  a.slipMoved = SLIP_MOVE_MIN;
  events = [];
  resolveMelee(attacker, [attacker, a], world, events);
  assert.equal(events.some((e) => e.kind === "hit"), false, "位移够 → 本次枪击落空");
  assert.equal(a.hp, 100);
  // 同一次挥击里其他没滑的目标照常命中，且不因落空目标污染 hits 衰减（B 吃满 52，而不是减半 26）。
  a = mkTarget("c", 0, 2.4);
  a.slipSeq = 1;
  a.slipMoved = 1.5;
  const b = mkTarget("d", 0.5, 2.4);
  events = [];
  resolveMelee(attacker, [attacker, a, b], world, events);
  assert.equal(a.hp, 100, "滑走的目标不受伤");
  assert.equal(b.hp, 48, `未滑目标吃满 52 伤害（不被落空计数衰减），实际 hp=${b.hp}`);
  // 哨兵：attackSeq=0 / slipSeq=0 的直调测试不被误跳。
  const t0 = mkTarget("e", 0, 2.4);
  const attacker0 = makeFighter({ id: "p0", team: "player", x: 0, z: 0, y: 0, weapon: "spear" });
  attacker0.yaw = 0;
  events = [];
  resolveMelee(attacker0, [attacker0, t0], world, events);
  assert.ok(events.some((e) => e.kind === "hit" && e.target === "e"), "0===0 不得误跳");
  // 不同 attackSeq 不匹配。
  a = mkTarget("f", 0, 2.4);
  a.slipSeq = 2;
  a.slipMoved = 1.5;
  attacker.attackSeq = 3;
  events = [];
  resolveMelee(attacker, [attacker, a], world, events);
  assert.ok(events.some((e) => e.kind === "hit" && e.target === "f"), "旧 slipSeq 不影响新一击");
});

function makeSlipWorld(tempo, blocked = false, weapon = "spear", seedRng = null) {
  const w = createWorld(null, false, false, false, tempo, false);
  const foe = w.enemies.find((e) => e.id === "foothill-0");
  for (const e of w.enemies) {
    if (e === foe) continue;
    e.body.x = 60;
    e.body.z = 100;
    e.body.y = heightAt(60, 100);
    e.home = { x: 60, z: 100 };
    e.aggro = 0;
    e.leash = 0;
  }
  const p = w.player.body;
  p.x = 0;
  p.z = 182;
  p.y = heightAt(0, 182);
  p.vx = 0; p.vy = 0; p.vz = 0;
  foe.body.x = 0;
  foe.body.z = 180;
  foe.body.y = heightAt(0, 180);
  foe.body.vx = 0; foe.body.vz = 0;
  foe.home = { x: 0, z: 180 };
  foe.aggro = 0;
  foe.leash = 0;
  foe.phase = "idle";
  foe.stagger = 0;
  foe.cooldown = 0;
  foe.yaw = Math.PI;
  if (seedRng !== null) { foe.rngState = seedRng; foe.strafe = seedRng % 2 === 0 ? 1 : -1; }
  w.setWeapon(weapon);
  w.player.yaw = Math.PI;
  if (blocked) w.world.blockedAt = () => true;
  return { w, foe, aim: Math.PI };
}

function runSlipAttack(ctx, frames = 80) {
  const events = [];
  let maxMoved = 0;
  const { w, foe, aim, weapon } = ctx;
  for (let i = 0; i < frames; i++) {
    const ev = w.update(1 / 60, { ...SIEGE_IDLE, attack: i < 2, aimYaw: aim, weapon });
    events.push(...ev);
    maxMoved = Math.max(maxMoved, foe.slipMoved);
  }
  return { events, maxMoved };
}

test("读枪滑步：枪起手→敌人首帧斜后侧滑约 2 m→本次枪击落空；默认关/无空间/非枪照常命中", () => {
  const ctx = makeSlipWorld(true);
  ctx.weapon = "spear";
  const { events, maxMoved } = runSlipAttack(ctx);
  const slipEvents = events.filter((e) => e.kind === "sidestep");
  assert.equal(slipEvents.length, 1, "一次枪击只滑一次");
  assert.equal(slipEvents[0].fighter, ctx.foe.id);
  assert.equal(slipEvents[0].attackSeq, ctx.w.player.attackSeq);
  assert.equal(ctx.foe.slipSeq, ctx.w.player.attackSeq);
  assert.ok(maxMoved >= 1.8 && maxMoved <= 2.2, `平地 18 帧位移应在 1.8–2.2 m，实际 ${maxMoved.toFixed(3)}`);
  assert.equal(events.some((e) => e.kind === "hit" && e.target === ctx.foe.id), false, "本次枪击落空");
  assert.equal(ctx.foe.hp, 100);
  assert.deepEqual([...new Set(events.map((e) => e.kind))].sort(), ["sidestep", "swing"]);
  assert.equal(soundForWorldEvent({ kind: "sidestep", fighter: "x", dir: 1, attackSeq: 1 }), null, "sidestep 不映射音效");

  // 无侧后空间：不能滑，枪命中。
  const blocked = makeSlipWorld(true, true);
  blocked.weapon = "spear";
  const b = runSlipAttack(blocked);
  assert.equal(b.events.some((e) => e.kind === "sidestep"), false);
  assert.equal(blocked.foe.slipSeq, 0);
  assert.ok(b.events.some((e) => e.kind === "hit" && e.target === blocked.foe.id), "没有侧后路径 → 枪必中");
  assert.ok(blocked.foe.hp < 100);

  // 默认关：无 sidestep，枪命中；起手后敌人 rngState/strafe 与不起手对照一致。
  const off = makeSlipWorld(false);
  off.weapon = "spear";
  const o = runSlipAttack(off);
  assert.equal(o.events.some((e) => e.kind === "sidestep"), false);
  assert.equal(off.foe.slipSeq, 0);
  assert.ok(o.events.some((e) => e.kind === "hit" && e.target === off.foe.id));
  const offCtrl = makeSlipWorld(false);
  offCtrl.weapon = "spear";
  for (let i = 0; i < 10; i++) {
    off.w.update(1 / 60, { ...SIEGE_IDLE, attack: i < 2, aimYaw: off.aim, weapon: "spear" });
    offCtrl.w.update(1 / 60, { ...SIEGE_IDLE, aimYaw: offCtrl.aim, weapon: "spear" });
  }
  // 对照世界没有攻击，但 updateAI 相同位置/时间；rngState 只受横移抽签影响，前 10 帧均未进横移 → 相等。
  assert.equal(off.foe.rngState, offCtrl.foe.rngState);
  assert.equal(off.foe.strafe, offCtrl.foe.strafe);

  // 非枪武器：剑/鞭不触发滑步。
  for (const wpn of ["sword", "whip"]) {
    const c = makeSlipWorld(true, false, wpn);
    c.weapon = wpn;
    if (wpn === "sword") {
      // 剑够得着 1.6 m 内的目标（2.0 m 超出剑 1.55 m + 0.42 的半径）。
      c.foe.body.z = 180.4;
      c.foe.body.y = heightAt(0, 180.4);
    }
    const r = runSlipAttack(c);
    assert.equal(r.events.some((e) => e.kind === "sidestep"), false, `${wpn} 不应触发滑步`);
    assert.ok(r.events.some((e) => e.kind === "hit" && e.target === c.foe.id), `${wpn} 照常命中`);
  }
});

test("读枪滑步：同种子/不同 rng 历史方向一致；滑步后 0.30s 露出不能起手；运行时关 tempo 清状态", () => {
  const dirOf = (rngSeed) => {
    const c = makeSlipWorld(true, false, "spear", rngSeed);
    c.weapon = "spear";
    runSlipAttack(c, 2);
    const f = c.foe;
    return { dir: f.slipDir, x: f.body.x, z: f.body.z };
  };
  const d1 = dirOf(1);
  const d2 = dirOf(99991);
  assert.equal(d1.dir, d2.dir, "方向由 hashSeed(id, slip, attackSeq) 派生，不依赖 rngState 历史");
  assert.equal(d1.x, d2.x);
  assert.equal(d1.z, d2.z);

  // 双世界全量重放：事件与最终位置逐位一致。
  const runCopy = () => {
    const c = makeSlipWorld(true, false, "spear", 7);
    c.weapon = "spear";
    const r = runSlipAttack(c, 80);
    return {
      events: r.events.filter((e) => e.kind === "sidestep" || e.kind === "swing" || e.kind === "hit"),
      hp: c.foe.hp,
      x: c.foe.body.x,
      z: c.foe.body.z,
      moved: c.foe.slipMoved,
    };
  };
  assert.deepEqual(runCopy(), runCopy());

  // 露出：滑步结束后 0.30s 内 updateAI 不起手、slipReady=false；结束后可起手。
  const c = makeSlipWorld(true);
  c.weapon = "spear";
  runSlipAttack(c, 18);
  assert.equal(c.foe.slipT, 0);
  assert.ok(c.foe.slipExposed > 0, "滑步结束应进入露出");
  const yawToPlayer = Math.atan2(c.w.player.body.x - c.foe.body.x, c.w.player.body.z - c.foe.body.z);
  assert.equal(startAttack(c.foe, yawToPlayer), false, "露出期不能起手");
  updateAI(c.foe, c.w.player, [c.w.player, c.foe], c.w.world, 1 / 60, [], undefined, true);
  assert.equal(c.foe.phase, "idle", "updateAI 在露出期也不起手");
  for (let i = 0; i < 20; i++) updateAI(c.foe, c.w.player, [c.w.player, c.foe], c.w.world, 1 / 60, [], undefined, true);
  assert.equal(c.foe.slipExposed, 0);
  c.foe.body.x = c.w.player.body.x;
  c.foe.body.z = c.w.player.body.z - 1.2;
  c.foe.cooldown = 0;
  assert.equal(startAttack(c.foe, Math.atan2(c.w.player.body.x - c.foe.body.x, c.w.player.body.z - c.foe.body.z)), true, "露出结束可恢复起手");

  // 运行时关 tempo：清滑步计时/序号/位移，正在进行的枪击照常命中。
  const m = makeSlipWorld(true);
  m.weapon = "spear";
  for (let i = 0; i < 3; i++) m.w.update(1 / 60, { ...SIEGE_IDLE, attack: i < 2, aimYaw: m.aim, weapon: "spear" });
  assert.ok(m.foe.slipT > 0);
  m.w.setTempoEnabled(false);
  assert.equal(m.foe.slipT, 0);
  assert.equal(m.foe.slipExposed, 0);
  assert.equal(m.foe.slipReady, false);
  assert.equal(m.foe.slipSeq, 0);
  assert.equal(m.foe.slipMoved, 0);
  let hitAfterOff = false;
  for (let i = 0; i < 40; i++) {
    const ev = m.w.update(1 / 60, { ...SIEGE_IDLE, aimYaw: m.aim, weapon: "spear" });
    if (ev.some((e) => e.kind === "hit" && e.target === m.foe.id)) hitAfterOff = true;
  }
  assert.equal(hitAfterOff, true, "关掉 tempo 后当前枪击不应再按旧 slipSeq 落空");
});

test("读枪滑步：首帧初速且不消费 rngState；弓不触发；切兵器诱滑取消枪击、露出后仍可起手", () => {
  // 首帧：6.8 m/s × 1/60 ≈ 0.113 m；rngState/strafe 完全不动。
  const c = makeSlipWorld(true);
  c.weapon = "spear";
  const rng0 = c.foe.rngState;
  const strafe0 = c.foe.strafe;
  const ev0 = c.w.update(1 / 60, { ...SIEGE_IDLE, attack: true, aimYaw: c.aim, weapon: "spear" });
  assert.ok(ev0.some((e) => e.kind === "sidestep"), "起手同帧即滑");
  assert.equal(c.w.player.attackSeq, 1, "真正进入 windup 才自增攻击序号");
  assert.equal(c.foe.slipSeq, 1);
  assert.ok(c.foe.slipT > 0);
  assert.equal(c.foe.rngState, rng0, "滑步选边不消费 rngState");
  assert.equal(c.foe.strafe, strafe0);
  assert.ok(c.foe.slipMoved > 0.09 && c.foe.slipMoved < 0.14, `首帧位移约 0.113 m，实际 ${c.foe.slipMoved.toFixed(4)}`);
  // 下一次真正起手才变成 2；硬直/冷却时 startAttack 失败不自增。
  c.w.player.phase = "idle";
  c.w.player.cooldown = 0.2;
  c.w.update(1 / 60, { ...SIEGE_IDLE, attack: true, aimYaw: c.aim, weapon: "spear" });
  assert.equal(c.w.player.phase, "idle");
  assert.equal(c.w.player.attackSeq, 1, "冷却中未进入起手 → 序号不变");

  // 弓（玩家持弓）不触发滑步。
  const bow = makeSlipWorld(true, false, "bow");
  bow.weapon = "bow";
  const rb = runSlipAttack(bow);
  assert.equal(rb.events.some((e) => e.kind === "sidestep"), false, "弓不触发滑步");
  assert.equal(bow.foe.slipSeq, 0);
  assert.equal(bow.foe.slipT, 0);

  // 换兵器取消起手（诱滑）：第一帧枪起手触发滑步，下一帧切剑取消本次枪击；敌人仍滑完并露出。
  const sw = makeSlipWorld(true);
  sw.weapon = "spear";
  const first = sw.w.update(1 / 60, { ...SIEGE_IDLE, attack: true, aimYaw: sw.aim, weapon: "spear" });
  assert.ok(first.some((e) => e.kind === "sidestep"));
  assert.equal(sw.w.player.phase, "windup");
  const switched = sw.w.update(1 / 60, { ...SIEGE_IDLE, attack: false, aimYaw: 0.35, weapon: "sword" });
  assert.equal(sw.w.player.weapon, "sword");
  assert.equal(sw.w.player.phase, "idle", "切兵器取消本次枪击起手");
  assert.ok(sw.w.player.cooldown > 0.15 && sw.w.player.cooldown <= 0.21, "换兵器 0.2 s 冷却");
  assert.equal(sw.w.player.attackSeq, 1, "换兵器不自增伤害序号");
  const rest = [...switched];
  for (let i = 0; i < 40; i++) rest.push(...sw.w.update(1 / 60, { ...SIEGE_IDLE, aimYaw: 0.35, weapon: "sword" }));
  assert.equal(rest.some((e) => e.kind === "swing" && e.fighter === "player"), false, "被取消的枪击不会挥出");
  assert.equal(rest.some((e) => e.kind === "hit" && e.fighter === "player"), false, "被取消的枪击不会命中");
  assert.ok(sw.foe.slipMoved >= 1.2, "敌人仍完成斜后侧滑步");
  assert.equal(sw.foe.slipT, 0);
  assert.equal(sw.foe.slipExposed, 0, "露出 0.30 s 后恢复");
  // 露出结束后玩家仍可自由瞄准出剑（不锁 aimYaw）。
  sw.w.player.cooldown = 0;
  sw.w.player.phase = "idle";
  sw.w.update(1 / 60, { ...SIEGE_IDLE, attack: true, aimYaw: 0.35, weapon: "sword" });
  assert.ok(Math.abs(sw.w.player.yaw - 0.35) < 1e-6, "aimYaw 未被锁死");
  assert.equal(sw.w.player.phase, "windup");
});

test("读枪滑步：多敌按 enemies 顺序预留路径，后来者改走另一侧且不叠落点", () => {
  const w = createWorld(null, false, false, false, true, false);
  const a = w.enemies.find((e) => e.id === "foothill-0");
  const b = w.enemies.find((e) => e.id === "foothill-1");
  assert.ok(a && b);
  for (const e of w.enemies) {
    if (e === a || e === b) continue;
    e.body.x = 80;
    e.body.z = 120;
    e.body.y = heightAt(80, 120);
    e.home = { x: 80, z: 120 };
    e.aggro = 0;
    e.leash = 0;
  }
  const p = w.player.body;
  p.x = 0;
  p.z = 182;
  p.y = heightAt(0, 182);
  p.vx = 0; p.vy = 0; p.vz = 0;
  w.player.yaw = 0;
  const place = (e, x, z) => {
    e.body.x = x;
    e.body.z = z;
    e.body.y = heightAt(x, z);
    e.body.vx = 0; e.body.vz = 0;
    e.home = { x, z };
    e.aggro = 0; e.leash = 0;
    e.phase = "idle"; e.timer = 0; e.cooldown = 0; e.stagger = 0;
    e.yaw = Math.PI;
  };
  place(a, -0.9, 183.0);
  place(b, -1.8, 183.6);
  w.setWeapon("spear");
  // 规划前：两名敌人两侧都有路，且同 id 派生都偏好 -1。
  assert.deepEqual(slipReadiness(a, w.player, [w.player, ...w.enemies], w.world).dirs, [1, -1]);
  assert.deepEqual(slipReadiness(b, w.player, [w.player, ...w.enemies], w.world).dirs, [1, -1]);
  assert.equal((hashSeed(a.id, "slip", 1) & 1) ? 1 : -1, -1);
  assert.equal((hashSeed(b.id, "slip", 1) & 1) ? 1 : -1, -1);
  const evs = [];
  for (let i = 0; i < 30; i++) evs.push(...w.update(1 / 60, { ...SIEGE_IDLE, attack: i < 2, aimYaw: 0, weapon: "spear" }));
  const sides = evs.filter((e) => e.kind === "sidestep");
  assert.equal(sides.length, 2, "两名敌人都滑步");
  assert.equal(sides.find((e) => e.fighter === a.id).dir, -1, "先规划者走首选 -1");
  assert.equal(sides.find((e) => e.fighter === b.id).dir, 1, "首选侧被预留 → 后来者改走 +1");
  assert.ok(a.slipMoved >= 1.2 && b.slipMoved >= 1.2);
  assert.ok(Math.hypot(a.body.x - b.body.x, a.body.z - b.body.z) >= 0.75, "落点不重叠");
  assert.equal(evs.some((e) => e.kind === "hit" && (e.target === a.id || e.target === b.id)), false, "同次枪击对两者都落空");
  const after = [];
  for (let i = 0; i < 20; i++) after.push(...w.update(1 / 60, { ...SIEGE_IDLE, aimYaw: 0, weapon: "spear" }));
  assert.equal(a.slipExposed, 0);
  assert.equal(b.slipExposed, 0);
});

test("死亡余韵：坠落致死（learning 开/关）与同帧两次命中按累计跨零归属", () => {
  const fallWorld = (learning) => {
    const w = createWorld(null, false, false, false, false, learning);
    for (const e of w.enemies) {
      e.body.x = 80;
      e.body.z = 120;
      e.body.y = heightAt(80, 120);
      e.home = { x: 80, z: 120 };
      e.aggro = 0;
      e.leash = 0;
    }
    const p = w.player.body;
    p.x = 0;
    p.z = 182;
    p.y = heightAt(0, 182) + 12;
    p.vx = 0; p.vy = 0; p.vz = 0;
    p.grounded = false;
    p.fallFrom = p.y;
    w.player.hp = 5;
    w.player.body.hp = 5;
    return w;
  };
  const runFall = (learning) => {
    const w = fallWorld(learning);
    const evs = [];
    for (let i = 0; i < 300; i++) {
      evs.push(...w.update(1 / 60, SIEGE_IDLE));
      if (evs.some((e) => e.kind === "died")) break;
    }
    return evs;
  };
  const fall = runFall(true);
  assert.ok(fall.some((e) => e.kind === "message" && e.text.startsWith("坠落")));
  assert.equal(fall.find((e) => e.kind === "deathLesson")?.lessonId, "fall", "坠落扣血到 0 → fall");
  assert.ok(fall.some((e) => e.kind === "died"));
  const fallOff = runFall(false);
  assert.ok(fallOff.some((e) => e.kind === "died"));
  assert.equal(fallOff.some((e) => e.kind === "deathLesson"), false, "learning 关坠落不发 deathLesson");

  // 同帧两刀：正面第一刀不致死（12 → 3 左右），背后第二刀致死 → 归属背刺。
  const multi = createWorld(null, false, false, false, false, true);
  const front = multi.enemies.find((e) => e.id === "foothill-0");
  const back = multi.enemies.find((e) => e.id === "foothill-1");
  for (const e of multi.enemies) {
    if (e === front || e === back) continue;
    e.body.x = 80;
    e.body.z = 120;
    e.body.y = heightAt(80, 120);
    e.home = { x: 80, z: 120 };
    e.aggro = 0;
    e.leash = 0;
  }
  const p = multi.player.body;
  p.x = 0;
  p.z = 181.5;
  p.y = heightAt(0, 181.5);
  p.vx = 0; p.vy = 0; p.vz = 0;
  multi.player.yaw = Math.PI; // 玩家朝 -z（正对 front，背对 back）
  multi.player.phase = "idle"; multi.player.stagger = 0; multi.player.cooldown = 0;
  multi.player.hp = 12;
  p.hp = 12;
  const arm = (e, z, yaw) => {
    e.body.x = 0;
    e.body.z = z;
    e.body.y = heightAt(0, z);
    e.body.vx = 0; e.body.vz = 0;
    e.home = { x: 0, z };
    e.aggro = 99; e.leash = 99;
    e.phase = "windup";
    e.timer = 0.001;
    e.attackKind = "normal";
    e.cooldown = 0; e.stagger = 0;
    e.yaw = yaw;
  };
  arm(front, 180.1, 0); // 面向 +z 的玩家
  arm(back, 182.9, Math.PI); // 面向 -z 的玩家
  const mev = [];
  for (let i = 0; i < 6; i++) {
    mev.push(...multi.update(1 / 60, SIEGE_IDLE));
    if (mev.some((e) => e.kind === "died")) break;
  }
  const hits = mev.filter((e) => e.kind === "hit" && e.target === "player");
  assert.equal(hits.length, 2, "同帧两刀都命中");
  assert.equal(hits[0].fighter, front.id);
  assert.equal(hits[0].fromBack, undefined, "正面第一刀不是背刺");
  assert.equal(hits[1].fighter, back.id);
  assert.equal(hits[1].fromBack, true, "背后第二刀是真后锥");
  assert.equal(mev.find((e) => e.kind === "deathLesson")?.lessonId, "back", "累计跨零的那一刀决定复盘");
});

test("读枪滑步：威胁距离带 1.5 / 2.5 / 3.0 m 都触发滑步并让本次枪击落空", () => {
  for (const dist of [1.5, 2.5, 3.0]) {
    const ctx = makeSlipWorld(true);
    ctx.weapon = "spear";
    const z = 182 - dist;
    ctx.foe.body.z = z;
    ctx.foe.body.y = heightAt(0, z);
    ctx.foe.home = { x: 0, z };
    const r = runSlipAttack(ctx, 80);
    assert.equal(r.events.filter((e) => e.kind === "sidestep").length, 1, `dist=${dist} 应触发一次滑步`);
    assert.ok(ctx.foe.slipMoved >= 1.2, `dist=${dist} 实际滑开 ${ctx.foe.slipMoved.toFixed(2)} m`);
    assert.equal(r.events.some((e) => e.kind === "hit" && e.target === ctx.foe.id), false, `dist=${dist} 本次枪击落空`);
    assert.equal(ctx.foe.hp, 100, `dist=${dist} 目标未掉血`);
  }
});

test("读枪滑步：真实地形边界（侧后落点出界）dirs 为空 → 枪必中", () => {
  const w = createWorld(null, false, false, false, true, false);
  const foe = w.enemies.find((e) => e.id === "foothill-0");
  for (const e of w.enemies) {
    if (e === foe) continue;
    e.body.x = 60;
    e.body.z = 100;
    e.body.y = heightAt(60, 100);
    e.home = { x: 60, z: 100 };
    e.aggro = 0;
    e.leash = 0;
  }
  const p = w.player.body;
  p.x = 0; p.z = 247.5; p.y = heightAt(0, 247.5); p.vx = 0; p.vy = 0; p.vz = 0;
  foe.body.x = 0; foe.body.z = 249.5; foe.body.y = heightAt(0, 249.5); foe.body.vx = 0; foe.body.vz = 0;
  foe.home = { x: 0, z: 249.5 };
  foe.aggro = 0; foe.leash = 0; foe.phase = "idle"; foe.timer = 0; foe.cooldown = 0; foe.stagger = 0;
  foe.yaw = Math.PI;
  w.player.yaw = 0;
  w.setWeapon("spear");
  // 真实地形 + 世界边界（|z| ≤ 250）：斜后侧 1.9 m 落点 z≈250.4 出界，两侧都无路。
  assert.deepEqual(slipReadiness(foe, w.player, [w.player, ...w.enemies], w.world).dirs, []);
  const evs = [];
  for (let i = 0; i < 80; i++) {
    evs.push(...w.update(1 / 60, { ...SIEGE_IDLE, attack: i < 2, aimYaw: 0, weapon: "spear" }));
    if (i === 1) assert.equal(foe.slipReady, false, "无侧后路 → slipReady=false");
  }
  assert.equal(evs.some((e) => e.kind === "sidestep"), false, "无侧后路不触发滑步");
  const hit = evs.find((e) => e.kind === "hit" && e.target === foe.id && e.fighter === "player");
  assert.ok(hit, "同一位置枪刺必中");
  assert.equal(hit.damage, 52);
  assert.equal(foe.hp, 48);
});

console.log("坡地失衡（slope）");

test("坡地失衡：spearSlopeScale 阈值/线性/封顶/非法值", () => {
  assert.equal(SLOPE_START, 0.42);
  assert.equal(SLOPE_FULL, 0.68);
  assert.equal(SLOPE_CONE_MIN, 0.62);
  assert.equal(spearSlopeScale(0), 1);
  assert.equal(spearSlopeScale(SLOPE_START), 1, "0.42 起不收窄");
  assert.ok(Math.abs(spearSlopeScale(0.55) - 0.81) < 1e-12, "0.55 中点线性 0.81");
  assert.equal(spearSlopeScale(SLOPE_FULL), 0.62, "0.68 封顶");
  assert.equal(spearSlopeScale(0.8), 0.62, "超过封顶仍 0.62");
  assert.equal(spearSlopeScale(Number.NaN), 1, "NaN 不衰减");
  let prev = 1;
  for (let i = 0; i <= 100; i++) {
    const s = spearSlopeScale(0.3 + (i / 100) * 0.5);
    assert.ok(s <= prev + 1e-12, "单调不增");
    assert.ok(s >= 0.62 - 1e-12 && s <= 1 + 1e-12);
    prev = s;
  }
});

function slopeMeleeWorld(slope, enabled = true) {
  return { ...flatDuelWorld(), slopeAt: () => slope, slope: enabled };
}

function slopeMelee(world, off, { attackerWeapon = "spear", team = "player", dist = 2.4 } = {}) {
  const a = makeFighter({ id: "s-a", team, x: 0, z: 0, y: 0, weapon: attackerWeapon });
  a.yaw = 0;
  const t = makeFighter({
    id: "s-t", team: team === "player" ? "bandit" : "player",
    x: Math.sin(off) * dist, z: Math.cos(off) * dist, y: 0, weapon: "sword", hp: 100,
  });
  t.yaw = Math.PI;
  const events = [];
  resolveMelee(a, [a, t], world, events);
  return { hit: events.some((e) => e.kind === "hit" && e.target === t.id), hp: t.hp, events, attacker: a, target: t };
}

test("坡地失衡：只收窄刺击（枪）扇面半角，保留 +0.1 容差，敌我对称，tryExecute 不吃衰减", () => {
  // 平地：半角 0.35 + 0.1 容差 = 0.45 rad。0.449 命中，0.451 落空。
  assert.equal(slopeMelee(slopeMeleeWorld(0), 0.44).hit, true, "平地 0.44 命中");
  assert.equal(slopeMelee(slopeMeleeWorld(0), 0.451).hit, false, "平地 0.451 落空");

  // 陡坡封顶：0.35 × 0.62 + 0.1 = 0.317 rad。0.30 命中，0.33 落空。
  assert.equal(slopeMelee(slopeMeleeWorld(0.68), 0.30).hit, true, "陡坡 0.30 命中");
  assert.equal(slopeMelee(slopeMeleeWorld(0.68), 0.33).hit, false, "陡坡 0.33 落空");
  assert.equal(slopeMelee(slopeMeleeWorld(0.8), 0.44).hit, false, "陡坡 0.44 落空");
  assert.equal(slopeMelee(slopeMeleeWorld(0.8), 0.30).hit, true, "超过封顶按 0.68 同值");
  // 阈值边界：0.42 不衰减；0.5 线性缩放（0.8831 → 有效半角 0.4091）；0.55 → 0.3835。
  assert.equal(slopeMelee(slopeMeleeWorld(0.42), 0.44).hit, true, "0.42 阈值不衰减");
  assert.equal(slopeMelee(slopeMeleeWorld(0.5), 0.40).hit, true);
  assert.equal(slopeMelee(slopeMeleeWorld(0.5), 0.42).hit, false);
  assert.equal(slopeMelee(slopeMeleeWorld(0.55), 0.38).hit, true);
  assert.equal(slopeMelee(slopeMeleeWorld(0.55), 0.39).hit, false);

  // 只作用刺击类：剑/鞭/弓在陡坡照常命中（偏移落在各自收窄后会失手的区间）。
  for (const [wpn, off, dist] of [["sword", 0.88, 1.2], ["whip", 1.45, 2.2], ["bow", 0.15, 4.0]]) {
    const steep = slopeMelee(slopeMeleeWorld(0.8), off, { attackerWeapon: wpn, dist });
    const flat = slopeMelee(slopeMeleeWorld(0), off, { attackerWeapon: wpn, dist });
    assert.equal(steep.hit, true, `${wpn} 不受坡地衰减`);
    assert.equal(flat.hit, true, `${wpn} 平地照常命中`);
  }

  // 开关缺省/关：陡坡也不收窄。
  const noFlag = { ...flatDuelWorld(), slopeAt: () => 0.8 };
  assert.equal(slopeMelee(noFlag, 0.44).hit, true, "缺 slope 字段等价于关");
  assert.equal(slopeMelee(slopeMeleeWorld(0.8, false), 0.44).hit, true, "slope=false 不收窄");

  // 敌我对称：同坡度下敌枪对我、我枪对敌，斜 0.44 都落空，正 0.2 都命中且同伤害。
  assert.equal(slopeMelee(slopeMeleeWorld(0.8), 0.44, { team: "bandit" }).hit, false, "敌枪陡坡 0.44 落空");
  assert.equal(slopeMelee(slopeMeleeWorld(0), 0.44, { team: "bandit" }).hit, true, "敌枪平地 0.44 命中");
  const p2e = slopeMelee(slopeMeleeWorld(0.8), 0.2, { team: "player" });
  const e2p = slopeMelee(slopeMeleeWorld(0.8), 0.2, { team: "bandit" });
  assert.equal(p2e.hit, true);
  assert.equal(e2p.hit, true);
  assert.equal(p2e.hp, 48);
  assert.equal(e2p.hp, 48, "敌我枪手同伤害");

  // 走真实 stepFighter 起手→生效路径：同一刀陡坡落空、平地命中。
  const stepAt = (world) => {
    const a = makeFighter({ id: "st-a", team: "player", x: 0, z: 0, y: 0, weapon: "spear" });
    a.yaw = 0;
    a.phase = "windup";
    a.timer = 0.001;
    const t = makeFighter({ id: "st-t", team: "bandit", x: Math.sin(0.44) * 2.4, z: Math.cos(0.44) * 2.4, y: 0, weapon: "sword", hp: 100 });
    t.yaw = Math.PI;
    const events = [];
    stepFighter(a, [a, t], world, 1 / 60, events);
    return events.some((e) => e.kind === "hit" && e.target === t.id);
  };
  assert.equal(stepAt(slopeMeleeWorld(0.8)), false, "stepFighter 陡坡同一刀落空");
  assert.equal(stepAt(slopeMeleeWorld(0)), true, "stepFighter 平地同一刀命中");

  // tryExecute 不缩放：半角仍是 0.35 + 0.25 = 0.60 rad（与平地一致）。
  const tryAt = (off, enabled = true) => {
    const a = makeFighter({ id: "ex-a", team: "player", x: 0, z: 0, y: 0, weapon: "spear" });
    a.yaw = 0;
    const t = makeFighter({ id: "ex-t", team: "bandit", x: Math.sin(off) * 2.4, z: Math.cos(off) * 2.4, y: 0, weapon: "sword", hp: 100 });
    t.yaw = Math.PI;
    t.executable = 2.2;
    t.stagger = 1;
    const events = [];
    const ok = tryExecute(a, [a, t], slopeMeleeWorld(0.8, enabled), events);
    return { ok, dead: t.dead, hp: t.hp, events };
  };
  const ex = tryAt(0.42);
  assert.equal(ex.ok, true, "处决不受陡坡半角收窄影响");
  assert.equal(ex.dead, true);
  assert.equal(ex.hp, 0);
  assert.ok(ex.events.some((e) => e.kind === "execute"));
  assert.equal(tryAt(0.59).ok, true, "0.59 < 0.60 成功");
  assert.equal(tryAt(0.61).ok, false, "0.61 > 0.60 失败（与平地一致）");
  assert.equal(tryAt(0.42, false).ok, true, "关 flag 同样成功");
});

test("坡地失衡：flag 接线、默认关零变化、真实陡坡/平地对比、运行时切换不消费 rng", () => {
  // 默认关（不传第 7 参）：slopeEnabled=false，world.slope 不为 true。
  const off = createWorld(null, false, false, false, false, false);
  assert.equal(off.slopeEnabled, false);
  assert.notEqual(off.world.slope, true);
  // 显式开第 7 参：判定对象同步到 world.slope。
  const on = createWorld(null, false, false, false, false, false, true);
  assert.equal(on.slopeEnabled, true);
  assert.equal(on.world.slope, true);

  // 真实地形坐标（坡度实测）：陡坡 (-38,-42) ≈0.7527 封顶；平地 (0,196) ≈0.0146 不衰减。
  assert.ok(slopeAt(-38, -42) > SLOPE_FULL, `陡坡点坡度 ${slopeAt(-38, -42)}`);
  assert.ok(slopeAt(0, 196) < SLOPE_START, `平地点坡度 ${slopeAt(0, 196)}`);
  const realHit = (w, px, pz, yaw, off, weapon = "spear") => {
    const a = makeFighter({ id: "real-a", team: "player", x: px, z: pz, y: heightAt(px, pz), weapon });
    a.yaw = yaw;
    const yaw2 = yaw + off;
    const tx = px + Math.sin(yaw2) * 2.4;
    const tz = pz + Math.cos(yaw2) * 2.4;
    const t = makeFighter({ id: "real-t", team: "bandit", x: tx, z: tz, y: heightAt(tx, tz), weapon: "sword", hp: 100 });
    t.yaw = yaw + Math.PI;
    const events = [];
    resolveMelee(a, [a, t], w.world, events);
    return { hit: events.some((e) => e.kind === "hit" && e.target === t.id), hp: t.hp, target: t };
  };
  const steepYaw = Math.atan2(-36.268 - -38, -42.999 - -42); // 指向坡下 2 m 处的基准朝向
  assert.ok(realHit(on, 0, 196, 0, 0.44).hit, "平地 0.44 命中");
  assert.equal(realHit(on, 0, 196, 0, 0.451).hit, false, "平地 0.451 落空");
  assert.equal(realHit(on, -38, -42, steepYaw, 0.44).hit, false, "真实陡坡 0.44 落空");
  assert.ok(realHit(on, -38, -42, steepYaw, 0.30).hit, "真实陡坡 0.30 命中");

  // 运行时切换：同一 world 对象、同一批敌人（id/位置/rngState/strafe 不变），只改判定开关。
  const rt = createWorld(null, false, false, false, false, false, true);
  const sameWorld = rt.world;
  const ids = rt.enemies.map((e) => `${e.id}:${e.kind}`).join(",");
  const before = rt.enemies.map((e) => [e.body.x, e.body.z, e.rngState, e.strafe]);
  const realHitOn = (w) => {
    const a = makeFighter({ id: "rt-a", team: "player", x: -38, z: -42, y: heightAt(-38, -42), weapon: "spear" });
    a.yaw = steepYaw;
    const yaw2 = steepYaw + 0.44;
    const tx = -38 + Math.sin(yaw2) * 2.4;
    const tz = -42 + Math.cos(yaw2) * 2.4;
    const t = makeFighter({ id: "rt-t", team: "bandit", x: tx, z: tz, y: heightAt(tx, tz), weapon: "sword", hp: 100 });
    t.yaw = steepYaw + Math.PI;
    const events = [];
    resolveMelee(a, [a, t], w.world, events);
    return { hit: events.some((e) => e.kind === "hit" && e.target === t.id), rngAfter: t.rngState, rngExpected: hashSeed("rt-t", "ai") };
  };
  assert.equal(realHitOn(rt).hit, false, "开 slope：陡坡 0.44 落空");
  rt.setSlopeEnabled(false);
  assert.equal(rt.slopeEnabled, false);
  assert.equal(rt.world.slope, false);
  assert.equal(rt.world, sameWorld, "切换只改同一 world 对象的开关");
  assert.equal(realHitOn(rt).hit, true, "运行时关 slope：同一刀恢复命中");
  assert.equal(realHitOn(rt).rngAfter, hashSeed("rt-t", "ai"), "resolveMelee 不消费 rng");
  assert.equal(rt.enemies.map((e) => `${e.id}:${e.kind}`).join(","), ids, "不重填敌人");
  assert.deepEqual(rt.enemies.map((e) => [e.body.x, e.body.z, e.rngState, e.strafe]), before, "不改敌人位置/随机状态");
  rt.setSlopeEnabled(true);
  assert.equal(rt.slopeEnabled, true);
  assert.equal(rt.world.slope, true);
  assert.equal(realHitOn(rt).hit, false, "再开 slope：恢复收窄");
  assert.deepEqual(rt.enemies.map((e) => [e.body.x, e.body.z, e.rngState, e.strafe]), before, "反复切换仍不动敌人/rng");
});

// —— full/v2 战斗重制（武器独有动词 + 敌人压力） ——
function v2FlatWorld(extra = {}) {
  return {
    heightAt: () => 0,
    slopeAt: () => 0,
    walkableAt: () => true,
    waterDepthAt: () => 0,
    waterLevel: -100,
    blockedAt: () => false,
    blocksSight: () => false,
    ...extra,
  };
}

test("v2 剑：弹反开 2.2 s 反击窗，反击命中 ×1.6 并额外削破绽；非剑不触发", () => {
  const world = v2FlatWorld({ v2: true });
  const off = v2FlatWorld();
  const parrySetup = (w, weapon = "sword") => {
    const a = makeFighter({ id: "a", team: "bandit", x: 0, z: 0, y: 0, weapon: "sword" });
    a.yaw = 0;
    a.attackKind = "normal";
    const t = makeFighter({ id: "t", team: "player", x: 0, z: 1.5, y: 0, weapon });
    t.yaw = Math.PI;
    t.guard = true;
    t.guardAge = 0.05;
    t.parryWindow = PARRY_WINDOW_DESKTOP;
    const events = [];
    resolveMelee(a, [a, t], w, events);
    return { a, t, events };
  };
  const on = parrySetup(world);
  assert.ok(on.events.some((e) => e.kind === "parry"));
  assert.equal(on.t.riposte, V2_RIPOSTE_WINDOW, "剑弹反成功应开反击窗");
  assert.equal(on.a.stagger >= 0.9, true);
  // 非剑（枪/鞭/弓）弹反不开反击窗。
  assert.equal(parrySetup(world, "spear").t.riposte, 0);
  assert.equal(parrySetup(world, "whip").t.riposte, 0);
  // 旧版（v2 关）弹反不开窗。
  assert.equal(parrySetup(off).t.riposte, 0);

  const strike = (w, riposte) => {
    const p = makeFighter({ id: "p", team: "player", x: 0, z: 1.5, y: 0, weapon: "sword" });
    p.yaw = Math.PI;
    p.riposte = riposte;
    const e = makeFighter({ id: "e", team: "bandit", x: 0, z: 0, y: 0, weapon: "sword", hp: 100 });
    e.yaw = 0;
    const events = [];
    resolveMelee(p, [p, e], w, events);
    const hit = events.find((ev) => ev.kind === "hit");
    return { p, e, events, hit };
  };
  const normal = strike(world, 0);
  const riposte = strike(world, V2_RIPOSTE_WINDOW);
  assert.equal(normal.hit.damage, 26, "无反击窗的剑击 26");
  assert.equal(Math.round(26 * V2_RIPOSTE_DAMAGE), 42);
  assert.equal(riposte.hit.damage, 42, "反击命中 ×1.6");
  assert.equal(riposte.hit.riposte, true);
  assert.equal(riposte.p.riposte, 0, "反击命中后窗口清零");
  assert.equal(riposte.e.posture, V2_RIPOSTE_POSTURE, "反击额外削破绽");
  assert.equal(normal.e.posture, 0);
  // 旧版即使有 riposte 值也不生效（零回归）。
  const old = strike(off, V2_RIPOSTE_WINDOW);
  assert.equal(old.hit.damage, 26);
  assert.equal(old.e.posture, 0);
});

test("v2 剑：举守拨箭——完美窗口弹回箭矢并开反击窗，普通举守只挡下；侧背无效", () => {
  const shoot = (w, guardAge, yaw = 0) => {
    const archer = makeFighter({ id: "archer", team: "bandit", x: 0, z: 10, y: 0, weapon: "bow" });
    const p = makeFighter({ id: "player", team: "player", x: 0, z: 0, y: 0, weapon: "sword" });
    p.yaw = yaw;
    p.guard = true;
    p.guardAge = guardAge;
    p.parryWindow = PARRY_WINDOW_DESKTOP;
    const arrows = [launchArrow("arr", archer, { x: 0, y: 1.05, z: 0 }, 8)];
    const events = [];
    for (let i = 0; i < 40 && arrows.length && !events.some((e) => e.kind === "parry" || e.kind === "block"); i++) {
      stepArrows(arrows, [p, archer], w, 1 / 60, events);
    }
    return { p, arrows, events };
  };
  const w = v2FlatWorld({ v2: true });
  const perfect = shoot(w, 0.05);
  assert.ok(perfect.events.some((e) => e.kind === "parry"), "窗口内拨箭算完美弹反");
  assert.equal(perfect.p.hp, 100, "拨箭不掉血");
  assert.equal(perfect.p.riposte, V2_RIPOSTE_WINDOW, "拨箭也开反击窗");
  assert.equal(perfect.p.posture, 20, "拨箭攒破绽");
  assert.equal(perfect.arrows.length, 1, "箭被弹回而不是消失");
  assert.equal(perfect.arrows[0].team, "player", "弹回的箭换阵营帮玩家打");
  assert.equal(perfect.arrows[0].owner, "player");
  assert.equal(perfect.arrows[0].damage, V2_ARROW_DEFLECT_DAMAGE);
  assert.ok(perfect.arrows[0].vz > 0, "箭折返朝来向飞");

  const held = shoot(w, 0.5);
  assert.ok(held.events.some((e) => e.kind === "block"), "窗口外只是普通挡下");
  assert.equal(held.arrows.length, 0, "普通挡下的箭被消耗");
  assert.equal(held.p.hp, 100);
  assert.equal(held.p.riposte, 0);

  const back = shoot(w, 0.05, Math.PI);
  assert.equal(back.arrows.length, 0, "背对来箭挡不住");
  assert.ok(back.p.hp < 100);

  const old = shoot(v2FlatWorld(), 0.05);
  assert.equal(old.arrows.length, 0, "旧版剑不能拨箭");
  assert.ok(old.p.hp < 100);
  assert.equal(old.events.some((e) => e.kind === "parry"), false);
});

test("v2 枪：重刺破盾更久、削破绽并击退，轻刺仍被盾挡；非枪重击不击退", () => {
  const world = v2FlatWorld({ v2: true });
  const thrust = (w, heavy, weapon = "spear") => {
    const p = makeFighter({ id: "p", team: "player", x: 0, z: 0, y: 0, weapon });
    p.yaw = 0;
    p.heavy = heavy;
    p.attackKind = heavy ? "break" : "normal";
    const s = makeFighter({ id: "s", team: "bandit", kind: "shield-bandit", x: 0, z: 1.6, y: 0, weapon: "sword", hp: 100 });
    s.yaw = Math.PI;
    s.shield = true;
    const events = [];
    resolveMelee(p, [p, s], w, events);
    return { s, events };
  };
  const light = thrust(world, false);
  assert.ok(light.events.some((e) => e.kind === "shieldBlock"), "轻刺被盾挡");
  assert.equal(light.s.hp, 100);
  assert.equal(light.s.shieldBroken, 0);
  assert.equal(light.s.body.z, 1.6, "被挡不击退");

  const heavy = thrust(world, true);
  assert.ok(heavy.events.some((e) => e.kind === "shieldBreak"));
  assert.ok(Math.abs(heavy.s.shieldBroken - SHIELD_BREAK_TIME * V2_SPEAR_BREAK_SCALE) < 1e-6, "枪破盾时间 ×1.3");
  assert.ok(heavy.s.hp < 100, "破盾同帧伤害照常结算");
  assert.ok(Math.abs(heavy.s.body.z - (1.6 + V2_SPEAR_SHOVE)) < 1e-6, "枪重刺把盾匪推退 0.9 m");
  assert.ok(heavy.s.posture >= V2_SPEAR_POSTURE * 2, "破盾 + 命中各削一次破绽");
  assert.ok(heavy.s.stagger >= 0.75);

  // 旧版枪重刺破盾不延时、不击退。
  const old = thrust(v2FlatWorld(), true);
  assert.ok(Math.abs(old.s.shieldBroken - SHIELD_BREAK_TIME) < 1e-6);
  assert.equal(old.s.body.z, 1.6);
  // 剑重击破盾不击退（击退是枪的专属）。
  const sword = thrust(world, true, "sword");
  assert.equal(sword.s.body.z, 1.6);
  assert.equal(sword.s.posture, 0);
});

test("v2 箭：打断起手（快刀连斩/首领红刀/普通兵），重箭更痛、破绽更多；旧版不打断", () => {
  const world = v2FlatWorld({ v2: true });
  const shootAt = (w, kind, opts = {}) => {
    const { heavy = false, phase = "windup", comboLeft = 0, boss = false, hp = 200 } = opts;
    const p = makeFighter({ id: "p", team: "player", x: 0, z: 0, y: 0, weapon: "bow" });
    const e = makeFighter({ id: "e", team: "bandit", kind, x: 0, z: 5, y: 0, weapon: "sword", hp, boss });
    e.yaw = Math.PI;
    e.phase = phase;
    e.timer = 0.2;
    e.comboLeft = comboLeft;
    const arrows = [launchArrow("arr", p, { x: 0, y: 1.05, z: 5 }, 24 * (heavy ? V2_ARROW_HEAVY_SCALE : 1), heavy)];
    const events = [];
    for (let i = 0; i < 60 && arrows.length; i++) stepArrows(arrows, [p, e], w, 1 / 60, events);
    return { e, events, hit: events.find((ev) => ev.kind === "arrowHit") };
  };
  const normal = shootAt(world, "swift-bandit", { comboLeft: 2 });
  assert.ok(normal.hit, "箭应命中");
  assert.equal(normal.hit.interrupt, true, "命中起手 → 打断");
  assert.equal(normal.e.phase, "idle", "打断起手回到待机");
  assert.equal(normal.e.comboLeft, 0, "快刀连斩被打断");
  assert.ok(normal.e.stagger >= V2_ARROW_INTERRUPT_STAGGER - 1e-6);
  assert.equal(normal.e.posture, V2_ARROW_INTERRUPT_POSTURE);
  assert.equal(normal.e.cooldown >= V2_ARROW_INTERRUPT_COOLDOWN, true);

  const heavy = shootAt(world, "saber-bandit", { heavy: true, boss: true, phase: "windup" });
  assert.equal(heavy.hit.interrupt, true, "重箭同样打断首领红刀起手");
  assert.equal(Math.round(heavy.hit.damage), Math.round(24 * V2_ARROW_HEAVY_SCALE));
  assert.ok(heavy.e.stagger >= V2_ARROW_HEAVY_STAGGER - 1e-6);
  assert.equal(heavy.e.posture, V2_ARROW_HEAVY_POSTURE);

  const recovering = shootAt(world, "saber-bandit", { phase: "recover" });
  assert.equal(recovering.hit.interrupt, undefined, "收招中不打断");
  assert.equal(recovering.e.phase, "recover");

  const old = shootAt(v2FlatWorld(), "swift-bandit", { comboLeft: 2 });
  assert.equal(old.hit.interrupt, undefined, "旧版箭不打断");
  assert.equal(old.e.phase, "windup");
  assert.equal(old.e.comboLeft, 2);
});

test("v2 鞭：重扫缴械非首领近战（3.2 s 不能起手），轻扫只抽中起手/出招者；首领免疫", () => {
  const world = v2FlatWorld({ v2: true });
  const lash = (w, opts = {}) => {
    const { heavy = false, phase = "idle", boss = false, kind = "saber-bandit", weapon = "sword" } = opts;
    const p = makeFighter({ id: "p", team: "player", x: 0, z: 0, y: 0, weapon: "whip" });
    p.yaw = 0;
    p.heavy = heavy;
    p.attackKind = heavy ? "break" : "normal";
    const e = makeFighter({ id: "e", team: "bandit", kind, x: 0, z: 1.8, y: 0, weapon, hp: 100, boss });
    e.yaw = Math.PI;
    e.phase = phase;
    e.timer = 0.2;
    const events = [];
    resolveMelee(p, [p, e], w, events);
    return { e, events };
  };
  const heavy = lash(world, { heavy: true });
  assert.ok(heavy.events.some((ev) => ev.kind === "disarm"));
  assert.equal(heavy.e.disarmed, V2_DISARM_TIME);
  assert.equal(heavy.e.phase, "idle");
  assert.equal(startAttack(heavy.e, Math.PI), false, "缴械中不能起手");
  heavy.e.disarmed = 0;
  heavy.e.stagger = 0;
  heavy.e.cooldown = 0;
  assert.equal(startAttack(heavy.e, Math.PI), true, "缴械结束后恢复起手");

  const lightIdle = lash(world, {});
  assert.equal(lightIdle.events.some((ev) => ev.kind === "disarm"), false, "轻扫满状态的敌人不缴械");
  assert.equal(lightIdle.e.disarmed, 0);
  const lightWindup = lash(world, { phase: "windup" });
  assert.ok(lightWindup.events.some((ev) => ev.kind === "disarm"), "轻扫抽中起手中的敌人缴械");
  assert.equal(lightWindup.e.phase, "idle");

  const boss = lash(world, { heavy: true, boss: true });
  assert.equal(boss.events.some((ev) => ev.kind === "disarm"), false, "首领不吃缴械");
  assert.equal(boss.e.disarmed, 0);
  // 弓手/锣手/墙上弓手不缴械（手里没近战兵器）。
  assert.equal(lash(world, { heavy: true, kind: "archer", weapon: "bow" }).e.disarmed, 0);
  assert.equal(lash(world, { heavy: true, kind: "gong-ringer" }).e.disarmed, 0);

  const old = lash(v2FlatWorld(), { heavy: true });
  assert.equal(old.events.some((ev) => ev.kind === "disarm"), false, "旧版鞭不缴械");
  assert.equal(old.e.disarmed, 0);

  assert.equal(soundForWorldEvent({ kind: "disarm", fighter: "p", target: "e", x: 0, y: 0, z: 0 }), "disarm");
});

test("v2 玩家受击：0.22 s 硬直并断招（轻松模式保留旧霸体），敌人收招更短", () => {
  const hitPlayer = (w, opts = {}) => {
    const { easy = false, swift = false, phase = "windup", guard = false } = opts;
    const a = makeFighter({ id: "a", team: "bandit", kind: swift ? "swift-bandit" : "saber-bandit", x: 0, z: 0, y: 0, weapon: "sword" });
    a.yaw = 0;
    const p = makeFighter({ id: "p", team: "player", x: 0, z: 1.5, y: 0, weapon: "sword" });
    p.yaw = Math.PI;
    p.phase = phase;
    p.timer = 0.2;
    p.heavy = true;
    p.attackKind = "break";
    p.guard = guard;
    if (easy) p.damageTaken = 0.6;
    const events = [];
    resolveMelee(a, [a, p], w, events);
    return { p, events, hit: events.find((ev) => ev.kind === "hit") };
  };
  const world = v2FlatWorld({ v2: true });
  const on = hitPlayer(world);
  assert.equal(on.p.stagger, V2_PLAYER_STAGGER, "玩家轻击硬直 0.22 s");
  assert.equal(on.p.phase, "idle", "起手中挨打被断招");
  assert.equal(on.p.heavy, false);
  assert.equal(on.p.attackKind, "normal");
  assert.equal(on.p.cooldown >= 0.22, true, "断招后有短冷却");
  assert.equal(on.hit.damage, 26, "伤害不吃玩家伤害系数（bandit 的 damageScale 在生成时）");
  const swift = hitPlayer(world, { swift: true });
  assert.equal(swift.p.stagger, V2_SWIFT_STAGGER, "快刀手命中 0.34 s 硬直");
  const easy = hitPlayer(world, { easy: true });
  assert.equal(easy.p.stagger, 0.05, "轻松模式保留 0.05 s 旧硬直");
  assert.equal(easy.p.phase, "windup", "轻松模式不断招");
  const old = hitPlayer(v2FlatWorld());
  assert.equal(old.p.stagger, 0.05, "旧版霸体 0.05 s");
  assert.equal(old.p.phase, "windup", "旧版不断招");
  // 格挡不触发断招。
  const blocked = hitPlayer(world, { guard: true });
  assert.ok(blocked.events.some((ev) => ev.kind === "block"));
  assert.equal(blocked.p.phase, "windup");

  const cooldownOf = (w, weapon, kind = "saber-bandit") => {
    const e = makeFighter({ id: "e", team: "bandit", kind, x: 0, z: 0, y: 0, weapon });
    e.phase = "recover";
    e.timer = 0.001;
    stepFighter(e, [e], w, 0.01, []);
    return e.cooldown;
  };
  assert.equal(cooldownOf(world, "sword"), V2_ENEMY_COOLDOWN_SWORD);
  assert.equal(cooldownOf(world, "sword", "swift-bandit"), V2_ENEMY_COOLDOWN_SWIFT);
  assert.equal(cooldownOf(world, "spear", "spear-guard"), V2_ENEMY_COOLDOWN_OTHER);
  const oldWorld = v2FlatWorld();
  assert.equal(cooldownOf(oldWorld, "sword"), 1.0);
  assert.equal(cooldownOf(oldWorld, "sword", "swift-bandit"), SWIFT_COOLDOWN);
  assert.equal(cooldownOf(oldWorld, "spear", "spear-guard"), 1.25);
});

test("v2 编组与开关：full 开启时导演 3 人 / 0.45 s、敌人伤害系数上调；运行时切换同一 world 不消耗 rng", () => {
  assert.equal(DIRECTOR_MAX_ATTACKERS, 2);
  assert.equal(DIRECTOR_ATTACK_GAP, 0.7);
  const classic = createWorld(null, false, false, false, false, false, false, false);
  assert.equal(classic.fullEnabled, false);
  assert.equal(classic.world.v2, false);
  assert.equal(classic.director.maxAttackers, 2);
  assert.equal(classic.director.gap, 0.7);
  const foot = (w) => w.enemies.find((e) => e.id.startsWith("foothill-"));
  assert.equal(foot(classic).damageScale, 0.34);

  const full = createWorld(null, true, true, true, true, false, true, true);
  assert.equal(full.fullEnabled, true);
  assert.equal(full.world.v2, true);
  assert.equal(full.director.maxAttackers, 3);
  assert.equal(full.director.gap, 0.45);
  assert.ok(full.enemies.some((e) => e.kind === "shield-bandit"), "full 编组含盾匪");
  assert.ok(full.enemies.some((e) => e.kind === "swift-bandit"), "full 编组含快刀手");
  const kinds = new Set(full.enemies.map((e) => e.kind));
  for (const k of ["saber-bandit", "spear-guard", "archer", "shield-bandit", "swift-bandit", "gong-ringer", "posted-archer"]) {
    assert.ok(kinds.has(k), `full 编组应含 ${k}`);
  }
  assert.ok(Math.abs(foot(full).damageScale - 0.42) < 1e-9, "杂兵伤害系数 0.42");
  assert.ok(Math.abs(full.enemies.find((e) => e.boss).damageScale - 0.5) < 1e-9, "首领伤害系数 0.5");

  const rt = createWorld(null, false, false, false, false, false, false, false);
  const sameTerrain = rt.world;
  const ids = rt.enemies.map((e) => e.id).join(",");
  const rngBefore = rt.enemies.map((e) => e.rngState);
  rt.setFullEnabled(true);
  assert.equal(rt.fullEnabled, true);
  assert.equal(rt.world, sameTerrain, "切换不换 terrain 对象");
  assert.equal(rt.world.v2, true);
  assert.equal(rt.director.maxAttackers, 3);
  assert.equal(rt.director.gap, 0.45);
  assert.ok(Math.abs(foot(rt).damageScale - 0.42) < 1e-9);
  assert.equal(rt.enemies.map((e) => e.id).join(","), ids, "编组 id 不变");
  assert.deepEqual(rt.enemies.map((e) => e.rngState), rngBefore, "切换不消耗 rng");
  rt.setFullEnabled(false);
  assert.equal(rt.world.v2, false);
  assert.equal(rt.director.maxAttackers, 2);
  assert.equal(rt.director.gap, 0.7);
  assert.ok(Math.abs(foot(rt).damageScale - 0.34) < 1e-9);
});

test("v2 缴械敌人 AI：不能起手、靠近会后撤，缴械结束恢复", () => {
  const world = v2FlatWorld({ v2: true });
  const p = makeFighter({ id: "p", team: "player", x: 0, z: 0, y: 0, weapon: "sword" });
  const e = makeFighter({ id: "e", team: "bandit", x: 0, z: 1.5, y: 0, weapon: "sword", aggro: 30, leash: 40 });
  e.disarmed = 1.0;
  const events = [];
  for (let i = 0; i < 30; i++) {
    stepFighter(e, [p, e], world, 1 / 60, events);
    updateAI(e, p, [p, e], world, 1 / 60, events);
  }
  assert.equal(events.filter((ev) => ev.kind === "swing").length, 0, "缴械中不出手");
  assert.ok(e.body.z > 1.7, `缴械中会后撤：z=${e.body.z.toFixed(2)}`);
  assert.ok(e.disarmed > 0);
  e.disarmed = 0;
  e.stagger = 0;
  e.cooldown = 0;
  e.body.x = 0;
  e.body.z = 1.5;
  for (let i = 0; i < 60 && !events.some((ev) => ev.kind === "swing"); i++) {
    stepFighter(e, [p, e], world, 1 / 60, events);
    updateAI(e, p, [p, e], world, 1 / 60, events);
  }
  assert.ok(events.some((ev) => ev.kind === "swing"), "缴械结束后恢复进攻");
});

// —— 攻坚模式（assault.ts）：确定性纯状态机与纯决策函数 ——

test("assault：chooseAmbush 按寨名确定性、六寨覆盖三类变局", () => {
  const byId = Object.fromEntries(CAMPS.map((c) => [c.id, chooseAmbush(c.id)]));
  // 字面量期望：按 (h * 31 + charCode) >>> 0 手算哈希后取 [h % 3]。
  assert.deepEqual(byId, {
    foothill: "engineer",
    "pine-ambush": "engineer",
    "creek-ford": "pincer",
    "cliff-pass": "engineer",
    stockade: "forest",
    summit: "engineer",
  });
  for (const camp of CAMPS) {
    assert.equal(chooseAmbush(camp.id), byId[camp.id], `${camp.id} 重复调用结果一致`);
    assert.ok(AMBUSH_VARIANTS.includes(byId[camp.id]));
  }
  assert.deepEqual([...new Set(Object.values(byId))].sort(), [...AMBUSH_VARIANTS].sort(), "六个据点覆盖全部三类");
});

test("assault：三类变局各只加 1 名伏兵，站位与数值固定", () => {
  const radius = 8;
  const pincer = ambushSpawns("creek-ford", radius, "pincer", false);
  assert.equal(pincer.length, 1);
  assert.deepEqual(pincer[0], {
    id: "creek-ford-a0", kind: "saber-bandit", name: "刀匪", weapon: "sword",
    dx: radius + 1, dz: 1, hp: 90, damageScale: 0.34, aggro: radius + 16, leash: radius + 6,
  });
  const forest = ambushSpawns("stockade", radius, "forest", false);
  assert.equal(forest.length, 1);
  assert.deepEqual(forest[0], {
    id: "stockade-a0", kind: "swift-bandit", name: "快刀手", weapon: "sword",
    dx: 2, dz: -(radius + 1), hp: 60, damageScale: 0.34, aggro: radius + 16, leash: radius + 6,
  });
  const engineer = ambushSpawns("foothill", radius, "engineer", true);
  assert.equal(engineer.length, 1);
  assert.deepEqual(engineer[0], {
    id: "foothill-a0", kind: "archer", name: "弓手", weapon: "bow",
    dx: 0, dz: -(radius + 8), hp: 70, damageScale: 0.42, aggro: radius + 16, leash: radius + 6,
  });
});

test("assault：士气公式——存活比四舍五入、斩将 −45、下限 0", () => {
  assert.equal(MORALE_MAX, 100);
  assert.equal(GENERAL_MORALE_PENALTY, 45);
  assert.equal(assaultMorale(10, 10, false), 100);
  assert.equal(assaultMorale(10, 10, true), 55, "满员斩将 100 − 45");
  assert.equal(assaultMorale(3, 10, false), 30);
  assert.equal(assaultMorale(4, 10, true), 0, "40 − 45 下限 0");
  assert.equal(assaultMorale(0, 10, false), 0, "全灭士气 0");
  assert.equal(assaultMorale(0, 10, true), 0);
  assert.equal(assaultMorale(1, 3, false), 33, "33.33 四舍五入 33");
  assert.equal(assaultMorale(2, 3, false), 67, "66.67 四舍五入 67");
  assert.equal(assaultMorale(1, 3, true), 0, "33 − 45 下限 0");
});

test("assault：回扑/溃退线 = max(1, floor(initial × 0.4))", () => {
  assert.equal(routLine(10), 4);
  assert.equal(routLine(12), 4, "4.8 向下取整 4");
  assert.equal(routLine(15), 6);
  assert.equal(routLine(20), 8);
  assert.equal(routLine(3), 1, "3 人小据点 floor(1.2)=1");
  assert.equal(routLine(2), 1, "floor(0.8)=0 → 至少 1");
  assert.equal(routLine(1), 1);
  assert.equal(routLine(4), 1);
});

test("assault：newAssaultRecord 初始字段", () => {
  assert.deepEqual(newAssaultRecord(7), {
    initial: 7, rallied: false, routed: false, morale: 100, ambush: null, ambushDone: false, generalDead: false,
  });
});

test("assault：assaultTick 首次接敌建档、抽变局加伏兵，之后再不变局", () => {
  const campId = "creek-ford";
  const aliveIds = ["creek-ford-0", "creek-ford-1", "creek-ford-2", "creek-ford-3", "creek-ford-4"];
  const first = assaultTick({ campId, campRadius: 8, aliveIds, record: null, generalDead: false, full: false });
  assert.equal(first.created, true);
  assert.equal(first.record.initial, 6, "5 人 + 1 伏兵");
  assert.equal(first.record.ambush, "pincer");
  assert.equal(first.record.ambushDone, true);
  assert.equal(first.record.rallied, false);
  assert.equal(first.record.routed, false);
  assert.equal(first.record.generalDead, false);
  assert.equal(first.record.morale, 100);
  assert.equal(first.routed, false);
  assert.deepEqual(first.routIds, []);
  assert.deepEqual(first.events, [{ kind: "assaultAmbush", campId, variant: "pincer", count: 1 }]);
  assert.deepEqual(first.spawns, [{
    id: "creek-ford-a0", kind: "saber-bandit", name: "刀匪", weapon: "sword",
    dx: 9, dz: 1, hp: 90, damageScale: 0.34, aggro: 24, leash: 14,
  }]);
  // 第二帧存活数仍等于 initial（含刚刷的伏兵）也不再抽变局。
  const second = assaultTick({
    campId, campRadius: 8, aliveIds: [...aliveIds, "creek-ford-a0"], record: first.record, generalDead: false, full: false,
  });
  assert.equal(second.created, false);
  assert.deepEqual(second.events, []);
  assert.deepEqual(second.spawns, []);
  assert.equal(second.record.ambush, "pincer");
  assert.equal(second.record.initial, 6);
  assert.equal(second.record.morale, 100);
});

test("assault：assaultTick 按寨名落对应变局，full 伤害系数 0.42", () => {
  const forest = assaultTick({
    campId: "stockade", campRadius: 10, aliveIds: ["stockade-0", "stockade-1", "stockade-2"], record: null, generalDead: false, full: true,
  });
  assert.equal(forest.record.ambush, "forest");
  assert.deepEqual(forest.spawns, [{
    id: "stockade-a0", kind: "swift-bandit", name: "快刀手", weapon: "sword",
    dx: 2, dz: -11, hp: 60, damageScale: 0.42, aggro: 26, leash: 16,
  }]);
  assert.deepEqual(forest.events, [{ kind: "assaultAmbush", campId: "stockade", variant: "forest", count: 1 }]);
  const engineer = assaultTick({
    campId: "foothill", campRadius: 7, aliveIds: ["foothill-0"], record: null, generalDead: false, full: false,
  });
  assert.equal(engineer.record.ambush, "engineer");
  assert.deepEqual(engineer.spawns, [{
    id: "foothill-a0", kind: "archer", name: "弓手", weapon: "bow",
    dx: 0, dz: -15, hp: 70, damageScale: 0.34, aggro: 23, leash: 13,
  }]);
  assert.deepEqual(engineer.events, [{ kind: "assaultAmbush", campId: "foothill", variant: "engineer", count: 1 }]);
});

test("assault：assaultTick 斩将事件只发一次，士气 −45 后 ≤20 立即溃退", () => {
  const campId = "cliff-pass";
  const rec = { ...newAssaultRecord(10), ambushDone: true, ambush: "engineer" };
  const aliveIds = ["cliff-pass-0", "cliff-pass-1", "cliff-pass-2", "cliff-pass-3", "cliff-pass-4"];
  const down = assaultTick({ campId, campRadius: 8, aliveIds, record: rec, generalDead: true, full: false });
  assert.deepEqual(down.events, [
    { kind: "assaultGeneralDown", campId },
    { kind: "assaultRout", campId },
  ], "先报斩将再报溃退");
  assert.equal(down.record.generalDead, true);
  assert.equal(down.record.morale, 5, "5/10=50，斩将 −45 = 5");
  assert.equal(down.record.routed, true);
  assert.equal(down.routed, true);
  assert.deepEqual(down.routIds, aliveIds);
  assert.deepEqual(down.spawns, [], "5 人 > 回扑线 4，不回扑");
  // 原记录未被就地改写（纯函数）。
  assert.equal(rec.generalDead, false);
  assert.equal(rec.routed, false);
  // 再跑一帧：generalDead / routed 已置位，不再重复发事件。
  const again = assaultTick({ campId, campRadius: 8, aliveIds, record: down.record, generalDead: true, full: false });
  assert.deepEqual(again.events, []);
  assert.deepEqual(again.routIds, []);
  assert.equal(again.routed, false);
  assert.equal(again.record.morale, 5);
});

test("assault：斩将后士气 20 为溃退阈值（25 不溃退、15 溃退）", () => {
  const campId = "cliff-pass";
  const base = { ...newAssaultRecord(10), ambushDone: true, ambush: "engineer" };
  const seven = ["cliff-pass-0", "cliff-pass-1", "cliff-pass-2", "cliff-pass-3", "cliff-pass-4", "cliff-pass-5", "cliff-pass-6"];
  const tick = assaultTick({ campId, campRadius: 8, aliveIds: seven, record: base, generalDead: true, full: false });
  assert.equal(tick.record.morale, 25, "70 − 45");
  assert.equal(tick.record.routed, false);
  assert.equal(tick.routed, false);
  assert.deepEqual(tick.events, [{ kind: "assaultGeneralDown", campId }]);
  const six = ["cliff-pass-0", "cliff-pass-1", "cliff-pass-2", "cliff-pass-3", "cliff-pass-4", "cliff-pass-5"];
  const rec2 = { ...newAssaultRecord(10), ambushDone: true, ambush: "engineer", generalDead: true };
  const tick6 = assaultTick({ campId, campRadius: 8, aliveIds: six, record: rec2, generalDead: true, full: false });
  assert.equal(tick6.record.morale, 15, "60 − 45");
  assert.equal(tick6.routed, true);
  assert.deepEqual(tick6.events, [{ kind: "assaultRout", campId }]);
  assert.deepEqual(tick6.routIds, six);
});

test("assault：assaultTick 回扑只触发一次，回扑后再次跌破线则溃退", () => {
  const campId = "pine-ambush";
  const radius = 9;
  const rec = { initial: 4, rallied: false, routed: false, morale: 100, ambush: "engineer", ambushDone: true, generalDead: false };
  // 3 人 > line(1)：不回扑。
  const three = assaultTick({
    campId, campRadius: radius, aliveIds: ["pine-ambush-0", "pine-ambush-1", "pine-ambush-2"], record: rec, generalDead: false, full: true,
  });
  assert.equal(three.record.morale, 75);
  assert.equal(three.record.rallied, false);
  assert.deepEqual(three.events, []);
  assert.deepEqual(three.spawns, []);
  // 掉到 1 人（<= line 1）→ 回扑 +2 人、士气回满、initial=3。
  const one = assaultTick({
    campId, campRadius: radius, aliveIds: ["pine-ambush-0"], record: rec, generalDead: false, full: true,
  });
  assert.equal(one.record.rallied, true);
  assert.equal(one.record.routed, false);
  assert.equal(one.record.initial, 3);
  assert.equal(one.record.morale, 100);
  assert.equal(one.routed, false);
  assert.deepEqual(one.events, [{ kind: "assaultRally", campId, count: 2 }]);
  assert.deepEqual(one.spawns, [
    {
      id: "pine-ambush-r0", kind: "saber-bandit", name: "刀匪", weapon: "sword",
      dx: radius * 0.9, dz: -3, hp: 100, damageScale: 0.42, aggro: radius + 14, leash: radius + 4,
    },
    {
      id: "pine-ambush-r1", kind: "archer", name: "弓手", weapon: "bow",
      dx: -radius * 0.9, dz: -3, hp: 80, damageScale: 0.42, aggro: radius + 14, leash: radius + 4,
    },
  ]);
  // 原记录未被就地改写。
  assert.equal(rec.rallied, false);
  assert.equal(rec.initial, 4);
  assert.equal(rec.morale, 100);
  // 回扑后 initial=3 → 新 line = floor(1.2) = 1；2 人未到线。
  const two = assaultTick({
    campId, campRadius: radius, aliveIds: ["pine-ambush-r0", "pine-ambush-r1"], record: one.record, generalDead: false, full: true,
  });
  assert.equal(two.record.morale, 67);
  assert.equal(two.record.routed, false);
  assert.deepEqual(two.events, []);
  assert.equal(two.record.ambush, "engineer", "变局记录保留");
  // 再掉到 1 人（已回扑过且 <= line）→ 溃退，不再回扑。
  const rout = assaultTick({
    campId, campRadius: radius, aliveIds: ["pine-ambush-r0"], record: two.record, generalDead: false, full: true,
  });
  assert.equal(rout.record.routed, true);
  assert.equal(rout.routed, true);
  assert.deepEqual(rout.routIds, ["pine-ambush-r0"]);
  assert.deepEqual(rout.events, [{ kind: "assaultRout", campId }]);
  assert.deepEqual(rout.spawns, []);
  assert.equal(rout.record.morale, 33);
  assert.equal(rout.record.initial, 3);
  // 已溃退后不再复发。
  const after = assaultTick({
    campId, campRadius: radius, aliveIds: ["pine-ambush-r0"], record: rout.record, generalDead: false, full: true,
  });
  assert.deepEqual(after.events, []);
  assert.equal(after.routed, false);
});

test("assault：回扑分支优先于斩将溃退（else-if）", () => {
  const campId = "summit";
  const rec = { initial: 10, rallied: false, routed: false, morale: 100, ambush: "engineer", ambushDone: true, generalDead: false };
  const aliveIds = ["summit-0", "summit-1", "summit-2", "summit-3"]; // 4 <= line 4，且 40 − 45 → 0 <= 20
  const tick = assaultTick({ campId, campRadius: 14, aliveIds, record: rec, generalDead: true, full: false });
  assert.equal(tick.record.rallied, true);
  assert.equal(tick.record.routed, false);
  assert.equal(tick.record.morale, 100);
  assert.deepEqual(tick.events.map((e) => e.kind), ["assaultGeneralDown", "assaultRally"]);
  assert.equal(tick.spawns.length, 2);
});

test("assault：全灭（alive 0）既不回扑也不溃退，士气 0", () => {
  const rec = { initial: 5, rallied: false, routed: false, morale: 100, ambush: "engineer", ambushDone: true, generalDead: false };
  const tick = assaultTick({ campId: "summit", campRadius: 14, aliveIds: [], record: rec, generalDead: false, full: false });
  assert.equal(tick.record.morale, 0);
  assert.equal(tick.record.rallied, false);
  assert.equal(tick.record.routed, false);
  assert.deepEqual(tick.events, []);
  assert.deepEqual(tick.spawns, []);
});

test("assault：bossPhaseFor 阈值 66% / 33%（严格大于）", () => {
  assert.equal(bossPhaseFor(100, 100), 1);
  assert.equal(bossPhaseFor(67, 100), 1, "0.67 > 0.66");
  assert.equal(bossPhaseFor(66, 100), 2, "0.66 不大于 0.66 → 二阶段");
  assert.equal(bossPhaseFor(34, 100), 2, "0.34 > 0.33");
  assert.equal(bossPhaseFor(33, 100), 3, "0.33 不大于 0.33 → 三阶段");
  assert.equal(bossPhaseFor(0, 100), 3);
  assert.equal(bossPhaseFor(50, 0), 1, "maxHp 0 视为满血");
  assert.equal(bossPhaseFor(132, 200), 2, "132/200=0.66 → 2");
  assert.equal(bossPhaseFor(66, 200), 3, "66/200=0.33 → 3");
  assert.equal(bossPhaseFor(133, 200), 1, "133/200=0.665 → 1");
});

test("assault：bossTick 只升不降，首次进 ≥2 阶段唤 2 弓手（跳级也只唤一次）", () => {
  const start = bossTick({ phase: 1, hp: 70, maxHp: 100, archersSpawned: false, full: false });
  assert.deepEqual(start, { phase: 1, advancedTo: null, archersSpawned: false, spawns: [] });
  const toTwo = bossTick({ phase: 1, hp: 66, maxHp: 100, archersSpawned: false, full: false });
  assert.equal(toTwo.phase, 2);
  assert.equal(toTwo.advancedTo, 2);
  assert.equal(toTwo.archersSpawned, true);
  assert.deepEqual(toTwo.spawns, [
    { id: "summit-b0", kind: "archer", name: "弓手", weapon: "bow", dx: 2.2, dz: 1.5, hp: 60, damageScale: 0.34, aggro: 34, leash: 24 },
    { id: "summit-b1", kind: "archer", name: "弓手", weapon: "bow", dx: -2.2, dz: 1.5, hp: 60, damageScale: 0.34, aggro: 34, leash: 24 },
  ]);
  const toThree = bossTick({ phase: 2, hp: 30, maxHp: 100, archersSpawned: true, full: true });
  assert.equal(toThree.phase, 3);
  assert.equal(toThree.advancedTo, 3);
  assert.equal(toThree.archersSpawned, true);
  assert.deepEqual(toThree.spawns, [], "弓手不重复生成");
  // 1 → 3 跳级：一次事件到 3，弓手照唤（full 系数 0.42）。
  const skip = bossTick({ phase: 1, hp: 10, maxHp: 100, archersSpawned: false, full: true });
  assert.equal(skip.phase, 3);
  assert.equal(skip.advancedTo, 3);
  assert.equal(skip.archersSpawned, true);
  assert.equal(skip.spawns.length, 2);
  assert.ok(skip.spawns.every((s) => s.damageScale === 0.42));
  // 只升不降：phase 3 时血回满也不回退。
  const back = bossTick({ phase: 3, hp: 100, maxHp: 100, archersSpawned: true, full: false });
  assert.deepEqual(back, { phase: 3, advancedTo: null, archersSpawned: true, spawns: [] });
  // 三阶段冷却 ×0.55、每 2 刀红光；之前 ×1、每 3 刀红光（距离严格 < 4.2）。
  assert.equal(bossCooldownScale(3), 0.55);
  assert.equal(bossCooldownScale(2), 1);
  assert.equal(bossRedSlashWanted(2, 3, 1), true);
  assert.equal(bossRedSlashWanted(2, 2, 1), false);
  assert.equal(bossRedSlashWanted(3, 2, 1), true);
  assert.equal(bossRedSlashWanted(3, 3, 1), false);
  assert.equal(bossRedSlashWanted(3, 0, 4.19), true);
  assert.equal(bossRedSlashWanted(3, 0, 4.2), false, "距离阈值严格小于 4.2");
});

test("assault：将军与亲卫——半血 ≤60 才召且只召一次，站位与数值固定", () => {
  assert.equal(generalGuardSpawnCondition(61, false), false);
  assert.equal(generalGuardSpawnCondition(60, false), true, "hp 恰好 60 触发");
  assert.equal(generalGuardSpawnCondition(59, false), true);
  assert.equal(generalGuardSpawnCondition(60, true), false, "已召过不再召");
  assert.equal(generalGuardSpawnCondition(0, false), true);
  assert.equal(generalGuardSpawnCondition(0, true), false);
  assert.deepEqual(generalSpawn("foothill", 8, false), {
    id: "foothill-g0", kind: "saber-bandit", name: "将军", weapon: "sword",
    dx: 0.5, dz: 2.6, hp: 150, damageScale: 0.4, aggro: 20, leash: 12,
  });
  assert.equal(generalSpawn("foothill", 8, true).damageScale, 0.5, "full 将军 0.5");
  assert.deepEqual(generalGuardSpawns("stockade", false), [
    { id: "stockade-g1", kind: "shield-bandit", name: "亲卫", weapon: "sword", dx: 1.3, dz: 1.2, hp: 70, damageScale: 0.34, aggro: 30, leash: 20 },
    { id: "stockade-g2", kind: "saber-bandit", name: "亲卫", weapon: "sword", dx: -1.3, dz: 1.2, hp: 70, damageScale: 0.34, aggro: 30, leash: 20 },
  ]);
  assert.ok(generalGuardSpawns("stockade", true).every((g) => g.damageScale === 0.42));
  assert.equal(generalRedSlashWanted(0, 4.19), true);
  assert.equal(generalRedSlashWanted(2, 4.19), true);
  assert.equal(generalRedSlashWanted(1, 4.19), false, "每隔一刀");
  assert.equal(generalRedSlashWanted(0, 4.2), false, "距离严格小于 4.2");
  assert.equal(generalRedSlashWanted(1, 10), false);
});

test("assault：allyTarget 集火优先（focus）→ 最近敌兵（42m 上限、先到先得）", () => {
  const ally = { x: 0, z: 0 };
  const view = (id, x, z, extra = {}) => ({ id, team: "bandit", dead: false, x, y: 0, z, ...extra });
  const enemies = [
    view("near", 0, 5),
    view("far", 0, 20),
    view("focus", 30, 0),
    view("dead", 0, 1, { dead: true }),
    { id: "ally-9", team: "player", dead: false, x: 0, y: 0, z: 2 },
  ];
  assert.equal(allyTarget("follow", "focus", ally, enemies).id, "near", "非集火指令忽略集火目标");
  assert.equal(allyTarget("charge", null, ally, enemies).id, "near");
  assert.equal(allyTarget("focus", "focus", ally, enemies).id, "focus", "集火目标存活直接锁定（哪怕更远）");
  assert.equal(allyTarget("focus", "dead", ally, enemies).id, "near", "集火目标已死 → 回落最近");
  assert.equal(allyTarget("focus", "nope", ally, enemies).id, "near", "集火目标不存在 → 回落最近");
  assert.equal(allyTarget("focus", "ally-9", ally, enemies).id, "near", "集火目标须是 bandit");
  // 平距离先到先得（严格小于）。
  const tie = [view("first", 3, 4), view("second", 4, 3)];
  assert.equal(allyTarget("follow", null, ally, tie).id, "first");
  // 42m 上限：恰好 42 仍可选，超过 42 为 null。
  assert.equal(allyTarget("follow", null, ally, [view("edge", 42, 0)]).id, "edge");
  assert.equal(allyTarget("follow", null, ally, [view("over", 42.01, 0)]), null);
  assert.equal(allyTarget("follow", null, ally, []), null, "无敌人为 null");
  assert.equal(allyTarget("follow", null, ally, [view("dead", 1, 0, { dead: true })]), null);
  // 集火目标不受 42m 上限限制。
  assert.equal(allyTarget("focus", "faraway", ally, [view("faraway", 100, 0)]).id, "faraway");
});

test("assault：allyDecision follow——7.5m 内接敌、否则 4.2m 外跟玩家、以内原地", () => {
  const sword = meleeReach("sword", 0);
  const ally = { x: 0, y: 0, z: 0, weapon: "sword" };
  const player = { x: 0, y: 0, z: 0 };
  const enemyAt = (z, id = "e0") => [{ id, team: "bandit", dead: false, x: 0, y: 0, z }];
  // 敌兵 5m（< 7.5）：放弃跟队，上去接敌。
  const engage = allyDecision({ order: "follow", focusId: null, ally, player, enemies: enemyAt(5) });
  assert.equal(engage.targetId, "e0");
  assert.equal(engage.engage, true);
  assert.equal(engage.move, true);
  assert.equal(engage.moveX, 0);
  assert.equal(engage.moveZ, 5);
  assert.equal(engage.yaw, 0);
  assert.equal(engage.inStrikeRange, false);
  // 敌兵 7.5m（不 < 7.5），玩家 5m 外（> 4.2）：不接敌，跑回玩家身边。
  const back = allyDecision({ order: "follow", focusId: null, ally, player: { x: 0, y: 0, z: 5 }, enemies: enemyAt(7.5) });
  assert.equal(back.engage, false);
  assert.equal(back.move, true);
  assert.equal(back.moveZ, 5);
  assert.equal(back.inStrikeRange, false);
  // 敌兵 8m，玩家 1m 内（<= 4.2）：原地待命。
  const stay = allyDecision({ order: "follow", focusId: null, ally, player: { x: 1, y: 0, z: 0 }, enemies: enemyAt(8) });
  assert.equal(stay.engage, false);
  assert.equal(stay.move, false);
  assert.equal(stay.yaw, null);
  assert.equal(stay.targetId, "e0", "仍报告最近目标");
  // 无敌人且玩家 3m（<= 4.2）：原地；10m：跟上去。
  const idle = allyDecision({ order: "follow", focusId: null, ally, player: { x: 0, y: 0, z: 3 }, enemies: [] });
  assert.equal(idle.targetId, null);
  assert.equal(idle.move, false);
  const trail = allyDecision({ order: "follow", focusId: null, ally, player: { x: 0, y: 0, z: 10 }, enemies: [] });
  assert.equal(trail.move, true);
  assert.equal(trail.moveZ, 10);
  assert.equal(trail.yaw, 0);
  // 接敌停步阈值 reach × 0.75；进入 reach + 0.15 即出手。
  const near = allyDecision({ order: "follow", focusId: null, ally, player, enemies: enemyAt(sword * 0.7) });
  assert.equal(near.engage, true);
  assert.equal(near.move, false, "reach×0.7 已入停步圈");
  assert.equal(near.inStrikeRange, true);
  assert.equal(near.strikeYaw, 0);
  const edge = allyDecision({ order: "follow", focusId: null, ally, player, enemies: enemyAt(sword * 0.8) });
  assert.equal(edge.move, true, "reach×0.8 仍在圈外");
  assert.equal(edge.inStrikeRange, true);
  assert.equal(edge.strikeYaw, 0);
});

test("assault：allyDecision charge / focus——有目标就接敌，无目标时 4.2m 外回玩家、以内原地", () => {
  const ally = { x: 0, y: 0, z: 0, weapon: "sword" };
  const player = { x: 0, y: 0, z: 0 };
  const enemies = [
    { id: "a", team: "bandit", dead: false, x: 20, y: 0, z: 0 },
    { id: "b", team: "bandit", dead: false, x: 30, y: 0, z: 0 },
  ];
  // charge：最近目标 20m 也直接压上去（不受 7.5m 限制）。
  const charge = allyDecision({ order: "charge", focusId: null, ally, player, enemies });
  assert.equal(charge.targetId, "a");
  assert.equal(charge.engage, true);
  assert.equal(charge.move, true);
  assert.equal(charge.moveX, 20);
  assert.equal(charge.yaw, Math.PI / 2);
  // focus：锁定集火目标 b（即使 a 更近）。
  const focus = allyDecision({ order: "focus", focusId: "b", ally, player, enemies });
  assert.equal(focus.targetId, "b");
  assert.equal(focus.engage, true);
  assert.equal(focus.move, true);
  assert.equal(focus.moveX, 30);
  // focus 目标不存在 → 回落最近 a。
  const fallback = allyDecision({
    order: "focus", focusId: "gone", ally, player,
    enemies: [enemies[0], { id: "dead", team: "bandit", dead: true, x: 1, y: 0, z: 0 }],
  });
  assert.equal(fallback.targetId, "a");
  // charge 无目标：玩家 5m 外回玩家（不接敌、停步 0.5）。
  const back = allyDecision({ order: "charge", focusId: null, ally, player: { x: 0, y: 0, z: 5 }, enemies: [] });
  assert.equal(back.targetId, null);
  assert.equal(back.engage, false);
  assert.equal(back.move, true);
  assert.equal(back.moveZ, 5);
  assert.equal(back.inStrikeRange, false);
  // charge 无目标：玩家 2m 内原地。
  const stay = allyDecision({ order: "charge", focusId: null, ally, player: { x: 2, y: 0, z: 0 }, enemies: [] });
  assert.equal(stay.move, false);
  assert.equal(stay.engage, false);
});

test("assault：allyDecision hold——原地不动，只在 reach+0.2 内接敌、reach+0.15 内出手", () => {
  const sword = meleeReach("sword", 0);
  const ally = { x: 0, y: 0, z: 0, weapon: "sword" };
  const player = { x: 50, y: 0, z: 50 }; // 玩家跑远也不动
  const enemyAt = (z, y = 0) => [{ id: "e0", team: "bandit", dead: false, x: 0, y, z }];
  // 结阵永远不 move（go 自己），即便玩家在 70m 外。
  const idle = allyDecision({ order: "hold", focusId: null, ally, player, enemies: enemyAt(30) });
  assert.equal(idle.move, false);
  assert.equal(idle.yaw, null);
  assert.equal(idle.engage, false);
  assert.equal(idle.inStrikeRange, false);
  // reach+0.14 内：接敌且出手。
  const strike = allyDecision({ order: "hold", focusId: null, ally, player, enemies: enemyAt(sword + 0.14) });
  assert.equal(strike.engage, true);
  assert.equal(strike.inStrikeRange, true);
  assert.equal(strike.strikeYaw, 0);
  assert.equal(strike.move, false);
  // reach+0.16：仍在 +0.2 的接敌圈内，但够不着出手。
  const gap = allyDecision({ order: "hold", focusId: null, ally, player, enemies: enemyAt(sword + 0.16) });
  assert.equal(gap.engage, true);
  assert.equal(gap.inStrikeRange, false);
  assert.equal(gap.strikeYaw, null);
  assert.equal(gap.move, false);
  // reach+0.19 仍接敌；reach+0.21 超出不接敌，但仍报告目标。
  const inside = allyDecision({ order: "hold", focusId: null, ally, player, enemies: enemyAt(sword + 0.19) });
  assert.equal(inside.engage, true);
  const out = allyDecision({ order: "hold", focusId: null, ally, player, enemies: enemyAt(sword + 0.21) });
  assert.equal(out.engage, false);
  assert.equal(out.inStrikeRange, false);
  assert.equal(out.targetId, "e0");
  // 高度差计入 meleeReach：同水平距离、目标抬高 2m 后够不着。
  const high = allyDecision({ order: "hold", focusId: null, ally, player, enemies: enemyAt(sword - 0.5, 2) });
  assert.equal(high.engage, false, "抬高 2m 后 3D 可达距离变短");
  // 枪勇 reach 更长：同一距离下能接敌。
  const spearReach = meleeReach("spear", 0);
  const spear = allyDecision({
    order: "hold", focusId: null, ally: { x: 0, y: 0, z: 0, weapon: "spear" }, player, enemies: enemyAt(spearReach + 0.19),
  });
  assert.equal(spear.engage, true);
});

test("assault：allyDownTick——倒地 20s、玩家 1.7m 内才扣、归零以 50% 血起身", () => {
  // 正常站着的义军：原样返回。
  assert.deepEqual(allyDownTick({ hp: 40, maxHp: 90, down: undefined, distanceToPlayer: 0, dt: 1 }), { down: undefined, revived: false, revivedHp: 40 });
  // 刚倒地（hp<=0）且玩家不在 1.7m 内：只挂上 20s 计时。
  assert.deepEqual(allyDownTick({ hp: 0, maxHp: 90, down: undefined, distanceToPlayer: 1.7, dt: 0.5 }), { down: 20, revived: false, revivedHp: 0 });
  // 刚倒地且玩家就在旁边：当帧就扣 dt（但不会 0.5s 就起身）。
  assert.deepEqual(allyDownTick({ hp: 0, maxHp: 90, down: undefined, distanceToPlayer: 1.69, dt: 0.5 }), { down: 19.5, revived: false, revivedHp: 0 });
  // 倒计时中，玩家走远：不扣计时。
  assert.deepEqual(allyDownTick({ hp: 0, maxHp: 90, down: 5, distanceToPlayer: 2, dt: 1 }), { down: 5, revived: false, revivedHp: 0 });
  // 已倒地（down 有值）即使 hp>0 也照常走计时。
  assert.deepEqual(allyDownTick({ hp: 10, maxHp: 90, down: 5, distanceToPlayer: 2, dt: 1 }), { down: 5, revived: false, revivedHp: 10 });
  // 倒计时中，玩家贴近：扣到 0 以下 → 起身，气血取 maxHp 的一半四舍五入。
  assert.deepEqual(allyDownTick({ hp: 0, maxHp: 90, down: 0.4, distanceToPlayer: 1, dt: 0.5 }), { down: undefined, revived: true, revivedHp: 45 });
  assert.deepEqual(allyDownTick({ hp: 0, maxHp: 65, down: 0.4, distanceToPlayer: 0, dt: 0.4 }), { down: undefined, revived: true, revivedHp: 33 });
  // 恰好扣到 0（<= 0）也起身。
  assert.deepEqual(allyDownTick({ hp: 0, maxHp: 80, down: 0.5, distanceToPlayer: 0, dt: 0.5 }), { down: undefined, revived: true, revivedHp: 40 });
  // 还没扣完：继续倒数。
  assert.deepEqual(allyDownTick({ hp: 0, maxHp: 90, down: 0.6, distanceToPlayer: 1, dt: 0.5 }), { down: 0.6 - 0.5, revived: false, revivedHp: 0 });
});

test("assault：义军 8 人编组、出生阵型与重生站位", () => {
  assert.deepEqual(ALLY_DEFS.map((d) => d.id), ["ally-0", "ally-1", "ally-2", "ally-3", "ally-4", "ally-5", "ally-6", "ally-7"]);
  assert.deepEqual(ALLY_DEFS.map((d) => [d.name, d.weapon, d.hp, d.kind]), [
    ["刀勇", "sword", 90, "saber-bandit"],
    ["刀勇", "sword", 90, "saber-bandit"],
    ["刀勇", "sword", 90, "saber-bandit"],
    ["刀勇", "sword", 90, "saber-bandit"],
    ["枪勇", "spear", 80, "spear-guard"],
    ["枪勇", "spear", 80, "spear-guard"],
    ["弓勇", "bow", 65, "archer"],
    ["旗手", "sword", 70, "saber-bandit"],
  ]);
  // 两排四列站在玩家身后：col = (k % 4) − 1.5，row = floor(k / 4)。
  const p0 = allyFormationPoint(0, 10, 20);
  assert.ok(Math.abs(p0.x - (10 + (-1.5) * 1.45 - 0.8)) < 1e-12);
  assert.ok(Math.abs(p0.z - (20 - 2.2)) < 1e-12);
  const p4 = allyFormationPoint(4, 10, 20);
  assert.ok(Math.abs(p4.x - (10 - 1.5 * 1.45 - 0.8)) < 1e-12);
  assert.ok(Math.abs(p4.z - (20 - 2.2 - 1.5)) < 1e-12);
  const p7 = allyFormationPoint(7, 10, 20);
  assert.ok(Math.abs(p7.x - (10 + 1.5 * 1.45 - 0.8)) < 1e-12);
  assert.ok(Math.abs(p7.z - (20 - 2.2 - 1.5)) < 1e-12);
  // 重生站位：第 2 位（index 1）偏右 +1.5，其余偏左 −1.5；越靠后越往后 0.9。
  const r0 = allyRespawnPoint(0, 3, 4);
  assert.ok(Math.abs(r0.x - 1.5) < 1e-12);
  assert.ok(Math.abs(r0.z - 2.5) < 1e-12);
  const r1 = allyRespawnPoint(1, 3, 4);
  assert.ok(Math.abs(r1.x - 4.5) < 1e-12);
  assert.ok(Math.abs(r1.z - 1.6) < 1e-12);
  const r2 = allyRespawnPoint(2, 3, 4);
  assert.ok(Math.abs(r2.x - 1.5) < 1e-12);
  assert.ok(Math.abs(r2.z - (4 - 1.5 - 1.8)) < 1e-12);
});

test("assault：warGarrisonActive（war || assault）与 isAssaultOrder 四令白名单", () => {
  assert.deepEqual(
    [[false, false], [true, false], [false, true], [true, true]].map(([w, a]) => warGarrisonActive(w, a)),
    [false, true, true, true],
  );
  assert.deepEqual([...ASSAULT_ORDERS], ["follow", "charge", "hold", "focus"]);
  for (const ok of ["follow", "charge", "hold", "focus"]) assert.equal(isAssaultOrder(ok), true);
  for (const bad of ["", "FOLLOW", "attack", "focus ", "holdx", "follow,charge"]) assert.equal(isAssaultOrder(bad), false);
});

test("攻坚模式接入 world：义军 8 人 + 每寨将军 g0 + 指令白名单 + 关闭复原", () => {
  const idle = {
    forward: 0, right: 0, sprint: false, jump: false, climb: false,
    attack: false, guard: false, aimYaw: 0, weapon: null,
  };
  const world = createWorld(null, false, false, false, false, false, false, false, false, false);
  assert.equal(world.assaultEnabled, false);
  world.setAssaultEnabled(true);
  world.update(1 / 60, idle);
  const allies = world.enemies.filter((e) => e.team === "player");
  assert.deepEqual(allies.map((e) => e.id), ["ally-0", "ally-1", "ally-2", "ally-3", "ally-4", "ally-5", "ally-6", "ally-7"]);
  assert.deepEqual(allies.map((e) => e.weapon), ["sword", "sword", "sword", "sword", "spear", "spear", "bow", "sword"]);
  assert.deepEqual(allies.map((e) => e.maxHp), [90, 90, 90, 90, 80, 80, 65, 70]);
  const generals = world.enemies.filter((e) => e.id.endsWith("-g0"));
  assert.equal(generals.length, CAMPS.length, "每个未清据点一名将军");
  assert.ok(generals.every((g) => g.name === "将军" && g.hp === 150 && g.maxHp === 150 && g.weapon === "sword"));
  assert.equal(world.bossPhase, 1);
  assert.equal(world.assaultState.allies.length, 8);
  assert.equal(world.assaultState.order, "follow");
  world.setAssaultOrder("hold");
  assert.equal(world.assaultState.order, "hold");
  world.setAssaultOrder("bogus");
  assert.equal(world.assaultState.order, "hold", "非法指令被忽略");
  for (const order of ["follow", "charge", "focus", "hold"]) {
    world.setAssaultOrder(order);
    assert.equal(world.assaultState.order, order);
  }
  // 关掉攻坚模式：义军与将军被清掉，状态归零。
  world.setAssaultEnabled(false);
  assert.equal(world.assaultEnabled, false);
  assert.equal(world.enemies.filter((e) => e.team === "player").length, 0);
  assert.equal(world.enemies.filter((e) => e.id.endsWith("-g0")).length, 0);
  assert.equal(world.bossPhase, 1);
});

console.log("");

if (failures.length) {
  console.log(`${passed} 项通过，${failures.length} 项失败`);
  process.exit(1);
}
console.log(`${passed} 项全部通过`);
