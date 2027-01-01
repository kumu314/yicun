# 美术升级｜实机证据与验收口径

- 基线：`316ec0c98ff77db24180f58c915d9cf54e5ab2d9`。
- 本轮仅调整原创美术与表现层：驿站、三背景、关间行程、行者与对手轮廓、四款原有装饰道具。没有更新游戏规则、地图合同、关卡数据或 30 tick/s 确定性模拟。
- 已存在的 #109 品牌与 #111 独立山地模式、#112 证据采集修正未合入或被替代。

## 前后画面对照

![三背景与关间山路](environment-before-after.jpg)

![人物与道具](character-and-props.jpg)

拼图使用最终 GLB 资产在真实离线页面中生成的截图，中间人物近景有明确的样台标注。隐藏镜头代理修复后驿站准备、第三人称和固定全景的三幅 PNG 与拼图冻结前的同机位图逐字节一致。

## 判据

| 项目 | 基线 | 升级后 |
|---|---:|---:|
| 单页 HTML（字节） | 3,189,405 | 3,524,613 |
| 角色 GLB（字节 / 三角面） | 553,176 / 12,822 | 517,356 / 16,924（全部可选层） |
| 驿站 GLB（字节 / 三角面） | 94,020 / 1,272 | 303,296 / 5,472 |
| 四件游戏道具 GLB（字节 / 三角面） | 30,748 / 360 | 108,512 / 1,622 |

增加的单页体积约 10.5%，不等于真机内存或帧时间。不同主题的环境渲染继续使用单批顶点色 mesh；材质/外部资源策略见 [美术交接](../../../../art/README.md)。

### 已验证

1. Node 24.24、Python/NumPy 2.3.5 下，`npm run art:rebuild -- --check` 逐字节重建三个导出文件。最终 SHA-256：
   - traveller.glb: `6ee2f898ad0af05b78e0e3011afa017a2eb2e6d6bb46590ef03a9216438833bb`
   - station.glb: `d0662fed2aaafc3b07e35960200eb20880735ace6cc433d712e1867465025f1c`
   - arms.glb: `858f19bdb139fb836dba7c624360d0bf5926634fe55de7f1a6e46d65271cde16`
2. `npm run build` 和 `npm run test:logic` 通过；新 GLB 结构测试检查既有节点、14 骨骼、八组动画、两个挂点，以及无外部资源与模型预算。
3. Blender 人物源工程重新打开为非空 Traveller 场景，14 骨、八条 NLA，默认闲置动作；不是仅把 GLB 作为不可编辑文件交付。
4. 分组资产样台验证：272 个 Babylon 逐帧蒙皮采样、双挂点读数变化低于 1e-7m；三障碍和镜头边界世界 AABB 满足原 6mm 容差，七次换景无持有对象累积；山路 14 个采样的根节点与实际路径表面最大高度差约 4.1mm（这不是对脚掌蒙皮或真人步态的毫米级认证）。
5. 四件游戏道具的原节点与外包络保持，装饰绘制与既有运行逻辑独立。角色、道具、环境没有引入第三方模型或贴图。

6. 实际游戏在 Chromium 158 / SwiftShader 下完成三背景的第三人称、固定全景、高位俯视与 15 张进场/表演/行程图；样本无页面错误。断网版进场采样 HTTP 请求 0、页面错误 0。
7. 全键鼠灰盒第一次暴露美术回归：装饰柱圆角使镜头射线比原矩形提前清空。采用不可见、不拾取、不碰撞的原合同箱代理做镜头射线，继续以真实新模型做遮挡淡出；重新执行原镜头断言成功（1.7→1.7m / 143ms 保持，平滑回到 6.14m），没有变更游戏引擎或 放宽判据。
8. 原模拟竖屏/横屏触控检查在美术冻版通过；镜头代理修正后的完整浏览器套件另行核对。

## 原始测量

[角色逐帧](character-runtime.json) · [角色几何](character-geometry.json) · [道具几何](props-geometry.json) · [道具挂载](props-browser.json) · [环境/路径](environment-runtime.json) · [正式游戏截图清单](gameplay-capture.json)。分组样台和最终组合游戏不是同一种验证。

## 如何复验实际游戏

```bash
npm ci
npm run art:rebuild -- --check
npm run test:logic
npm run build
node scripts/shots-views.mjs station upgraded
node scripts/shots-views.mjs bridge-snow upgraded
node scripts/shots-views.mjs mountain-road upgraded
node scripts/visual-evidence.mjs ./art-evidence
npm run test:touch-browser
node scripts/browser-v2.mjs
```

设置 `CHROME_PATH` 可指定本机 Chromium；软件渲染的截图与模拟触控不能替代真实独显/手机性能、发热或长时间使用。游戏首屏在线托管仍遵循原发布流程，本轮候选不自动覆盖线上版本。
