# 开源资产 / 玩法 / 创意调研（山地模式）

调研快照：2026-12-20。对象：能给《一寸》山地模式（`docs/v2/mountain-plan.md`）拿来用的开源代码、资产与玩法参考。star、体积、更新时间均为当日通过 GitHub API 或项目页读取的值，**会过期；动手前重读仓库 `LICENSE` 原文**。

约束回顾：

- 本仓代码许可是 **Apache-2.0**（`LICENSE`），山地模式当前在 `proto/mountain` 分支。
- 山地渲染与碰撞同源、**不引外部 GLB/贴图**；人物模型已冻结。当前单文件构建 `dist/mountain.html` 约 3.3 MB（gzip 约 0.83 MB），手机竖屏优先，体积预算敏感。
- 本仓目前没有 `THIRD_PARTY_NOTICES` / `NOTICE` 文件；首次引入第三方内容时新建并登记。

## 许可速判（相对 Apache-2.0 仓 + 单文件打包）

| 许可 | 能否并入代码/资产 | 义务 |
|---|---|---|
| MIT / BSD / Apache-2.0 / Unlicense / CC0 | 可以 | 保留版权与许可原文（CC0/Unlicense 一般无义务；仍建议登记出处） |
| OFL 1.1（字体） | 可以，字体本身仍为 OFL | 随包保留 `OFL.txt`；子集化属于修改，遵守 OFL，不用作者名义背书 |
| CC BY 3.0 / 4.0 | 可以 | 必须署名（作者 + 来源 + 许可） |
| GPL / AGPL / CC-BY-SA | **不要并入** | 传染性条款与单文件打包、Apache-2.0 不兼容；只能看玩法/设计 |
| 自定义许可（QAL、Wuxia GO 等） | 逐条读 | 常见「可进产品、不可单独再分发资产」；默认不入源仓 |
| 无许可 / 不明 | 不要用 | 保留一切权利 |

## 结论先行

1. **最值得直接用：长风 Long Wind（`jbang2004/long-wind`）——代码 MIT。** 它几乎就是本项目想走的下一步：浏览器实时武侠动作、全 WebAudio 合成（古琴/箫/堂鼓/锣 + 兵击/弹反/脚步/天气）、0.15 s 完美弹反 + 破绽/处决 + 翻滚无敌帧、盾兵/枪兵/弓手/刺客、群战同时出手名额、程序化水墨 HUD、剑光拖尾、30 项无头玩法测试。**只取代码与数值，不碰它的角色模型和 Mixamo 动作**（两者不在 MIT 内）。
2. **极小依赖：ZzFX（MIT，单文件 1.2 KB）+ ZzFXM（MIT，622 B）。** 不想一次移植长风的整套音频引擎时，先用它们把声音响起来；音色设计器可离线用 jsfxr（Unlicense）。
3. **美术三大件（角色、建筑、地形）继续自产。** 低模素材包与水墨武侠风格不搭，还会推高单文件体积；素材只取字体（OFL）和少量图标（CC BY / CC0）。
4. **许可见坑：** Quaternius 现行许可为自定义 **Quaternius Asset License (QAL) v1.0**（页面标注更新于 2026-08-28），已不是 CC0——允许进产品、免署名，但禁止把资产本身单独再分发；要 CC0 用 Kenney / KayKit / Poly Haven。
5. **铜锣警报、信筒送达、清寨换旗** 没找到可直接搬的宽松许可实现，按方案自研；长风提供的是相邻零件（AI 协调器、telegraph 音效、人群恐慌）。

## A. 直接可用（MIT / Unlicense，需保留声明）

### A1. 长风 Long Wind — `jbang2004/long-wind`

| 项 | 事实 |
|---|---|
| 许可 | 代码 **MIT**（Copyright (c) 2026 jbang2004）；`LICENSE` 末尾明示：第三方资产各自保留许可。`public/assets/models/*`（Tripo AI 生成）与 `public/assets/anims/mixamo.glb`（Adobe Mixamo）**不在 MIT 内**；Poly Haven 素材为 CC0；字体 Ma Shan Zheng / Noto Serif SC 为 OFL |
| 体量 | ~38,000 行 JS/GLSL、151 个源文件；运行时唯一依赖 three.js；136 stars（2026-12-20） |
| 玩法 | 三章（草原 / 竹林夜雨 / 江南长街）；轻/重连击、格挡 + 完美弹反、闪避无敌帧、架势崩溃与处决、剑气、击飞击倒、锁定、弓；敌人 `bandit / bandit_heavy / spearman / archer / shieldman / assassin(boss)` |
| 音频 | 全程序化，零音频文件：音乐、兵击、雨、雷、人声、市井喧哗全部 WebAudio 实时合成 |
| 测试 | `node src/game/test/run.mjs` 无头玩法测试 30 项 |

**可借零件（按对本项目的价值排序）：**

| 能力 | 看哪里 | 可直接借的细节 |
|---|---|---|
| 弹反 / 破绽 / 翻滚 / 手感 | `src/game/combat.js`、`src/game/player.js` | `parryWindow: 0.15`（受击前 150 ms 内按下格挡 = 完美弹反，否则普通格挡并累积自身架势，满了破防）；`hitstop { light: 0.075, heavy: 0.13, clash: 0.07, parry: 0.13, kill: 0.18 }`；`shake { light: 0.32, heavy: 0.62, clash: 0.34, parry: 0.36, hurt: 0.5, kill: 0.55 }`；完美弹反 → 敌人硬直 + 慢镜脉冲 + 聚焦值；重击标 `unblockable` 不吃格挡；翻滚 `iframes`，闪避时机准再触发 `slowmo(0.55, 0.12)`；输入缓冲 `buf { light, heavy, dodge, special, thrust }`；处决目标 = 架势崩溃硬直且在伸手范围内的敌人 |
| 敌人分型数值 | `src/game/enemy.js` 的 `KINDS` | `bandit` hp70/posture70；`bandit_heavy` hp150/动作慢；`spearman` hp80/长距控制；`archer` hp55/射程 5–22 m/被贴身会踢开并风筝；`shieldman` hp110/藤盾正面挡轻击、重击或绕后破；`assassin(boss)` hp700/posture190。可直接改造成方案里的「盾匪、快刀手」 |
| 群战可读性协调器 | `src/game/ai.js` | `Coordinator { maxAttackers = 2, spacing = 0.7 }`：同时最多 2 人持进攻名额，两次出手至少间隔 0.7 s，杜绝一起砸；环位分配给敌人（绕玩家形成圈子，并把围攻扇面放在镜头逆光侧，让敌人从正面来、不从背后偷袭）；循环 `approach → circle → token → close → attack(telegraph glint) → recover → circle`。我们可借「名额 + 间隔 + 环位」，不用照抄逆光规则 |
| 全程序化音频引擎 | `src/audio/engine.js`、`sfx.js`、`instruments.js`、`music.js`、`ambience.js`、`weather.js`、`crowd.js` | 总线 `voices → bus(music/sfx/amb/ui) → sum → glue → makeup → limiter → master`，带 `reverb`/`echo` 发送；生成式山谷混响 IR、双抽头回声（「远山回应」）、白/粉/棕噪声。SFX：`whoosh` 噪声带通 800→2000 Hz 扫频；`clash` 非谐分音对（~1.8 kHz × 1, 2.756, 5.404…）+ 瞬态 + 闷响；`parry` 更亮更长的金属 ring + 低钟 + 上升 shimmer；`hit` 80 Hz 闷击 + 布料噪声 + 切割；`step` 草地（脚跟 + 脚尖 + 裤脚）/ 碎石（多颗粒 + 闷响）；`telegraph`（危险提示）、`dodge`、`evade`、`hurt`、`posture`、`land` 等。乐器：古琴 Karplus–Strong（滑音、吟猱、泛音、丝弦摩擦）、箫（周期波 + 跟踪音高的气息噪声）、堂鼓（下坠膜 + 非谐泛音 + 鼓槌瞬态）、锣（非谐分音 + 向下滑音）。配乐：F 宫五声（F G A C D）D 羽调式、句间留白，状态 `title / calm / battle / boss / victory / defeat / silence`，古琴提前 ≤2 s 预渲染防卡帧；`renderOffline` 可离线渲染 WAV 做电平验收 |
| 水墨 HUD / 触屏按钮 | `src/ui/brush.js`、`hud.js`、`touch.js`、`style.js` | `brush.js` 用 Canvas 2D 生成笔触（藏锋按压头、飞白枯笔、毛边、墨晕），输出 CSS mask：`strokeTex / ensoTex / splatTex / washTex`，种子确定、每次一致；`touch.js` 是浮动左摇杆 + 右下扇形「斩/闪/格/气/锁」水墨按钮。正好补方案 §9 与触屏 UI 的质感 |
| 剑光拖尾 | `src/fx/trail.js` | 每刀记录 (base, tip, t) 环，Catmull-Rom 重采样最近 0.14 s（重击 0.2 s）→ 共享动态 ribbon；两层：折射层（扰动背景）+ 加性 HDR 亮边（按太阳染色、随雾衰减）。Babylon 可简化成加性条带 + 渐隐 |
| 无头玩法测试 | `src/game/test/run.mjs` | 不开浏览器/GPU，用替身替掉角色与动画，只测招式表、玩家状态机、AI 协调器、命中/格挡/弹反/无敌帧/不可格挡/架势破/击杀；与 `test/mountain/logic.mjs` 同思路，可照搬用例清单 |
| 美术圣经与接口契约 | `docs/BIBLE.md`、`CONTRACTS.md` | 战斗反馈、音频、HUD、配色规范与模块契约，可当设计与验收参考（不必照单全收） |

- **接入方式**：不要整包引入（three.js、38k 行）。`src/audio/engine.js` 本身不依赖 three；`sfx.js` / `instruments.js` / `music.js` 依赖 `engine.js` 的 `E` 抽象，可改写成 `src/mountain/audio.ts`（或纯 `.js` 模块被 TS import）只保留需要的音色；`brush.js` 是纯 Canvas 2D，可单独拿。弹反/翻滚则按 `combat.js`/`player.js` 的状态机语义写进我们的 `combat.ts`（我们物理与渲染同源，结构不同，不能直接复制文件）。
- **合规**：复制或改写上述 MIT 文件时，建 `THIRD_PARTY_NOTICES.md`，放 MIT 原文 + `Copyright (c) 2026 jbang2004` + 来源 URL 与快照日期，并注明我们改了哪些文件。
- **不能拿**：`public/assets/models/*`（Tripo AI）、`public/assets/anims/mixamo.glb`（Mixamo）——单独提取或再分发有风险；我们也不需要（人物已冻结、动作自产）。

### A2. ZzFX / ZzFXM / jsfxr

| 项目 | 许可 | 体量 / 热度（快照） | 拿来做什么 | 注意 |
|---|---|---|---|---|
| `KilledByAPixel/ZzFX` | MIT | 843★；`ZzFXMicro.min.js` **1,226 B**，`ZzFX.js` 10,369 B | 单函数程序化音效 `zzfx(...)`；自带网页 Sound Designer / Soundboard 可调好参数再抄进代码；噪声、滤波、包络、滑音、声像齐全 | micro 版功能有裁剪但足够短音；无循环音乐能力 |
| `keithclark/ZzFXM` | MIT | 477★；`zzfxm.min.js` **622 B** + 随附 `zzfx.js` 1,465 B | 用 ZzFX 当乐器做多轨序列/循环配乐，适合菜单、鼓点、简单主题 | 最后更新 2023-12；做古琴/堂鼓/锣的武侠音色仍以长风 `instruments.js` 更对味 |
| `chr15m/jsfxr` | Unlicense（公有领域） | 510★ | 浏览器里的 sfxr 克隆；离线调音色、导出 WAV 或参数 | 建议只当设计工具，运行时不要同时带两套合成器 |
| Tone.js / Howler.js | MIT | 15,094★ / 25,491★ | 完整 Web Audio 框架 / 音频封装 | 能力和体量远大于需求，不建议为山上引入；现有 `src/ui/battle-sound.ts` 只有 7 个单振荡器音色，缺噪声与滤波，做不出脚步、木箭、鼓 |

## B. 参考（思路 / 着色器 / 生成器；不急着引）

| 项目 | 许可 | 快照 | 可借什么 / 为什么不直接引 |
|---|---|---|---|
| `flowith-ai/OpenShanshui`（Open山水） | MIT（代码与原创资产；`NOTICE` 明示 `music/score.wav` 与 Flowith 品牌不在 MIT 内） | 37★；仓库约 166 MB | 26 秒水墨山水短片 + 570 座画峰 + 可飞行的 three.js 单页。可借：**配色/时间脚本**（墨 → 青绿 → 泼彩 → 夜）用于清寨/结局/读盘；**「风格蔓延」uniform** 做墨迹扩散转场；MIT 的 16 座透明画峰（×4 风格）若体积允许，可挑 1–2 张做结局插画或远景层。不引 Blender/Cycles 管线，不整包进手机包；配乐不能拿 |
| `tbpfs/shan-hai-scroll-3d`（山海汴京图） | MIT | 2★（新仓） | 零依赖 WebGL2 + GLSL + WebAudio 的「活的宋代长卷」：4 境 7 神兽、10 万+ 程序三角，无外部模型/贴图/音频。可看卷轴开场、`墨韻丹砂` / `月夜金` 配色与纯程序化造景。成熟度低，只作参考 |
| `sacshadow/3D_ChineseInkPaintingStyleShader` | MIT | 491★（Unity） | 水墨渲染（轮廓、明暗、宣纸）。可把思路上移植到 Babylon `ShaderMaterial` / 后处理；代码是 Unity HLSL 不能直接用。现有 FXAA + bloom + ACES + 三层远山剪影够用，除非要做「水墨滤镜」模式 |
| `Mugen87/yuka` | MIT | 1,476★；约 42 MB | 独立 JS 游戏 AI：实体/状态机、转向、导航图/NavMesh、感知/记忆。对应「长断崖也能追」与「视野锥」。不建议整库进单文件包；可照它的导航图思路自建 4 m 网格 A*（当前敌人只做局部切线，长崖会放弃） |
| `isaac-mason/recast-navigation-js` | MIT | 458★；约 14.5 MB | Recast Navigation 的 WASM 移植，生成 NavMesh 最稳，但带 WASM 体积与初始化开销，手机首载不划算；敌人寻路真成瓶颈再评估 |
| `SebLague/Field-of-View` | MIT | 321★（C#） | 2D 视野多边形/战争迷雾的经典算法。只借「视野锥 + 遮挡」思路；我们 `combat.ts` 已有三维 `blocksSight`，做弓手/潜行视野可直接复用现成接口 |
| `Azgaar/Fantasy-Map-Generator` | MIT（`LICENSE` 原文；GitHub API 因文件头识别为 NOASSERTION） | 6,306★ | 浏览器奇幻地图生成（Voronoi、政区、道路、标注避让、图例）。我们山海图是自绘 320 px 底图，体量不匹配；可看它的标注避让与未探索处理 |

## C. 素材

| 来源 | 许可 | 能拿什么 | 适配判断 |
|---|---|---|---|
| 字体：**Ma Shan Zheng**（马善政毛笔楷书）、**ZCOOL XiaoWei**（站酷小薇）、**Noto Serif SC**、**LXGW WenKai**（霞鹜文楷） | OFL 1.1 | 标题、匾额、水墨 HUD 中文字 | 目前山地文字吃系统字体栈：`src/mountain/materials.ts:771` 用 `"KaiTi","STKaiti",…`、`src/mountain/style.css:18` 用 `"Songti SC","Noto Serif CJK SC",…`。Android / 部分 Windows 没有楷体，匾额与 DOM 会不一致。建议只把 **Ma Shan Zheng**（或站酷小薇）按实际用字子集化成 woff2（约几十 KB），`@font-face` 加载，Canvas 匾额等 `document.fonts.load` 就绪后再画；保留 `OFL.txt`，子集化算修改，遵守 OFL（不改名冒充、不用作者名义背书）。Noto Serif SC 全量太大，继续用系统回退 |
| `game-icons.net` | CC BY 3.0 | 上千个单色 SVG 图标（锣、旗、信封、望楼、火、地图标记等） | 山海图 / 触屏按钮 / 图例可用；**必须署名**（每个图标作者不同，下载页有标注），写进 `THIRD_PARTY_NOTICES.md` 或游戏致谢页。不愿署名就照现有程序化画法自绘 |
| Kenney（如 3D Nature Kit，330 件） | CC0（官网支持页与资产页均明示） | 低模自然物、UI、音效包 | 可商用、免署名；但通用低模风格与我们 canvas 程序化材质不搭，只建议缺某个小道具时取单件改造 |
| KayKit（`kaylousberg`） | CC0（itch 页明示） | 低模角色/地牢/道具（GLTF/FBX） | 偏西幻低模；不建议替换我们的寨子与人物，可拿武器/盾牌轮廓做参考 |
| Poly Haven | CC0 | PBR 贴图、HDRI、扫描岩石模型 | 写实扫描路线，与「不引外部贴图 + 单文件」冲突，不引 |
| Quaternius | **Quaternius Asset License (QAL) v1.0**（页面标注 last updated 2026-08-28；已非 CC0） | 低模角色/自然/中世纪包 | QAL 允许免费用、改、进商业产品且免署名，但 §3a 禁止把资产本身单独再分发/转售；且不得让人误以为作者背书。若要打包，只把烘焙后的结果放进 `dist`，不把源资产提交进公开仓。综合风格与许可，优先级低于 Kenney/KayKit |
| OpenShanshui 资产 | MIT（除配乐与品牌） | 画峰 PNG（16 座 × 4 风格）、云海、月亮、墨滴/泼溅 | 只作可选加载/结局插画或远山层；先算体积。不整套搬 |
| 现成音频文件包 | 各包不同 | 脚步、金属、环境声 | 不推荐：长风与 ZzFX/ZzFXM 已证明全程序化可行；单文件包每 KB 都要算账。确需时只收 CC0 并逐文件登记 |

## D. 只能当玩法参考（许可不兼容，不能进仓）

| 项目 | 许可 | 能看什么 |
|---|---|---|
| `jynew/jynew`（Wuxia GO / 金庸群侠传式 3D 武侠 RPG，Three.js + React） | 自定义「Project License + Community Asset License」 | 在线 demo 的武侠菜单、任务、地图与编辑器交互；许可非标准 SPDX，默认不引代码与资产 |
| `op7418/guizang-game-skill`（AGPL-3.0，608★） | AGPL-3.0 | 浏览器 3D 动作游戏 demo《雾锁山门》的制作思路；AGPL 与单文件打包 + Apache-2.0 不相容，只看不抄 |
| `veloren/veloren`（GPL-3.0，7,762★）、`OpenMW/openmw`（GPL-3.0，6,850★） | GPL-3.0 | 开源开放世界 RPG 的据点/任务/阵营/NPC 日程设计思路；代码与资产不能进本项目 |
| `luanti-org/luanti`（原 Minetest） | 混合（API 显示 NOASSERTION） | 沙盒模组生态里的中式建筑/玩法点子；不改用其引擎与资产 |

## E. 按模块的落地映射（质量优先总方案）

> 原标题为「对应一周计划的落地映射」；时间盒已由 [mountain-quality-plan.md](mountain-quality-plan.md) 取代，模块与资产的对应关系不变，分层顺序与过门判据以总方案为准。

| 模块 | 用什么 | 预计改动 |
|---|---|---|
| 1. 声音层 | 移植长风 `src/audio/engine.js` + `sfx.js` 的骨架与音色（MIT 声明），加自写的脚步/弓弦/木箭/铜锣；若想先出声，用 ZzFXMicro 顶一版 | 新 `src/mountain/audio.ts`，在 `world.ts` / `combat.ts` 既有事件上挂回调；首次触屏 `AudioContext.resume()`；静音开关与驿站一致；不改 `battle-sound.ts` |
| 2. 弹反 + 翻滚 + 处决 | 长风 `combat.js` / `player.js` 的数值与状态机语义 | `combat.ts` 加 `perfectWindow`（0.15 s）、架势条、翻滚状态与无敌帧、处决；`test/mountain/logic.mjs` 加确定性用例（无浏览器） |
| 3. 盾匪 / 快刀手 + 群战名额 | 长风 `enemy.js` 的 `KINDS` 原型与 `ai.js` 的 `Coordinator(2, 0.7)` | `world.ts` 敌人表加两种；`combat.ts` 的 `updateAI` 加进攻名额；盾匪正面挡轻击、重击/绕后/鞭扫破防 |
| 4. 鼓点 / 古琴 / 锣 + 墨笔 HUD + 拖尾 | 长风 `instruments.js`、`music.js`、`ui/brush.js`、`fx/trail.js` 的思路与必要片段 | 匪首战鼓点状态机；触屏按钮换 Canvas 墨笔 mask；刀光拖尾（Babylon 加性条带简化版） |
| 5. 字体 / 图标 | Ma Shan Zheng 子集；可选 game-icons.net（CC BY） | `@font-face` + `document.fonts` 就绪后重绘匾额；署名进 `THIRD_PARTY_NOTICES.md` 与致谢页 |

## F. 登记与核对纪律

- 首次引入第三方代码/资产时新建 `THIRD_PARTY_NOTICES.md`：名称、作者、来源 URL、快照日期（commit SHA）、许可原文、用到的文件、是否修改。MIT / CC BY 必须保留署名；OFL 只约束字体本身且需随附 `OFL.txt`。
- 不把 GPL / AGPL / CC-BY-SA / 无许可内容并入；LGPL 与自定义许可默认不引，确需时逐条评估并留记录。
- 本页 star、体积、更新时间是 2026-12-20 快照，不保证现在仍成立；把本页当**候选清单**，不是许可证明。实际引入前重新打开对应仓库 `LICENSE` 核对。

## 链接

- 长风 Long Wind：https://github.com/jbang2004/long-wind （在线试玩：https://jbang2004.github.io/long-wind/ ）
- ZzFX：https://github.com/KilledByAPixel/ZzFX
- ZzFXM：https://github.com/keithclark/ZzFXM
- jsfxr：https://github.com/chr15m/jsfxr
- OpenShanshui：https://github.com/flowith-ai/OpenShanshui
- shan-hai-scroll-3d：https://github.com/tbpfs/shan-hai-scroll-3d
- 3D_ChineseInkPaintingStyleShader：https://github.com/sacshadow/3D_ChineseInkPaintingStyleShader
- Yuka：https://github.com/Mugen87/yuka
- recast-navigation-js：https://github.com/isaac-mason/recast-navigation-js
- Field-of-View：https://github.com/SebLague/Field-of-View
- Fantasy-Map-Generator：https://github.com/Azgaar/Fantasy-Map-Generator
- 字体：Ma Shan Zheng `google/fonts/ofl/mashanzheng`、ZCOOL XiaoWei `google/fonts/ofl/zcoolxiaowei`、Noto Serif SC `google/fonts/ofl/notoserifsc`、LXGW WenKai https://github.com/lxgw/LxgwWenKai
- game-icons.net：https://game-icons.net/about.html
- Kenney：https://kenney.nl/support 、https://kenney.nl/assets/nature-kit
- KayKit：https://kaylousberg.itch.io/kaykit-adventurers
- Poly Haven：https://polyhaven.com/license
- Quaternius 许可：https://quaternius.com/license.html
- Wuxia GO：https://github.com/jynew/jynew
- guizang-game-skill：https://github.com/op7418/guizang-game-skill
- Veloren：https://github.com/veloren/veloren ；OpenMW：https://github.com/OpenMW/openmw ；Luanti：https://github.com/luanti-org/luanti
