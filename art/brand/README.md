# 一寸 · YICUN — 标识资源包

给 [kumu314/yicun](https://github.com/kumu314/yicun) 的矢量标识。所有文件都是纯路径 SVG，
不含 `<text>`，不依赖任何字体：在 GitHub、浏览器、Figma、Illustrator、剪映里打开的样子都一样。

标记把「寸」拆开用：它的 **一** 是一把侧看的刃，它的 **丶** 是刃下的一滴血。
「亅」被省掉了 —— 所以这个标记本身比「寸」还短一寸。

---

## 一、文件清单

### SVG（`svg/`，可直接用）

| 文件 | 画布 | 用途 |
| --- | --- | --- |
| `yicun-logo.svg` | 205.5 × 250.8 | **主标识**，竖排：标记在字标之上。封面、启动页、海报 |
| `yicun-lockup.svg` | 192.4 × 117.4 | 横排：标记在左，字标在右。页头、名片、标题条 |
| `yicun-lockup-tag.svg` | 192.4 × 141.4 | 横排 + 副标「四兵器·一步生死」。需要解释一句话的场合 |
| `yicun-logo-mark.svg` | 316.2 × 116.0 | 标记放大、字标同排。比 lockup 更偏图形，适合宽而矮的位 |
| `yicun-mark.svg` | 512 × 512 | **应用图标**，墨底、纸白刃、朱红滴。README 徽标、App 图标、社交头像 |
| `yicun-mark-light.svg` | 512 × 512 | 纸底反色版。浅色皮肤、印刷品 |
| `yicun-mark-mono.svg` | 512 × 512 | 单色（全墨）。单色印刷、烫印、水印、传真级场景 |
| `yicun-mark-drip.svg` | 512 × 512 | 备用形态：血滴带垂丝（更凶，慎用） |
| `yicun-mark-cun.svg` | 512 × 512 | 备用形态：直接用「寸」的原笔（字形更认得出，但少了刃感） |
| `yicun-seal.svg` | 100 × 100 | **印章**，朱红底 + 白刃白滴。小面积高频出现时用它 |
| `yicun-seal-cun.svg` | 100 × 100 | 「寸」字印。与项目现有的朱红印一致，可作旧版延续 |
| `yicun-mark-cloth.svg` | 100 × 100 | **布料版**：笔画加粗到 1.4 单位。浅色布的刺绣 / 印花 |
| `yicun-mark-cloth-reverse.svg` | 100 × 100 | 布料反白版。深色布 |
| `yicun-mark-cloth-mono.svg` | 100 × 100 | 布料单色版。单色绣、织唛、烫金 |
| `favicon.svg` | 64 × 64 | 站点图标 |

### PNG（`png/`，透明底，16–512 已实测可辨）

- 标记：`mark-{512,256,128,64,32,16}.png`
- 浅底标记：`mark-light-{512,128,32}.png`
- 印章：`seal-{128,64,32,16}.png`
- 图标：`favicon-{180,64,32,16}.png`
- 大幅位图：`logo-1400.png`、`lockup-1600.png`、`lockup-tag-1600.png`
- 布料贴花：`cloth-decal-1024.png`（纯白 + alpha，四周 8.5% 留白）

### 评审页

- `preview.html` —— 纸底 / 墨底 / 尺寸梯度 / 页头示意四组，直接在浏览器里打开。
- `cloth.html` —— **绣在衣服上**的落位图：直裾正面四个位置、实尺对比、工艺三选一、引擎接法。

---

## 二、三处最常用的接法

### 1. README 页头

```html
<p align="center">
  <img src="art/brand/svg/yicun-logo.svg" alt="一寸 YICUN" width="200">
</p>
```

一行放得下、又不想太占地方，用横排：

```html
<p align="center">
  <img src="art/brand/svg/yicun-lockup-tag.svg" alt="一寸 YICUN" width="420">
</p>
```

> 顺手把小标题 `一寸` 换成 `一寸 · YICUN` 也行，但别在 alt 里省掉英文 —— 搜索结果和屏幕阅读器都吃这一行。

### 2. 站点图标

```html
<link rel="icon" type="image/svg+xml" href="/art/brand/svg/favicon.svg">
<link rel="apple-touch-icon" href="/art/brand/png/favicon-180.png">
```

> 这两行只在 `npm run dev` 下直接可用。`vite build` 只把 `public/` 打进产物，所以要让正式站点吃到图标，把 `art/brand/svg/favicon.svg` 复制一份到 `public/` 再引用。

现在的 `index.html` 用的是那个朱红 `寸` 字印。要换成新标记时，`.seal` 那一段直接换成：

```html
<img class="seal" src="/art/brand/svg/yicun-seal.svg" alt="" width="30" height="30">
```

### 3. 页头品牌块

```html
<a class="brand" href="/">
  <img src="/art/brand/svg/yicun-seal.svg" alt="" width="28" height="28">
  <span>一寸</span>
</a>
```

深色页头里，印章不用换 —— 朱红底上的白刃白滴在两种底色上都成立。

### 4. 绣在人物身上

衣服上不要用原始版：6 cm 的印，尖端只有 **0.84 mm**，机器绣的针迹会把刃尖吃掉。用 `yicun-mark-cloth.svg`（笔画已从 2.1 加粗到 3.5 单位，6 cm 下尖端 **1.4 mm**）。

| 位置 | 尺寸 | 说明 |
| --- | --- | --- |
| 左胸 | 6 cm | 最常被看见，压在锁骨下三指 |
| 袖口 | 4 cm | 抬手才露，全场最会磨的位置 |
| 腰封 | 3 cm | 当门派腰牌用 |
| 下摆 | 11 cm | 坐、跪、转身时才进画面，别超过 12 |

引擎里我们走的是**几何**，不是 decal：人物所有材质都是纯色颜料块、没有 UV，`traveller.glb` 又守着「零贴图」的约定，所以在 `art/traveller_model.py` 里按衣料外壳长了一层薄壳（左胸 6 cm，随 `spine` 蒙皮）。做法与读数见 [docs/v2/traveller-seal.md](../../docs/v2/traveller-seal.md)。

`cloth-decal-1024.png` 留给有 UV 的模型或别的引擎：它四周留了 8.5% 空白，直接贴上去不会切边。要不要烘进 diffuse 看项目：烘进去换门派、换装备、做旧都得重做，这是 decal 存在的理由。完整参数和落位图见 `cloth.html`。

---

## 三、色彩

| 名称 | 值 | 用在哪 | 对比度 |
| --- | --- | --- | --- |
| 墨 `ink` | `#1C2622` | 字标、刃、深底 | 对纸 13.5:1 |
| 纸 `paper` | `#F2EFE6` | 底色、深底上的刃 | 对墨 13.5:1 |
| 朱红 `cinnabar` | `#B3392C` | 只有血滴和印章底 | 对纸 5.2:1，**对墨 2.6:1** |
| 玉 `jade` | `#3C6656` | 辅助色，标识里不用 | 对纸 5.7:1 |

**朱红对墨只有 2.6:1。** 所以深底上的血滴、印章只当色块看，不要用朱红写任何要读的字。

---

## 四、字体与许可

- 字标出自 **Noto Serif SC**（SIL Open Font License 1.1），取 wght 700；拉丁 `YICUN` 取 wght 600，字距 0.44 em。
- 轮廓已全部转成 `<path>`，**这个资源包里没有任何字体文件**，落地时不涉及再分发字体。
- 标识本身可以商用、可改；OFL 只约束字体文件本体，不约束用它排出来的图形。
- 副标「四兵器·一步生死」是占位文案，改字见下。

---

## 五、改字 / 重新生成

```bash
node build.js     # 重写全部 svg + preview.html
node export.js    # 用无头 Chrome 重出 png
```

`build.js` 顶部：

- `C` —— 六个色值，改这里等于全改成套配色；
- `BLADE` —— 刃的路径（100 × 100 坐标系）；
- `dropPath(cx, cy, w, h)` —— 血滴的大小与位置；
- `files` —— 每个输出文件对应哪一套参数，副标文案在 `lockupH({ tagline: '…' })`。

改完必须重跑 `export.js`，否则 `png/` 还是旧的。
