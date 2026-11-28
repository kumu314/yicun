import type { BattleEvent, BattleView, WeaponId } from "../../contracts/v2/realtime.ts";
import { reviewArrows, type ArrowReport } from "./arrow.ts";
import { diagnoseBattle, type DiagnosisReport } from "./diagnose.ts";
import { computeMetrics, type BattleMetrics } from "./metrics.ts";
import { buildTimeline, type TickSample, type Timeline } from "./timeline.ts";

// 复盘层统一入口。B/E 只需要把一局的 view、事件和按步快照交进来，
// 拿到的四个产物都指向同一批 event.id，界面不必自己再拼一遍。

export { buildTimeline, eventsAt, eventsOf, exchangeOf, eventIdsOf } from "./timeline.ts";
export type { Exchange, ExchangeResult, IntentKind, TickSample, Timeline } from "./timeline.ts";
export { computeMetrics } from "./metrics.ts";
export type {
  BattleMetrics,
  DangerSource,
  HurtEntry,
  MetricsInput,
  ReachSample,
  WeaponMetrics,
} from "./metrics.ts";
export { playerTravelDuring, reviewArrows } from "./arrow.ts";
export type { ArrowCategory, ArrowInput, ArrowReport, ArrowReview } from "./arrow.ts";
export { diagnoseBattle } from "./diagnose.ts";
export type { Diagnosis, DiagnosisCode, DiagnosisInput, DiagnosisReport } from "./diagnose.ts";

export type AnalysisInput = Readonly<{
  view: BattleView;
  events: readonly BattleEvent[];
  trace?: readonly TickSample[];
  weapons?: readonly WeaponId[];
}>;

export type BattleAnalysis = Readonly<{
  timeline: Timeline;
  metrics: BattleMetrics;
  arrows: ArrowReport;
  diagnosis: DiagnosisReport;
}>;

export function analyzeBattle(input: AnalysisInput): BattleAnalysis {
  const timeline = buildTimeline(input.events, { view: input.view });
  return {
    timeline,
    metrics: computeMetrics({ ...input, timeline }),
    arrows: reviewArrows({ ...input, timeline }),
    diagnosis: diagnoseBattle({ ...input, timeline }),
  };
}
