# E · 接口、集成、试玩与发布

负责人 `kumu314` · [#9](https://github.com/kumu314/yicun/issues/9) · 推荐分支 `work/integration/v2-bootstrap`

## 基线与组合顺序

维护 [共享接口](../../contracts/v2/README.md) 和 [场景样例](../../fixtures/v2/scenarios.json)。首个代码交付是可在浏览器启动、构建和重开的 Babylon.js 灰盒，提供固定步、占位角色和可开的诊断叠层。参考 #8 的 Vite 工具链、Chrome 工作流和键盘脚本。先单挑，双敌稳定后再四敌。新增相机时复用同一模拟与结算。

1. **独立接入**。A 用固定场景跑脚本。B 用占位入口验证实键。C 独立回放意图与复盘。D 用 GLB 样包验证挂点和基础动画。
2. **首个组合**。A 的状态接 B 的操作和镜头；导入 D 的模型后对照扫掠。接 C 的枪手时复跑相同的固定开局。可先用解释友好的单挑状态和线框范围。
3. **双敌与四敌**。接入敌人协调和本地结算。先确认少量敌人时射线遮挡和威胁预告成立，再用固定四敌挑战留下两种兵器搭配的无伤录像及事件读数。
4. **发布**。记录最后一次通过门槛的提交、构建方式及试玩入口。回归发生时切回该提交产出的入口，缺陷走对应模块 PR。

## 浏览器入口和回放

浏览器入口逐步采集输入、调用敌人决策函数、把结果送入正式引擎，再用公开视图绘制。单挑、双敌和四敌共享同一场地与固定步循环。首轮练习替身仍用于固定样例回放。 [浏览器入口](../../src/integration/main.ts) · [练习替身](../../src/integration/practice.ts) · [美术交接](../../art/README.md)

开启「诊断」可看到步号、坐标、方向、瞄向、已选武器、动作、镜头和最近事件。`npm test` 检查固定输入、预警和结算。`npm run build` 后运行 `node scripts/browser-v2.mjs`，在离线 Chromium 核验键鼠、镜头与三条无伤回放。`node scripts/profile-v2.mjs [对照 HTML] [当前 HTML]` 在 1080p 测量四敌回放帧时间。 [固定输入](../../fixtures/v2/encounters.json) · [真人试玩表](playtest.md)

## 统一验收

| 检查 | 数据来源与通过条件 |
|---|---|
| 输入并发 | 四个斜方向与攻击、换武器、瞄准交叉，共 12 个桌面键鼠组合。保留事件到达、模拟消费、首帧反馈以及位移两个分量 |
| 站桩退化 | 五个固定开场位置分别测直刺和横扫，形成十局。原地乱按的对照全数不能获胜。另有走位或拨枪的可赢回放 |
| 镜头切换 | 在同一个固定回放内切换各镜头，核对模拟帧、生命、锁定、当前招式和待出兵器 |
| 群战与读招 | 双敌和四敌有看得见的危险来源和实际躲避路线。无伤证明引用已结算伤害列表与可重放输入 |
| 渲染帧 | 记录测试机、浏览器、解像度与画质。桌面 Chrome 1080p 的初始目标为帧时间 P95 不超过 20 毫秒，灰盒与加水墨各跑一次 |
| 试玩 | 找五位未看过流程的人，记录各自能否边斜走边出招、是否读懂受伤来源，以及是否愿意重开。按真实样本写结论 |

## 2026-11-27 候选构建实测

- 输入通过四个斜方向的键鼠并发、失焦、重开和镜头状态保留。五个单挑位置分别验证两种起手和剑、枪站桩，共 20 组均落败。走位回刺在 90 步内无伤过关。
- 双敌枪弓 348 步，四敌剑枪 360 步，四敌弓鞭 625 步。三条参考路线在离线入口播放到胜利，受伤事件为零。
- Windows Edge 135.0.3179.73，Intel UHD Graphics、ANGLE D3D11，1920×1080、像素倍率 1。四敌弓鞭实测 0.7 秒预热后采样 6 秒，灰盒和内嵌 GLB 版各采样 361 帧，两版 P95 均为 16.9 毫秒。桌面 Chrome 的键鼠回归由 GitHub Actions 单独运行。
- 五位初次试玩者的观察记录待填。 [试玩记录](playtest.md)

GitHub 工单保持人和任务一致。C 的访问权限以 GitHub 回读为准，未开时用同一工单登记作者与可交接的文件；取得权限后补正式指派。首轮状态仍以各模块 PR 的实际结果为准。


## 2026-11-28 正式首轮验收记录（E · #9）

对应构建：`main@161ac3311a5d`（本轮 PR #36/#37/#38/#39/#41 合入后的主线）。验收人 E（`kumu314`）。本节补齐 #9 要求的「正式首轮验收记录」；自动化部分在本机 Node 24.21.0 实跑，真人样本仍按 [试玩记录](playtest.md) 采集。

### 自动化门槛复核（本机实测，全部通过）

| 门槛 | 命令 | 实测读数 |
|---|---|---|
| 文档与样例一致性 | `node scripts/check-v2.mjs` | 13 Markdown、41 本地链接、4 场景、3 示例事件 checked |
| 浏览器基线回放 | `node scripts/replay-v2.mjs` | 四场景重开一致；两种起手站桩连打均于第 109 步落败；7 个预警网格/伤害采样 PASS |
| 引擎回放 | `node test/engine/replay.mjs` | 迟到提案丢弃、同箭 ID 去重、柱体挡箭、墙后锚点拒绝、箭杀无胜利事件、离弦当步撞柱、鞭打断——all routes PASS |
| 四式判定 | `node test/engine/moves.mjs` | reach/swap-angle/swap-reach/sidestep/diagonal/handover/determinism 全 PASS |
| AI 单挑 | `node test/ai/duel.mjs` | 5 开场 × 2 敌人起手 × 剑枪站桩全败；走位反击 90 步无伤；预告锁定后瞄向固定 |
| 群战 | `node test/ai/encounters.mjs` | pair-spear 348 步、four-sword-spear 360 步、four-bow-whip 625 步，均零受伤 |
| 复盘指标 | `node test/report/run.mjs` | 36/36 checks，含四个复验边界样例 |
| 枪手第二开局 | `node test/ai/spear-openings.mjs` | 10/10 checks、75 plan rows |

### 本轮合入对门槛的影响

- PR #37（#11 收尾）：Q 软锁只改攻击瞄向，WASD/镜头走手动朝向；HUD 改为交手距离。原 #11 的两条阻塞意见已消。
- PR #38/#39（#21/#26）：指针捕获异常清理、双敌三机位同模拟步状态一致；固定全景低动态模式与跟随避障连续放远。两者改的是镜头与输入接线，不改引擎结算——上述回放读数在合入后复跑无变化。
- PR #36/#41：复盘归因口径收紧、枪手第二开局以独立 `DecideEnemies` 交付，均未改引擎与共享契约。

### 尚未闭合（不属本记录可替代）

- **真人试玩**：五位初次玩家的 [试玩记录](playtest.md) 表格仍为空。#23 的正式难度与 #26 的默认机位要据此定，脚本 PASS 不能代替。
- **真机帧时间**：本机无 GPU（SwiftShader 软渲染），不重报帧时间；1080p P95 ≤ 20ms 仍以 2026-11-27 候选构建的 Edge 135 / Intel UHD 读数（16.9ms）为参考，待真机复核。
- **#41 接线**：`createSpearOpeningOpponent` 目前只在测试里生效，未接进浏览器默认敌人实现。该实现只接管 `spear-guard`，全局替换会丢掉弓手/刀兵逻辑，需包装合并并复跑全部群战回放后再接，列入后续集成改动。

## 2026-11-29 createCombatEngine 工厂重构（E · #52）

以 `main@8db390a` 为基，把 `src/engine/sim.ts` 的 `combatEngine` 单例改为 `createCombatEngine(rules?)` 工厂的产物；解决 #24 / #27 两条草稿从旧线分叉、与 main 在 8 个文件 27 处冲突（`sim.ts` 整文件缩进级重写）的堆叠阻塞——不再靠自动合并那两套重构。

### 做法与边界

- `combatEngine = createCombatEngine()` 仍是默认导出，**既有 import、回放脚本与浏览器入口零改动**。`standardRules` 的每一项都直接派生自当前常量（`enemyRecover=16`、`dodgeDistance=0.2`、`idleDodgeSign=1`、`threatDamage.thrust=52`、`guardSweepDamage=48`），故默认档逐事件零差值。
- 只开放 5 个引擎侧可注入项（敌人恢复步数、闪步距离、无方向闪步符号、威胁伤害、枪手横扫伤害），服务 #23 的「走位与反击收益」。`src/engine/training.ts` 给出入门档示例（更长恢复 + 更低威胁伤害）。
- **不碰**核心物理（速度/冷却/窗口/血量）、判定语义、共享契约 `contracts/v2/`、AI 与冻结 fixture。首招观察时间属敌人决策，归 C 的显式难度参数工单（#50），本模块不重复实现，避免职责冲突。
- #24 / #27 因由本工单重做而关闭；两条草稿里的右键换兵器、固定全景机位若仍需独立交付，另开工单从当前 main 重提。

### 验证（本机 Node 24.21.0，`--experimental-strip-types`；CI 用 22.18+ 等价）

| 门槛 | 命令 | 读数 |
|---|---|---|
| 文档与样例 | `node scripts/check-v2.mjs` | 14 Markdown / 44 链接 / 4 场景 / 3 示例事件 |
| 场景回放 | `node scripts/replay-v2.mjs` | 四场景重开一致；两起手站桩第 109 步落败；7 采样 PASS |
| 引擎回放 | `node test/engine/replay.mjs` | 全路由 PASS（迟到提案、同箭去重、柱体挡箭、墙后锚点、箭杀无胜利事件、离弦当步撞柱、鞭打断） |
| 四式判定 | `node test/engine/moves.mjs` | reach/swap/handover/sidestep/diagonal/determinism 全 PASS |
| **工厂等价性** | `node test/engine/engine-factory.mjs` | **13 checks**：三条遭遇工厂默认档与单例逐事件/逐状态字节一致；规则注入生效；默认值护栏 |
| AI 单挑 | `node test/ai/duel.mjs` | 5 开场 × 2 起手站桩全败；走位反击 90 步无伤 |
| 群战 | `node test/ai/encounters.mjs` | 348 / 360 / 625 步零受伤，读数不变 |
| 触控 | `node test/ui/touch.mjs` | 全 PASS |
| 复盘 | `node test/report/run.mjs` | 36 checks |
| 构建 | `npm run build` | `tsc --noEmit` exit 0；vite 581 模块、单文件 2,553.81 kB |

**边界如实说明**：沙箱无 WebGL，未做真机端到端点击；入门档的实际手感仍按 [试玩记录](playtest.md) 由真人确认，脚本 PASS 不代替。

## 2026-11-29 训练档专项验收（E · #56）

> **状态：实验档，暂不对外。** 下方「已知副作用」显示它在四敌场景反而落败、会走位者更差，当前仅用于引擎侧规则演示与真人试玩前的内部对照，不作为入门模式发布；是否重做规则由 #50 难度层统一决定。

承接 #52 的 `createCombatEngine` 工厂与 `src/engine/training.ts` 入门档，新增 `test/engine/training.mjs`，把「训练档真的可玩、规则注入按预期生效」变成可复现读数。这是 #54 评估结论里「先用可读变化过渡」的验收落点；首招观察时间仍归 C 的 #50，本工单不碰 AI。

### 读数

| 场景 | 默认档 | 训练档 |
|---|---|---|
| 三条无伤回放 | `pair-spear` 348 / `four-sword-spear` 360 / `four-bow-whip` 625 步，全 win、hp 100 | 见下方「已知副作用」 |
| 站桩（同窗口） | 第 72 步落败，命中 52+48 | 第 100 步仍 hp 82，单击 18（伤害被压到 ≤22） |
| 走位反击 | 90 步无伤 win | 见下方「已知副作用」 |

规则值护栏：`trainingRules.enemyRecover=90 > 默认 16`、`threatDamage.thrust=18 < 默认 52`、`guardSweepDamage=22 < 默认 48`，且默认档三值不被污染。测试 **12 checks** 全绿，默认档冻结读数逐项不变。

### 已知副作用（如实记录，不掩盖）

`enemyRecover=90` 在拉长敌人恢复窗口的同时，**改变了敌人的攻击节奏**。固定时间轴写死的无伤路线与反击走法在训练档下会错位：

- `pair-spear`：348 步仍 win，但掉血到 80；
- `four-sword-spear` / `four-bow-whip`：同一路线在第 360 / 625 步落败；
- 走位反击：默认档 90 步无伤 win 的那套走法，在训练档下 240 步未分胜负、hp 78。

这不是回归——两条档用的是不同规则，固定输入本就不保证跨档等价。它说明**训练档不能靠硬套默认档的无伤路线来验收**：训练档的价值是给首次试玩者更长的读招窗口与更低的单次惩罚，是否正确由 [真人试玩](playtest.md) 判定。节奏错位的具体调优（例如让训练档只降伤害、不动恢复步数，或让 #50 的难度层显式接管节奏）留给 C 的 #50 与训练档后续迭代，本工单不改规则、不碰 AI、不碰契约与冻结 fixture。

### 验证

| 门槛 | 命令 | 读数 |
|---|---|---|
| 训练档专项 | `node test/engine/training.mjs` | 12 checks |
| 全套链 | `npm test` | 全绿（含新增 training） |
| 构建 | `npm run build` | `tsc --noEmit` exit 0；vite 单文件构建通过 |

## 2026-11-29 灰盒测试时序 flaky 的教训（E · PR #60）

一次"连续失败邮件"的排查，最后发现三层问题叠在一起。记下来避免重犯。

### 1. 先拿证据，再下结论

最初没有 Actions 读权限，我用排除法推断成"runner 的系统 Chrome 漂移导致 WebGL 不可用"，还在结论里写了"高置信"。拿到 job 日志后立刻被证伪——WebGL 正常，坏的是最后一条断言。没有日志就宣称"高置信"是有害的，它会让人照着错误方向改代码。现在的做法：CI 失败先拉 job 日志（PAT 需要 `Actions: Read`），再谈根因。

### 2. 虚拟时钟下 `tick ≠ 时间`

`scripts/browser-v2.mjs` 用 Playwright 的 `clock.runFor` 推进虚拟时间，而 `src/ui/camera.ts` 的遮挡 hold 是真实时间概念（`holdUntil = now + 120`，120ms）。`atTick(tick + 8)` 在虚拟时钟上要 132ms，已经越过 120ms 窗口；改成 `atTick(tick + 5)` 是 82ms，稳在窗口内。**凡是"等 N 个 tick 再断言"的地方，都要先算这 N 个 tick 折合多少毫秒，确认没越过被测的时间阈值。** 采样窗口本身也要断言（`holdMs < 115`），否则以后有人调大 tick 数会再次踩界。

### 3. 同一个 sha 一红一绿就是 flaky

run 111（push）红、run 112（pull_request）绿，sha 完全相同。看到这个组合先判定为时序/环境不稳定，不要去 diff 业务代码。判据：**同 sha 不同结论 → 非确定性；不同 sha 同结论 → 真回归。**

### 4. `ubuntu-latest` 会漂移

`runs-on: ubuntu-latest` 已解析到 ubuntu 26.04，而 `playwright-core@1.56.1` 的浏览器下载器不认识它，直接报 `Playwright does not support chromium on ubuntu26.04-x64`。涉及浏览器/驱动的 job 固定 `runs-on: ubuntu-24.04`，并把浏览器版本锁到依赖自带的 Chromium（装机失败时回落系统浏览器，不拖红 job）。

### 5. 测试不接进 `npm test` 就等于没上电

`test/ai/difficulty.mjs`、`test/ai/spear-openings.mjs` 写得再细，只要不在 `package.json` 的 `test` 链里，CI 就不会执行，护栏只在本机有效。**新增测试必须同时改 `test` 脚本。** 本轮已把两条接进链里。

### 6. 断言要防止"自我实现"

`createOpponents()` 与 `createOpponents(undefined, "standard")` 是同义反复；"合并后同一 actor 只有一条决策"在前置过滤已保证不相交时也恒真。判断办法是变异测试：**把实现故意改坏，看测试是否变红**。改坏了还绿，说明这条断言没有在验证任何东西。

## 2026-11-29 发布包自包含回归（E · #72）

四兵器与 550 KB 人物入库后，重新验一次 `npm run build` 的单文件产物。

### 构建读数

```
dist/index.html  3,129,914 字节（gzip 768 KB）
✓ 582 modules transformed
```

### 静态自包含

| 检查 | 结果 |
|---|---|
| 外部 `<script src>` / `<link href>` / `<img src>` | 0 |
| `data:...;base64` 内联资源 | 7（GLB 3 件 + 字体等） |
| 产物里的 `http(s)://` 字符串 | 7，全部是 Babylon 的默认 CDN 常量、KTX2 decoder 默认地址与文档链接，启动路径不请求 |
| 相对资源引用 | 仅 `"./"`（`import.meta.url` 同源基址） |

### 渲染

`scripts/browser-v2.mjs` 默认就是 `file://` + `offline`，CI 的 graybox job（bundled Chromium + SwiftShader）在 run 136 跑通四条路线：决斗 @51 过关、pair-spear 273 步、four-sword-spear 320 步、four-bow-whip 625 步，全部无伤、事件流与三机位一致。这条就是"离线双击"的机器等价物。

### 边界（别当成验过）

- 本沙箱的系统 Chrome 144 在 headless 下拿不到 WebGL（`Error: WebGL not supported`），bundled Chromium 在本机也起不来 GL，所以**画面没有经过人眼确认**。渲染证据只有 CI 的软渲染结果。
- 真实显卡下的帧时间仍未测。`dist` 3.13 MB 里有 550 KB 人物 + 30 KB 兵器，解压与首帧开销需要有 GPU 的机器报数；v2 目前没有性能预算，这一项挂在 #23 的验收里。

## 2026-11-30 触控自动化回归（E · #86，从 B 的 #49 拆出）

真机上点验过的触控交互固化成 `scripts/browser-touch.mjs`，纳入 CI 的 graybox job（与 `browser-v2` 共用 build 后的 `dist` 与 bundled Chromium），不再依赖手工点验。沿用同一套基建：`playwright-core` + `file://` + `offline` + SwiftShader + 假时钟（30 tick/s，`CLOCK_SCALE=2`）。本地入口 `npm run test:touch`；本机 headless 拿不到 WebGL 时用 `GAME_HEADFUL=1 xvfb-run -a npm run test:touch`。

### 关键断言清单（对交互结果，不对实现细节）

| 组 | 断言（可见结果） | 捕获的回归 |
|---|---|---|
| 挂载 | `body[data-mode]` 为 ready/play/paused/ended；`.touch-pad` 的 computed display 仅 play/paused 为 `block`；`入场试兵` 可直接 tap 到 | #76 触控层 `inset:0` 盖住准备按钮、点不动 |
| 摇杆 | 上推→`移动`/`位置` +z，右推→+x，松手→`移动 0/0` | 摇杆方向映射、`setVirtualMove` 未清理 |
| 出招 | 点出招键→`动作 剑 · 起手/出招` + `最近事件 player attackStart` | 主键边沿没送到引擎 |
| 副键 | 换兵器→`已选 剑→枪` + `player equip`；闪避→HUD 恢复中→可用→再恢复中（可连续）；拨→攻击窗口内两次「拨开枪尖」（可连续） | 边沿只生效一次、连段被吞 |
| 竖屏 | 竖屏 390×844 下热区两两不重叠、全在视口内、摇杆≤140px/出招键≤70px；点出招键 HUD 变化；结算后 `.touch-pad` 隐藏 | 竖屏热区盖住对手、重叠、结算遮挡 |

### 边界（脚本不代替真机）

脚本证明的是「触控事件到引擎/UI 的链路通、布局无遮挡」，不评价手感（力度、延迟体感、握持舒适度仍归 #23 真人试玩）。`?d=intro` 拉长敌人蓄势，让副键连段有稳定窗口；这是场景选择，不改难度语义。
