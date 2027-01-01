<h1 align="center">一寸 · YICUN</h1>

<p align="center"><strong>四兵器，一步生死。</strong> 浏览器里的 3D 水墨武侠对决。</p>

<p align="center">剑贴身、枪控距、鞭扫面、弓点杀——四件兵器共用同一套确定性战斗内核。<br>换兵器不是换皮，是换一套距离与时间的解法。</p>

<p align="center"><sub>A 3D ink-wash wuxia duel in your browser · 4 weapons · 30 ticks per second</sub></p>

<p align="center"><sub><a href="https://kumu314.github.io/yicun/">在线试玩</a> · <a href="#三立即开玩">立即开玩</a> · <a href="#五工程架构">工程架构</a> · <a href="#七质量保障">测试与 CI</a> · <a href="#八文档地图">文档地图</a></sub></p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.2.0-2F4F4F?style=flat-square" alt="version">
  <img src="https://img.shields.io/badge/status-demo%20ready-1F6F4A?style=flat-square" alt="status">
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Babylon.js-8.26-B44C2A?style=flat-square" alt="Babylon.js">
  <img src="https://img.shields.io/badge/Vite-6.4-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite">
  <img src="https://img.shields.io/badge/Node-%E2%89%A522.18-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node">
</p>

---

<p align="center">
  <img src="docs/v2/evidence/ink-visual-refresh/station-current.jpg" width="820" alt="桌面端：新版山道驿站前的场景，顶部为角色血条，底部为兵器栏与操作提示">
</p>

<p align="center"><sub>新版美术 · 实际游戏第三人称截图　WASD 走位、右键拖动瞄准、数字键或滚轮换兵器</sub></p>

<p align="center">
  <img src="docs/v2/evidence/ui-84/phone-landscape-battle.png" width="820" alt="手机横屏：左侧虚拟摇杆，右侧斩、兵、拨、闪与锁、镜、停、重">
</p>

<p align="center"><sub>历史触控布局基线 · 横屏　左摇杆移动、触屏拖动瞄准、右侧出招与换兵器</sub></p>

<p align="center">
  <img src="docs/v2/evidence/ui-84/phone-portrait-battle.png" width="260" alt="手机竖屏：摇杆与按钮分区下移，不遮挡战斗视野">
</p>

<p align="center"><sub>历史触控布局基线 · 竖屏　热区与按键分区下移，战斗视野不被遮挡</sub></p>

**美术升级：** 驿站建筑、断桥残雪、崎岖山道与关间行程统一写意色阶；行者与敌人具有不同轮廓和衣纹，四件游戏道具采用统一原创画法。详细重建命令见 [美术交接](art/README.md)，实机证据见 [升级报告](docs/v2/evidence/ink-visual-refresh/README.md)。

## 三十秒了解

| 维度 | 一句话 |
| --- | --- |
| **是什么** | 3D 水墨武侠动作游戏，桌面浏览器直接跑，手机竖横屏也能玩，不装客户端 |
| **玩什么** | 练习场的一挑一 / 一挑二 / 一挑四，另有五关「上山剿匪」；四件兵器随时切换，三套背景可选 |
| **凭什么不一样** | 难度不等于人数；群战有真正的战术压制；整套游戏打成约 **3.52 MB 单文件**，断网也能玩 |

## 目录

| 章节 | 内容 |
| --- | --- |
| [一 · 产品定位](#一产品定位) | 一句话说清它是什么、给谁玩 |
| [二 · 四个差异化](#二四个差异化) | 为什么不是又一个浏览器小游戏 |
| [三 · 立即开玩](#三立即开玩) | 在线点开即玩，或三条命令本地构建 |
| [四 · 战斗内核](#四战斗内核) | 兵器参数、四档难度、群战战术 |
| [五 · 工程架构](#五工程架构) | 分层、目录、确定性模拟 |
| [六 · 交付与性能](#六交付与性能) | 单文件构建与实测口径 |
| [七 · 质量保障](#七质量保障) | 测试矩阵、CI、覆盖边界 |
| [八 · 文档地图](#八文档地图) | 想改哪里，先读哪份 |
| [九 · 已知边界](#九已知边界) | 诚实地列出还没做好的事 |
| [十 · 参与开发](#十参与开发) | 分支、提交与评审约定 |

---

## 一、产品定位

> 一寸，是刀锋抵住咽喉的距离。
>
> 整场对局都在争夺这一寸：枪要拉开到三米，剑要切进半米，鞭扫开一面，弓把这一寸钉在十二米之外。

| 维度 | 说明 |
| --- | --- |
| **类型** | 3D 水墨风格 · 即时动作 · 冷兵器对决 |
| **平台** | 桌面浏览器（Chrome / Edge，优先）；手机竖屏与横屏均可玩 |
| **形态** | 单文件 HTML，模型、贴图、逻辑全部内联，零网络请求 |
| **玩法** | 练习场三种遭遇（一挑一 / 一挑二 / 一挑四）+ 五关「上山剿匪」；关间走真山路，气血跨关延续，末关匪首有 boss 外观 |
| **背景** | 驿站 / 断桥残雪 / 崎岖山道，准备面板即时切换，只影响观感不改判定 |
| **节奏** | 练习场单局 30–90 秒；四档难度，从「能站桩赢」到「站桩必败」 |
| **操作** | 键鼠（WASD + 鼠标）与触屏（虚拟摇杆 + 屏幕按钮）双通道 |
| **美术** | 原创程序建模、墨色顶点着色与分层山景，无第三方模型、贴图 |

设计上刻意把「难」和「多」拆开：**人数是遭遇的规模，难度是规则的刻度**。一挑四可以在入门档打，一挑一也可以在难档被压制。两者互不替代，这是整套战斗系统的地基。

## 二、四个差异化

> **01 · 四件兵器是四套解法，不是四层皮肤**
>
> 剑 25 步打完一套，弓要 43 步；枪一击 52 点伤害，但只有 ±20° 的窄扇面；鞭只有 18 点，却能扫开近 172°。选兵器，实际是在选「用多长的时间窗口，换多宽的容错」。

<!-- -->

> **02 · 难度不等于人数**
>
> 四档难度改的是规则刻度——敌人蓄势长短、锁向提前量、站桩直刺的衰减、群战战术开关——而不是敌人数量。「一挑四」和「入门档」可以同时成立。

<!-- -->

> **03 · 群战有战术，站桩必败**
>
> 难档的多敌局会佯攻、侧后夹击、错峰连击。同样的阵容，站桩输出会被拆掉，走位拉距离才能赢：`four-sword-spear` 难档 **363 步无伤通关**，而纯数值更强的 `four-bow-whip` 在同档 **376 步被压制落败**（标准档 624 步通关）。

<!-- -->

> **04 · 3.52 MB 的单文件**
>
> 人物 517 KB、四件兵器 109 KB、驿站场景 303 KB 全部内联进 `dist/index.html`。双击即玩，断网可玩，拷进 U 盘可玩，不需要服务器。

## 三、立即开玩

> ### 🎮 在线直接玩（无需安装）
>
> **https://kumu314.github.io/yicun/** — 浏览器打开即玩，点击页面「立即开玩」进入游戏。
> 手机横竖屏、桌面键鼠都支持。游戏为约 3.52 MB 单文件、零外部请求。
>
> 该页面由 [`gh-pages`](https://github.com/kumu314/yicun/tree/gh-pages) 分支发布，包含落地页与由 `deploy-pages` 自动同步的 `main` 最新构建；同步自哪个提交看 gh-pages 分支头提交信息，不在本文写死。

也可以本地构建运行：

```bash
npm ci          # Node.js 22.18 或更新版
npm run dev     # 开发服务器，默认 http://127.0.0.1:5173
npm run build   # 产出单文件 dist/index.html
```

构建完成后直接双击 `dist/index.html` 即可离线试玩，也可以把它丢给任意静态服务器。

准备面板里另外两个下拉：

| 下拉 | 选项 |
| --- | --- |
| 挑战 | 驿站单挑 / 刀弓双敌 / 四敌试炼 / 上山剿匪 · 闯关 |
| 背景 | 驿站 / 断桥残雪 / 崎岖山道（切换只重建背景网格，不重开战斗） |

| 试玩参数 | 作用 |
| --- | --- |
| `?d=intro` \| `standard` \| `guarded` \| `origin` | 覆盖默认难度档 |
| `#replay=pair-spear` | 播放刀弓双敌的无伤路线 |
| `#replay=four-sword-spear` | 播放四敌剑枪的无伤路线 |
| `#replay=four-bow-whip` | 播放四敌弓鞭路线 |

固定回放是这套系统最有用的调试手段：它把一整局压缩成可复现的输入，逐 tick 回放，用来核对动作、判定与结算。

| 操作 | 桌面键鼠 | 触屏 |
| --- | --- | --- |
| 移动 | `W` `A` `S` `D` | 左侧虚拟摇杆 |
| 瞄准 | 右键拖动 / 鼠标指向 | 触碰场景拖动 |
| 出招 | 左键 | 右下「斩」 |
| 换兵器 | `1` `2` `3` `4` / 滚轮 | 「兵」或兵器栏 |
| 拨开 / 闪步 | `F` / `Shift` | 「拨」/「闪」 |
| 锁定 | `Q` | 「锁」 |
| 切镜头 | `V` | 「镜」 |
| 暂停 / 重开 | `Esc` / `R` | 「停」/「重」 |

## 四、战斗内核

### 一次出招的三个窗口

每件兵器都按**固定 30 步/秒**的 tick 推进，一次出招切成起手 → 有效 → 收招三段。伤害只在「有效」窗口内、且目标同时落在射程与扇面内时结算。

| 兵器 | 起手 | 有效 | 收招 | 单次总长 | 伤害 | 射程 | 扇面半角 |
| --- | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| 剑 | 7 | 4 | 14 | 25 步 · 0.83 s | 26 | 0.45 – 1.55 m | ±48.7° |
| 枪 | 11 | 5 | 22 | 38 步 · 1.27 s | 52 | 1.15 – 3.15 m | ±20.1° |
| 鞭 | 10 | 5 | 23 | 38 步 · 1.27 s | 18 | 0.60 – 2.60 m | ±85.9° |
| 弓 | 18 | 1 | 24 | 43 步 · 1.43 s | 24 | 1.50 – 12.0 m | ±6.9° |

这四行数字决定了整套战术：枪的时间成本最高、收益也最大；鞭用伤害换覆盖；弓要提前 1.4 秒预判，贴脸还会衰减；剑是唯一「打错也只亏 0.83 秒」的兵器。

### 四档难度

| 档位 | 对玩家的改动 | 对敌人的改动 | 群战战术 |
| --- | --- | --- | :---: |
| 入门 `intro` | — | 蓄势 ×1.25、锁向提前 4 步、站位外推 0.5 m、出手间隔 +18 步 | 关 |
| 简单 `standard` | — | 无（恒等档，全部回放基线） | 关 |
| 标准 `guarded` | 站桩直刺 ×0.6（52 → 31） | 同简单 | 关 |
| 难 `origin` | 直刺 52 → 34（两刺打不死） | 同简单 | **开** |

`standard` 是恒等档：它的逐事件行为是全部回放基线的参照，改动这一档的任何参数都必须重录基线。这也是为什么难度调整被刻意收在「规则层」，而不是散落在各处数值里。

### 五关闯关怎么接进内核

闯关不另起一套战斗规则：五关共用上面的引擎，只是 setup 用 `spawns` 覆盖默认站位，`encounterId` 仍取契约里的合法值 `four`；`playerHp` 带入上一关剩余气血，过关按关卡回一点血，但不抹掉受伤代价。关间行走是独立的山路过场，不参与战斗判定。

### 群战战术

`origin` 档的多敌局启用三类协同（`src/ai/tactics.ts`）：

- **佯攻** — 一名敌人做假动作牵制，另一名从侧面切入
- **侧后夹击** — 分散到玩家侧后方，压缩单一方向的走位空间
- **错峰连击** — 把出手时间错开，堵死「一次闪避吃下全部攻击」的解法

## 五、工程架构

```mermaid
flowchart LR
  subgraph IN["输入"]
    K["键鼠<br/>controls.ts"]
    T["触控<br/>touch.ts / touch-math.ts"]
  end
  subgraph CORE["确定性内核 · 30 tick/s"]
    E["引擎<br/>sim · moves · weapons<br/>projectiles · navigation · yard"]
    A["敌人 AI<br/>difficulty · opponents<br/>openings · tactics"]
  end
  subgraph OUT["表现与产物"]
    R["渲染与集成<br/>integration · camera · scene"]
    P["复盘<br/>report · recap · metrics"]
    D["单文件构建<br/>dist/index.html"]
  end
  K --> E
  T --> E
  E <--> A
  E --> R
  E --> P
  R --> D
```

引擎只吃「输入 + 随机种子」，吐「事件流 + 状态快照」。渲染、音效、复盘都是这条流的下游消费者——所以同一条回放可以在终端里跑，也可以在浏览器里播，逐事件一致。

```text
src/
├── engine/        确定性战斗内核：模拟循环、动作表、兵器参数、投射物、导航、场地、闯关关卡表
├── ai/            难度档位、敌人决策、开局阵型、群战战术
├── ui/            键鼠与触控输入、镜头、音效、纯函数触控数学
├── integration/   Babylon 场景装配、HUD、样式、入口、三套背景、山路过场
└── report/        事件流复盘、时间轴、读数与诊断
contracts/v2/      跨模块共享契约（事件、状态、tick 常量）
fixtures/v2/       场景样例与固定回放输入
scripts/           构建、回放录制、浏览器灰盒、试玩采集、资产自检、三机位取景截图
test/              逻辑测试、AI 测试、报告测试、工具测试、触控测试
docs/v2/           设计、分工、验收、证据
art/               可编辑生成源、Blender 人物工程与资产交接
```

| 层 | 技术 | 说明 |
| --- | --- | --- |
| 语言 | TypeScript 5.9 · `strict` | 构建前 `tsc --noEmit`，类型不过不出包 |
| 渲染 | Babylon.js 8.26 | 材质/顶点色、运行时绘制少量标牌，无外部贴图文件 |
| 构建 | Vite 6.4 + `vite-plugin-singlefile` | GLB 内联进 HTML |
| 测试 | Node 原生 `assert` + `playwright-core` | 不依赖测试框架，逻辑测试纯 Node 跑 |

## 六、交付与性能

| 指标 | 数值 | 口径 |
| --- | --- | --- |
| 单文件构建 | **3.52 MB** | `dist/index.html`，含全部模型与逻辑 |
| 网络请求 | **0** | 断网、直接用 `file://` 打开可玩 |
| 外部资源 | **0** | 无 CDN、无外部字体、无贴图文件 |
| 首帧 | ≈ 0.5 s | 桌面 Chromium，本地磁盘 |
| 可操控 | ≈ 0.7 s | 同上 |
| 四敌回放 | 60.1 fps | 桌面独显口径，回放全程 |

上表加载耗时与帧率是升级前的真机历史基线，不是本次新美术的性能结论。新版已有软件渲染与模拟移动触控检查；真实手机/独显的帧时间、发热和长时间游戏仍需实测，详见 [#75](https://github.com/kumu314/yicun/issues/75)。

## 七、质量保障

一条命令覆盖全部：

```bash
npm test   # 21 项逻辑检查 → 类型与构建 → 浏览器触控灰盒
```

| 层 · 命令 | 覆盖内容 |
| --- | --- |
| **契约与文档**<br>`scripts/check-v2.mjs` | Markdown 链接、场景样例、事件样例 |
| **回放一致性**<br>`replay` · `replay:engine` · `replay:moves` | 逐事件回放、动作表、终态与结算 |
| **引擎规则**<br>`test/engine/*` | 工厂零差值、训练、四档难度、兵器判定 |
| **AI 与战术**<br>`test/ai/*` | 单挑、遭遇、难度 4×3 矩阵、群战战术、枪手开局 |
| **复盘**<br>`test/report/run.mjs` | 事件流、时间轴、读数 |
| **资产**<br>`test/tools/build-art-guard.mjs` | 构建产物自检（体积、内联、必需节点） |
| **触控逻辑**<br>`test/ui/touch.mjs` | 摇杆向量、边沿、热区（纯函数） |
| **浏览器灰盒**<br>`test/ui/touch-browser.mjs` · `scripts/browser-touch.mjs` | 竖横屏布局、按钮可点、旋转后手势清理 |
| **键鼠灰盒**<br>`scripts/browser-v2.mjs` | `file://` + offline 下的完整键鼠链路 |
| **取景基线**<br>`npm run shots:views -- <backdrop> <tag>` | 第三人称 / 固定全景 / 高位俯视三机位截图；人工比对构图，不进 CI |
| **试玩采集**<br>`npm run playtest:kit` | 构建号、浏览器、分辨率、图形设备，输出可粘贴的记录行 |

**CI** — `.github/workflows/v2-integration.yml` 在每次 push 与 PR 上跑逻辑检查、构建与 Chromium 灰盒。灰盒用 SwiftShader 软渲染，所以在没有显卡的 CI 机器上也能验证 WebGL 路径。

**覆盖边界（诚实说明）** — 自动化能证明「逻辑对、按钮点得到、回放不漂移」，证明不了「手感跟手」和「真机观感」。后两项仍然靠人试玩，清单见[试玩说明](docs/v2/playtest.md)。取景类结论一律按**实机截图口径**：断桥的三机位冻结图与判据见[三机位基线](docs/v2/evidence/baselines/bridge-snow/README.md)，改背景几何或镜头后必须重拍，不能只改注释。

## 八、文档地图

| 想了解 | 去哪里 |
| --- | --- |
| 战斗设计与数值口径 | [v2 战斗设计](docs/v2/design.md) |
| 跨模块接口与事件契约 | [共享接口](contracts/v2/README.md) |
| 五人分工、当前状态与批次 | [开工索引](docs/v2/README.md) |
| 战斗模拟、移动碰撞与兵器 | [A · 战斗](docs/v2/A-combat.md) |
| 输入、镜头与战斗界面 | [B · 输入](docs/v2/B-controls.md) |
| 敌人、群战与本地复盘 | [C · 群战](docs/v2/C-encounters.md) |
| 角色、骨骼动画与水墨资产 | [D · 美术](docs/v2/D-art.md) · [美术交接](art/README.md) |
| 集成、试玩与发布 | [E · 集成](docs/v2/E-integration.md) |
| 背景主题验收与取景口径 | [背景验收](docs/v2/backdrop-acceptance-2026-12-05.md) · [断桥三机位基线](docs/v2/evidence/baselines/bridge-snow/README.md) |
| 场景资产与三镜头实机验收 | [场景验收](docs/v2/scene-acceptance-2026-11-28.md) |
| 试玩采集方法与记录格式 | [试玩说明](docs/v2/playtest.md) |
| UI 视觉 token | [UI-TOKENS](docs/v2/UI-TOKENS.md) |
| 场景样例与固定回放 | [场景样例](fixtures/v2/scenarios.json) · [回放输入](fixtures/v2/encounters.json) |
| 提交与评审约定 | [CONTRIBUTING](CONTRIBUTING.md) |

## 九、已知边界

工程上宁可写清楚，也不假装做完：

- **敌人动作仍偏单调** — 最难档的胜负已由战术而非数值决定，但单个敌人的动作库还不够厚，「动作多元化」是下一轮主线。
- **场地纵深 12.4 m** — 两翼已放宽到 18 m，纵深是回放敏感轴，改动需要重录全部基线。
- **竖屏是「能玩」，不是「定稿」** — 热区与避让可用，但没有做竖屏专属的构图与信息层级设计。
- **手机帧时间未成基线** — 目前只有桌面口径的实测，移动端以「能稳定操作」为准，尚未给出帧率预算。
- **手感与观感无法自动化** — 见上方覆盖边界，最终仍以真人试玩结论为准；取景类结论按实机截图口径，不写进自动断言。
- **背景是舞台远景** — 三套背景都不参与碰撞与可行走区域，不能真的走上断桥或山脊；要走上去是另一轮场地与碰撞评审。

## 十、参与开发

```bash
git switch -c work/<角色>/<任务> origin/main
# 一个 PR 交付一个可验证目标
git diff --check && node scripts/check-v2.mjs
```

提交前请确认：

1. 改玩法 → 附可回放的输入与实测读数；改美术 → 附素材许可与动作预览。
2. 改共享接口 → 列出受影响模块，附新旧样例与迁移方法。
3. 改背景几何或镜头 → 跑 `npm run shots:views -- <backdrop> <tag>`，三机位截图人工比对并更新基线；没重拍视为该次视觉改动未完成。
4. 由至少一位非作者按 PR 当前提交复核；合并人核对无冲突、检查结果与提交一致。

完整约定见 [CONTRIBUTING.md](CONTRIBUTING.md)。

---

<details>
<summary><b>历史 · 回合制原版</b></summary>

v1 是回合制版本，保留作设计参考：[设计方案 v1.4](docs/一寸-设计方案-v1.4.md) · [五人开工单](docs/一寸-五人开工单.md) · [首战样例](fixtures/first-battle.json)。旧 PR 的可复用项与工单迁移记录在[评审记录](docs/v2/review-and-reuse.md)。

</details>
