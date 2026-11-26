# 模块交接契约 v1

代码签名前先用[首战样例](../fixtures/first-battle.json)核对语义。该文件的字符串表示便于阅读，产品代码将每步解析为结构化动作。输入动作与状态只读，过渡返回新状态。牌定义 ID 关联素材，牌实例 ID 指定手里的哪一张。中距是 middle，近距 near，远距 far。

| 方向 | 要交换的数据 | 失败与边界 |
|---|---|---|
| D → A、B | 卡定义 ID、名称、weapon、range、cost、baseDamage、有序效果、artKey。敌人 ID、血量、兵器有效距、有序意图和伤害。素材清单 artKey、相对路径、长宽、是否透明、来源 | 数据加载失败显示具体原因，找不到图片键可用占位图继续玩。重复卡 ID、意图越界和起始牌缺失应拒绝坏配置 |
| B → A | `start({seed, school, mode, profile?})` 和 `dispatch(state, {type, ...fields})`。动作包括 `chooseStance`、`play(cardInstanceId)`、`adjustDistance(direction)`、`undo`、`endTurn`、`pickReward(cardId)`、`retryBattle`、`restart` | 无效动作返回 `accepted:false`、原因及原状态。固定规则版本、数据、预设、种子与动作序列时结果一致。演示预设从正式牌库重排首战牌序，UI 使用相同规则响应 |
| A → B | `view(state)` 提供回合、阶段、血量、距离、能量、劲、当前意图及预测落点、手牌可用态、胜负、奖励选择。完整状态可包含未来抽牌顺序，显示视图只含可见信息 | 伤害与距离计算只发生在引擎，禁用按钮仍由规则拒绝；已结算的事件序列稳定 |
| A、B → C | 战斗配置版本、battleId、当前公开意图或有效事件数组。事件有 id、turn、actor、kind、相关 cardId、distanceBefore/After、伤害、血量差、命中与结果。预告与事实用不同 kind | 读取确定的事件，撤销操作被折回；旧 battleId 的响应丢弃。携带种子供复现即可，传给模型时只取当前任务所需公开事实 |
| C → B | `source` 枚举为 `model` 或 `template`，并返回 `eventId`、受控 `toneKey`。UI 按引擎事件与语气键展示短评。手记可选记录模型名、耗时、回退原因 | 4 秒回退时序由报告模块负责，同一战报请求只能提交一次可见结果。只接受该事件允许的 `toneKey` |

B 用样例做界面时，通过适配器把动作映射到对应检查点。E 只接模块公开入口。第三方模型不可用时用 C 的正常模板接口。首战和正式两份样例分别回放。集成验收比较真实引擎输出与样例预期值。
