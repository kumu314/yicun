# #84 战斗界面质感升级 · 验收记录

日期：2026-11-30 · 负责人 B（`2296033235`）· 分支 `work/ui/hud-tokens` · 基线 `main` @ `b6d9e72`
范围：按 Issue #84 的**收缩版**执行——不重做三界面，只统一「准备界面 + 战斗 HUD」的视觉 token。
对照图：[compare.png](evidence/ui-84/compare.png)（左：`main` 现状；右：本 PR）

## 缩编后的三条验收点

| # | 验收点 | 结论 | 依据 |
| --- | --- | --- | --- |
| ① | 准备界面与战斗 HUD 视觉 token 一致 | **通过** | 两处共用 `style.css` `:root` 同一套变量：纸面 `--yc-paper`、朱砂 `--yc-cinnabar`、圆角 `--yc-r-sm`、字距 `--yc-track*`；主行动（入场 / 出招键）同为朱砂实心。计算样式读数见下表 |
| ② | 横竖屏两种布局都不塌、触控热区不被盖 | **通过** | 触控自动化 5/5 PASS（含热区不重叠、在视口内、竖屏收窄）；本单另加 3 视口量测，见「量测」 |
| ③ | 不改战斗逻辑、不动数值 | **通过** | 只改 `style.css` 与 `main.ts` 中一处内联样式；`npm test` 全绿，回放读数与基线一致 |

## 验证命令与实际结果（本机实测）

| 命令 | 结果 |
| --- | --- |
| `npm test` | 全绿：`check-v2` 17 文件 45 链接、engine replay / moves 全部路线 PASS、factory 13、training 15、tiers 8、duel 15、encounters 15、difficulty 15、spear-openings 15、report 36、touch 逻辑 PASS |
| `npm run test:touch` | `mount / stick / attack / secondary / portrait` 5 项 PASS，0 browser errors；「准备界面不能有触控热区遮挡按钮」断言仍成立 |
| `node scripts/browser-v2.mjs`（对 dev server） | 灰盒验收 PASS：双敌 / 四敌三条无伤路线 273 / 320 / 625 步，与此前基线一致；0 browser errors |
| `npm run build` | 单文件 `dist/index.html` 3,144 kB（基线 3,143 kB，gzip 771 kB），无外部资源引入 |
| `git diff --check` | 无空白错误 |

## 量测（改动后，1440×900 / 844×390 / 390×844，DPR 1）

准备界面：主行动按钮完整在视口内，`elementFromPoint` 命中 `#enter` 自身（三视口一致）。

| 视口 | 摇杆 | 出招键 | 次按钮行 | 危险提示 | 两两重叠 |
| --- | --- | --- | --- | --- | --- |
| 桌面 1440×900 | 无（不挂触控层） | — | — | y 670–702 | — |
| 手机横屏 844×390 | 168×168 | 78×78 | y 145–193 | y 272–304 | 无 |
| 手机竖屏 390×844 | 132×132 | 64×64 | y 621–661 | y 338–370 | 无 |

热区尺寸与 `main` 完全一致（168/132、78/64、48/40、56/64），本单只换配色与描边。

## 验收过程中发现并修掉的问题

1. **竖屏工具按钮折成两行**：原来只收字号，390px 宽仍折行，顶栏吃掉画面上沿一截。改成四等分一行，按钮宽高与点按面积不变。
2. **竖屏危险提示压在触控次按钮上**：实测危险提示 y 626–659、右侧次按钮 y 621–661，互相重叠。只把提示在竖屏战斗态提到 `top: 40%`（改后 y 338–370），触控热区一律不动。
3. `#orient-hint` 的内联 `style.cssText` 脱离 token：改为只挂 id，样式收进样式表并引用同一套变量。

## 边界与遗留（未做，如实标注）

- **结算面板未精修**：收缩版只覆盖准备界面与 HUD。结算沿用现有 `.panel` 纸面样式，视觉上与两处一致（同一套纸上），但没有单独的空值/胜负层级设计，留待 #49 之后按需再做。
- **未做真机手感验证**：全部截图在 Edge 141（本机 SwiftShader / 无 GPU）上采集，未在真机手机硬件上目视确认；触控为 Playwright 模拟（`hasTouch` + `pointer: coarse`）。
- **未做 A/B 可读性评测**：hover/交互态只做了 CSS 层确认，未做真人试玩。
- 字号在 320–390px 窄屏下沿用同一套 token，未再单独压档。

## 证据文件

```
docs/v2/evidence/ui-84/
  compare.png                    六组前/后对照拼图
  desktop-ready.png              桌面 · 准备界面
  desktop-battle.png             桌面 · 战斗 HUD
  phone-landscape-ready.png      手机横屏 · 准备界面
  phone-landscape-battle.png     手机横屏 · 战斗 HUD
  phone-portrait-ready.png       手机竖屏 · 准备界面
  phone-portrait-battle.png      手机竖屏 · 战斗 HUD（危险提示已避开热区）
  before/                        同一批视角在 main 上的原始截图
```

复现：`npx vite --host 127.0.0.1 --port 5179` 起服务，`GAME_URL=http://127.0.0.1:5179/ node scripts/shots-84.mjs` 出图；
`node scripts/probe-84.mjs` 出量测，`node scripts/compare-84.mjs` 拼对照图。三个脚本都是取证用，不进 `npm test`。
