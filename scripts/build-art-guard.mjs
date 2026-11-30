// #71 复核修正（E 2026-11-30）：Blender 构建结果判定，单独成模块便于回归测试。
//
// 背景：`spawnSync` 在子进程**被信号终结**时 `status === null`（`signal` 有值）。
// 旧写法 `if (check.status) process.exitCode = ...` 对 null 不成立，
// 后续 `!check.status` 又为真，会让中断的构建继续走 GLB 覆盖分支——
// 等于把「半途被杀」报告成成功并覆盖已签收的人物资产。
export function classifyBlenderResult(check) {
  if (check.error) throw check.error;
  if (check.signal != null) {
    return { ok: false, exitCode: 1, reason: `signal ${check.signal}` };
  }
  if (check.status !== 0) {
    return {
      ok: false,
      exitCode: typeof check.status === "number" ? check.status : 1,
      reason: `exit ${check.status}`,
    };
  }
  return { ok: true, exitCode: 0, reason: "exit 0" };
}
