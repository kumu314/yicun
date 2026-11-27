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

## 首轮状态（2026-11-27，`main` 9a04fc6）

首轮五条工单已合入并关闭：#10 A 的引擎、#11 B 的输入与镜头、#13 C 的敌人与复盘、#12 D 的骨架动作、#15 D 的驿站场景。合入顺序是 #17 → #19 → #20 → #22 → #25，其中 #20 与 #22 因建于 A 首版引擎之上，在 `sim.ts` 解过冲突，解决方式见各自 PR 评论。

当前 `main` 的能力边界：

- `npm test` 覆盖引擎回放 16 条（A）与群战回放 3 条（双敌 348 步、四敌剑枪 360 步、四敌弓鞭 625 步，均零受伤）。
- `npm run build` 产出单文件 `dist/index.html`，GLB 内联，可离线双击。
- `node scripts/browser-v2.mjs` 是键鼠回归入口，CI 的 `graybox` job 跑同一套。

## 下一轮

| 工单 | 状态 | 阻塞点 |
|---|---|---|
| [#9](https://github.com/kumu314/yicun/issues/9) 接口与首轮验收 | 交付已落盘，待补一份正式验收记录 | 无 |
| [#21](https://github.com/kumu314/yicun/issues/21) 双敌高位视角与侧后提示 | 代码随 #22 接入并通过浏览器回归 | 缺一段绕柱切视角的实录 |
| [#23](https://github.com/kumu314/yicun/issues/23) 剑枪上手与反馈 | 依赖 #24 | #24 未合入 |
| [#26](https://github.com/kumu314/yicun/issues/26) 镜头舒适性 | 依赖 #27 | #27 堆叠在 #24 上 |

**#24 / #27 的阻塞**：两者把 `combatEngine` 重构成 `createCombatEngine` 工厂（可注入规则，服务入门与训练模式），且都从 #20 的原线分叉，未含 A 的 `4305c9b`/`bba9b90` 修正与 #22 的实飞箭矢。当前与 `main` 合并在 8 个文件上有 27 处冲突，其中 `src/engine/sim.ts` 是整文件缩进级重写。需要以 `main` 为基重做这次重构，而不是靠自动合并。

检查本套文档和场景样例，在仓库根目录运行 `node scripts/check-v2.mjs`。v2 浏览器入口由 E 的集成工单交付。 [v1 与 v2 的移交记录](review-and-reuse.md)
