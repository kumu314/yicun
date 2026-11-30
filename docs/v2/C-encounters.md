# C · 敌人、群战与本地复盘

负责人 `54188864` · [#13](https://github.com/kumu314/yicun/issues/13) · 推荐分支 `work/report/v2-encounters`

## 先交枪手

目录使用 `src/ai/`、`src/report/` 和对应测试目录。以[共享类型](../../contracts/v2/realtime.ts)和[场景样例](../../fixtures/v2/scenarios.json)独立工作。输入是公开战场事实和模拟步，输出可重放的 `EnemyDecision`。敌人先走位，再蓄力、锁向、出手、收势。直刺是窄枪线，后段锁向。横扫是有明显抬手的贴身扇区，距离策略与直刺不同。受阻、打断、死亡和重开要释放当前意图。

从 A 的 `enemyView` 读取可达锚点、对玩家的视线与出招恢复步。没有射线时提议走向有视线的可达锚点。只有在位置和时序允许时才提议蓄招。意图带执行者、目标、朝向、起手步、锁向步、预计命中步及可打断边界。A 根据实际碰撞与反制结算，复盘端只从实际事件得知命中。敌人的决策不读取玩家镜头，也不按渲染帧推进。

## 双敌与四敌

刀兵进入近处牵制，弓手先找射线再拉弓。柱子遮挡时绕侧复位，不能隔柱直接伤人。双敌阶段只允许一个主要危险先抵达。两个高威胁预计冲击在 15 步内发生时，后请求者等待，已有预告继续到可读结果。四敌阶段沿用同一调度接口，靠队形包围增加难度。第一个版本证明场上仍有能同时避刀和箭的退路，再考虑放开重叠攻击。

## 本地复盘

对局结束后根据有效事件生成用时、受伤次数、换武器次数、闪避/拨枪和无伤判定。每条关键判读能追到事件 ID。同一次命中不能重复计入。上一局的状态与缓存按 run ID 隔离。首轮直接本地完成。

## 交付与验收

- 固定输入运行两次，敌人意图一致，直刺和横扫的蓄势可从输出区分。
- 同一模拟步按两种镜头回放，敌人的目标、时间和结果一致。
- 直刺被绕开、被拨开和实际命中时，复盘给出三种不同结果，未发生的命中也不会被写进摘要。
- 双敌把两个危险冲击故意排到同一时段，回放能看见一名敌人等待。打断后下一名可以获得出手机会。

交付确定性回放、对应事件 JSON 与复盘示例。仓库访问开通前也可基于样例准备变更包，交接由你和 E 使用既定工单。

## 枪手的第二种开局：突进-回拉（#34）

`src/ai/spear-opening.ts` 是枪手在单挑里的第二种可读开局。它只产出 `EnemyDecision`（一次蓄招 + 每步一个可达落点），命中与位移仍由 A 的引擎结算。

一次完整开局：

1. **蓄势**：起手当步提交 `thrust` 意图，`startsAt` 就是可读的起点，预警长度 26 步（验收下限 6 步）。
2. **突进**：蓄势期间每步都朝贴身落点（离玩家 1.35 米）走；实测从 2.10 米收到 1.69 米。
3. **收势**：结算当步进 `recover`，`recoverUntil = impactAt + 16`，与引擎的 `enemyRecover` 对齐，这 16 步是明确的可惩罚窗口。
4. **回拉**：收势结束后走向位移 1.2–2.0 米之间、且仍然看得见玩家的落点；实测退了 1.50 米，视线一路保持。
5. **回到接近**：回拉结束再进 2.2 米左右重新找机会。被打断时跳过收势直接回拉。

### 计划记录（为什么不塞进 Intent）

`contracts/v2` 是冻结的，`Intent` 里没有 `windupAt` / `recoverUntil` / `moveTarget` 这些字段。这三个量放在 C 自己的 `SpearPlan` 里，通过 `createSpearOpeningOpponent({ onPlan })` 交给测试和界面：

| 字段 | 含义 |
|---|---|
| `phase` | `approach` / `lunge` / `recover` / `pull` |
| `windupAt` | 提交蓄招的那一步，等于 `intent.startsAt` |
| `recoverUntil` | 收势结束步；选招当步就已经能读到 |
| `moveTarget` / `moveTargetSeesPlayer` | 本步提交的落点，以及该落点是否有视线 |
| `hold` | 没有落点时的证据与原因（例如「这一步没有任何可达落点」） |

### 与 #24 的分工

PR #24 正在改 `src/ai/opponents.ts`、`package.json` 和 `src/engine/sim.ts`。本项不碰这些文件，先以独立 `DecideEnemies` 落地；接线时把默认敌人实现换成 `createSpearOpeningOpponent()` 即可，一行。在那之前它不会自动进入游戏，只在回放与测试里生效。

### 回放与测试

- `fixtures/v2/spear-openings.json` 的 `duel-spear-lunge`：玩家横移后在锁向后闪开，覆盖一次完整突进-回拉。
- `node test/ai/spear-openings.mjs`：10 条断言——二次回放一致、蓄势 ≥ 6 步、蓄势期间逼近 ≥ 0.3 米、`recoverUntil` 可读、回拉 1.2–2.0 米、出手后每步落点可达且有视线、被打断时跳过收势直接走位、无落点时写 `hold`、突进未命中不产生命中摘要、事件 ID 可追。

没有把它接进 `npm test`：`package.json` 归 #24，等它合入后由 E 统一接。

### 明确没做

- 不改玩家判定、伤害、镜头、UI，也不改四敌群战调度。
- 引擎的位移速度是固定的 `tuning.enemySpeed`，AI 只能决定"往哪走、什么时候走"，所以「突进加速」落到实现上是"蓄势期间持续逼近"，不是真的提速。

## 安全接线工厂（#42）

`src/ai/openings.ts` 的 `createOpeningAwareOpponents` 把两套敌人实现合并成一个 `DecideEnemies`：

```ts
const decide = createOpeningAwareOpponents({ spearOpening: true });
```

- `spear-guard` 的决策来自 `createSpearOpeningOpponent`，其余原型（弓手、刀兵）原样委托给 `createOpponents`
- 合并后按 actor 去重，同一个 actor 同一步只留一条
- **默认不开** `spearOpening`：`createOpeningAwareOpponents()` 与 `createOpponents()` 逐事件等价，三条群战无伤回放与单挑读数都不变

默认档与三条群战、`duel-spear-lunge` 逐事件一致（49 / 49 / 83 / 3 条事件，三条群战仍是零受伤胜利）。开启档只换枪手：枪手意图序列与单独的开局模块逐字段相同，非枪手原型在同一个 `enemyView` 上给出的决策逐条不变。

开启档在四敌群战里会明显改变战况（枪手的突进-回拉会打到原来打不到的时机），所以那些回放只在默认档保证逐事件一致；真要放开，需要 E 在 #9 后续里重录路线或另做验收，本模块不替他们决定。

测试：`node test/ai/spear-openings.mjs` 现在 14 条断言，新增 4 条覆盖默认档等价、开启档枪手一致、开启档非枪手不变、合并去重。

## 难度曲线读数（#70）

四档 × 四条回放的实战表，由脚本生成，不手抄。档位定义见 `src/ai/difficulty.ts`（#68/#77）。

```bash
node test/ai/difficulty-report.mjs          # Markdown 表格
node test/ai/difficulty-report.mjs --json   # 机器可读
```

| 回放 | 档位 | 结束步 | 结果 | 剩余血量 | 敌人出手 | 玩家被命中 | 首次受击步 | 平均预警 | 平均出手间隔 |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| pair-spear | intro (入门) | 276 | loss | 0% | 6 | 5 | 50 | 45.0 | 45.2 |
| four-sword-spear | intro (入门) | 225 | loss | 0% | 10 | 4 | 119 | 39.7 | 23.7 |
| four-bow-whip | intro (入门) | 384 | loss | 0% | 15 | 5 | 263 | 39.3 | 26.6 |
| duel-standstill | intro (入门) | 87 | loss | 0% | 2 | 2 | 40 | 34.5 | 58.0 |
| pair-spear | standard (简单) | 272 | win | 100% | 8 | 0 | — | 34.9 | 33.1 |
| four-sword-spear | standard (简单) | 319 | win | 100% | 10 | 0 | — | 33.4 | 25.8 |
| four-bow-whip | standard (简单) | 624 | win | 100% | 20 | 0 | — | 33.9 | 32.5 |
| duel-standstill | standard (简单) | 71 | loss | 0% | 2 | 2 | 32 | 27.5 | 48.0 |
| pair-spear | guarded (标准) | 272 | win | 100% | 8 | 0 | — | 34.9 | 33.1 |
| four-sword-spear | guarded (标准) | 319 | win | 100% | 10 | 0 | — | 33.4 | 25.8 |
| four-bow-whip | guarded (标准) | 624 | win | 100% | 20 | 0 | — | 33.9 | 32.5 |
| duel-standstill | guarded (标准) | 71 | loss | 0% | 2 | 2 | 32 | 27.5 | 48.0 |
| pair-spear | origin (难) | 347 | win | 100% | 12 | 0 | — | 32.5 | 29.1 |
| four-sword-spear | origin (难) | 359 | win | 100% | 11 | 0 | — | 32.5 | 23.2 |
| four-bow-whip | origin (难) | 624 | win | 100% | 20 | 0 | — | 33.9 | 32.5 |
| duel-standstill | origin (难) | 71 | loss | 0% | 2 | 2 | 32 | 27.5 | 48.0 |

节奏对照（只取不受玩家输入影响的部分）：
- 站桩存活：standard 71 步 → intro 87 步（+22.5%）
- 平均预警长度（四条平均）：standard 32.4 步 → intro 39.6 步（+22.3%）
- 注意：intro 下 3 条群战回放变成非胜利，原因是那三条输入照 standard 节奏录制，与档位难度无关；它们的结束步不参与"更缓"的判定。

### 结论

入门档确实更缓，达标：**站桩存活 71 → 87 步（+22.5%）**，全回放**平均预警长度 32.4 → 39.6 步（+22.3%）**，都在 #70 要求的 15% 线上方。standstill 也不是「前 60 步内落败」（87 步）。因此**没有改任何档位参数**：`intro` 四个值、`standard` 四个恒等值都保持 #66 时的样子。

### 口径说明（为什么群战三行在 intro 下是失败）

三条群战的输入是照 **standard 档节奏**录的：闪避按 standard 的命中步起跳、拨枪按 standard 的锁定步按下。换成 intro 后预警拉长 8 步、锁向提前 4 步，同一批输入就落在错的步上，玩家会被打中并落败（`pair-spear` 276 步、`four-sword-spear` 225 步、`four-bow-whip` 384 步）。这是「回放与档位不匹配」，不是「入门档更难」。

所以「更缓」的判定只取不受玩家输入影响的两处读数：站桩（没有玩家动作参与）与平均预警长度（只看 intent 自身）。群战三行仍然留在表里，用来说明同一批输入在各档下的表现，但不参与 15% 判定。

反过来看 `guarded` / `origin`：敌人侧与 `standard` 相同，只有玩家侧倍率不同，所以三条群战仍然零受伤胜利，只是 `origin` 下敌人在场时间更长（`pair-spear` 272 → 347 步、`four-sword-spear` 319 → 359 步）。这正好把「敌人变松」和「玩家变强」两件事分开。

### 复现与一致性

- 表由上面的命令一键重出，同一 main 上逐字节一致（无随机源，`seed` 只作对局标识）
- #66 的护栏测试仍绿：`node test/ai/difficulty.mjs`（8 条）、`node test/ai/spear-openings.mjs`（15 条）
- 三条群战仍是零受伤胜利，`node test/ai/encounters.mjs` 的读数 348 / 360 / 625 未变

注意两个「步」不是一回事：`encounters.mjs` 印的 348 / 360 / 625 是**回放长度**（跑到 `throughTick` 为止的总步数），表里的「结束步」是**胜负判定的 tick**（例如 `pair-spear` 在第 272 步就赢了，之后回放继续空转）。难度曲线看后者。

## 群战战术性升级（#83）

#70 证明纯数值调档到天花板——origin 档一打四仍能赢。#83 转向「加行为」：在 origin 档给多敌局引入三类战术行为，让一打四从「四个一样的人围着打」变成有配合的围攻。三类行为都只挂在 C 的决策层（`src/ai/tactics.ts` + `src/ai/opponents.ts`），引擎结算语义不变，靠 `intent.tactic` 标记供战报归因。

| 战术 | 标记 | 行为 | 读数 |
| --- | --- | --- | --- |
| 佯攻 feint | `tactic:"feint"` | thrust 偏航 0.55 rad 落在扇面外，预警完整但刺空，诱玩家闪/拨 | `tacticCounts.feint` |
| 侧后夹击 flank | `tactic:"flank"` | 来源在玩家侧方 ≥45° 时出招的协同突进 | `tacticCounts.flank` |
| 错峰连击 press | `tactic:"press"` | impact 间隔压到 14 步（standard 15），第二记咬住第一记收尾 | `tacticCounts.press` |

被夹击读数 `pinchTicks`：同时有 ≥2 个来自不同敌人、且瞄向夹角 ≥ π/2 的活跃 intent 的步数（`src/report/metrics.ts`）。`difficulty-report.mjs` 的表已新增「佯攻 / 夹击 / 连击 / 被夹击步」四列。

### 平衡点

战术只在 origin 档开启（`difficulty.tactics`，standard/intro/guarded = false），参数调到「站桩必败、走位可胜」：

- `PRESS_MIN_GAP = 14`（比 standard 的 15 略紧一拍，仍留出一次闪步冷却的余量）
- `FEINT_COOLDOWN = 200`（同一敌人两次佯攻至少间隔 200 步，不泛滥）
- `FLANK_REAR_BIAS = 0`（不主动改 anchor 评分，flank 只在出招时按位置标记，不破坏 expert 走位节奏）
- `FLANK_REAR_ANGLE = π/4`（侧方 45° 即算夹击，贴合一打多被围的体感）

### origin 档一打四读数（#83 后，18 米场地）

#79 把场地两翼放宽到 18 米后，origin 档战术读数在 18 米场地上重出（#91 交叉验证）。`four-sword-spear` 的结束步从 13.6 米的 359 推到 363（最后一刺晚 4 步落下，仍零受伤）；战术行为（feint/flank/press）与被夹击读数不变，基线仍成立。

| 回放 | 结果 | 结束步 | 剩余血量 | feint | flank | press | 被夹击步 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| four-sword-spear | win | 363 | 100% | 1 | 4 | 3 | 9 |
| four-bow-whip | loss | 376 | 0% | 2 | 3 | 5 | 0 |

- **走位可胜**：`four-sword-spear` 的 expert 走位（sword 为主，sweep 不受 origin 直刺倍率影响）在 origin 档仍无伤通关（win@363），比 standard（319）多 44 步、被夹击 9 > 8。
- **站桩必败**：origin 档一打四站桩（玩家不动）loss@71，与 standard 站桩（loss@71）同为必败。
- **更难但可解**：`four-bow-whip` 的 expert 走位在 origin 档从 #70 的 win@624 变成 loss@376——bow/whip 是近身/风筝流，更怕侧后夹击，这套 standard 节奏的输入在 origin 已不够，需要更优走位（留待灰盒/真机）。

### 验收

`node test/ai/tactics.mjs`（5 条，已接进 `npm test`）：
1. origin 档一打四 expert 走位可胜（win + 无伤）+ feint/flank/press 都出现
2. standard 档一打四仍可胜 + tactic 全 0（零差值延伸）
3. origin 档比 standard 更费力（同套走位结束步更长）
4. origin 档被夹击读数 ≥ standard
5. origin 档一打四站桩必败

### 不破坏的边界

- standard / intro / guarded 档 `tactics = false`，决策路径与 #28 起的回放逐 tick 一致：`node test/ai/difficulty.mjs`（8 条）零差值仍绿，三条群战无伤回放（348 / 360 / 625）不变。
- `intent.tactic` 是可选字段，standard 档通过条件展开保证 intent 对象上不出现该字段，事件流与 legacy 逐字节一致。
- 引擎结算（伤害、扇面、可躲窗口）未改，tactics 只决定「敌人什么时候、朝哪个方向、以什么节奏提 intent」。

### 与 A 的 #79 接口

#79（场地放大）合入后，更大的场地给夹击/佯攻留出走位空间。本 PR 基于 main（13.6 × 12.4）开发，tactics 不依赖场地尺寸；#79 合入时四条无伤回放会按 #79 的迁移脚本重录，origin 档的 tactics 读数表同步刷新。C 每个 encounter × tier 仍按 #79 约定交 `firstImpact / peakSimultaneousThreats / escapeBearingsMin / meanNearestGap / hurtTicks`，本 PR 的 `pinchTicks` 与 `peakSimultaneousThreats` 口径一致（同时威胁 ≥2 且方向分离）。
