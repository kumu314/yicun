// T2 坡地失衡：先量坡度分布再定阈值（纯地形采样，不依赖浏览器）。
//
// 用法：node scripts/mountain-slope-survey.mjs [outJson]
// 输出：每据点圈内（可走、非水）坡度分位与阈值覆盖率；全图可走点；巡逻路径采样；各敌人出生点。
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { CAMPS } from "../src/mountain/world.ts";
import {
  WORLD_HALF,
  heightAt,
  inWater,
  pathSamples,
  slopeAt,
  walkableAt,
} from "../src/mountain/terrain.ts";

const THRESHOLDS = [0.30, 0.35, 0.42, 0.50, 0.55, 0.60, 0.68, 0.78];
const DEG = 180 / Math.PI;

function stats(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))];
  const out = {
    n: sorted.length,
    p50: +at(0.5).toFixed(3),
    p75: +at(0.75).toFixed(3),
    p90: +at(0.9).toFixed(3),
    p95: +at(0.95).toFixed(3),
    max: +sorted[sorted.length - 1].toFixed(3),
    over: {},
  };
  for (const t of THRESHOLDS) {
    const count = sorted.filter((v) => v > t).length;
    out.over[String(t)] = +(count / sorted.length).toFixed(3);
  }
  return out;
}

function sampleCircle(cx, cz, radius, step) {
  const values = [];
  const r2 = radius * radius;
  for (let dz = -radius; dz <= radius; dz += step) {
    for (let dx = -radius; dx <= radius; dx += step) {
      if (dx * dx + dz * dz > r2) continue;
      const x = cx + dx;
      const z = cz + dz;
      if (!walkableAt(x, z) || inWater(x, z)) continue;
      values.push(slopeAt(x, z));
    }
  }
  return values;
}

const camps = {};
for (const camp of CAMPS) {
  const full = sampleCircle(camp.x, camp.z, camp.radius, 1);
  const inner = sampleCircle(camp.x, camp.z, camp.radius * 0.42, 0.5);
  camps[camp.id] = {
    center: [camp.x, camp.z],
    radius: camp.radius,
    full: stats(full),
    inner: stats(inner),
    spawns: camp.enemies.map((spec) => {
      const x = camp.x + spec.dx;
      const z = camp.z + spec.dz;
      const s = slopeAt(x, z);
      return {
        kind: spec.kind,
        x: +x.toFixed(1),
        z: +z.toFixed(1),
        slope: +s.toFixed(3),
        deg: +(s * DEG).toFixed(1),
        walkable: walkableAt(x, z),
      };
    }),
  };
}

// 全图可走点（4 m 网格，只看可走且不在水里的点）
const globalValues = [];
for (let z = -WORLD_HALF + 3; z <= WORLD_HALF - 3; z += 4) {
  for (let x = -WORLD_HALF + 3; x <= WORLD_HALF - 3; x += 4) {
    if (!walkableAt(x, z) || inWater(x, z)) continue;
    globalValues.push(slopeAt(x, z));
  }
}

// 山路采样点（巡逻/行军用的同一份 pathSamples）
const pathValues = pathSamples.map((p) => slopeAt(p.x, p.z));

const campsOf = Object.values(camps);
const allFull = campsOf.flatMap((c) => c.full);
const report = {
  generatedAt: new Date().toISOString(),
  note: "slopeAt 取自 src/mountain/terrain.ts（只读采样，不改高度场）；覆盖率为可走、非水采样点中 slope > 阈值的比例。",
  thresholds: THRESHOLDS,
  global: stats(globalValues),
  path: stats(pathValues),
  camps,
  summary: {
    campCount: campsOf.length,
    over042PerCamp: Object.fromEntries(CAMPS.map((c) => [c.id, camps[c.id].full.over["0.42"]])),
    over068PerCamp: Object.fromEntries(CAMPS.map((c) => [c.id, camps[c.id].full.over["0.68"]])),
    maxCampOver042: Math.max(...campsOf.map((c) => c.full.over["0.42"] ?? 0)),
  },
};

const outPath = resolve(process.argv[2] ?? "docs/v2/mountain-t2-slope-survey.json");
writeFileSync(outPath, JSON.stringify(report, null, 2), "utf8");
console.log("wrote", outPath);
console.log(JSON.stringify(report.summary, null, 2));
console.log("global", JSON.stringify(report.global.over));
console.log("path", JSON.stringify(report.path.over));
for (const c of CAMPS) {
  const r = camps[c.id].full;
  console.log(
    c.id,
    "n=" + r.n,
    "p50=" + r.p50,
    "p90=" + r.p90,
    "max=" + r.max,
    ">0.42=" + r.over["0.42"],
    ">0.55=" + r.over["0.55"],
    ">0.68=" + r.over["0.68"],
    "enemyMaxSlope=" + Math.max(...camps[c.id].spawns.map((s) => s.slope)).toFixed(2),
  );
}
