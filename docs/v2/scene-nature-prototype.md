# 驿站自然素材试验（草稿）

在现有驿站两侧增加松树、灌木和石头，远景使用经灰青色处理的山体。场景装饰放在场地外，保留原场地、门柱和矮墙的战斗碰撞。本 PR 只更换视觉资产，不改变 AI、战斗规则或碰撞范围。

## 素材与许可

- 松树 Pine_1、灌木 Bush_Common、岩石 Rock_Big_1：Quaternius [Stylized Nature MegaKit](https://quaternius.com/packs/stylizednaturemegakit.html)，作者页面标注 CC0。纹理缩放至 512×512 并作灰青调色。
- 山体 Mountain_Group_1：Quaternius [Ultimate Fantasy RTS](https://quaternius.com/packs/ultimatefantasyrts.html)，作者页面标注 CC0；[使用的模型镜像](https://github.com/trebeljahr/quaternius-showcase/blob/main/public/glb/real_time_strategy_pack/Mountain_Group_1.glb)，原文件 Git blob `1a958b422f169278772e80093c132bba046a9a61`。
- 原驿站资产 Git blob `84784686b8c7925ad08d53aea30bf53c0c858344`；新文件 1,090,416 字节，Git blob `23b76412febf756d2bf6df40d95354a8159abf42`。

## 验证与待办

在 `main@fe6988fdf377c93d02ac37a34dff3954ebb4c2d3` 上加入该 GLB，`npm run build` 退出码 0；离线浏览器可进入单挑并同时斜向移动和出招，页面及控制台错误为 0。之后的 `main@9abc940` 额外修改了界面样式及新增演示材料，该组合尚未重新运行。

本实验保留 Blender 的两条树/灌木材质采样警告；尚未完成多镜头遮挡、低配置和移动设备性能、真人体验或完整通关。新远山在首个战斗视角中受雾与门楼遮挡较淡。待 D 美术负责人检查贴图映射和源工程，确认性能及画面后再考虑合入。Blender 可编辑实验文件随 PR 以 `art/scene-nature-prototype.blend.xz` 提供；原始下载和完整重建脚本目前仍保存在提交者本地。注意源工程保留两个旧山体批次，导出新 GLB 时须排除 `dilute-ink-batch` 和 `ground-ink-batch`。

回退：恢复 `station.glb` 到原 blob `84784686b8c7925ad08d53aea30bf53c0c858344`，然后重新构建。

## 解压源工程

仓库根目录运行：

```sh
python -c "import lzma,pathlib; p=pathlib.Path('art/scene-nature-prototype.blend.xz'); pathlib.Path('art/scene-nature-prototype.blend').write_bytes(lzma.decompress(p.read_bytes()))"
```

解压结果为 2,523,861 字节，SHA-256 `8e35139aca356b6634542ea7fbec27d81575dd4a80df5e5d52f87aed320ee6d9`。本地已对压缩、解压结果进行字节相等检查；仍需 D 在 Blender 中打开核验贴图与导出。
