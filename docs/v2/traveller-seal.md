# 《一寸》左胸印章与品牌包落地

日期：2026-12-05 · 环境：Windows 10 x64 · Node 26 · Vite 6.4.6 · Babylon.js 8.26.0（`art/acceptance.html`）
对应：#30 人物模型交接之后的品牌收口；品牌源文件在 [art/brand/](../../art/brand/README.md)

## 一、结论

1. 人物模型左胸多了一枚 6 cm 朱砂印：圆角方形印面 + 阴刻「寸」，随 `spine` 骨一起蒙皮，待机、步伐、四兵器动作里与衣料零相对位移。
2. `public/assets/v2/traveller.glb` 由 **553,176** 字节增至 **563,092** 字节（+9,916）。部件 97、材质 13、关节 14、`weapon_socket_l/r` 与 8 组动作全部不变。
3. 品牌包（15 张 SVG、21 张 PNG、`preview.html`、`cloth.html`、README、DESIGN）落在 `art/brand/`，共 40 个文件 / 303,685 字节，不参与运行时打包。
4. `art/acceptance.html` 复跑通过：`#done` 为 `VERDICT_READY`，挂点距离全程 0.0356–0.0358 m，`step` 根骨水平位移 0.0000 m。读数见 `docs/v2/evidence/seal/verdict.json`，胸口感官见 `docs/v2/evidence/seal/chest.png`。

## 二、为什么做成几何而不是贴图

`art/README.md` 的硬约定是「GLB 使用材质色，贴图数量为零」。人物的所有材质都是纯色颜料块，没有 UV，也没有可贴图的图集：

- 走贴图就要新开一张 1024 级贴图、重排全部 UV，并把「零贴图」这条约定破掉；
- 走几何只多 9,916 字节，沿用现有 `cinnabar-lacquer`（#a14732）与 `unbleached-linen`（#c8b08a），且天然跟着蒙皮走。

印面因此是**贴着衣料外壳长出来的一层薄壳**，不是悬浮面片：先在夹克自身的分面壳上取点，再沿法线抬起 3.5 mm，所以衣料怎么起伏，印章就怎么起伏。

## 三、位置与尺寸

| 量 | 值 | 说明 |
|---|---|---|
| 印面边长 | 0.060 m | 即交付衣料规格的 6 cm |
| 印心高度 | `SEAL_Z = 1.100` | 胸口偏上，避开交叉绑带 |
| 绕身角度 | `SEAL_YAW = -0.50 rad` | 负角即模型坐标的左侧，绑带的对侧 |
| 印面厚度 | 0.0035 m | 从衣料外壳沿法线抬起 |
| 字口抬升 | 0.0055 m | 阴刻底与字面的高差 |
| 字面占比 | 0.74 | 与 `art/brand` 的印面稿同一比例 |

左右以模型自身坐标为准：`art/traveller_model.py` 的 `part()` 把模型点 `(right, forward, up)` 映射到 Blender 右手系，`+X` 是右手侧（`weapon_socket_r`、`hand.R` 所在侧），所以左胸是 `-X`，与 `weapon_socket_l` 同向、与交叉绑带相对。`on_chest()` 的绕身角带符号，包到左侧后切向的朝前分量反号，`wound()` 因此按 `SEAL_YAW` 的符号决定要不要反转轮廓，否则印面和字口会一起翻到背面去。

字口用两段闭合轮廓拉成扇面：`一` 化作起笔重、收笔尖的刀身，`丶` 化作血滴，`亅` 按设计稿省去。轮廓点从交付稿的 SVG 路径取，`wound()` 统一朝向后再绕重心做扇形三角化。

## 四、重建

本机无 Blender 时走离线管线（只替换人物几何，骨架与动画取基线）：

```bash
python scripts/build-traveller-offline.py \
  --base public/assets/v2/traveller-base.glb \
  --script art/traveller_model.py \
  --output public/assets/v2/traveller.glb
```

有 Blender 时 `node scripts/build-art.mjs <blender>` 同样会带上印章：`art/build_assets.py` 用 `run_path()` 直接加载 `art/traveller_model.py` 的 `build_traveller`，两条路径共用同一份几何源。

## 五、验收读数

`art/acceptance.html` 复用正式入口的 `loadArtwork / mountFigure / mountArms`，读 Babylon 世界坐标：

| 动作 | 实测范围 | socketGapR | socketGapL | handR 行程 | 判定 |
|---|---|---|---|---|---|
| `idle` | 1–61 | 0.0357 | 0.0357 | 0.0001 | ✅ |
| `step` | 1–33 | 0.0357 | 0.0357 | 0.0000（root 位移 0.0000） | ✅ |
| `sword_cut` | 1–26 | 0.0357–0.0358 | 0.0357 | 0.1739 | ✅ |
| `spear_thrust` | 1–39 | 0.0357 | 0.0356–0.0357 | 0.4603 | ✅ |
| `whip_cast` | 1–39 | 0.0357–0.0358 | 0.0357 | 0.4596 | ✅ |
| `bow_draw` | 1–44 | 0.0357–0.0358 | 0.0357 | 0.3036 | ✅ |
| `sword_parry` | 1–15 | 0.0357 | 0.0357 | 0.0151 | ✅ |
| `hit` | 1–15 | 0.0357 | 0.0357 | 0.0209 | ✅ |

加密窗 `whipUnfurl`（11–15 帧）与 `bowRelease`（17–21 帧）同样全程 0.0356–0.0357 m。与 #12 的基线读数逐项一致，说明加印章没有动到骨架、挂点或动作。

印面与衣料的间隙（在印面 6 cm 见方的范围内取 15×15 网格，逐个求「印面正面深度 − 夹克正面深度」）：**最小 1.96 mm、最大 4.11 mm**，全范围无穿模。朝向也逐面核过：印面 306 个三角形里 263 个正面朝外、32 个是内侧翻边，其余 11 个零面积；字口 54 个三角形里 52 个朝外、2 个零面积；夹克正面 87 个三角形全部朝外——三者同向，说明蒙皮后的法线不会发暗。

这条重建是在 `636f9bc` 的骨架上做的：除 `cinnabar-lacquer`（72 → 243 顶点）与 `unbleached-linen`（322 → 377 顶点）两块，其余 11 个部件的顶点与 main 逐点一致（最大偏差 0.0000 mm）。main 那份 GLB 里有 4 段没有任何 accessor 引用的 `bufferView`（4 × 704 字节），离线管线按 `traveller-base.glb` 重建时自然不带过来；所以相对 main 的净增量是 +9,916 字节，相对 `traveller-base.glb` 的完整重建则是 +12,996 字节。

## 六、遗留

- `art/preview/front.png|back.png|portrait.png` 仍是加印章之前的 Blender 渲染（本机无 Blender 5.2.5 便携版，未重跑 `build-art.mjs`）。下一次 Blender 重建会自动带上印章，届时一并换图。
- 印章在第三人称背后机位（`src/ui/camera.ts` 的 `rear`）看不到，只在转身、过场和近景里露出来；这是位置规格本身决定的，不是遮挡问题。
- 品牌包的矢量稿与印面稿的一致性靠 `art/brand/README.md` 的比例表维持，改字口时两边要一起改。
