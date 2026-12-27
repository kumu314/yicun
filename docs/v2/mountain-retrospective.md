# 《一寸》山地原型 · 会话复盘：经验、教训与工作流

日期：2026-12-20
范围：质量优先方案第 0 层（0.0 验收资产、0.1 性能、0.2 判定一致性、0.3 Android 真机）
提交：`3483740`（0.0）→ `a0e2327`（0.1）→ `e86bdc9`（0.2）→ `eb5f200`（0.3 Android）

---

## 一、这次会话实际产出了什么

| 阶段 | 结果 | 证据 |
| --- | --- | --- |
| 0.0 | 验收脚本入仓、统一性能/体积口径 | `scripts/mountain-*.mjs`、0.0 基线记录 |
| 0.1 | 桌面四场景 30 s 通过、冷启动 ≤2 s、画质档位/自动降档 | `D:/opencode_temp/accept1/`、`quality-ui-report.json` |
| 0.2 | 寨墙挡刀挡箭、门洞放行、长崖放弃追击、体力/撞墙提示；44 项逻辑测试 | `e86bdc9`、`mountain-summit-check`、`mountain-campaign` |
| 0.3 | Android Chrome 真机触屏/布局/横竖屏/后台恢复全过；四场景手机门 p95 全过 | `D:/opencode_temp/shots-device/`、`scripts/mountain-device-*.mjs` |
| WP5 | 3 神龛/6 遗物/线索/箭袋，默认关 | `c1a12f1`、`mountain-secrets` 43 项、§5.8 |
| WP6 | 盾匪/快刀手/群战导演，默认关；敌人×武器矩阵无通吃 | `mountain-enemies` 30 项、`logic` 63/63、§5.9 |
| WP7 | 可关天气：松林雾/山顶雪，低档可见、近身不遮起手 | `mountain-weather` 19 项、`logic` 64/64、§5.10 |
| WP8 | 字体/配乐/转场：OFL 32 字子集、六态程序化配乐、水墨转场 | `mountain-polish` 15 项、`logic` 65/65、§5.11 |
| 行者建模 | 收窄肩袖/下颌、鞋头鞋跟、裙摆褶皱、硬边法线；GLB 779 kB | `mountain-character` 6 机位、`moves/cg/check/campaign`、§5.12 |
| 二轮打磨 | 青瓦屋面+瓦当檐口、冷峻调色/7 层松/组合岩、四兵器离线重建、人物手部+后发；GLB 802 kB、arms 88 kB、gzip 953,618 B | `mountain-cg` 9 机位、`mountain-character` 6+4 机位、`logic` 65/65、§5.13 |
| 玩法 Wave 1 | T1 读枪·滑步（`tempo`）+ L2 死亡余韵复盘（`learning`），默认关；方案经 3 一轮 + 2 二轮 + 1 终审 GO | `mountain-fun-plan.md` §12/§10.2、`logic` 88/88、`mountain-flow` 5/5、§5.15 |
| 玩法 T2 | 坡地失衡（`slope` 默认关；用户决定跳过 Wave 2/试玩门先落地）：0.42–0.68 连续收窄枪半角 ×0.62、保留 +0.1 容差、对称/不碰处决、枪槽「坡」小标；先出坡度实测报告 | `mountain-fun-plan.md` §12.6、`docs/v2/mountain-t2-slope-survey.json`、`logic` 91/91、`mountain-slope` 4/4、§5.16 |
| 未完成 | 0.3 iOS Safari 真机阻塞；0.2 桌面性能仍缺低负载整轮干净读数；WP6–WP8、siege、Wave 1/T2 试玩/10 分钟首局/冷启动门待补；Wave 2 巡山网未开工 | 文档已如实标注 |

**结论一句话**：质量门能挡住“看起来在跑”的假完成，但性能读数必须和机器负载、页面可见性、探针仪器一起解释，否则会被 1 Hz 假帧和共享机噪声带偏。

---

## 二、质量优先工作流（可复用）

### 2.1 阶段门

每一层结束都必须同时过：

1. `tsc --noEmit` 0 错
2. `node test/mountain/logic.mjs` 全绿
3. `npm run build` 通过，记录 raw / gzip-6 / SHA-256
4. 已入仓浏览器探针零 `pageerror`
5. 该层新增的判据（性能、真机、试玩）单独留证

不满足就不开下一层的新功能。性能/真机这种受环境影响的门，必须把“环境噪声”和“产品回退”分开写。

### 2.2 每轮循环

```
先复现/测量 → 记录基线 → 单点改动 → 同一口径复测 → 写证据 → 再决定是否提交
```

不要凭“感觉快了”下结论；不要用不同负载、不同视口、不同构建的读数互相比较。

### 2.3 证据规范

每条性能/真机读数至少写：

- 日期、脚本路径、构建 SHA
- 视口、DPR、渲染分辨率
- 采样时长、场景、机器负载（前后）
- 压缩级别与 gzip 体积
- 真机型号、系统、浏览器版本、连接方式
- 截图/JSON 路径

**定性反馈**（试玩、观感）和**统计读数**（p95/p99）分开写，不拿 3 人试玩包装成统计结论。

### 2.4 停止规则

同一门连续 3 轮修不过：降级判据、缩小范围或砍掉，并把决定写进文档与提交。  
但“共享机负载 100% 导致的单轮失败”不是产品回退，应记录为受污染读数，另找低负载窗口复测；不要把噪声当结论，也不要用孤立通过轮冒充整轮通过。

---

## 三、性能优化工作流

### 3.1 先测量，再改

- 用 `performance.mark` 把启动拆成：解析/求值、引擎、材质、环境、人物、近处建筑、首帧、到可操作。
- 稳态看：rAF 帧间隔分布、`engine._drawCalls.current` 增量、`scene.getActiveMeshes()`、每材质网格分组。
- 先找“最大且可解释”的成本，不要先微调。

### 3.2 启动关键路径（本次有效的手段）

1. **按可见性懒建**：开局只建山脚附近据点，山顶寨/远处据点走近或调试相机对准再建。  
   注意：调试相机也要触发建造，否则截图探针会拍到空寨。
2. **材质按需生成**：环境只用树皮/松针/岩石/地面/水；建筑材质等真正建它时再生成。
3. **噪声半分辨率**：fbm 在约半分辨率叠加后双线性放大，视觉几乎不变，计算量约 1/4。
4. **法线贴图分级**：次要材质 128/64，主材质 256；不要全局降，近景木石会看出来。
5. **去掉重复 resize**：`setHardwareScalingLevel` 内部已 resize，不要再显式调一次。
6. **关闭 UBO**：ANGLE/D3D11 首次 `getUniformBlockIndex/uniformBlockBinding` 会同步编译着色器；`engine.disableUniformBuffers = true` 在本机省 ~100 ms。要按设备复测，不是普适真理。
7. **地图底色延后**：山海图不是开局必需，移出冷启动关键路径。
8. **植被克隆改几何复制**：`Mesh.clone()` 反射枚举/深拷贝很贵；直接复制 geometry + 模板材质，省 ~90 ms。

### 3.3 稳态优化（本次有效的手段）

- 打开全图时**暂停世界且不重画 3D**：原实现每帧在 backdrop blur 后面重画整座山，43 fps；停画后 60 fps。
- 火苗/火星合批为 thin instance（每帧写 Y 轴 billboard 矩阵），烟柱保留独立网格（逐片透明度）。
- 按材质合并建筑为单 subMesh；同材质不要留大量 subMesh。
- 草丛/花按块 thin instance；运行降档用 `thinInstanceCount` 截短。
- 质量档位：低档关后处理/阴影/点光、草 0.3 花 0.25、渲染倍率 0.85；中档 FXAA+ACES+暗角；高档 bloom。
- 自动档只降不升：滚动窗口均值/慢帧比例触发，手动锁定持久化。

### 3.4 阈值怎么读

- 60 Hz 下帧间隔天然量化在 16.7 / 33.4 ms，p95/p99 很容易贴着阈值。
- 桌面门：p95 ≤20 ms 且 p99 ≤33.4 ms。
- 手机门：p95 ≤33.4 ms（本次 Android 寨门 p99 33.5 略超，但手机门只判 p95）。
- 共享机负载 ≥90% 时，低档也会掉到 33 ms；这种轮次只能当回归参考，不能当干净基线。

---

## 四、Android 真机工作流（本次踩通的路）

### 4.1 连接与驱动

1. USB 连电脑，手机开开发者选项 → USB 调试。
2. Windows 可能把 ADB 接口绑成通用 WinUSB，但**不注册 adb 需要的设备接口**，`adb devices` 为空。
3. 用 Zadig：
   - Options → List All Devices
   - 选 `ADB Interface`，确认 `VID 22D9 / PID 2765 / MI 01`
   - 目标驱动 `WinUSB (v6.1.7600.16385)` → Replace Driver
4. 本机 adb 37 还需要 `ADB_LIBUSB=1` 才能枚举这个 OPPO 接口：
   ```powershell
   $env:ADB_LIBUSB="1"
   adb kill-server
   adb devices -l
   ```
5. 首次会显示 `unauthorized`：手机解锁，点“允许 USB 调试”，勾“一律允许”。若没弹窗，开发者选项里“撤销 USB 调试授权”后拔插重试。

### 4.2 无线调试的边界

Android 无线调试要求手机连在 **Wi-Fi** 上；只开手机热点、走流量时开关通常不可用。手机开热点让电脑连，也不等于手机自己是 Wi-Fi 客户端。别在这条路上耗太久，USB 驱动修通更直接。

### 4.3 CDP 接管真机 Chrome

```powershell
adb reverse tcp:5392 tcp:5392
adb forward tcp:9222 localabstract:chrome_devtools_remote
adb shell am start -a android.intent.action.VIEW `
  -d http://127.0.0.1:5392/mountain.html `
  -n com.android.chrome/com.google.android.apps.chrome.Main
```

然后用 `playwright-core` 的 `chromium.connectOverCDP("http://127.0.0.1:9222")` 接管。

### 4.4 真机探针必须处理的四件事

1. **屏幕保持亮**：
   ```powershell
   adb shell settings put system screen_off_timeout 2147483647
   adb shell settings put global stay_on_while_plugged_in 7
   adb shell input keyevent 26   # 需要时唤醒
   ```
2. **只留一个标签页**：反复 `am start` 会开多个 tab；性能探针可能采样到后台 tab，得到 1 Hz 假读数。先 `page.bringToFront()`，并关掉多余 page。
3. **解除 CDP 附着导致的后台节流**：
   ```js
   await cdp.send("Page.setWebLifecycleState", { state: "active" });
   await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
   await page.bringToFront();
   ```
   这只是解除 Chrome 的后台节流，等价桌面探针的 `--disable-background-timer-throttling`，不是改画质。
4. **先确认页面真的可见**：`document.visibilityState === "visible"`、`document.hasFocus() === true`；rAF 间隔若是 1002 ms，先查前台/标签页/屏幕，不要先怀疑 GPU。

### 4.5 真机验收清单（本次落地）

- 安全区：四边 inset
- 控件：在视口内、两两不重叠、最小 46 px
- 手势：摇杆位移、守按住、斩、跳、换兵器、开图冻结
- 后台恢复：HOME → 回 Chrome，世界继续
- 横竖屏：360×652 ↔ 764×208，控件仍不重叠
- 四场景 30 s：p95 ≤33.4 ms
- 零 `pageerror`

---

## 五、这次最值钱的教训

### 5.1 测量类

- **1 Hz 不是性能**：帧间隔恰好 1000 ms，几乎总是 Chrome 后台/遮挡/屏幕关闭节流。
- **CDP 附着本身会让 Android Chrome 把页面当后台**；`bringToFront + active + focus emulation` 三件套要一起上。
- **多标签页是隐形杀手**：`context.pages()[0]` 不一定是前台页；性能脚本必须 `bringToFront()` 并清理多余 tab。
- **共享开发机负载会淹没信号**：同一构建在 40% 和 100% 负载下能差一倍；每轮记录前后负载，分轮留证。
- **p99 贴着 33.4 时不要过度解读**：60 Hz 量化 + 单帧抖动就能让 p99 从 33.4 变 33.5；先看 p95 与慢帧比例。
- **headless 会节流 rAF**：长探针用 headed，并 `bringToFront()`；桌面探针加 anti-throttle flags。

### 5.2 探针/工具类

- Playwright 的 `page.click` 有可操作性等待；冷启动读数要把“自动化点击延迟”和“页面首帧”分开看。
- 探针只传 base URL，脚本自己补 `/mountain.html`；传完整 URL 容易 404。
- 后台任务不要轮询；给足超时，等完成通知。显式 timeout 会杀掉长 campaign。
- 不要同时跑多个 headed 浏览器探针：焦点/遮挡会互相污染，长探针会被另一个窗口抢焦点弄死。
- PowerShell 不支持 `VAR=1 node ...`，要用 `$env:VAR="1"; node ...`。
- PowerShell 控制台中文会乱码；读中文文档用 read 工具，日志写文件再读。

### 5.3 渲染/实现类

- 全图打开时“世界暂停”不等于“渲染暂停”；backdrop blur 后面的 3D 重画是纯浪费。
- 懒建建筑要同时处理玩家位置和调试相机，否则截图/验收会看到空场景。
- `Mesh.clone()` 的反射克隆比想象中贵；能用 geometry 复制/共享材质就别 clone。
- UBO 关闭是设备/驱动相关优化，必须复测，不要写死成“通用最佳实践”。
- 横屏媒体查询不能只写 `max-width: 640px`；矮横屏要单独用 `(orientation: landscape) and (max-height: 480px)`。

### 5.4 流程类

- 诊断文件（`vite.profile.config.js`、`dist-prof/`）只作诊断，不入库；提交前检查 `git status`。
- 验收记录要写“未通过/未验”，不要用“基本通过”“应该没问题”糊过去。
- 真机证据要区分模拟器与真机；模拟器触屏全绿不能替代真机 GPU/整机结论。
- 0.2 的性能门本次只拿到分轮证据，文档明确写“需低负载整轮复测”，没有硬说通过。

---

### 5.5 音频类

- `AudioContext` 必须在用户手势里创建/恢复；把合成放在懒初始化里，页面加载阶段不建。
- 事件→音效名做成纯函数（`soundForWorldEvent`），Node 逻辑测试直接断言，不需要浏览器。
- 给探针暴露只读 `audio.state/muted`，才能机械验证“真实点击后 running”，而不是靠听。
- 静音持久化用独立 key，切后台 `suspend`、回前台 `resume`，与存档逻辑分离。

### 5.6 战斗与教学类

- 新机制先做纯函数映射（事件→音效名、事件→反馈类型），Node 测试直接断言，浏览器只验“接通了”。
- `AudioContext` 必须在用户手势里恢复；给探针暴露只读 `state/muted`，不要靠主观听感判机械通过。
- 弹反窗口用输入事件时间戳算，别用下一帧采样；桌面/触屏窗口分开进测试参数表。
- 练习木人不要塞进 `enemies` 数组：会让据点清剿、探针敌人计数和存档检查点全被污染；单独 `world.training` 更干净。
- 轻松模式只改“受伤倍率 / 弹反窗口 / 检查点密度”，不锁内容；这些效果都要能被逻辑测试断言，而不是只写 UI。
- 打击反馈的停顿/慢镜要缩放世界步进，但镜头抖动/刀光用真实 dt 推进；否则停顿时特效也冻住。

### 5.7 关卡/资产/存档类

- 程序化道具先做“预览 + draw call/gzip 读数”，再接玩法；预览只摆一组，不代表最终遮挡。
- 清寨变化要按“每批建筑自己的 campId”处理：`createArchitecture` 一次只建一个据点/山顶，天然适合按批换旗、灭火、压灯。
- 换旗不要重建布料网格：保留原 mesh + 原材质引用，只换 `mesh.material`；新旗不做布料动画。
- 存档升级先写纯函数 `migrateSave`，旧键只读、新键只写；浏览器探针必须验证“刷新后还在”，不能只测写入。
- 多结局 UI 只做 3 个按钮 + 短句；选择期间暂停世界，避免玩家在弹层后面继续挨打。
- 铜锣这类可交互物件必须独立 mesh；被合批后无法旋转/射落。
- 新增性能探针要支持“等低负载窗口”，否则共享机读数只能当回归参考。

### 5.8 隐藏点/神龛（WP5）类

- 线索不靠粒子：低档会关掉烟片与后处理，神龛烟柱和遗物鸟群都做成“单个薄实例面 + 程序化 canvas 贴图”，再单开一个 `low` 档 context 验证线索可见，而不是只看自动档。
- draw call 预算先算几何上界：每处隐藏点贡献“道具网格数 + 1 条线索面”，任意站位 80 m 内最坏 5 处 = 18 ≤ 20；Node 测试直接断言上界，浏览器四场景实测只作交叉验证。
- “开图时 3D 不重画”会让 `_drawCalls.current` 逐帧恒定：既不能当 0 混过去，也不能当失败——判 `mapOpen` + 双侧逐帧冻结 → 有效增量 0，再用同视点闭图补测真实增量。
- 有头探针的 rAF 会被窗口遮挡降到 1 Hz：采样前 `bringToFront()+focus()`，按“≥N 帧”判有效并最多重采 3 次；无效样本标 `sampleValid=false` 不计入通过，不在 1–2 帧样本上算 p50。
- 功能开关要测三态：默认关（无网格/无 HUD/无触发）→ 运行时开 → 运行时关；再在 `?wp5=1` 下测完整“线索→发现→刷新”。
- 复用数字键（神龛 1/2/3 与兵器 1–4）要同时满足“仅在待选面板存在时接管”和“不切兵器”，并在浏览器探针里用真实 `keyboard.press` 验证兵器没变。
- pointer lock 下 Playwright 鼠标点击 DOM 按钮可能失效，`page.evaluate(() => el.click())` 仍走真实事件处理器；键盘场景用真实键盘。
- 刷新恢复（点“继续”）与开局是两条路径：HUD 上限、箭袋行、待选面板要在 `boot` 层同步，而不是只写在开局回调，否则刷新后加成不显示。
- `reset()` 要清 WP5 状态并重算加成；`setSecretsEnabled(true)` 重填箭袋，避免“关了再开箭袋是空的”。

### 5.9 敌人变体/群战导演（WP6）类

- 平衡不能靠手感：先把「只轻击 + 普通格挡」的朴素 bot 矩阵做成可复跑读数，逻辑测试与浏览器探针共用 `test/mountain/duel.mjs`；否则两处各写一套，改完参数就对不上。WP6 矩阵里剑/枪/弓都打不穿盾匪、鞭破盾；剑/鞭被快刀手三连斩打死，枪/弓能抢死——没有通吃。
- 盾的正面判定必须和转身速度一起设计：只加盾弧不做 `keepFacing`，盾匪侧移会把背露给玩家，剑只轻击就能赢（实测 31.6 s 内仍败→修好后剑/枪/弓全败）。`SHIELD_TURN=2.6` 要低于玩家冲刺绕圈角速度，绕后才有窗口。
- 弹反不能顺便破盾：早期用 `target.stagger` 判定让剑靠弹反硬直连砍赢盾匪，等于绕开教学点；把「弹反只硬直、盾仍护正面」写进规则、注释和测试，正面破盾只认重击/鞭扫。
- 快刀手连招要有「读招收尾」：第三刀红刀（不可格挡/弹反）配纯文字状态字「红刀」，不只靠颜色/音效；轻击/箭在连斩中不打断（`swiftPoise`），否则无脑连打就能解。
- 群战名额的释放条件要含 `comboLeft`：快刀手续斩占着名额，收招 `idle` 但 `comboLeft>0` 时不能释放；单测必须先模拟 `startAttack` 后 `phase=windup` 再 `beginAttack`，否则 `releaseIdle` 会立刻把名额收走。
- 浏览器里测长按重击：按住 >0.35 s 会先出白招、下一轮才出 heavy；探针要等「破盾」事件，不能假设一次点击就是重击。
- 状态字截图有时序：红刀窗口只有 0.23 s，先把 debug 相机架好再等标签出现，不能等标签出现后再切镜头（否则只剩玩家后背）。破盾视觉也要截图复核：只改 y/pitch 会让盾缩进身体或边缘朝向镜头；改成移到身侧并保留面朝向。
- 连招采样从哪一帧开始不可控：按 combo 2→1→0 找完整链，不要假设 `starts[0..2]` 就是一套；WP6 首轮探针因此假红，改成按链判定后稳定通过。
- 性能读数要区分「结构增量」和「有效性能轮」：WP6 预算轮宿主负载 56–100%，按 v3 停止规则只记受污染读数；draw call +3 / 网格 +6 是结构硬证据，性能门留低负载复测。

### 5.10 可关天气（WP7）类

- 天气只做视觉：不改弓手视野/体力/巡逻，避免把全山 campaign 探针变成「天气一开就不稳」。WP7 的潜行效果（雾让弓手看不清你）明确留到以后。
- 雾的近身可读区要写成常数并进测试：所有区域 `fogStart ≥ 10`、`fogEnd ≥ 90`，8 m 雾浓度 0；否则「雾不遮起手」只能靠截图主观判断。
- 跨区雾要指数趋近而不是瞬切：`stepWeather` 用 `1-exp(-dt*2.2)`，测试 3 s 到位且不越界；否则玩家从松林跑上山顶会看到雾墙跳变。
- 雪不要引粒子系统：用 `weather-snow` 薄实例球（一个 draw call），低档 120 / 中 260 / 高 420；位置用 `seed("weather","snow",0,0)` 确定性 PRNG，既省 bundle 又能在低档保留可见雪。
- 晴天雾基线只留一份：`weather.ts` 的 `CLEAR_FOG` 同时给 `environment.ts` 与天气回退用，避免 95/490 两处漂移。
- 低档 fps 配对要区分「结构增量」与「有效性能轮」：WP7 松林 draw +0、山顶 +1；松林开侧负载 84% 时只记受污染读数（同轮 60/60），山顶 62/61% 有效 60/60。不要把受污染轮当失败，也不要把它当严格通过。
- 起手截图不要等 AI 走位：探针直接摆 `phase="windup"` + 固定相机，再等 120 ms 让 tag 投影出来；否则敌人走到相机外只剩草地。

### 5.11 字体/配乐/转场（WP8）类

- 字体子集按「实际用字」切，不按全字库：WP8 只给标题/匾额 32 个 CJK 字，woff2 13,160 B；全源码 1,247 字的子集要 534 kB，直接吃掉单文件预算。
- Canvas 匾额必须在字体就绪后画：`main.ts` 启动先 `document.fonts.load('48px "YicunBrush"', …)`（最多等 1.2 s）再建材质；否则第一帧 plaque 用回退字体画死。
- 字体必须内联进单文件：`vite.mountain.config.js` 的 `assetsInlineLimit=64 kB`；构建后检查 `dist` 没有额外 `.woff2`，否则 G7 的单文件假设不成立。
- 配乐状态机与合成分离：`music.ts` 纯函数只判 title/calm/battle/boss/victory/defeat（败北 > 胜利 > 匪首 > 战斗 > 平静），`audio.ts` 每 400 ms 预排 1 s 音符；不要把鼓点写在渲染帧里。
- 静音要同时管「声音」与「配乐调度」：`setMuted(true)` 停调度器，解除时重开；只把 master gain 拉 0 会白烧定时器。
- 转场用 CSS 墨迹而不是新 Canvas：`#ink` + `ink-wash` 1.7 s，清寨/结局共用 `inkWash()`；探针 280 ms 时读 `animation-name` 与 opacity，1.8 s 后确认收住。
- 字体许可要三处齐全：字体目录 `OFL.txt`、根 `THIRD_PARTY_NOTICES.md`、单文件 HTML 内嵌 OFL 注释；只在 README 写一句不算 G7 过门。

### 5.12 行者建模打磨类

- 换 GLB 不要重导骨架：用 `scripts/build-traveller-offline.py` 从 `traveller-base.glb` 保留 14 骨骼、双挂点和 8 组动作，只替换 skinned mesh；Blender 源工程只作参考。
- 离线重建必须尊重 `use_smooth=False`：原脚本把所有面法线按顶点平均，布带/鞋底/包边全被抹平；改为硬边按面法线拆分，视觉才立得住。
- 硬边要按 `(顶点, 法线)` 去重：第一版逐三角形拆点把 GLB 从 602 kB 撑到 917 kB；去重后 779 kB，构建 gzip 只增 45.5 kB。
- 剪影修改要看游戏内近景，不要只看 Blender 渲染图：袖子收窄、鞋头/鞋跟、下颌/鼻尖在 5 m 机位才看得出；规则前额发束会变成“梳齿”，必须删。
- 材质只调 PBR 粗糙度/金属度，不引贴图：皮肤/头发/皮革/黄铜分层，低多边形也能少一点塑料感。
- 每次改模型都跑 `mountain-moves`（骨骼/挂点/16 招）、`mountain-check`（259 网格基线）、`mountain-campaign`（全山通关），再跑 `mountain-character` 六机位留证。

### 5.13 环境/建筑/兵器/人物二轮打磨类

- 「全换更高级材料」不如「按等级分层」：主建筑（寨门/内门/聚义厅/望楼/角楼）换青瓦 + 瓦当檐口，营房/仓库/茅屋保留茅草，截图里主次和层次立刻出来；同一个 `M.thatch` 一把梭会糊成一片。
- 新材质只加 `*Canvas()` + `lazyMat` 一条 getter（`M.tile`），画布加载零构建体积成本，gzip 增量主要来自 canvas 代码的几 kB，比换 GLB 便宜两个量级。
- 调暗写实色调要成套改：草地/岩石/雪/泥/岸/天空渐变/远山/水色/雾基线 + 太阳方向/强度/色温/半球光/云自发光一起调，漏掉 `weather.ts` 的 `CLEAR_FOG` 就会出现开关天气时雾色跳变。
- 离线 GLB 生成器（numpy，无 Blender）是本项目扩兵器/人物的通用路子：`scripts/build-arms-offline.py` 导出 48 部件 / 10 材质四兵器；`arms.glb` 的 gzip 成本约等于裸字节增量，扩模型前先看封顶余量（本轮结束余量 94,958 B）。
- 人物特写要查「背面」：后脑覆发是看 `char-head.png`（镜头实际对着后脑）才发现露肤的；头发这类贴颅曲面用 `grid` 按角向铺行（104°–256°）比再套一个球壳更好贴。
- 兵器验收要单独出特写机位并按 1–4 键逐把切枪：`mountain-character.mjs` 的 `weapons` 机位最初放在 4 视角距 3.9 m，实拍枪叶出画；退到 5.6 m 并把目标点右移/上移（`target.x=0.35`）后剑格/红缨/鞭梢/反曲弓都能完整入画。特写出画先调机位，别误判成模型问题。
- `mountain-moves` 在共享机高负载下会因「mouse.down 等待期间低帧率自动接下一招」偶发 `0>2>3>0`；这是探针输入时序抖动，先看日志 names 是否错位（真回归会是招式名/动作错），复跑一次可分辨，别把它当招式表坏了。
- 暗调后要看实机 `cg-*.png` 而不是只信方差阈值：方差 >2 只证明画面不是纯色，亮度/可读性靠人眼看图确认。

### 5.14 寨门（WP3/WP4，`siege`）类

- **高负载下别用墙钟短按/固定等待**：帧间隔可能 >70 ms，`mouse.down` 70 ms 就松会整下丢在两次帧之间；探针改成「按住直到 `player.phase` 离开 `idle` 再松手」+ 按状态等（`gate.hp` 降到期望值、`gong.state==="alerted"`、`flock.despawned===N`），并给每个新验收窗口传 `--disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-features=CalculateNativeWinOcclusion`，否则新窗口被 Windows 判遮挡后 rAF 降到 1 fps，看起来像功能超时。
- **视觉取证与状态机验证拆 act**：截图很慢，等截图期间敌人会从翼端绕到玩家身边，`pickTarget` 会把“射锣”改成“射贴脸敌人”；C/D1/D2 不做中途截图，另开 G/F act 只拍读条/响锣/关门机位。同理换兵器后要等 `player.weapon==="bow"` 且冷却归零再点第一下，否则第一击被换兵器的 0.2 s 冷却吞掉。
- **敌方箭射落自家铜锣**：探针里 `gong` 莫名 `broken`、门闩一点没掉——敌方弓手的箭也会进 `stepArrows` 的铜锣球判定。修法是 `gongHit` 只认 `arrow.team === "player"`；这类“系统自己打自己”的 bug 只有真跑混合战斗才会暴露。
- **门洞碰撞要连两翼短栅一起做**：只挡门洞时守军会从门边绕出来、玩家也能贴门缝挤过，攻门变成假攻门；把 `|x-18|∈[2.05,5.55]` 的翼区一并挡人后，守军被关在门内，射锣/砍门闩才有窗口。门关时还按 `gong.y-0.8` 挡低处箭矢，锣位本身保持可射。
- **偷锣窗口按游戏时间算**：弓的完整射击周期（recover 0.8 + cooldown 0.22 + 下一箭 windup 0.6 + 飞行 0.34）≈ 2.6 s，读条 2.6 s 只剩 0.1 s 余量；把读条调到 3.2 s、挨打重置并暂停 0.45 s 后，两箭补刀有 ~0.7 s 余量，探针才稳定。数值手感不能按“理想 60 fps 墙钟”拍脑袋。
- **静音可见高亮要按距离收起**：2 m 加性光晕贴脸会把整座门楼糊成一团橙色；7.5 m 内收起光柱/光晕，只留名牌与屏幕方位标，13 m 外光柱/光晕才是主角。方位标在画面内浮在锣上方 62 px，不压锣面。
- **同机位清前/清后截图先把群演挪走**：山顶匪首会冲进镜头挡住望楼；只做视觉取证时把守军挪到后院并令其停住（保持存活，避免触发自动清寨），再用状态读数（`tower-light` 0.58→0、灯笼网格 enabled→false、`banner-summit-cleared-gate ×2`）与截图互证。
- **小机关先判决再做**：「弓手上墙站岗」按 `build-decision-gate` 写成候选卡（`docs/v2/mountain-feature-decisions.md`）：复用 2 层才给 PROBE，先写三条 kill criteria（强攻/偷锣路由失败、一箭随手射落无压力、3 人试玩 <2 人能区分）。PROBE 只投 ≤1 天、gzip +468 B；①② 被机械读数否掉，③ 仍 UNKNOWN 所以不升 GO。松林绊索/溪谷窄桥/断崖踢落复用仅 1 层且会碰冻结地形/战斗核心，本轮 NO-GO，2026-12-28 真人试玩后再重判。
- **默认关的回归也要真跑**：`mountain-gong`、`mountain-clear`、`mountain-check`、`mountain-outpost`、`mountain-cg`、`mountain-character` 全部重跑，确认 16 人/259 网格基线、默认关旧响锣与清寨视觉不变；`mountain-campaign 4 600` 前两轮在宿主 100% 负载下都卡在断崖隘口（各 4 死、零报错），只记受污染读数；负载回落后第三轮六据点全清（共 3 死、终点 `(-2.7,-157.3)`、零报错）。高负载下探针死亡先看 `foes=100` 是否意味守军重置、再复跑定性，别把宿主抖动当产品回归。

### 5.15 玩法 Wave 1（`tempo`/`learning`）类

- **先钉纯函数与哨兵，再进状态机**：T1 把「资格/空间」做成 `slipReadiness(f, player, fighters, world, reserved)`，滑步落空条件写成 `target.slipSeq > 0 && slipSeq === attacker.attackSeq && target.slipMoved >= 1.2`——哨兵 `>0` 防止直调测试 `attackSeq=0/slipSeq=0` 被误跳；「实际滑开 1.2 m 才落空」防止“没滑走却穿模落空”。多敌按 `enemies` 顺序规划并预留中点/落点，后来者若首选侧被占会自动改走另一侧；方向用 `hashSeed(id,"slip",attackSeq)&1 ? +1 : -1`，不碰 `rngState`。
- **状态机放最前部 + 前兆三通道**：滑步/露出分支必须放在 `updateAI` 的 `giveUp/无进展/脱战/弓手` 早退之前，直接 `stepBody` 不走 `walkFighter`；`startAttack` 真正进入 windup 才 `attackSeq++` 并清 `slipReady`；名牌独立 `<s class="slip-word">`（11.5 px 蓝白药丸，`:empty` 隐藏，不占 `<u>`），姿态前倾 0.12 rad + 兵器压低与真实位移一起给出前兆；默认关四通道全空。
- **死亡复盘先锁存致命事件，再映射文案**：world 只在首次 `>0→≤0` 时按 `combat` 顺序累计伤害锁存 `fatal`（`block` 致死 → `blocked` → null；坠落走 `landed` 扣血独立路径）；`fromBack` 仅未格挡 `hit` 写、真后锥 `>2.2 rad`；援兵只认已到场 `*-rein-\d+$`。`lessons.ts` 是唯一文案/判定表，短句 4–6 字、完整句禁第二人称催逼词，逻辑测试做逐字冻结、优先级与删除证据反证。
- **余韵容器与节奏**：`#afterthought` 独立于 `#toast`；`respawn` 后 2600 ms 显示、5500 ms 隐藏（实测 respawn+2625 ms 出现、+8137 ms 隐藏）；同 id 连续第 1/2 次显示完整句、第 3 次起只留死亡页短句；`#lessons-toggle` 仅在 `flags.learning` 开时可见，偏好持久化 `yicun.mountain.lessons`；运行时关 flag 立即清 timer/文本且不重填敌人（探针 E act 专门验证 3 次死亡与运行时开关）。
- **探针读样式要等过渡帧**：`#afterthought` CSS 淡入 360 ms，刚加 `.show` 时 `getComputedStyle().visibility` 仍是 `hidden`；应先等 `.show` + 文本出现，再等 `opacity≥0.95` 才读样式。隐藏时机从 `respawn` 事件算起（不是从截图时刻），才能断言「8.2 s 后隐藏」。
- **旧探针的时间竞态要修仪器、不降阈值**：`mountain-enemies` 的快刀手 trace 在放置敌人后 220 ms 才装，贴近剑 windup 0.233 s；采样从中途开始后固定等 2.2 s 看不到下一套完整 2→1→0 连招。改为 `waitForFunction` 等到完整连招出现再停表，阈值不变、`swiftCombo` 通过。该探针另有 2 项 WP6 时代过期阈值（默认 259 网格、gzip 预算 15 KB），已在 41f2973 旧构建复现为同一失败，属历史项，不混入 Wave 1 回归结论。
- **默认关护栏的顺序**：先 `mountain-baseline-guard.mjs`（`--update-schema` 只允许 `savedKeys/savedHash/migratedHash` 变，trajectory/roster 逐位不变），再 `npm run build`，再 `mountain-build-guard.mjs` 对账 HTTP/磁盘 sha；本次 1a 后 5 项全 true，1b/1c/1d 的跑动轨迹/编组/存档/迁移哈希未再变。`buildDrift` 只是构建读数变化报告，不是失败。

### 5.16 T2 坡地失衡（`slope`）类

- **先量地形再定阈值，不要按据点「应该有效果」拍数值**：`scripts/mountain-slope-survey.mjs` 只读采样 `slopeAt` 落盘 `docs/v2/mountain-t2-slope-survey.json`，得到各据点 >0.42/>0.68 占比（foothill 0/0 → cliff-pass 0.895/0.731）、主路仅 0.3% >0.42（max 0.424）、敌出生点坡度（陡坡枪手 0.48–0.797）。结论是 0.42 起/0.68 封顶保留：山脚与主路几乎不受影响，断崖/寨门是强效果区；原 v1 的 0.30 rad 会把 68–96% 地面都算进衰减，确实是全域削枪。
- **只缩兵器表的 `spec.halfAngle`，容差 `+0.1` 保留**：平地有效半角 0.45 rad 与旧行为逐位一致；陡坡封顶有效 0.317 rad，衰减只作用在偏角 0.317–0.45 rad（18.2°–25.8°）这条带——正面 ≤0.317 仍命中、>0.45 平陡都空，不是「陡坡上枪全面失能」。`tryExecute` 仍用 `spec.halfAngle + 0.25`，不受影响。判定要在 `resolveMelee` 循环外按攻击者脚底采样一次，只认 `spec.kind === "thrust"`（剑/鞭 sweep、弓 shot 免罚）。
- **开关用显式字段，不靠「有 `slopeAt`」推断**：`terrain.ts` 本身带 `slopeAt` 地形 API，所以 `CombatWorld` 必须另加可选 `slope?: boolean`（缺省/undefined 为关）；`setSlopeEnabled` 只改同一 world 的 `state.slopeEnabled` 与 `terrain.slope`，不重填敌人、不消费 rng，逻辑测试专门断言反复切换后敌人 id/位置/`rngState`/`strafe` 逐位不变。
- **HUD 小标独立节点 + 严格大于阈值**：枪槽追加 `<s class="slope-mark" hidden>坡</s>`，不混进 `kbd`/名称/`<u>` 状态字；`syncSlopeMark()` 条件 `slopeEnabled && weapon === "spear" && slopeAt(player) > SLOPE_START`（0.42 处缩放=1 不显示）；每帧 `updateHud` 与 `syncWeaponSlots` 都调用，探针用真实按 `2` 切枪 + 固定地形夹具（陡坡 -38,-42 / 中坡 -1,-120 / 平地 0,196）验可见/隐藏/切剑隐藏/切回恢复。
- **真实挥击探针靠固定偏角夹具，不靠复杂走位**：`stageAt` 把玩家与单个目标摆到已核对 `blocksSight=false` 的坐标（陡坡朝坡下 2.4 m），用真实鼠标左键挥击对比：陡坡偏 0.44 空挥、偏 0.30 命中、运行时关 flag 同一刀命中、再开又空挥、平地偏 0.44 命中；剑/鞭用 0.88/1.45 偏角仍命中。全部合取、无「或」。
- **共享机高负载下的探针纪律**：本轮宿主负载在 20–100% 间跳变；`mountain-moves` 的剑连招在 100% 负载下出现 `0>3>0>1` 输入时序抖动（`mousedown` 后到 `mouseup` 的 CDP 往返被拖长，攻击键保持过久自动接招），`mountain-siege` 在 99% 负载下等 `flee.despawned===4` 超时——负载回落后原脚本原阈值复跑均通过，判为受污染读数，不降阈值、不改断言。T2 探针启动 34% 结束 100%，功能全过但只记功能证据，不冒充低负载性能轮。
- **提前落地要显式记偏离**：T2 原在 Wave 3 且须等 Wave 2/试玩门；用户选择先做 T2，因此在方案头部、T2 行、§10.2 施工记录里都写明「跳过 Wave 2/试玩门」的偏离，Wave 2 试玩门要求保持不变。
- **默认关全山的 campaign 也先判污染再做结论**：T2 默认关首轮 `campaign 4 600`（`t2-reg-campaign.log`）在宿主 100% 负载（`msmpeng` 占 30–40% 单核）下卡在 creek-ford 4 死、共 6 死、终点 `24,84`、`errors []`；原脚本原参数复跑有效轮（`t2-reg-campaign-2.log`）exit 0，六据点全清、仅 stockade 1 死、终点 `(-3.2,-157.7,137.1)`、`errors []`。默认关已由 `world.slope` 恒 false、`slopeScale=1` 与基线 guard 5 项 true 证明零行为，campaign 首轮失败只记受污染读数，不降脚本阈值。

## 六、可复用命令

### 桌面 G0

```powershell
node_modules/.bin/tsc.cmd --noEmit
node test/mountain/logic.mjs
node_modules/.bin/vite.cmd build --config vite.mountain.config.js
node -e "const fs=require('fs'),z=require('zlib'),c=require('crypto');const b=fs.readFileSync('dist/mountain.html');console.log(b.length,z.gzipSync(b,{level:6}).length,c.createHash('sha256').update(b).digest('hex'))"
```

### 桌面四场景 + 冷启动

```powershell
$env:PERF_SECONDS="30"
$env:PERF_COLD_RUNS="3"
$env:PERF_OUT_DIR="D:/opencode_temp/accept"
node scripts/mountain-perf.mjs http://127.0.0.1:5392
```

### 画质档位 UI

```powershell
node scripts/mountain-quality-ui.mjs http://127.0.0.1:5392
```

### 隐藏点/神龛（WP5）

```powershell
$env:MOUNTAIN_HEADED="1"
node scripts/mountain-secrets.mjs http://127.0.0.1:5392
# 报告：D:/opencode_temp/shots/mountain-secrets-report.json；截图 wp5-*.png；原始帧 wp5-budget-*.json
```

> 采样至少 4 帧才算有效，遮挡/失焦时脚本会 `bringToFront()` 重采（`attempts`）；`full-map-open` 因开图不重画 3D，计数器冻结按有效增量 0 记，真实增量看同视点的 `full-map-viewpoint`。

### 敌人变体/群战导演（WP6）

```powershell
$env:MOUNTAIN_HEADED="1"
node scripts/mountain-enemies.mjs http://127.0.0.1:5392
# 报告：D:/opencode_temp/shots/mountain-enemies-report.json；截图 wp6-*.png；原始帧 wp6-budget-*.json
# 敌人×武器矩阵与逻辑测试共用 test/mountain/duel.mjs（同一份朴素 bot 读数）
```

> 默认关基线：16 敌人 / 259 网格；`?wp6=1` 才换盾匪/快刀手。预算轮若宿主负载 ≥70%，只记受污染读数，不作性能门。

### 可关天气（WP7）

```powershell
$env:MOUNTAIN_HEADED="1"
node scripts/mountain-weather.mjs http://127.0.0.1:5392
# 报告：D:/opencode_temp/shots/mountain-weather-report.json；截图 wp7-*.png；原始帧 wp7-budget-*.json
# 默认关：雾 95/490、无雪；?wp7=1 才启用松林雾/山顶雪
```

### 字体/配乐/转场（WP8）

```powershell
$env:MOUNTAIN_HEADED="1"
node scripts/mountain-polish.mjs http://127.0.0.1:5392
# 报告：D:/opencode_temp/shots/mountain-polish-report.json；截图 wp8-title.png / wp8-ink.png
# 字体：src/mountain/fonts/MaShanZheng-subset.woff2（OFL，32 字，内联进单文件）
```

### 行者建模/兵器重建与验收

```powershell
python scripts/build-traveller-offline.py --base public/assets/v2/traveller-base.glb --script art/traveller_model.py --output public/assets/v2/traveller.glb
python scripts/build-arms-offline.py
# 或指定导出路径：python scripts/build-arms-offline.py D:/opencode_temp/arms-polish.glb 然后拷回 public/assets/v2/arms.glb
npm run build
$env:MOUNTAIN_HEADED="1"
node scripts/mountain-character.mjs http://127.0.0.1:5392
# 报告：D:/opencode_temp/shots/mountain-character-report.json；截图 char-*.png（6 机位）+ weapon-*.png（四兵器特写）
node scripts/mountain-cg.mjs http://127.0.0.1:5392
# 报告：D:/opencode_temp/shots/mountain-cg-report.json；截图 cg-*.png（9 机位）
```

### 寨门（WP3 完整 + WP4 余项，`siege` 默认关）

```powershell
$env:MOUNTAIN_HEADED="1"
node scripts/mountain-siege.mjs http://127.0.0.1:5392
# 报告：D:/opencode_temp/shots/mountain-siege-report.json；截图 siege-*.png
# 开关：?flags=siege / ?wp3=1 / ?wp4=1，或运行时 window.__mountain.flags.set("siege", true)
# 默认关回归：mountain-gong / mountain-clear / mountain-check / mountain-outpost / mountain-cg / mountain-character / mountain-campaign 4 600
```

### 玩法 Wave 1（`tempo` 读枪·滑步 / `learning` 死亡余韵，默认关）

```powershell
$env:MOUNTAIN_HEADED="1"
node scripts/mountain-flow.mjs http://127.0.0.1:5392
# 报告：D:/opencode_temp/shots/mountain-flow-report.json；截图 flow-*.png
# 开关：?tempo=1 / ?lessons=1 / ?flags=tempo,learning，或运行时 window.__mountain.flags.set("tempo"|"learning", on)
# 逻辑：node test/mountain/logic.mjs（88/88）；基线：node scripts/mountain-baseline-guard.mjs
# 对账：node scripts/mountain-build-guard.mjs http://127.0.0.1:5392
```

### 玩法 T2 坡地失衡（`slope` 默认关）

```powershell
node scripts/mountain-slope-survey.mjs docs/v2/mountain-t2-slope-survey.json
# 报告：docs/v2/mountain-t2-slope-survey.json（各据点 >0.42/>0.68 占比、全图、主路、敌出生点坡度）
$env:MOUNTAIN_HEADED="1"
node scripts/mountain-slope.mjs http://127.0.0.1:5392
# 报告：D:/opencode_temp/shots/mountain-slope-report.json；截图 slope-hud-steep.png / slope-hud-flat.png / slope-steep-miss.png
# 开关：?slope=1 / ?flags=all|slope，或运行时 window.__mountain.flags.set("slope", on)
# 逻辑：node test/mountain/logic.mjs（91/91）
```

### Android 真机

```powershell
$env:ADB_LIBUSB="1"
adb kill-server
adb devices -l
adb reverse tcp:5392 tcp:5392
adb forward tcp:9222 localabstract:chrome_devtools_remote
$env:ADB="D:/opencode_temp/platform-tools/adb.exe"
node scripts/mountain-device-touch.mjs http://127.0.0.1:5392
$env:PERF_SECONDS="30"
node scripts/mountain-device-perf.mjs http://127.0.0.1:5392
```

### 长探针

```powershell
$env:MOUNTAIN_HEADED="1"
node scripts/mountain-campaign.mjs 4 240 http://127.0.0.1:5392
node scripts/mountain-summit-check.mjs 3 240 http://127.0.0.1:5392
```

---

## 七、下一步（按质量计划）

1. **0.3 iOS Safari 真机**：需要 iPhone/iPad，按 Android 同一清单补安全区/横竖屏/后台恢复/性能。
2. **0.2 低负载整轮性能复测**：四场景 + 冷启动同时满足判据的干净读数（WP3/WP4 的 `siege` 开关性能轮同样待低负载）。
3. **真人试玩门**：WP3/WP4 的「3 名新玩家 ≥2 人能说出清寨后多了什么」、强攻/偷锣两条路线的真人手感与难度、WP6 盾匪/快刀手复述、**Wave 1 的「3 名新玩家 ≥2 人能说出这次为什么不一样/下次改什么、能说出逼到侧后无路再递枪或换短兵」**、**T2 的「陡坡空挥后能说出坡上枪偏了、要正对或换兵器」**、10 分钟首局与冷启动 ≤2 s 仍未做；Wave 2（巡山网 P1）按方案要等 Wave 1 验收 + 3 人试玩门之后才开工。
4. 首个可发布切点仍是第 2 层完成；第 3–4 层作为后续独立版本。代码项 WP1–WP8 + 两轮打磨 + `siege` + 玩法 Wave 1（T1+L2，默认关）+ T2 坡地（`slope`，默认关，提前落地）已落地，未做的门集中在真人/真机/低负载性能。

---

## 八、一句话总结

这次真正沉淀下来的不是某个优化数字，而是一套**“先取证、再改动、同口径复测、如实记录未通过项”**的工作方式：  
性能门要能解释每一毫秒，真机门要能解释每一帧；解释不了的读数，宁可标“待复测”，也不要写成“已通过”。

---

## 九、真人试玩反馈后的方向修正：完整版默认 + v2 战斗重制（2026-12-27）

**反馈**：「变化就是界面优化了一点，动作多了一些，画面更舒适了一点；还是闯关打怪小游戏，难度很低，各武器没有闪光点和不可替代场景；不及预期。」

**根因（先取证再归因，不靠猜）**：
1. 交付物裸 URL 下所有玩法 flag 默认关——辛辛苦苦做的盾匪、快刀手、寨门锣、读枪滑步、坡地、战斗重制，普通玩家一次都没玩到。功能开关是**测试夹具**，不该同时是** shipped default**。
2. 即使全开 flag，v1 战斗里玩家 0.05 s 霸体、敌人收招 1.0–1.25 s、导演 2 人/0.7 s，四兵器只有帧数/扇面/距离差异，没有「只有这把兵器能做的事」。

**修正**：裸 URL = `full=true` + 全部子开关；`?classic=1` 保留旧基线（旧探针全部迁过去，基线哈希 5/5 未变）。v2 给四件兵器各一个不可替代动词：剑弹反开反击窗+拨箭、枪重刺破盾延时+击退、鞭缴械、弓打断起手与重箭；玩家受击 0.22 s 硬直并断招（轻松模式保留旧霸体）、敌人收招更短、导演 3 人/0.45 s、伤害系数上调。首次持各兵器时各弹一次新提示（不碰既有冻结文案），让动词能被发现。

**高负载探针纪律（本轮踩坑）**：宿主机长期 100% CPU、帧率可低到 5 fps，跨进程 `waitForFunction → mouse.down` 往返足以错过 0.15 s 弹反窗或 0.5 s 箭程；固定 90 ms 短按可能落在两帧之间被吞；跨进程读回时 0.45 s 硬直已衰减完。对策：与时间窗相关的夹具改在**页面内按帧 rAF 捕获**（同帧取事件与状态），弹反窗夹具放宽并显式在报告里声明（真实窗口由 `logic.mjs` 精确断言），鼠标按住直到玩家真正起手而非固定毫秒。这不是放宽验收，而是把「时钟测量」从被污染的跨进程链路搬回同一帧。

**未闭合**：真人（3 人）难度与手感门、低负载整轮性能、iOS Safari 真机仍未做；视觉切片（草浪/山岚/水岸）另起阶段验收。
