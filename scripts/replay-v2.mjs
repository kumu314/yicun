import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {practiceEngine as engine, practiceOpponent, practiceSetup} from "../src/integration/practice.ts";

const fixtures = JSON.parse(readFileSync(new URL("../fixtures/v2/scenarios.json",import.meta.url),"utf8"));
function replay(drill) {
  let state=engine.start({...fixtures.setup,duelStart:drill.duelStart});
  const frames=[], events=[];
  let input=drill.inputs[0];
  for(let tick=0;tick<=drill.throughTick;tick++){
    const next=drill.inputs.find(frame=>frame.tick===tick);
    input={...(next??input),tick,edges:next?.edges??[]};
    const decisions=drill.decisions.filter(row=>row.tick===tick).map(row=>row.decision);
    const result=engine.step(state,input,decisions);
    state=result.state; events.push(...result.events); frames.push(engine.view(state).player.position);
  }
  function matches(e,pattern) {
    return Object.entries(pattern).every(([key,value])=>key==="attackStartTick"
      ? events.some(start=>start.kind==="attackStart"&&start.actorId===e.actorId&&start.tick===value&&start.attackId===e.attackId)
      : e[key]===value);
  }
  let cursor=-1;
  for(const p of drill.expectEvents){
    cursor=events.findIndex((e,index)=>index>cursor&&matches(e,p));
    assert.notEqual(cursor,-1,drill.id+" missing "+JSON.stringify(p));
  }
  for(const p of drill.absentEvents) assert.ok(!events.some(e=>matches(e,p)),drill.id+" unexpected "+JSON.stringify(p));
  if(drill.motion) for(let i=drill.motion.fromTick+1;i<=drill.motion.toTick;i++) for(const axis of ["x","z"])
    assert.equal(Math.sign(frames[i][axis]-frames[i-1][axis]),drill.motion.deltaSign[axis],drill.id+" "+axis+"@"+i);
  assert.equal(new Set(events.map(e=>e.id)).size,events.length,"event identifiers");
  return {events,frames};
}
for(const drill of fixtures.cases){
  const result=replay(drill); assert.deepEqual(replay(drill),result);
  console.log(drill.id+" PASS ("+result.frames.length+" ticks, "+result.events.length+" events, identical restart)");
}
for(const weapon of practiceSetup.weapons){
  let state=engine.start(practiceSetup);
  for(let tick=0;tick<600&&engine.view(state).outcome==="running";tick++){
    const result=engine.step(state,{tick,move:{x:0,z:0},aimYaw:0,
      edges:[...(tick===0?[{kind:"equip",weapon}]:[]),{kind:"attack"}]},practiceOpponent(engine.enemyView(state)));
    state=result.state;
  }
  assert.equal(engine.view(state).outcome,"loss",weapon+" standing attack spam");
  console.log(weapon+" default opening, stationary spam loses at tick "+engine.view(state).tick);
}
