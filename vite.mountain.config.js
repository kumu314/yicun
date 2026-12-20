import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// 山地开放世界单独打包：单文件插件要求 inlineDynamicImports，
// rollup 不允许它和多入口同时存在，所以跟驿站入口分两次构建。
export default defineConfig({
  base: "./",
  publicDir: false,
  assetsInclude: ["**/*.glb"],
  plugins: [viteSingleFile()],
  build: {
    outDir: "dist",
    // 字体子集 13 kB：内联进单文件，不额外产出 .woff2 资产。
    assetsInlineLimit: 64 * 1024,
    // 先跑主配置的构建，这里只往里补 mountain.html，不能清空。
    emptyOutDir: false,
    rollupOptions: {
      input: "mountain.html",
    },
  },
});
