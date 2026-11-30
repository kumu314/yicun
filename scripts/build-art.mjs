import { spawnSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { obstacles, yard } from "../src/engine/yard.ts";
import { classifyBlenderResult } from "./build-art-guard.mjs";

const blender = process.argv[2] || "blender";
const script = fileURLToPath(new URL("../art/build_assets.py", import.meta.url));
const check = spawnSync(blender, ["--background", "--factory-startup", "--python-exit-code", "1", "--python", script], {
  env: { ...process.env, YICUN_YARD: JSON.stringify({ yard, obstacles }) },
  stdio: "inherit",
});

// #71 复核修正：只有 Blender 正常退出（status === 0 且无 signal）才允许继续。
// 被信号终结时 status 为 null，旧写法会漏判并把中断的构建当成功、覆盖已签收的 GLB。
const verdict = classifyBlenderResult(check);
if (!verdict.ok) {
  console.error(`[build-art] Blender 构建未成功（${verdict.reason}），不覆盖任何 GLB`);
  process.exit(verdict.exitCode);
}

// #71 人物模型直通替换：YICUN_TRAVELLER_MODEL 指向 .glb 时，Blender 构建完成后
// 用该文件覆盖 traveller.glb（骨架/挂点/动作由调用方保证与基线一致，见
// docs/v2/traveller-model-handoff.md 的换模型 checklist）。
const model = process.env.YICUN_TRAVELLER_MODEL || "";
if (model.toLowerCase().endsWith(".glb")) {
  copyFileSync(model, fileURLToPath(new URL("../public/assets/v2/traveller.glb", import.meta.url)));
  console.log(`[build-art] traveller.glb replaced with ${model}`);
}
