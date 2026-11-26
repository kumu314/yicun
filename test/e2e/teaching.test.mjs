import test from "node:test";
import assert from "node:assert/strict";
import fixture from "../../fixtures/first-battle.json" with { type: "json" };
import { teachingEngine as engine } from "../../src/integration/teaching.ts";

const start = () => engine.start({ seed: 1, school: "spear", mode: "tutorial" });

function actionFor(token, view) {
  const [type, value] = token.split(":");
  if (type === "play") {
    const card = view.hand.find(c => c.cardId === value);
    assert.ok(card, "样例要求的牌应在手中：" + value);
    return { type, cardInstanceId: card.instanceId };
  }
  return type === "chooseStance" ? { type, stance: value } : { type };
}

for (const route of fixture.routes) {
  test(route.name, () => {
    let state = start();
    let rejection;
    for (const [index, token] of route.actions.entries()) {
      const before = state;
      const reply = engine.dispatch(state, actionFor(token, engine.view(state)));
      if (!reply.accepted) {
        assert.equal(index, route.actions.length - 1);
        assert.equal(reply.reason, route.expected.rejection);
        assert.strictEqual(reply.state, before);
        rejection = reply.reason;
      }
      state = reply.state;
    }
    const view = engine.view(state);
    const events = engine.events(state);
    const attacks = events.filter(e => e.kind === "attack");
    const enemyAttacks = attacks.filter(e => e.actor === "enemy");
    const observed = { ...view, hand: view.hand.map(c => c.cardId), rejection,
      enemyActionCount: enemyAttacks.length,
      enemyAttack: enemyAttacks.at(-1)?.hit ? "hit" : enemyAttacks.length ? "miss" : undefined,
      lastAttackDamageBeforeHpClamp: attacks.at(-1)?.damage };
    for (const [key,value] of Object.entries(route.expected)) assert.deepEqual(observed[key],value,key);
  });
}
test("撤销折回事件，结束回合与胜利封住撤销边界", () => {
  const play = (s, token) => {
    const reply = engine.dispatch(s, actionFor(token,engine.view(s)));
    assert.equal(reply.accepted,true);
    return reply.state;
  };
  const first = play(start(),"play:whip");
  const second = play(first,"play:spear");
  assert.deepEqual(engine.events(play(second,"undo")),engine.events(first));
  for (const settled of [play(second,"endTurn"),play(second,"play:arrow")]) {
    const reply = engine.dispatch(settled,{ type:"undo" });
    assert.equal(reply.accepted,false);
    assert.strictEqual(reply.state,settled);
    assert.deepEqual(engine.view(play(settled,"restart")),engine.view(start()));
  }
});
test("牌实例、样例边界与对象隔离", () => {
  const state = start();
  for (const action of [{type:"play",cardInstanceId:"spear"}, {type:"adjustDistance",direction:"near"}]) {
    const reply = engine.dispatch(state,action);
    assert.equal(reply.accepted,false);
    assert.strictEqual(reply.state,state);
  }
  assert.throws(() => engine.start({seed:1,school:"spear",mode:"campaign"}),RangeError);
});
test("共享样例给出追击、守位的有序意图", () => {
  assert.deepEqual(fixture.initial.enemy.intents, [
    {movement:"advanceOne",damage:4}, {movement:"stay",damage:4}
  ]);
  const opening = start();
  const spear = engine.view(opening).hand.find(c => c.cardId === "spear");
  const retreated = engine.dispatch(opening,{type:"play",cardInstanceId:spear.instanceId}).state;
  const nextTurn = engine.dispatch(retreated,{type:"endTurn"}).state;
  for (const [index,state] of [opening,nextTurn].entries()) {
    const {movement,damage} = engine.view(state).intent;
    assert.deepEqual({movement,damage},fixture.initial.enemy.intents[index]);
  }
});
