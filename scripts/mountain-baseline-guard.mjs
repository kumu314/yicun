// 默认关玩法基线护栏（无外部依赖，Node 直接跑）。
// 目的：在改动任何玩法代码之前，冻结一份「默认关（全部 flag 关）」的确定性轨迹哈希、
// 敌人编组、存档往返 JSON 与构建读数；改后必须逐位一致，防止「默认关零回归」靠自证。
//
// 用法：
//   node scripts/mountain-baseline-guard.mjs --write   # 首次冻结基线（只在改动前跑）
//   node scripts/mountain-baseline-guard.mjs           # 改后校验，不一致退出码 1
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { createWorld, migrateSave, SAVE_KEY } from "../src/mountain/world.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = resolve(ROOT, "test/mountain/default-baseline.json");
const sha = (s) => createHash("sha256").update(s).digest("hex");

function runTrajectory() {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const w = createWorld(null);
  const h = createHash("sha256");
  const eventCounts = {};
  const samples = [];
  const weapons = [null, null, "spear", "whip", "bow"];
  for (let i = 0; i < 900; i++) {
    const control = {
      forward: i < 260 ? 1 : i % 180 < 40 ? 1 : 0,
      right: i % 150 > 115 ? 1 : 0,
      sprint: i < 160,
      jump: i % 120 === 0,
      climb: false,
      attack: i % 46 < 3,
      guard: i % 70 > 58,
      aimYaw: 0.35 + Math.sin(i * 0.017) * 0.4,
      weapon: weapons[Math.floor(i / 150) % weapons.length],
    };
    const ev = w.update(1 / 60, control);
    for (const e of ev) eventCounts[e.kind] = (eventCounts[e.kind] ?? 0) + 1;
    const p = w.player.body;
    const line = [
      i,
      p.x.toFixed(6), p.y.toFixed(6), p.z.toFixed(6), w.player.hp.toFixed(4),
      p.stamina.toFixed(4), w.player.phase, w.player.weapon,
      w.enemies.map((e) => `${e.id}:${e.body.x.toFixed(4)},${e.body.z.toFixed(4)},${e.hp.toFixed(2)},${e.dead ? 1 : 0}`).join("|"),
      ev.map((e) => e.kind).join(","),
    ].join(";");
    h.update(line);
    if (i === 299 || i === 599 || i === 899) {
      samples.push({ i, x: +p.x.toFixed(4), z: +p.z.toFixed(4), hp: +w.player.hp.toFixed(2), enemies: w.enemies.filter((e) => !e.dead).length });
    }
  }
  const roster = w.enemies.map((e) => `${e.id}:${e.kind}:${e.body.x.toFixed(3)},${e.body.z.toFixed(3)}`).join("|");
  w.save();
  const saved = JSON.parse(store.get(SAVE_KEY) ?? "null");
  const savedKeys = saved ? Object.keys(saved).sort() : [];
  const migrated = migrateSave({ version: 2, x: 3, z: 170, hp: 80, weapon: "spear", cleared: ["foothill"], checkpoint: { x: 3, z: 170 }, playSeconds: 5 });
  delete globalThis.localStorage;
  return {
    trajectoryHash: h.digest("hex"),
    rosterHash: sha(roster),
    savedKeys,
    savedHash: sha(JSON.stringify(saved)),
    migratedHash: sha(JSON.stringify(migrated)),
    eventCounts,
    samples,
  };
}

function buildInfo() {
  const file = resolve(ROOT, "dist/mountain.html");
  if (!existsSync(file)) return null;
  const b = readFileSync(file);
  return { raw: b.length, gzip6: gzipSync(b, { level: 6 }).length, sha256: sha(b) };
}

const current = { ...runTrajectory(), build: buildInfo() };
const STABLE = ["trajectoryHash", "rosterHash"];
const SCHEMA = ["savedKeys", "savedHash", "migratedHash"];
if (process.argv.includes("--write")) {
  writeFileSync(FIXTURE, JSON.stringify(current, null, 2) + "\n", "utf8");
  console.log(JSON.stringify({ written: FIXTURE, trajectoryHash: current.trajectoryHash, rosterHash: current.rosterHash, savedHash: current.savedHash, migratedHash: current.migratedHash }, null, 1));
  process.exit(0);
}
if (!existsSync(FIXTURE)) {
  console.error("missing fixture: " + FIXTURE + " (run --write before changing gameplay)");
  process.exit(2);
}
const expected = JSON.parse(readFileSync(FIXTURE, "utf8"));
if (process.argv.includes("--update-schema")) {
  // 只允许存档 schema 字段变化（如新增 learned:[]）；玩法轨迹/敌编组必须逐位不变，否则拒绝写入。
  const stableOk = STABLE.every((k) => JSON.stringify(current[k]) === JSON.stringify(expected[k]));
  if (!stableOk) {
    console.error(JSON.stringify({ ok: false, error: "refuse --update-schema: stable gameplay hashes changed", stable: Object.fromEntries(STABLE.map((k) => [k, JSON.stringify(current[k]) === JSON.stringify(expected[k])])) }, null, 1));
    process.exit(1);
  }
  const next = { ...expected, ...Object.fromEntries(SCHEMA.map((k) => [k, current[k]])), schemaUpdatedAt: new Date().toISOString() };
  writeFileSync(FIXTURE, JSON.stringify(next, null, 2) + "\n", "utf8");
  console.log(JSON.stringify({ ok: true, updatedSchemaOnly: SCHEMA, stableUnchanged: STABLE, savedKeys: current.savedKeys }, null, 1));
  process.exit(0);
}
const checks = {};
for (const k of [...STABLE, ...SCHEMA]) checks[k] = JSON.stringify(current[k]) === JSON.stringify(expected[k]);
const ok = Object.values(checks).every(Boolean);
const buildDrift = current.build && expected.build ? (current.build.sha256 !== expected.build.sha256 || current.build.gzip6 !== expected.build.gzip6) : true;
console.log(JSON.stringify({ ok, checks, buildDrift, build: { current: current.build, fixture: expected.build }, current: { trajectoryHash: current.trajectoryHash, rosterHash: current.rosterHash, savedKeys: current.savedKeys, savedHash: current.savedHash, migratedHash: current.migratedHash }, expected: { trajectoryHash: expected.trajectoryHash, rosterHash: expected.rosterHash, savedKeys: expected.savedKeys, savedHash: expected.savedHash, migratedHash: expected.migratedHash } }, null, 1));
process.exit(ok ? 0 : 1);
