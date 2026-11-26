# v1 成果评审与 v2 复用

v2 从 `main` 建独立基线。原 PR 的提交和验证记录继续可追溯。后续功能 PR 从 v2 的共享接口开始，提交近身、错位或不同兵器的可回放证据。

## 保留与采纳

| 来源 | v2 可复用的内容 | 应在何处接入 |
|---|---|---|
| [#5](https://github.com/kumu314/yicun/pull/5) · `2694b02` | PR 模板、独立分支和跨模块评审习惯。原版三战、牌库与先后手给设计复盘提供历史参照 | 新仓库模板与提交说明。正式玩法和事件由 v2 重定 |
| [#7](https://github.com/kumu314/yicun/pull/7) · `db0c4ca` | 确定性回放、按规则验证非法动作、距离差和定身语义 | A 的实时模拟与回归测试。角色、兵器和状态接口以 v2 为准 |
| [#8](https://github.com/kumu314/yicun/pull/8) · `6336190` | Node/TypeScript/Vite 的运行经验、锁文件和 Chrome 运行器配置思路，驿站与立绘的概念参考 | E 的 Babylon.js 启动 PR、D 的美术参考。浏览器回归重新接实际输入与模拟 |

## 评审结论

### 规范和实现

- #7 的 [教学测试](https://github.com/kumu314/yicun/blob/db0c4ca1e496a87efe56b3e55ef65b0194485902/test/engine/tutorial.test.ts#L83) 固定要求五条样例。接 #8 的六条样例后，教学测试十项有一项失败。旧回放还会追加重复路线，且未计算共享样例的 `enemyActionCount`。合用这两个旧分支需要先修正原生回放。
- #8 的 [教学替身](https://github.com/kumu314/yicun/blob/6336190ea54e663f1bc56ff62889ba5acf13045e/src/integration/teaching.ts#L35) 重开时复用同一 `battleId` 和事件 ID。接异步战报会让过期响应有机会混入新对局。它的 CI 验证了固定教学入口，跨真实引擎的回放有单独命令。

### 规格与当前交付

- #5 是 v1.5 的回合制设计，并包含团队协作规则。单独采用了仍适用的协作条文。
- #7 的原始首战引擎在原样例下有可复查交付，v2 需要固定步、连续移动和实时兵器扫掠。
- #8 的启动与联调骨架完成了原 #6 的固定样例入口，v2 需要新的 3D 入口。旧分支保留作为可运行的对照。

## 举证与工单迁移

| 旧 Issue | 结算 | v2 工单 |
|---|---|---|
| [#1](https://github.com/kumu314/yicun/issues/1) | v1 首战引擎已在原始样例通过；跨分支问题留在 #7 | [#10](https://github.com/kumu314/yicun/issues/10) |
| [#2](https://github.com/kumu314/yicun/issues/2) | v1 浏览器集成任务随方案切换 | [#11](https://github.com/kumu314/yicun/issues/11) |
| [#3](https://github.com/kumu314/yicun/issues/3) | v1 在线战报任务随方案切换 | [#13](https://github.com/kumu314/yicun/issues/13) |
| [#4](https://github.com/kumu314/yicun/issues/4) | v1 卡片数据及视觉任务随方案切换，原画继续参考 | [#12](https://github.com/kumu314/yicun/issues/12) |
| [#6](https://github.com/kumu314/yicun/issues/6) | v1 启动骨架已交付，可独立构建及回放 | [#9](https://github.com/kumu314/yicun/issues/9) |

旧工单结算只针对原承诺。v2 的真实浏览器、AI、模型与多敌战斗仍以新工单的证据验收。
