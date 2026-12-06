# 战斗背景：断桥残雪 / 崎岖山道（验收记录 2026-12-05）

## 目标

给练习场增加两个可切换的战斗背景主题，只做视觉与叙事层：

- **断桥残雪**：石拱桥、断口、桥台残雪、桥下冰面、冷色雾与阴天光。
- **崎岖山道**：三层锯齿山脊、松林、乱石、越走越窄的土路。

默认仍是原驿站，`station` 主题零变化。

## 硬边界（不变式）

1. 不修改 `src/engine/yard.ts` 的 `yard`、`obstacles`、`sightHeight`，不修改扇区与射线。
2. 不修改 `contracts/v2/realtime.ts`，背景不进战斗语义。
3. 装饰网格全部 `isPickable = false`；不加入 `makeBattleCamera` 的 `blockers`，不参与镜头遮挡/淡出。
4. 场内雪片/枯草只是贴地薄片（`y ≈ 0.018`），没有碰撞体，也不覆盖 `yard` 边界之外的战斗判定。
5. 主题只改 `clearColor`、线性雾与两盏灯的色温/强度，不改 tick、AI 或伤害。

## 主题与实现

| 主题 | 参数 | 主要几何 |
|---|---|---|
| `station` | 恢复原 `clearColor`、雾 14–52、灯光 1.18/0.85 | 原驿站 GLB，不新增网格 |
| `bridge-snow` | 冷白雾 13–70，天空光 1.06，日光 0.55 | 14 段石拱桥（缺 2 段形成断口）、断口碎石、双侧栏板与雪盖、桥台/雪坡、冰面、两层远山、场内 4 处残雪贴片、矮墙雪盖；桥体偏 +X 7 m、z=8.5、跨度 8 m（重新构图见下） |
| `mountain-road` | 灰绿雾 14–90，天空光 1.02，日光 0.80 | 3 层锯齿山脊（27/38/50 m）、14 棵松树、8 组乱石、土路、18 处路边枯草 |

几何全部程序化生成（Babylon 内置 box / sphere / cylinder / ground + 自建 ridge `VertexData`），**不引入外部 GLB**，因此：

- 单文件离线构建体积基本不变（只增加压缩后的代码）。
- 素材许可：无第三方模型/贴图，无需新增 CC0/CC-BY 署名；实现文件即唯一来源。

## 接入方式

- 准备面板新增「背景」下拉：驿站 / 断桥残雪 / 崎岖山道，切换即时生效，不重开战斗。
- URL `?bg=station|bridge-snow|mountain-road` 优先于面板默认，便于分享特定画面；非法值回落到 `station`。
- 主题切换会先 `dispose()` 旧主题的网格与材质，再建新主题，反复切换不累积。

## 验证

```bash
npx tsc --noEmit
npm run build
node scripts/check-v2.mjs
node scripts/replay-v2.mjs
node scripts/browser-v2.mjs   # 键鼠/三机位/三条固定回放（需先 build）
```

浏览器验收（Playwright + 本机 Chrome，SwiftShader 软件渲染）：

- 三个主题分别截图：`?bg=station` / `?bg=bridge-snow` / `?bg=mountain-road`。
- 断言页面无 `pageerror`、无 console error；`#stage[data-ready=true]` 出现。
- 断言背景切换后 HUD 关键元素仍在视口内（`#panel`、`.lower-hud`、`#danger`）。
- 断言 `?bg=bridge-snow` 与 `?bg=mountain-road` 下仍能进入战斗并推进 tick（背景不阻断渲染循环）。

> 截图与实测读数见下方「结果」；本节命令在提交前逐条执行。

## 结果

构建与逻辑回归（本机，2026-12-05）：

- `npx tsc --noEmit`：0 错误。
- `npm run build`：0 错误，`dist/index.html` 3,157.63 kB（gzip 777.70 kB）；新增只有代码，没有新增 GLB。
- `node scripts/check-v2.mjs`：25 篇 Markdown、69 个本地链接、6 条场景、3 个示例事件通过。
- `node scripts/replay-v2.mjs`：6 条回放全部 PASS，7 条预警采样 PASS。

浏览器验收（Playwright + 本机 Chrome，SwiftShader；`dist/index.html` 离线打开）：

- 三个主题 URL 生效：`?bg=station` / `?bg=bridge-snow` / `?bg=mountain-road`，面板回显与 URL 一致。
- 三主题各进入战斗并推进 tick（气血发生变化），`pageerror` 0、console error 0。
- 准备面板连续切换 `bridge-snow → mountain-road → station → bridge-snow → mountain-road` 五次，无报错，选择值不漂移；切换只重建背景网格，不重开战斗。
- `npm run test:touch-browser`：竖屏 390×844、横屏 844×390 均 PASS，HUD 无重叠，0 浏览器错误——新增「背景」下拉没有挤坏触控布局。
- CI `graybox`（bundled Chromium + SwiftShader）`node scripts/browser-v2.mjs` PASS：三条固定回放 pair-spear 273 / four-sword-spear 320 / four-bow-whip 625 ticks，`four-bow-whip` 按 636f9bc 已接受的 52 伤害口径记录，0 browser errors（run 47480782917）。

截图（默认第三人称镜头，`docs/v2/evidence/`）：

- `backdrop-station-2026-12-05.jpg`
- `backdrop-bridge-snow-2026-12-05.jpg`（重新构图前的旧取景，仅作 A/B 基线）
- `backdrop-mountain-road-2026-12-05.jpg`

### 断桥重新构图后的三机位补拍（同日追记）

**口径**：本节及下方「已知边界」中关于遮挡、切边、构图是否可读的结论，一律是**实机截图口径**
（1280×720、SwiftShader、准备态隐藏面板；高位俯视在实战态截取）。自动化只保证几何与回放，
不保证观感；文字结论必须与对应截图同看，换参数后要重拍。可重跑命令与冻结基线见
[三机位基线](evidence/baselines/bridge-snow/README.md)。

- `backdrop-bridge-snow-reframe-third-2026-12-05.png`
- `backdrop-bridge-snow-reframe-fixed-2026-12-05.png`
- `backdrop-bridge-snow-reframe-high-2026-12-05.png`

原构图把断桥贴在 x=0、+Z 正后方，第三人称里被驿站牌坊整片挡住；固定全景又把桥拱切在上缘。
改为桥体偏 +X 7 m、z 从 11.6 收到 8.5、跨度收窄到 8 m、拱高 0.9、岸高 0.7；桥台、雪坡与冰面
全部由这三个量推导并同步偏移。三机位实机读数：第三人称断口与右半桥体完整入画；固定全景桥拱
完整落在上缘以内；高位俯视只见场地与雪坡边缘，无切边碎片。参数化关系未变，不会出现零件错位。

## 回退

删除 `src/integration/backdrops.ts`，把 `makeStage` 的第二参数与返回的 `backdropId/setBackdrop` 去掉，移除 `index.html` 的 `#backdrop` 与 `main.ts` 的三行接线即可恢复单主题；无数据/存档需要迁移。

## 已知边界

- 断桥与山脊是「舞台远景」：相机仍只在 `yard` 内跟随玩家，装饰不提供可行走区域。若要真的走上断桥，需要单独走 `yard` 放宽与碰撞评审，不在本 PR 范围。
- 断桥重新构图后默认第三人称与 `固定全景` 都能看到完整桥体（**实机截图口径**，补拍三机位见上）。`固定全景` 仍是高位俯视，背景桥只占画面上方一小块，不参与战斗判定；`高位俯视` 只见场地与雪坡边缘，桥体不入画，这是机位差异，不是遮挡缺陷。
- 山脊是单面剪影（`backFaceCulling = false`），从场地内看成立；不承诺绕到山背后的视角。
- 未做低配/移动端帧率专项；主题只增加静态网格与平涂材质，按现有场景验收口径（`scene-acceptance-2026-11-28.md`）复测。
