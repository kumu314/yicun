import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  dispatch,
  energyOf,
  start,
  view,
  type ActionResult,
  type BattleAction,
  type BattleState,
  type Stance,
} from '../../src/engine/index.ts';

interface Route {
  name: string;
  actions: string[];
  expected: Record<string, unknown>;
}

interface Fixture {
  initial: Record<string, unknown>;
  cards: unknown[];
  routes: Route[];
}

const fixture = JSON.parse(
  readFileSync(new URL('../../fixtures/first-battle.json', import.meta.url), 'utf8'),
) as Fixture;

function fresh(): BattleState {
  return start({ mode: 'tutorial', seed: 1, content: fixture, battleId: 'test-tutorial' });
}

function toAction(state: BattleState, step: string): BattleAction {
  if (step.startsWith('play:')) {
    const cardId = step.slice('play:'.length);
    const instance = state.hand.find((card) => card.cardId === cardId);
    assert.ok(instance, `手牌里没有 ${cardId}`);
    return { type: 'play', cardInstanceId: instance.instanceId };
  }
  if (step.startsWith('chooseStance:')) {
    return { type: 'chooseStance', stance: step.slice('chooseStance:'.length) as Stance };
  }
  if (step === 'endTurn') return { type: 'endTurn' };
  if (step === 'undo') return { type: 'undo' };
  throw new Error(`未知动作：${step}`);
}

function replay(actions: string[]): { state: BattleState; results: ActionResult[] } {
  let state = fresh();
  const results: ActionResult[] = [];
  for (const step of actions) {
    const result = dispatch(state, toAction(state, step));
    results.push(result);
    assert.ok(result.accepted, `动作 ${step} 被拒绝：${result.reason} ${result.detail}`);
    state = result.state;
  }
  return { state, results };
}

function handIds(state: BattleState): string[] {
  return state.hand.map((card) => card.cardId);
}

function actual(state: BattleState): Record<string, unknown> {
  return {
    playerHp: state.playerHp,
    enemyHp: state.enemyHp,
    distance: state.distance,
    energy: energyOf(state),
    hand: handIds(state),
    enemyRooted: state.enemyRooted,
    result: state.result,
    lastAttackDamageBeforeHpClamp: state.lastAttackDamageBeforeHpClamp,
  };
}

function lastEnemyEvent(state: BattleState) {
  return [...state.log].reverse().find((event) => event.actor === 'enemy');
}

test('fixture 五组路线逐项回放', () => {
  assert.equal(fixture.routes.length, 5);
  for (const route of fixture.routes) {
    let state = fresh();
    let last: ActionResult | null = null;
    for (const step of route.actions) {
      last = dispatch(state, toAction(state, step));
      if (!last.accepted) break;
      state = last.state;
    }

    if (route.expected.rejection !== undefined) {
      assert.ok(last !== null && !last.accepted, `${route.name} 应被拒绝`);
      assert.equal(last.reason, route.expected.rejection);
    } else {
      assert.ok(last !== null && last.accepted, `${route.name} 全程应被接受`);
    }

    const seen = actual(state);
    for (const [key, expected] of Object.entries(route.expected)) {
      if (key === 'rejection') continue;
      if (key === 'enemyAttack') {
        const kind = lastEnemyEvent(state)?.kind;
        assert.equal(kind, expected === 'hit' ? 'enemyAttack' : 'enemyMiss', `${route.name} 敌方动作`);
        continue;
      }
      assert.deepEqual(seen[key], expected, `${route.name} 的 ${key}`);
    }
  }
});

test('补充第六组：首回合鞭枪箭斩杀', () => {
  const { state } = replay(['play:whip', 'play:spear', 'play:arrow']);
  assert.equal(state.turn, 1);
  assert.equal(state.enemyHp, 0);
  assert.equal(state.playerHp, 20);
  assert.equal(state.distance, 'far');
  assert.equal(state.result, 'win');
  assert.equal(state.lastAttackDamageBeforeHpClamp, 7);
  assert.equal(state.phase, 'over');
  assert.equal(state.log.filter((event) => event.actor === 'enemy').length, 0, '击杀后不应有敌方事件');
  assert.equal(state.log.at(-1)?.kind, 'result');
});

test('胜负与回合提交是撤销边界', () => {
  const won = replay(['play:whip', 'play:spear', 'play:arrow']).state;
  assert.equal(dispatch(won, { type: 'undo' }).reason, 'battleOver');
  assert.equal(dispatch(won, { type: 'endTurn' }).reason, 'battleOver');

  const ended = replay(['play:spear', 'endTurn']).state;
  assert.equal(dispatch(ended, { type: 'undo' }).reason, 'nothingToUndo');
});

test('撤销恢复手牌、能量、血量、距离、定身与日志，可连续撤销', () => {
  const twice = replay(['play:whip', 'play:spear', 'undo', 'undo']).state;
  assert.deepEqual(handIds(twice), ['whip', 'spear', 'arrow']);
  assert.equal(energyOf(twice), 3);
  assert.equal(twice.enemyHp, 10);
  assert.equal(twice.distance, 'middle');
  assert.equal(twice.enemyRooted, false);
  assert.equal(twice.log.length, 0);
  assert.equal(twice.undoStack.length, 0);
  assert.equal(view(twice).canUndo, false);

  const once = replay(['play:whip', 'play:spear', 'undo']).state;
  assert.deepEqual(handIds(once), ['spear', 'arrow']);
  assert.equal(once.log.length, 1, '撤销后日志不应保留被撤回的出牌');
  assert.equal(once.log[0].cardId, 'whip');
  assert.equal(once.undoStack.length, 1);

  const replayAfterUndo = dispatch(once, toAction(once, 'play:spear'));
  assert.ok(replayAfterUndo.accepted);
  assert.equal(replayAfterUndo.state.enemyHp, 5);
});

test('非法出牌零消耗且返回原状态', () => {
  const state = fresh();
  const arrow = state.hand.find((card) => card.cardId === 'arrow');
  assert.ok(arrow);
  const before = structuredClone(state);
  const result = dispatch(state, { type: 'play', cardInstanceId: arrow.instanceId });
  assert.equal(result.accepted, false);
  assert.equal(result.reason, 'outOfRange');
  assert.equal(result.state, state, '拒绝时应返回原状态引用');
  assert.deepEqual(state, before);

  const locked = replay(['play:whip']).state;
  const change = dispatch(locked, { type: 'chooseStance', stance: '强劲' });
  assert.equal(change.reason, 'cannotChangeStance');

  const noStance = replay(['play:spear', 'endTurn']).state;
  const card = noStance.hand.find((item) => item.cardId === 'arrow');
  assert.ok(card);
  assert.equal(dispatch(noStance, { type: 'play', cardInstanceId: card.instanceId }).reason, 'stanceNotChosen');
});

test('教学局拒绝调距，选劲后能量按上限记账', () => {
  const state = fresh();
  assert.equal(dispatch(state, { type: 'adjustDistance', direction: 'near' }).reason, 'adjustNotAvailable');
  const soft = dispatch(state, { type: 'chooseStance', stance: '柔劲' }).state;
  assert.equal(energyOf(soft), 4);
  const played = dispatch(soft, { type: 'play', cardInstanceId: soft.hand[0].instanceId }).state;
  assert.equal(energyOf(played), 3);
  const undone = dispatch(played, { type: 'undo' }).state;
  assert.equal(energyOf(undone), 4);
  assert.equal(undone.stance, '柔劲');
});

test('同一输入两次回放完全一致', () => {
  const first = replay(['play:whip', 'play:spear', 'endTurn', 'chooseStance:重劲', 'play:arrow']).state;
  const second = replay(['play:whip', 'play:spear', 'endTurn', 'chooseStance:重劲', 'play:arrow']).state;
  assert.deepEqual(first, second);
});

test('事件字段满足 A→C 契约', () => {
  const state = replay(['play:spear', 'endTurn']).state;
  assert.deepEqual(
    state.log.map((event) => event.kind),
    ['play', 'enemyMove', 'enemyAttack'],
  );
  for (const event of state.log) {
    assert.match(event.id, /^evt-\d+$/);
    assert.equal(event.turn, 1);
    assert.ok(['player', 'enemy', 'system'].includes(event.actor));
    assert.ok(['near', 'middle', 'far'].includes(event.distanceBefore));
    assert.ok(['near', 'middle', 'far'].includes(event.distanceAfter));
    assert.equal(typeof event.damage, 'number');
    assert.equal(typeof event.hpBefore.player, 'number');
    assert.equal(typeof event.hpAfter.enemy, 'number');
  }
  const move = state.log[1];
  assert.equal(move.distanceBefore, 'far');
  assert.equal(move.distanceAfter, 'middle');
  const attack = state.log[2];
  assert.equal(attack.hit, true);
  assert.equal(attack.damage, 4);
  assert.equal(attack.hpBefore.player, 20);
  assert.equal(attack.hpAfter.player, 16);
});

test('view 只暴露可见信息并给出落点与伤害预览', () => {
  const state = fresh();
  const initial = view(state);
  assert.equal(initial.intent.text, '进 1，再尝试造成 4 点伤害');
  assert.equal(initial.intent.predictedDistance, 'near');
  assert.equal(initial.intent.predictedHit, true);
  assert.equal(initial.energy, 3);
  assert.equal(initial.energyCap, 3);
  assert.equal(initial.stance, '重劲');
  assert.equal(initial.canUndo, false);
  assert.ok(!Object.hasOwn(initial, 'undoStack'));
  assert.ok(!Object.hasOwn(initial, 'drawPile'));

  const arrow = initial.hand.find((card) => card.cardId === 'arrow');
  assert.ok(arrow);
  assert.equal(arrow.playable, false);
  assert.equal(arrow.rejection, 'outOfRange');
  assert.equal(arrow.preview, undefined);

  const spear = initial.hand.find((card) => card.cardId === 'spear');
  assert.ok(spear);
  assert.equal(spear.playable, true);
  assert.deepEqual(spear.preview, { damage: 3, distanceAfter: 'far', lethal: false, advantage: false });

  const rooted = replay(['play:whip', 'play:spear', 'endTurn']).state;
  const rootedView = view(rooted);
  assert.equal(rootedView.stance, null);
  assert.equal(rootedView.energy, 0);
  assert.equal(rootedView.intent.rooted, false);
  assert.equal(rootedView.playerHp, 20);

  const farView = view(replay(['play:spear']).state);
  assert.equal(farView.intent.predictedDistance, 'middle');
  assert.equal(farView.intent.predictedHit, true);
});

test('重开复用同一起手并推进 battleId', () => {
  const state = replay(['play:spear']).state;
  const retried = dispatch(state, { type: 'restart' });
  assert.ok(retried.accepted);
  assert.equal(retried.state.enemyHp, 10);
  assert.equal(retried.state.turn, 1);
  assert.notEqual(view(retried.state).battleId, view(state).battleId);
  assert.equal(dispatch(state, { type: 'pickReward', cardId: 'whip' }).reason, 'notAvailable');
});
