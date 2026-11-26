import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ContentError, parseBattleContent } from '../../src/engine/index.ts';

const fixture = JSON.parse(
  readFileSync(new URL('../../fixtures/first-battle.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;

type Loose = { [key: string]: any };

function base(): Loose {
  return structuredClone(fixture) as Loose;
}

function expectError(build: () => unknown, pattern: RegExp): void {
  assert.throws(
    build,
    (error: unknown) => error instanceof ContentError && pattern.test(error.message),
  );
}

test('首战样例可通过校验且重复校验幂等', () => {
  const parsed = parseBattleContent(fixture);
  assert.equal(parsed.cards.length, 3);
  assert.equal(parsed.initial.enemy.intents.length, 1);
  assert.deepEqual(parseBattleContent(parsed), parsed);
});

test('重复卡牌定义被拒绝', () => {
  const bad = base();
  bad.cards.push(structuredClone(bad.cards[0]));
  expectError(() => parseBattleContent(bad), /重复的卡牌定义/);
});

test('起始牌缺定义被拒绝', () => {
  const bad = base();
  bad.initial.hand.push('ghost');
  expectError(() => parseBattleContent(bad), /起始牌缺少卡牌定义：ghost/);
});

test('敌方意图越界被拒绝', () => {
  const bad = base();
  bad.initial.enemy.movement = 'teleport';
  expectError(() => parseBattleContent(bad), /movement 越界/);

  const empty = base();
  empty.initial.enemy.intents = [];
  delete empty.initial.enemy.movement;
  delete empty.initial.enemy.damage;
  expectError(() => parseBattleContent(empty), /intents 不能为空/);
});

test('距离、能量与数值越界被拒绝', () => {
  const distance = base();
  distance.initial.distance = 'close';
  expectError(() => parseBattleContent(distance), /initial.distance 越界/);

  const energy = base();
  energy.initial.energy = 4;
  expectError(() => parseBattleContent(energy), /超过重劲上限/);

  const damage = base();
  damage.cards[0].baseDamage = -1;
  expectError(() => parseBattleContent(damage), /baseDamage 不能为负数/);

  const range = base();
  range.cards[0].range = [];
  expectError(() => parseBattleContent(range), /range 不能为空/);
});

test('缺少敌人或初始状态被拒绝', () => {
  const noEnemy = base();
  delete noEnemy.initial.enemy;
  expectError(() => parseBattleContent(noEnemy), /initial.enemy 必须是对象/);

  const noInitial = base();
  delete noInitial.initial;
  expectError(() => parseBattleContent(noInitial), /initial 必须是对象/);
});
