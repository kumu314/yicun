# 山地开放世界原型（本地验证）

状态：本地副本 `proto/mountain` 分支上已验证通过，**尚未合入主线**。真实仓库本轮零改动。

## 目标

在现有「驿站」战斗模式之外，加一个能自由行走、就地开打的连续山地模式：

- 一整座 512 × 512 m 的连续山体，不换场、不传送、不分块。
- 高低差参与战斗：兵器长度按三维距离折算，站在下方够不到上方。
- 能走、能跑、能跳、能攀、能游；掉下超过 5 m 会摔伤。
- 手机竖屏可玩。
- 清据点自动存档，死亡回到最近检查点。

## 结构

| 文件 | 职责 |
| --- | --- |
| `src/mountain/terrain.ts` | 高度场唯一真源。整数哈希 + 值噪声，2 m 网格、257 × 257 采样；山坡/三条支脊/冰蚀湖；`PATH_POINTS` 与 `pathSamples`；坡度阈值 `MAX_WALK_SLOPE`(46°) / `MAX_CLIMB_SLOPE`(78°) |
| `src/mountain/physics.ts` | `stepBody`：陡坡降速、台阶、攀爬、游泳、落地伤害；坡度阈值从 `terrain.ts` re-export，避免两处漂移 |
| `src/mountain/combat.ts` | `meleeReach` 三维折算、扇面结算、格挡、弓的抛物线、`updateAI` 六态与脱战回血 |
| `src/mountain/world.ts` | 六个据点、敌人 spawn、清剿判定、检查点与存档、玩家脱战回血 |
| `src/mountain/scatter.ts` | 确定性散布：松林成片、草甸留空、出生点 13 m 空地 |
| `src/mountain/main.ts` | Babylon 渲染、输入（键鼠 + 触屏）、HUD、`window.__mountain` 验收钩子 |
| `vite.mountain.config.js` | 山地独立单文件构建（`emptyOutDir: false`，与多入口的主构建分开） |

渲染与物理共用同一个高度场函数，所以「看得见的地面」和「站得住的坡」不会对不上。

## 关卡

六个据点由南向北串在一条山路上：

1. 山脚哨卡 `(0, 156)`
2. 松林伏击 `(24, 84)`
3. 溪谷渡口 `(-12, 2)`
4. 断崖隘口 `(-32, -42)`
5. 寨门 `(18, -92)`
6. 山顶寨 `(0, -148)`

清掉一个据点会写档、把检查点前移、回复 25 hp。五个据点之后是山顶的单挑。

## 战斗与平衡

- 敌人伤害按驿站原版口径：普通敌人 `damageScale 0.34`（一枪约 18），匪首 `0.4`（约 21）。
- AI 判断「够不够得着」用和结算同一个 `meleeReach(weapon, dy)`，不再用平地上的 `max`，因此陡坡上不会出现双方站桩空挥。
- 敌人只在确实拉开 14 m 以上才回血，玩家在 6 s 后以 3 hp/s 缓慢回复，据点回 25 hp。
- 追出据点 2 m 即回头（`leash = radius + 2`），玩家可以退到圈外喘气。

### 敌人绕行

`walkFighter` 每帧比较「想走的距离」和「实际走出的距离」：连续 0.28 s 走不动，就按地形挑一侧沿切线绕 0.85 s（能走加分、有树石扣分、上坡扣分）；同一处再卡住就换另一侧。这样敌人不会在陡坎、树干、木栅前拿胸口顶石头，而是自己找坡道上去。

## 据点地标

每个据点有一根 4.2 m 旗杆、一面按据点配色的旗、一座石火盆（火炭自发光）；寨门额外用两柱一梁加两列矮栅拼出一道门，立在玩家上山的那一侧。全部是程序化几何，不引入外部 GLB，栅栏合并成一个网格（6 个据点共 25 个网格）。


## 验收记录

本地 dev server：`npm run dev -- --port 5391`，页面 `/mountain.html`。

| 项目 | 方式 | 结果 |
| --- | --- | --- |
| 纯逻辑 | `node test/mountain/logic.mjs` | 35 项全绿（地形/物理/战斗/AI 绕行/存档） |
| 类型 | `npx tsc --noEmit` | 0 错 |
| 构建 | `npm run build` | 通过，`dist/mountain.html` 2.99 MB（gzip 743 kB） |
| 渲染冒烟 | `MOUNTAIN_HEADED=1 node scripts/mountain-check.mjs` | 通过：16 敌人 / 6 据点 / 1841 道具，移动 7.65 m，零报错 |
| 湖泊 | `probe-lake4.mjs` | 全周岸线 72/72 可走，入水即游泳，能自行上岸 |
| 全山通关 | `MOUNTAIN_HEADED=1 node scripts/mountain-campaign.mjs` | 从山脚 reset 起跑，六据点全部清完；三次独立跑分别为 1、2、0 次死亡，零报错 |
| 手机 | 390 × 844 + `hasTouch` | 摇杆推进 13.84 m、触屏出手、守/跳/攀/换均生效，HUD 不重叠 |
| 存档 | 清据点 → 死亡 → 重开 | 「继续上次」恢复位置/据点/血量 |

全山探针（`scripts/mountain-campaign.mjs`）一次连续跑完的实测轨迹：

```
foothill    CLEARED hp=100 deaths=0
pine-ambush CLEARED hp=53  deaths=0
creek-ford  CLEARED hp=91  deaths=0
cliff-pass  CLEARED hp=76  deaths=0
stockade    CLEARED hp=83  deaths=0
summit      CLEARED hp=68  deaths=0
end: missing=- deaths=0
```

## 已知限制

- 敌人只有局部绕行、没有全局寻路；绕不过去的长断崖还是会放弃追击（追出据点就回头）。
- 一次攀爬在 46° 以上陡坡只能上约 4.6 m（体力 100、消耗 16/s），掉下崖必须沿山路绕回。
- 没有音效、任务、对话；据点清除只有一行 HUD 文本。
- 性能只在开发机 headed 下短时看过，没做长时间帧率压测。
- 存档只写 `localStorage`（`yicun.mountain.save.v2`），不涉及后端与回放契约。

## 下一步（若继续）

1. 决定是否把 `engine/` 的武器表与山地共用，还是各自维护。
2. 据点清掉之后换成己方旗帜，现在旗色不随战况变。
3. 敌人绕行只做局部切线，长断崖仍会放弃；要更远的追击需要一张导航图。
4. 真机（iOS Safari / Android Chrome）各跑一遍触屏。


