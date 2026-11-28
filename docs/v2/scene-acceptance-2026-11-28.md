# 《一寸》#15 场景验收材料（D 签收）

日期：2026-11-28 · 对应：#15（山道驿站 3D 场景与水墨远景）· 环境：Windows 10 x64 · Blender 5.2.5 LTS · Babylon.js 8.26.0 · Edge 158 / Intel Iris Xe（真 GPU, D3D11）
验收人：D（@lishuyi6899528-stack）

背景：场景资产本体（`station.glb`：院子/门廊/双柱/矮墙/侧路/灯笼，三层 `ink_ridge` 水墨远景）由 B 在 PR #25 交付并已进 main。本记录补齐工单点名、而 E 复核（2026-11-27）判定缺失的 D 侧材料：走位录像、远景构图对照、前后边界对比、目视遮挡检查、真机帧时间、未接入清单。

## 一、前后对照：换资产前后回放边界与落点

方法：取 PR #25 合入前的灰盒提交（`dd3231f`，worktree）与 main（`e68580c`），各跑 `npm run replay && npm run replay:engine`，输出逐行 diff。

- **共有 31 行逐字节一致**，关键行：
  - `bow PASS 柱子后 guard hp 100 / 空档 guard hp 76`（柱后挡箭生效，落点不变）
  - `wall-slide PASS 法向停住后仍向 -Z 推进 0.64 米`（贴墙滑行不变）
  - `nav PASS 可达点 8 个（不含墙后），120 步后枪手停在 (-4.8, 0.6)`（绕柱可达点与落点不变）
- diff 仅多出 main 侧 8 行——是 #25 之后新增的测试（`late-intent`/`dup-shot`/`pillar`/`wall-edge` 等），非行为差异。
- **结论：替换灰盒视觉资产没有改动任何判定边界与落点**（验收项 1 ✓）。

## 二、近场走位录像

- 文件：`docs/v2/evidence/d15-walkthrough.webm`（12.5 s / 299 帧 / 24 fps / 1280×720，WebM，3.1 MB）。
- 内容：`#replay=four-bow-whip` 四敌无伤回放全程（第三人称镜头）：入场 → 门廊柱间走位 → 借柱躲箭 → 换鞭打断弓手 → 过关（结算「无伤 10.4 秒，伤害 400，受伤 0」）。
- 复现：`npm run build` → 打开 `dist/index.html#replay=four-bow-whip` → 点「播放回放」；或直接看本文件。
- 对照：`bow` 回放路线含绕柱与柱后站位（与 §一 的 `bow PASS` 同源），录像中箭矢被柱体遮挡当步落空可见。

## 三、远景构图对照

- 文件：`docs/v2/evidence/d15-vista-comparison.png`（左参考右实机并排；组件 `d15-vista-compare.html` + 素材 `d15-vista-reference.webp` / `d15-vista-game.png`）。
- 参考：原始驿站概念图（git 历史 `ae3b6e7`，1024×576）——水彩灰青、远山留白、雾带、近景深色屋顶压边。
- 实机：四敌回放战斗中第一人称截图（1280×720）——三层 `ink_ridge`（ground-ink / dilute-ink / mist-ink）随距离递进变淡、山脚白雾（`fogStart 14 / fogEnd 51`）、天空亮层，近景门廊屋檐深色压边。
- 对照读数：构图三段（近景屋顶压边 / 中景场地留白 / 远景山-雾-天分层）与参考图一一对应；灰青色域一致（实机 `#677C78 / #81948C / #9CAA9E` 三层 + 天空 `#CFD6D2` 区间）。
- 远景不参与碰撞：`ink_ridge` 不在 `src/engine/yard.ts` 的 `obstacles` 列表（验收项 2 的远景半边 ✓）。

## 四、遮挡与视角边缘目视检查（三镜头）

截图在 `docs/v2/evidence/`（四敌回放战斗中实拍）：

| 文件 | 镜头 | 目视读数 |
|---|---|---|
| `d15-occlusion-third-person.png` | 后上方第三人称 | 全场可见：双柱、门廊横梁、灯笼、矮墙、四名敌人、朱砂预警扇面；无角色被场景遮挡丢目标；画面边缘有远山剪影，HUD 完整可读 |
| `d15-occlusion-first-person.png` | 第一人称 | 近身刀兵遮挡中线（贴身交战预期行为），持枪手部入画；远山与雾占据上半幅；准星与 HUD 可读——镜头边缘无穿模、无黑边 |
| `d15-occlusion-high-camera.png` | 高位俯视 | 门廊屋檐遮挡其正下方场地（俯视预期遮挡），其下敌人预警扇面仍可辨；玩家在屋檐边缘时被屋顶半掩——与设计「高位俯视看队形」一致；三个镜头均能在同一场地复验（验收项 2 ✓） |

进门（z=3.9 门洞）在现有回放路线中未覆盖走位，见 §六 未接入清单。

## 五、真机帧时间（灰盒 vs 加水墨，同一台真机）

`node scripts/profile-v2.mjs`（Chromium 158 headless，1920×1080，D3D11 真硬件，四敌弓鞭回放，预热 0.7s 后采样 6s / 361 帧）：

| 构建 | 体积 | P95 帧时间 | GPU |
|---|---|---|---|
| 灰盒（`dd3231f`） | 1,544.42 kB | **16.8 ms** | Intel Iris Xe |
| 加水墨（main `e68580c`） | 2,547.28 kB | **16.8 ms** | Intel Iris Xe |

- 目标 ≤ 20 ms（E 验收表）：两个构建均通过；**加水墨后 P95 无变化**。
- 独立复现 B 在 PR #25 报的 16.9 ms（其环境 Windows Edge 135 / Intel UHD）：本机 Iris Xe + Edge 158 得 16.8 ms，量级与数值吻合（验收项 3 的帧时间半边 ✓）。

## 六、未接入清单（本批不做 / 不在回放覆盖内）

| 项 | 状态 | 归属 |
|---|---|---|
| 鞭、弓的 3D 兵器模型 | 未建模；战斗中由浏览器米制曲线绘制（`art/README.md` 口径） | 后续批次（D） |
| 门洞外出走位（穿 z=3.9 到驿站外） | 现有三条回放路线均不出门洞；未覆盖 | 建议后续补一条回放（A/E） |
| 中庭俯仰角 / 地面天花材质 | 无实拍素材（11-29 现场采集后才有），暂用纯色 | #10 现场采集后（D008 后续批次） |
| 水墨材质细化的角色/兵器贴图 | 首批灰材质 + 程序化纯色；样机节奏确认后再上 | 后续批次（D） |
| 五位首次玩家试玩记录 | 未采集 | #23 |
| 遮挡下的敌人导航增强 | C 的绕行用现有锚点已过 `nav PASS`；更复杂遮挡待压测 | C |

## 复现命令

```sh
npm ci && npm run build          # 离线单文件 dist/index.html
npm run replay && npm run replay:engine   # §一 的回放对照
CHROME_PATH="<chromium>" node scripts/profile-v2.mjs   # §五 帧时间（灰盒需另取 dd3231f worktree 构建）
# 录像/构图对照：浏览器打开 dist/index.html#replay=four-bow-whip 播放；V 切镜头
```
