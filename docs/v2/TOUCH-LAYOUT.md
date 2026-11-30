# 触控收编（#49）

日期：2026-11-30 · 负责人 B（`2296033235`）· 分支 `work/b/touch-hud-tokens`（自 PR #85 续做）

本文件把触控布局的**事实**写下来：哪些是正式实现、热区尺寸是多少、竖横屏各自怎么分区、回归怎么跑。
目的就是 Issue #49 说的——别让「手机只能横屏」「竖屏挤成一团」这类约束停留在口口相传。

## 一句话结论

**竖屏已经可用**（不再是「请横过来」的兜底）：战斗 HUD 在上、摇杆缩到 120px 放左下、两组按钮各一排放在下方。
桌面键鼠路径完全不受影响（触控层只在粗指针设备挂载）。

## 触发与挂载

| 项 | 规则 |
| --- | --- |
| 设备门控 | `matchMedia("(pointer: coarse)")`，细指针设备不挂任何 DOM |
| 挂载时机 | 仅 `body[data-mode="play"]`；准备、暂停、结算界面不挂（避免盖住「入场试兵」） |
| 旋转处理 | `matchMedia("(orientation: portrait)")` 变化时 `touch.release()`，清掉旋转后失效的手势与瞄准指针 |
| 安全区 | `env(safe-area-inset-*)`，并配合 `viewport-fit=cover`；实测左右内缩 32 px / 28 px |

## 热区尺寸（实测，390×844 / 844×390，DPR 2）

| 元素 | 桌面 | 手机横屏 | 手机竖屏 |
| --- | --- | --- | --- |
| 摇杆热区 | 不挂载 | 168×168 px（位移半径 58 px） | `clamp(92px, 31vw, 120px)`，实测 120 px |
| 出招键（斩） | 不挂载 | 78×78 px | `clamp(42px, 12vw, 50px)`，实测 47 px |
| 主键（拨 / 兵 / 闪） | 不挂载 | 68×68 px | 同上，47 px |
| 次键（锁 / 镜 / 停 / 重） | 不挂载 | 48×48 px | 同上，47 px |
| 按钮排布 | — | 右侧：次键一排 4 个在上，主键 2×2 在下 | 下方：次键一排、主键一排 |

竖屏所有按键统一取 `--portrait-key`（42–50 px，随宽度伸缩），保证拇指够得着又不盖住对手剪影。

## 竖横屏分区

**横屏（`orientation: landscape`）**：右手单侧操作，摇杆与按钮都贴右下；左下留给走位视线。
准备面板短屏贴底、可滚、按钮吸底。

**竖屏（`orientation: portrait`）**：三段式——

1. 顶部：工具栏四等分一行（宽高不变，点按面积仍是 44px 高）；
2. 中部：气血卡 + 战斗画面，危险提示由 `#danger` 的 `[data-side]` 四个方向槽定位；
3. 底部：状态行与兵器条（`footer`）抬到触控区之上，再往下依次是次键排、主键排，摇杆在左下。

所有尺寸都以 `#danger > span`、`footer`、`.touch-pad` 三处实测坐标为准，改动后请复跑量测。

## 视觉

触控层沿用 [UI-TOKENS.md](UI-TOKENS.md) 的同一套变量：深玻璃底 `--yc-glass-soft`、纸色细描边
`--yc-glass-edge-strong`、出招键朱砂实心 + 金边（与准备面板主行动同色）、摇杆头一小片宣纸。
字号走 `--yc-fs-title` / `--yc-fs-body` / `--yc-fs-small`。

## 回归怎么跑

| 命令 | 覆盖 |
| --- | --- |
| `npm run test:touch` | 逻辑层：摇杆向量换算、叠加归一化、镜头旋转；外加 DOM stub 层面的挂载门控 |
| `npm run test:touch-browser` | 真浏览器：竖横屏各自的瞄准、斜向位移、换兵器、锁定命中、闪步、暂停、安全区；**已并入 `npm test`** |
| `node scripts/browser-touch.mjs` | 快速冒烟：mount / stick / attack / secondary / portrait 五项 |
| `node scripts/browser-v2.mjs` | 灰盒：桌面三场无伤回放 + 机位不变性 |

本单实测（Edge 141 / Chromium 141，本机 SwiftShader）：

- `npm run test:logic` 全绿（含 tactics、record:check、build-art-guard）
- `npm run test:touch-browser`：竖屏 aim 0.320 / 斜向 0.106,0.105；横屏 aim 0.320 / 斜向 0.106,0.107；**0 browser errors**
- `node scripts/browser-v2.mjs`：273 / 320 / 625 步三条无伤路线，与基线一致
- 量测：390×844 与 844×390 下，气血卡 / 状态行 / 兵器条 / 摇杆 / 主键 / 次键 / 危险提示各方向槽**两两不重叠**

## 已知边界

- 实机握姿与手感仍需 #23 的试玩记录确认；本单的触控读数是 Playwright 模拟（`hasTouch` + `pointer: coarse`）。
- 横屏「前方」危险提示是居中的 `max-width: 52vw`，在 844 宽下距摇杆边界仅 ~110 px、不重叠；若以后提示文案更长，需要复核是否会压到摇杆。
- 竖屏按钮取 `--portrait-key` 单值，极端窄屏（< 360px）未单独测。
