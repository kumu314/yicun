import { TICKS_PER_SECOND, type BattleEvent, type BattleView } from "../../contracts/v2/realtime.ts";

export function recapBattle(view: BattleView, events: readonly BattleEvent[]) {
  let dealt = 0, taken = 0, hurts = 0, dodges = 0, parries = 0, equips = 0;
  const lines: { id: string; text: string }[] = [];
  const seen = new Set<string>();
  for (const event of events) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    let text = "";
    if (event.kind === "hit" && event.targetId === view.player.id) {
      hurts++;
      taken += event.damage;
      text = `受伤 ${event.damage}，来源 ${event.actorId}`;
    } else if (event.kind === "hit" && event.actorId === view.player.id) {
      dealt += event.damage;
      text = `命中 ${event.targetId}，造成 ${event.damage} 伤害`;
    } else if (event.kind === "parry" && event.actorId === view.player.id) {
      parries++;
      text = "拨开枪尖";
    } else if (event.kind === "dodge" && event.actorId === view.player.id) {
      dodges++;
      text = "闪开攻击";
    } else if (event.kind === "equip" && event.actorId === view.player.id) {
      equips++;
    } else if (event.kind === "miss" && event.targetId === view.player.id) {
      text = `${event.actorId} 的攻击落空`;
    } else if (event.kind === "interrupt" && event.actorId === view.player.id) {
      text = `打断 ${event.targetId} 的蓄招`;
    }
    if (text) lines.push({ id: event.id, text: `${(event.tick / TICKS_PER_SECOND).toFixed(2)} 秒　${text}` });
  }
  return {
    seconds: view.tick / TICKS_PER_SECOND, dealt, taken, hurts, dodges, parries, equips,
    noHit: view.outcome === "win" && hurts === 0, lines,
  };
}
