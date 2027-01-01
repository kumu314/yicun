# 一寸 · 运行时美术资产

《一寸》的运行时美术由原创程序建模源、可重建的 GLB、以及 Babylon.js 的场景/材质构造组成。角色、装饰道具与建筑均为自制游戏视觉资源；不引用外部贴图、字体、音频或在线模型服务。

## 从源码重建

在 Node.js 22.18+、Python 3 和 NumPy 的环境下，在仓库根运行：

```bash
npm ci
python -m pip install numpy==2.3.5
npm run art:rebuild           # 先在临时目录中生成全部三个 GLB，再替换导出物
npm run art:rebuild -- --check # 只重建、比对当前产物，不改文件
node test/tools/art-contract.mjs # 节点/骨骼/动画/尺寸预算/离线资源检查
npm run build
```

- Windows 可用 `python`、macOS/Linux 默认用 `python3`，如需改解释器使用 `PYTHON` 环境变量。
- 上述流程无需 Blender 或旧 git 提交历史。NumPy 版本用于复现本次构建；跨平台浮点末位差异需单独检查，不把检查失败当成功。
- 此前的 [yicun-v2.blend](yicun-v2.blend) 是原有装配底稿，并非这一版全部运行时美术的权威母版。[traveller.blend](traveller.blend) 可供人物编辑；新模型以可编辑生成源和 GLB 为准。Blender 中可导入新的 GLB 单独编辑。原来的 `node scripts/build-art.mjs <blender-path>` 是 Blender 装配辅助入口；要得到本仓库正式导出的字节级一致资产，请使用上面的统一入口。
- 地形布景由 `src/integration/backdrops.ts` 和 `src/integration/trail.ts` 程序生成，并由正常前端构建编译。无需导出外部图。

## 三类模型的接口与源文件

| 运行资源 | 生成源 | 运行时约定 |
| --- | --- | --- |
| [traveller.glb](../public/assets/v2/traveller.glb) | [人物几何](traveller_model.py) · [表演曲线](traveller_motion.py) · [离线重建器](../scripts/build-traveller-offline.py) | 14 骨骼、八组既有动画、左右两个既有挂点；骨架空间与脚底原点兼容 |
| [station.glb](../public/assets/v2/station.glb) | [驿站建筑](station_architecture.py) · [构建入口](build-station.mjs) | 场景为米制，Y 向上；院地及三个共享边界节点符合 [yard.ts](../src/engine/yard.ts) |
| [arms.glb](../public/assets/v2/arms.glb) | [写意道具建模层](ink_props.py) · [既有未上色参考件](reference/arms-unpainted.glb) | 四个装饰性游戏模型；挂点节点名不变；与游戏规则解耦 |

`traveller-base.glb` 和 `arms-unpainted.glb` 是项目自身既有源基线，不作为新模型重复装载。原始 `art/preview/` 与 `art/preview-verification.json` 为旧人物交付的历史记录；新版在实机报告中单独保留画面与证据。

## 验收

```bash
npm run test:logic
npm test
node scripts/shots-views.mjs station upgraded
node scripts/visual-evidence.mjs ./art-evidence
```

Playwright 浏览器应安装 Chromium，或通过 `CHROME_PATH` 指定可执行文件。截图脚本通过正式 `dist/index.html` 进入游戏，固定视角检查、经过开场山路并切换每一种现有装饰道具。它们是可视检查和浏览器可用性的证据，**不是手机真实帧率或真实武器功能验收**。

30 tick/s 的模拟、碰撞、地图边界、出招规则、敌人和关卡数据仍由现有引擎与测试决定。环境装饰与人物表现不得改变这些值。实际玩家能否通关、不同手机的发热和掉帧仍需真人确认。