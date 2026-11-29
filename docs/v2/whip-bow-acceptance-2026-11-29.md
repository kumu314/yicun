# 《一寸》#51 鞭弓兵器验收记录（D 签收）

日期：2026-11-29 · 对应：#51（补齐鞭、弓兵器模型与持械动作）· 基线 `main@a6aa03a` · 分支 `work/d/whip-bow-assets`
环境：Blender 5.2.5 LTS · Babylon.js 8.26.0 / Vite 6.4.6 · Edge 158 / Intel Iris Xe（D3D11）
验收人：D（@lishuyi6899528-stack）

## 一、新增资产

`art/build_assets.py` 兵器集合新增两件（与剑枪同约定：握把原点、兵刃/箭道沿导出后 +Z、`empty()` 父节点），全程序化生成、无第三方素材：

| 兵器 | 构件 | 约定 |
|---|---|---|
| `whip` 软鞭 | 木柄 + 朱砂箍/柄尾 + 灯黑弧形皮绳（`whip_rope` 单网格 13 环渐细弧管，收势微弯）+ 钢梢 | 全长 ≈1.9 米；右手挂点 |
| `bow` 弓 | 竹胎弧臂（`bow_stave` 13 环、弓腹朝 -Y 射向）+ 弦 + 握把缠绳 + 双弓弭 | 弓臂 ≈1.5 米、弦在 -Y 反侧、箭道沿 +Z；左手挂点 |

- `public/assets/v2/arms.glb` 9,372 → 30,748 字节，节点 `sword/spear/whip/bow` 四父 + 全部构件齐。
- **traveller.glb / station.glb 保持 main 原件**（`git diff --quiet` 通过）。勘误：本机 Blender 5.2.5（导出器 v5.2.42）重建的 traveller/station 与 main 的 Blender 5.3（v5.3.43）产物**结构、字节数一致，但 generator 字符串不同导致字节级不同**——2026-11-28 记录里「重建字节一致」的说法以本条为准更正。为守住「不动既有模型与已签收读数」，这两个文件不入本 PR。
- 许可：本项目原创程序建模资产，无第三方贴图/模型；材质沿用既有色板（weathered-timber / lamp-black / split-bamboo / cinnabar-lacquer / forged-steel / polished-edge / unbleached-linen）。

## 二、动作与挂点（复用现有 `whip_cast` / `bow_draw`，未改 8 组已签收动作）

- 鞭挂 `weapon_socket_r`（whip_cast 右手甩击）、弓挂 `weapon_socket_l`（bow_draw 左手持弓右手拉弦）——与 art/README.md 动作表的持械手一致。
- 有效窗逐帧读数（验收台 `goToFrame` 直取精确帧；动画帧号＝模拟 tick）：
  - **鞭展开窗 11–15 帧**（whip_cast 1–10 起手 / 11–15 有效 / 16–38 收招）：`socketGapR` 恒 **0.0357 m**（11:0.0357 / 12:0.0357 / 13:0.0357 / 14:0.0357 / 15:0.0357），右手高度 0.935→0.876→0.890 m 出招轨迹清晰。
  - **弓放箭窗 17–21 帧**（bow_draw 1–18 蓄力 / 19 放箭）：`socketGapL` 恒 **0.0357 m**（19 帧放箭瞬间 0.0357，20/21 帧 0.0356/0.0357），左手 0.975→1.014 m 到位持弓、右手 0.921→0.888 m 松弦后收。
- **无脱手、无脚滑**：四兵器同场挂载下，8 组动作 × 起手/有效/收招三采样点，`socketGapR` 与 `socketGapL` 全部为 0.0357 m（唯一例外 0.0356/0.0358 为四舍五入尾差）；`step` 全程根骨水平位移 **0.0000 m**。
- 完整读数（含 8 组动作与加密窗）由验收台 `window.__VERDICT` 输出，复现：`npm run dev` → `/art/acceptance.html`。

## 三、四兵器预览

`docs/v2/evidence/d51-preview-{whip,bow,sword,spear}.png` 单件出镜 + `d51-preview-all-four.png` 同场；截自验收台实机渲染（灰材质色板）。

## 四、门槛（全部通过）

| 门槛 | 结果 |
|---|---|
| `npm test` | 全绿（含 #63 新接入的 difficulty / spear-openings 检查） |
| `npm run build` | ✓ 4.01s，`dist/index.html` 2,583.06 kB |
| `git diff --check` | 通过 |
| `node scripts/check-v2.mjs` | 15 Markdown / 45 链接 / 4 场景 / 3 示例事件 |
| 体积与加载不回退 | main 基线 2,554.55 kB → 本分支 2,583.06 kB（+28.5 kB = arms.glb 增量 21.4 KB + 验收台文案）；加载路径无改动 |

## 五、明确不做 / 后续

- 游戏内鞭弓的曲线画法替换为模型接线：属渲染集成，不动冻结契约，建议后续批次由 E/B 处理。
- 鞭身柔软展开（蒙皮绳骨）：首批为刚性直索收势微弯，逐帧读数已证挂点可靠；如需鞭梢甩动视觉再上蒙皮。
- 引擎判定/伤害、AI、镜头/输入、冻结契约：未触碰。
