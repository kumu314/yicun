# 山道驿站美术交接

[Blender 源工程](yicun-v2.blend) 包含角色骨架、兵器和驿站场景三个集合。模型、材质和动作均为本项目原创程序建模资产。GLB 使用材质色，贴图数量为零。

| 资源 | 主要节点 | 交接信息 |
| --- | --- | --- |
| [traveller.glb](../public/assets/v2/traveller.glb) · 138,732 字节 | `traveller_rig`、`weapon_socket_r`、`weapon_socket_l` | 14 个关节，脚底中点为角色原点。不同敌人共用骨架，用衣料颜色和兵器区分 |
| [arms.glb](../public/assets/v2/arms.glb) · 30,748 字节 | `sword`、`spear`、`whip`、`bow` | 握把处为原点，兵刃/箭道沿 +Z（#51 起四兵器齐备）。鞭＝木柄+灯黑弧形皮绳+钢梢（全长 ≈1.9 米）；弓＝竹胎弧臂+弦+缠绳（弓臂 ≈1.5 米，弦在 -Y 反侧）。游戏内鞭弓的曲线画法替换接线由后续集成批次处理 |
| [station.glb](../public/assets/v2/station.glb) · 94,020 字节 | `courtyard`、`portico-east`、`portico-west`、`low-wall`、`portico-beam`、`*-ink-batch` | 场景为米制，Y 向上，+Z 通往门廊。机位间共用模型，远景仅参与渲染 |

| 动作 | Blender 帧 | 引擎对应关系 |
| --- | --- | --- |
| `idle`、`step` | 1–61、1–33 | 待机上身与独立腿部步伐 |
| `sword_cut` | 1–26 | 1–7 起手，8–11 有效，12–25 收招 |
| `spear_thrust` | 1–39 | 1–11 起手，12–16 有效，17–38 收招 |
| `whip_cast` | 1–39 | 1–10 起手，11–15 有效，16–38 收招 |
| `bow_draw` | 1–44 | 1–18 蓄力，第 19 帧放箭，随后按规则飞行 |
| `sword_parry`、`hit` | 1–15 | 消费实际拨枪、受击事件，显示对应反馈 |

两根柱子中心为 `(-2, 3.9)` 与 `(2, 3.9)`，每根宽 0.46 米、深 0.5 米、高 2.85 米。矮墙中心为 `(-3.9, 0.6)`，宽 0.56 米、长 4.2 米、高 0.85 米。门洞中心朝 `+Z`，在 `z=3.9`。院子半宽 6.8 米，半深 6.2 米。构建启动时读取实模边界并核对 [引擎尺寸](../src/engine/yard.ts)。

在仓库根目录运行 `node scripts/build-art.mjs <blender-executable>` 可从生成源重建该资产包。导出时按材质合批，源工程保留可单独编辑的网格。离线构建会内嵌这些 GLB。
