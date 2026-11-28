import assert from "node:assert/strict";
import { stickToMove, composeMove } from "../../src/ui/touch-math.ts";

// ── 摇杆向量换算 ──
// 上推 (-dy) → 游戏 +z（前）
assert.deepEqual(stickToMove(0, -46, 46), { x: 0, z: 1 });
// 右推 → +x
assert.deepEqual(stickToMove(46, 0, 46), { x: 1, z: 0 });
// 左下对角 → -x / -z，归一化到长度 1
const leftdown = stickToMove(-46, 46, 46);
assert.ok(Math.abs(leftdown.x + 0.70710678) < 1e-6 && Math.abs(leftdown.z + 0.70710678) < 1e-6);
// 超出半径被归一化到长度 1
const far = stickToMove(200, 200, 46);
assert.ok(Math.abs(Math.hypot(far.x, far.z) - 1) < 1e-9, "超范围摇杆应归一到长度 1");
assert.ok(far.x > 0 && far.z < 0, "右下应为 +x/-z");
// 半径内保持比例（长度 < 1）
const near = stickToMove(23, 0, 46);
assert.deepEqual(near, { x: 0.5, z: 0 });
// 非法半径/零向量安全
assert.deepEqual(stickToMove(0, 0, 0), { x: 0, z: 0 });
assert.deepEqual(stickToMove(0, 0, 46), { x: 0, z: 0 });

// ── 移动叠加 + 镜头旋转 ──
// 桌面：无虚拟输入时，必须与旧公式逐字一致（纯键盘 W）
const desktop = composeMove(0, 1, 0, 0, 0);
assert.deepEqual(desktop, { x: 0, z: 1 });
// 桌面：斜向 W+D 归一到长度 1
const diag = composeMove(1, 1, 0, 0, 0);
assert.ok(Math.abs(Math.hypot(diag.x, diag.z) - 1) < 1e-9);
// 纯摇杆：等价于相同方向的键盘输入
const stickOnly = composeMove(0, 0, 1, 0, 0);
assert.deepEqual(stickOnly, { x: 1, z: 0 });
// 叠加：键盘 + 摇杆同向，仍归一到长度 1，不超速
const combined = composeMove(1, 0, 1, 0, 0);
assert.ok(Math.abs(Math.hypot(combined.x, combined.z) - 1) < 1e-9);
// 抵消：键盘右 + 摇杆左 = 静止
const cancel = composeMove(1, 0, -1, 0, 0);
assert.ok(Math.abs(cancel.x) < 1e-9 && Math.abs(cancel.z) < 1e-9);
// 镜头旋转 90°：本地 +z（前）在 yaw=π/2 下映射到 +x
const rotated = composeMove(0, 1, 0, 0, Math.PI / 2);
assert.ok(Math.abs(rotated.x - 1) < 1e-9, "旋转后 x 应为 1");
assert.ok(Math.abs(rotated.z) < 1e-9, "旋转后 z 应为 0");
// 长度上界：任何输入组合都不超过 1
for (const [kx, kz, vx, vz] of [[1,1,1,1], [1,-1,-1,1], [0,0,1,1], [1,0,-1,-1]]) {
  const m = composeMove(kx, kz, vx, vz, 0.7);
  assert.ok(Math.hypot(m.x, m.z) <= 1.000001, "移动向量长度必须 ≤ 1");
}

console.log("touch: stick vector + compose + normalization + rotation — all checks PASS");
