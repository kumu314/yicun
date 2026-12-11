# 旅人模型修形 · 2026-12-12（发壳穿透 + 场景资产重建链）

本轮从「重新生成二维三视图、再按三视图重建模型」出发。三视图是**忠实重绘**而非新设计，
所以落到代码上的动作是「按三视图暴露的问题改形」，没有换角色：骨架 14 关节、
`weapon_socket_l/r`、8 组剪辑、单关节权重 1.0 这套契约全部未动。

## 一、发壳穿透颅骨（已修）

### 现象

侧后 3/4 视角与正面近景，头顶出现锯齿状米色斑块。最初怀疑是头皮整体穿出发壳，
隔离渲染（只留 `warm-ochre-skin` 与 `brush-black-hair`）证明不是：颅骨自身完整，
发壳自身也完整，问题是两张曲面在头顶**几乎重合**，距离小于一个像素的深度差，屏幕上成片交替。

### 定位

`art/traveller_model.py:362` 的发壳环表：

```python
for level,radius in [(0,.99),(.12,1.025),(.28,1.025),(.42,1.01),(.67,.90),(.88,.65),(1,.20)]:
```

侧向（`a = π/2`，此时 `edge_h = 1.392`）逐档算：

| level | 环半径 | z | 发壳半宽 `.108×r` | 颅骨半宽 | 间隙 |
|---|---|---|---|---|---|
| 0.42 | 1.0100 | 1.4739 | 0.10908 | 0.10162 | +7.46 mm |
| 0.60 | 0.9308 | 1.5090 | 0.10053 | 0.09954 | +0.99 mm |
| **0.65** | **0.9088** | **1.5188** | **0.09815** | **0.09901** | **−0.86 mm** |
| 0.67 | 0.9000 | 1.5227 | 0.09720 | 0.09711 | +0.09 mm |

`level .63–.66` 一整段为负，最差 **−0.86 mm**；即便转正的那些档也只有 0.1 mm 级。
这个量级小于一个像素的深度差，屏幕上就是成片交替——这正是锯齿斑的成因，
而不是「吐出一整块头皮」。

### 修法

```python
(.67,.90)  ->  (.67,.95)
```

`level .67` 侧面间隙 `+0.09 → +5.49 mm`，整段 `.60–.67` 都回到正值（`.65` 处 `+4.1 mm`）。
发量只是加厚 5.4 mm，剪影不变——整机包围盒在修前修后都是
`x[-0.4025,+0.4025] y[-0.2966,+0.1787] z[0.0120,1.6770]`，`0.0000 mm` 变化。

### 边界（没顺手改的部分）

同一张表往上算，`level .70` 起侧面仍是负的（`.80` 处 `−3.51 mm`）。那不是本次的病灶，也不该按
同一办法继续加厚：`.70` 以上头顶已经收成一个窄锥，颅骨在那儿也只剩 `.084 m` 半宽，
真正盖住它的是七道 `combed lock` 描边，不是发壳本身。下面那次像素探针在同一高度给出 0 个肤色像素，
可以确认这一段当前是被锁形笔触盖住的。若将来改动锁形，需要连这一带一起重算。

（`level → 1` 的档不能用同一张表判：`head_rings` 到 `1.566` 就结束了，超出部分会被夹到
`.039 m`，得出「颅骨比发壳宽」的假结论。）

### 验证

只渲皮肤与头发两种材质，从正后方与左后方看，统计「z > 1.44 的肤色像素」
（该高度以上不存在脸与耳朵，任何肤色都只能是穿透）：

| 视角 | 修前 | 修后 |
|---|---|---|
| 左后 3/4（720×720） | 2182 px | **0 px** |
| 正后（720×720） | 89 px | **0 px** |
| 下颌以下（同帧对照） | 14581 px | 12399 px |

差值 2182 与第一行的穿透像素完全相等，说明只抹掉了头顶斑块，下颌、颈、脸一格未动。
逐部件豪斯多夫对账（`brush-black-hair` 以外的 12 个部件）：

```
antique-brass    0.0000 mm     lamp-black       0.0000 mm
brush-black-hair 5.8000 mm <-  slate-trousers   0.0000 mm
cheek-and-lips   0.0000 mm     unbleached-linen 0.0000 mm
cinnabar-lacquer 0.0000 mm     warm-ochre-skin  0.0000 mm
dark-indigo      0.0000 mm     eye-ivory        0.0000 mm
dyed-indigo      0.0000 mm     hair-reflection  0.0000 mm
hemp-sole        0.0000 mm
```

5.8 mm 等于 `max(.108, .116) × .05`：侧面拿 `.108×Δr = 5.4 mm`，前缘拿 `.116×Δr = 5.8 mm`，
哪一个先动到就报哪一个。

## 二、`node scripts/build-art.mjs` 在 HEAD 上不可运行（已修）

`art/README.md` 把 `node scripts/build-art.mjs <blender>` 写成「从源码重建资产」的唯一入口。
实际跑第一步就崩：

```
File "art/build_assets.py", line 269
    yard_box("courtyard", 0,-.085,0,size["halfWidth"]*2,.17,size["halfDepth"]*2,sand)
KeyError: 'halfWidth'
```

`66148f9`（2026-12-04）新建 `src/engine/yard.ts` 作为碰撞唯一依据，形状是
`{minX:-9, maxX:9, minZ:-6.2, maxZ:6.2}`，并在同一提交里把 `build-art.mjs` 的 import
改到这一份；`art/build_assets.py` 仍按旧的 `src/integration/yard.ts`
`{halfWidth:6.8, halfDepth:6.2}` 取字段。两边字段名对不上，重建链自此断开。

改法是不再假设字段，直接从四边界推导（`art/build_assets.py:267`）：

```python
width = size["maxX"] - size["minX"]
depth = size["maxZ"] - size["minZ"]
centre_x = (size["minX"] + size["maxX"]) / 2
centre_z = (size["minZ"] + size["maxZ"]) / 2
yard_box("courtyard", centre_x,-.085,centre_z,width,.17,depth,sand)
```

### 顺带修掉的 2.2 米

改后 `station.glb` 的地台从 `13.6 × 12.4` 变成 `18.0 × 12.4`，与碰撞边界一致。
此前靠 `src/integration/scene.ts:54` 在运行时把地台按包围盒拉伸 `1.32×` 补偿，
那段注释已经写明「以后按新尺寸重导 `station.glb`，这里自动退化为 1 倍」——本轮就是这样做的，
拉伸系数现在正好是 1。世界尺寸两边一致，画面不变。

逐网格对账（提交版 vs 4.5.3 重建版）：

```
courtyard            2199.9998 mm   <- 唯一的改动，正是 2.2 m
其余 16 个 mesh      0.0000 mm
```

## 三、Blender 4.5.3 可以复现 5.2.5 的产物

现有 `station.glb` 由 Blender 5.2.5 产出，本机可用的是
`D:\CodexOutputs\一寸\Blender-MCP\blender-4.5.3-windows-x64\blender.exe`。
担心版本漂移会让重建前功尽弃，所以先做了一次等价性验证：

- `art/build_assets.py` 的导出参数按 `bpy.ops.export_scene.gltf.get_rna_type().properties.keys()`
  过滤（`art/build_assets.py:324`），4.5 缺的参数不会传进去；
- 全量重建后 16 个未改动的网格顶点偏差 `0.0000 mm`，只有被有意改动的 `courtyard` 差 2.2 m。

结论：4.5.3 与 5.2.5 在本仓库这条链上等价，可以放心用它重建。

## 四、验收读数

`art/acceptance.html` → `window.__VERDICT`：

| 剪辑 | socketGapR | socketGapL | 根骨位移 |
|---|---|---|---|
| idle | 0.0357 | 0.0357 | 0.00000 |
| step | 0.0357 | 0.0357 | 0.00000（stepSlide 0） |
| sword_cut | 0.0358 | 0.0357 | 0.00000 |
| spear_thrust | 0.0357 | 0.0357 | 0.00000 |
| whip_cast | 0.0358 | 0.0357 | 0.00000 |
| bow_draw | 0.0358 | 0.0357 | 0.00000 |
| sword_parry | 0.0357 | 0.0357 | 0.00000 |
| hit | 0.0357 | 0.0357 | 0.00000 |
| whipUnfurl / bowRelease | 0.0000 | 0.0000 | 0.00000 |

`#done` = `VERDICT_READY`，pageerror 0。`npm run build` 通过（单文件产物 3,160.35 kB），
`npm run test:logic` 36 checks OK，`build-art guard` 5 cases PASS。

## 五、没做但看得见的问题

以下三处是重绘三视图时暴露的造型弱点，属于审美判断而非缺陷，本轮刻意没动，
因为改它们会动剪影和挂点间隙，需要单独一轮验收：

- 肩头与袖子之间有硬转折，读起来像「断开的肩甲」；
- 手掌放样前后厚 `.053×2 = 10.6 cm`，与宽度 `.047×2 = 9.4 cm` 相当，握拳偏「方」；
- 小臂亚麻色贴块在侧视图上读起来像一个洞。

## 六、还没对齐的另一处

`art/build_assets.py` 自己内联了一份旅人建模代码，`build-traveller-offline.py` 用的是
`art/traveller_model.py`。两者不是同一份实现：前者产出的 `traveller.glb` 是 510,768 字节，
不含印章；后者产出 563,092 字节，是线上实际使用的那份。也就是说
「从源码重建全部资产」这条命令重建出来的旅人，和线上旅人不是同一个模型。
本轮没有合并这两条链——合并等于重做印章几何，需要单独一轮。
