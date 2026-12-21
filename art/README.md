# 山道驿站美术交接

[Blender 源工程](yicun-v2.blend) 包含角色骨架、兵器和驿站场景三个集合。模型、材质和动作均为本项目原创程序建模资产。GLB 使用材质色，贴图数量为零。

## 行者人物模型交付

`codex/traveller-character-model` 分支只替换 `public/assets/v2/traveller.glb` 的人物几何与材质色。基线仍来自 `main@d6892c8`，14 根骨骼、`weapon_socket_l/r` 和 8 组动作保持兼容。人物几何源为 [traveller_model.py](traveller_model.py)，本机无 Blender 时可用 `python scripts/build-traveller-offline.py --base public/assets/v2/traveller-base.glb --script art/traveller_model.py --output public/assets/v2/traveller.glb` 重建。山地开放世界三轮人物建模优化后，当前 GLB 含 106 个部件、16 个 PBR 材质：交领上衣、收窄肩袖、护腕、朱砂腰带与飘带、分层开襟下摆（褶皱起伏与暗色包边）、带绑腿/鞋头/鞋跟的布靴，收窄下颌与鼻尖/眼线/唇形，抹额与顶髻发簪，后腰竹信筒与左胯皮囊，掌骨/指节棱与拇指根肉垫、后脑覆发到后颈；离线重建保留 `use_smooth=False` 的硬边（布带、鞋底、包边）并按 `(顶点, 法线)` 去重。`art/preview/` 三张预览仍是首轮交付图；最新游戏内六机位与四兵器特写见 `scripts/mountain-character.mjs` 与 `D:/opencode_temp/shots/char-*.png`、`weapon-*.png`。

| 资源 | 主要节点 | 交接信息 |
| --- | --- | --- |
| [traveller.glb](../public/assets/v2/traveller.glb) · 801,912 字节 | `traveller_rig`、`weapon_socket_r`、`weapon_socket_l` | 14 个关节，脚底中点为角色原点。不同敌人共用骨架，用衣料颜色和兵器区分 |
| [traveller-base.glb](../public/assets/v2/traveller-base.glb) · 138,732 字节 | `traveller_rig`、原 8 组动作 | 离线重建的骨架与动画基线，未用于浏览器运行 |
| [arms.glb](../public/assets/v2/arms.glb) · 88,420 字节 | `sword`、`spear`、`bow`、`whip` | 握把处为原点，兵刃沿 +Z；四兵器均由 `scripts/build-arms-offline.py`（离线 numpy，48 部件 / 10 材质）生成，剑/枪/弓/鞭都从此件挂接 |
| [station.glb](../public/assets/v2/station.glb) · 94,020 字节 | `courtyard`、`portico-east`、`portico-west`、`low-wall`、`portico-beam`、`*-ink-batch` | 场景为米制，Y 向上，+Z 通往门廊。机位间共用模型，远景仅参与渲染 |

三张预览位于 `art/preview/`：`front.png` 正面、`back.png` 背面、`portrait.png` 半身（首轮交付图）。`art/preview-verification.json` 记录 Babylon 运行时读数，含 0 page errors、14 根骨骼、左右挂点和 8 组动作调用。最新六机位由 `MOUNTAIN_HEADED=1 node scripts/mountain-character.mjs` 复跑，报告 `D:/opencode_temp/shots/mountain-character-report.json`。人物与预览均为本项目自制程序建模资产，无第三方贴图或模型。

| 动作 | Blender 帧 | 引擎对应关系 |
| --- | --- | --- |
| `idle`、`step` | 1–61、1–33 | 待机上身与独立腿部步伐 |
| `sword_cut` | 1–26 | 1–7 起手，8–11 有效，12–25 收招 |
| `spear_thrust` | 1–39 | 1–11 起手，12–16 有效，17–38 收招 |
| `whip_cast` | 1–39 | 1–10 起手，11–15 有效，16–38 收招 |
| `bow_draw` | 1–44 | 1–18 蓄力，第 19 帧放箭，随后按规则飞行 |
| `sword_parry`、`hit` | 1–15 | 消费实际拨枪、受击事件，显示对应反馈 |

两根柱子中心为 `(-2, 3.9)` 与 `(2, 3.9)`，每根宽 0.46 米、深 0.5 米、高 2.85 米。矮墙中心为 `(-3.9, 0.6)`，宽 0.56 米、长 4.2 米、高 0.85 米。门洞中心朝 `+Z`，在 `z=3.9`。院子半宽 6.8 米，半深 6.2 米。构建启动时读取实模边界并核对 [引擎尺寸](../src/engine/yard.ts)。#79 把引擎两翼放宽到 ±9 米（18 × 12.4 米）：在重导 `station.glb` 之前，渲染层按碰撞边界拉伸院子地台，柱、矮墙、门廊不动；重导时以 `src/engine/yard.ts` 为准，拉伸会自动退化为 1 倍。

在仓库根目录运行 `node scripts/build-art.mjs <blender-executable>` 可从生成源重建该资产包，并写出可编辑的 `art/traveller.blend`。导出时按材质合批，源工程保留可单独编辑的网格。离线构建会内嵌这些 GLB。

本分支不替 D 做逐帧动作视觉验收、剑枪挂点武器脱手检查、滑步检查或场景建模；这些仍在 #12 / #15 由负责人完成。
