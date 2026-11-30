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

## 当前状态（2026-11-30）

首轮五单（#10 / #12 / #13 / #15 与 #11 的键鼠部分）的交付都已合入并验收关闭，只剩 #11 的操作记录待补。二轮把"能跑"推到"能玩"：

| 批次 | 内容 | 主要提交 |
| --- | --- | --- |
| 引擎与 AI | 显式难度层、枪手开局工厂、难度护栏 | `9fca0c2a`、`b46221f0`、`9f56889a` |
| 数值 | 玩家直刺 34 → 52，与敌人枪刺同档 | `557799f3` |
| 资产 | 人物 138 KB → 550 KB（14 关节、8 动作）；兵器 9 KB → 30.7 KB（剑枪鞭弓四件） | `c275e7f8`、`9834aeab` |
| 集成 | 灰盒时序断言改为等结果、difficulty / spear-openings 接入 `npm test` | `8f953894`、`a6aa03ac` |

当前 `main` 的能力边界：

- `npm test` 覆盖引擎回放、群战回放、工厂零差值、难度四档（4×3 矩阵 + 变异测试）、枪手开局、触控逻辑；三条无伤路线在直刺 52 后分别结束于 272 / 319 / 624 步，仍零受伤。
- `npm run build` 产出单文件 `dist/index.html`，GLB 内联，`scripts/browser-v2.mjs` 默认就按 `file://` + offline 跑它。
- 难度正式分四档（入门/简单/标准/难，intro/standard/guarded/origin），由 `difficulty.ts` 统一驱动；#77 合入。
- 手机试玩整改已合入（#78）：tick 率 60→30、自动索敌、四兵器可拨、弓射程扇形、闪避冷却可注入、竖横屏触控布局；`?d=` 可覆盖默认档。
- **已知偏差**：场地偏小（yard 约 13.6×12.4 米）、敌人动作单调（最难档一打四仍能站桩赢）、UI 偏工具感、竖屏正式设计——分别由 #79 / #83 / #84 / #49 处理。
- 难度曲线校准（#70）已交付：四档 × 遭遇的胜负/时长/出手次数表由 `test/ai/difficulty-report.mjs` 一键出表；结论是最难档一打四仍可赢，纯数值调档到头，体验瓶颈转向**动作多元**与**UI 质感**。

## 下一轮（按负责人）

上一轮已完成：#68 难度分级（四档随 #77 合入）、#72 发布包自包含（#73 合入）、#78 手机试玩整改、#70 难度曲线校准（#80/#81 合入）、#86 触控自动化回归（PR #88）。

**用户 2026-11-30 定调**：难度数值已够，重点是「动作更多元、更优化」与「UI 更高端、专业、美观」——本轮由此转向体验与质感。

| 工单 | 负责人 | 待办 | 依赖 |
|---|---|---|---|
| [#83](https://github.com/kumu314/yicun/issues/83) 群战战术性升级 | `54188864` | 敌人动作多元化（佯攻/格挡反击/夹击）+ 一打四挑战性重建，站桩必败走位可胜 | #79 场地 |
| [#84](https://github.com/kumu314/yicun/issues/84) 战斗界面质感升级 | `2296033235` | 统一视觉 token、精修准备/HUD/结算三界面、水墨立意、竖横屏一致 | #69/#49 |
| [#79](https://github.com/kumu314/yicun/issues/79) 场地与走位空间 | `mj-jia` | 场地放大评估（2–3 个尺寸候选）+ 4 条无伤回放基线迁移方案 | 无 |
| [#69](https://github.com/kumu314/yicun/issues/69) 镜头收口 | `2296033235` | 跟随↔避障过渡、双敌侧后方提示、竖横屏 HUD；收 #21/#26 | 无 |
| [#71](https://github.com/kumu314/yicun/issues/71) 资产构建自检 | `lishuyi6899528-stack` | Blender 复验重建字节一致；人物入口参数化 + 换模型 checklist | 无（PR #76 待合） |
| [#75](https://github.com/kumu314/yicun/issues/75) 真机性能基线 | `lishuyi6899528-stack` | 首帧、帧时间与四兵器渲染（手机 + 桌面 GPU） | #71 合入后 |
| [#49](https://github.com/kumu314/yicun/issues/49) 触控收编 | `2296033235` | 竖横屏 HUD/镜头适配 + 触控热区/布局正式化（自动化回归已拆到 #86） | #69 的 HUD 结论 |
| ~~[#86](https://github.com/kumu314/yicun/issues/86) 触控自动化回归~~ 已完成 | `kumu314` | 触控交互自动化回归（PR #88）：`scripts/browser-touch.mjs`，挂载时机/摇杆/副键连段/竖屏热区，纳入 CI graybox | 无 |
| [#23](https://github.com/kumu314/yicun/issues/23) 剑枪上手验收 | `kumu314` | 四兵器上手与战斗反馈的正式验收 | #71 |
| [#55](https://github.com/kumu314/yicun/issues/55) 试玩采集工具链 | `kumu314` | 自动填充 playtest 记录模板 | 试玩开始后 |
| [#9](https://github.com/kumu314/yicun/issues/9) 首轮验收记录 | `kumu314` | 汇总本轮读数与遗留 | 本轮收口 |

#54（敌人换兵器）结论是暂缓，不进本轮。

检查本套文档和场景样例，在仓库根目录运行 `node scripts/check-v2.mjs`。v2 浏览器入口由 E 的集成工单交付。 [v1 与 v2 的移交记录](review-and-reuse.md)
