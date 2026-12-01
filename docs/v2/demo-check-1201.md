# 演示前 UI / 触控复核（2026-12-01）

负责人 B（`2296033235`）· 基线 `main` @ `fe10189`（#49 触控收编合入后）· 供 #9 收尾与 #94 发布自检引用

## 一句话结论

`main` 上准备界面与战斗 HUD 在 **4 个难度档 × 桌面/手机横/手机竖** 共 12 种组合下**零问题**；
复核中另发现并修掉一处多威胁提示的**文字挤压**（#69 遗留 + #84 token 被覆盖）。

## 复核矩阵（构建产物 `dist/index.html`，`file://` + offline，与 CI 一致）

脚本：4 档（intro / standard / guarded / origin）× 3 视口（1440×900 / 390×844 / 844×390），
每格检查：进入战斗、准备界面按钮命中自身、触控层挂载、方向提示槽、兵器条、token 已生效、控制台零报错。

| 档位 | 桌面 | 手机竖屏 | 手机横屏 |
| --- | --- | --- | --- |
| intro | ✅ | ✅ 触控层 block、出招键 47px | ✅ 触控层 block、出招键 78px |
| standard | ✅ | ✅ | ✅ |
| guarded | ✅ | ✅ | ✅ |
| origin | ✅ | ✅ | ✅ |

12 格全部 `mode=play`、`enterHit=enter`、`equip=4`、`--yc-paper` 生效、0 报错。

## 方向提示（#69 的 `[data-side]` 四槽）

竖屏 / 横屏 × 单挑 / 双敌 / 四敌，逐帧采样每条提示的实际盒子，与摇杆、主键、次键、气血卡、工具栏求交：

| 场景 | 出现的方向 | 与触控热区/气血卡重叠 |
| --- | --- | --- |
| 竖屏 单挑 | front | 无 |
| 竖屏 四敌 | front / left / right | 无 |
| 横屏 单挑 | front | 无 |
| 横屏 双敌 | front / left | 无 |
| 横屏 四敌 | front / left / right | 无 |

数字示例（竖屏四敌）：front 槽 y 498–523、左右槽 y 388–444；摇杆 y 675–795、次键 y 699–746、气血卡 y 86–280。

## 本轮修掉的问题

**同一方向的多条威胁挤成一行压字**（`src/integration/style.css` 的 `#danger > span`）。

`main.ts` 对同一方向的威胁用 `"\n"` 拼接，但该槽没有 `white-space: pre-line`，
两条提示合成一行、字压在描述上，读出来是「前方 · 弓手箭路，横移或借桩前方 · 枪手直刺」这种错句。
修法：`white-space: pre-line` + `line-height: 1.45`。

顺带：这处样式在 #96 合并时被 #69 的裸色值版本覆盖，丢掉了 #84 的 token，
一并发回 `--yc-cinnabar` / `--yc-paper` / `--yc-r-sm` / `--yc-fs-body` / `--yc-track-tight`。

修复前后对比见 `portrait-four.png`（同一次四敌遭遇，两条提示已分行）。

## 回归

| 命令 | 结果 |
| --- | --- |
| `npm test` | 全绿（logic + build + touch-browser） |
| `node scripts/browser-v2.mjs` | 灰盒 PASS，273 / 320 / 625 步三条无伤路线，0 browser errors |
| `npm run build` | 通过，无 CSS 警告；`dist/index.html` 3,147.7 kB |

## 边界

- 全部读数为本机 Edge 141 / Chromium 141 + SwiftShader 采集，**不是真机**；
  真机握姿与手感仍待 #23 试玩记录。
- 竖屏出招键 47px（#49 方案），达标但比横屏小；已写入 [TOUCH-LAYOUT.md](TOUCH-LAYOUT.md)。
- 四敌在 intro 档挂机约 3 秒即被击倒，无法长时间取样；方向提示的碰撞检查改用逐帧采样
  而非单张截图，避免「截图恰好没提示」的漏判。
