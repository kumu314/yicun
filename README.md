# 一寸

一款电脑浏览器优先的 3D 水墨武侠动作游戏。玩家边走边打，在剑、枪、鞭、弓之间瞬切，靠距离、读招和地形打赢单挑、双敌和四敌挑战。

## v2 开工

从 [五人开发索引](docs/v2/README.md) 找到各自的工单、交付步骤与验收。共同依据是 [v2 战斗设计](docs/v2/design.md)、[共享接口](contracts/v2/README.md) 和 [场景样例](fixtures/v2/scenarios.json)。

驿站单挑支持右键拖动瞄准、左键出招、1／2 或滚轮换兵器。Q 锁定枪手，V 在同一对局切换第三人称和第一人称，Esc 暂停，R 重开。

仓库根目录用 Node.js 22.18 或更新版执行 `node scripts/check-v2.mjs`，可查文档链接和场景样例。浏览器首轮灰盒由 [#9](https://github.com/kumu314/yicun/issues/9) 维护。安装依赖用 `npm ci`，运行用 `npm run dev`。构建用 `npm run build`，双击生成的 `dist/index.html` 可离线试玩。运行 `npm test` 检查共享样例与固定回放。安装有 Chrome 的电脑可运行 `node scripts/browser-v2.mjs` 对构建执行键鼠测试，可用 `CHROME_PATH` 指定浏览器。提交约定见 [CONTRIBUTING](CONTRIBUTING.md)。

## 回合制原版

原版的 [设计](docs/一寸-设计方案-v1.4.md)、[开工单](docs/一寸-五人开工单.md) 和 [首战样例](fixtures/first-battle.json) 保留作历史参考。旧 PR 的可复用项与工单迁移见 [评审记录](docs/v2/review-and-reuse.md)。
