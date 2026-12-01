# 《一寸》创作手记

> 本稿为《一寸》参赛提交的正式创作手记。5 位成员的工具使用、分工、体验与截图均已按本人确认收录，作品链接与演示视频均已填。

作品名称：《一寸》  
参赛方向：AI 游戏作品  
作品链接（魔搭创空间）：https://modelscope.cn/studios/kumu314/yicun  
在线试玩直链：https://a74be5b34f3a024b6.app.workbuddy.host/?sharecode=YDDRYFVMZ2  
演示视频：https://xhslink.cn/o/5mU2kbOzb2g

## 1. 创意与玩法

《一寸》是一款浏览器中的 3D 武侠动作游戏。我们想把兵器之间的距离差做成玩家能感受到的选择：长枪能在较远距离威胁对手，剑需要寻找合适距离；玩家可以边走位边切换携带的兵器，通过观察对手预警、闪步与拨开攻击寻找反击机会。

当前候选版可选择驿站单挑、刀弓双敌和四敌试炼，携带剑、枪、鞭、弓中的一至四把。操作以 WASD 移动、鼠标左键攻击、右键拖动瞄准、数字键或滚轮切换兵器为主；Shift 闪步、F 拨开、Q 锁定、V 切换视角。角色动作、威胁提示和结算基于实际战斗事件。

## 2. 创作过程

最初的方案是以距离相克为核心的回合制设计，后来根据试玩反馈改为即时 3D 战斗。团队围绕战斗规则、输入与镜头、敌人行为与战报、人物与场景、集成验收分工，通过 GitHub Issue 和 PR 衔接；每一轮以可运行结果和可复现记录为基础继续调整。

AI 辅助梳理玩法、拆分任务、生成与修改程序、查找问题和整理验收记录。队长提出从按钮控制转向连续移动与施展技能，并根据试玩反馈持续调整方向。各成员的具体贡献、使用的工具及个人感受均由本人填写确认，见第 3 节。

## 3. 工具应用与体验

团队使用的 AI 工具包括 Codex、WorkBuddy、Qoder、Trae、OpenAI Codex、ZCode（GLM-5.3-Flash）、DeepSeek Harness（DSH）、ChatGPT、Kimi、即梦 AI、豆包、DeepSeek、通义千问、文心一言等。AI 辅助梳理玩法、拆分任务、生成与修改程序、查找问题和整理验收记录；镜头切换、触控布局、移动与出招并行等问题，仍需反复运行测试、调整参数才能达到预期效果。

各成员按模板填写的工具、场景、真实体验、截图、负责模块与署名如下（信息均经本人确认）：

| 成员署名 | 使用的 AI 工具 | 使用场景 | 真实体验 | 截图 | 负责模块 |
| --- | --- | --- | --- | --- | --- |
| 任涵毓 | Codex、WorkBuddy、Qoder | 人物建模、PR 集成、验收游戏质量、上传 GitHub、分发任务 | Codex 额度消耗太快，任务还没做完额度就没了；Qoder 太卡，模型等待时间太长 | [附图 1](#附图-1--任涵毓) | 集成、美术、触控 |
| mj-jia | Trae | 游戏任务开发 | 有点慢，费积分 | [附图 4](#附图-4--mijia) | 战斗 |
| 赵紫阳 | OpenAI Codex | 辅助开发游戏镜头、战斗 UI 和移动端触控适配，并进行代码调试与自动化测试 | AI 写代码很快，但涉及镜头切换和触控布局时，仍需反复运行测试、调整参数才能达到预期效果 | [附图 2](#附图-2--赵紫阳) | 触控、游戏镜头及 UI 界面设计 |
| 李姝怡 | ZCode（GLM-5.3-Flash）、DeepSeek Harness（DSH） | ZCode 做 #71 资产构建自检与人物接入位；DSH 接 PR #76 复核修复（构建中断的失败处理），并跑 #75 真机性能基线与 #94 发布包自检 | ZCode 干到一半报 exceed quota limit 直接停了，任务交接给 DSH 才收尾；DSH 最实用的是能自己开有头浏览器量帧时间，还真 kill 过一次 Blender 构建复现中断，不用手工验 | [附图 3](#附图-3--李姝怡) | 美术（角色、骨骼动画、水墨资产）、性能基线 |
| 邓宜安 | ChatGPT、Kimi、即梦 AI、豆包、DeepSeek、WorkBuddy、通义千问、文心一言 | 学习和日常问题 | 豆包日常都够用，其他看情况 | [附图 5](#附图-5--邓宜安) | 战术 |

成员已提交各自的工具使用与界面截图，按署名归档于 `submission-screenshots/`，逐张说明见文末「附图」。

## 附图

> 以下图片由成员本人提供，按提交顺序编号，内容与各人负责模块对应。

### 附图 1 · 任涵毓
_workbuddy 中的 PR 合入核查与复验流程，对应 PR 集成、质量验收与任务分发。_

![任涵毓 · PR 集成与验收](submission-screenshots/01-任涵毓.jpg)

### 附图 2 · 赵紫阳
_《一寸》准备界面「试兵」：难度、挑战、随行兵器选择（标准难度 / 驿站单挑），对应触控、镜头与 UI 界面设计。_

![赵紫阳 · 触控与 UI](submission-screenshots/02-赵紫阳.jpg)

### 附图 3 · 李姝怡
_四敌战斗实机画面（弓 + 鞭，右侧弓手箭路提示，命中 24），对应美术资产与性能基线复核。_

![李姝怡 · 美术与性能](submission-screenshots/03-李姝怡.png)

### 附图 4 · mijia
_准备界面与难度档位分析文档（standard / intro 步数与入口达标口径），对应战斗与难度平衡。_

![mijia · 战斗与难度](submission-screenshots/04-mijia.jpg)

### 附图 5 · 邓宜安
_workbuddy 中的三单复核状态（#40 构建阻塞、#45 验收、#30 人物模型），对应战术与任务追踪。_

![邓宜安 · 战术](submission-screenshots/05-邓宜安.jpg)

## 4. 问题与解决

**问题：既要同时斜向移动和攻击，又要能读懂枪的距离优势。** 我们将移动和出招作为并发输入，战斗引擎与画面消费同一份状态和事件，并加入攻击预警、距离提示和战斗反馈。浏览器自动化覆盖了斜移与攻击；真人试玩进一步确认了操作手感与提示可读性。

**问题：合并后旧回放可能与新场地或战术不一致。** 团队在 PR 中记录依赖、构建与回放结果，发生冲突时按主线重新核对。本地手感实验曾在原有 9 条固定路线组合中出现 7 条错位，因此该实验并未直接作为参赛主线发布；它提示我们，改移动速度或障碍物后必须重新验证平衡。

## 5. 经验总结

先让陌生人实际操作，比只看自动回放更容易发现视角、手感和提示的理解问题。自动检查适合守住输入与规则边界，真人试玩才能告诉我们是否好玩、是否头晕。后续希望继续打磨人物动作、场景层次、鼠标视角与群战战术，并在确认平衡后再引入新的可碰撞场景物件。

## 6. 工具与素材来源

- 项目源代码与项目内美术交接：https://github.com/kumu314/yicun （公开仓库）
- 作品发布页（魔搭创空间）：https://modelscope.cn/studios/kumu314/yicun
- Babylon.js：https://github.com/BabylonJS/Babylon.js
- Vite：https://github.com/vitejs/vite
- TypeScript：https://github.com/microsoft/TypeScript
- Playwright：https://github.com/microsoft/playwright
- Blender：https://www.blender.org/
- 当前主线美术交接文档将角色、兵器、驿站的模型、材质和动作描述为本项目原创程序建模资产。经 D 复核：四个 GLB 均由 `Khronos glTF Blender I/O` 导出，images=0、textures=0，为纯材质色渲染、无第三方贴图；仓库内图片仅 `art/preview`（3 张 Blender 渲染）与 `docs/v2/evidence`（验收截图），源码无外链纹理加载；资产由 `art/build_assets.py` 程序化生成并配套源工程，均为本项目自制。
- 依赖许可：Babylon.js、TypeScript、Playwright 为 Apache-2.0；Vite、vite-plugin-singlefile 为 MIT；项目自身 Apache-2.0（见仓库 LICENSE）。各依赖版权声明随发布保留，无需开源本项目代码。
- Quaternius 的树、岩石和远山只用于独立本地场景实验（#100），未纳入本次提交版本，不产生本作品的署名义务。

## 提交信息

| 项目 | 内容 |
| --- | --- |
| 作品名称 | 《一寸》 |
| 作品链接（魔搭创空间） | https://modelscope.cn/studios/kumu314/yicun |
| 在线试玩直链 | https://a74be5b34f3a024b6.app.workbuddy.host/?sharecode=YDDRYFVMZ2 |
| 演示视频 | https://xhslink.cn/o/5mU2kbOzb2g |
| 源码仓库 | https://github.com/kumu314/yicun |
