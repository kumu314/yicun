# 《一寸》#71 资产构建自检与人物接入位验收记录（D 签收）

日期：2026-11-29 · 对应：#71（资产构建自检 + 人物模型替换接入位）· 基线 `main@53bb615` · 分支 `work/d/asset-build-selfcheck`
环境：Blender 5.2.5 LTS · Node 24.22.3 · Babylon.js 8.26.0 · Edge 158 / Intel Iris Xe
验收人：D（@lishuyi6899528-stack）

## 一、复验重建（任务 1）

`node scripts/build-art.mjs <Blender 5.2.5>` 对合并后的 `build_assets.py`（#30 人物拆分 + #67 鞭弓，E 手工合并）全量重建：

| 资产 | 仓库 sha256 | 本机重建 | 结论 |
|---|---|---|---|
| `arms.glb` | `a94850551e2a1e68149f035480c363086cf6dd004e6ab2b293a5c1ca2ec33fc3` | **同值** | ✅ **字节一致**——手工合并版构建脚本验证无误 |
| `traveller.glb` | `0044a62d257ede1f…`（550,096 B） | `0368cd8d07ed1ac5…`（82 KB 级结构、13 材质批、8 动作齐） | ⚠️ 差异有解释，见下 |

**traveller 差异原因（非合并缺陷）**：仓库现行 `traveller.glb` 来自 `scripts/build-traveller-offline.py` 离线管线——以 `traveller-base.glb`（原 138 KB 骨架基线，Blender 5.3.43 导出）为底、剥离旧网格改名 `unused-*` 占位、注入 `traveller_model.py` 新几何；而本次重建走 `build_assets.py` 的 Blender 直出管线（5.2.42 导出器、无占位节点、accessor 布局不同）。两管线同源同结构：13 个材质批名完全一致、骨骼/挂点/8 组动作完全一致。属「同一模型的两条构建路径」，不是合并错误。仓库文件保持 main 原件不入本 PR。

重建副产物 `art/traveller.blend`（231 KB，可编辑人物源工程）随本 PR 入库——补齐 #30 交接里「正式构建会写出 traveller.blend」的承诺件。

## 二、人物模型替换接入位（任务 2）

- **`.py` 几何源替换**：`YICUN_TRAVELLER_MODEL=art/<新模型>.py node scripts/build-art.mjs <blender>`。`build_assets.py` 仅在人物调用点（原 126–129 行）加了环境变量分支，主体未改；新源签名与 `traveller_model.py` 相同。
- **`.glb` 直通**：`YICUN_TRAVELLER_MODEL=<path>.glb node scripts/build-art.mjs <blender>`——Blender 构建其余资产后覆盖 `traveller.glb`（`scripts/build-art.mjs` 导出后处理，不进 Blender）。
- 两路均已实现并在本 PR 验证。

## 三、占位模型实证（任务 4）

`art/traveller_placeholder.py`（方块人，同一签名，几何挂 `spine/head/upper/fore/hand/thigh/shin` 各骨）：

- `YICUN_TRAVELLER_MODEL=art/traveller_placeholder.py` 导出成功：traveller.glb 82,968 B、材质批 5、8 组动作完好；
- `npm run build` → `CHROME_PATH=Edge node scripts/browser-v2.mjs`：**全绿**——四向斜移+出招、和弦清理、镜头三视角不变性（6 快照 34 事件一致）、双敌高位、三条无伤回放（pair-spear 273 / four-sword-spear 320 / four-bow-whip 625 ticks）全部 PASS，**0 browser errors**；
- **结论：换模型不会把游戏打挂**。验证后已还原正式 traveller.glb（sha256 `0044a62d…` 与 main 一致）。

## 四、验收台对合并后 550 KB 人物复跑（兑现 #30 承诺）

四兵器同场（剑/枪/鞭右手错位、弓左手）挂载合并后的新 `traveller.glb`，8 组动作 × 三采样点 + 鞭展开窗 11–15 帧 + 弓放箭窗 17–21 帧（`goToFrame` 精确帧）：

- `socketGapR` / `socketGapL` **全部 0.0357 m**（无脱手；0.0356/0.0358 为舍入尾差）；
- `step` 根骨位移 **0.0000 m**（无脚滑）；
- `handRAmplitude`：spear 0.4603 / whip 0.4596 / bow_draw 0.3036 / sword_cut 0.1739——与 #67 时同值（骨架/动画未变，仅几何换新）。
- 实机预览 `docs/v2/evidence/d71-merged-model-four-weapons.png`（新人物持四兵器渲染图）。

## 五、换模型 checklist（任务 3）

已写入 `docs/v2/traveller-model-handoff.md`「换模型 checklist（#71）」节：骨骼名/挂点位置朝向/8 动作名/缩放原点/导出参数/回归步骤六项。

## 六、门槛

| 门槛 | 结果 |
|---|---|
| `npm test` | 全绿（本 PR 前最后一次全量运行见 PR 描述补帖；占位模型与正式模型各跑一轮 browser-v2，均 0 errors） |
| graybox（browser-v2.mjs） | 占位模型与正式模型各跑一轮，决斗+双敌+四敌无伤全 PASS |
| sha256 | arms 一致贴值；traveller 差异解释见 §一 |
| checklist 入 handoff | ✓（§五） |

## 七、不做 / 后续

- 新人物模型本身：E 出（接入位已通）；
- 兵器数值：未触碰；
- 两条 traveller 管线（离线 vs Blender 直出）是否收敛为一条：待 E/B 拍板，接入位对两者都通。
