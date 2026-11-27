import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

export default defineConfig({
  base: "./",
  // The GLBs are imported by the game so the offline build is still one file.
  publicDir: false,
  assetsInclude: ["**/*.glb"],
  plugins: [viteSingleFile()],
});
