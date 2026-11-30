// #71 复核修正回归：Blender 构建结果判定（含信号中断时 status === null 的情形）。
import assert from "node:assert/strict";
import { classifyBlenderResult } from "../../scripts/build-art-guard.mjs";

// 1. 正常退出：允许后续覆盖
assert.deepEqual(classifyBlenderResult({ status: 0, signal: null }), {
  ok: true,
  exitCode: 0,
  reason: "exit 0",
});

// 2. 非零退出：不覆盖，退出码原样透传
const failed = classifyBlenderResult({ status: 3, signal: null });
assert.equal(failed.ok, false);
assert.equal(failed.exitCode, 3);

// 3. 信号中断（status 为 null）：不得当成成功，不得覆盖
const signalled = classifyBlenderResult({ status: null, signal: "SIGTERM" });
assert.equal(signalled.ok, false);
assert.equal(signalled.exitCode, 1);

// 4. Windows 强杀：signal 有值、status 也可能带值，一律判失败
const killed = classifyBlenderResult({ status: null, signal: "SIGKILL" });
assert.equal(killed.ok, false);

// 5. 起不来（spawn 失败）：直接抛出，交给调用方
assert.throws(() => classifyBlenderResult({ error: new Error("ENOENT") }), /ENOENT/);

console.log("build-art guard: 5 cases PASS (exit 0 / exit 3 / SIGTERM null / SIGKILL / spawn error)");
