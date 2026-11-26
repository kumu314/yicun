// Run against A's checked-out entry point, including an unmerged worktree.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import fixture from "../fixtures/first-battle.json" with { type: "json" };

const url = process.argv[2] ? pathToFileURL(resolve(process.argv[2])) : new URL("../src/engine/index.ts",import.meta.url);
const { start, dispatch, view } = await import(url.href);
for (const route of fixture.routes) {
  let state = start({ mode:"tutorial",seed:1,school:"spear",content:fixture });
  let rejection;
  for (const [index,token] of route.actions.entries()) {
    const [type,value] = token.split(":");
    const publicState = view(state);
    let action = { type };
    if (type === "play") {
      const card = publicState.hand.find(c => c.cardId === value);
      assert.ok(card,route.name + " 缺牌 " + value);
      action = { type, cardInstanceId:card.instanceId };
    }
    if (type === "chooseStance") action = {type,stance:value};
    const reply = dispatch(state,action);
    if (!reply.accepted) {
      assert.equal(index,route.actions.length-1);
      assert.strictEqual(reply.state,state);
      assert.equal(reply.reason,route.expected.rejection);
      rejection = reply.reason;
    }
    state = reply.state;
  }
  const visible = view(state);
  const enemy = visible.log.filter(e => e.kind === "enemyAttack" || e.kind === "enemyMiss");
  const lastCard = visible.log.filter(e => e.kind === "play").at(-1);
  const observed = { ...visible, hand:visible.hand.map(c => c.cardId), rejection,
    enemyAttack: enemy.length ? (enemy.at(-1).hit ? "hit" : "miss") : undefined,
    enemyActionCount:enemy.length, lastAttackDamageBeforeHpClamp:lastCard?.damage };
  for (const [key,value] of Object.entries(route.expected)) assert.deepEqual(observed[key],value,route.name+" · "+key);
  if (visible.turn === 2 && !visible.result) assert.equal(visible.intent.movement,"stay","第二回合须公开守位");
  console.log("PASS", route.name, visible.playerHp, visible.enemyHp, visible.distance);
}
