import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { obstacles, yard } from "../src/engine/yard.ts";

const blender = process.argv[2] || "blender";
const script = fileURLToPath(new URL("../art/build_assets.py", import.meta.url));
const check = spawnSync(blender, ["--background", "--factory-startup", "--python-exit-code", "1", "--python", script], {
  env: { ...process.env, YICUN_YARD: JSON.stringify({ yard, obstacles }) },
  stdio: "inherit",
});
if (check.error) throw check.error;
process.exitCode = check.status ?? 1;
