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
- `stepSlide` **根骨**位移 0.0000 m——**这只是「step 片段本身不位移」的读数，不是脚滑证据**（复核口径，见下）；
- `handRAmplitude`：spear 0.4603 / whip 0.4596 / bow_draw 0.3036 / sword_cut 0.1739——与 #67 时同值（骨架/动画未变，仅几何换新）。
- 实机预览 `docs/v2/evidence/d71-merged-model-four-weapons.png`（新人物持四兵器渲染图）。

### 四·补 · 脚滑证据（运行时落地脚世界坐标，2026-11-30 复核补充）

验收台的 `stepSlide` 取的是片段首尾**根骨**水平位移，只能证明片段原地、证明不了「引擎推着角色走时脚是否打滑」。补测方式：`npm run dev` + `scripts/measure-foot-slide.mjs`（dev-only 的 `__yicunScene` 句柄，生产包不含），假时钟按 33 ms 定步，按住 W 逐帧读 `root` / `shin.L` / `shin.R` 的世界坐标（骨骼坐标 × 网格世界矩阵）。

| 读数 | 值 |
|---|---|
| 片段（`step` 1–33 帧 @30 fps）每只脚整周期 XZ 摆幅 | **0.345 m**（z 0 → ∓0.1725 → 0，左右反相） |
| 片段内抬脚最高 | 0.4387 − 0.3900 = **4.9 cm** |
| 引擎移动速度 | `playerSpeed` 0.075 m/tick × `TICKS_PER_SECOND` 60 = **4.5 m/s** |
| 一个动画周期（1.1 s）角色位移 | **4.95 m**（≈ 步幅的 14 倍） |
| 运行时根骨位移 | 0.075 m/帧（= 4.5 m/s） |
| 运行时落地脚世界位移（着地帧） | mean **0.0507** / p50 **0.0543** / p95 **0.0992** / max **0.1025** m/帧 |

**结论（如实记录）**：`step` 是原地小碎步（摆幅 0.345 m、抬脚 4.9 cm），与 4.5 m/s 的移动速度严重不匹配，**真机移动时落地脚相对地面在滑**（0.05 m/帧量级），不是「无脚滑」。旧记录「滑步 0」只对**根骨**成立，本 PR 起改为上述口径。修复要么重配步幅、要么按速度缩放动画播放速率（引擎侧），已作为后续工单提出，**不在 #71 范围内**；#71 的资产/接入位本身与脚滑无关（换模型不改变骨架与动作，滑步在换模型前后一致）。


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

## 八、复核修正（2026-11-30，E CHANGES_REQUESTED）

### 1. 构建失败处理回归（`scripts/build-art.mjs`）

**问题**：`spawnSync` 在子进程被信号终结时 `status === null`。旧代码 `if (check.status) process.exitCode = ...` 对 `null` 不成立，随后 `!check.status` 又为真，会进入 GLB 覆盖分支——**把中断的构建报告成成功并覆盖已签收的人物资产**。

**修复**：判定收敛到 `scripts/build-art-guard.mjs` 的 `classifyBlenderResult()`——`signal` 非空或 `status !== 0` 一律判失败：打错误行、按退出码退出、**不进入覆盖分支**；只有 `status === 0` 且无 signal 才允许覆盖。

**验证**：

| 场景 | 结果 |
|---|---|
| 单测 `test/tools/build-art-guard.mjs`（已接入 `npm test`） | 5 例 PASS：exit 0 放行 / exit 3 透传 3 / SIGTERM（status null）判失败退出 1 / SIGKILL 判失败 / spawn 失败抛出 |
| 真中断 e2e：真 Blender 构建到一半 `Stop-Process` | `build-art` 输出「构建未成功（exit 4294967295），不覆盖任何 GLB」，退出码非 0；`traveller.glb` sha256 前后同为 `0044a62d257ede1f…`，**未覆盖** |

### 2. 脚滑口径

见 §四·补：`stepSlide` 限定为根骨读数；落地脚世界坐标补测后如实记录**存在滑步**，修复另立工单。
