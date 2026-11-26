import "./style.css";
import type { Action, Distance } from "../../contracts/game.ts";
import { teachingEngine as engine, message } from "./teaching.ts";
import fixture from "../../fixtures/first-battle.json";

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error("缺少联调页面元素 " + id);
  return element as T;
}
const labels: Record<Distance,string> = { near: "近距", middle: "中距", far: "远距" };
const rejection: Record<string,string> = {
  outOfRange: "距离不够。这张牌打不到当前位置，能量与手牌保留。",
  outsideFixture: "这一步超出本条固定样例。可按回合提示继续，或重试另一种出牌顺序。",
  undoBoundary: "已到撤销边界。", cardNotInHand: "手中没有这张牌。"
};
const start = () => engine.start({ seed: 1, school: "spear", mode: "tutorial" });
let state = start();
const figures = document.querySelector<HTMLElement>(".figures")!;
const end = byId<HTMLButtonElement>("end");
const stance = byId<HTMLButtonElement>("stance");
const undo = byId<HTMLButtonElement>("undo");
function update(feedback?: string) {
  const v = engine.view(state);
  byId("player").textContent = String(v.playerHp);
  byId("enemy").textContent = String(v.enemyHp);
  byId("distance").textContent = labels[v.distance];
  figures.dataset.range = v.distance;
  byId("turn").textContent = v.result ? "首战告捷" : "第 " + v.turn + " 回合";
  byId("intent").textContent = v.result ? "莽刀兵已败" : "敌方意图 · " +
    (v.intent?.movement === "advanceOne" ? "进一格挥刀" : "原地挥刀") + (v.enemyRooted ? "（已定身）" : "");
  byId("feedback").textContent = feedback ?? message(state);
  const hand = byId("hand");
  hand.replaceChildren();
  for (const card of v.hand) {
    const def = fixture.cards.find(c => c.id === card.cardId)!;
    const button = document.createElement("button");
    button.className = "card";
    const name = document.createElement("b");
    name.textContent = card.name;
    const caption = document.createElement("small");
    caption.textContent = def.range.map(d => labels[d as Distance]).reverse().join(" / ") + " · 耗力 " + def.cost;
    button.append(name,caption);
    button.addEventListener("click", () => act({type:"play",cardInstanceId:card.instanceId}));
    hand.append(button);
  }
  end.hidden = v.phase !== "action";
  stance.hidden = state.point !== "missed";
  undo.hidden = !v.canUndo;
}
function act(action: Action) {
  const result = engine.dispatch(state, action);
  state = result.state;
  update(result.accepted ? undefined : rejection[result.reason] ?? result.reason);
  byId("feedback").focus({ preventScroll: true });
}
function openBattle(open: boolean) {
  byId("intro").hidden = open;
  byId("battle").hidden = !open;
  figures.hidden = !open;
  document.body.classList.toggle("playing",open);
  if (open) {
    state = start();
    update();
    byId("feedback").focus({ preventScroll:true });
  } else byId("enter").focus();
}
byId("enter").onclick = () => openBattle(true);
byId("home").onclick = () => openBattle(false);
byId("restart").onclick = () => act({type:"restart"});
end.onclick = () => act({type:"endTurn"});
undo.onclick = () => act({type:"undo"});
stance.onclick = () => act({type:"chooseStance",stance:"重劲"});
