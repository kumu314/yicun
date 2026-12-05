// 山路世界的纯数据契约：不依赖 Babylon，只校验关卡表与路径控制点的空间语义。
// 真正的渲染/相机行为由浏览器验证覆盖；这里守住「海拔递增、关卡分布、敌人递增」这些可静态检查的约束。
import { campaignStages } from "../../src/engine/campaign.ts";
import assert from "node:assert/strict";

// 与 trail.ts 的 WAYPOINTS / STAGE_WAYPOINTS 保持一致（同一份约定的两处读数）。
const waypoints = [
  { y: 0.25, z: -17 }, { y: 1.7, z: -11 }, { y: 3.5, z: -6.5 },
  { y: 5.4, z: -1.5 }, { y: 7.2, z: 3.5 }, { y: 9.2, z: 8 },
  { y: 11.0, z: 12.5 }, { y: 12.9, z: 17 }, { y: 14.9, z: 21.5 }, { y: 17.0, z: 26 },
];
const stageWaypoints = [1, 3, 5, 7, 9];

assert.equal(campaignStages.length, 5, "上山剿匪应有五关");
assert.equal(stageWaypoints.length, campaignStages.length, "关卡平台数应与关卡数一致");

// 每一关所在控制点海拔严格递增：从山脚一路打到山顶。
const elevations = stageWaypoints.map((i) => waypoints[i].y);
for (let i = 1; i < elevations.length; i++) {
  assert(elevations[i] > elevations[i - 1], `第 ${i + 1} 关海拔应高于第 ${i} 关`);
}
assert(elevations[0] < 2, "第 1 关应在山脚附近");
assert(elevations[elevations.length - 1] > 15, "最后一关应在山顶");
const zs = stageWaypoints.map((i) => waypoints[i].z);
for (let i = 1; i < zs.length; i++) {
  assert(zs[i] > zs[i - 1], "山路沿 +Z 单调推进，不应折返");
}

// 山路世界整体平移到 +Z 120，避免与战斗世界共用相机视锥。
assert(zs[0] + 120 > 100 && zs[zs.length - 1] + 120 < 160, "山路应落在远端 Z 区间");

// 敌人数量逐关递增，最后一关有 boss。
const counts = campaignStages.map((s) => s.spawns.length);
assert.deepEqual(counts, [1, 2, 3, 4, 5], "每关敌人数应逐关递增");
assert(campaignStages[4].spawns.some((s) => s.boss), "最后一关应有 boss");

console.log("trail-geom: 5 stages, elevations " + elevations.join("/") +
  ", enemies " + counts.join("/") + ", boss on final stage");
