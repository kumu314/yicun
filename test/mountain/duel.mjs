// 敌人×武器矩阵（G3b）：同一个「只会轻击 + 普通格挡」的朴素打法下，
// 记录每种兵器对每种敌人的胜负与用时。
//
// 逻辑测试（test/mountain/logic.mjs）用它做断言；
// 浏览器探针（scripts/mountain-enemies.mjs）用它把同一份读数写进报告，
// 避免两处各写一套口径。

import { launchArrow, makeFighter, pickTarget, startAttack, stepArrows, stepFighter, updateAI } from "../../src/mountain/combat.ts";
import { stepBody } from "../../src/mountain/physics.ts";
import { weapons } from "../../src/engine/weapons.ts";

export function flatDuelWorld() {
  return {
    heightAt: () => 0,
    slopeAt: () => 0,
    walkableAt: () => true,
    waterDepthAt: () => 0,
    waterLevel: -100,
    blocksSight: () => false,
    blockedAt: () => false,
  };
}

/** 与 world.ts 出厂参数一致：盾匪 110 血、快刀手 85 血且攻高（damageScale 1.1）。 */
export const DUEL_ENEMY = {
  "saber-bandit": { weapon: "sword", hp: 100, dmg: 0.34 },
  "spear-guard": { weapon: "spear", hp: 100, dmg: 0.34 },
  archer: { weapon: "bow", hp: 70, dmg: 0.34 },
  "shield-bandit": { weapon: "sword", hp: 110, dmg: 0.34 },
  "swift-bandit": { weapon: "sword", hp: 85, dmg: 1.1 },
};

export const DUEL_WEAPONS = ["sword", "spear", "whip", "bow"];

export function duelSim(weapon, enemyKind, { maxTime = 40 } = {}) {
  const world = flatDuelWorld();
  const player = makeFighter({ id: "duel-player", kind: "player", team: "player", x: 0, z: -4, y: 0, weapon, hp: 100 });
  const info = DUEL_ENEMY[enemyKind];
  const enemy = makeFighter({
    id: "duel-foe", kind: enemyKind, team: "bandit", x: 0, z: 0, y: 0, weapon: info.weapon, hp: info.hp,
    damageScale: info.dmg, aggro: 999, leash: 999,
  });
  enemy.home = { x: 0, z: 0 };
  enemy.yaw = Math.PI;
  const fighters = [player, enemy];
  const spec = weapons[weapon];
  const enemySpec = weapons[enemy.weapon];
  const dt = 1 / 60;
  let t = 0;
  let seq = 0;
  const log = [];
  const arrows = [];
  while (t < maxTime && !enemy.dead && !player.dead) {
    const dx = enemy.body.x - player.body.x;
    const dz = enemy.body.z - player.body.z;
    const dist = Math.hypot(dx, dz);
    const aimYaw = Math.atan2(dx, dz);
    player.yaw = aimYaw;
    // 防御：敌人一起手就举盾（不专门卡弹反）；正在出招/收招时举不起来（与世界规则一致）。
    const threatened = enemy.phase === "windup" && dist <= enemySpec.max + 1.2 && enemy.weapon !== "bow";
    const canGuard = player.phase === "idle" && player.rollTimer <= 0;
    if (threatened && canGuard) {
      if (!player.guard) player.guardAge = 0;
      player.guard = true;
    } else {
      player.guard = false;
    }
    // 走位：近战贴到 85% 射程站定；弓在 5.5–10.5 m 之间风筝。
    let forward = 0;
    let sprint = false;
    if (weapon === "bow") {
      if (dist < 5.5) { forward = -1; sprint = true; }
      else if (dist > 10.5) { forward = 1; sprint = true; }
    } else {
      const want = spec.max * 0.85 + 0.3;
      if (dist > want) forward = 1;
      else if (dist < Math.max(0.7, spec.min + 0.15)) forward = -1;
    }
    stepBody(player.body, { forward, right: 0, yaw: aimYaw, jump: false, climb: false, sprint }, world, dt);
    // 出手：只出轻击（不长按重击、不绕后）。
    if (!player.guard && player.phase === "idle" && player.cooldown <= 0) {
      const minRange = weapon === "bow" ? 3.5 : spec.min * 0.8;
      if (dist <= spec.max + 0.3 && dist >= minRange) startAttack(player, aimYaw, "normal", false);
    }
    const tick = [];
    stepFighter(player, fighters, world, dt, tick);
    stepFighter(enemy, fighters, world, dt, tick);
    updateAI(enemy, player, fighters, world, dt, tick);
    for (const ev of tick) {
      if (ev.kind === "shot") {
        const owner = ev.owner === player.id ? player : enemy;
        const target = pickTarget(owner, fighters, world);
        if (target) arrows.push(launchArrow(`duel-arrow-${seq++}`, owner, { x: target.body.x, y: target.body.y + 1.05, z: target.body.z }, 24 * owner.damageScale));
      }
      log.push(ev.kind);
    }
    const arrowTick = [];
    stepArrows(arrows, fighters, world, dt, arrowTick);
    for (const ev of arrowTick) log.push(ev.kind);
    t += dt;
  }
  return { win: enemy.dead && !player.dead, time: t, playerHp: Math.round(player.hp), enemyHp: Math.round(enemy.hp), log };
}

export function runDuelMatrix() {
  const matrix = {};
  for (const w of DUEL_WEAPONS) {
    matrix[w] = {};
    for (const kind of Object.keys(DUEL_ENEMY)) matrix[w][kind] = duelSim(w, kind);
  }
  return { matrix, weapons: DUEL_WEAPONS, enemies: Object.keys(DUEL_ENEMY) };
}
