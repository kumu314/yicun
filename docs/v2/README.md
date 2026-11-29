# 《一寸》v2 开工索引

《一寸》是一款电脑浏览器优先的 3D 水墨武侠动作游戏。玩家自由携带一到四种兵器，在连续走位时瞄准、出招和换兵器。先打通驿站单挑，再开放双敌与四敌无伤挑战。

## 从这里开始

1. 阅读 [v2 战斗设计](design.md) 和 [共享接口](../../contracts/v2/README.md)。
2. 打开自己的 GitHub Issue。基于最新的 `origin/main` 建模块分支，先用[场景样例](../../fixtures/v2/scenarios.json)独立开发。接口需要改动时先在 [E 的集成工单](https://github.com/kumu314/yicun/issues/9)给出失败复现。
3. 提 PR 时贴真实运行步骤、实际读数和剩余缺口。首轮以灰盒验收，人物美术与其他模块可并行。

| 角色 | 开工文档 | GitHub 工单 |
|---|---|---|
| A · `mj-jia` | [战斗模拟、移动碰撞与兵器](A-combat.md) | [#10](https://github.com/kumu314/yicun/issues/10) |
| B · `2296033235` | [输入、镜头与战斗界面](B-controls.md) | [#11](https://github.com/kumu314/yicun/issues/11) |
| C · `54188864` | [敌人、群战与本地复盘](C-encounters.md) | [#13](https://github.com/kumu314/yicun/issues/13) |
| D · `lishuyi6899528-stack` | [角色、骨骼动画与水墨资产](D-art.md) | [#12](https://github.com/kumu314/yicun/issues/12) |
| E · `kumu314` | [接口、集成、试玩与发布](E-integration.md) | [#9](https://github.com/kumu314/yicun/issues/9) |

## 当前状态（2026-11-29）

首轮五单（#10 / #12 / #13 / #15 与 #11 的键鼠部分）的交付都已合入并验收关闭，只剩 #11 的操作记录待补。二轮把"能跑"推到"能玩"：

| 批次 | 内容 | 主要提交 |
| --- | --- | --- |
| 引擎与 AI | 显式难度层、枪手开局工厂、难度护栏 | `9fca0c2a`、`b46221f0`、`9f56889a` |
| 数值 | 玩家直刺 34 → 52，与敌人枪刺同档 | `557799f3` |
| 资产 | 人物 138 KB → 550 KB（14 关节、8 动作）；兵器 9 KB → 30.7 KB（剑枪鞭弓四件） | `c275e7f8`、`9834aeab` |
| 集成 | 灰盒时序断言改为等结果、difficulty / spear-openings 接入 `npm test` | `8f953894`、`a6aa03ac` |

当前 `main` 的能力边界：

- `npm test` 覆盖引擎回放、群战回放、工厂零差值、难度档、枪手开局、触控逻辑；三条无伤路线在直刺 52 后分别结束于 272 / 319 / 624 步，仍零受伤。
- `npm run build` 产出单文件 `dist/index.html`（3.13 MB，gzip 768 KB），GLB 内联，`scripts/browser-v2.mjs` 默认就按 `file://` + offline 跑它。
- **已知偏差**：直刺 52 之后，5 开场 × 2 起手的枪战站桩全部获胜（原先 10/10 落败 @72）。"必须走位"这条设计基线暂时不成立，由 #68 处理。

## 下一轮（按负责人）

| 工单 | 负责人 | 待办 | 依赖 |
|---|---|---|---|
| [#68](https://github.com/kumu314/yicun/issues/68) 站桩可赢的节奏补救 | `mj-jia` | 三套方案（敌人提前出手 / 静止减伤 / 命中硬直）对照，选一套落地 | 无 |
| [#69](https://github.com/kumu314/yicun/issues/69) 镜头收口 | `2296033235` | 跟随↔避障过渡、双敌侧后方提示、竖横屏 HUD；收 #21/#26 | 无 |
| [#70](https://github.com/kumu314/yicun/issues/70) 难度曲线校准 | `54188864` | intro/standard 的胜负、时长、出手次数表，脚本一键重出 | 无 |
| [#71](https://github.com/kumu314/yicun/issues/71) 资产构建自检 | `lishuyi6899528-stack` | Blender 复验重建字节一致；人物入口参数化 + 换模型 checklist | 无 |
| [#72](https://github.com/kumu314/yicun/issues/72) 发布包自包含 | `kumu314` | `dist/index.html` 离线双击回归 | 无 |
| [#49](https://github.com/kumu314/yicun/issues/49) 触控收编 | `2296033235` | 竖横屏 HUD/镜头适配 + 触控自动化回归进 `npm test` | #69 的 HUD 结论 |
| [#23](https://github.com/kumu314/yicun/issues/23) 剑枪上手验收 | `kumu314` | 四兵器上手与战斗反馈的正式验收 | #71 |
| [#55](https://github.com/kumu314/yicun/issues/55) 试玩采集工具链 | `kumu314` | 自动填充 playtest 记录模板 | 试玩开始后 |
| [#9](https://github.com/kumu314/yicun/issues/9) 首轮验收记录 | `kumu314` | 汇总本轮读数与遗留 | 本轮收口 |

#54（敌人换兵器）结论是暂缓，不进本轮。

检查本套文档和场景样例，在仓库根目录运行 `node scripts/check-v2.mjs`。v2 浏览器入口由 E 的集成工单交付。 [v1 与 v2 的移交记录](review-and-reuse.md)
