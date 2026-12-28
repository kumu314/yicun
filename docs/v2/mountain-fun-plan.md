# 山地玩法：「可读不确定性 × 表达性精通」完整方案 v2（评审后修订）

日期：2026-12-22　状态：**v3.1 已实施 Wave 1（1a→1d 完成，`tempo`/`learning` 默认关）与 T2 坡地失衡（`slope` 默认关，按用户决定提前落地，跳过 Wave 2/试玩门先做武器线）；终审 GO；§12/§12.5/§12.6 为精确规格，Wave 2 仍待 3 人试玩门后决定**
范围：`src/mountain/` 山地模式；不改驿站/契约/回放。前文若与 §12 冲突，**以 §12（含 §12.5）为准**。

> 用户澄清：「好玩 100 倍 / 上瘾 100 倍」不是营销指标，而是逼我们跳出既定框架的思考工具。本方案把它落成可证伪的设计目标与分期，不做操控性成瘾机制。
>
> **v2 相对 v1 的路线变更（因一轮评审 P0）**：不再把「T1–T4/E1–E4/L1–L4 十二项平铺」当主轴；新增**巡山网**作为系统涌现主轴，**Wave 1 收缩为「读枪·滑步 + 死亡余韵复盘」纵切**。T2 坡地、L1 心得移出 Wave 1；L4 敌人记招删除；第一次进入永远固定编组，轮换只由清寨/回访驱动，不用死亡次数。

---

## 0. 目标翻译与反操控底线

| 口号 | 可观测目标 | 不算达成 |
|---|---|---|
| 更多不确定性 | 同一套操作在不同**站位/地形/巡逻时间/路线选择**下产生 ≥2 种可解释结果；玩家能说出「这次为什么不一样」 | 隐藏暴击、无前兆落空、无空间依据的随机闪避 |
| 更好玩 | 玩家打出**新动词/新顺序**（先截谁、逼到墙角再递枪、何时潜入/强攻），而不只是旧动作加数值标签；四把武器各有不可替代的开门/杀敌场面 | 枪仍是唯一最优；其它三把只在测试矩阵有意义 |
| 多巴胺上瘾 | 出招前有可读状态 → 有决策与反制 → 结果即时可读 → 失败给一句有证据的事实 → 世界在局内/局外回应；愿意主动再试 | 每日/签到/掉率/刷取、损失厌恶、弹窗打断、死亡计数羞辱、橡皮筋难度 |

健康成瘾只做五来源：**胜任感**（可学可复现）、**自主**（武器/路线/时机/先后）、**惊喜**（种子+系统涌现）、**掌控**（读状态与风险回报）、**被世界回应**（巡逻改线、守军变化、寨志）。

---

## 1. 现状诊断（实测）

- 四武器：剑 26/1.55 m/0.85 rad/0.80 s/DPS32.5；枪 52/3.15/0.35/1.487 s/DPS35；鞭 26/3.0/1.50 rad/1.32 s/DPS19.7；弓 24/12 m/0.12/1.653 s/DPS14.5。
- **病根 1：枪的承诺没有代价。** 枪 0.367 s 起手 + 窄扇面本应怕绕侧/贴身，但 AI 永远正面转向（`turnTo` 4.5 rad/s）、玩家鼠标瞄准，窄扇面几乎不落空；3.15 m 压过刀/盾/快刀手。
- **病根 2：固定据点是一次性谜题。** 同据点每次同编组、同站位、同顺序；清完一次就没有新决定。
- **病根 3：地形/天气只是布景。** 高度场只影响移动与 `heightScale` 0.86–1.16；雾雪只影响画面。
- **病根 4：失败不教学，胜利不被记住。** 死亡 0.9 s 自动回存档点；没有「这一下为什么死」；清寨只有旗/火/地图注脚。
- **工程现状**：单文件 gzip-6 959,037 B / 上限 1,048,576 B（余 89,539 B）；零外部资产；`terrain.ts` 高度场黄金哈希冻结；判定路径种子 PRNG；新玩法 flag 默认关；`logic.mjs` 75/75；`mountain-siege.mjs` 9 act；默认关 `campaign 4 600` 有效轮通过；5392 为外部静态服务（必须对账）。

---

## 2. 北极星与设计原则

**北极星**：让玩家在局内做「先打谁、在哪里打、什么时候递招」的决定，并清楚知道结果为什么发生。

1. **先新动词/新顺序，后数值**：能加「先截巡逻再打寨」就不靠加百分比；必须改武器规则时，先补现实里克制它的场景。
2. **随机只决定意图与情境，绝不决定结算**：命中/伤害/地形/弹反窗口零随机；种子只用于巡逻路线/守军切片/左右侧闪方向，且**状态先于结果**、事件可复盘、同种子可复现。
3. **预告 → 决策 → 结果 → 复盘** 四拍闭合；没有预告不做、没有信号不做、不能复盘不做。
4. **敌人头顶只说「敌人正在做什么」**（滑步/举盾/红刀/守锣/墙上）；地形与武器代价放在兵器栏/地图；不写「换剑/鞭压上或翻滚」这类战场指令。
5. **默认关 + 独立 flag + 单独回滚**；一次只上一个纵向切片；红则关 flag，不调数值救场。
6. **红线**：不改 `terrain.ts`、共享 `engine/weapons.ts` 数值、判定路径 `Math.random`、外部资产、`SAVE_KEY`/`SAVE_VERSION`/`migrateSave` 旧语义、既有中文文案/材质名/名牌文本、siege 冻结常量（3.2/7/5/1.5/5/2）；改人物 GLB 禁止。

---

## 3. 机制全景（修订后）

新增 flags：Wave 1 只加 `tempo`、`learning`（默认关）；Wave 2 加 `encounter`（巡山网/换防）；`all` 包含全部。URL `?flags=tempo,learning`、`?tempo=1`、`?lessons=1` 或运行时 `flags.set`。

### 3.1 主线 A：巡山网（`encounter`，Wave 2 起步）——系统涌现的不确定性

固定据点之上加**会流动的守军路线**：每次进山由种子（`seed("patrol", slice, saveFlags, progress)`）选 1–2 条可见巡逻路线，巡逻队带火把/名牌，在场景和小地图上都看得见，沿现有 `pathSamples` 山路移动。玩家可**截杀 / 放行 / 避开**：
- 截住信使（击杀）→ 邻寨少一名援兵或锣手读条延迟/不开门援兵；
- 放过去（它到达终点）→ 邻寨多一名守军或提前警戒（公开条件，不是隐藏惩罚）；
- 清掉某据点后，相邻巡逻路线与时刻改变（世界回应）。
- 规则公开、可复现、可复盘；不决定命中/伤害随机。

**Wave 2 最小切片 P1（松林→溪谷一条巡逻信使）**：
- 一条巡逻：2 个路点起止（松林下方 → 溪谷渡口），按游戏时间出发/到达；1 名 `patrol-messenger`（复用 Fighter + 新 `patrol` 行为：沿路点走，不主动追人；被攻击后逃跑/还手二选一；被击杀发 `patrol` intercepted；到达发 `patrol` arrived）。
- 结果：`intercepted` → 溪谷渡口少 1 名刀匪（或锣/援兵规则按实际据点）；`arrived` → 溪谷渡口多 1 名刀匪并在进场横幅说明「守军已有防备」。默认关/未触发时仍是原编组 16 人。
- 可见：场景名牌「巡山匪」+ 小地图一个移动红点（`map.ts` 已有敌点绘制，可复用）；toast/横幅一次说明；`encounter.patrol` 只读快照。
- 证伪：默认关 16 人/基线哈希不变；同种子同路线；击杀后邻寨编组变化与事件一致；到达后变化一致；两种结果都能通关（duel/campaign gated）；不靠死亡次数。

### 3.2 主线 B：一器一动词（`tempo`，Wave 3）——武器不是数值，是开山工具

每个据点 2–3 种进入方式，分别对应不同兵器；选兵器变成「我想怎么打进去」：
- 最小切片只做「一件兵器 × 一个据点机关」（例如：弓射断寨门侧路吊索，放下侧门/短梯；或剑砍断松林绊索/网；或鞭卷拉溪谷吊桥绳索）。由 Wave 2 后 PROBE 决定，不一次铺四把。
- 既有基础：弓已能射锣；寨门已有破门闩/破锣/侧路三选一。

### 3.3 战斗读招：`tempo`（Wave 1 只做 T1）

| ID | 机制 | 阶段 | 要点（评审后修订） |
|---|---|---|---|
| **T1** | **读枪·滑步**（原「错步」）：持枪时，正面 0.9–3.6 m 内、未硬直/未出招、且**斜后侧 1.9 m 落脚路径有路**的近战敌人进入「滑步」准备态（独立名牌小字「滑步」，仅持枪且 16 m 内显示）；玩家一旦起手刺击，准备态敌人在起手第一帧立即斜后侧移 18 tick（0.30 s，6.8 m/s），**实际滑开 ≥1.2 m** 才令这一次枪击对它落空（`slipSeq === attacker.attackSeq && slipMoved ≥ 1.2`）；斜后侧路径被岩壁/陡坡/深水/栅栏/其他战斗者/界外封死，或硬直/出招/收招中无法滑步 → 枪必中。滑步后 0.30 s 不能起手、不能再准备（可惩罚窗口）。左右方向：两侧都空时 `hashSeed(f.id,"slip",attackSeq) & 1 ? +1 : -1` 决定；单侧空强制该侧；不碰 `rngState`。 | **Wave 1** | 触发：`tempo` 开 + 玩家持枪起手；状态：`slipReady`/`slipT`/`slipSeq`/`slipMoved`/`slipExposed`；事件 `{kind:"sidestep", fighter, dir, attackSeq}`（音效 null）。`startAttack` 只给 `attackSeq` 自增；规划在 world 敌人循环（按 enemies 顺序预留中点/落点），侧移状态机在 `updateAI` 最前部（早退分支之前），直接 `stepBody` 横向移动，不走 `walkFighter`。反制：起手内换兵器取消（真实存在，0.2 s 冷却，不写进 HUD 指令）；或逼到侧后没有落脚处再递枪；或改用剑/鞭贴打。 |
| T2 | 坡地失衡（v1 的 0.30 rad 覆盖 68–96% 据点地面，已移出 Wave 1） | **已实施（2026-12-22，`slope` 默认关；先于 Wave 2 落地，规格见 §12.6）** | 阈值改为 0.42 rad 起、0.68 rad 封顶、半角最多 ×0.62；采样攻击者脚底 `slopeAt`；只作用刺击类（枪）；**对称**作用于敌我枪手；不作用于 `tryExecute`；HUD 只在持枪时给兵器栏「枪」槽加「坡」小标，不给敌人挂「坡」字；删除「站低处」这一假选项；先出实测坡度分布再定稿。定稿补充：只缩放武器表 `spec.halfAngle`，**保留既有 `+0.1` 容差**（平地有效半角 0.45 rad 不变、陡坡封顶 0.317 rad）；不改射程/伤害/冷却；实测分布见 `docs/v2/mountain-t2-slope-survey.json`。 |
| T3 | 甲胄相位 | Wave 3/4 | 只给无盾枪手/匪首；不与盾匪「举盾/破盾」叠两层；相位变化前 0.4 s 姿态预告，弹开用 `glance` 事件；鞭/重击/绕后有效。 |
| T4 | 一器一动词（取代条件加成表） | Wave 3 | 如 §3.2；不先做百分比加成；缠械类控制必须有同目标冷却（防 1.32 s 鞭永久定身）。 |

### 3.4 遭遇与节奏：`encounter`

- **P1 巡山信使**（Wave 2，见 §3.1）——主线。
- **P2 守军换防**（Wave 3）：按**清寨/回访**轮换（首次进入固定；`attempts` 不等于死亡次数、不驱动编组）；地图在进场前显示模板名；模板人数与总血量预算相近；不与 WP6 变体叠加成两套随机（盾/快刀是模板池成员）。
- **P3 战术意图**（Wave 4）：只有每种战术有独立动作/音效与可惩罚破绽才做（绕后/佯攻/压上/回拉），否则不做；不破导演 2 名额/0.7 s。
- **P4 天气感知**（暂缓）：先量 14/22 m 是否改变接敌决策；无天气专属目标不做。
- **P5 节奏重整**（暂缓）：没有明确可读动作与喘息拍就不做。

### 3.5 学习与回应：`learning`

| ID | 机制 | 阶段 | 评审后修订 |
|---|---|---|---|
| **L2** | **死亡余韵复盘** | **Wave 1** | **只认本次致命一击的显式证据**（`fatal`）：①红刀（`hit.unblockable`）②箭（`arrowHit`）③背后（`hit.fromBack`，真后锥 `angleGap > 2.2 rad`，仅未格挡 `hit` 写）④坠落（`landed` 扣血直接到 0）⑤援兵合围（仅 `fatal.kind==="melee"` 且致命一击来自已到场援兵 `*-rein-\d+$`；pending 永不计数）；`block` 致死 → `blocked` → null；优先级按此顺序，无证据**不输出**。载体：死亡页只显示 4–6 字短句（`#death-lesson`，随 `died` 填充、`respawn`/下次死亡清空）；回到检查点后 **2.6 s** 在独立非模态容器 `#afterthought` 显示完整一句 **5.5 s**（不挡操作、不用 toast 槽）；不记死亡次数；同句连续第 1、2 次显示完整句、第 3 次起只留死亡页短句；`#lessons-toggle` 总开关（默认开，localStorage `yicun.mountain.lessons`）。措辞：只陈述规则/事实 + 一个选项，无第二人称命令、无「下次/又/应该/必须/记得」。默认关时不发事件、节点为空且 `:empty{display:none}`。 |
| L1 | **寨志·战报**（原「招式心得」，移出 Wave 1） | Wave 2/3 | 清寨后**延迟 1.8 s** 在独立容器 `#chronicle` 显示一句**观察**（只报这一仗真实发生的非平凡事实，如「这一寨：白招被弹开 2 次。」「这一寨：锣没响，门就开了。」），不说教、不给祈使句；山顶不弹（写进归档）；已学不重发（`learned[]`）可选；绝不复用 `#toast`。 |
| L3 | 路线 chip + 清寨余韵 + 山海图寨志归档 | Wave 3/4 | 寨门四路代价前置一行 chip，每次接近只弹一次；清寨后锣/鼓停、环境音变轻；山海图据点下归档战报与复盘。 |
| ~~L4~~ | ~~敌人记招~~ **已删除** | — | 评审认定为隐性橡皮筋/针对玩家；「世界记得你」改由可见的巡山改线/守军换防表达（P1/P2），不跟踪玩家打法调隐藏难度。 |

---

## 4. 核心循环（修订后）

1. **进山前**：地图看已清据点、守军模板、巡逻路线与已学寨志。
2. **路上**：看见巡山信使（火把/名牌/小地图红点）→ 决定**截杀**（邻寨少一人/援兵慢）还是**放行**（邻寨有备）——这是本作新增的「先打谁、什么时候打」决定。
3. **接敌**：读敌人状态（滑步/举盾/红刀/守锣/墙上）与站位（背后有无岩壁、坡、窄处）→ 决定武器与先后。
4. **出招**：读枪滑步迫使玩家**先逼位/换短兵/换目标**，而不是站桩连刺；每一下都有可解释结果。
5. **结算**：清寨后旧反馈（旗/火/地图）+ 独立寨志观察（Wave 2/3）。
6. **失败**：死亡页短句 + 回检查点后一句有证据的余韵复盘（Wave 1）→ 很快再战。
7. **回访**：为换开门路线、看巡逻改线/守军换防、试新学的读招解法。

---

## 5. 武器生态目标（Wave 3 完成后）

| 武器 | 答案局面 | 吃亏局面 | 保留硬数值 |
|---|---|---|---|
| 枪 | 开阔地接敌第一下、敌人背靠死角/硬直/出招后收招、无甲 | 侧后有空间（滑步）、陡坡、甲正、被贴身 | 52 / 3.15 m |
| 剑 | 读不清时的稳解、贴身缠斗、弹反后追击 | 短、破不了盾/甲正 | 0.80 s / 0.85 rad |
| 鞭 | 破盾、破甲正、多目标、开山机关（拉绳） | 慢、被快刀连斩、重甲正面伤害低 | 1.50 rad / 破盾 |
| 弓 | 点杀锣手/墙上弓手/远端枪手、开山机关（射绳/铃） | 正面盾挡、箭袋稀缺、贴脸衰减 | 12 m / 自动瞄锣 |

---

## 6. 工程与验收护栏（评审后补全）

- **Flags**：Wave 1 只加 `tempo`、`learning`（`features.ts`，默认 false，`all` 包含；`?tempo=1`、`?lessons=1` 别名）；`World` 加 `tempoEnabled/learningEnabled` 与 `setTempoEnabled/setLearningEnabled`；`flags.set` 同步、不重填敌人、不清 `learned`；`tempo` 关闭时清进行中滑步计时。Wave 2 再加 `encounter`。
- **基线护栏（P0，已落）**：`scripts/mountain-baseline-guard.mjs` + `test/mountain/default-baseline.json`（2026-12-22 改动前冻结：轨迹哈希 `af3afb5c…`、敌编组 `fa010bd0…`、存档 `89f2f746…`、迁移 `04bc4ec4…`、构建 `8f0d3be1ab11` 959,037 B）。每次改动先跑它；新事件/字段若使 `savedHash` 变化必须在 Wave 1 计划内显式更新基线并说明。
- **产物对账护栏（P0，已落）**：`scripts/mountain-build-guard.mjs`（`checkBuild(base)` / CLI）读磁盘算 raw/gzip-6/sha256，并 `fetch(base/mountain.html?nocache=…)` 比对 HTTP 响应 sha256；不匹配抛错退出 1。新探针 `mountain-flow.mjs` 必须 `assertBuild` 并把 `diskSha256/httpSha256/match` 写报告；文档引用证据同时贴两边前 12 位。构建后先跑 guard。
- **存档**：`SaveData.learned: string[]`（Wave 1 仅此新字段）；`migrateSave` 缺省 `[]`、白名单清洗去重；`SAVE_KEY`/`SAVE_VERSION` 不变；`save()` 无论 flag 开关都写 `learned`（全空时键仍写，接受并更新基线）；`respawn` 保留、`reset` 清空、读档恢复；旧 v2/v3 档读入为 `[]`。
- **事件**：新增 `WorldEvent`/`CombatEvent` 项（`sidestep`/`deathLesson`/`respawn` 已存在）；`audio.ts` 的 `default:null` 不会让 tsc 报漏，故在 `logic.mjs` 显式断言新事件 `soundForWorldEvent` 返回 `null`、默认关不发出；`main.ts` 新分支只处理新事件，不碰旧文案。
- **静态扫描**：`lessons.ts` 必须无 `Math.random`，加入 `logic.mjs` 静态扫描名单；`terrain.ts` 哈希与 `engine/weapons.ts` 常量快照不动。
- **探针契约**：旧中文文案/材质名/名牌文本零改；`mountain-siege` 的 `GATES` 常量零改；新 UI 新容器/新 id（`#death-lesson`、`#afterthought`、`#lessons-toggle`、名牌独立 `<s class="slip-word">`），默认关空且隐藏；新探针 `scripts/mountain-flow.mjs`：headed、anti-throttle args、每 act 独立 context、`waitForFunction` 状态等待、`attackOnce` 按住直到 `phase !== "idle"`、记录 disk/http sha、load、视口、截图 sha、零 `pageerror`；判定全合取，不留「或」。
- **读红规则**：宿主负载 ≥70% 单轮记受污染；连续 3 个有效整轮失败才停；黄金哈希、`Math.random`、gzip 超顶、sha 不匹配是确定性失败，不能用受污染掩盖。
- **预算**：Wave 1 目标 gzip 增量 ≤ 8 kB（基线 959,037 B）；每子步记录 zlib level 6 增量；封顶 1,048,576 B 先于任何功能优先级。

---

## 7. 分期与 Wave 1 实施顺序

### Wave 1（本次开工范围）：读枪·滑步 + 死亡余韵复盘

> 精确参数、谓词、文案、时间窗与边界以 §12（含 §12.5）为准；本节只列子步与验收骨架。

**子步（每步一个 commit，可独立回滚）**
1. **1a 护栏/骨架（零行为）**：提交基线护栏、build guard、默认关基线 fixture；`features.ts` 加 `tempo`/`learning`；`World` getters/setters、`CombatWorld.tempo?`；`SaveData.learned` + migrate/save/reset；`__mountain.flags` 同步。验证：tsc、原 75 断言、基线 guard（savedHash 因 learned 更新并说明）、新 schema/flag 测试。
2. **1b L2 证据层 + `lessons.ts` 纯函数**：`CombatEvent.hit` 加可选 `fromBack?: true`（仅真时写）；world 记录 `fatal` 证据（近战/箭/坠落；红刀/背后；援兵激活），`died` 前生成 `deathLesson`；`lessons.ts` 判定表+优先级+无证据 null；`main.ts` 死亡短句 + 回检查点余韵句 + `#lessons-toggle`；测试：夹具、优先级、删除证据反证、默认关零事件/空文本、读档/重置。
3. **1c T1 读枪·滑步**：`Fighter` 字段（`attackSeq`/`slipSeen`/`slipSeq`/`slipT`/`slipDir`/`slipReady`/`slipExposed`）；`startAttack` 自增 `attackSeq`；world 敌人循环规划；`updateAI` 最前部状态机（侧移 `stepBody`、屏蔽转向/逼近/攻击）；`resolveMelee` 跳过 `slipSeq` 命中的目标；名牌独立 `<s class="slip-word">`；事件 `sidestep` + audio null 断言。测试：空间/状态资格、双世界全量重放、去掉侧移空间后必中（背靠障碍）、剑/鞭/弓不受影响、滑步后 0.30 s 不能起手、默认关零 rng 消费、运行时 toggle 清理、平地各距离带（1.5/2.5/3.0 m）枪落空、多敌顺序预留、换兵器诱滑。
4. **1d 浏览器探针 `mountain-flow.mjs` + 全量回归**：构建、guard、新探针（默认关/tempo/learning/运行时切换），`logic.mjs`、`mountain-siege` 9/9、`mountain-check`、`mountain-gong/clear/outpost/cg/character`、默认关 `campaign 4 600`（附负载读数）。

**Wave 1 验收（全绿）**
- `tsc --noEmit` 0；gzip 增量 ≤ 8 kB 且 < 封顶；基线 guard 的 trajectory/roster 不变（savedKeys/savedHash 因 `learned` 显式更新）。
- 原 75 条断言全过 + 新增 N 条（分开报告）：L2 五类+无证据+优先级+删除证据反证+默认关；T1 资格/落空/必中/方向复现/剑鞭不变/事件 null/默认关零 rng。
- `mountain-flow.mjs`：① 默认关无滑步字、无 `sidestep/deathLesson/chronicle` 事件、死亡页无短句/余韵；② `tempo` 开：真实持枪起手 → 准备态敌名牌「滑步」可见（独立节点）→ 起手内位置横向位移 ≥1.5 m → 该次枪击无 `hit`（目标 hp 不变），背靠障碍的对照敌人必中；③ `learning` 开：真实被近战从背后击杀（固定夹具，玩家背对、hp=1）→ 死亡页出现短句 `背后受敌`（立即读）→ 回检查点后 2.6–8.1 s `#afterthought` 出现完整句 `这一刀来自背后。` → 之后隐藏；红刀/箭/坠落/援兵等其余规则由 `lessons.ts` 逻辑夹具覆盖；④ 运行时 `flags.set("tempo"/"learning", on/off)` 生效且不重填敌人；⑤ 截图、零 `pageerror`。
- 默认关回归：`mountain-check`（16 人/259 网格）、`mountain-siege` 9/9、`gong/clear/outpost/cg/character`、`campaign 4 600` 有效轮。

**Wave 1 kill criteria（任一红即关 flag 回滚，不调数值救场）**
1. 默认关基线 guard / 任一旧探针红。
2. 无侧后空间（背靠障碍/硬直/出招）的敌人仍让枪落空，或剑/鞭/弓因滑步落空（任何一次非枪武器因滑步落空即红）。
3. 同一 `(id, attackSeq)` 左右方向不一致，或滑步依赖 `rngState` 历史/额外横移帧。
4. 滑步状态机在 `giveUp/无进展/脱战` 早退分支被冻结或走出地形。
5. 死亡句与 `fatal` 证据不符（删除该证据仍出同句即红），或出现第二人称命令句。
6. gzip 增量 > 8 kB 或封顶超限。

### Wave 2（Wave 1 验收 + 3 人试玩门后）：巡山网 P1 + 寨志 L1
- 一条巡逻信使（松林→溪谷）→ 截杀/放行改变溪谷编组；小地图红点 + 名牌；`encounter` flag 默认关；同种子复现；两种结果可通关。
- 寨志 L1 独立延迟容器（观察句、不说教、山顶不弹）。

### Wave 3：一器一动词（一件兵器×一个据点机关）+ T2 坡地（实测阈值）+ P2 守军换防（清寨/回访驱动）+ L3 归档。
### Wave 4：T3 甲胄相位 + P3 战术意图（有独立动作与破绽才做）+ 路线余韵音频。
### 删除/暂缓：L4 敌人记招（删除）；P4 天气感知（先量再做）；P5 节奏重整（无破绽不做）。

---

## 8. 怎么知道「更好玩」（可证伪度量）

- **机械门**：gated 双世界重放（同种子同结果、删空间必中、剑鞭不变）；原 duel 矩阵默认关不变；Wave 2 巡逻两结果编组差异可断言。
- **复现门**：同 `(id, attackSeq)` 方向一致；换保存/进度巡逻路线/编组至少一处不同。
- **复盘门**：致命证据 → 句子映射逐条夹具；删除证据反证；无证据 null。
- **真人门（未做，不得声称）**：3 名新玩家 ≥2 人能说出「这次为什么不一样」「我下次改什么」；不靠提示文字，能说出「把他逼到岩壁再递枪/换短兵」；≥2 人能说出某武器什么时候用；巡逻/换防被描述为「敌人换班/巡逻」而非「系统针对我」。
- **性能门**：低负载四场景+冷启动；高负载轮记受污染并附负载读数。

---

## 9. 风险登记（三轮评审汇总）

| # | 风险 | 等级 | 处置 |
|---|---|---|---|
| R1 | 5392 旧构建 vs 磁盘新读数 | 高 | `mountain-build-guard.mjs` 已落；新探针强制 assert；构建后先跑 guard |
| R2 | 错步几何不成立/可追瞄/换兵器取消起手 | 高 | 改为 T1 `slipSeq` 匹配 + `slipMoved ≥ 1.2` 实际滑开才落空 + 侧后空间资格 + 起始第一帧侧移 18 tick + 滑步后 0.30 s 露出；测试覆盖 1.5/2.5/3.0 m |
| R3 | 0.9 s 死亡页读不完/误归因 | 高 | L2 死亡短句 4–6 字 + 回检查点后独立余韵句；只认致命一击显式证据；无证据 null |
| R4 | 死亡即换编组/记招 = 橡皮筋/刷开局 | 高 | 删除 L4；首次进寨固定，轮换只按清寨/回访；`attempts` 不存死亡次数 |
| R5 | 默认关基线自证 | 高 | `mountain-baseline-guard.mjs` + fixture 已冻结于改动前；新事件/字段显式更新并说明 |
| R6 | 坡地阈值覆盖 68–96% 地面 | 中 | 移出 Wave 1；Wave 3 先出实测分布，阈值 0.42–0.68 连续、对称、兵器栏小标 |
| R7 | 名牌 `<u>` 撞槽 | 中 | 滑步用独立 `<s class="slip-word">`，默认关空且隐藏；不改旧 `<u>` 文案 |
| R8 | toast 单槽冲突 | 中 | L2 余韵/寨志用独立容器；不复用 `#toast`；旧优先级队列延后到 Wave 2 |
| R9 | 新文件 `Math.random`/静态扫描漏 | 高 | `lessons.ts` 加入扫描名单；新事件 audio null 断言 |
| R10 | 高负载探针假红 | 高 | 新探针状态等待+按住直到起手+anti-throttle+90 s 超时；负载 ≥70% 受污染口径 |

---

## 10. 评审记录与处置

### 10.1 第一轮无上下文评审（2026-12-22，三个独立评审）

| 评审 | 总判决 | 主要 P0/P1 | 处置 |
|---|---|---|---|
| 玩法设计评审 | 不通过：仍是十二项渐进补丁，没有新动词/新顺序；T1 先承诺再随机落空；T2 全域削枪；Wave 1 一削三提示；L4 橡皮筋 | P0-1 质变不足；P0-2 T1 不成立；P0-3 L2 不可读/证据不足；P1 T2/L1/E1/E4 | 采纳：新增主线 A **巡山网**（截杀/放行改变邻寨）；Wave 1 收缩为 T1 重做 + L2 重做；T2/L1 移出；L4 删除；E1 改用清寨/回访轮换；E3/E4 暂缓；T4 改为一器一动词。见 §3/§7 |
| 工程与测试评审 | 暂不满足开工：5 个 P0（基线自证、T1 几何不成立、落点不可执行、证据层缺失、S11 无实现） | P0×5；P1×10（阈值/共用 rng/名牌撞槽/toast/存档/事件静默/扫描/探针「或」/kill 可测化/campaign 无负载） | 采纳全部：基线 guard + build guard 已落；T1 改规则级+空间资格+独立种子派生；证据层/判定表写入 1b；子步 1a–1d 独立提交；kill criteria 全量化；见 §6/§7 |
| 玩家体验与伦理评审 | 方向可，但 T1 0.14 s 预告太晚、翻滚按不出、名字误导；0.9 s 死亡页装不下；L1 抢清寨高光；L4 接近操控；toast 单槽 | P0×4；P1 坡地并入枪槽/死亡措辞/延迟寨志/提示总开关/同屏总量/attempts 不作死亡次数/移动端 | 采纳：T1 改名「滑步」、准备态常驻可读、侧移第一帧开始、文案不写翻滚；L2 短句+余韵；L1 延迟独立寨志观察句；L4 删除；坡地武器槽小标；`#lessons-toggle`；见 §3/§6 |

### 10.2 第二轮复核与终审（2026-12-22）

**二轮复核（2 个无上下文复核，针对 v2 + §12 草稿）**

| 复核 | 主要 P0 | 处置（写入 §12.5） |
|---|---|---|
| 工程复核 | P0-1 平地 18 tick 位移 <1.5 m；P0-2 T1 资格/空间谓词未定义、平墙后不堵；P0-3 基线更新协议缺失；P0-4 L2 fatal 锁存/证据/优先级/开关不闭合；P1 事件不可观测、探针弱判定（含「或」） | 首帧给 6.8 m/s 横向初速、滑移 18 tick 断言 1.8–2.2 m；资格谓词 + 斜后侧三点（0.25/0.5/1.0）扫掠 + 单双侧强制/hash 映射；`--update-schema` 仅允许 schema 字段、`buildDrift` 只报告；`state.fatal` 首次跨零锁存、`block` 致死 null、优先级 red>arrow>back>fall>reinforce>null；main 增 `__mountain.events`；探针全合取 |
| 玩法与体验复核 | P0-A 规则级无条件落空会出现「没滑走却穿模落空」；P0-B T1 前兆不足、换兵器取消起手未定位；P0-C 背后锥角过宽、援兵定义误收待出发/坠落 | `resolveMelee` 跳过条件改为 `slipSeq` 匹配且 `slipMoved ≥ 1.2`；姿态前倾 0.12 rad + 兵器压低 / 独立 11.5 px 蓝白药丸「滑步」 / 真实位移三通道；`fromBack` 真后锥 `>2.2 rad`；`reinforce` 仅认已到场 `*-rein-\d+$`；余韵 +2600 ms 显示 5500 ms、同 id 连续第 3 次只留短句 |

**终审（1 个无上下文终审，2026-12-22）**：总判决 **GO：可以开始 Wave 1，按 1a→1b→1c→1d 顺序提交**。确认全部 P0 已在 §12/§12.5 回填、kill criteria 可量化、无新增阻断；遗留旧段落与 §12.5 的数值/口径冲突按 §12.5 清理（0.25→0.30 s、3.4→3.6 m、规则级无条件落空→实际滑开 ≥1.2 m）。

**施工记录（2026-12-22，全部未推送）**

| 子步 | 提交 | 结果 |
|---|---|---|
| 1a 骨架 | `e1d19e0` | `tempo`/`learning` 默认关、`learned` 存档通路；基线 `--update-schema` 仅更新 `savedKeys/savedHash/migratedHash`，trajectory/roster 不动 |
| 1b L2 | `ee0211d` | `lessons.ts` 判定表/冻结文案；`fromBack` 真后锥、`block.damage`；`fatal` 锁存、`deathLesson` 事件、`#death-lesson`/`#afterthought`/`#lessons-toggle`；logic 79/79 |
| 1c T1 | `0c1f6b3` | 滑步字段/资格/顺序预留/首帧 6.8 m/s/18 tick/0.30 s 露出/实际位移落空/独立滑步牌/姿态；logic 83/83 |
| 1d 验收 | `bdba9ac` / `df3983d` | logic **88/88**；`mountain-flow.mjs` **5/5**（默认关/tempo/剑不滑/learning/重复抑制与运行时 flag）；build raw 3,784,749 / gzip-6 962,813 B（增量 +3,776 B，余 85,763 B）；HTTP=磁盘 sha `32f06e340b90…`；`mountain-siege` 9/9；`check/gong/clear/outpost/cg/character/moves/training/save/feedback` 全过；默认关 `campaign 4 600` 见 `mountain-proto.md` §2.11 记录；`mountain-enemies` 仅剩 2 项历史过期阈值（`baselineMeshes=259`、`wp6 gzip ≤15 kB`；已在 41f2973 旧构建复现为同一失败），玩法项 `swiftCombo` 已改用状态等待观察完整 2→1→0 连招并通过 |
| 2 T2 坡地 | 本提交 | 用户决定跳过 Wave 2/试玩门先做 T2（偏离记录：仍保持 Wave 2 待试玩门）。先出实测 `scripts/mountain-slope-survey.mjs` → `docs/v2/mountain-t2-slope-survey.json`：0.42 起/0.68 封顶保留（各据点 >0.42/>0.68 占比见 §12.6；主路仅 0.3% >0.42、max 0.424）。`combat.ts` 加 `SLOPE_START/FULL/CONE_MIN`、`spearSlopeScale`、`CombatWorld.slope`、`resolveMelee` 只缩 `thrust` 的 `spec.halfAngle`（保留 `+0.1` 容差）、`tryExecute` 不动；`features.ts` 加 `slope`（`?slope=1`/`?flags=all|slope`）；`world.ts` `slopeEnabled/setSlopeEnabled`（不重填敌人、不消费 rng）；`main.ts`/`style.css` 枪槽独立 `<s class="slope-mark">坡</s>`。logic **91/91**（+3）；新探针 `mountain-slope.mjs` **4/4**（默认关/「坡」小标/真实挥击对比/非刺击）；build raw 3,785,790 / gzip-6 **963,128 B**（增量 +4,091 B，余 85,448 B）；HTTP=磁盘 sha `dc475f9b4af0…`；基线 guard 5 项 true；默认关 `campaign 4 600` 有效轮六据点全清（1 死，终点 `(-3.2,-157.7,137.1)`，`errors []`；100% 负载首轮卡 creek-ford 4 死已记受污染）；回归见 `mountain-proto.md` §2.12 |

---

## 11. 开工判据

- 一轮评审的全部 P0 已在 v2 回填（见 §10.1）；二轮无上下文复核确认无新增 P0（或 P0 已回填）。
- 基线护栏与产物对账护栏已落盘并通过（`mountain-baseline-guard.mjs`、`mountain-build-guard.mjs`；磁盘/HTTP sha 一致）。
- Wave 1 范围（T1 + L2）、子步、验收、kill criteria 均在评审后保持成立，且不含已删除/暂缓项。
- 满足后才改代码；按 1a→1b→1c→1d 顺序提交，每步后跑基线 guard 与相关测试；任一 kill criteria 命中即关 flag 回滚。

---

## 12. v3 精确规格（二轮工程复核 P0 回填，覆盖前文冲突）

### 12.1 T1 读枪·滑步：逐条钉死

**状态字段（`combat.ts` `Fighter`，`makeFighter` 必填初始化）**

| 字段 | 初值 | 含义 |
|---|---|---|
| `attackSeq` | 0 | 每次 `startAttack` 通过全部前置检查真正进入 windup 时 `+1`（含 AI、陪练木人）；不碰 `rngState`/计时/返回 |
| `slipSeen` | 0 | 已对该 `player.attackSeq` 评估过滑步 |
| `slipSeq` | 0 | **哨兵 0**；`>0` 且等于 `attacker.attackSeq` 才在 `resolveMelee` 跳过该目标 |
| `slipT` | 0 | 侧移剩余秒（18 tick = 0.30 s） |
| `slipDir` | 1 | 本次侧移方向 +1/-1 |
| `slipStartX` / `slipStartZ` | 0 | 本次滑步触发时坐标（算 `slipMoved`） |
| `slipMoved` | 0 | 相对触发点的实际水平位移（`resolveMelee` 要求 ≥1.2 m 才跳过失空） |
| `slipExposed` | 0 | 滑步结束后的 0.30 s（18 帧，§12.5）露出，期间不能起手、不能再进入准备态 |
| `slipReady` | false | 仅作读数/名牌：当前状态与侧后空间满足准备条件（每帧由 `updateAI` 刷新；`tempo` 关恒 false） |

**规划位置与顺序**：`world.update` 敌人循环里，**只对即将进入 `updateAI` 的近战敌人**（已排除 `flee / posted / gong-ringer / skipAI 潜行 / 弓手 / training / dead`）在调用 `updateAI` 之前调用 `planSlip(enemy, player, enemies, terrain)`，同帧紧接着 `updateAI` 执行状态机。玩家起手（缓冲兑现或直接起手）在敌人循环之前，同帧可感知。`state.died` 或 `player.hp <= 0` 时不规划。

**资格谓词 `slipReadiness(f, player, fighters, world) → { ready, dirs }`（纯函数，`tempo` 由调用方保证）**
1. 状态：`f.phase === "idle" && f.stagger <= 0 && f.cooldown <= 0 && f.slipT <= 0 && f.slipExposed <= 0 && !f.posted && f.weapon !== "bow" && !f.kind.startsWith("training") && f.kind !== "gong-ringer"`。
2. 威胁关系（仅用于实际触发与名牌显示，不用于 `slipReady` 本身）：玩家持枪、`f` 在玩家前方 `angleGap(atan2(dx,dz), player.yaw) <= 0.9 rad`、水平距离 `0.9..3.6 m`、玩家 `hp > 0 && phase === "windup"` 时评估触发；名牌显示条件 = `slipReady && 玩家持枪 && 距离 <= 16 m`。
3. 侧后空间（斜后侧扫掠）：设 `away = normalize(f - player)`，`left = (away.z, -away.x)`；方向 `dir∈{+1,-1}` 的落脚向量 `v = normalize(left*dir*0.88 + away*0.47) * 1.9 m`。对 `f.pos + v*0.5` 与 `f.pos + v*1.0` 两点检查：
   - 在 `WORLD_HALF-6` 界内；`walkableAt` 且 `!inWater`；`slopeAt <= 0.35 rad`；`!blockedAt(x,z,0.42)`（含散点、山顶寨墙、寨门/短栅翼）；`heightAt` 与敌脚高差：中点 `<=0.35 m`、落点 `<=0.45 m`；落点/中点 0.7 m 内无其他存活 Fighter（不含自己）。
   - 两点都过才算该 `dir` 可用（占用半径 0.75 m，含 §12.5 的顺序预留）。`dirs` 为空 → `ready=false`；单侧空 → `dirs=[该侧]`；双侧空 → `dirs=[+1,-1]`。
4. `dir` 选择：单侧空强制该侧；双侧空 `hashSeed(f.id, "slip", attackSeq) & 1 ? +1 : -1`（无状态派生，不消费 `rngState`，与横移抽签历史/帧数无关）。

**触发与状态机**
- `planSlip`：玩家 `phase==="windup" && weapon==="spear"`，目标在威胁关系内，`f.slipSeen !== player.attackSeq`；先置 `f.slipSeen = player.attackSeq`；若 `slipReadiness` 有可用 `dir` → 置 `f.slipSeq = player.attackSeq`、`f.slipT = 0.30`、`f.slipDir = 选边`，推 `CombatEvent {kind:"sidestep", fighter:f.id, dir:f.slipDir, attackSeq:player.attackSeq}`。**第一帧即给横向初速**：`f.body.vx/vz = vHat * 6.8`（绕过 34 m/s² 加速，平地 18 tick ≈ 2.04 m；合格地形坡度 ≤0.35，最慢约 1.8 m）；随后每 tick 直接 `stepBody(f.body, {forward:1, right:0, yaw: moveYaw, sprint:true, jump:false, climb:false}, world, dt)`，不走 `walkFighter`、不触发 detour/stall。
- `updateAI` **最前部**（`if (f.dead) return` 之后、`giveUp/无进展/脱战/弓手` 全部早退之前）：
  - `slipT > 0`：`slipT -= dt`；`slipReady=false`；按上式横向移动并 `turnTo(f, 面向玩家, dt, 8)`；归零时 `slipT=0; slipExposed=0.30`；`return`。
  - `slipExposed > 0`：`slipExposed -= dt`；`slipReady=false`；`return`（不起手、不逼近；可 minor 面向玩家）。
  - 否则每帧刷新 `slipReady`（`tempo` 开时算，关时 false），再进入原 AI。
- `resolveMelee`：在 `target === attacker || dead || 同队` 之后、`hits++` 之前：`if (target.slipSeq > 0 && target.slipSeq === attacker.attackSeq) continue;`（不污染多目标衰减、不影响 `tryExecute`、默认直调测试 `attackSeq=0` 不误伤）。多敌同帧各自独立评估；被滑目标跳过，同次挥击的其他未滑目标照常命中。
- 反制与真相：起手内切兵器会取消本次枪击（`world.ts` 既有 `phase="idle", cooldown=0.2`），敌人仍付 18 tick + 0.30 s 露出——这是正当的反制/诱滑；不锁 `aimYaw`；不写战场指令文案。滑步期间若玩家死亡/切图/`respawn` 自然结束。
- 运行时 `setTempoEnabled(false)`：对所有 Fighter 清 `slipT/slipExposed/slipReady/slipSeq/slipSeen`（保留 `attackSeq` 单调）；`setTempoEnabled(true)` 不消费随机、不重填敌人。
- 名牌：`addActor` 的 `tag.innerHTML` 追加独立节点 `<s class="slip-word"></s>`（默认空文本，CSS `.enemy-tag s.slip-word { text-decoration:none; ... } .enemy-tag s.slip-word:empty { display:none; }`）；每帧 `render` 只在 `f.slipReady` 且玩家持枪且距离 ≤16 m（或 `f.slipT>0` 显示本次滑步）时写「滑步」，否则清空；不碰 `<u>` 及既有状态字；`tempo` 关不显示。
- 事件 `sidestep` 加入 `CombatEvent` 联合；`soundForWorldEvent` 测试断言返回 `null`。

**验收读数**：平地合格地形 18 tick 横向位移断言 `1.8..2.3 m`（探针只断言 ≥1.5 m 状态可见）；背靠障碍夹具：在真实地形/寨墙上冻结至少一组坐标，使两侧 `dirs` 为空（`slipReady=false`），同一位置枪刺必中；两侧空时同 `(id, attackSeq)` 方向恒定；同一次挥击只滑一次；`slipExposed` 内 `startAttack` 返回 false、结束后可起手；剑/鞭/弓不产生 `sidestep`；默认关 `rngState/strafe/事件/位置` 与基线逐位一致。

### 12.2 L2 死亡余韵复盘：证据、优先级、文案、载体

**致命证据锁存（`world.update`）**：每 tick 在玩家移动/战斗/箭矢全部结算后、`died` 检测前，若 `prevHp > 0 && player.hp <= 0 && !state.died`，锁存一次 `state.fatal`（之后 0.9 s 死亡保持期冻结，不因补刀覆盖；`respawn/reset` 清空）：
- 本 tick `combat` 中最后一条 `target === player.id` 的伤害事件：
  - `arrowHit` → `{kind:"arrow"}`；
  - `hit` → `{kind:"melee", unblockable: !!e.unblockable, fromBack: !!e.fromBack}`；
  - `block`（格挡仍被打死）→ `{kind:"blocked"}`（无对应 lesson，`diagnoseDeath` 返回 null，测试锁死）；
  - 无战斗事件且本 tick `landed` 事件伤害把 hp 打到 ≤0 → `{kind:"fall"}`；
  - 其余 → `null`。
- 环境标志（§12.5 覆盖）：`reinforce` 仅当 `fatal.kind==="melee"` 且 `fatal.attacker` 为已到场援兵实体（`/-rein-\d+$/`）才成立；`pending` 永不计数。
- `fromBack` 只在 `combat.ts` `resolveMelee` 未格挡 `hit` 分支写出：`fromBack: angleGap(atan2(-dx,-dz), target.yaw) > 2.2 ? true : undefined`（真后锥，约背后 ±54°）；`block/parry/shieldBlock/execute` 不写。
- `deathLesson` 事件载荷：`{kind:"deathLesson", lessonId: DeathLessonId}`；**文案表只在 `lessons.ts`**；`world.ts` 只调 `diagnoseDeath(fatal)` 拿 id，main 查表渲染。无证据不发事件、不显示。

**判定表与优先级（`lessons.ts` 纯函数，`DeathLessonId` 白名单）**

| 优先级 | 条件 | id | 短句（死亡页，≤6 字） | 完整句（回检查点后余韵，禁第二人称/下次/又/应该/必须/记得） |
|---:|---|---|---|---|
| 1 | `fatal.kind==="melee" && unblockable` | `red` | 红刀难挡 | 红刀不能格挡。翻滚可穿过，或退出刀圈。 |
| 2 | `fatal.kind==="arrow"` | `arrow` | 远处冷箭 | 这一箭来自弓手。掩体可挡，也可先射弓手。 |
| 3 | `fatal.kind==="melee" && fromBack` | `back` | 背后受敌 | 这一刀来自背后。 |
| 4 | `fatal.kind==="fall"` | `fall` | 失足坠落 | 摔落会受伤。下坡可走缓坡或石阶。 |
| 5 | `fatal.kind==="melee" && reinforceActive`（直接死因优先于环境；坠落不会误判为援兵） | `reinforce` | 援兵合围 | 锣响七秒后援兵到场。可先射锣或杀锣手。 |
| — | 其它（含 `blocked`、正面普通近战、无事件） | `null` | — | — |

**载体与生命周期**
- `#death` 内新增 `<p id="death-lesson"></p>`；默认空且 CSS `:empty{display:none}`；`deathLesson` 事件到达时写短句；`died` 正常显示 0.9 s（不改时长、不加按钮/计数）；`respawn` 清空；下次 `died` 先清再填。
- 新增独立容器 `<aside id="afterthought" aria-live="polite"></aside>`（非模态、不挡输入、不占 `#toast`）；`respawn` 时若存在待显示完整句且开关开：**2600 ms** 后填入并加 `.show`（错开 2.4 s 的重生 toast），再过 `5500 ms` 移除（§12.5）；由 main 的 `setTimeout` 管（保存 timer id）；下次 `died`/`respawn` 早到/打开地图/结局/切 flag/关开关时清 timer、清文本并移除 `.show`。
- **重复抑制**：只用会话内存 `lastLessonId`/`repeatCount`；同 id 连续第 1、2 次显示余韵完整句，第 3 次起只保留死亡页短句（短句仍显示）；换 id 重置；刷新页面重置；不写存档、不计死亡次数。
- **总开关** `#lessons-toggle`（开始页 `.quality` 组，样式同 `#easy-toggle`）：**仅当 `flags.learning` 开时可见**（默认关隐藏，不改变默认画面）；localStorage key `yicun.mountain.lessons`，默认开（`!== "0"`）；关闭时：`learning` 仍可发事件（`__mountain.events` 可验）但 main 不显示短句/余韵并立即清空/清 timer；重开立即生效；`reset` 不清该偏好。
- `learning` 关：world 不生成 `deathLesson` 事件；两节点空且不可见；`#lessons-toggle` `hidden`。
- `learned: string[]`：Wave 1 **仅建字段与迁移/保存/重置通路，不写入任何 id**（L1 在 Wave 2 才写）；`migrateSave` 缺省 `[]`、当前用 `uniqueStrings` 去重清非字符串（Wave 2 有 L1 id 后再加白名单）。
- 文案机械测试：短句长度 4–6 字；完整句不含 `/你|下次|又|应该|必须|记得/`；每 id 文案与表逐字相等；删除证据反证（去掉 unblockable/fromBack/arrow/fall/reinforce 任一条件后必须落到下一优先级或 null）；同 tick 多次命中以最后一条为准、补刀不覆盖。

### 12.3 基线护栏更新协议与事件可观测

- `mountain-baseline-guard.mjs` 已加 `--update-schema`：只有当 `trajectoryHash`、`rosterHash` 与 fixture 逐位相同才允许更新 `savedKeys/savedHash/migratedHash`，否则拒绝；普通校验同时检查这 5 项，并输出 `buildDrift`（构建读数变化只报告不判红）。**1a 改 `learned` 后必须用 `--update-schema` 并贴输出**；1b/1c/1d 不得再动 schema 哈希（除非显式评审）。
- `main.ts` 增加只读事件历史 `__mountain.events`（`handle` 里 push，保留最近 120 条，返回浅拷贝/摘要），供探针断言 `sidestep/deathLesson` 是否发出、默认关是否零发出；不改世界行为。
- 新探针 `mountain-flow.mjs` 全合取：
  - 启动先 `checkBuild(base)` + `assertBuild`，报告写 `diskSha256/httpSha256/match/raw/gzip6`；
  - 默认关：`__mountain.flags.all.tempo===false && learning===false`、所有 `.slip-word` 空且不可见、`#death-lesson/#afterthought` 空且不可见、`#lessons-toggle` 隐藏、`events` 中无 `sidestep/deathLesson`、零 pageerror/console error；
  - `tempo` act（`?tempo=1` 或 `?flags=tempo`）：真实持枪起手，准备态敌人 `.slip-word` 显示「滑步」且位置横向位移 ≥1.5 m、`events` 含对应 `sidestep` 且 `attackSeq` 匹配、该次 `swing` 后目标 hp 不变且无 `hit`；**同一敌人立刻再刺一枪（仍在 `slipExposed` 内不能再滑）必中且 hp 下降**（同场景对照，不靠「或」）；剑不产生 `sidestep`；背靠障碍/无侧后空间 `slipReady=false` 必中由逻辑测试覆盖（headed 不做复杂墙后摆位）；
  - `learning` act（`?lessons=1`）：把玩家放到单个近战敌人背后（玩家背对、hp 置 1 的固定夹具），真实被命中致死（`back` 规则）→ 0.9 s 内 `#death-lesson` 文本等于 `back` 短句且可见；`respawn` 后 **2.6–8.1 s** 内 `#afterthought` 文本等于 `back` 完整句且 `.show`；`8.2 s` 后隐藏；`#toast` 未被该文案占用；`#lessons-toggle` 可见，点击关闭后同样死亡不出现短句/余韵且 localStorage 持久化；`events` 含 `deathLesson{lessonId:"back"}`（红刀致命放逻辑夹具，headed 不追匪首红刀）；
  - 运行时 `flags.set("tempo"/"learning", on/off)`：生效、不重填敌人（id 列表不变）、关闭 `tempo` 清滑步状态；
  - 报告记录视口/DPR/档位/渲染器/帧数/可见性/负载/截图 sha256。

### 12.4 二轮工程复核处置表

| 二轮工程 P0 | 处置 |
|---|---|
| P0-1 18 tick 位移 <1.5 m | §12.1 首帧给 6.8 m/s 横向初速；合格地形坡度 ≤0.35；逻辑断言 1.8–2.3 m、探针 ≥1.5 m |
| P0-2 资格/空间谓词未定义、平墙后不堵 | §12.1 钉死状态/威胁关系/斜后侧扫掠向量与三点检查/单双侧选边/hash 映射；背靠障碍 = 斜后侧落点/中点被 `blockedAt` 等挡住 |
| P0-3 基线更新协议 | §12.3 `--update-schema` 仅允许 schema 字段变、stable 变即拒绝；fixture 已用新协议重冻结；buildDrift 只报告 |
| P0-4 L2 fatal 锁存/证据/优先级/文案/开关 | §12.2 首次 `>0→≤0` 锁存冻结；`block` 致死→null；优先级 red>arrow>back>fall>reinforce>null；载荷只发 `lessonId`；文案表+禁词测试；toggle 仅 learning 开时可见；afterthought timer/重复计数规则写死 |
| P1 事件观测/探针弱判定 | §12.3 `__mountain.events`；探针全合取（无「或」）；head 只做状态可观测，精确 tick 归逻辑测试；红刀致命放逻辑夹具，探针用背对近战夹具 |

### 12.5 二轮玩法与体验复核 P0 回填（覆盖 §12.1/12.2 冲突处）

**A. T1 的落空以「实际滑开」为条件，不再规则级无条件跳过**
- `resolveMelee` 跳过条件改为：`target.slipSeq > 0 && target.slipSeq === attacker.attackSeq && target.slipMoved >= 1.2`。`slipMoved` 在滑步状态机每帧记录「相对触发点 `slipStartX/Z` 的位移」，实际被挡/被占住导致走不动时 `<1.2` → **不跳过，枪命中**（不会出现“没滑走却穿模落空”）。
- 空间模型改称「**侧后有路**」：`dir` 可用 = 斜后侧扫掠的三点（0.25 / 0.5 / 1.0 倍落脚向量，落脚长度 1.9 m；向量 `normalize(left*dir*0.88 + away*0.47) * 1.9`）都满足 §12.1 的界内/可走/不水/不陡/不撞/高差；不再宣称“背靠一棵树/浅栅栏必中”，只有斜后侧落脚路径被岩壁/崖边/陡坡/深水/栅栏/角落/窄道/其他战斗者封死时才不能滑。Plan/文案统一用「侧后没有落脚处」。
- 时间单位统一为 **60 Hz 主循环帧**（`STEP = 1/60`）；枪 windup 22 帧（0.367 s，对应武器表 30 Hz 的 11 tick 是另一套口径，不混写）。滑步 18 帧（0.30 s），结束 `slipExposed = 0.30 s`（18 帧）。首帧把横向速度设为 `6.8`（`body.vx/vz`）后按 `stepBody` 走，平地 18 帧约 2.0 m；资格要求坡度 ≤0.35 rad（缓坡速度系数 ≥0.88）→ 位移 ≥1.8 m；逻辑断言平地 1.8–2.2 m，探针只断言 ≥1.5 m。
- 多敌同时滑步：按 `enemies` 数组顺序**顺序规划并预留**；每名先按 hash 选首选侧（单侧空强制），若该侧路径/落点被已规划者预留或静态障碍占用则试另一侧，两侧都不行则不滑（不置 `slipSeq`）；`slipReadiness` 接受 `reserved` 列表并把其他存活 Fighter 计入占用（中点/落点 0.75 m 内）；预留落点与中点；不允许穿过玩家（落脚向量恒含远离分量）。

**B. T1 的可读前兆 + 换兵器取消的定位**
- 前兆三通道：① **姿态**：`pose()` 在 `f.slipReady || f.slipT>0` 时让该敌人**上身前倾约 0.12 rad + 兵器尖压低**（视觉用平滑插值，不改判定）；② **醒目牌**：`.enemy-tag .slip-word` 为 11.5 px 蓝白描边药丸（不是 9.5 px 裸字），仅持枪且距离 ≤16 m / 滑步中显示；③ **真实位移**（滑步本身）。首次遭遇不弹长教程；`__mountain.events`/截图作为可读性证据。
- 换兵器取消起手是**正式反制之一**（诱滑）：枪起手第一帧就能切短兵（0.2 s 冷却）；但滑步是**斜后侧 1.9 m**，剑（1.55 m）必须随步跟近才够得着，鞭（3.0 m）可在贴近距离直接惩罚；0.30 s 露出窗口只奖励预判者，不构成无脑连按。`slipExposed` 内不能起手、不能再进入准备态。验收：逻辑断言切兵器取消后敌人仍完成滑步并进入露出；露出内 `startAttack` 返回 false；0.30 s 后恢复；不锁 `aimYaw`。
- 档位/尺寸：`.slip-word` 在移动端同样可读（不应小于 10.5 px）；不与 `<u>` 状态字共用节点/样式。

**C. L2 的因果顺序、背后锥角与援兵定义**
- **先定致命事件，再定文案**：world 按事件顺序累计伤害，找到把玩家 hp 从 `>0` 打到 `≤0` 的**那一条** `hit/arrowHit`；格挡致死（`block`）→ `blocked` → `diagnoseDeath` 返回 `null`；坠落在本帧 `landed` 扣血直接到 0 → `fall`。同一帧后续事件/补刀不覆盖已锁存的 `state.fatal`。
- **背后用真后锥**：`hit.fromBack` 仅在未格挡 `hit` 中写；`fromBack = angleGap(atan2(-dx,-dz), target.yaw) > 2.2`（约朝向背后 ±54° 内），侧面不再算背后；`block/parry/shieldBlock/execute` 不写。
- **援兵合围只认已到场援兵造成的致命一击**：`fatal.kind==="melee" && fatal.attacker 匹配 /-rein-\d+$/`（`stockade-rein-*` / `summit-rein-*` 已到场实体）才满足；`pending` 永不计数；普通守军正面砍死 → `null`；坠落不会出援兵句。
- 优先级表更新（§12.2 表）：1 red（unblockable）→ 2 arrow → 3 back（真后锥）→ 4 fall → 5 reinforce（仅到场援兵致命一击）→ `null`；`blocked`、正面普通近战、无证据均 `null`，死亡页/余韵均不显示。文案表沿用 §12.2 五句（已冻结），机械禁词测试 `/你|下次|又|应该|必须|记得/` 照跑。
- **余韵句与重生 toast 错开**：`respawn` 后 **2600 ms** 才在 `#afterthought` 显示完整句（此时 `回到最近的检查点` 2.4 s toast 已结束），显示 5500 ms；`died` 早到 / 打开地图 / 结局 / 关开关 / 关 flag / `reset` 时立即清 timer 与文本；`#afterthought` 固定在上方安全区（top 约 64–76 px，居中，不占底部摇杆/攻击键区，不设 assertive aria-live）。探针时间窗改为 `respawn+2.6s..+8.1s` 内可见，`+8.2s` 后隐藏。
- 总开关 `#lessons-toggle` 仅 `flags.learning` 开时显示；关闭时清空当前短句/余韵并取消 timer；`learning` 关不显示；默认关零可见变化。

**D. 巡山网（Wave 2，非 Wave 1 阻断，但开工前写死）**
- 出发锚点：**清掉山脚哨卡（或玩家首次进入松林边缘）** 时信使才从松林下方出发；主路径上至少 15 m / 5 s 可见决策窗口；小地图画路线+终点+剩余距离；首次遭遇横幅写明「截杀 → 溪谷少 1 名刀匪；放行 → 溪谷多 1 名刀匪」；结果发生时 toast/横幅确认一次，并在到达溪谷进场时说明「守军已有防备（+1）」或「信使被截（-1）」。
- 取舍：截杀不严格优于放行——信使被攻击后**只向溪谷逃跑**（不还手、不反方向消失），必须在到达前击杀才算 `intercepted`，否则仍 `arrived`；放行保留气血/时间并在地图上标出溪谷入口与巡逻路线（侦察收益）。只有 `intercepted` 与 `arrived` 两个终局，没有“打一下赶走”的第三种。
- 结果持久化：`patrol` 结果写入存档 v3 加法字段（走 `--update-schema` 协议）或在 `respawn/fillEnemies` 中确定性重放；要求「截杀→死亡→重生仍少 1 人；到达→死亡→重生仍多 1 人；重复读档不重复加人/漏人」。
- 试玩 kill criteria：3 名新玩家 ≥2 人能说出「松林到溪谷之间会发生什么、为什么截/放」；若放行在所有有效轮次里都不是经过思考的选择，或 >1/3 玩家到溪谷前根本没看见信使 → 切片失败回滚。

**E. 其余二轮 P1（Wave 1 同步落地）**
- 探针与 `__mountain.events` 观测：默认关断言所有 `.slip-word` 空且不可见、`#death-lesson/#afterthought` 空且不可见、`#lessons-toggle` 隐藏、无 `sidestep/deathLesson` 事件、console/pageerror 均零。
- 状态字优先级/总量：本 Wave 1 只新增 `.slip-word` 独立节点，不占 `<u>`；全局提示总量与 toast 优先级队列延后到 Wave 2，但 L2 文案不复用 `#toast`。
- 坡地（Wave 3）必须按 §12 的 0.42–0.68 连续、对称、兵器栏小标重做，不给敌人挂字，不写「站低处」。
- 删除项：L4 敌人记招彻底删除，不回填；任何「按玩家胜率/死亡次数调难度」不进入任何 Wave。

### 12.6 T2 坡地失衡：实测阈值与落地规格（2026-12-22 提前落地，默认关）

**为什么提前**：用户明确选择先做 T2（武器线），接受跳过 Wave 2 巡山网与 3 人试玩门的偏差；Wave 2 的试玩门要求不变，仍待补。T2 只加 `slope` flag，默认关零行为。

**实测坡度分布（先量后定稿）**：`node scripts/mountain-slope-survey.mjs` → `docs/v2/mountain-t2-slope-survey.json`（`slopeAt` 只读采样 `terrain.ts` 冻结高度场；覆盖率为可走非水采样点中 `slope > 阈值` 的比例）：

| 据点 | 采样半径 | >0.42 | >0.68 | 备注（敌出生点坡度） |
|---|---:|---:|---:|---|
| foothill | 16 m | 0 | 0 | 刀匪 0.048 / 0.104 |
| pine-ambush | 19 m | 0.390 | 0.013 | 双枪手 0.399 / **0.479**；弓手 0.388 |
| creek-ford | 19 m | 0.652 | 0.265 | 弓手 0.540、刀匪 0.511 / 0.401 |
| cliff-pass | 20 m | **0.895** | **0.731** | 双枪手均 **0.797**；刀匪 0.806（不可走） |
| stockade | 22 m | 0.847 | 0.616 | 枪手 **0.634**、刀匪 0.604、弓手 0.815（不可走） |
| summit | 32 m | 0.374 | 0.106 | 枪手 0.411（阈值下）、弓手 0.203 |
| 全图 | 可走非水 n=13,887 | 0.223 | 0.072 | p50 0.191 / p95 0.722 / max 0.803 |
| 主路 `pathSamples` | n=313 | **0.003** | 0 | p50 0.254 / p95 0.382 / max 0.424 |

结论：**0.42 起、0.68 封顶保留**。山脚据点为 0，主路几乎全程不进衰减（只有 1/313 个点刚过 0.42）；松林与山顶以 0.42–0.68 的轻中度为主（山顶枪手出生点 0.411 在阈值下，原地开打不衰减）；断崖隘口、寨门是强效果区（地面 max ≈0.80，0.68 封顶常触发）。没有为了让某个据点「有效果」而调低阈值——山脚与主路保持不打扰，坡地是陡坡据点的战术地形而不是全局税。

**精确判定（`src/mountain/combat.ts`）**
- 常量：`SLOPE_START = 0.42`、`SLOPE_FULL = 0.68`、`SLOPE_CONE_MIN = 0.62`。
- 纯函数 `spearSlopeScale(slopeRad)`：`!(slopeRad > 0.42)`（含 NaN）→ `1`；`>= 0.68` → `0.62`；中间线性 `1 - (1 - 0.62) * (s - 0.42) / (0.68 - 0.42)`。
- `CombatWorld` 加可选 `slope?: boolean`（缺省/undefined 等价于关，不靠「有 `slopeAt`」推断开启；`terrain.ts` 自带 `slopeAt` 是地形 API，不当作开关）。
- `resolveMelee`：循环外按 **攻击者脚底** 采样一次——`slopeScale = world.slope && spec.kind === "thrust" ? spearSlopeScale(world.slopeAt(ax, az)) : 1`，`halfAngle = spec.halfAngle * slopeScale`；扇面判定改为 `angleGap(yawTo, attacker.yaw) > halfAngle + 0.1`。
- **保留既有 `+0.1` 容差**（定稿决策）：只缩放兵器表 `spec.halfAngle`，不加也不删容差。于是平地有效半角仍是 `0.35 + 0.1 = 0.45 rad`（旧行为逐位不变）；0.42 阈值处有效 0.45；0.68 封顶有效 `0.35 × 0.62 + 0.1 = 0.317 rad`（约 18.2°）。衰减真正生效的是**偏角 0.317–0.45 rad（约 18.2°–25.8°）**这一带：平地能擦到、陡坡空挥；正面 ≤0.317 rad 仍命中（对齐刺击不受罚），>0.45 rad 平陡都落空。不改射程、伤害、冷却、多目标衰减。
- 只作用 `spec.kind === "thrust"`：当前仅枪（0.35/thrust）；剑 0.85/sweep、鞭 1.50/sweep、弓 0.12/shot 不受影响。敌我枪手都走同一 `resolveMelee` → 自动对称（AI 起手仍按原逻辑，不因坡度拒绝起手——「坡上空挥」是敌人枪手在陡坡的真实弱点）。
- `tryExecute` 不缩放：仍按 `spec.halfAngle + 0.25`（枪 = 0.60 rad）；陡坡处决与平地一致。
- 默认关：`world.slope` 非真时不调用 `slopeAt`、不进入分支；`resolveMelee` 本身不消费任何随机。

**开关与 HUD 接线**
- `features.ts`：`FeatureName` 加 `"slope"`；`?slope=1`、`?flags=all`、`?flags=...,slope` 可开；`flags.set("slope", on)` 运行时同步 `world.setSlopeEnabled(on)` 并刷新兵器槽。
- `world.ts`：`createWorld` 第 7 参 `slopeEnabled = flags.slope`；`World.slopeEnabled` 只读；`setSlopeEnabled(on)` 只改 `state.slopeEnabled` 与 `terrain.slope`（同一 world 对象），不重填敌人、不消费 rng、不清其它玩法状态。
- `main.ts`：`weaponSlots()` 只在枪槽追加独立节点 `<s class="slope-mark" hidden>坡</s>`（不占 `<kbd>`/名称/`<u>` 状态字；其余三槽无此节点）；`syncSlopeMark()` 条件严格为 `world.slopeEnabled && world.weapon === "spear" && slopeAt(player.body.x, player.body.z) > SLOPE_START`（0.42 处缩放仍为 1，不显示）；在 `syncWeaponSlots()` 与每帧 `updateHud()` 调用；boot 与 `flags.set` 调 `world.setSlopeEnabled(flags.slope)`。
- `style.css`：`#weapons .slot s.slope-mark` 琥珀色 10.5 px 药丸 + `[hidden]{display:none}`。不给敌人名牌挂「坡」，页面不出现「站低处」或任何战场指令文案。

**验收读数**
- 逻辑：`node test/mountain/logic.mjs` **91/91**（原 88 + 新增 3）：`spearSlopeScale` 边界/线性（0.55→0.81）/封顶/NaN/单调；`resolveMelee` 0.317–0.45 区间（平地 0.449 中 0.451 空；陡坡 0.30 中 0.33 空；0.42 不收窄；0.5/0.55 线性边界；0.8 与 0.68 同值）、剑/鞭/弓陡坡照常命中、`slope` 缺省/false 零变化、敌我对称同伤害（52 → hp 48）、`stepFighter` 真实起手路径、`tryExecute` 0.59 成 0.61 败且陡坡/关旗一致；`createWorld` 默认关/开第 7 参、真实地形夹具 flat `(0,196)`（0.44 中 / 0.451 空）vs steep `(-38,-42)`（0.44 空 / 0.30 中）、`setSlopeEnabled` 反复切换敌人 id/位置/`rngState`/`strafe` 不变且恢复/收窄可逆。
- 构建：`dist/mountain.html` raw **3,785,790 B** / gzip-6 **963,128 B**（基线 959,037，增量 **+4,091 B**，距 1,048,576 封顶余 **85,448 B**），SHA-256 `dc475f9b4af09dbbe088f8165e8a4b359f8b6cfd1e4917ea64e8f4dcd44f4ebc`；`mountain-build-guard.mjs` HTTP == 磁盘；`mountain-baseline-guard.mjs` 5 项全 true（默认关 trajectory/roster/saved/migrated 哈希未变）。
- 浏览器探针 `MOUNTAIN_HEADED=1 node scripts/mountain-slope.mjs http://127.0.0.1:5392`（报告 `D:/opencode_temp/shots/mountain-slope-report.json`，截图 `slope-hud-steep.png` / `slope-hud-flat.png` / `slope-steep-miss.png`）：**4/4 act 全过、零 pageerror/console error**。A 默认关：`flags.slope=false`、`worldSlopeEnabled=false`、枪槽「坡」节点存在但隐藏、站真实陡坡（0.753）偏角 0.44 刺击仍命中（foe 100→33）且无「坡」；B `?slope=1` HUD：陡坡（0.753）与中坡（0.540）可见「坡」，平地（0.015）隐藏，持枪→切剑隐藏→切回枪恢复，仅枪槽 1 个独立节点、`kbd=2`、10.5 px，敌名牌无「坡」、页面无「站低处」；C 真实挥击：陡坡偏角 0.44 → 空挥（foe 100 不变、HUD 有「坡」）→ 运行时 `flags.set("slope", false)` 同一刀命中（100→51，HUD 隐藏，敌人数组引用/顺序/数量不变）→ 再开又空挥（100 不变）→ 陡坡偏角 0.30 命中（100→50）→ 平地偏角 0.44 命中（100→48，HUD 隐藏）；D 非刺击：陡坡剑偏 0.88 命中（100→75）、鞭偏 1.45 命中（100→76），「坡」均隐藏。探针启动负载 34% → 结束 100%（共享机波动；功能判定全过，未作性能结论）。
- 默认关回归（headed，构建 `dc475f9b4af0`）：`mountain-flow` 5/5；`mountain-siege` 9/9；`mountain-check`、`mountain-gong`、`mountain-clear`、`mountain-outpost`、`mountain-cg`、`mountain-character`（buildGzip 963,128）、`mountain-training`、`mountain-save`、`mountain-feedback` 通过；`mountain-moves` 四兵器 16 招 + 行走通过（100% 负载下曾出现剑 0>3>0>1 的输入时序抖动，负载回落后复跑通过，阈值/脚本未改）。日志 `D:/opencode_temp/shots/t2-reg-*.log`。
- 默认关全山 `campaign 4 600`：受污染轮（100% 负载、`t2-reg-campaign.log`）卡 creek-ford 4 死；原脚本原参数复跑有效轮（`t2-reg-campaign-2.log`）**exit 0、六据点全清、1 死（stockade）**、终点 `(-3.2,-157.7,137.1)`、`errors []`；详见 `mountain-proto.md` §2.12。

**风险与回滚**：若试玩中出现「未显示『坡』却判定收窄」或陡坡据点枪完全不可用（例如断崖隘口/寨门玩家持枪命中率跌到平地的一半以下），直接关 `slope` flag 回滚，不调阈值救场。T2 的可读目标：玩家在陡坡上持枪能提前看到枪槽「坡」，空挥后能说出「坡上枪偏了，要正对或换兵器」。

### 12.7 完整版默认体验 + v2 战斗重制（2026-12-27，承接真人试玩反馈）

**诊断**：试玩反馈「变化只是界面/动作/画面舒服了一点；难度很低，四武器没有闪光点与不可替代场景」。根因是**裸 URL 打开 `mountain.html` 时所有玩法 flag 默认关**（玩家玩到的是剥离版 v1：无盾匪/快刀手、无寨门锣、无读枪/坡地、无战斗重制），且即使全开 flag，玩家受击 0.05 s 近似霸体、敌人收招长、导演 2 人/0.7 s，四兵器仍只有「数值/长短/扇面」差异，缺独有动词。

**开关契约（`src/mountain/features.ts`）**
- 裸 URL（无参数）= **完整版**：`full` 与全部子开关 `true`（secrets/enemies/weather/siege/tempo/learning/slope）；`?full=1`、`?flags=all` 同义。
- `?classic=1` = **旧基线全关**（v1 战斗 + 旧编组 + 旧判定），逐字节兼容既有探针与基线哈希。
- 其它显式参数（`?flags=tempo,slope`、`?wp5/6/7=1`、`?wp3/4=1`、`?tempo=1`、`?lessons=1`、`?slope=1`）从全关逐项解析，`full=false`（不启用 v2 战斗），保持隔离测试语义。
- `setFlag("full", true)` 联动打开全部子开关；关任一子开关时自动退出 `full`，杜绝「显示关着实际 v2 仍在跑」。Node 无 `location` → 全关，逻辑测试默认基线不变。

**v2 战斗重制（只在 `world.v2 === true` 时进入分支；`CombatWorld.v2` / `fullEnabled` 默认 false）**
| 兵器 | 不可替代的动词 | 精确参数 |
|---|---|---|
| 剑 | 弹反后 2.2 s 反击窗；举守正面拨箭，完美窗口弹回箭矢 | 反击 `×1.6`（26→42）+ 被击中者破绽 `+25`；拨箭完美窗口破绽 `+20` 并开反击窗、箭换队折返造成 24 伤；窗口外举守仅挡下 |
| 枪 | 重刺破盾更久 + 击退 + 削破绽（长杆拒马） | 破盾 `SHIELD_BREAK_TIME ×1.3`、硬直 0.75 s、破绽 `+20`、沿刺向推退 0.9 m（落点校验可走/无水/无障/高差） |
| 鞭 | 重扫缴械非首领近战；扫中起手/出招者轻扫也缴械 | 缴械 3.2 s（期间 `startAttack=false`、AI 后撤、名牌状态字「缴械」+ 飘字）、硬直 0.45 s；首领/锣手/弓手免疫 |
| 弓 | 射中起手/出招中的敌人打断（快刀连斩/首领红刀/锣读条） | 轻箭硬直 0.45 s、破绽 `+20`；长按重箭 `×1.55`（24→37.2）、硬直 0.7 s、破绽 `+30`；打断清 `comboLeft`、冷却 ≥0.5 s |

- 玩家不再霸体：v2 受击 0.22 s 硬直（快刀手 0.34 s），`windup` 中被击中取消出招（冷却 ≥0.22 s）；轻松模式 `damageTaken < 1` 保留旧 0.05 s 霸体与不断招。
- 敌人收招冷却缩短：剑非快刀 0.65 s / 快刀 0.95 s / 其他 0.85 s（旧 1.0 / 1.15 / 1.25）；群战导演 3 人 / 0.45 s（旧 2 / 0.7）；敌人伤害系数杂兵 0.34→0.42、首领 0.4→0.5（快刀手 1.1、锣手 0.2 不变）。
- 发现性（不改任何既有中文文案）：完整版首次在平静时刻持各兵器时各弹一次新提示 `V2_WEAPON_TIPS`，讲清该兵器的独有动词；名牌新增 `.disarmed` 状态字，飘字新增 `.riposte`/`.interrupt`/`.disarm` 色，`audio.ts` 新增 `disarm` 金属回弹音。
- 冻结项零改：`terrain.ts` 高度场、共享 `engine/weapons.ts` 数值、判定路径 `Math.random`、`SAVE_KEY`/`SAVE_VERSION`/`migrateSave`、既有中文文案/材质名/名牌文本、`GATES`（3.2/7/5/1.5/5/2）、人物模型。

**验收读数**
- 逻辑：`node test/mountain/logic.mjs` **99/99**（原 91 + 新增 8：剑反击窗/拨箭、枪破盾击退、箭打断/重箭、鞭缴械与 AI、玩家硬直/断招/敌人收招、full 编组/导演/伤害系数/运行时切换零 rng 消耗）。`tsc --noEmit` 0 错；`mountain-baseline-guard.mjs` 5 项全 true（默认关轨迹/编组/存档哈希未变）。
- 新探针 `MOUNTAIN_HEADED=1 node scripts/mountain-full.mjs http://127.0.0.1:5392`（报告 `D:/opencode_temp/shots/mountain-full-report.json`，截图 `full-default-start.png` / `full-riposte-hit.png` / `full-disarm.png`）：**4/4 act 全过、零 pageerror/console error、ok=true**。A 裸 URL 8 个 flag 全开、world.v2、七类敌人、导演 3/0.45、伤害系数 0.42/0.5、箭袋/复盘 HUD、首条剑提示、运行时 full 往返不换 terrain 不耗 rng；B 真实弹反→反击 `-42`、飘字「反击」、破绽 +25；C 长按重扫缴械、名牌「缴械」、飘字「缴械」、两击 26→35；D 轻箭打断 +20、重箭 37.2 打断 +30（高负载 100% 下用页面内按帧捕获规避跨进程延迟，弹反窗夹具放宽到 1.5 s、真实窗口仍由 logic.mjs 精确断言）。
- 旧探针迁移：原依赖「裸 URL = 旧默认关」的脚本全部改访问 `?classic=1`（flow/siege act A、enemies B、slope A、weather/secrets B 与全部基线探针）；显式参数探针不变，语义仍为从全关逐项开启。
- 构建：`dist/mountain.html` raw **3,792,376 B** / gzip-6 **965,949 B**（基线 959,037，增量 **+6,912 B**，距 1,048,576 封顶余 **82,627 B**），SHA-256 `ee04dfd4c6bda3d0a3826ba27d2bd3576c59be52689cb653d2fbaad6c15d72e7`；`mountain-build-guard.mjs` HTTP == 磁盘。

**风险与回滚**：v2 难度上调后若出现「玩家被连续断招锁死」，先关 `full` 回 `?classic=1` 或开轻松模式（`damageTaken < 1` 保留旧霸体）；不回头改冻结武器表数值。后续视觉切片（草浪/水岸/山雾/建筑/命中反馈）仍须在 gzip 余量内逐项验收。

### 12.8 视觉切片：引导风草浪、山岚云海、岸线泡沫（2026-12-28）

**对标与取舍**：参照《对马岛之魂》的「引导风」与限制植被种类、《黑神话：悟空》的远山分层/借景，但只做**不改高度场、不改人物模型、不新增外部资产**的程序化切片，控制 gzip 余量。

| 对象 | 改动 | 实现要点 |
|---|---|---|
| 草/花 | 统一风向的草浪 | 静态注入 `@babylonjs/core/Shaders/default.vertex.js` 的 `CUSTOM_VERTEX_UPDATE_WORLDPOS`，加 `uWindTime`/`uWindStrength`；仅草/花材质在 `onBindObservable` 设风强（其余材质恒 0，零外观影响）；风向西南→东北 `(0.86, 0.51)`，相位 `x*0.07+z*0.05-t*1.7`，摆幅按卡高平方衰减；草卡 0.72×0.52→0.92×0.72，取样 4.0 m/0.30→3.4 m/0.42（高/中档约 2× 密度，低档保留稀疏保帧率） |
| 山 | 四频脊线 + 山岚/云海 | 远山环 168→320 段（最高频 23a 每周期 ≥14 采样，避免相邻环点高差过大拉出竖直薄崖）；四频脊线噪声 + 宽缓积雪过渡（削掉单峰顶点拉出的竖直雪白条）；新增 `mist-0/1` 两层半透明雾带（三行顶点，上下边缘 alpha=0、中带随波峰起伏显影，夹在三层远山之间拉纵深） |
| 水 | 岸线泡沫与波光 | 湖面/泡沫网格步长 1.6→1.2 m；泡沫顶点 alpha 改为岸线内外双侧淡出（`d≈0.12` 为 0，浅水带中段最亮），消掉锯齿状硬边泡沫三角；浅/深水色略提亮 `[0.28,0.48,0.49]`/`[0.06,0.2,0.27]`，水法线强度 2.0→2.4，泡沫纹理双轴反向流动 |
| 建筑/动作 | 保持既有 | 山顶寨屋檐/瓦当/灯火/旗帜与 v2 命中反馈（反击/打断/缴械飘字、顿帧、名牌状态字）已够用，本轮未动 |

**验收读数**
- 视觉探针 `MOUNTAIN_HEADED=1 node scripts/mountain-visual.mjs http://127.0.0.1:5392`（报告 `D:/opencode_temp/shots/mountain-visual-report.json`，截图 `visual-foothill-a/b.png` 双时刻、`visual-lake.png`、`visual-summit.png`）：**4/4 图、零 console/pageerror、ok=true**；双时刻草尖相位变化可见，湖岸泡沫由锯齿硬边变为柔和浅水带，远山竖直雪白条消除。`VISUAL_DIAG=1` 可逐组关远景做隔离诊断。
- 功能回归：`mountain-full.mjs` **4/4 act 全过**（负载 56%）、`mountain-check` 通过、`logic.mjs` **99/99**、`mountain-baseline-guard` 5/5、`mountain-build-guard` HTTP==磁盘；`mountain-enemies.mjs` 功能项全过，仅 `baselineMeshes`（259）与 `buildWithinWp6Budget`（15,360 B）两项**此前已过期的阈值**仍红，未借本轮改门。
- 高画质复核：`VISUAL_TIER=high`（草 1.0、后处理 full、阴影/点光开）截图确认高密度草浪与柔化岸线；远山颜色改用邻域平滑后的脊线值，消掉最后一条单顶点积雪亮条。`mountain-full.mjs` 最终构建复跑 **4/4、ok=true**（负载 51%）。
- 构建：`dist/mountain.html` raw **3,794,642 B** / gzip-6 **968,761 B**（较基线 959,037 +9,724 B，距 1,048,576 封顶余 **79,815 B**），SHA-256 `74230f1849856493c07cebe527a578639ff1b68a70f817534575b474b7aa3448`。
- 性能：`mountain-perf.mjs` 在宿主 100% 负载污染轮记录 `foothill-start 53.9 fps / camp-melee 37.7 fps / summit-boss 37.8 fps / cold 4716 ms / glError=0 / pageErrors=0`，判据标记 `contention:true, validCleanBaseline:false`——**不作性能通过结论**，待低负载窗口复测。

### 12.9 真人输入修复 + 首轮专家视觉评审（2026-12-28）

**输入 bug（真人验收：鼠标键像丢在游戏里、移鼠标却拖视野）**
- 结论：**不是正常现象，是 bug**。根因：`pointerup` 落在窗口外、右键菜单吞事件、指针锁被 Esc 释放或切窗时不补 `pointerup`，导致 `attackHeld/guardHeld/dragging/keys` 卡住。
- 修复：`clearHeldInputs()` 统一复位，挂到 `blur`/`visibilitychange`/`pointerlockchange`（失锁时）/`pointercancel`；`pointerdown` 时 `setPointerCapture`；游戏运行中全局 `contextmenu` 阻止；新增未锁定时的轻提示 `#lock-hint`（「点击画面锁定鼠标转视角 · Esc 释放」，新容器新 id）；`__mountain.input.state` 只读快照供验收。
- 验收：`scripts/mountain-input.mjs` **8/8 检查通过**（失焦清攻击/按键、真实 `exitPointerLock` 清格挡与拖动、`pointercancel` 复位、未锁定右键拖动转视角可用且松手后自由移动不改视角、提示可见）。

**全新子代理专家评审（对高画质 4 张实机截图的独立点评）**
- 总评：像「完成度不错的个人作品 / 靠前的 Game Jam」，离工作室级有距离；最加分是山顶寨旗与木栅剪影，最减分是湖面（黑圆盘+白碎边）、近景地面糊、荧光草。
- 本轮采纳并落地：① 草色降饱和/降明度（色板 + 材质 diffuse 压暗，草不再是画面最亮物）；② 湖面浅/深水色再提亮一档；③ 飘字上移避开名牌并加描边阴影；④ 松冠/灌木接入同风场（5–8 cm 轻摆）。
- 评审明确指出**仍未解决**的弱项（下一轮优先）：湖面仍缺倒影/菲涅尔与噪声岸线；近景地面纹理糊、缺细节叠加与土路；树仍同型重复（缺多轮廓与明度抖动）；云是软椭圆贴片；远山缺皴擦/阴面阳面；寨墙砖木材质噪点/条纹；雪坡低模阶梯面；夜间无实际灯火照明；命中帧缺刀光/火花/受击闪白；角色与场景画风割裂；鸟偏大像蝙蝠；远处名牌重叠。
- 构建：gzip-6 **969,147 B**（余 79,429 B），SHA `a0edff1ed14090f512d329eb5758d6ea9b6e7ad410cfd46663ca38c32f60335c`；`tsc --noEmit` 0 错、logic 99/99、`mountain-full` 4/4（负载 91%）、`mountain-input` 8/8、build-guard HTTP==磁盘。

### 12.10 评审剩余项收尾（2026-12-28，提交 `6702957` / `71c0e41` / `313e4dd` / 末笔）

- 已补：湖岸水/泡沫网格 0.75 m + 泡沫双侧淡出与断续遮罩 + 压低泡沫亮度；命中帧加性闪光 `hitSpark`；砖墙色板收窄灰绿；松冠轮廓抖动 + 降饱和；寨门/望楼/火盆点光源提亮（1.35/1.25/2.0，范围 14/15/20 m）；地形 UV 8.5 m 一铺；远山按朝向的阴阳面；云改水墨横带；湖面 `emissiveFresnelParameters` 天光菲涅尔。
- 外部阻塞（非代码可闭合）：`mountain-perf.mjs` 在本机多次复跑仍是污染轮（探针运行期间宿主负载被顶到 90–100%，`contention:true, validCleanBaseline:false`），低负载性能门需要空闲机器；3 人真人试玩门需要真人；iOS Safari 真机需要设备；人物模型为冻结项不改。

### 12.11 战争模式（`war`，2026-12-28）

- 入口：`?war=1`（自动带完整版 `full`+全部子开关）；开始页新增「战争模式：关/开」按钮（`#war-toggle`，新文案新容器，不改旧文案）；运行时 `flags.set("war", on)` 同步 `world.setWarEnabled(on)`。
- 规则：每处未清据点按战时编制额外增派 4 名混编守军（`WAR_SPECS`：2 刀匪 + 枪手 + 快刀手，四向散开），全山守军从 18 人增至 **42 人**；其余战斗规则（v2 动词、导演 3 人/0.45 s、盾匪/快刀手/寨门/弓手）与主线一致；已清据点不再增兵。默认 URL 战争模式保持关，不污染主线。
- HUD：顶部居中战况条 `#war-hud`「战争模式 · 敌军 N · 已破 x/6」，仅 war 开时显示。
- 验收：`scripts/mountain-war.mjs` 验证 `?war=1` 隐含 full、开局 42 人七类敌人齐全、战况条文本、运行时关→18 人 + 隐藏 →开→42 人可逆、默认 URL 仍为 18 人且 hud 隐藏；`logic.mjs` 99/99 与 `mountain-full.mjs` 4/4 回归不变。

