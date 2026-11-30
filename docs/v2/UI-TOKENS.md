# 界面视觉 token（#84）

版本：v1 · 2026-11-30 · 负责人 B（`2296033235`）· 对应 [Issue #84](https://github.com/kumu314/yicun/issues/84)

本文件是准备界面与战斗 HUD 的**唯一视觉契约**。后续界面改动沿用这里的变量，不再各自写色值与字号。
全部定义在 [`src/integration/style.css`](../../src/integration/style.css) 顶部的 `:root` 里，桌面与手机横竖屏**共用同一套**。

## 立意

取自 [D-art.md](D-art.md)：大片灰墨明暗负责空间，朱砂只留给危险与主行动，金只做「当前选中」的点缀。
纸面用宣纸暖白，纸纹由纯 CSS 重复渐变生成——**不加载任何外部字体或图片**，保持 `dist/index.html` 单文件自包含。

三条使用规则：

1. **朱砂不铺面**：只有主行动按钮、危险提示的左侧压边、敌人气血条、印章用朱砂。
2. **金不做底**：金只出现在选中的兵器槽下划、锁定状态文字、攻击键描边。
3. **纸面只用 2–4px 圆角**：宣纸是压印制，不做胶囊、不做发光。

## 色板

| 变量 | 值 | 用途 |
| --- | --- | --- |
| `--yc-ink-900` | `#141b18` | 最深：纸面标题、遮罩、HUD 深底 |
| `--yc-ink-800` | `#1e2a25` | 主文字（纸底上） |
| `--yc-ink-700` | `#2b3a33` | 面板正文 |
| `--yc-ink-600` | `#3d4d45` | 说明文字、玩家气血条 |
| `--yc-ink-400` | `#6c7a6f` | 次要标注（纸底上） |
| `--yc-ink-300` | `#9aa69a` | 禁用、分隔 |
| `--yc-paper` | `#f2ecdc` | 宣纸本体：面板、气血卡、危险提示底 |
| `--yc-paper-raised` | `#f7f2e6` | 叠在纸上的浅块、选中兵器槽 |
| `--yc-paper-shade` | `#e6dec8` | 纸的压痕、气血条底槽 |
| `--yc-paper-edge` | `#cdbf9c` | 纸的毛边描边 |
| `--yc-cinnabar` | `#9c3a2b` | 朱砂：主行动、危险 |
| `--yc-cinnabar-dark` | `#7c2c20` | 朱砂暗部（按钮渐变下缘） |
| `--yc-seal` | `#a83a28` | 印章红，比朱砂亮一档 |
| `--yc-gold` | `#d8bd85` | 点睛金：选中与锁定 |
| `--yc-gold-deep` | `#a98a54` | 金的分隔墨点、暗部金 |
| `--yc-glass` | `#1e2a25e6` | 深玻璃底板（HUD、工具按钮、诊断窗） |
| `--yc-glass-soft` | `#1e2a25c4` | 深玻璃的轻量版（兵器槽未选中） |
| `--yc-glass-edge` | `#f2ecdc2e` | 深底上的细描边 |
| `--yc-glass-edge-strong` | `#f2ecdc59` | 深底上的强调描边 |

## 字号 / 字重 / 字距

| 变量 | 值 | 用途 |
| --- | --- | --- |
| `--yc-fs-hero` | `clamp(34px, 4.2vw, 56px)` | 面板主标题（试兵 / 歇手 / 战果） |
| `--yc-fs-title` | `20px` | 保留给结算标题 |
| `--yc-fs-body` | `14px` | 面板正文、危险提示 |
| `--yc-fs-small` | `12px` | 气血卡、状态行、兵器槽、工具按钮 |
| `--yc-fs-micro` | `11px` | 上标行（山道驿站 · 驿站单挑）、按键提示 |
| `--yc-fw-strong` | `600` | 标题、数值、主行动 |
| `--yc-fw-body` | `400` | 正文 |
| `--yc-track-tight` | `0.06em` | 中文正文 |
| `--yc-track` | `0.16em` | 小标注、小标题 |
| `--yc-track-wide` | `0.34em` | 印章类极短文字 |

## 间距 / 圆角 / 描边 / 阴影

| 变量 | 值 |
| --- | --- |
| `--yc-s1` … `--yc-s5` | `4 / 8 / 12 / 16 / 22px` |
| `--yc-r-xs` / `-sm` / `-md` | `2 / 3 / 4px` |
| `--yc-bw-hair` / `--yc-bw-rule` | `1px` / `2px` |
| `--yc-shadow-paper` | 纸面浮起：大柔影 + 顶部 1px 高光 |
| `--yc-shadow-glass` | 深底贴边：一层柔影，无发光 |

## 字体栈

| 变量 | 值 | 用途 |
| --- | --- | --- |
| `--yc-font-kai` | `"STKaiti", "KaiTi", "Kaiti SC", "Songti SC", serif` | 标题、印章、兵器名、战斗反馈 |
| `--yc-font-sans` | `"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif` | 正文、状态行 |
| `--yc-font-num` | `"DIN Alternate", "Helvetica Neue", "Segoe UI", sans-serif` | 气血数值、交手距离、键帽数字 |

全部为系统字体，缺失时按栈回落到 serif / sans-serif，不请求网络。

## 两个界面如何共用

| 元素 | 准备界面（`#panel`） | 战斗 HUD |
| --- | --- | --- |
| 底板 | `--yc-paper` + 纯 CSS 纸纹 + 顶部 `--yc-cinnabar` 压边 | 气血卡用同一张 `--yc-paper`；工具按钮/兵器槽用 `--yc-glass` |
| 标题 | `--yc-font-kai` + `--yc-fs-hero` + `--yc-ink-900` | 状态行 `--yc-fs-small`；反馈 `--yc-font-kai` |
| 主色 | 「入场试兵」= 朱砂实心 | 出招键 = 同一朱砂实心；危险提示左压边 = 朱砂 |
| 次级控件 | 下拉/兵器框：`--yc-paper-edge` 描边 + `--yc-r-sm` | 兵器槽：`--yc-glass-edge` 描边 + `--yc-r-sm` |
| 选中态 | 复选 `accent-color: --yc-cinnabar` | 选中兵器槽：纸底墨字 + `--yc-gold` 下划 |

## 竖横屏

桌面与手机**共用**上述 token，只改排布，不另起一套：

- 桌面：面板左侧浮起；HUD 顶栏 + 底部兵器条。
- 手机横屏（`pointer: coarse`，高度 ≤ 540px）：面板贴底可滚、按钮吸底；触控层覆盖。
- 手机竖屏（`pointer: coarse`，竖屏）：隐藏印章与气血条，顶栏四个工具按钮四等分一行；
  触控键收一档（56/64px）、摇杆 132px。

触控热区尺寸由 #86 的 `scripts/browser-touch.mjs` 回归兜底；本单**只改配色与描边，不改任何直径、间距与定位**。

## 改界面时的检查清单

1. 颜色只从上面的变量取，不写裸色值（除纯透明与 `#000`/`#fff` 的描边高光）。
2. 新增纸面元素用 `--yc-paper` + `--yc-shadow-paper`，不要另造阴影。
3. 新增主行动用 `.primary`，不要再调自己的朱砂渐变。
4. 触控热区改动必须同时更新 `scripts/browser-touch.mjs` 的断言，不能只改样式。
