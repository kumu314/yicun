import { spawnSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { obstacles, yard } from "../src/engine/yard.ts";

const blender = process.argv[2] || "blender";
const script = fileURLToPath(new URL("../art/build_assets.py", import.meta.url));
const check = spawnSync(blender, ["--background", "--factory-startup", "--python-exit-code", "1", "--python", script], {
  env: { ...process.env, YICUN_YARD: JSON.stringify({ yard, obstacles }) },
  stdio: "inherit",
});
if (check.error) throw check.error;
if (check.status) process.exitCode = check.status;

// #71 人物模型直通替换：YICUN_TRAVELLER_MODEL 指向 .glb 时，Blender 构建完成后
// 用该文件覆盖 traveller.glb（骨架/挂点/动作由调用方保证与基线一致，见
// docs/v2/traveller-model-handoff.md 的换模型 checklist）。
const model = process.env.YICUN_TRAVELLER_MODEL || "";
if (!check.status && model.toLowerCase().endsWith(".glb")) {
  copyFileSync(model, fileURLToPath(new URL("../public/assets/v2/traveller.glb", import.meta.url)));
  console.log(`[build-art] traveller.glb replaced with ${model}`);
}
