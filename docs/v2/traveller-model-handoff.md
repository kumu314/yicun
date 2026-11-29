# 行者人物模型 · 给 D 的交付包

## 范围

本包只替换 `public/assets/v2/traveller.glb` 的人物几何与材质色，供 #12 的持械动作、挂点和动作帧复核继续使用。武器、场景、动画制作与 Blender 源工程的最终合入仍由 D 完成。

基线来自 `main@d6892c8` 的 `traveller.glb`，保留 14 根骨骼、`weapon_socket_l/r`、8 组动作和 Babylon `mountFigure()` 所依赖的节点结构。人物以 `art/traveller_model.py` 的程序化几何生成，含交领上衣、开襟下摆、腰带飘带、绑腿、眉眼、束发和发簪；模型、材质和预览均为本项目自制，无第三方贴图或模型资产。

## 文件

- `public/assets/v2/traveller.glb`：可直接替换仓库同名文件的新人物 GLB，550,096 字节。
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
