import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { dispatch, energyOf, start, type BattleState } from '../../src/engine/index.ts';

const fixture = JSON.parse(
  readFileSync(new URL('../../fixtures/first-battle.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;

function formal(): BattleState {
  return start({ mode: 'formal', seed: 1, content: fixture, battleId: 'formal-adjust' });
}

function apply(state: BattleState, ...actions: Parameters<typeof dispatch>[1][]): BattleState {
  let current = state;
  for (const action of actions) {
    const result = dispatch(current, action);
    assert.ok(result.accepted, `动作 ${action.type} 被拒绝：${result.reason}`);
    current = result.state;
  }
  return current;
}

function card(state: BattleState, cardId: string): string {
  const instance = state.hand.find((item) => item.cardId === cardId);
  assert.ok(instance, `手牌里没有 ${cardId}`);
  return instance.instanceId;
}

test('柔劲 → 调距 → 出牌 → 撤销 → 换劲 → 撤销调距，能量与距离符合 v1.5 示例', () => {
  let state = apply(formal(), { type: 'chooseStance', stance: '柔劲' });
  assert.equal(energyOf(state), 4);

  state = apply(state, { type: 'adjustDistance', direction: 'near' });
  assert.equal(state.distance, 'near');
  assert.equal(energyOf(state), 3);

  state = apply(state, { type: 'play', cardInstanceId: card(state, 'whip') });
  assert.equal(energyOf(state), 2);

  state = apply(state, { type: 'undo' });
  assert.equal(energyOf(state), 3);
  assert.equal(state.playedThisTurn, 0);

  state = apply(state, { type: 'chooseStance', stance: '重劲' });
  assert.equal(energyOf(state), 2);

  state = apply(state, { type: 'undo' });
  assert.equal(state.distance, 'middle');
  assert.equal(state.adjustUsed, false);
  assert.equal(energyOf(state), 3);
  assert.equal(state.stance, '重劲');
});

test('调距边界与每回合一次', () => {
  const atNear = apply(formal(), { type: 'chooseStance', stance: '重劲' }, { type: 'adjustDistance', direction: 'near' });
  assert.equal(atNear.distance, 'near');
  assert.equal(dispatch(atNear, { type: 'adjustDistance', direction: 'near' }).reason, 'adjustAlreadyUsed');

  const farContent = structuredClone(fixture) as { initial: { distance: string } };
  farContent.initial.distance = 'far';
  const atFar = apply(start({ mode: 'formal', content: farContent, battleId: 'far' }), {
    type: 'chooseStance',
    stance: '重劲',
  });
  const blocked = dispatch(atFar, { type: 'adjustDistance', direction: 'far' });
  assert.equal(blocked.accepted, false);
  assert.equal(blocked.reason, 'distanceBoundary');
  assert.equal(blocked.state, atFar, '边界拒绝不应改动状态');
  assert.equal(energyOf(atFar), 3);
});

test('未选劲不能调距，撤销到首张牌前可重新选劲', () => {
  const nextTurn = apply(formal(), { type: 'endTurn' });
  assert.equal(dispatch(nextTurn, { type: 'adjustDistance', direction: 'near' }).reason, 'stanceNotChosen');

  const state = formal();
  const played = apply(state, { type: 'play', cardInstanceId: card(state, 'whip') });
  assert.equal(dispatch(played, { type: 'chooseStance', stance: '柔劲' }).reason, 'cannotChangeStance');
  const undone = apply(played, { type: 'undo' });
  assert.ok(dispatch(undone, { type: 'chooseStance', stance: '柔劲' }).accepted);
});
