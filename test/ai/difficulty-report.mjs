import { readFileSync } from "node:fs";

import { createOpponents } from "../../src/ai/opponents.ts";
import { difficultyList, rulesFor } from "../../src/ai/difficulty.ts";
import { createCombatEngine } from "../../src/engine/sim.ts";
import { computeMetrics } from "../../src/report/metrics.ts";

// #70：难度曲线的实战读数。一键重出四档 × 四条回放的对照表，
// 不手抄、不改任何档位参数；要调档时改 src/ai/difficulty.ts 再跑一遍。
//
// 用法：
//   node test/ai/difficulty-report.mjs          # Markdown 表格
//   node test/ai/difficulty-report.mjs --json   # 机器可读

const encounters = JSON.parse(
  readFileSync(new URL("../../fixtures/v2/encounters.json", import.meta.url), "utf8"),
);
const difficultyFixture = JSON.parse(
  readFileSync(new URL("../../fixtures/v2/difficulty.json", import.meta.url), "utf8"),
);

const routes = [
  ...encounters.map((route) => ({ ...route, label: route.id })),
  ...difficultyFixture.map((route) => ({ ...route, label: route.id })),
];

function measure(route, tier) {
  const engine = createCombatEngine(rulesFor(tier.id));
  const decide = createOpponents(undefined, tier.id);
  const frames = new Map(route.inputs.map((frame) => [frame.tick, frame]));
  let state = engine.start(route.setup);
  let frame = frames.get(0);
  const events = [];
  for (let tick = 0; tick <= route.throughTick; tick++) {
    const fresh = frames.get(tick);
    frame = { ...(fresh ?? frame), tick, edges: fresh?.edges ?? [] };
    const next = engine.step(state, frame, decide(engine.enemyView(state)));
    state = next.state;
    events.push(...next.events);
  }
  const view = engine.view(state);
  const end = events.find((event) => event.kind === "end");
  const intents = events.filter((event) => event.kind === "intent");
  const playerHits = events.filter(
    (event) => event.kind === "hit" && event.targetId === "player",
  );
  // 预警长度与出手间隔不受"玩家这局死没死"影响，是档位节奏的直接读数。
  const warnings = intents.map((event) => event.intent.impactAt - event.tick);
  const gaps = [];
  for (let index = 1; index < intents.length; index += 1) {
    gaps.push(intents[index].tick - intents[index - 1].tick);
  }
  const mean = (list) =>
    list.length === 0 ? null : list.reduce((sum, value) => sum + value, 0) / list.length;
  // #83：战术归因复用 metrics 的口径，保证出表与战报一致。
  const metrics = computeMetrics({ view, events });
  return {
    route: route.label,
    tier: tier.id,
    tierName: tier.name,
    endTick: end ? end.tick : null,
    outcome: view.outcome,
    hpPercent: Math.round((view.player.hp / view.player.maxHp) * 100),
    enemyAttacks: intents.length,
    playerHits: playerHits.length,
    firstHitTick: playerHits.length > 0 ? playerHits[0].tick : null,
    meanWarning: mean(warnings),
    meanGap: mean(gaps),
    feint: metrics.tacticCounts.feint,
    flank: metrics.tacticCounts.flank,
    press: metrics.tacticCounts.press,
    pinchTicks: metrics.pinchTicks,
  };
}

const rows = [];
for (const tier of difficultyList()) {
  for (const route of routes) rows.push(measure(route, tier));
}

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(rows, null, 2));
  process.exit(0);
}

const cell = (value) => (value === null ? "—" : String(value));
console.log("| 回放 | 档位 | 结束步 | 结果 | 剩余血量 | 敌人出手 | 玩家被命中 | 首次受击步 | 平均预警 | 平均出手间隔 | 佯攻 | 夹击 | 连击 | 被夹击步 |");
console.log("| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
for (const row of rows) {
  console.log(
    `| ${row.route} | ${row.tier} (${row.tierName}) | ${cell(row.endTick)} | ${row.outcome} | ` +
      `${row.hpPercent}% | ${row.enemyAttacks} | ${row.playerHits} | ${cell(row.firstHitTick)} | ` +
      `${row.meanWarning === null ? "—" : row.meanWarning.toFixed(1)} | ` +
      `${row.meanGap === null ? "—" : row.meanGap.toFixed(1)} | ` +
      `${row.feint} | ${row.flank} | ${row.press} | ${row.pinchTicks} |`,
  );
}

// 口径说明：三条群战的输入是照 standard 档节奏录的，换成 intro 后玩家的闪避/拨枪会落在错的步上，
// 所以那三行的结束步反映的是"这套输入还灵不灵"，不是"敌人节奏慢了多少"。
// 干净的节奏读数只有两处：站桩（没有玩家动作参与）与平均预警长度（只看 intent 自身）。
const standstill = (tierId) =>
  rows.find((row) => row.route === "duel-standstill" && row.tier === tierId);
const meanWarningOf = (tierId) => {
  const list = rows
    .filter((row) => row.tier === tierId && row.meanWarning !== null)
    .map((row) => row.meanWarning);
  return list.length === 0 ? null : list.reduce((sum, value) => sum + value, 0) / list.length;
};

const base = standstill("standard");
const intro = standstill("intro");
const baseWarning = meanWarningOf("standard");
const introWarning = meanWarningOf("intro");
const pct = (before, after) => ((after - before) / before) * 100;

console.log("");
console.log("节奏对照（只取不受玩家输入影响的部分）：");
if (base && intro && base.endTick !== null && intro.endTick !== null) {
  console.log(
    `- 站桩存活：standard ${base.endTick} 步 → intro ${intro.endTick} 步` +
      `（${pct(base.endTick, intro.endTick) >= 0 ? "+" : ""}${pct(base.endTick, intro.endTick).toFixed(1)}%）`,
  );
}
if (baseWarning !== null && introWarning !== null) {
  console.log(
    `- 平均预警长度（四条平均）：standard ${baseWarning.toFixed(1)} 步 → intro ${introWarning.toFixed(1)} 步` +
      `（+${pct(baseWarning, introWarning).toFixed(1)}%）`,
  );
}

const groupLosses = rows.filter(
  (row) => row.tier === "intro" && row.route !== "duel-standstill" && row.outcome !== "win",
);
if (groupLosses.length > 0) {
  console.log(
    `- 注意：intro 下 ${groupLosses.length} 条群战回放变成非胜利，原因是那三条输入照 standard 节奏录制，` +
      `与档位难度无关；它们的结束步不参与"更缓"的判定。`,
  );
}
