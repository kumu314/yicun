# C · 战报复盘与指标层

负责人 `54188864` · [#28](https://github.com/kumu314/yicun/issues/28) · 分支 `work/report/v2-recap`

本层只读事件，不改战斗、不改敌人、不碰渲染。输入是一局的 `BattleView`、`BattleEvent[]`，以及按步采集的坐标快照；输出是四个可互相回指的产物，界面上点任何一条判读都能回到原始 `event.id`。

## 交付件

| 文件 | 内容 |
|---|---|
| `src/report/timeline.ts` | 事件流索引：按步、按 actor、按 `attackId` 串成交锋，双向索引 |
| `src/report/metrics.ts` | 出招/命中/落空、命中率、受伤明细、危险源、兵器使用、交手距离、无伤判定 |
| `src/report/arrow.ts` | 每支箭的结局与分类：被遮挡 / 被走位躲开 / 未命中其他 |
| `src/report/diagnose.ts` | 四条诊断：距离不足、未应对、换兵器无效、同招重复被吃 |
| `src/report/index.ts` | 统一导出 `analyzeBattle`，四个产物共用同一份 timeline |
| `test/report/run.mjs` | 一键验证，退出码反映真实结果 |

`recap.ts` 一行未改，`recapBattle` 的签名与返回字段原样保留（`main.ts` 还在用）。

## 口径（这是本工单最容易做错的地方）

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

`metrics.attackBalance` 把「出手 = 命中 + 落空 + 未结算」写成了运行时字段，测试逐局断言；对不上就是口径错了，不是数据错了。

## 三条回放的实测基线

与工单给的表逐项一致（`test/report/run.mjs` 直接断言这些数字）：

| 回放 | outcome | hp | 事件 | 分布 |
|---|---|---|---|---|
| `pair-spear` | win | 100 | 49 | intent=12 attackStart=9 hit=8 miss=13 equip=6 end=1 |
| `four-sword-spear` | win | 100 | 49 | equip=3 intent=11 attackStart=10 hit=13 miss=11 end=1 |
| `four-bow-whip` | win | 100 | 83 | equip=8 intent=20 attackStart=15 hit=22 interrupt=2 miss=15 end=1 |

三条都是零受伤：`hurts=0`、`taken=0`、`noHit=true`；玩家总伤害 200 / 400 / 400。

## 箭矢分类

每支箭从 `attackStart`（弓，起手 18 步后离弦）或弓手的 `intent`（锁向步离弦）识别，`attackId` 与箭的 `id` 同源，结局读 `hit` / `miss`。

| 回放 | 总数 | 命中 | 被遮挡 | 走位躲开 | 其他 | 未结算 |
|---|---|---|---|---|---|---|
| `pair-spear` | 10 | 4 | 0 | 5 | 0 | 1 |
| `four-sword-spear` | 5 | 0 | 1 | 4 | 0 | 0 |
| `four-bow-whip` | 19 | 9 | 0 | 9 | 0 | 1 |

- **被遮挡**：`yard.arrowBlockAt` 只读调用，算箭路上首个高过 1.2 米的遮挡物距离，并与该箭实际飞过的步数比较。`four-sword-spear` 的 `archer-232` 是真样本：离弦后一步就被门廊挡住。
- **被走位躲开**：箭落空、且飞行窗口内玩家坐标有变化。**注意**：这只是「玩家动了」，不等于「因为动才落空」，事件本身不写因果。`arrow.ts` 在 `categoryNote` 和整局的 `notes` 里都写明了这一点，界面上当提示用，不能当结论。
- **未结算**：`pair-spear` 的 `archer-290`、`four-bow-whip` 的 `archer-618` 在回放结束时还在飞。测试点名这两支，避免以后被默默算进「未命中其他」。

## 诊断

四条规则都只描述事实，不评价操作，每条带 `eventIds` 可回溯：

| 代码 | 触发条件 |
|---|---|
| `distance` | 同一兵器连续 ≥3 次出手落空，且每次出手时距离都在该兵器有效距离外 |
| `unanswered` | 命中前 ≥20 步该危险源已预告，且从预告到命中没有拨挡或闪避 |
| `equip-wasted` | 换兵器后 6 步内出手且落空 |
| `repeat-intent` | 同一种 `intent.kind` 连续 ≥2 次造成伤害 |

三条真实回放只触发一条：`pair-spear` 第 168 步换兵器当步出手、这一下落空（`equip-wasted`）。其余两条零诊断。

**对「20 步」的口径调整**：工单写的是「受伤前 20 步内已预告」。敌人真实蓄招是 23–42 步（`opponents.ts` 的 windup），把 20 步当上限的话所有真实预告都落在窗口外，这条规则永远不会触发。本实现按「受伤前 20 步那一刻预告已经存在」理解，即预告至少提前 20 步且期间没有拨挡/闪避。如果 E 认为应保持上限口径，改 `diagnose.ts` 一个比较号即可。

## 正样本：自己补的五条回放

三条样例 `dodge=0`、`parry=0`、受伤 0，拿不到这些规则的正样本。按工单给的两个选项，这里选了「自己补回放」：`test/report/run.mjs` 里五条夹具都是真引擎跑出来的事件，输入与敌人提案写死，**没有手写事件流**。

| 夹具 | 用途 | 期望 |
|---|---|---|
| `dodge-negative` | 闪避正样本 | 1 次 `dodge`、0 受伤、不判「未应对」 |
| `parry-sample` | 拨枪正样本 | 1 次 `parry`、0 受伤、不判「未应对」 |
| `hurt-twice` | 受伤正样本 | 两次直刺累计 100 伤害，触发 2 条「未应对」+ 1 条「同招重复被吃」 |
| `far-three-misses` | 距离不足正样本 | 剑在 3.00 米连打三次空，触发 1 条「距离不足」 |
| `equip-then-miss` | 换兵器失效正样本 | 第 0 步换枪当步出手落空，触发 1 条「换兵器无效」 |

## 快照（trace）

位置与阶段只有引擎 `view` 里有。`computeMetrics` / `reviewArrows` / `diagnoseBattle` 接受可选的按步快照：

```ts
{ tick, player: {x,z}, attackPhase, enemies: [{id,position,hp}], projectiles: [{id,actorId,position,yaw}] }
```

不给快照时不抛错，也不拿终点坐标冒充当步位置：距离、遮挡、受伤当步阶段一律返回 `null`，并在 `notes` 里写明原因。核心计数（出手/命中/落空/伤害）不依赖快照。

`analyzeBattle` 是给 B/E 的统一入口：一次传入 `{ view, events, trace, weapons }`，拿回 `{ timeline, metrics, arrows, diagnosis }`。

## 已知限制

1. **没有多 seed 难度分布**：`seed` 只拼 `runId`（`sim.ts:113`），同一输入取 1502/9999/1 事件流完全相同，做出来是同一局的复制。留给 A 的引擎随机化。
2. **「走位躲开」不是因果结论**：只证明飞行期间玩家动过，不证明是这次位移导致的落空。
3. **`recapBattle` 的落空归因缺陷仍在**：`recap.ts:26` 用 `targetId === view.player.id` 判玩家落空，而玩家打空时 `targetId` 是敌人，所以玩家自己的落空不会出现在复盘文字里（三条样例里 `pair-spear` 有 1 次玩家打空，复盘文字里看不到）。本层不改它（`main.ts` 在依赖），`metrics.misses` 用正确的 `actorId` 归因；以后统一修的时候改 `recap.ts` 一行即可。
4. **`package.json` 未接**：按工单要求不接 `npm test`，`node test/report/run.mjs` 可独立跑。等 #24 合入后由 E 统一接。

## 怎么跑

```bash
node test/report/run.mjs
```

成功打印 `OK 30 checks` 并返回 0；任何一条失败打印 `FAILED n / m` 并返回 1。故意把 `pair-spear` 的 `spear` 出手数从 5 改成 6 跑一遍，会看到：

```
FAIL pair-spear 按兵器分列，合计与总数一致
     spear 出手数

     5 !== 6

FAILED 1 / 30
 - pair-spear 按兵器分列，合计与总数一致
```

退出码 1。
