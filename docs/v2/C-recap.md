# C · 战报复盘与指标层

负责人 `54188864` · [#28](https://github.com/kumu314/yicun/issues/28) · 分支 `work/report/v2-recap`

本层只读事件，不改战斗、不改敌人、不碰渲染。输入是一局的 `BattleView`、`BattleEvent[]`，以及按步采集的坐标快照；输出是四个可互相回指的产物，界面上点任何一条判读都能回到原始 `event.id`。

## 交付件

| 文件 | 内容 |
|---|---|
| `src/report/timeline.ts` | 事件流索引：按步、按 actor、按 `attackId` 串成交锋，双向索引 |
| `src/report/metrics.ts` | 出招/命中/落空、命中率、受伤明细、危险源、兵器使用、交手距离、无伤判定 |
| `src/report/arrow.ts` | 每支箭的状态与归因（只看证据） |
| `src/report/diagnose.ts` | 四条诊断：距离不足、未应对、换武器后落空、同招重复被吃 |
| `src/report/index.ts` | 统一导出 `analyzeBattle`，四个产物共用同一份 timeline |
| `test/report/run.mjs` | 一键验证，退出码反映真实结果 |

`recap.ts` 一行未改，`recapBattle` 的签名与返回字段原样保留（`main.ts` 还在用）。

## 口径（最容易做错的地方）

三条回放的实测：

| 回放 | attackStart | 玩家命中 条数/attackId | 玩家打空 条数/attackId | 自洽 |
|---|---|---|---|---|
| `pair-spear` | 9 | 8 / 8 | 2 / 1 | 9 = 8 + 1 |
| `four-sword-spear` | 10 | 13 / 10 | 0 / 0 | 10 = 10 + 0 |
| `four-bow-whip` | 15 | 22 / 15 | 0 / 0 | 15 = 15 + 0 |

因此：

- **出手次数** = `attackStart` 条数（每次出手一条，天然按 `attackId` 唯一）
- **命中 / 落空** = 按 `attackId` 去重后计数（扇面一次命中多个目标只算一次命中）
- **总伤害** = 命中事件逐条累加（每一段伤害都算）
- **落空按 `actorId` 归因**，不按 `targetId`：玩家打空时是 `actorId="player"`、`targetId=敌人`

`metrics.attackBalance` 把「出手 = 命中 + 落空 + 未结算」写成了运行时字段，测试逐局断言。

## 三条回放的实测基线

与工单给的表逐项一致（`test/report/run.mjs` 直接断言这些数字）：

| 回放 | outcome | hp | 事件 | 分布 |
|---|---|---|---|---|
| `pair-spear` | win | 100 | 49 | intent=12 attackStart=9 hit=8 miss=13 equip=6 end=1 |
| `four-sword-spear` | win | 100 | 49 | equip=3 intent=11 attackStart=10 hit=13 miss=11 end=1 |
| `four-bow-whip` | win | 100 | 83 | equip=8 intent=20 attackStart=15 hit=22 interrupt=2 miss=15 end=1 |

三条都是零受伤：`hurts=0`、`taken=0`、`noHit=true`；玩家总伤害 200 / 400 / 400。

## 箭矢：只写有证据的归因

补充验收的口径是「箭飞行期间玩家移动只能记录为事实，单凭移动与 miss 无法确定躲开原因」，所以落空只有两种标签：**有证据撞柱**，或**没有证据（unresolved）**。不存在「走位躲开」这个分类。

| 状态 | 含义 |
|---|---|
| `hit` | 命中 |
| `blocked` | 落空，且箭路上有遮挡，遮挡距离不超过这支箭飞到的距离 |
| `unresolved` | 落空，但事件不写原因（`miss` 事件本身只带 attackId 与 targetId） |
| `pending` | 回放结束时箭还在飞，没有结算 |
| `interrupted` | 蓄招在离弦前被打断，箭没射出去 |
| `not-launched` | 没有结算也没有飞行快照：射手先倒下，或回放在离弦前就结束 |

实测：

| 回放 | 总数 | 命中 | 被遮挡 | 落空(无证据) | 未结算 | 未离弦 |
|---|---|---|---|---|---|---|
| `pair-spear` | 10 | 4 | 0 | 5 | 0 | 1（射手在第 319 步倒下） |
| `four-sword-spear` | 5 | 0 | 1 | 4 | 0 | 0 |
| `four-bow-whip` | 19 | 9 | 0 | 9 | 0 | 1（射手在离弦前倒下） |

**撞柱距离要算上「没留下快照的那一步」**：箭每步飞 `arrowSpeed`（0.52 米），被挡住的那一步不会出现在 `view.projectiles` 里。所以能飞到的距离是 `(快照步数 + 1) × 0.52`；一步都没记录的箭（`flightTicks=0`，离弦当步就撞柱）同样成立——不能因为「没有快照」就判成没证据。

**位移只是事实**：`playerMovedDuringFlight`、`playerTravel` 是记录下来的事实，`arrow.ts` 不会拿它做归因；整局的 `notes` 会写「没有证据说明落空是这次位移造成的」。三条回放里 `pair-spear` 有 5 支、`four-sword-spear` 4 支、`four-bow-whip` 9 支落空箭在飞行期间玩家动过，全部保持 `unresolved`。

## 诊断

四条规则都只描述事实，不评价操作，每条带 `eventIds` 可回溯：

| 代码 | 标题 | 触发条件 |
|---|---|---|
| `distance` | 距离不足 | 同一兵器连续 ≥3 次出手落空，且每次出手时距离都在该兵器有效距离外 |
| `unanswered` | 未应对 | 命中前 ≥20 步该危险源已预告，且从预告到命中没有拨挡或闪避 |
| `equip-miss` | 换武器后落空 | 换兵器后 6 步内出手，且这一下落空 |
| `repeat-intent` | 同招重复被吃 | 同一种 `intent.kind` 连续 ≥2 次造成伤害 |

`equip-miss` 只说「两件事隔了几步、这一下落空」，**不推断**是换兵器或公共收招造成的。

三条真实回放只触发一条：`pair-spear` 第 168 步换兵器当步出手落空；其余两条零诊断。

**对「20 步」的口径调整**：「未应对」按「受伤前 20 步那一刻预告已经存在」理解（即预告至少提前 20 步、期间没有拨挡/闪避）。敌人真实蓄招是 23–42 步，把 20 当上限会让规则永不触发。

## 打空时谁才是「目标」

`sim.ts` 对玩家打空会给**每个存活敌人各发一条 `miss`**，所以 miss 事件的 `targetId` 是「所有活着的敌人」，不是玩家瞄的那个人。

- `timeline` 的 `Exchange.targetId` 只记有证据的目标：敌人取 `intent.targetId`，玩家取实际命中的那个；打空时是 `null`，`targetIds` 为空
- `metrics.reach` 在打空时退到「当步最近的活敌」，并用 `basis: "nearest-enemy"` 标明这是推算，不是命中目标
- 距离不足诊断用的是同一套距离，来源同样标明

## 正样本与边界样例

三条样例 `dodge=0`、`parry=0`、受伤 0，拿不到规则的正样本；补充验收又要求补边界。`test/report/run.mjs` 里九条夹具都是真引擎跑出来的事件，输入与敌人提案写死，**没有手写事件流**。

| 夹具 | 用途 |
|---|---|
| `dodge-negative` | 闪避正样本：1 次 `dodge`、不判「未应对」 |
| `parry-sample` | 拨枪正样本：1 次 `parry`、不判「未应对」 |
| `hurt-twice` | 受伤正样本：两次直刺 100 伤害，2 条「未应对」+ 1 条「同招重复被吃」 |
| `far-three-misses` | 距离不足：剑在 3.00 米连打三次空 |
| `equip-then-miss` | 换武器后落空 |
| `boundary:first-step-block` | 离弦当步撞柱：`flightTicks=0` 仍判 `blocked` |
| `boundary:pending` | 回放结束时箭还在飞：判 `pending`，不算落空 |
| `boundary:interrupted` | 蓄招被鞭子打断：判 `interrupted`，不算未结算 |
| `boundary:order-swap` | 调换群战敌人列表顺序：读数逐项一致 |

## 快照（trace）

位置与阶段只有引擎 `view` 里有。三个分析函数接受可选的按步快照：

```ts
{ tick, player: {x,z}, attackPhase, enemies: [{id,position,hp}], projectiles: [{id,actorId,position,yaw}] }
```

不给快照时不抛错，也不拿终点坐标冒充当步位置：距离、遮挡、受伤当步阶段一律返回 `null`，并在 `notes` 里写明原因。核心计数（出手/命中/落空/伤害）不依赖快照。

`analyzeBattle` 是给 B/E 的统一入口：一次传入 `{ view, events, trace, weapons }`，拿回 `{ timeline, metrics, arrows, diagnosis }`。

## 已知限制

1. **没有多 seed 难度分布**：`seed` 只拼 `runId`（`sim.ts:113`），同一输入取不同 seed 事件流完全相同。
2. **落空不归因**：这是刻意的。要证明「是走位躲开的」，得让引擎在 `miss` 事件里带上原因，那是 `contracts/v2` 的改动，得先在 #9 提。
3. **`recapBattle` 的落空归因缺陷仍在**（`recap.ts:26` 用 `targetId` 判玩家落空）：本层不改，`metrics.misses` 用正确的 `actorId` 归因；以后统一修时改一行即可。
4. **`package.json` 未接**：按工单要求不接 `npm test`，`node test/report/run.mjs` 可独立跑。

## 怎么跑

```bash
node test/report/run.mjs
```

成功打印 `OK 36 checks` 并返回 0；任何一条失败打印 `FAILED n / m` 并返回 1。
