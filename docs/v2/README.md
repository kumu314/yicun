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

检查本套文档和场景样例，在仓库根目录运行 `node scripts/check-v2.mjs`。v2 浏览器入口由 E 的集成工单交付。 [v1 与 v2 的移交记录](review-and-reuse.md)
