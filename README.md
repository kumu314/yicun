# 一寸

一款电脑浏览器优先的 3D 水墨武侠动作游戏。玩家边走边打，在剑、枪、鞭、弓之间瞬切，靠距离、读招和地形打赢单挑、双敌和四敌挑战。

## v2 开工

从 [五人开发索引](docs/v2/README.md) 找到各自的工单、交付步骤与验收。共同依据是 [v2 战斗设计](docs/v2/design.md)、[共享接口](contracts/v2/README.md) 和 [场景样例](fixtures/v2/scenarios.json)。

入场前可选驿站单挑、刀弓双敌或四敌试炼，携带一到四把兵器。右键拖动瞄准、左键出招，数字键或滚轮换兵器。Q 锁定对手，V 在同一对局切镜头，Esc 暂停，R 重开。双敌和四敌另有高位俯视。

右上角可选固定全景。机位固定，鼠标指向地面瞄准，WASD 沿画面方向走。再点一次按钮或在对局中按 V，可回到之前的视角。

手机竖屏和横屏都可试玩。用左侧摇杆移动，触碰场景拖动瞄准，右侧按钮出招、换兵器或闪步。

[双敌与四敌的固定输入](fixtures/v2/encounters.json)随构建一起打包。给试玩地址加 `#replay=pair-spear`、`#replay=four-sword-spear` 或 `#replay=four-bow-whip`，即可播放相应的无伤回放。`npm test` 验证回放终态与结算事件。

角色、兵器和驿站 GLB 内嵌在单文件构建中。美术源工程记录了动作帧、武器挂点和柱墙尺寸。 [美术交接](art/README.md)

仓库根目录用 Node.js 22.18 或更新版执行 `node scripts/check-v2.mjs`，可查文档链接和场景样例。浏览器首轮灰盒由 [#9](https://github.com/kumu314/yicun/issues/9) 维护。安装依赖用 `npm ci`，运行用 `npm run dev`。构建用 `npm run build`，双击生成的 `dist/index.html` 可离线试玩。

`npm test` 运行逻辑测试、构建并在 Chromium 中验证竖横屏触控。可用 `npx playwright-core install chromium` 安装测试浏览器，或用 `CHROME_PATH` 指向已安装的 Chrome 或 Edge。纯逻辑测试用 `npm run test:logic`。键鼠回归用 `node scripts/browser-v2.mjs`。 [提交约定](CONTRIBUTING.md)

## 回合制原版

原版的 [设计](docs/一寸-设计方案-v1.4.md)、[开工单](docs/一寸-五人开工单.md) 和 [首战样例](fixtures/first-battle.json) 保留作历史参考。旧 PR 的可复用项与工单迁移见 [评审记录](docs/v2/review-and-reuse.md)。
