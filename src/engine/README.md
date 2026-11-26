# 战斗引擎（A）

规则版本 `engine-0.1`，范围为首战结算。纯 TypeScript，无运行时依赖。

## 运行

```bash
node --test test/engine/*.test.ts   # 19 个用例，含 fixture 五组、补充斩杀与调距记账
node src/engine/replay.ts           # 回放六组路线并比对样例断言
node src/engine/replay.ts --route 2 # 只跑一条
node src/engine/replay.ts --sample  # 输出初始状态 + 两条路线记录，供 B/C 对接
```

需要 Node ≥ 22.18（直接执行 `.ts`）。仓库根 `package.json` 与 `tsconfig.json` 归 E，本模块不依赖它们。

## 入口

```ts
import { start, dispatch, view, parseBattleContent } from './src/engine/index.ts';

const content = parseBattleContent(json); // fixtures/first-battle.json 或 D 的卡表
let state = start({ mode: 'tutorial', seed: 1, content, battleId: 'first-battle' });
const result = dispatch(state, { type: 'play', cardInstanceId: state.hand[0].instanceId });
if (!result.accepted) showReason(result.reason, result.detail);
else state = result.state;
```

`state`、`content` 按只读使用；每次成功动作返回新状态。拒绝时返回 `accepted: false`、`reason`、`detail`，并原样带回传入的 `state`。

## 动作

| 动作 | 说明 | 主要拒绝原因 |
|---|---|---|
| `chooseStance(stance)` | 强劲 / 重劲 / 柔劲；首张牌前可换 | `cannotChangeStance` |
| `play(cardInstanceId)` | 出牌，按实例 ID 指定哪一张 | `outOfRange`、`notEnoughEnergy`、`stanceNotChosen`、`cardNotInHand` |
| `adjustDistance(direction)` | `near` / `far`，1 能量、每回合一次；教学局不可用 | `adjustNotAvailable`、`distanceBoundary`、`adjustAlreadyUsed` |
| `undo` | 撤回本回合的出牌或调距 | `nothingToUndo`、`battleOver` |
| `endTurn` | 提交回合，敌方按公开意图行动 | `battleOver` |
| `retryBattle` / `restart` | 同一配置重开（battleId 自动 `@n`） | — |
| `pickReward` | 首战版本未开放 | `notAvailable` |

## 状态与视图

- 事件（`state.log`）字段：`id / turn / actor / kind / cardId / cardInstanceId / distanceBefore / distanceAfter / damage / hit / hpBefore / hpAfter / result / note`。`kind` 为 `stance / play / adjustDistance / enemyRooted / enemyMove / enemyAttack / enemyMiss / result`。预告走 `view().intent`，事实走 `log`。
- `view(state)`：双方血量、距离、能量上限与余额、劲、当前意图及 `predictedDistance` / `predictedHit`、手牌 `playable` / `rejection` / `preview`（伤害、落点、是否致命、是否吃距离优势）、`canUndo`、`result`、`log`。不暴露 `undoStack`、`drawPile`。
- 卡实例 ID 形如 `whip#1`，按 手牌 → 抽牌堆 → 弃牌堆 顺序分配，同一数据与动作序列下稳定。

## 已实现规则

- 伤害 = 卡面基础 + 强劲 1 + 距离优势 2 + 探马枪特效 1；致命立即胜利并跳过后续位移与敌方行动。
- 距离优势：出牌兵器够得到、敌方兵器够不到时 +2，只在玩家出牌时结算。
- 定身：敌方行动步骤 0 取消位移，仍在原距离判定命中；敌方行动结束清除。
- 能量 = 劲上限 − 本回合已花费（出牌与调距）；换劲保留已花费，下限 0。
- 撤销恢复血量、距离、手牌、抽弃牌、定身、日志与事件计数，保留当前劲；回合提交与胜负为撤销边界，撤回过的动作不会进入日志。
- `parseBattleContent` 拒绝重复卡 ID、意图越界、起始牌缺定义、数值越界，错误信息带字段路径。

## 今天未覆盖（后续交接项）

- 抽牌补牌、卡手保底、洗回：`drawPile` / `discardPile` 目前只做记录与撤销恢复。
- 奖励选卡、三场串联与场间血量、巡弓手箭幕、铁锤将护甲/架势。
- 种子随机序列：`seed` 已存入 `setup` 并体现在 `battleId`，尚未驱动抽牌。
- `retryBattle` / `restart` 复用同一起手，不重新洗牌。

## 已知问题

- Windows 下 `node --test test/engine/` 会把目录当模块，须用 glob `test/engine/*.test.ts`。
- 击杀回合若此前已定身，`enemyRooted` 仍为 true（战斗已结束，不影响结算）。
- 事件不记录单次伤害的加成拆分，UI 预览在 `preview.damage` / `preview.advantage` 中体现。
