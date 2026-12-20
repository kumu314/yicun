# 山地程序化资产目录（WP1）

状态：WP1 预览版，未接玩法。  
基线：`dist/mountain.html` gzip-6 844,983 B（WP1 预览后）；上一版 844,363 B，增量 +620 B。  
截图：`D:/opencode_temp/shots/mountain-props.png`。  
探针：`scripts/mountain-props.mjs`。

## 规则

- 零外部 GLB/贴图/音频；全部由 `parts.ts` 几何原语 + `materials.ts` 材质生成。
- 静态道具按材质合并；重复小物件用 thin instance；动态/可交互物件后续拆独立 mesh。
- 新增材质每种至少 +1 draw；每次新增都报四场景 draw call 增量。
- 道具只在真实场景验收，不只看预览图。

## WP1 资产表

| 资产 | 组成 | 材质 | 用途 | 备注 |
| --- | --- | --- | --- | --- |
| 路牌 `signpost` | 木柱 + 横板 | bark/pale | 教学/支线提示 | 静态合批 |
| 铜锣 `gong` | 两柱 + 横梁 + 锣面 + 锣心 + 绳 | bark/iron/gold/rope | 寨门警报可反制 | WP3 前需拆独立 mesh |
| 神龛 `shrine` | 台基 + 龛体 + 茅顶 + 香炉 | stone/pale/thatch/iron | 存档/升级 | 烟另接现有 smoke |
| 石碑 `stele` | 底座 + 碑身 + 碑首 | stone/pale | 剧情碎片 | 静态合批 |
| 酒葫芦 `gourd` | 两球 + 绳结 | pale/rope | 收集物 | 单独 mesh |
| 遗骨 `bones` | 两骨 + 头骨 | paper | 收集物 | 单独 mesh |
| 门旗 `gate-flag` | 旗杆 + 旗面 | bark/banner | 清寨换旗 | 新旗不做布料动画 |

## 预览读数（山脚，1280×720）

| 指标 | 预览前 | 预览后 | 增量 |
| --- | ---: | ---: | ---: |
| mesh | 255 | 272 | +17 |
| active mesh | 196 | 213 | +17 |
| draw call/帧 | 152 | 159 | +7 |
| gzip-6 | 844,363 | 844,983 | +620 B |

## 预算对照

当前总余量约 203 kB（封顶 1,048,576 B）。WP1 预算 30 kB，实际 +0.6 kB（预览版）；后续接真实位置/文字/独立锣会继续增长，按 WP 报账。

## 已知限制

- 预览只摆在山脚玩家周围，不代表最终位置与遮挡关系。
- 铜锣目前仍按材质合批，WP3 需要独立 mesh 才能旋转/射落。
- 旗面复用现有 `banner()` 材质，文字/颜色最终按 2.3 换旗方案定。
- 未接线索、存档、奖励、碰撞；这些在 WP2–WP5。

## 复跑

```powershell
MOUNTAIN_HEADED=1 node scripts/mountain-props.mjs http://127.0.0.1:5392
```
