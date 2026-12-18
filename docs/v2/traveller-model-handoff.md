# 行者人物模型 · 给 D 的交付包

## 范围

本包只替换 `public/assets/v2/traveller.glb` 的人物几何与材质色，供 #12 的持械动作、挂点和动作帧复核继续使用。武器、场景、动画制作与 Blender 源工程的最终合入仍由 D 完成。

基线来自 `main@d6892c8` 的 `traveller.glb`，保留 14 根骨骼、`weapon_socket_l/r`、8 组动作和 Babylon `mountFigure()` 所依赖的节点结构。人物以 `art/traveller_model.py` 的程序化几何生成，含交领上衣、开襟下摆、腰带飘带、绑腿、眉眼、束发和发簪；模型、材质和预览均为本项目自制，无第三方贴图或模型资产。

## 文件

- `public/assets/v2/traveller.glb`：可直接替换仓库同名文件的新人物 GLB，550,096 字节（山地开放世界一轮建模优化后为 601,984 字节，见 `docs/v2/mountain-proto.md`「人物建模」）。
- `public/assets/v2/traveller-base.glb`：离线复现所需的骨架 / 挂点 / 动作基线。
- `art/traveller_model.py`：人物几何源。
- `art/build_assets.py`：Blender 版全资产构建源。人物源通过 `build_traveller()` 接入，`YICUN_CHARACTER_ONLY=1` 时只导出人物。
- `scripts/build-traveller-offline.py`：本机没有 Blender 时，从基线 GLB 与人物源重建最终 GLB。
- `preview/front.png`、`preview/back.png`、`preview/portrait.png`：正面、背面、半身渲染。
- `preview-verification.json`：Babylon 运行时读数。

## 复现

仓库根目录，有 Blender：

```sh
node scripts/build-art.mjs <blender-executable>
```

仓库根目录，没有 Blender：

```sh
python scripts/build-traveller-offline.py \
  --base public/assets/v2/traveller-base.glb \
  --script art/traveller_model.py \
  --output public/assets/v2/traveller.glb
```

正式 Blender 构建会另外写出 `art/traveller.blend`。离线路径不会写 `.blend`，只生成与浏览器接入契约相同的 GLB；D 在自己的 Blender 环境运行正式构建即可获得可编辑源工程。

## 验收读数

- 14 根骨骼：`root` `hips` `spine` `head` `upper/fore/hand.L/R` `thigh/shin.L/R`。
- 8 组动作：`idle` `step` `spear_thrust` `sword_cut` `sword_parry` `whip_cast` `bow_draw` `hit`，逐组调用 `mountFigure().animate()` 均返回。
- 挂点：`weapon_socket_l` 与 `weapon_socket_r`。
- GLB 材质 13 个，网格 14 个按材质合批；贴图 0 张，使用纯色 PBR 材质。
- Babylon 预览页面 0 errors，三视角渲染见 `preview/`。
- 角色站立高度约 1.68 米，原点在双脚之间，沿用基线导出变换。

## 未覆盖

本包不替 D 做逐帧动作视觉验收、剑枪挂点武器脱手检查、滑步检查或场景建模。Blender 可编辑 `.blend` 文件需在安装 Blender 的环境执行 `node scripts/build-art.mjs <blender-executable>` 后生成。

## 换模型 checklist（#71）

替换人物模型（E 后续出新模型时）只动一个入口，两种方式：

- **几何源替换**：`YICUN_TRAVELLER_MODEL=art/<新模型>.py node scripts/build-art.mjs <blender>`——新 `.py` 必须导出同签名的 `build_traveller(body_art, rig, mesh, skin, pigment, coat, fold, ink, cloth, cinnabar)`，参考占位样例 `art/traveller_placeholder.py`；
- **GLB 直通**：`YICUN_TRAVELLER_MODEL=<路径>/<新模型>.glb node scripts/build-art.mjs <blender>`——Blender 构建其余资产后，用该 GLB 覆盖 `public/assets/v2/traveller.glb`。

替换前后逐项核对（任一不符浏览器接入会挂）：

1. **骨骼名**：`root` `hips` `spine` `head` `upper/fore/hand.L/R` `thigh/shin.L/R` 共 14 根，层级与基线一致（骨架由 `build_assets.py` 主体创建，几何源只提供网格）。
2. **挂点**：`weapon_socket_l` / `weapon_socket_r` 挂 `hand.L` / `hand.R` 骨，位置约 `(±0.29, -0.255, 1.037)`、随骨动画跟随（`mountFigure().socket` 即右手挂点）。
3. **动作名**：`idle` `step` `spear_thrust` `sword_cut` `sword_parry` `whip_cast` `bow_draw` `hit`，帧段见 `art/README.md` 动作表；NLA 轨道导出（`export_animation_mode="NLA_TRACKS"`）。
4. **缩放与原点**：世界单位米；原点在双脚之间；站立高度 ≈1.68 米（±0.1）；Y 向上、+Z 向前（Blender 内面向 -Y）。
5. **导出参数**：按材质合批、纯色 PBR 材质、贴图 0 张、`export_yup=true`、`export_apply=false`。
6. **回归**：`npm run build` 后 `CHROME_PATH=<chromium> node scripts/browser-v2.mjs` 至少决斗路线跑完（占位方块人已验证全绿）；`art/acceptance.html` 复跑挂点/滑步读数（`window.__VERDICT`）。

构建产物基线（2026-11-29 复验，#71）：`arms.glb` sha256 `a94850551e2a1e68…` 与仓库**字节一致**；`traveller.glb` 两条管线并存——仓库现行文件来自 `build-traveller-offline.py`（含 `unused-*` 占位节点），Blender 直出管线（`build-art.mjs`）同源同结构但 generator 字符串随 Blender 版本（5.2.42 vs 5.3.43）不同，字节级比对以「同管线」为前提。
