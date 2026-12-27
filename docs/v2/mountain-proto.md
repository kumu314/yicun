# 山地开放世界原型（本地验证）

状态：本地副本 `proto/mountain` 分支上已验证通过，**尚未合入主线**。真实仓库本轮零改动。

## 目标

在现有「驿站」战斗模式之外，加一个能自由行走、就地开打的连续山地模式：

- 一整座 512 × 512 m 的连续山体，不换场、不传送、不分块。
- 高低差参与战斗：兵器长度按三维距离折算，站在下方够不到上方。
- 能走、能跑、能跳、能攀、能游；掉下超过 5 m 会摔伤。
- 手机竖屏可玩。
- 清据点自动存档，死亡回到最近检查点。

## 结构

| 文件 | 职责 |
| --- | --- |
| `src/mountain/terrain.ts` | 高度场唯一真源。整数哈希 + 值噪声，2 m 网格、257 × 257 采样；山坡/三条支脊/冰蚀湖；`PATH_POINTS` 与 `pathSamples`；坡度阈值 `MAX_WALK_SLOPE`(46°) / `MAX_CLIMB_SLOPE`(78°) |
| `src/mountain/physics.ts` | `stepBody`：陡坡降速、台阶、攀爬、游泳、落地伤害；坡度阈值从 `terrain.ts` re-export，避免两处漂移 |
| `src/mountain/combat.ts` | `meleeReach` 三维折算、扇面结算、格挡、弓的抛物线、`updateAI` 六态与脱战回血 |
| `src/mountain/world.ts` | 六个据点、敌人 spawn、清剿判定、检查点与存档、玩家脱战回血 |
| `src/mountain/outpost.ts` | 山顶寨纯数据：栅栏木桩、寨门、茅屋、望楼、火堆、木箱、兵器架与碰撞（不 import Babylon，渲染与物理共用一份） |
| `src/mountain/scatter.ts` | 确定性散布：松林成片、草甸留空、出生点 13 m 空地 |
| `src/mountain/map.ts` | 山海图：320 px 高度/坡度底图图集、小地图裁剪绘制、全图标记与图例 |
| `src/mountain/moves.ts` | 四兵器招式表（纯数据）：招式名/中文标签/手部朝向关键帧；战斗轮换与渲染选片共用同一份 |
| `src/integration/actorClips.ts` | 运行时派生 12 个招式动画：在 14 关节骨架上叠加父骨空间欧拉增量，并补回被滤掉的腿骨轨，不新增 GLB |
| `src/mountain/materials.ts` | 程序化材质库：canvas 画 albedo + 由亮度反推的 Sobel 法线贴图（树皮/木板/石/茅草/泥墙/铁/金/麻绳/岩石/地面/水/火/烟/旗幡/匾额等），全部确定性哈希，无外部贴图 |
| `src/mountain/environment.ts` | 环境渲染：天空穹顶/太阳光晕/漂移云层、三层远山剪影、带法线的 16 块地形、湖面与岸线泡沫、升级松树/岩石/灌木/草丛/野花（thin instance）、级联阴影、FXAA + bloom + ACES 后处理 |
| `src/mountain/outpostModel.ts` | 山顶寨与五个据点地标的细节几何（按材质合并为 `outpost-op-*` / `camp-cg-*`）+ 每帧动态：旗布摆动、火焰/火星/烟、灯火呼吸 |
| `src/mountain/render.ts` | 渲染编排：调用以上模块，负责匪首外观、名牌与血条、箭、飘字、跟随镜头 |
| `src/mountain/main.ts` | 输入（键鼠 + 触屏）、HUD、山海图开关与暂停、`window.__mountain` 验收钩子 |
| `vite.mountain.config.js` | 山地独立单文件构建（`emptyOutDir: false`，与多入口的主构建分开） |

渲染与物理共用同一个高度场函数，所以「看得见的地面」和「站得住的坡」不会对不上。

## 关卡

六个据点由南向北串在一条山路上：

1. 山脚哨卡 `(0, 156)`
2. 松林伏击 `(24, 84)`
3. 溪谷渡口 `(-12, 2)`
4. 断崖隘口 `(-32, -42)`
5. 寨门 `(18, -92)`
6. 山顶寨 `(0, -148)`

清掉一个据点会写档、把检查点前移、回复 25 hp。五个据点之后是山顶寨，寨里是匪首加弓手。

## 山顶寨

山顶 `(0, -148)` 是一座 **44 m 直径、双层木栅、十六座建筑** 的山寨，寨门朝南正对上山路（`radius = 22`）：

- **外墙**：224 根高低不一的削尖木桩围成一圈（2.35–2.95 m），门柱固定 ±4.2 m（`gateHalf = asin(4.2/r)`，门洞净宽 8.4 m），门楼比旧寨加高 0.8 m。碰撞是「圆环 + 门洞扇形放行 + 门柱圆柱」。
- **内墙**：半径 10.78 m（`radius × 0.49`）的一圈更细更密的木栅（1.75–2.2 m，带两道麻绳箍与斜撑），南面留 4.4 m 内门（门口是一座小型木门楼，挂「义」字竖幅），**北面不设桩、由聚义厅门脸直接当内寨北墙**（`innerHallGap`，±0.46 rad），石阶中轴才能从内门一路通到厅前；碰撞与渲染共用同一段开口。
- **聚义厅**：坐北朝南（中心 `z = -162.7`，正面离寨心 11.0 m，正好落在内墙 10.78 m 之外），10.4 × 7.4 m、檐高 3.55 m，高石台基 + 两级石阶，四角柱/门柱/圈梁/腰枋、泥墙 + 木板墙裙 + 木格纸窗、双扇大门（铁箍），三叠茅草顶 + 圆脊 + 脊叉；门楣挂金边匾额「聚義廳」，门前两面「聚义」竖幅与两盏灯笼。
- **五座环带功能建筑**（沿内墙与外墙之间的环带按角度排开，门一律朝寨心，都带石台基/木骨/泥墙/纸窗/雨搭/双坡茅草顶）：
  - 营房 `barracks`（7.0 × 4.4 m，屋前摆木桶）
  - 铁匠铺 `forge`（5.2 × 4.2 m，前半敞开，石炉 + 炭火 + 自发光火苗 + 小烟囱）
  - 库房 `store`（5.6 × 4.2 m，屋前摆三只敞口木桶）
  - 粮仓 `granary`（5.6 × 4.4 m，屋内堆 9 只麻袋）
  - 马厩 `stable`（6.4 × 4.4 m，两侧敞开，四只草料槽 + 横拴马杆）
- **三间茅屋**：沿用旧寨样式，落在环带西、东两侧（r 16.4–17.0 m），每间独立碰撞圆（r 2.15）。
- **望楼与角楼**：主望楼 `(-8.2, -163.4)`，楼板高出地面 4.6 m；四座角楼 `(±13.4, ±13.4)`，楼板 3.15–3.40 m，四角攒尖茅顶 + 金球 + 三角「义」旗。
- **旗杆**：10 根沿外墙内侧 (r 21.1 m) 均匀分布，石础、原木杆、铜顶、红底金边三角旗。
- **校场与石阶**：一条 3.3 m 宽的石阶中轴从外门内 (z = -127.2) 直通聚义厅台基前 (z = -158.7)，中间穿过内门，两侧各铺一片 1.76 × 1.66 m 的厚石板（相邻压边、底脚一直埋到坡下）；校场椭圆边沿立 6 个木桩箭靶。
- **上山路收口**：`terrain.ts` 的 `PATH_POINTS` 尾段改为 `[-26,-102] → [-20,-114] → [-9,-120] → [-1,-127] → [0,-140] → [-2,-156]`，山路不再从西侧穿墙，而是从南门洞进外院（实测穿墙点 `x = -1.65, z = -125.84`，在 ±4.2 m 门洞内）、穿内门（`x ≈ -0.2`）、沿石阶中轴一直到聚义厅前；地形开挖跟着新路走，台基/台阶/建筑高度全部由 `heightAt` 现算（改路后门内 `(0,-126)=129.0`、`(0,-140)=132.9`、寨心 `(0,-148)=135.1`）。山海图上的山路与游戏里的路点共用这份数据。
- **院子**：火堆（石圈 + 自发光火炭 + 暖色点光源）、三只木箱、兵器架，都在内寨院子里；木箱、火堆、兵器架、望楼/角楼脚都有碰撞。
- **碰撞同源**：`outpost.ts` 的 `blockedAt` 里，外墙/内墙是圆环 + 门洞扇形 + 门柱圆柱，**功能建筑按朝向矩形（含台基外沿 0.6 m + 人体半径）** 挡，茅屋/望楼/角楼/火堆/木箱/兵器架按圆挡；所有坐标、门宽、台基高度都从同一份 `createOutpost` 数据出。`annexes[].blockR` 仅保留作数据参考，碰撞以矩形为准。
- 寨内渲染按材质合并为 13 个 `outpost-op-*` 网格（树皮、深木板、木板、浅木、毛石、茅草、泥墙、铁、金、麻绳、纸、炭火、岩石），旗布/火焰/烟雾/灯火为动态网格每帧更新；外寨门、望楼、火堆各带一盏暖色点光源（灯笼与火苗随 `world.time` 呼吸）。

## 匪首

- 数据层用 `enemyName()` 统一命名，山顶 boss 的名牌是「匪首」，其余按兵种（刀匪、弓手、枪手等）。
- 渲染层把 boss 模型整体放大 1.5 倍，并在原有模型上追加：暗红披风（金色下摆）、金色护肩带尖刺、铁胸甲、金腰带、铁盔与红缨。
- 名牌 `.enemy-tag.boss`：金色文字、名字更宽，血条宽度是杂兵的两倍，悬浮高度 2.85 m。

## 山海图

- 左下角常驻小地图（桌面 168 px，手机 104 px 挪到左上状态条下方），显示以玩家为中心、半径约 75 m 的一带：等高线、湖岸、路径、据点、存活敌人红点、玩家箭头。点小地图或按 `M` 打开全图。
- 全图是整座 512 × 512 m 山体的俯视图（北在上）：高度分层 + 坡度裸岩 + 雪线 + 20 m 等高线 + 西北打光；叠加虚线山路上山路、六处据点名称与清剿状态（橙点未清 / 绿点已清）、山顶寨墙圈、存活敌人红点、玩家位置与朝向。
- 打开全图时暂停世界更新；按 `M`、`Esc`、点「合上」或点遮罩关闭。触屏同样可点小地图开关。

## 战斗与平衡

- 敌人伤害按驿站原版口径：普通敌人 `damageScale 0.34`（一枪约 18），匪首 `0.4`（约 21）。
- AI 判断「够不够得着」用和结算同一个 `meleeReach(weapon, dy)`，不再用平地上的 `max`，因此陡坡上不会出现双方站桩空挥。
- 敌人只在确实拉开 14 m 以上才回血，玩家在 6 s 后以 3 hp/s 缓慢回复，据点回 25 hp。
- 追出据点 2 m 即回头（`leash = radius + 2`），玩家可以退到圈外喘气。

### 敌人绕行

`walkFighter` 每帧比较「想走的距离」和「实际走出的距离」：连续 0.28 s 走不动，就按地形挑一侧沿切线绕 0.85 s（能走加分、有树石扣分、上坡扣分）；同一处再卡住就换另一侧。这样敌人不会在陡坎、树干、木栅前拿胸口顶石头，而是自己找坡道上去。

## 四兵器招式与动作

四种兵器各 4 招，共 16 招：每件兵器保留原素材的看家招作第 1 招，另外 3 招在运行时由 14 关节骨架叠加生成，不新增 GLB。

| 兵器 | 招式（按连点顺序轮换） |
| --- | --- |
| 剑 | 横扫 `sword_cut` · 下劈 `sword_chop` · 横砍 `sword_slash` · 突刺 `sword_thrust` |
| 枪 | 中平刺 `spear_thrust` · 上挑 `spear_lift` · 横扫 `spear_sweep` · 下砸 `spear_smash` |
| 鞭 | 抽打 `whip_cast` · 下劈 `whip_lash` · 横扫 `whip_sweep` · 上撩 `whip_rise` |
| 弓 | 满弓 `bow_draw` · 速射 `bow_quick` · 仰射 `bow_lob` · 平射 `bow_low` |

- 招式表是纯数据 `src/mountain/moves.ts`：战斗层按 `WEAPON_MOVES[weapon].length` 轮换 `Fighter.strike`，换兵器回到第 1 招；渲染层用同一张表选派生片段并采样手部朝向。伤害、射程与计时仍完全由 `engine/weapons.ts` 决定，招式只改观感。
- 派生动作在 `src/integration/actorClips.ts`：以 `idle`（弓以 `bow_draw` 满弓帧）的静止旋转为基准，按进度叠加父骨空间欧拉增量，运行时生成 `AnimationGroup`；同时把 `idle` 里被 `mountFigure` 滤掉的腿骨旋转/平移轨补回来，所以下劈、突刺、上挑、下砸、平射都有真正的弓步与屈膝，而不是只挥胳膊。
- 兵器指向由招式的手部轨驱动：右手兵器按 `hand.rotation` 的 `rx/ry` 抬压与左右横扫，弓按左手 `handL` 的四元数 `yaw/pitch/roll` 改弓口。此前山地渲染把 `hand` 固定在 `-0.19`，无论手臂怎么抬兵器都水平前指，这次一并修掉。
- 动作观感：`mountFigure.animate` 新增可选第 4 参数 `time`，只在传入时叠加呼吸（`spine/head` 轻起伏）、站立重心换脚与行走时的反向摆臂/胯部摆动；不传 `time` 的驿站与验收台调用行为不变。攻击中不叠加，避免抢招。
- 敌人与玩家共用这套轮换：匪首、枪手、刀匪、弓手都会换招。

## 据点地标

每个据点有一座石础原木旗杆（金球 + 横杆 + 按据点配色的旗幡）和一座石座铁火盆（炭火 + 火焰/烟/火星 + 暖光）；寨门据点额外用石础柱、绳箍双梁、翘头与茅顶搭出一座门楼，立在玩家上山的那一侧。全部是程序化几何，不引入外部 GLB，按材质合并为 `camp-cg-*` 网格，动态旗幡与火盆每帧更新。

## CG 级环境与建筑

在不改地形/物理/战斗/存档规则、不引入外部资产的前提下，把「看起来怎样」整体升级：

- **程序化材质**：每类表面现画 128–512 px 的 albedo，再由亮度用 Sobel 算子反推切线空间法线贴图；木纹/树皮沟槽/毛石缝/茅草束/青瓦垄/泥墙斑驳/铁锈/金反光/麻绳股/水波全部由固定种子生成，同一次构建每次启动一致。
- **建筑细节**：寨墙是削尖圆木 + 浅色尖头 + 两道麻绳箍 + 内侧横栏斜撑；寨门有石础柱、三层横梁、斗拱雀替、**青瓦屋面 + 圆瓦当/滴水檐口 + 瓦脊**、金边匾额「聚义寨」、半开门扇（铁箍/铁钉/门环）、门槛石、两面「寨」字竖幅和灯笼；聚义厅是石砌高台 + 青瓦双坡顶（瓦当檐口、瓦脊、瓦雨搭）+ 匾额/灯笼/「聚」旗；望楼两层交叉斜撑、木梯、**青瓦攒尖顶 + 瓦当檐口 + 宝顶金球**、「义」旗、铜锣、灯笼；四角楼为**青瓦攒尖角楼**；茅屋保留石台基、木骨柱枋、泥墙 + 木板墙裙、木格纸窗、雨搭、三叠茅草顶、椽子与柴垛/长凳/木桶/陶罐/麻袋/柴刀架；院心火堆有石圈、炭床、交叉炭柴、火苗、火星、烟、三脚架吊锅。营房/仓库/茅屋/栅寨仍是茅草顶，与瓦顶主建筑形成等级区分。
- **环境**：天空穹顶渐变 + 太阳光晕 + 三层漂移云，整体压暗为冷青灰写实基调；三层无雾远山剪影（顶点色 + 雪线，越远越淡越蓝）；16 块 128 m 地形分块带法线贴图与更丰富的顶点色（深绿→草绿→枯黄、陡坡露岩、雪线、湖岸、山路）；湖面半透明青蓝 + 法线贴图与漫反射反向流动 + 岸线泡沫；松树改为树干（树皮）+ **七层不规则下垂枝盘树冠**（大小/扭转/明暗抖动、冷调深绿），岩石由**一块主岩 + 两块伴生小岩**合并为一个平直着色棱面模板并压平底部，灌木/草丛/野花为 alpha 卡片 thin instance（按 128 m 分块合并）。
- **光照与后处理**：太阳改西南向暖色平行光（方向 `(0.52,0.44,0.68)`、强度 2.05、暖色 `#ffd0a0`）+ 冷色半球天光（0.62），云层自发光 0.72；`CascadedShadowGenerator` 1024 × 2 级联、PCF 低档，仅建筑与人物投射阴影（树/草不进阴影，保护帧率）；`DefaultRenderingPipeline` 开 FXAA + 轻泛光 + ACES 色调映射 + 轻暗角。
- **动态元素**：旗幡（挂幅/飞旗两种正弦波动，每帧重算法线）、火焰/火星/烟（缩放、摆动、透明度循环）、灯火呼吸闪烁（每帧改 PointLight 强度与灯泡材质），全部由 `world.time` 驱动，打开山海图暂停时随 `dt=0` 冻结。


## 人物建模

人物几何源是 `art/traveller_model.py`，本机无 Blender 时用 `python scripts/build-traveller-offline.py --base public/assets/v2/traveller-base.glb --script art/traveller_model.py --output public/assets/v2/traveller.glb` 离线重建。仍沿用基线 14 关节骨架、`weapon_socket_l/r` 与 8 组动作（`traveller-base.glb` 提供，逐字节保留），只替换蒙皮几何与材质色：106 个部件、16 个 PBR 材质（全是材质系数，零贴图）、801,912 字节。

- **兵器**：四兵器 GLB 由 `scripts/build-arms-offline.py`（离线 numpy，无 Blender）重建，48 部件 / 10 材质，根节点 `sword` / `spear` / `bow` / `whip`，握把为原点、刃沿 +Z，88,420 字节：剑有缠绳握柄、剑首、弧铜格、朱漆格心、六棱收锋剑身、抛光刃条与血槽；枪有枪箍、枪库、菱形枪叶、脊线与五股红缨；弓有反曲弓臂、弓弦、握把环与弓梢；鞭有 S 形编织鞭身、束环与钢鞭梢。切换按键 1–4 与招式规则不变。

- **衣装**：交领上衣（麻布内领 + 靛青外襟 + 麻线滚边 + 3 颗黄铜扣）、自然下垂的袖子（肩线收窄、袖口深色压边 + 麻布袖里）、前臂露肤加皮质护腕与腕带；腰间朱砂色大带 + 麻布衬带 + 系绳 + 结与黄铜扣，两条腰带垂旒（朱 + 麻）挂到膝上。
- **下装**：分层开襟下摆（外层靛青罗裙、深色下摆压边、内层麻布衬裙），下摆按左右大腿做 0→0.78 权重混合，迈步时随腿分开；收口长裤 + 绑腿靴（深色靴筒、翻口、三道灰线绑带、麻底 + 缝线鞋面）。上衣与下摆腰围略放宽、裤腿收窄，修掉旧模型大腿穿出裙侧的问题。
- **手部与后发**：手掌加宽并补掌骨/指节棱（knuckle ridge）、拇指根肉垫与四指三节收握；后脑补一层从发带沿颅后垂到后颈的覆发（9 行 × 15 列，边缘带发梢起伏），修掉背面露肤。
- **头面**：下颌/颧骨起伏、鼻梁、耳廓、杏眼（眼白 + 瞳仁 + 上眼睑线）、墨眉、上下唇线；束发发帽、鬓角发绺、顶髻 + 朱红发绳 + 黄铜发簪、朱砂抹额 + 结与两条垂带。
- **信使配件**：后腰横绑一根竹信筒（黄铜筒帽 + 朱红封记 + 流苏），左胯挂一只皮囊（深色翻盖、铜钉、两条吊带）。
- **兼容性**：材质名保留 `dyed-indigo` / `dark-indigo`，`mountFigure` 给敌人换色的逻辑（按 `indigo` 匹配）继续生效；其余（皮肤、麻布、皮革、竹、黄铜、鞋底、发色等）保持原色。玩家、杂兵、匪首共用这一套人物几何；斗篷、护肩等匪首外观仍由 `render.ts` 叠加。模型文件从 553,176 字节增到 601,984 字节，单文件构建增加约 65 kB（内联 base64 后）。

## 验收记录

本地 dev server：`npm run dev -- --port 5391`，页面 `/mountain.html`。

| 项目 | 方式 | 结果 |
| --- | --- | --- |
| 纯逻辑 | `node test/mountain/logic.mjs` | 65 项全绿（地形/物理/战斗/AI 绕行/存档/山顶寨碰撞与匪首/山海图坐标/四兵器招式轮换与手部轨闭合；0.2 寨墙挡刀挡箭、门洞放行、长崖放弃追击、体力/撞墙提示；1.2 弹反窗口/红招/破防招、翻滚无敌帧/体力/处决、重击与输入缓冲；1.1 事件→音效名映射；1.4 练习木人、轻松模式；WP5 隐藏点/神龛；WP6 高度场哈希、种子 PRNG、盾匪/快刀手/导演、敌人×武器矩阵；WP7 天气分区/近身不被雾遮/低档雪量/平滑；WP8 配乐六态优先级与节拍） |
| 类型 | `npx tsc --noEmit` | 0 错 |
| 构建 | `npm run build` | 通过，`dist/mountain.html` 3.65 MB（raw 3,648,037 B / gzip-6 919,972 B，行者建模打磨后；SHA-256 `39e303d20b57…`）；驿站主构建不变。注：本机 npm 默认拦 esbuild postinstall，`package.json` 里加了 `allowScripts: { "esbuild@0.25.12": true }` 才能出包 |
| 人物建模 | `probe-char.mjs`（**未入仓**） | **待复测**：原 7 机位近景脚本从未进 git，历史结论（「零页面报错；正面交领、袖口、护腕、腰带垂旒、开襟下摆与内裙清晰，无大腿穿模；半身像眼眉鼻唇、抹额、顶髻发簪可辨；背面信筒/皮囊/抹额垂带可见；游玩视角轮廓干净」，2026-12-19）无脚本可复跑，只作历史记录；人物模型已冻结（`D:/CodexOutputs/一寸/行者从头建模/`），待补探针后重测 |
| 人物回归 | `scripts/mountain-moves.mjs`、`scripts/mountain-cg.mjs`、`scripts/mountain-outpost.mjs`（0.0 入仓；原 `probe-game-moves.mjs` / `probe-outpost.mjs` / `probe-cg.mjs` 未入仓） | 2026-12-20 headed 复跑全过：四兵器 `strike` 0→1→2→3、行走 8.115 m / 2.15 模拟秒、零 `pageerror`；9 个 CG 机位 + 山顶寨/匪首/山海图探针零报错（读数见下方 0.0 节）；旧 6.854 m 与 fps 38.9 单次读数标「待复测」 |
| 山寨几何自检 | 临时 node 脚本（**未入仓**）；寨墙/门洞部分已由 `scripts/mountain-outpost.mjs` 覆盖 | 寨墙外环（r=22）/内环（r=10.78）南向门洞可通行、环墙 14/14 角度被挡（2026-12-20 实测）；其余历史几何读数（外墙 224 桩、内墙 107 桩、厅/营房/旗杆落位与不重叠）**待复测**，待 0.2 移入 `test/mountain/logic.mjs` |
| 山顶寨/匪首/山海图 | `scripts/mountain-outpost.mjs`（0.0 入仓，取代未入仓的 `probe-outpost.mjs` / `probe-boss2.mjs` / `probe-boss-map.mjs`） | 2026-12-20 headed 复跑通过：寨墙外/内环门洞可通行、环墙 14/14 个角度被挡；`summit` 营地中心 (0,-148) 半径 32、外/内栅栏半径 22 / 10.78；匪首「匪首」`boss=true`，`.enemy-tag.boss` 可见（88 × 28.3 px，血条比例 0.982），`boss-*` 网格 11 个；小地图 168 px 容器 / 166 px 画布、亮度标准差 46.46；`M` 开图 `mapOpen=true`、世界时间冻结（Δ=0）、`Esc` 关闭后恢复；零页面报错 |
| CG 改造 | `scripts/mountain-cg.mjs`（0.0 入仓；原 `probe-cg.mjs` 未入仓）、`scripts/mountain-perf.mjs`（0.0 重写） | 2026-12-20 headed：9 机位（`cg-foothill / pine-forest / lake / gate-south / yard / watchtower / aerial / ridge / summit-gameplay`）截图方差 14.33–49.5、`glError=0`、零页面报错；网格 378（游玩机位 569）、活跃网格 65–307、材质 112（游玩 192）、灯光 5（太阳 + 天光 + 3 盏暖光）、thin instance 网格 85 / 实例 7568；旧「材质 70」读数标「待复测」 |
| 四兵器招式 | `scripts/mountain-moves.mjs`（0.0 入仓：真实键鼠切 1–4 兵器各连点 4 次 + 行走位移；原 `probe-moves.mjs` / `probe-game-moves.mjs` 未入仓） | 2026-12-20 headed 1280 × 800 DPR 1 通过：剑 `sword_cut→sword_chop→sword_slash→sword_thrust`、枪 `spear_thrust→spear_lift→spear_sweep→spear_smash`、鞭 `whip_cast→whip_lash→whip_sweep→whip_rise`、弓 `bow_draw→bow_quick→bow_lob→bow_low`，四兵器 `strike` 均 0→1→2→3 且招式名与 `WEAPON_MOVES` 一致；行走 8.115 m / 2.15 模拟秒；16 张关键帧截图存 `D:/opencode_temp/shots/moves-*.png`；零 `pageerror`。旧 16 招逐招美术点评与「固定侧视 42–56 fps」**待复测** |
| 动作叠加 | `probe-sway.mjs`（**未入仓**） | **待复测**：旧结论（`idle` 传 `time=0.9/2.7` 时 spine/head/双臂随呼吸变化、`gait=0.25` 时 hips/spine 行走摆动、攻击帧传不传 `time` 一致）无脚本可复跑 |
| 帧率（CG 后） | `scripts/mountain-perf.mjs`（0.0 重写：四场景 30 s + 冷启动 + 负载取证）；旧 `probe-perf.mjs` 未入仓 | 旧读数「共享开发机高负载下约 11–25 fps（山脚 12.7–24.6、山顶 11.1–12.3）」**待复测**（无法复跑，不作现状证据）；新脚本基线见下方 0.0 节，读数带机器负载注记；0.1 才以它判性能门 |
| 画质档位 | `scripts/mountain-quality-ui.mjs`（0.1 入仓） | 2026-12-20 headed 通过：auto 在本机识别低档 1088 × 612；low/mid/high/auto 逐档点击后 `aria-pressed`、持久化、档位说明、画布尺寸与 `renderer-rebuilt` 标记正确；快速双击 high→low 停在 low 且开始键恢复；auto 档注入慢帧后自动从 high 降档并提示；零 `pageerror` |
| 渲染冒烟 | `MOUNTAIN_HEADED=1 node scripts/mountain-check.mjs http://127.0.0.1:5392`（2026-12-20 headed 复跑，0 报错） | 通过：16 敌人 / 6 据点 / 1827 道具 / 378 网格，按住 W 移动 8.77 m（模拟 2.68 s），画面方差 16.89（非纯色），单帧 draw call 11,334；另存山顶院内视角与调试全景 `mountain-summit-overview.png`。输出改为 `drawCallsPerFrame`（单帧回落增量）与 `drawCallsCounterTotal`（未重置累计值：601,680），不再把累计值误当每帧 draw call |
| 湖泊 | `probe-lake4.mjs`（**未入仓**） | **待复测**：旧结论（全周岸线 72/72 可走、入水即游泳、能自行上岸）无脚本可复跑 |
| 山顶寨专测 | `MOUNTAIN_HEADED=1 node scripts/mountain-summit-check.mjs 3 240` | 探针把玩家摆到南门外 8 m 起跑，一路穿外门 → 外院 → 内门 → 内寨 → 聚义厅前清掉匪首与弓手：215 s CLEARED、零死亡、零报错（每 5 s 打一行状态；headless 下 Chrome 节流 rAF 会假性超时，必须 headed 且 `bringToFront()`） |
| 山寨外观 | `node scripts/outpost-shots.mjs` | 六机位 `op-aerial/op-inside-yard/op-gate-south/op-oblique-se/op-west-side/op-gate-close.png` 存 `D:/opencode_temp/shots`，零报错；内院机位可见内门楼、石阶中轴、校场铺地、火堆与聚义厅正面 |
| 全山通关 | `MOUNTAIN_HEADED=1 node scripts/mountain-campaign.mjs 4 240` | headed 从山脚存档重置起跑，六个据点依次全清：山脚、松林、溪谷、断崖隘口（1 次死亡）、寨门、山顶寨（0 死亡），零报错，终点 `(-3.4,-157.6)` 在聚义厅前台阶下。山顶段是沿修好的山路直接走进外门洞（到达 `(-2.6,-125.6)`，海拔 128.3）→ 外院 → 内门 → 内寨，清掉匪首 + 弓手。此前两轮止步山顶寨是因为旧山路尾段穿过新扩的西墙（探针沿路点被墙挡住）；路由改到南门后不再需要探针特判，只沿路点走 |
| 手机（触屏探针） | `MOUNTAIN_HEADED=1 node scripts/mountain-touch.mjs`（0.0 入仓；390 × 844，`hasTouch + isMobile`，DPR 2，真实 CDP `Input.dispatchTouchEvent`） | 2026-12-20 headed 通过：真实触摸点「上山」可开局；`#touch` 显示，8 个 HUD/控件全部可见、在视口内、两两不重叠（摇杆 116 px、斩 66 px、守/攀/跳/换/小地图/兵器栏 46–154 px）；摇杆上推 1.3 模拟秒推进 2.83 m；触屏「斩」进入 `windup`、`strike` 推进；按「守」`player.guard=true`、松开复位；「跳」`vy=1.48`、离地（y 5.282→6.293）；「换」剑→枪；于 (-107,72) 51.3° 陡坡按「攀+上推」`climbing=true`、体力 100→96；点小地图开山海图（时间冻结 Δ=0）→ 点关闭恢复；零报错。**真机 iOS Safari / Android Chrome 尚未上手（0.3）**；旧读数 13.84 m 标「待复测」 |
| 存档 | 清据点 → 死亡 → 重开（**原脚本未入仓**） | **待复测**：旧结论「继续上次恢复位置/据点/血量」无脚本可复跑；0.2 回归时补探针并入 `logic.mjs` |
| 隐藏点/神龛（WP5） | `MOUNTAIN_HEADED=1 node scripts/mountain-secrets.mjs http://127.0.0.1:5392`（2.4 入仓） | 2026-12-20 headed 通过（43 项检查、零报错、负载 35→61%）：`?wp5=1` 下 80 m 内线索启用（开局 shrine-foot 51.7 m / relic-stele-foothill 24.2 m 启用，relic-gourd-west 86.6 m 禁用），鸟群/直烟柱截图，走到遗物弹冷青卡并入档，三座神龛各回气/存档/一次性升级（血 125 / 体力 125 且按 `2` 不切兵器 / 箭袋 18），刷新后状态与加成保留且不重复触发；默认关零节点/零触发/箭袋行隐藏，运行时可开可关；低档线索仍可见；四场景 + 开图视点 draw call 增量 ≤ +7（最坏几何上界 18 ≤ 20）|
| 敌人变体/群战导演（WP6） | `MOUNTAIN_HEADED=1 node scripts/mountain-enemies.mjs http://127.0.0.1:5392`（2.5 入仓） | 2026-12-20 headed 通过（30 项检查、零报错、负载 35→66%）：`?wp6=1` 下溪谷渡口出盾匪（正面轻击/箭被挡，重击/鞭扫破盾，绕后命中；举盾走位最大偏角 4e-18 rad）、断崖隘口出快刀手（三连斩起手间隔 0.6/0.8 s，第三刀红刀，状态字「连斩/红刀」）；3 人围攻同时出手 ≤2、环位 3 个互不重复；运行时关回 16 人原编组、再开变体回来；默认关 16 人 / 259 网格 / 无盾与头巾网格；敌人×武器矩阵无通吃（鞭破盾，枪/弓克快刀手）；构建 gzip 增量 +2,816 B（≤15 kB） |
| 天气（WP7） | `MOUNTAIN_HEADED=1 node scripts/mountain-weather.mjs http://127.0.0.1:5392`（2.6 入仓） | 2026-12-20 headed 通过（19 项检查、零报错、负载 54→52%）：`?wp7=1` 下松林雾 10/110（8 m 雾浓度 0，起手截图可读）、山顶风雪 20/190（`snow=0.995`、薄实例雪 1 网格、低档 120 片仍可见）；默认关雾 95/490 无雪，运行时可开可关；低档 draw call 松林 +0 / 山顶 +1，fps 观测 60/60（松林开侧负载 84% 记受污染读数）；构建 gzip 增量 +1,277 B（≤10 kB） |
| 字体/配乐/转场（WP8） | `MOUNTAIN_HEADED=1 node scripts/mountain-polish.mjs http://127.0.0.1:5392`（2.7 入仓） | 2026-12-20 headed 通过（15 项检查、零报错、负载 29→28%）：Ma Shan Zheng 32 字子集 13,160 B 内联进单文件，标题/匾额实际使用；配乐六态由真实局势驱动（标题/平静/战斗/匪首/胜利/败北），静音开关生效；清寨/结局水墨转场可见并自动收住；无额外字体资产，OFL/`THIRD_PARTY_NOTICES.md` 齐全；构建 gzip 增量 +17,431 B（≤55 kB） |
| 行者建模打磨 | `MOUNTAIN_HEADED=1 node scripts/mountain-character.mjs http://127.0.0.1:5392`（2.8 入仓） | 2026-12-21 headed 通过（6 机位、零报错）：GLB 101 部件 / 779,300 B / 14 骨骼 / 8 动作 / 双挂点；肩袖收窄、鞋头/鞋跟/绑腿、收窄下颌+鼻尖/眼线/唇形、裙摆褶皱与暗色包边、硬边法线；构建 gzip 919,972 B（封顶余量 128,604 B）；`moves/cg/check/outpost/touch/campaign` 全过 |

山寨扩建后全山探针一次连续跑完的实测轨迹（`MOUNTAIN_HEADED=1 node scripts/mountain-campaign.mjs 4 240`）：

```
foothill    CLEARED hp=89  deaths=0
pine-ambush CLEARED hp=54  deaths=0
creek-ford  CLEARED hp=80  deaths=0
cliff-pass  CLEARED hp=26  deaths=1
stockade    CLEARED hp=48  deaths=0
summit      CLEARED hp=50  deaths=0
end: cleared=foothill,pine-ambush,creek-ford,cliff-pass,stockade,summit missing=- deaths=1
```

### 0.0 验收资产与基线（2026-12-20）

**脚本入仓**：`scripts/mountain-check.mjs`、`mountain-campaign.mjs`、`mountain-summit-check.mjs`、`outpost-shots.mjs` 原已在仓；0.0 新增 `scripts/mountain-perf.mjs`、`mountain-moves.mjs`、`mountain-cg.mjs`、`mountain-touch.mjs`、`mountain-outpost.mjs`。`probe-char / probe-game-moves / probe-outpost / probe-boss2 / probe-boss-map / probe-cg / probe-perf / probe-moves / probe-sway / probe-lake4` 与 `mountain-boss-map.mjs` 从未进过 git，上表旧读数已改为实际脚本或标「待复测」。`scripts/browser-support.mjs` 增加可选 `args` 透传（原有调用不变）。

**环境与构建**：2026-12-20（UTC 2026-12-19 17:13–18:11）；`proto/mountain` HEAD `4ee8e27`；Chrome 159.0.8154.112 headed；GeForce MX350 + Intel UHD Graphics（WebGL：ANGLE Intel UHD Direct3D11）；`npm run build` 通过，`dist/mountain.html` raw 3,316,222 B、gzip-1 946,977 B、**gzip-6 833,783 B**、gzip-9 830,496 B，SHA-256 `5a633a880b45333368c950b22468f25b89e2616a395bf3294c972376d089c316`（下文记 `5a633a88`）；`npx tsc --noEmit` 0 错；`node test/mountain/logic.mjs` 41/41。共享开发机同时运行 Blender、ZCode、多个编辑器等无关进程，采样期间 `Win32_Processor.LoadPercentage` 在 14–100% 间波动（多数读数 ≥70%）——以下帧率读数只作**带负载注记的回归基线**，不作 0.1 性能门结论。

| 0.0 探针 | 运行参数 | 结果（2026-12-20 headed，JSON 在 `D:/opencode_temp/shots/`） |
| --- | --- | --- |
| `scripts/mountain-moves.mjs` | 1280 × 800，DPR 1 | 通过：四兵器 16 招名与 `WEAPON_MOVES` 一致、`strike` 0→1→2→3；行走 8.115 m / 2.15 模拟秒；16 张 `moves-*.png`；0 `pageerror` |
| `scripts/mountain-cg.mjs` | 1280 × 800，DPR 1 | 9 机位（foothill / pine-forest / lake / gate-south / yard / watchtower / aerial / ridge / summit-gameplay）：截图方差 14.33–49.5、`glError=0`；网格 378（游玩 569）、活跃网格 65–307、材质 112（游玩 192）、灯光 5、thin-instance 85 网格 / 7,568 实例；0 `pageerror` |
| `scripts/mountain-touch.mjs` | 390 × 844，`hasTouch + isMobile`，DPR 2，真实 CDP `Input.dispatchTouchEvent` | 通过：`#touch` 显示；8 个 HUD/控件全部可见且在视口内、两两不重叠（摇杆 116² @(23.4,664)；斩 66² @(308.9,722)；守 46² @(318.9,667)；跳 46² @(251.9,732)；攀 46² @(251.9,667)；换 46² @(324.9,611)；小地图 104² @(12,122)；兵器栏 154×39.8 @(224.4,92)）；摇杆 1.3 模拟秒走 2.83 m；点斩进入 `windup`；按守 `player.guard=true`、松开复位；跳 y 5.282→6.293、vy 1.48；换 剑→枪；(-107,72) 51.3° 陡坡「攀+上推」`climbing=true`、体力 100→96；点小地图开图时间冻结 Δ=0、关闭恢复 Δ=0.25；0 报错 |
| `scripts/mountain-outpost.mjs` | 1280 × 800，DPR 1 | 通过：外环 r=22 / 内环 r=10.78 南门洞可通行（±5° 门内 `blockedAt=false`），外环墙 14/14、内环墙 14/14 角度被挡；`summit` 营地中心 (0,-148)、半径 32；匪首名「匪首」hp 160/160、`boss=true`、`.enemy-tag.boss` 可见（血条比例 0.982）、`boss-*` 网格 11；小地图 168 px 容器 / 166 px 画布、均值 141.5、亮度方差 46.46；`M` 开图 `mapOpen=true`、世界时间冻结、`Esc` 关闭恢复；0 报错 |
| `scripts/mountain-check.mjs` | 1024 × 640，DPR 1，headed | 通过：移动 8.77 m / 2.68 模拟秒、方差 16.89、单帧 draw call 11,334、0 报错（详见上表） |
| `scripts/outpost-shots.mjs` | 1280 × 720 | 6 张 `op-*.png`（aerial / inside-yard / gate-south / oblique-se / west-side / gate-close）重拍，0 报错 |
| `scripts/mountain-campaign.mjs 4 240`、`mountain-summit-check.mjs 3 240` | headed 1000 × 620 | 0.1 回归复跑通过：全山六据点依次清完（山脚/松林/溪谷/断崖/寨门/山顶，共 4 次死亡、零报错，终点 `(-2.8,-157.4)` 在聚义厅前）；山顶专测从南门外 8 m 进外门→内门→厅前 15 s 清掉匪首与弓手（0 死亡、零报错）。此前 0.0 复跑被宿主重启打断，历史通过轨迹见上；headless 下 rAF 会被节流，必须 `MOUNTAIN_HEADED=1` |

**0.0 性能基线**（`MOUNTAIN_HEADED=1 node scripts/mountain-perf.mjs http://127.0.0.1:5392`，`dist/` 静态构建 `5a633a88`，1280 × 720，DPR 1，四场景各 30 s，UTC 18:05–18:11；冷启动 3 次独立 context）。`verdict.pass=false`（高负载 + 窗口遮挡长帧），**不作 0.1 门结论**：

| 场景 | 帧数 | fps | p50 | p95 | p99 | max | >33.4 ms | 采样时负载 | 网格/活跃 | draw call/帧 p50 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `foothill-start`（山脚 (0,196) 开局） | 686 | 16.3 | 50.1 | 99.9 | 133.3 | 250.1 | 95.04% | 51→70% | 486/135 | 8,020 |
| `camp-melee`（寨门混战 stockade (18,-92)） | 42 | 1.0 | 1016.5 | 1016.6 | 1016.7 | 1016.7 | 100% | 21→97% | 641/210 | 8,320 |
| `summit-boss`（山顶匪首 (0,-142)） | 365 | 8.3 | 100.0 | 183.2 | 1016.4 | 1016.6 | 100% | 100→14% | 569/183 | 9,074 |
| `full-map-open`（打开全图） | 227 | 4.6 | 216.6 | 250.1 | 283.2 | 283.5 | 100% | 82→100% | 569/317 | 12,102 |

冷启动：`#start-go` 可点 3,536 / 4,049 / 4,161 ms；点开始并按住 W 后位置变化（可操控）10,475 / 8,703 / 9,062 ms。门为 ≤2,000 ms 可操控，**未达**。

> 仪器注记：`camp-melee` 的帧间隔中位数恰为 1016.5 ms、`summit-boss` p99 为 1016.4 ms，与 Chrome 对遮挡/后台窗口的 1 Hz rAF 节流一致，不是渲染耗时。0.0 运行后 `mountain-perf.mjs` 已给采样浏览器加上 `--disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-features=CalculateNativeWinOcclusion`，0.1 复测时需重取。

**0.1 首查热点（诊断，不计入门）**：`src/mountain/outpostModel.ts:100` 的 `Mesh.MergeMeshes(parts, true, true, undefined, false, true)` 把第 7 参 `subdivideWithSubMeshes` 设为 `true`，同材质桶里每个源网格各留一个 subMesh：`outpost-op-pale` 904、`timber` 758、`rope` 691、`thatch` 445、`bark` 406、`stone` 197、`iron` 115、`planks` 97、`plaster` 67、`paper` 29、`gold` 24……全场景 378 网格共 **4,216 subMesh**（`environment.ts:470` 灌木模板同样传 `true`，4 源→4 subMesh）。临时诊断脚本（`D:/opencode_temp/dc-anatomy.mjs`、`submesh-anatomy.mjs`，未入仓）：单帧约 11,340–11,690 draw call；关阴影降到 ~4,030；关后处理 draw 数不变（~11,870）；关 thin-instance 网格 ~11,805。大头是 subMesh 数而非实例数。→ 0.1 先改同材质合并为单 subMesh，再复测。

### 0.1 性能达标（2026-12-20）

**结论**：桌面四场景 30 s 门通过（`verdict.pass=true`）；冷启动 3 次全部 ≤ 2 s 可操作；gzip-6 仍在 1.0 MB 封顶内；零 `pageerror`。**手机中端真机 Android Chrome 已验并通过**（见 0.3）；iOS Safari 真机门仍阻塞。共享开发机负载波动很大：通过的这轮最高 76%，另一次同名标准运行在 97% 负载下 `camp-melee` 回落到 p95 33.2 ms / p99 33.5 ms（`D:/opencode_temp/accept2/`，`verdict.pass=false`），作为高负载反例留档，不冒充干净基线。

**环境与构建**：2026-12-20 UTC；`proto/mountain` 提交 `ca3c8b4`（0.1）；系统 Chrome 159 headed，WebGL `ANGLE (Intel, Intel(R) UHD Graphics (0x00008A56) Direct3D11 vs_5_0, D3D11)`，i5-1035G1 / UHD 620 / 8 逻辑核 / 16 GB；视口 1280 × 720、DPR 1；`dist/mountain.html` raw **3,328,632 B**、gzip-6 **838,971 B**（zlib level 6，gzip-9 835,702 B），SHA-256 **`fa5be916e85f1b2b96fb0a7643209381e10d29dc45b925671024af6bc54392ad`**；距 gzip-6 1,048,576 B 封顶余量 209,605 B。`PERF_SECONDS=30 PERF_COLD_RUNS=3 PERF_OUT_DIR=D:/opencode_temp/accept1 node scripts/mountain-perf.mjs http://127.0.0.1:5392`（脚本只收 base URL，自己补 `/mountain.html`）；构建 SHA、负载、DPR、采样时长均由脚本写入 JSON。

| 0.1 标准 30 s 场景 | p50 | p95 | p99 | max | >33.4 ms | fps | draw call/帧 p50 | 活跃网格 | 采样负载 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `foothill-start` 山脚开局 | 16.7 | 16.8 | 16.9 | 33.4 | 0.04% | 59.9 | 113 | 112 | 46→33% |
| `camp-melee` 寨门混战 | 16.7 | 16.9 | 33.3 | 51.7 | 0.60% | 59.0 | 154 | 159 | 40→48% |
| `summit-boss` 山顶匪首 | 16.7 | 17.1 | 33.4 | 50.0 | 1.35% | 57.9 | 147 | 153 | 76→56% |
| `full-map-open` 打开全图 | 16.7 | 16.8 | 17.0 | 17.2 | 0% | 60.0 | —（世界暂停不重画） | 295 | 12→21% |

冷启动（同轮 3 次独立 context，从导航到「按 W 位置真的变了」）：`ready` 791 / 860 / 754 ms，`controllable` **1895 / 1649 / 1445 ms**（门 ≤2000 ms）；`domContentLoaded` 693–788 ms。分阶段诊断（未入仓 `D:/opencode_temp/profile-phases.mjs` + `phases-r5.json`，unminified 构建、低档，负载 23→48%）：解析/求值 ~271 ms、引擎 ~91 ms、环境+其材质 ~299 ms、人物 ~51 ms、开局近处建筑 ~116 ms、首帧 ~244 ms、到可操作 ~465 ms；关闭 UBO 后 ANGLE 首次着色器同步编译从 `bindUniformBlock` ~127 ms 降为普通 uniform 绑定。

**本轮改动**：画质档位低/中/高 + 设备自动选档 + 运行帧率只降不升 + 手动锁定持久化（`localStorage["yicun.mountain.quality"]`，开始页切换就地重建渲染器）；低档关后处理/阴影/点光、草 0.3 花 0.25、渲染倍率 0.85；全图打开时暂停世界且不再每帧重画 3D（原 43 fps → 60 fps）；火苗/火星合批为 thin instance；材质与建筑按可见需要懒建（开局只建山脚近处据点，山顶寨与远处据点走近或调试相机对准才建），画布噪声改半分辨率叠后放大、法线贴图按材质尺寸分级；植被 thin instance 克隆改为直接复制几何；引擎不再重复 `resize()`；地图底色烘焙移出冷启动关键路径。

**档位探针**（`node scripts/mountain-quality-ui.mjs http://127.0.0.1:5392`，0.1 入仓；JSON 在 `D:/opencode_temp/shots/mountain-quality-ui-report.json`）：auto 在本机识别为低档 1088 × 612；逐档点击 low/mid/high/auto 的 `aria-pressed`、本地存储、档位说明、画布分辨率与 `renderer-rebuilt` 标记正确；快速双击 high→low 最终停 low 且 `#start-go` 恢复可点；auto 档把 tier 临时抬到 high 再注入慢帧后触发自动降级（提示「帧率偏低，已自动降到…」）；全程零 `pageerror`。回归探针：`mountain-check.mjs`、`mountain-cg.mjs`（9 机位截图）、`mountain-moves.mjs`、`mountain-touch.mjs`、`outpost-shots.mjs`、`mountain-summit-check.mjs 3 240`（15 s 清匪首、0 死亡）与 `MOUNTAIN_HEADED=1 mountain-campaign.mjs 4 240`（六据点全清、4 次死亡、零报错）均通过；历史 CG 质量读数随本轮贴图优化重拍，图中未见块状噪声或材质缺失。

**未过/未验**：手机中端真机 p95 ≤33.4 ms 无设备可测（0.3 门明确阻塞，CDP 限速只算 CPU 回归）；0.2 判定与物理一致性尚未开始。`vite.profile.config.js` 与 `dist-prof/` 只作诊断，不入库；0.1 未引入第三方素材，G7 预检仍为「无需登记」。

### 0.2 判定与物理一致性修补（2026-12-20）

**结论**：寨墙/木栅现在挡近战与箭矢，门洞仍放行；敌人连续绕不过去的坎会放弃追击；体力耗尽/撞墙/上岸有节流提示。逻辑测试 44/44（原 41 + 新 3），`tsc --noEmit` 0 错，`npm run build` 与单文件构建均过；`dist/mountain.html` raw **3,331,810 B**、gzip-6 **839,971 B**（zlib level 6，SHA-256 `b8bfa65dfe0c…`），比 0.1 增 ~1,000 B（gzip-6），仍在 1.0 MB 封顶内。功能探针全过；**性能门未拿到一次同时满足所有判据的干净读数**：共享开发机负载在 40–100% 间跳变，证据分轮留档（见下），未据此宣称产品回退。

**落点**：`src/mountain/outpost.ts` 新增 `outpostBlocksSegment(outpost, ax, ay, az, bx, by, bz)`：按两道栅栏的真实角度留门洞/内门/聚义厅北口，圆/旋转矩形/望楼带高度判断，低于墙头的近战与箭被挡、高过墙头的箭可飞过；`world.ts` 的 `blocksSight` 在地形射线之外并上这段判定，`combat.ts` 的 `stepArrows` 逐段检查，命中即 `arrowMiss`，`resolveMelee` 沿用既有 `blocksSight`；`updateAI` 增加 10.5 s 无进展或 6 次连续绕行后的放弃追击（8 s 冷静期，挨打立即重新接战），保留原局部绕行；`world.update` 把 `exhausted / left-water / blocked` 转成 2.4 s 节流的 `message`，`landed` 伤害与 `entered-water` 提示沿用。`mountain-campaign.mjs` 无需为穿墙戳人写特判：探针按南门路线进入后照常通关（结果见下）。

**证据**：`node test/mountain/logic.mjs` 44/44，新增用例为「寨墙挡住近战与箭矢，门洞放行」（东墙隔断命中、门洞命中、箭被墙挡、门洞箭命中、高过墙头放行）、「长崖绕不过去时敌人放弃追击，不原地顶墙」（无限横墙模拟 13 s 后 `ai=return`、退离墙前、不空挥）、「体力耗尽、撞墙的提示走事件通道且节流」（陡坡攀爬 3 s 内提示 1–2 条、`blocked` 事件存在）。浏览器：`mountain-check.mjs`、`mountain-cg.mjs`（9 机位）、`mountain-moves.mjs`、`mountain-touch.mjs`、`outpost-shots.mjs` 全过且零 `pageerror`；`mountain-summit-check.mjs 3 240` 15 s 清匪首+弓手（0 死亡）；`MOUNTAIN_HEADED=1 mountain-campaign.mjs 4 240` 六据点全清（1 次死亡、零报错，终点 `(-2.6,-157.4)`）；探针无需为穿墙戳人写特判。

**性能复测（0.2，30 s × 4 场景 + 冷启动 3 次，1280 × 720 DPR 1）**：分轮结果在 `D:/opencode_temp/accept-02{d,e,f,g,h,i}/`。`accept-02e` 四场景全过（山脚 p95 16.8/p99 17.0、寨门 16.8/33.4、山顶 16.9/33.3、全图 16.8/16.9），但冷启动受当时 100% 负载影响为 2199/3040/2742 ms；`accept-02h` 冷启动 1805/1678/1597 ms 且负载 ≤69% 的干净基线，但山顶 p95 32.2/p99 33.5；`accept-02d` 冷启动 1962/1434/1435 ms、山顶 p99 33.5；单独山顶 30 s（`summit-perf-02/`）在 57→47% 负载下 p95 16.8/p99 17.0、>33.4 ms 仅 0.12%。这些读数的差异与共享机负载（40–100%，含 `msedgewebview2`/`ChatGPT`/`ZCode` 等无关进程）同步变化，没有证据指向本轮代码回退；按证据纪律标为「0.2 性能门需低负载整轮复测」，不把高负载轮当通过，也不把孤立轮冒充整轮通过。

**WP0 复测记录（2026-12-20）**：`mountain-perf.mjs` 增加 `PERF_WAIT_LOAD=1`（默认阈值 65–70%，最长 15–20 分钟），等待到低负载后再采样。实际三次尝试：等待到 17–29% 后，采样中仍被其他进程拉到 90–100%；出现 `p95 1015 ms` 级读数与冷启动 4.4 s，属窗口遮挡/宿主争抢污染，判**受污染轮**，不计有效整轮。0.2 仍待一次四场景 + 冷启动同时通过的有效轮。

### 0.3 真机与触屏基线（Android 通过，iOS 阻塞）

**Android Chrome 真机通过**：OPPO PJV110（Reno12），Android 15 / SDK 35，Chrome 158.0.8127.107，USB adb 授权 + CDP 接管，视口 360 × 652、DPR 3，自动档识别为「均衡」、渲染 450 × 815；构建为 0.3 横屏修复后的 `dist/mountain.html`（raw 3,332,363 B、gzip-6 840,088 B、SHA-256 `9b67c5dcb073…`）。证据脚本 `scripts/mountain-device-touch.mjs` 与 `scripts/mountain-device-perf.mjs` 入仓，JSON 与截图在 `D:/opencode_temp/shots-device/`。

| 0.3 真机项 | 结果 |
| --- | --- |
| 安全区/控件 | Android 四边 inset 均为 0；7 个控件全在视口内、两两不重叠，最小控件 46 px；竖屏与矮横屏（764 × 208）均无重叠。横屏原小地图 168 px 压住摇杆，已加 `(orientation: landscape) and (max-height: 480px)` 规则缩到 64 px 置左上并右移血条，重跑通过 |
| 手势 | 摇杆推动真实位移、守按住期间 `guard=true`、斩进入出手相位、跳离地、换兵器、小地图开图并冻结世界（Δt < 0.03 s） |
| 后台恢复 | HOME 切后台再回 Chrome，`running=true` 且世界时间继续、血量正常 |
| 横竖屏 | 360 × 652 ↔ 764 × 208 ↔ 360 × 652，控件全在视口内且无重叠；截图 `01-device-start / 02-device-gameplay / 03-device-map / 04-device-landscape.png` |
| 30 s × 4 场景 | 山脚 p95 16.8 / p99 16.8；寨门混战 p95 33.4 / p99 33.5；山顶 p95 16.8 / p99 16.8；打开全图 p95 16.8 / p99 16.8（ms）。**手机门 p95 ≤33.4 ms 全过**；寨门 p99 略超 33.4 但手机门只判 p95，且当时宿主机负载 59–100% |
| 报错 | 全程零 `pageerror`、零 console error |

**iOS Safari 真机仍阻塞/未验**：本机没有 iOS 设备，无法完成 iOS Safari 的安全区（刘海/动态岛）、横竖屏、按钮防误触、切后台恢复清单与截图。按质量计划，0.3 整体仍标「iOS 阻塞」，不宣布整层通过；需要 iOS 真机时按同一清单补测。首次触摸发声按计划推迟到 1.1（音频层）。

**停止规则决定（2026-12-20）**：用户确认没有苹果设备，iOS 真机门无法在可预见时间内补齐。按停止规则第 2 条把 iOS 门降级为「待补」：Android Chrome 真机作为 0.3 已验部分，iOS 门不作为进入第 1 层的前置阻塞；0.3 不标「整层通过」，后续有 iOS 设备时按同清单补测并回填。此决定写进文档并随 1.2 提交。

**模拟器侧复核**：`MOUNTAIN_HEADED=1 node scripts/mountain-touch.mjs http://127.0.0.1:5392`（390 × 844、`hasTouch + isMobile`、DPR 2、真实 CDP `Input.dispatchTouchEvent`）全绿；这不是真机证据。

### 1.1 声音系统（2026-12-20）

**落点**：新 `src/mountain/audio.ts`，全部程序化 WebAudio，零音频文件。`soundForWorldEvent(event)` 是纯函数事件表：`swing → whoosh/telegraph/heavyWhoosh`、`hit → hit/hurt`（目标是玩家时 hurt）、`block/parry/guardBreak/execute/roll/kill/bow/arrow/arrowMiss`、`camp engaged/cleared → drum/清寨锣`、`died/respawn/weapon`。`createAudio()` 懒建 `AudioContext`（必须等用户手势），用一个噪声缓冲 + 振荡器/滤波器/增益包络合成，主增益 0.5；静音写 `localStorage["yicun.mountain.muted"]`，`visibilitychange` 时 `suspend/resume`。

**接入**：`main.ts` 开始页加 `#sound-toggle`（声音：开/关，`aria-pressed` 与本地存储同步），首次 `pointerdown/keydown` 调 `AudioContext.resume()`，`handle(events)` 把世界事件送进音频层，`window.__mountain.audio` 暴露只读 `state/muted` 给探针。

**验证**：`node test/mountain/logic.mjs` **48/48**（新增事件→音效名映射用例）；`tsc --noEmit` 0 错；`MOUNTAIN_HEADED=1 node scripts/mountain-audio.mjs http://127.0.0.1:5392` 通过：真实点击后 `AudioContext.state="running"`，两次点击声音开关得到 `muted=true/stored=1` → `muted=false/stored=0`，进游戏后仍 `running`，零报错。`dist/mountain.html` raw 3,341,264 B、gzip-6 842,340 B、SHA-256 `c026d9550885…`。

**未验**：1.1 门还要求 3 名试玩者中至少 2 人不看屏幕能分辨「弹反成功 / 被击 / 清寨」；本轮只做了机械与浏览器状态验证，试玩听感测试待做。音乐/环境声也尚未接。

### 1.2 读招规则与防御体系（2026-12-20）

**落点**：`combat.ts` 增加 `AttackKind`（normal/red/break）、破绽 `posture/executable`、`guardAge/parryWindow`、翻滚 `rollTimer/invulnerable`、输入缓冲 `buffer/bufferTimer/guardBuffer`；`startAttack(f, yaw, kind, heavy)`、`startRoll`、`tryExecute`；`resolveMelee` 按白招弹反窗口（桌面 0.15 s、触屏 0.21 s）、普通格挡、红光不可格挡、破防招崩架势、重击 1.35× 结算；`world.ts` 接重击/翻滚/缓冲/处决，`main.ts` 用 pointerdown 时间戳算守的 `guardAge`、长按斩 0.35 s 置 heavy、双击 WASD 翻滚；触屏守/斩沿用既有手势。

**验证**：`node test/mountain/logic.mjs` **47/47**（原 44 + 新 3：弹反窗口边界与红/破防招、翻滚无敌帧/体力/处决、重击标记与输入缓冲）；`tsc --noEmit` 0 错；`dist/mountain.html` raw 3,336,659 B、gzip-6 841,209 B、SHA-256 `6bea5febf543…`。桌面探针 `mountain-check.mjs`、`mountain-summit-check.mjs 3 240`（20 s 清匪首+弓手、0 死亡）与全山 `MOUNTAIN_HEADED=1 mountain-campaign.mjs 4 240`（六据点全清、2 次死亡、零报错）均通过。

**已知边界**：翻滚目前接桌面双击 WASD 与触屏双击摇杆，不加第六键；架势条/破绽的视觉表现已加到敌人名牌（破绽满变金色闪烁），但命中停顿/镜头震动等反馈留给 1.3；1.1 音频尚未接。

### 1.3 打击反馈闭环（2026-12-20）

**落点**：`render.ts` 新增 `feedback(event)` / `feedbackStep(dt)` / `setShakeEnabled`：命中/被击/格挡/弹反/破防/处决/击杀分别设置命中停顿（35–120 ms）、镜头轻震、刀光条带、受击方向弧、慢镜（处决 0.4 s，时间缩放 0.35）与清寨/匪首定格（0.8–1.0 s）；`main.ts` 把世界事件转成反馈、按 `feedbackStep` 缩放世界步进，开始页加 `#shake-toggle`（手机端震动减幅 0.4×，开关写 `localStorage["yicun.mountain.shake"]`）。

**验证**：`node test/mountain/logic.mjs` 48/48；`tsc --noEmit` 0 错；`MOUNTAIN_HEADED=1 node scripts/mountain-feedback.mjs http://127.0.0.1:5392` 通过：受击后方向弧 `display=block/opacity=1`、命中停顿 `feedbackStep=0`、命中刀光 `hit-trail enabled`、飘字 `-26`、震动开关 `aria-pressed=false/stored=0`、零报错。`dist/mountain.html` raw 3,345,329 B、gzip-6 843,548 B、SHA-256 `2e6db2b8579f…`。`mountain-audio.mjs` 仍通过。

**未验**：1.3 试玩门（3 名新玩家至少 2 人能指出弹反成功的反馈；晕动开关生效）尚未做真人试玩；Boss 出场旗落/鼓、清寨换旗动画只接了定格与现有横幅，旗帜替换属于 2.3。

### 1.4 教学、练习与轻松模式（2026-12-20）

**落点**：`world.ts` 新增 `training` 练习木人（山脚寨门外 `(4,184)`，木桩+横臂+头，满血 999999、不进入 `enemies`、不计入据点清剿与存档、木人不反击）；`render.ts` 画木人与小木牌；`main.ts` 首次靠近 14 m 弹一次性路牌提示（读招/格挡弹反/翻滚/重击/换兵器），写 `localStorage["yicun.mountain.trainingHint"]`；开始页加 `#easy-toggle`（轻松模式：受伤 0.6×、桌面弹反窗口 0.22 s / 触屏 0.28 s、脱战时每 10 s 记当前站位为检查点），写 `localStorage["yicun.mountain.easy"]`，不锁内容。

**验证**：`node test/mountain/logic.mjs` **50/50**（新增练习木人可反复打、不计据点清剿、不回档；轻松模式降低受伤并加密检查点）；`tsc --noEmit` 0 错；`MOUNTAIN_HEADED=1 node scripts/mountain-training.mjs http://127.0.0.1:5392` 通过：木人存在且网格可见、轻松开关持久化、开局后 `damageTaken=0.6 / parryWindow=0.22`、靠近木人出现一次性提示并写入 localStorage，零报错。`dist/mountain.html` raw 3,347,545 B、gzip-6 844,363 B、SHA-256 `8cdf013e66b9…`。`mountain-check.mjs`、`mountain-summit-check.mjs` 通过，全山 `MOUNTAIN_HEADED=1 mountain-campaign.mjs 4 240` 六据点全清（0 死亡、零报错）。`mountain-audio.mjs`、`mountain-feedback.mjs` 仍通过。

**未验**：1.4 试玩门（3 名新玩家至少 2 人能说出三条读招规则；轻松模式 3 人中至少 2 人 10 分钟内打通山脚→松林，死亡后 15 s 内主动再战）尚未做真人试玩。

### 2.0 存档 v3 与兼容（WP2a，2026-12-20）

**落点**：`world.ts` 新键 `yicun.mountain.save.v3`，旧键 `yicun.mountain.save.v2` 只读回退；导出纯函数 `migrateSave(raw)`：v2 保留 `cleared/hp/checkpoint/位置/兵器`，补 `fragments/notes/hidden/shrine/ending` 默认值；v3 校验字段；未知/损坏返回 null。画质/静音/轻松模式继续独立 key，不塞进存档。

**验证**：`node test/mountain/logic.mjs` **50/50**（新增存档 v3：键名、v2 迁移、坏档回退、新字段往返）；`tsc --noEmit` 0 错；`MOUNTAIN_HEADED=1 node scripts/mountain-save.mjs http://127.0.0.1:5392` 通过：写入 v3 `x=7,z=181`、刷新后位置保留、旧 v2 键读入后 `weapon=spear,x=9`，零报错。`dist/mountain.html` raw 3,350,900 B、gzip-6 845,434 B、SHA-256 `d755cc8f0c26…`。

### 2.2 送信最小闭环（WP2b，2026-12-20）

**落点**：新 `src/mountain/story.ts`：开场短句、六片路引、三结局短句；`world.ts` 每清/过一个据点发一片路引（重复不发），山顶清剿发第六片；`WorldEvent` 新增 `fragment`；`setEnding(give/burn/read)` 写存档 v3；`main.ts` 开场提示托信动机，山顶六片齐后弹 `#ending` 三选一，选完写档并给短句反馈，选择期间暂停世界。

**验证**：`node test/mountain/logic.mjs` **51/51**（新增六片路引齐全、重复不发、三结局写入/未知拒绝）；`tsc --noEmit` 0 错；`MOUNTAIN_HEADED=1 node scripts/mountain-story.mjs http://127.0.0.1:5392` 通过：先发五片 + 山顶清剿 → 第六片、结局层打开、点“把信给他”后 `ending=give`、存档 `ending=give`、六片保留、零报错。`dist/mountain.html` raw 3,354,595 B、gzip-6 846,935 B、SHA-256 `619d961f3de5…`。

### 2.1 铜锣警报（WP3 部分，2026-12-20）

**落点**：只给寨门与山顶望楼两处铜锣；`world.ts` 新增 `GongState = silent/alerted/broken`，交战时响锣、扩大同寨敌人警戒/追击范围；`strikeGong` 破锣后缩小警戒并让敌人 `giveUp`；`combat.ts` 的 `stepArrows` 把铜锣当球体目标，箭中发出 `gongHit`；`outpostModel.ts` 移除合批铜锣，`render.ts` 用独立 `gong-<campId>` mesh（可旋转/隐藏）；`main.ts` 静音也有文字提示“铜锣响了：射锣/杀锣手，或走侧路”。

**验证**：`node test/mountain/logic.mjs` **52/52**（新增铜锣响/破/箭中/敌人散开；破锣后过门算清寨且不必清光）；`tsc --noEmit` 0 错；`MOUNTAIN_HEADED=1 node scripts/mountain-gong.mjs http://127.0.0.1:5392` 通过：进寨前 `silent`、mesh 存在；进寨后 `alerted`、提示可见；破锣后 `broken`、mesh 隐藏；把玩家移到门内后 `stockade.cleared=true` 且仍有 3 名敌人存活，零报错。`dist/mountain.html` raw 3,356,871 B、gzip-6 846,660 B、SHA-256 `99f3274c70a8…`。

**后续（2026-12-21 已补齐，默认关）**：寨门“破门闩”、侧路潜入、锣手独立敌人（读条/打断/偷锣）、援兵实体、射锣自动瞄准与静音可见已随 `siege` 开关落地，见 §2.10；默认关时仍是本节的旧行为（进圈立刻响锣、破锣后过门/清光两条路），`mountain-gong.mjs` 回归通过。

### 2.3 清寨三变化（WP4，2026-12-20）

**落点**：`outpostModel.ts` 通过 `flagRefs` 记录五据点旗与山顶门楼竖幅，返回的 `setCleared(campId, cleared)` 把对应旗材质换成共享「义」字材质（`banner-cleared-camp` / `banner-summit-cleared-gate`），并关闭该批建筑的火苗/火星/烟柱、把灯火压到 12%，重复调用无副作用；`render.ts` 每帧同步 cleared 状态；`story.ts` 增 `CAMP_NOTES`，`map.ts` 在全图已清据点名下方画民生注脚。

**验证**：`tsc --noEmit` 0 错，逻辑 52/52；`MOUNTAIN_HEADED=1 node scripts/mountain-clear.mjs http://127.0.0.1:5392` 通过：清寨前无 `banner-cleared-camp`，把山脚哨卡设为 cleared 后旗材质切换、`ember-flames-foothill` 关闭、全图打开且截图可见「哨卡已清：挑夫重新上路」注脚，零报错。`dist/mountain.html` raw 3,358,181 B、gzip-6 846,796 B、SHA-256 `3ea268aff3d6…`。全山 `mountain-campaign.mjs 4 600` 六据点全清、0 死亡、零报错；240 s/寨版本在宿主负载下松林段超时，已给 campaign 加 5 s 定时 `bringToFront` 防窗口遮挡。

**后续（2026-12-21 已补齐，默认关）**：寨门开/残敌逃散、门楼竖幅换「义」、望楼灯单独熄灭已随 `siege` 开关落地，见 §2.10；默认关时仍保持本节行为（旗/火/灯压暗/地图注脚），`mountain-clear.mjs` 回归通过。

### 2.4 隐藏点与神龛（WP5，2026-12-21）

**开关**：新增 `src/mountain/features.ts`，`flags = { secrets: false, enemies: false }` 默认关；URL `?wp5=1`（或 `?flags=secrets|all`）或运行时 `window.__mountain.flags.set("secrets", on)` 打开。默认关闭时零节点、零触发、箭袋行隐藏、弓保持原无限箭（不改既有行为）。

**落点**：
- 新 `src/mountain/secrets.ts`：3 座神龛（山脚土地龛 `shrine-foot` (-40.4,163.7)、溪谷石龛 `shrine-creek` (-6.4,25.5)、断崖风龛 `shrine-cliff` (-38.7,-82.3)，半径 4.5）+ 6 件遗物（石碑 `relic-stele-foothill` 哨卡旧碑 / `relic-stele-creek`、酒葫芦 `relic-gourd-west` / `relic-gourd-cliff`、遗骨 `relic-bones-pine` / `relic-bones-lookout`，半径 4.0，每件 4 句）。位置在逻辑测试里用 `walkableAt`/`heightAt`/`waterDepthAt`/`blockedAt` 校验，不落水/墙内；与主路、据点保持距离；未改 `terrain.ts`。
- `world.ts`：进神龛圈 → 回满气血/体力、检查点前移、写档（`shrine[id]=0` 待选）→ 三选一一次性升级：气血 +25 / 体力 +25 / 箭袋 +6（代码 1/2/3）；**无第五招**。`Body.maxStamina` 与体力回复上限随升级生效；箭袋只在开关打开时启用（`BASE_QUIVER=12`，每秒回 0.25 支，射一箭耗一支；开关关仍为无限箭）。`reset()` 清空隐藏点/神龛并重算加成；v3 存档沿用 `hidden`/`shrine` 字段，`migrateSave` 与 `sanitizeShrine`/`sanitizeHidden` 校验。
- `render.ts`：每处隐藏点按需建节点（道具走 `createProp`：神龛 4 网格、石碑 2、葫芦 2、遗骨 1）；线索是单个薄实例面（神龛 22 团淡冷烟团叠成 34 m 直烟柱；遗物 6 只墨色飞鸟在 8–12 m 上空盘旋/扇翅/侧倾，Y 轴朝向镜头）；80 m 内启用（`SECRET_RANGE=80`），以外 `setEnabled(false)`；遗物发现后鸟群散去（线索禁用），神龛烟柱保留。线索是实体网格/薄实例，不依赖低档被关掉的烟片/后处理。
- 线索分工：神龛=直烟柱、遗物=盘旋鸟群、营火烟保持低矮柔和（`M.columnSmoke` 冷白与 `M.bird` 墨色均为程序化 canvas 贴图）。
- 音频：`shrineBell`（钵音）/`relicFind`（三音磬）/`shrineUpgrade`（两音），与路引/铜锣/清寨锣互不混淆；路引仍无音。
- UI：`#relic-card` 冷青色碑刻卡（自动 12 s 隐藏，Esc 或点击合上）；`#shrine-panel` 居中三选一面板（可点击或按 1/2/3，只在 `running && shrinePendingId` 时接管数字键，**不切兵器**）；`#quiver-row` 箭袋条只在开关打开时显示；血/体力/箭袋条上限随升级同步。

**验证**：
- `node test/mountain/logic.mjs` **56/56**（新增 4 组 WP5 用例 + 最坏 draw call 上界断言：位置合法且可达；开关关闭不触发、开启后遗物入档、神龛回气/存档、刷新保留、重置清空；体力上限 125 回复生效、箭袋 12→18 且缺箭只限玩家箭；音频映射互异；任意站位 80 m 内最坏聚集 5 处 = 18 draw call ≤ 20）。
- `npm run build` 通过（含 `tsc --noEmit` 0 错）；`dist/mountain.html` raw **3,374,399 B**、gzip-6 **852,930 B**、SHA-256 `70d443d8ec262ca73e606a321c6a3ee1f6e198ac8f7f8317967f37176df686d0`（记 `70d443d8ec26`），距 1,048,576 B 封顶余量 195,646 B；`secrets.ts` 7,503 B + `features.ts` 1,111 B = **8,614 B**（WP5 逻辑预算 12,288 B）。
- `MOUNTAIN_HEADED=1 node scripts/mountain-secrets.mjs http://127.0.0.1:5392`（2026-12-20 UTC 16:15–16:18；1280×720、DPR 1；headed Chrome 159.0.8154.112；自动档 `low` / 设备档 `low`；ANGLE `Intel(R) UHD Graphics`；负载 35→61%；种子：非随机，地形无 RNG、道具散布固定整数 PRNG、判定路径无 `Math.random`）**43 项检查全过、零 pageerror**；报告 `D:/opencode_temp/shots/mountain-secrets-report.json`（含脚本路径、构建 SHA/raw/gzip6、环境、视口/DPR、档位、帧数/采样时长、负载、可见性、原始帧路径、阈值、截图 sha256）：
  - 线索与发现（context A，`?wp5=1`）：开局 9 节点；80 m 内 `shrine-foot`（51.7 m）、`relic-stele-foothill`（24.2 m）启用，`relic-gourd-west`（86.6 m）禁用；截图 `wp5-clue-birds.png`（sha256 `b945cce2…`）、`wp5-clue-shrine.png`（`63c62f0a…`），80 m 外站在圈外不触发；走到遗物 → 入 `hidden`/`notes`、弹冷青卡「遗物 · 石碑 / 哨卡旧碑」4 句、鸟群散去（`clueEnabled=false`）、存档 v3 写入 `hidden:["relic-stele-foothill"]`、路引 0 片 / `ending=null`；Esc 合上（`aria-hidden=true`）。
  - 神龛（context A）：hp=30 进山脚龛 → 回满 100、检查点移到龛位、存档 `shrine-foot:0`、面板「山脚土地龛」3 项（气血 +25 上限 / 体力 +25 上限 / 箭袋 +6 上限，无第五招），截图 `wp5-shrine-panel.png`（sha256 `f74eac97…`）；点气血 → `shrine-foot:1`、`maxHp=125`、`hp-bar.max=125`；溪谷龛按键盘 `2` → `shrine-creek:2`、`maxStamina=125`、兵器仍为 `sword`；断崖龛点箭袋 → `shrine-cliff:3`、`quiver.cap=18`、`quiver-bar.max=18`、`quiver-text=18`；三龛各一次、编码互斥、全部写档。
  - 刷新保留（context A）：重载 `?wp5=1` 并点「继续」后 `hidden`/`shrine` 保留，加成重放（血/体力 125、箭袋 18，HUD 上限 125/125/18，箭袋行可见），已选神龛不再弹面板；重进遗物不弹卡不重复入档；重进山脚龛 hp=40 → 回满 125、检查点前移、无面板、编码仍为 1。
  - 默认关（context B）：`flags.all.secrets=false`、`secretsEnabled=false`、`#quiver-row` hidden 且 `display:none`、场景无 `secret-*` 网格、9 节点未建；传送到遗物/神龛（hp=40）不发现、不回气、不弹面板、检查点不变；运行时 `flags.set("secrets", true)` → 9 节点、箭袋行显示、可达遗物并弹卡；再 `set(false)` → 节点全部禁用、箭袋行隐藏。
  - 低档（context L）：`localStorage["yicun.mountain.quality"]="low"` → `post=off`、`shadows=false`、9 节点、80 m 内线索启用；`wp5-clue-birds-low.png`（sha256 `95bef35b…`）鸟群清晰可见。
  - 预算（5 组配对，每次采样 2,200 ms，逐帧 `_drawCalls.current` 差值；原始帧 JSON `D:/opencode_temp/shots/wp5-budget-*.json`）：

| 场景 | 关 p50 / max | 开 p50 / max | 增量 p50（均值） | 启用隐藏点 | 判定 |
| --- | ---: | ---: | ---: | --- | --- |
| `foothill-start` | 54 / 54 | 56 / 56 | +2（+2） | shrine-foot, relic-stele-foothill | ≤20 |
| `camp-melee` | 204 / 207 | 211 / 214 | +7（+7.01） | shrine-cliff, relic-gourd-cliff, relic-bones-lookout | ≤20 |
| `summit-boss` | 140 / 141 | 142 / 143 | +2（+2.1） | shrine-cliff, relic-bones-lookout | ≤20 |
| `full-map-open` | 冻结 | 冻结 | 0（有效） | 同上 | 开图时 3D 不重画，计数器冻结（on 3834 / off 4505），有效增量 0 |
| `full-map-viewpoint`（补测：同视点闭图） | 139 / 140 | 141 / 142 | +2（+1.99） | 同上 | ≤20 |

  - 几何最坏上界：任意站位 80 m 内最多同时启用 5 处（(-26,-22) 附近 2 神龛 + 3 遗物），4+4+2+1+2 个道具网格 + 5 条线索 = **18 draw call ≤ 20**。
  - 测量有效性：`mountain-secrets.mjs` 每次采样前 `bringToFront()+focus()`，至少 4 帧才有效，否则最多重采 3 次并记 `attempts`；本轮 10 次采样均 1 次成功（98–133 帧）。「开图冻结」仅当 `mapOpen=true` 且开关两侧计数器逐帧恒定才按有效 0 处置，非开图场景冻结不以 0 放行。
- **零隐藏通关与回归**（默认关，2026-12-21 headed，构建 `70d443d8ec26`，日志 `D:/opencode_temp/shots/wp5-reg-*.log`，退出码均 0、零报错）：`mountain-check.mjs` 通过（16 敌人 / 6 据点 / 1,827 道具 / **259 网格**（与 WP4 的 flag-off 基线持平，开关关不增网格）/ 移动 8.25 m / 2.75 模拟秒 / 画面方差 15.5 / 单帧 draw call 194）；`mountain-story.mjs` 通过（五片→山顶清剿发第六片→结局层→点「把信给他」→`ending=give` 写档，隐藏点不参与）；`mountain-save.mjs`（v3 写入/刷新保留、v2 键迁移读入）、`mountain-clear.mjs`（换旗/灭火/全图注脚）、`mountain-gong.mjs`（响锣→破锣→过门清寨且 3 名敌人存活）、`mountain-audio.mjs`（真实点击后 `AudioContext.state="running"`）均 `ok:true`；全山 `mountain-campaign.mjs 4 600` 六据点依次清完（`foothill / pine-ambush / creek-ford / cliff-pass / stockade / summit`，松林段 2 次死亡，其余 0 死亡，终点 `(-3,-157.5)`，零报错）——全程未触发任何隐藏点。

**未做/边界**：线索只按 80 m 距离门控，不做视锥裁剪；神龛只做一次性升级，无商店/洗点；遗物只读文本，无收集奖励；没有新增存档键（沿用 v3 的 `hidden`/`shrine`）；真人「偏离主路→看到线索→到达」的试玩门尚未做。

### 2.5 盾匪/快刀手与群战导演（WP6，2026-12-21）

**开关**：`features.ts` 扩为 `{ secrets:false, enemies:false }`；URL `?wp6=1`（或 `?flags=enemies|all`）或运行时 `flags.set("enemies", on)`。默认关：16 人原编组、无盾/头巾网格、导演不 tick、无状态字；探针/试玩显式打开。

**落点**：
- `world.ts`：`WP6_VARIANTS` 只换种类不改人数——溪谷渡口 `creek-ford` 索引 1 → 盾匪（110 血），断崖隘口 `cliff-pass` 索引 2 → 快刀手（85 血、`damageScale 1.1`）；`campEnemies`/`fillEnemies` 由 `createWorld`、`respawn`、`setEnemiesEnabled` 共用；运行时开关重置导演/箭矢/交战状态。
- `combat.ts`：盾匪正面盾弧 `SHIELD_ARC=1.05`（约 60°）、`SHIELD_BREAK_TIME=2.6 s`；正面轻击/普通箭被挡（`shieldBlock`，攻击者反震 0.16、零伤害）；重击（`heavy`/`attackKind=break`）或鞭扫破盾（`shieldBreak`，伤害照常、目标硬直 0.5/0.32、盾落 2.6 s）；绕侧/背后直接命中；**弹反/打崩只让盾匪硬直，盾仍护正面**——想破盾必须换招/绕后/鞭，不能靠弹反后连砍；处决绕开盾。`SHIELD_TURN=2.6 rad/s` 低于玩家冲刺绕圈角速度；`walkFighter(..., keepFacing)` 让盾匪侧移/后退时仍面向玩家，破盾后恢复 4.5 rad/s。
- 快刀手：`SWIFT_COMBO=3`、续斩间隙 0.06 s、长冷却 1.15 s；第三刀 `attackKind=red`（不可格挡/弹反、吃 1.35× 重击倍率）；弹反清空 `comboLeft` 并硬直 0.9 s；连斩中轻击/箭不打断（`swiftPoise`）；每刀把玩家打出 0.3 s 硬直（压制慢兵器/无脑连打）；翻滚无敌帧逐刀可躲。
- `director.ts`：纯逻辑群战导演，2 个出手名额、新起手间隔 0.7 s、8 个环位（`RING_RANGE=34`）；起手成功占名额，回到 idle 且 `comboLeft<=0` 释放；快刀手续斩沿用名额、不刷新间隔；环位按角度最近空槽确定性分配；弓手也占出手名额。
- `rng.ts`：FNV-1a + fmix32 种子、mulberry32 单步；每个 Fighter 以 `hashSeed(id,"ai")` 持有 `rngState`，横移换向走 `nextRandom`；判定路径静态扫描无 `Math.random`（仅 `audio.ts` 噪声与 `render.ts` 镜头抖动保留）。v3 的 `seed(campId,slice,saveFlags,step)` 入口保留给 WP7 天气/后续巡逻；WP6 用每敌人 id 播种以保留个体差异。
- `render.ts`：盾匪圆盾（铁边/漆面/铜脐）护胸，破盾时移到身侧垂下（x −0.6 / y 0.58 / pitch 0.35），重新举起平滑回位；快刀手朱红头巾 + 两条飘带；状态字 `<u>`「举盾/破盾/连斩/红刀」，`shield-up/down`、`combo/finisher` CSS；`feedback` 新增盾挡/破盾飘字与音效。
- `audio.ts`：`shieldBlock`（闷木+铁边钝响）、`shieldBreak`（木裂下坠），与格挡脆铁声、弹反高音区分。
- `main.ts`：训练提示追加「盾匪：重击/绕后/鞭扫破盾 · 快刀手：弹反/翻滚断连」；`__mountain.enemies = { enabled, roster, director }` 提供只读快照。

**验证**：
- `node test/mountain/logic.mjs` **63/63**（新增 WP6：高度场黄金哈希、种子 PRNG/静态扫描、开关编组、盾匪正面/破盾/绕后/硬直仍挡、快刀手连招/弹反/翻滚、导演名额/环位/三人确定性、敌人×武器矩阵）。矩阵抽到 `test/mountain/duel.mjs`，逻辑测试与浏览器探针共用同一份读数。
- `npm run build` 通过（含 `tsc --noEmit` 0 错）；`dist/mountain.html` raw **3,383,055 B**、gzip-6 **855,746 B**、SHA-256 `6f1aeb67eadcea8e4f254cb23f00092bd69a28050312cce6a5390f409a28871b`（记 `6f1aeb67eadc`）；相对 WP5 raw +8,656 B、gzip-6 **+2,816 B**（WP6 预算 15 kB；距 1,048,576 B 封顶余量 192,830 B）；新增/改动逻辑文件 `director.ts` 6,343 B + `rng.ts` 2,027 B + `features.ts` 1,321 B = **9,691 B**（15 kB 预算）。
- `MOUNTAIN_HEADED=1 node scripts/mountain-enemies.mjs http://127.0.0.1:5392`（2026-12-20 UTC 17:38–17:39；1280×720、DPR 1；headed Chrome 159.0.8154.112；自动档 `low`；ANGLE `Intel(R) UHD Graphics`；负载 35→66%；种子：地形冻结、战斗横移走 id 种子 PRNG、矩阵确定性）**30 项检查全过、零 pageerror**；报告 `D:/opencode_temp/shots/mountain-enemies-report.json`（脚本路径、构建 SHA/raw/gzip6、环境、视口/DPR、档位、帧数/采样时长、负载、可见性、原始帧路径、阈值、截图 sha256）：
  - 盾匪：正面轻击 hp 110→110、飘字「盾挡」；长按重击 hp 75、`shieldBroken=2.4`、状态字「破盾」；2.6 s 后「举盾」；绕后 hp 84、无盾挡；鞭扫 hp 84 + 破盾；正面箭 hp 110 + 盾挡；举盾走位最大偏角 **4e-18 rad**（截图 `wp6-shield-guard.png` / `wp6-shield-break.png`）。
  - 快刀手：起手 12.7 / 13.3 / 14.1 / 16.0 s（combo 2→1→0→2；续斩 0.6 / 0.8 s；收招后 1.9 s），第三刀 `red`、状态字「红刀」；玩家最低 hp 61（探针每 100 ms 回满，仍记录到被打）；截图 `wp6-swift-combo.png` / `wp6-swift-finisher.png`。
  - 导演：3 人围攻 211 帧采样，同时出手最大 **2**、出现过 2；环位 `[4,5,0]` 互不重复；截图 `wp6-director-ring.png`。
  - 开关：运行时关 → 16 人原编组、导演空；再开 → 盾/快刀各 1；默认关 16 人、**259 网格**、盾/头巾网格 0、导演空。
  - 预算：溪谷 156→159（+3）、断崖 226→229（+3）draw call p50；网格 527→533 / 632→638（盾 3、头巾 3）。**采样时宿主负载 56–100%，按 v3 停止规则记为受污染读数，不作性能门结论**；结构增量与默认关 259 网格是硬证据，性能门待低负载复测。
- 矩阵（朴素打法：只轻击+普通格挡，40 s 上限；读数与逻辑测试一致）：

| 兵器 | 刀匪 | 枪手 | 弓手 | 盾匪 | 快刀手 | 通吃 |
| --- | --- | --- | --- | --- | --- | --- |
| 剑 | 胜 3.3 s | 胜 3.7 s | 胜 4.7 s | **败**（敌 110） | **败**（敌 7） | 否 |
| 枪 | 胜 2.1 s | 胜 2.1 s | 胜 2.7 s | **败**（敌 110） | 胜 2.4 s | 否 |
| 鞭 | 胜 4.7 s | 胜 5.3 s | 胜 4.0 s | 胜 6.4 s（破盾 3 次） | **败**（敌 7） | 否 |
| 弓 | 胜 7.2 s | 胜 7.2 s | 胜 4.2 s | **败**（敌 38） | 胜 5.6 s | 否 |

  - 盾匪教「换解法」（重击/绕后/鞭扫），快刀手教「弹反/翻滚/长兵器抢攻」；没有武器通吃，每种敌人至少有一把朴素解法；矩阵两次重跑逐项一致。
- 回归（默认关，2026-12-21 headed，构建 `6f1aeb67eadc`，日志 `D:/opencode_temp/shots/wp6-reg-*.log`，退出码均 0、零报错）：`mountain-check.mjs` 16 敌人 / 6 据点 / 1,827 道具 / **259 网格** / 移动 9.82 m / 2.8 模拟秒 / 方差 15.48 / 单帧 draw call 194；`mountain-save.mjs`（v3 写入/刷新保留、v2 迁移）、`mountain-story.mjs`（六片→结局→`ending=give`）、`mountain-clear.mjs`（换旗/灭火/全图注脚）、`mountain-gong.mjs`（响锣→破锣→过门清寨且 3 名敌人存活）、`mountain-audio.mjs`（真实点击后 `AudioContext.state="running"`）、`mountain-training.mjs`（木人/提示/轻松模式）、`mountain-feedback.mjs`（停顿/刀光/方向提示/震动开关）、`mountain-moves.mjs`（四兵器 16 招 + 行走 8.15 m）全部通过；全山 `mountain-campaign.mjs 4 600` 六据点依次清完（松林 1 次死亡，其余 0 死亡，终点 `(-3.1,-157.6)`，零报错）——全程未打开 WP6 开关，基线行为未回退。

**决策/边界**：
- 弹反不破盾：早期朴素剑靠弹反硬直连砍能赢盾匪，等于绕开教学点；改为盾仍护正面（注释在 `combat.ts`）。
- 快刀手 `damageScale 1.1` + 第三刀红刀：朴素站桩剑/鞭会输，枪/弓能赢；实际手感与「3 名新玩家 ≥2 人能说出盾匪用哪把/快刀手怎么打」的试玩门仍待做。
- 导演环位只用于走位，不画可视化圆环；状态字与截图是当前可读性证据。
- WP6 不改 `terrain.ts`、不改存档字段（仍 v3）；开关默认关，旧探针/零隐藏通关不受影响。

### 2.6 可关天气（WP7，2026-12-21）

**开关**：`features.ts` 增加 `weather`，默认关；URL `?wp7=1`（或 `?flags=weather|all`）或运行时 `window.__mountain.flags.set("weather", on)`。默认关时雾仍是 95/490 基线、无雪网格、无 `weather-snow`；只改视觉，不改地形/巡逻/命中。

**落点**：
- 新 `src/mountain/weather.ts`（纯逻辑）：松林带 `z 55..140`、山顶 `z ≤ -120` 或海拔 `≥112`、其余晴天；松林雾 `10/110`、山顶风雪 `20/190` 并带雪量/风；`CLEAR_FOG` 与 `environment.ts` 共用一份基线；`fogFactorAt(distance)` 供测试断言；`stepWeather` 指数趋近（跨区不瞬移）；`snowCapacity(low/mid/high)=120/260/420`。
- `render.ts`：每帧 `applyWeather(player, dt)` 写 `scene.fogStart/fogEnd/fogColor`；雪是一个 `weather-snow` 薄实例球网格（低档 120 / 中 260 / 高 420，一个 draw call），位置用 `seed("weather","snow",0,0)` 的确定性 PRNG，随玩家移动/风漂移，雪量低于 2% 时禁用；低档仍然有雪。
- `environment.ts`：雾基线改读 `CLEAR_FOG`，避免天气与晴天两份数字漂移。
- `main.ts`：渲染器创建/重建与 `flags.set` 都同步 `renderer.setWeatherEnabled(flags.weather)`；`__mountain.weather = { enabled, state }` 只读快照。
- 近身可读：所有天气 `fogStart ≥ 10`、`fogEnd ≥ 90`，8 m 处雾浓度 0；敌人起手/刀光在近身不被糊住。

**验证**：
- `node test/mountain/logic.mjs` **64/64**（新增 WP7：分区边界、松林/山顶/晴天目标、8 m 雾浓度 <5%、低档雪量 >0 且少于中/高档、3 s 平滑到位不越界、回晴天停雪、`weather.ts` 静态扫描无 `Math.random`）。
- `npm run build` 通过（含 `tsc --noEmit` 0 错）；`dist/mountain.html` raw **3,386,284 B**、gzip-6 **857,023 B**、SHA-256 `2fb516ef6efed06591123f0a2f02b54a2de4178635ae55f27b9f7f0af395617a`（记 `2fb516ef6efe`）；相对 WP6 raw +3,229 B、gzip-6 **+1,277 B**（WP7 预算 10 kB；封顶余量 191,553 B）；`weather.ts` 3,874 B + `features.ts` 1,517 B = **5,391 B**（10 kB 预算）。
- `MOUNTAIN_HEADED=1 node scripts/mountain-weather.mjs http://127.0.0.1:5392`（2026-12-20 UTC 18:00–18:03；1280×720、DPR 1；headed Chrome 159；自动档 `low`；ANGLE `Intel(R) UHD Graphics`；负载 54→52%，预算轮 52–84%）**19 项检查全过、零 pageerror**；报告 `D:/opencode_temp/shots/mountain-weather-report.json`：
  - 晴天基线：开局/山顶前 `zone=clear`、雾 95/490、无雪网格。
  - 松林：`zone=pine`、雾 10.24/111.08、`snow=0`；起手截图 `wp7-pine-windup.png` 中「刀匪」名号与刀光可读，8 m 雾浓度 **0**（截图 `wp7-pine-fog.png`）。
  - 山顶：`zone=summit`、雾 19.95/189.64、`snow=0.995`、`snowActive=119/120`、雪网格 1；起手截图 `wp7-summit-windup.png` 可读（截图 `wp7-summit-snow.png`）。
  - 运行时关：雾回 94.79/489.15、`snowActive=0`、雪网格保留但禁用；默认关：`flags.weather=false`、雾 95/490、无雪网格；运行时开 → 山顶雪 → 再关。
  - 低档：`tier=low`、山顶雪仍可见，`snowActive=120`（截图 `wp7-summit-snow-low.png`）。
  - 预算（低档，2,200 ms/次，逐帧 `_drawCalls.current`；原始帧 `wp7-budget-*.json`）：

| 场景 | 关 p50 / 开 p50 | 增量 | fps 关/开 | 负载 关/开 | 判定 |
| --- | ---: | ---: | ---: | ---: | --- |
| `pine-fog` | 96 / 96 | 0 | 60 / 60 | 52 / 84% | draw ≤2；fps 观测无回退，开侧负载 84% 按停止规则记受污染读数，严格低负载复测待补 |
| `summit-snow` | 186 / 187 | +1（雪网格 1） | 60 / 60 | 62 / 61% | ≤2；有效 fps 无回退 |

- 回归（默认关，2026-12-21 headed，构建 `2fb516ef6efe`，日志 `D:/opencode_temp/shots/wp7-reg-*.log`，退出码均 0、零报错）：`mountain-check.mjs` 16 敌人 / 6 据点 / 1,827 道具 / **259 网格** / 移动 8.25 m / 2.75 模拟秒 / 方差 15.52 / 单帧 draw call 194；`mountain-save/story/clear/gong/audio/training/feedback/moves` 全过（四兵器 16 招、行走 8.14 m）；全山 `mountain-campaign.mjs 4 600` 六据点依次清完（松林 1 次死亡，其余 0 死亡，终点 `(-2.8,-157.4)`，零报错）——全程未打开天气，基线未回退。

**决策/边界**：
- 只做视觉天气：不改变弓手视野、不改变体力消耗、不改巡逻/据点，避免 campaign 探针不稳；quality plan 里「松林雾让弓手看不清你」的潜行效果**未做**。
- 天气按区域/海拔，不做昼夜循环；松林只有雾（不加雨/雪），山顶是薄实例雪球（程序化、无外部贴图/粒子资产）。
- 雪量低档 120 仍可见；低档帧率以「同机同构建配对 + draw call 增量」为硬证据，fps 受宿主负载时只记受污染读数。
- WP7 不改 `terrain.ts`、不改存档字段；开关默认关，旧探针/全山通关不受影响。

### 2.7 字体、配乐与转场（WP8，2026-12-21）

**范围**：WP8 收口「字体/配乐/UI/转场」；字体引入 OFL 先登记许可。没有新增外部音频/贴图，配乐全部 WebAudio 程序化合成。

**落点**：
- 字体：`src/mountain/fonts/MaShanZheng-subset.woff2`（Ma Shan Zheng，SIL OFL 1.1，32 个标题/匾额用字，13,160 B）；`style.css` 用 `@font-face` 定义 `YicunBrush`，只给 `.seal`、标题、`#banner-title`、`#start h2`；`materials.ts` 的 `BK` 把 `YicunBrush` 放在楷体/宋体回退前，`main.ts` 启动时 `document.fonts.load` 最多等 1.2 s，再建材质/匾额。正文仍是系统宋体，缺字自动回退。
- 许可：`src/mountain/fonts/OFL.txt` 全文、根 `THIRD_PARTY_NOTICES.md` 登记；`mountain.html` 内嵌完整 OFL 声明注释；`vite.mountain.config.js` 的 `assetsInlineLimit=64 kB` 把字体内联进单文件（`dist` 无额外 `.woff2`）。
- 配乐：新 `src/mountain/music.ts` 纯状态机（`title/calm/battle/boss/victory/defeat`，优先级：败北 > 胜利/结局 > 匪首 > 战斗 > 平静；`musicStepSeconds` 控制节拍；五声音阶 `PENTATONIC`）。`audio.ts` 每 400 ms 预排 1 s 内音符（不占用渲染帧），drone/三角波拨弦/低频鼓点按状态变化；`main.ts` 的 `syncMusic` 按玩家位置、匪首距离、据点清剿、结局/死亡切换；`showEnding` 与 `died` 事件显式切胜利/败北。静音仍走 master gain，并停/启调度器。
- 转场：`mountain.html` 加 `#ink` 覆盖层；`style.css` 的 `ink-wash` 1.7 s 墨迹扩散（纯 CSS 径向渐变，不建 Canvas）；清寨/结局共用 `inkWash()`，`__mountain.fx.ink()` 供探针触发。

**验证**：
- `node test/mountain/logic.mjs` **65/65**（新增 WP8：六态优先级、败北优先于胜利、节拍 boss<battle<calm<title、`music.ts` 静态扫描无 `Math.random`）。
- `npm run build` 通过（含 `tsc --noEmit` 0 错）；`dist/mountain.html` raw **3,411,615 B**、gzip-6 **874,454 B**、SHA-256 `af1350e139c43db54c590d61d85e4599ce13d86e5ff2008dc853eee415147336`（记 `af1350e139c4`）；相对 WP7 raw +25,331 B、gzip-6 **+17,431 B**（WP8 预算 55 kB；封顶余量 174,122 B）；字体子集 13,160 B（≤32 kB）。
- `MOUNTAIN_HEADED=1 node scripts/mountain-polish.mjs http://127.0.0.1:5392`（2026-12-20 UTC 18:41；1280×720、DPR 1；headed Chrome 159；自动档 `low`；ANGLE `Intel(R) UHD Graphics`；负载 29→28%）**15 项检查全过、零 pageerror**；报告 `D:/opencode_temp/shots/mountain-polish-report.json`：
  - 字体：`document.fonts.check('48px "YicunBrush"', "一寸山地聚义寨")` 为真；标题/横幅 computed `font-family` 含 `YicunBrush`；截图 `wp8-title.png` 的「上山」为毛笔字。
  - 配乐：开始页 `title` → 开局 `calm` → 山脚哨卡附近 `battle` → 山顶匪首 `boss` → 山顶清剿 `victory` → 玩家死亡 `defeat`；静音按钮 `muted=true` 且文本「声音：关」，再点恢复。
  - 转场：`fx.ink()` 后 280 ms `#ink.show`、`animation-name=ink-wash`、opacity 0.87，截图 `wp8-ink.png`；1.8 s 后 class 移除、opacity 0。
  - 单文件/许可：`dist` 含 `YicunBrush` 与内联 base64 字体，无额外 `.woff2/.ttf/.otf`；`OFL.txt`、`THIRD_PARTY_NOTICES.md` 存在，单文件内含 OFL 声明。
- 回归（2026-12-21 headed，构建 `af1350e139c4`，日志 `D:/opencode_temp/shots/wp8-reg-*.log`，退出码均 0、零报错）：`mountain-check.mjs` 16 敌人 / 6 据点 / 1,827 道具 / **259 网格** / 移动 8.89 m / 2.85 模拟秒 / 方差 15.5 / 单帧 draw call 194；`mountain-save/story/clear/gong/audio/training/feedback/moves` 全过（音频 `AudioContext` running、四兵器 16 招）；全山 `mountain-campaign.mjs 4 600` 六据点依次清完（松林 1 次死亡，其余 0 死亡，终点 `(-2.8,-157.4)`，零报错）。

**决策/边界**：
- 字体只取标题/匾额用字（32 字），正文继续系统宋体；不为全字库付 500 kB+。
- 配乐是短循环程序化合成，不是完整作曲；切换不重建 AudioContext，调度在渲染帧外；静音/后台暂停沿用现有音频层。
- 转场是 CSS 墨迹，不引入 OpenShanshui 配乐/资产；清寨与结局共用同一函数。
- WP8 不改存档/地形/判定；10 分钟首局、3 名新玩家试玩与冷启动 ≤2 s 仍是待补门。

### 2.8 行者建模打磨（2026-12-21）

**目标**：不重做角色，只打磨游戏内 GLB 的剪影、五官、衣褶、靴形与硬边；保持 14 骨骼、`weapon_socket_l/r`、8 组动作和 1.8 m 原点不变。

**落点**：
- 几何源仍是 `art/traveller_model.py`；用 `scripts/build-traveller-offline.py` 从 `traveller-base.glb` 的骨架/动作重建 GLB，无需 Blender。
- 肩袖：袖管半径从 .054–.068 收到 .044–.052，袖口/护腕/前臂/手掌同步收窄；手掌与四指略小，避免“气球袖 + 圆拳”。
- 靴：鞋头前伸、鞋跟独立块、鞋底/靴口/绑腿硬边；绑腿从 3 道加到 4 道，鞋头不再方盒。
- 裙摆：行数 9→12、列数 40→48，褶皱振幅 .012–.042→.016–.055 并叠加 14 次谐波；暗色包边加宽，开襟处露出亚麻内袍。
- 头脸：头宽收窄约 10%，下颌/下巴/鼻尖/鼻翼/唇形补几何，眼裂略放大，眉/眼线/虹膜保留；耳朵随头宽内收。
- 头发：保留发帽与顶髻，去掉会变成“梳齿”的规则前额发束；鬓角与抹额飘带改为平滑细带。
- 材质：皮肤/头发/皮革/黄铜/衣料粗糙度分层，减少塑料感；不新增贴图。
- 法线：离线重建尊重 `use_smooth=False`，布带/鞋底/包边/袖口保持硬边；按 `(顶点, 法线)` 去重，避免硬边把 GLB 撑到 917 kB（去重后 779 kB）。

**验证**：
- `python scripts/build-traveller-offline.py --base public/assets/v2/traveller-base.glb --script art/traveller_model.py --output public/assets/v2/traveller.glb` → **101 部件 / 16 材质 / 779,300 B / 14 骨骼 / 8 动作 / 双挂点**（SHA-256 `02adbba8f951e25ae9ee2f0cd1aa1ba7a3a3a869eee6408766ff090d55c6f5b8`）。
- `npm run build` 通过（含 `tsc --noEmit` 0 错）；`dist/mountain.html` raw **3,648,037 B**、gzip-6 **919,972 B**、SHA-256 `39e303d20b578d5aa6393707f6229bb56b376dbc30ff59b987a59c09dcabaf2d`（记 `39e303d20b57`）；距 1,048,576 B 封顶余量 **128,604 B**。
- `MOUNTAIN_HEADED=1 node scripts/mountain-character.mjs http://127.0.0.1:5392`（2026-12-21 headed；1000×1000；Chrome 159）**6 机位截图、零 pageerror**；报告 `D:/opencode_temp/shots/mountain-character-report.json`：`char-front/threeq/side/back/head/face.png`。
- 回归（默认关，日志 `D:/opencode_temp/shots/polish-reg-*.log`，退出码均 0）：`mountain-moves` 四兵器 16 招 + 行走 8.17 m；`mountain-cg` 9 机位；`mountain-check` 16 敌人 / 6 据点 / 1,827 道具 / **259 网格** / draw 194；`mountain-outpost` 寨墙/匪首/山海图；`mountain-touch` 触屏 8 控件；`mountain-campaign 4 600` 六据点清完（松林 1 次死亡、其余 0，终点 `(-2.9,-157.5)`，零报错）。

**边界**：`art/preview/` 三张仍是首轮交付图，最新看 `char-*.png`；手部/兵器仍是低多边形程序建模，没有做雕刻级手指或兵器重做；没有新增贴图/第三方资产；GLB 增大 177 kB（601,984→779,300），构建 gzip 增大 45,518 B。

### 2.9 环境/建筑/兵器/人物第二轮打磨（2026-12-21）

**目标**：不引外部资产、不改地形/物理/战斗/存档规则，把镜头里占比最大的四类主体（环境、建筑、兵器、人物）再抬一档：屋面按建筑等级换成青瓦、光照与植被/岩石转向冷峻写实、四兵器离线重建、人物补手部结构与后脑覆发。手工雕刻级（影之刃零）水准无法靠纯程序化零外部资产单文件构建复现，这轮以「实机截图肉眼可见的一档提升 + 回归全绿 + 体积在封顶内」为验收口径。

**落点**：
- 材质：`materials.ts` 新增 `tileCanvas()` 与 `M.tile`（512 px：12 列板瓦凹槽 + 错半格筒瓦凸棱 + 搭接暗压/亮唇 + 青苔/积尘/雨痕 + Sobel 法线，青灰冷调）。
- 建筑：`outpostModel.ts` 把寨门、内门、聚义厅（含雨搭）、望楼攒尖顶、四角楼的屋面由 `M.thatch` 换成 `M.tile`；檐口茅草穗换成圆瓦当 + 滴水，脊木换成瓦脊；营房/仓库/茅屋/栅寨保留 `M.thatch`，主次一眼可辨。
- 环境：`environment.ts` 松树 6 层→7 层不规则枝盘（随机半径/垂枝/明暗与冷调深绿），岩石由单球位移改为「主岩 + 2 块伴生小岩」合并模板（平直着色出棱面、底部压平）；草地/岩石/雪/泥/岸/天空/远山/水色整体压暗；太阳方向 `(0.52,0.44,0.68)`、强度 2.05、暖色 `#ffd0a0`，半球天光 0.62，云自发光 0.72；`weather.ts` 晴雾基线同步 `[0.6,0.66,0.65]`。
- 兵器：新增 `scripts/build-arms-offline.py`（离线 numpy GLB 构建，48 部件 / 10 材质：旧木、深木、锻钢、抛光刃、暗铁、朱漆、灯黑、本白麻布、劈竹、古铜），`arms.glb` 由 30,748 B 增至 88,420 B（SHA-256 `6d6daec9…`）：剑（缠绳握柄、剑首、弧铜格、朱漆格心、六棱收锋剑身、抛光刃条、血槽）、枪（枪箍/枪库/菱形枪叶/脊线/五股红缨）、弓（反曲弓臂/弓弦/握把环/弓梢）、鞭（S 形编织鞭身/束环/钢鞭梢）；根节点 `sword/spear/bow/whip`、握把原点、刃沿 +Z 不变。
- 人物：`art/traveller_model.py` 手掌加宽 + 掌骨/指节棱 + 拇指根肉垫 + 四指三节收握；后脑补 `back hair` 覆发（发带沿颅后垂到后颈，9 行 × 15 列、发梢起伏）。离线重建 `traveller.glb`：106 部件 / 16 材质 / 801,912 B（SHA-256 `d8619ff8…`），仍保留 14 骨骼、双挂点与 8 组动作。
- 探针：`scripts/mountain-character.mjs` 增加 4 个兵器特写机位（`weapon-sword/spear/whip/bow.png`，按键 1–4，相机 `{x:-3.3,y:6.2,z:191.8}` → `{x:0.35,y:6.15,z:196}`，远景 5.6 m 让枪叶/鞭梢完整入画），报告增 `weapons` 与 `fourWeapons` 检查。

**验证**：
- 逻辑/类型：`node test/mountain/logic.mjs` **65/65**；`tsc --noEmit` 0 错。
- 构建：`npm run build` 通过；`dist/mountain.html` raw **3,757,558 B**、gzip-6 **953,618 B**、SHA-256 `649476b09c4cd88e72a4e05e2932a071eda48e126bde124c5265cb3434b8ed31`（记 `649476b09c4c`）；距 1,048,576 B 封顶余量 **94,958 B**。相对 2.8 的 gzip 增量 +33,646 B，分步读数：兵器重建 + 调色初改 919,972→948,543；瓦顶/7 层松/组合岩 ≈949.4 kB；手部重建 950,998；后脑覆发 953,618（几何 float 数据 base64 后 gzip 压缩率高，人物 +22,612 B raw 只增约 2.6 kB gzip）。
- `MOUNTAIN_HEADED=1 node scripts/mountain-cg.mjs http://127.0.0.1:5392`（1280×800、DPR 1，2026-12-21T07:45:04Z）**9 机位全过**：`{pass:true, shots:9, errors:[]}`，报告 `D:/opencode_temp/shots/mountain-cg-report.json`，截图 `cg-*.png`；`cg-gate-south.png` / `cg-yard.png` 可见寨门与聚义厅/望楼/角楼的青瓦屋面与瓦当檐口，茅屋仍是暖色茅草顶。
- `MOUNTAIN_HEADED=1 node scripts/mountain-character.mjs http://127.0.0.1:5392`（1000×1000、DPR 1，末次 2026-12-21T08:19:23Z，含兵器机位退远复拍）**verdict ok**：`sixViews/fourWeapons/gzipWithinCap/noErrors` 全 true，`glb=801,912 B`、`buildGzip=953,618 B`，报告 `D:/opencode_temp/shots/mountain-character-report.json`，截图 `char-*.png`、`weapon-*.png`；`char-head.png` 可见后脑覆发覆盖到后颈、`char-side.png` 握拳与缠绳剑柄成形；`weapon-*.png` 四把兵器完整入画（剑格/枪叶红缨/鞭身束环/反曲弓弦）。
- 回归（默认关，构建 `649476b09c4c`，日志 `D:/opencode_temp/shots/final-reg-*.log`）：`mountain-check` 通过（16 敌人 / 6 据点 / 1,827 道具 / 259 网格基线未变）；`mountain-outpost`、`mountain-touch` 退出码 0、零报错；`mountain-moves` 首跑因共享机负载下按键保持过久自动接招出现 `0>2>3>0` 输入时序抖动，复跑四兵器 16 招 `0>1>2>3` + 行走 8.038 m 全过（日志 `final-reg-moves2.log`）；`mountain-campaign 4 600`（`final-reg-campaign.log`）六据点全清（foothill 1 死、pine-ambush 1 死、creek-ford/cliff-pass/stockade/summit 0 死，共 2 死，终点 `(-3.5,-157.8,137.2)`），`errors []`、退出码 0。

**边界**：零外部资产/贴图仍保持；人物手指是分段圆柱收握、不是雕刻级；暗调后默认档可读性由 `cg-*.png` 与回归截图确认，未重跑 WP6/WP7 性能轮；共享负载仍高，WP0 干净整轮与真机/试玩门状态同 §已知限制。

### 2.10 寨门：WP3 完整 + WP4 余项（`siege`，默认关，2026-12-21）

**开关**：`features.ts` 扩为 `{ secrets, enemies, weather, siege }`，默认全关；URL `?flags=siege|all`、`?wp3=1`、`?wp4=1` 或运行时 `window.__mountain.flags.set("siege", on)`。默认关时：寨门据点仍是 3 人、进圈立刻响锣、寨门/短栅翼不挡人、无门板/门闩网格、无锣手标记/方位标/援兵/逃散；`?flags=siege` 才启用整套 WP3/WP4 余项（两件都落在寨门据点，合成一个开关避免半截状态）。

**决策（为什么这样做）**：
- 寨门目标从“清光”改为“打开寨门”四选一：**破门闩 / 破锣 / 侧路潜入 / 清光守军**。门开即 `stockade.cleared=true`、检查点记寨心 `(18,-92)`、发路引、写档、`gate` 事件只报一次；地图沿用 `CAMP_NOTES.stockade = "寨门已开：山路通了"`。
- 门洞与两翼短栅（`|x-18| ∈ [2.05, 5.55]`、门平面 ±0.42 m）在 `siege` 下挡人：门关时门洞 `|x-18| ≤ 2.1+0.5r` 也挡；门开后只放行门洞。这样守军不能贴着门边绕到玩家背后，玩家也不能从门缝边挤过去；短栅翼外仍可绕行，但进寨半径会惊动守军。寨门关着时还挡低处（低于锣位 0.8 m）的箭与视线，锣位本身可射。
- 门闩 80 耐久：轻击 20（4 下）、重击 45（2 下）；只认玩家近战 `swing`，面朝寨门且兵器 `meleeReach + 0.65` 够得着；弓不能砸门闩。
- 铜锣状态机保持 `silent → alerted → broken`；`siege` 下寨门据点多两名敌人：`gong-ringer`（锣手，40 血、第 4 人、不追人、只读条）与 `posted-archer`（墙上弓手，60 血、第 5 人、钉在门楼高处不放手）。被发现/打中非锣手守军 → 惊动，锣手开始 **3.2 s** 读条；读条中挨打重置为 3.2 s（并暂停 0.45 s），击杀锣手或射落铜锣即打断。未响锣前击杀锣手 → 锣保持 `silent`、发 `gongDefused`；响锣后不再接受“补偷”。
- 墙上弓手是 2026-12-22 的 PROBE（先判决后做，卡见 `mountain-feature-decisions.md`）：站位 `(16.55, 门楼顶+0.15, -86.15)`，`posted=true` 跳过重力/追击/后撤；每帧按视线与 3.5–22 m 射界起手放冷箭（群战导演开启时占名额）；潜行走廊内不反应；名牌 `墙上弓手 / 墙上`（蓝白）区别于地面弓手。默认关不生成。
- 只有玩家队伍的箭能触发 `gongHit`（`combat.ts`）：此前敌方弓手的箭也会把自家铜锣射落，探针实测抓到，已修。
- 玩家弓自动瞄准：候选 = `pickTarget` 的敌人目标与 22 m 内、正前 0.75 rad、视线可达的未破铜锣，按 `距离 + 偏角×8` 取小者；射锣用同一套抛物线解算。贴脸敌人优先于锣（合理），想射锣得拉开半步或先清近身。
- 锣响 → 援兵 `pending` **7 s** 后到场 2 人（寨门：南面 `(20,-74)/(16,-78)` 刀匪；山顶：`(0,-118)/(4,-120)` 枪手+弓手）；7 s 内破锣即 `cancelled`，之后不再刷。`strikeGong("stockade")` 同时开门（reason `gong`）。
- 侧路：东侧走廊 `x ≥ 29.5`、`z ∈ [-112,-76]`；满足 `siege` 开启、寨门未清、锣 `silent`、未惊动、人在走廊 → `stealth.hidden=true`，寨门守军跳过 AI（不追不看、原地不动），首次给一次 `sidepath` 提示。走到寨后落点 `(30.5,-101.5)` 半径 3.0 m 且仍未被发现 → 从里侧开门（reason `stealth`，门闩不破）。离开走廊进寨半径、打中守军（非致命）或锣响 → 惊动，潜行失效。
- 清寨后逃散：`siege` 下清寨时仍活着的守军（含已到场援兵）进入逃散——不还手、朝远离玩家方向跑（撞树石偏转），5 s 或离寨心超过 `radius+24` 后消失；`siege.flee = { fleeing, despawned }` 可观测。
- 重生/重开：未开寨门时 `respawn()` 复原门闩/寨门/寨门铜锣为静音/取消援兵/清逃散；`reset()` 全复原并重新生成锣手；读档时若 `stockade` 已清则门保持打开（`openReason: "cleared"`），不刷锣手。
- 静音可见：`siege` 下 60 m 内未破的锣有加性光柱 `gong-beam-<camp>` + 柔光晕 `gong-halo-<camp>`（`M.spark`，7.5 m 内收起免得贴脸糊屏；响锣/读条更急）；锣手头顶名牌用 `.enemy-tag.ringer`，`<u>` 写「守锣 / 敲锣 x.x / 锣破」；屏幕方位标 `#gong-edge`（`render.ts` 动态建，`style.css` 样式）在画面内浮在锣上方 62 px、画面外贴安全矩形边缘，朝向环旋转指向锣，状态 `silent / ringing / alerted`。
- WP4 余项：门板/门闩只在 `siege` 首次 `setGate(true)` 时懒建（每扇门 3 个合并网格：竖板/横档/铁带；门闩 2 个网格），开门 1.15 s 内两扇向内旋 1.85 rad，门闩 0.7 s 倒下后隐藏；门楼两侧「寨」字竖幅随清寨换「义」；望楼灯笼拆成独立网格 `summit-tower-lamp-paper` 并给 `tower-light` 打 `lamp` 标记，`siege` 下清寨后灯强度归 0、灯笼隐藏（默认关仍只按旧逻辑压暗到 12%）。
- UI/事件：新增 `gongChannel / gongDefused / gate / bar / reinforce / sidepath` 事件与 `bar` 伤害提示、`寨门已开（门闩断了/铜锣已破/侧路潜入/守军清光）`、援兵到场、侧路提示；`showBanner` 在 `siege` 下把寨门交战的说明改成「…锣手守在门楼下：破门闩、破锣，或走东侧小路。」；`__mountain.siege = { enabled, state }` 暴露只读快照。

**验证**：
- 逻辑：`node test/mountain/logic.mjs` **75/75**（原 65 + 新增 10：默认关旧行为、寨门/短栅翼碰撞与 4 轻/2 重破闩、3.2 s 读条与 7 s 内破锣取消援兵、援兵到场 2 人+7 人逃散 5 s 清空、侧路潜行不追不动+寨后开门、偷锣两箭杀锣手+射锣开门、山顶援兵取消+读档已开门、重生/重开复原、运行时开关与新事件音效、墙上弓手高处固定/潜行不反应/可被射落）。`tsc --noEmit` 0 错。
- 构建：`npm run build` 通过；`dist/mountain.html` raw **3,775,820 B**、gzip-6 **959,037 B**、SHA-256 `8f0d3be1ab1115cd5db5bca915f3270b58a9fa9043450ee1c2bc1358bc0a31a1`（记 `8f0d3be1ab11`）；距 1,048,576 B 封顶余量 **89,539 B**；相对 2.9 的 gzip 增量 **+5,419 B**（墙上弓手 PROBE 仅 +468 B）。
- 浏览器探针 `MOUNTAIN_HEADED=1 node scripts/mountain-siege.mjs http://127.0.0.1:5392`（2026-12-21T16:21:42Z–16:24:33Z；headed Chrome 159.0.0.0、1280×720、DPR 1；`env.sample` 24 帧/600.1 ms、世界时间 +0.583 s、档位 `low`（设备档 `low`）、渲染器 `Intel(R) UHD Graphics`、`visibility=visible`；负载 69%→100%；报告 `D:/opencode_temp/shots/mountain-siege-report.json`，含脚本路径、构建 SHA/raw/gzip、日期、环境/档位/渲染器/帧数/可见性、视口/DPR、种子、负载、阈值、截图 sha256）：**9 个 act 全过、零 pageerror**：
  - A 默认关：`flags.siege=false`、无锣手（寨门 3 人）、进圈即 `alerted`、无门板/门闩节点、方位标隐藏、光柱禁用、寨门不挡人。
  - B `?flags=siege` 偷锣线：走廊 `hidden=true`、寨门 5 人编组（枪手/刀匪/弓手/锣手/墙上弓手）、锣手名牌「锣手/守锣」、方位标 silent、光柱/光晕开、门板/门闩节点各就位；真实换弓两箭杀锣手（`engaged=null`、`gong=silent`、`toast` 含「锣手已倒」）；再射一箭落锣 → `gate.open=true / reason=gong`、`stockade.cleared=true`、路引 `stockade`、方位标隐藏、光柱/铜锣网格隐藏、门楼竖幅 `banner-stockade-gate-cleared ×2`、据点旗 `banner-cleared-camp`、火苗网格禁用、残敌逃散；门板 `leftRotY=1.85 / rightRotY=-1.85`、门闩禁用；4 名残敌（含墙上弓手）逃散 5 s 后全部 `despawned`、存活 0；山海图打开。
  - C `?wp3=1` 强攻线：进圈读条 → `alerted` + 援兵 `pending` → 7 s 内真实射落铜锣 → 门开 `reason=gong`、通关、援兵 `cancelled`、无援兵实体。
  - G 强攻视觉：读条帧 `#gong-edge.ringing` + 名牌「敲锣 x.x」；响锣帧 `.alerted` + toast。
  - D1 `?wp4=1` 门闩线：寨门关时 `blockedAt(18,-85.8,0.42)=true`、玩家在门外停住、门板 0 rad、门闩可见、方位标 ringing、名牌「敲锣 x.x」；真实四刀后 `gate.hp=0 / barBroken=true / reason=bar`、通关、路引、援兵未到场或取消、5 人逃散 5 s 后 `despawned=5`；门板全开、门闩禁用。
  - F 关门外观机位：`siege-gate-closed.png`（整门 + 门闩 + 锣手标记 + 方位标 + 新横幅说明）。
  - D2 援兵到场：`alerted` 后 7 s 到场 2 名刀匪（`arrived=2`、存活 7、toast「援兵到了」）→ 射落铜锣 → 门开、7 人逃散、5 s 后 `despawned=7`、存活 0。
  - E WP4 望楼灯：清寨前 `tower-light=0.58`、灯笼网格启用、火苗启用；置 `summit.cleared=true` 后 `tower-light=0`、灯笼禁用、`banner-summit-cleared-gate ×2`、火苗禁用；同机位截图 `siege-summit-lamp-on/off.png`。
   - H 墙上弓手 PROBE：走廊里 `hidden=true`、弓手 0 箭且位置不动；正面进入射界后从 `(16.55,108.02,-86.15)`（地面 103.97）放冷箭，名牌「墙上弓手 / 墙上」、站位不动；真实换弓三箭射落（`hp 60→0`、`alive=false`），同时 C/B 强攻与偷锣路由仍通过（kill criteria ①②未触发）。隔离手段：其它寨门守军挪远但仍存活，避免自动清寨。
  - 截图（sha256 前 12）：`siege-corridor.png` `4a2b76eeec03`、`siege-gate-open.png` `bd10ad521350`、`siege-map-open.png` `a0bfe2f83b8c`、`siege-front-channel.png` `c40add2d0b7c`、`siege-alerted.png` `81ff62b3edb7`、`siege-gate-closed.png` `88483f4fc48d`、`siege-summit-lamp-on.png` `54f4fd0f21f6`、`siege-summit-lamp-off.png` `3a8a7f997cbd`、`siege-wall-archer.png` `1e9fd8797f28`、`siege-wall-archer-down.png` `333ee06b891c`。
- 默认关回归（headed，构建 `8f0d3be1ab11`）：`mountain-gong.mjs` ok、`mountain-clear.mjs` ok、`mountain-check.mjs` 通过（16 人/259 网格基线，无墙上弓手）、`mountain-outpost.mjs` pass、`mountain-cg.mjs` 9 机位 pass、`mountain-character.mjs` verdict ok（glb 801,912 B / buildGzip 959,037 B）；`MOUNTAIN_HEADED=1 node scripts/mountain-campaign.mjs 4 600 http://127.0.0.1:5392`（日志 `D:/opencode_temp/reg-campaign3.log`，退出码 0）六据点依次全清：foothill 0 死、pine-ambush 1 死、creek-ford/cliff-pass/stockade 0 死、summit 2 死，共 3 死，终点 `(-2.7,-157.3,137.0)` 在聚义厅前台阶下，`errors []`——默认关未开 `siege`，基线未回退。同一脚本此前两轮在宿主 100% 负载下卡在断崖隘口（各 4 死、`errors []`），按 v3 停止规则记为受污染读数，不作失败轮；第三轮负载回落后的有效整轮通过。墙上弓手 PROBE 落地后再跑 `MOUNTAIN_HEADED=1 node scripts/mountain-campaign.mjs 4 600 http://127.0.0.1:5392`（构建 `8f0d3be1ab11`，日志 `D:/opencode_temp/posted-reg-campaign.log`，退出码 0）六据点全清、仅松林 1 死、终点 `(-3.4,-157.6,137.1)`、`errors []`——默认关（无墙上弓手）基线再次确认未回退。

**边界/未做**：
- WP3/WP4 的真人试玩门未做：3 名新玩家中 ≥2 人能说出清寨后多了什么、强攻/偷锣两条路线真人手感与难度、侧路提示是否足够显眼；墙上弓手的 PROBE kill criteria ③（≥2 人能说出它与普通弓手不同）同样待真人判。
- 探针为让确定性状态机在慢机子上跑完，C/D1/D2/E 临时调高玩家气血（见各 act 读数）；键鼠输入与状态判定是真实的，但读数不用于声称难度/手感。
- 低负载性能轮（四场景+冷启动）、iOS 真机、10 分钟首局/冷启动 ≤2 s 仍未做；本轮只记录 gzip 增量 +4,951 B 与功能/回归证据。
- **据点差异化**（v3 §7.3 的松林绊索/树冠遮蔽/弓手换位、溪谷窄桥/落水、断崖踢落）本轮未新增机制：只有既有地形高差、敌人编组与寨门锣/侧路/门闩；`story.ts` 的绊索文案是叙事不是碰撞机关。「弓手上墙站岗」也未做，望楼是地标与锣位。
- 守军被关在寨门内（两翼短栅挡人）后会局部绕行尝试从翼端绕出，可能被 `giveUp` 逻辑放弃；没有为寨门做专门寻路。
- 默认关也受 `stepArrows` 修复影响：敌方箭不再射落铜锣（旧探针未依赖此错误行为）。

### 2.11 玩法 Wave 1：T1 读枪·滑步 + L2 死亡余韵复盘（`tempo` / `learning`，默认关，2026-12-22）

方案与精确规格：`docs/v2/mountain-fun-plan.md` v3.1 §12（含 §12.5 覆盖），二轮/终审记录见 §10.2。**Wave 1 只加两个 flag，默认关零行为**：`features.ts` 扩为 `{ secrets, enemies, weather, siege, tempo, learning }`（`?tempo=1`、`?lessons=1`、`?flags=all` 或运行时 `window.__mountain.flags.set(name, on)`）；`tempo` 关时敌人不进入滑步、不显示滑步牌、不消费随机；`learning` 关时不发 `deathLesson`、死亡短句/余韵容器为空且隐藏、`#lessons-toggle` 隐藏。

**T1 读枪·滑步（`tempo`）**：
- 数据：`Fighter` 新增 `attackSeq / slipSeen / slipSeq / slipStartX / slipStartZ / slipMoved / slipT / slipDir / slipDirX / slipDirZ / slipExposed / slipReady`；`startAttack` 仅在真正进入 windup 时 `attackSeq++` 并清 `slipReady`；`CombatEvent` 增 `{kind:"sidestep", fighter, dir, attackSeq}`（`soundForWorldEvent` 显式断言 `null`）。
- 资格与空间：`slipReadiness(f, player, fighters, world, reserved)` 纯函数——`phase==="idle"`、无硬直/冷却、非滑步/露出、非 `posted/bow/training/gong-ringer`，且斜后侧落脚向量 `normalize(left*dir*0.88 + away*0.47)*1.9 m` 的 0.25/0.5/1.0 三点都界内、可走、不在水、坡度 ≤0.35、`!blockedAt(x,z,0.42)`、高差（中点 ≤0.35 / 落点 ≤0.45）、0.75 m 内无其他存活战斗者或预留点。单侧空强制该侧，双侧空 `hashSeed(f.id,"slip",attackSeq)&1 ? +1 : -1`（不碰 `rngState`）；`world.update` 敌人循环按 `enemies` 顺序规划并预留中点/落点，仅对即将走 `updateAI` 的存活近战敌人，`!state.died && player.hp>0`。
- 触发与状态机：玩家持枪、`phase==="windup"`、敌人在前方 `angleGap<=0.9 rad` 且水平距离 `0.9–3.6 m`，同一次起手只评估一次；触发即 `slipSeq=attackSeq`、`slipT=0.30`、首帧 `body.vx/vz = dir*6.8` 并推 `sidestep`。`updateAI` 最前部（`dead/team` 早退之后、`giveUp/无进展/脱战/弓手` 之前）滑步分支直接 `stepBody(...sprint:true)` 不走 `walkFighter`、`slipMoved` 取相对起点实际位移、`turnTo` 面向玩家；18 tick 后 `slipT=0`、`slipExposed=0.30`，露出期不能起手/不能准备/原地 `return`；`else` 每帧刷新 `slipReady`（`tempo` 关恒 false）。
- 落空：`resolveMelee` 在初始跳过之后、`hits++` 之前判 `target.slipSeq > 0 && target.slipSeq === attacker.attackSeq && target.slipMoved >= 1.2` 才跳过该目标，不污染多目标衰减、不影响处决与哨兵测试。剑/鞭/弓不触发；切换兵器取消起手（0.2 s 冷却）时敌人仍完成滑步并露出，露出结束后可恢复起手；不锁 `aimYaw`；运行时 `setTempoEnabled(false)` 清 `slipT/slipExposed/slipReady/slipSeq/slipSeen/slipMoved`（保留 `attackSeq`）。
- 可读前兆：① `pose()` 在 `slipReady || slipT>0` 时平滑上身前倾 0.12 rad、右手兵器压低 0.45 rad（不影响判定）；② 名牌新增独立 `<s class="slip-word">`（11.5 px 蓝白描边药丸、`:empty{display:none}`、不占 `<u>` 状态字），仅 `tempo` 开且（滑步中或 `slipReady && 玩家持枪 && 距离 ≤16 m`）显示「滑步」；③ 真实位移。
- 战斗主体字段/事件通过 `__mountain.enemies.roster` 暴露只读读数（`weapon/cooldown/attackSeq/slipReady/slipT/slipSeq/slipMoved/slipExposed`），不新增 toast/战场指令文案。

**L2 死亡余韵复盘（`learning`）**：
- 致命证据：`world.update` 在玩家移动/战斗/箭矢全部结算后、`died` 前，仅在玩家 hp 首次 `>0→≤0` 时按 `combat` 事件顺序累计伤害找跨越 0 的那一条（`hit`/`arrowHit`/`block`）；`block` 致死 → `blocked`（`diagnoseDeath` 返回 null）；`hit` 新增 `fromBack?: true`（仅未格挡 `hit`、`angleGap(atan2(-dx,-dz), target.yaw) > 2.2` 真后锥写）；`block` 事件带 `damage`；本帧 `landed` 扣血到 0 → `{kind:"fall"}`；死亡保持期不覆盖、`respawn/reset` 清空。
- 判定表/文案唯一来源 `lessons.ts`：优先级 `red(unblockable) > arrow > back(真后锥) > fall > reinforce(仅 fatal.kind==="melee" 且 attacker 匹配 /-rein-\d+$/) > null`；五组冻结文案（短句 4–6 字；完整句禁 `/你|下次|又|应该|必须|记得/`）逐字测试。
- 载体：`#death` 内 `#death-lesson`（空且 `:empty` 隐藏）显示短句；`respawn` 后 **2600 ms** 在独立 `#afterthought`（`aria-live="polite"`）显示完整句 **5500 ms**（错开 2.4 s 重生 toast，不占 `#toast`）；`died/respawn/`开图/结局/切 flag/关开关清 timer 与文本；同 id 连续第 1/2 次显示完整句、第 3 次起只留死亡页短句（仅会话内存，不记死亡次数、不写 `learned`）。`#lessons-toggle` 仅 `flags.learning` 开时可见，偏好 `localStorage["yicun.mountain.lessons"]` 默认开（`!=="0"`），`reset` 不清偏好。
- 事件可观测：`__mountain.events` 暴露最近 120 条事件 `{all, clear}`（含 `sidestep`/`deathLesson`）；`__mountain.lessons = {enabled, toggleVisible, shortText, afterthoughtText, afterthoughtShown}` 只读快照；`deathLesson` 载荷只发 `{kind:"deathLesson", lessonId}`。

**验证**：
- 逻辑：`node test/mountain/logic.mjs` **88/88**（原 75 + 新增 13：1a flag 骨架 1；1b 死亡余韵判定/冻结文案/真后锥/block 伤害/world 锁存/默认关/格挡致死 3组；1c+1d 读枪滑步准备态空间门槛与预留、resolveMelee 实际位移、枪起手滑步落空/无路/非枪、方向复现/露期/运行时清状态、首帧初速/rng 不消费/弓/切兵器诱滑/aimYaw、多敌顺序预留、威胁距离带 1.5/2.5/3.0 m、真实地形边界无侧后路必中、坠落与同帧两刀累计归属）。`tsc --noEmit` 0 错。
- 基线/构建：`mountain-baseline-guard.mjs` 5 项全 true（`trajectoryHash/rosterHash/savedKeys/savedHash/migratedHash`）；1a 用 `--update-schema` 只更新 `savedKeys/savedHash/migratedHash`，1b/1c/1d 未再改 fixture；`buildDrift` 只报告构建读数变化。`npm run build` 通过：`dist/mountain.html` raw **3,784,749 B**、gzip-6 **962,813 B**（比 959,037 基线 +3,776 B，距 1,048,576 封顶余 **85,763 B**）、SHA-256 `32f06e340b90dbfdc5b94c8f23a64a919865fca8751a26b9cf866c7582ab0aa4`（`32f06e340b90`）；`mountain-build-guard.mjs http://127.0.0.1:5392` 返回 `ok:true`、磁盘/HTTP sha 一致。
- 玩法探针 `MOUNTAIN_HEADED=1 node scripts/mountain-flow.mjs http://127.0.0.1:5392`（2026-12-21T18:02:18Z–18:03:21Z；headed Chrome 159、1280×720、DPR 1；`env.sample` 26 帧/604.7 ms、世界时间 +0.617 s、档位 `low`/设备档 `low`、渲染器 `Intel(R) UHD Graphics`、`visibility=visible`；负载 37%→33%；报告 `D:/opencode_temp/shots/mountain-flow-report.json` 含 disk/http sha、raw/gzip、负载、视口、截图 sha256）：**5 个 act 全过、零 pageerror/console error**：
  - A 默认关：`flags.tempo/learning=false`、`tempoEnabled/learningEnabled=false`、`#lessons-toggle` 隐藏、所有 `.slip-word` 文本空、`#death-lesson/#afterthought` 空且不可见、事件无 `sidestep/deathLesson`、同一位置持枪命中（foeHp 100→48）。
  - B `?tempo=1`：真实持枪起手前，foe 在 (0,180)、玩家 (0,182)，`.enemy-tag s.slip-word` 显示「滑步」、`font-size=11.5px` 可见、`slipReady=true`；真实起手 → `sidestep{fighter:"foothill-0",dir:-1,attackSeq:1}`、扫到中途位移 1.782 m（最终 `slipMoved=2.004 m`）、本次 `swing` 无 `hit`、foeHp 保持 100；运行时 `flags.set("tempo",false)` 后同一目标再刺一枪必中（foeHp 100→48，无 sidestep），再开回 `tempo` 敌人数组引用/顺序/id 全部不变（不重填）。
  - C `?flags=tempo`：剑起手无 `sidestep`、`slipSeq=0`、命中掉血（foeHp 100→74）。
  - D `?lessons=1`：固定夹具（玩家 (0,182) 朝 +z 背对、敌人 (0,180.8) 从背后起手、玩家 hp=1）真实致死 → `deathLesson{lessonId:"back"}` 先于 `died`，`#death` 显示、`#death-lesson` 文本「背后受敌」可见且 `#afterthought` 为空；`respawn` 后 **+2625 ms** `#afterthought` 显示「这一刀来自背后。」（`visibility=visible`、`opacity≈0.96`、`#toast` 仍为「回到最近的检查点」），**respawn+8137 ms** 隐藏且清空（要求 8.2 s 后隐藏）；开始页 `#lessons-toggle` 可见（「复盘提示：开」），关闭后写 `yicun.mountain.lessons="0"`；再次死亡 `deathLesson` 仍发出但短句/余韵均不显示；刷新后开关偏好保持关且 `flags.learning=true`。
  - E `?lessons=1`：同因连续 3 次死亡——第 1/2 次余韵完整句显示，第 3 次死亡页仍显示「背后受敌」但回检查点 +3.4 s 后 `#afterthought` 为空且不显示；第 1 次余韵显示中 `flags.set("learning", false)` 立即清空/隐藏文本与 timer、隐藏 toggle、敌人数组不重填，`flags.set("learning", true)` 恢复 `world.learningEnabled` 与 toggle 可见。
  - 截图 sha256 前 12：`flow-slip-ready.png` `e66ebb378128`、`flow-slip-moved.png` `78a8942b8270`、`flow-death.png` `8958fff734a8`、`flow-afterthought.png` `7227ae752abd`。
- 默认关回归（headed，构建 `32f06e340b90`，日志在 `D:/opencode_temp/shots/reg-*.log`）：`mountain-siege.mjs` **9/9 act**（默认关 / 偷锣 / 强攻 / 强攻视觉 / 门闩 / 关门机位 / 援兵 / 望楼灯 / 墙上弓手）全过；`mountain-check.mjs` 通过（移动 9.28 m / 2.75 模拟秒 / 画面方差 13.18 / 零报错）；`mountain-gong.mjs` 通过（响锣→破锣→过门清寨，仍有 3 名敌人存活）；`mountain-clear.mjs`、`mountain-outpost.mjs`、`mountain-cg.mjs`（9 机位 pass、方差 21.05–42.81、glError=0）、`mountain-character.mjs`（6 机位 + 4 兵器 ok、buildGzip 962,813）、`mountain-moves.mjs`（四兵器 16 招 + 行走 8.172 m）、`mountain-training.mjs`、`mountain-save.mjs`、`mountain-feedback.mjs` 全部通过、零 pageerror。`mountain-enemies.mjs`：28/30 通过（日志 `reg-mountain-enemies-3.log`；旧构建对照 `pre-enemies.log`）；`swiftCombo` 经探针等待完整 2→1→0 连招后通过（阈值未改）；余下 `baselineMeshes=false`（实际默认关 356 网格 vs WP6 时代旧阈值 259）与 `buildWithinWp6Budget=false`（当前比 WP6 前构建 +109,883 B vs 旧阈值 15 KB）均已在 `41f2973` 旧构建（默认关 sha `8f0d3be1ab11`）复现为同一失败，属 WP6 后遗留的过期阈值，非 Wave 1 引入。
- 默认关全山：`MOUNTAIN_HEADED=1 node scripts/mountain-campaign.mjs 4 600 http://127.0.0.1:5392`（日志 `D:/opencode_temp/shots/reg-campaign.log`，退出码 0，02:15:14–02:23:45 约 8.5 分钟）六据点依次全清：foothill 0 死、pine-ambush 1 死、creek-ford 0 死、cliff-pass 1 死、stockade 0 死、summit 0 死，共 2 死；终点 `(-2.8,-157.5,137.0)` 在聚义厅前台阶下，`errors []`。跑后宿主负载 24%（未逐秒采样；整轮不到 9 分钟、无超时/重试，记有效轮）。默认关未开 `tempo/learning`，基线未回退。

**边界/未做**：
- 真人试玩门未做（Wave 1 的 3 名新玩家复述与手感、是否愿意再来一轮）；低负载四场景+冷启动性能整轮、iOS Safari 真机、10 分钟首局/冷启动 ≤2 s 仍未做。
- 探针 D 为了在 0.9 s 死亡保持期内稳定读到短句，使用固定摆位夹具并直接让敌人起手（不是正常战斗 AI 逼近）；键鼠/事件/时间窗真实，但不用于声称难度或手感；红刀/箭/坠落/援兵等句由 `lessons.ts` 逻辑夹具覆盖。
- `mountain-enemies` 的两项过期阈值（默认网格数、WP6 gzip 预算）未在本轮改阈值；预算门仍以封顶 1,048,576 B 与 Wave 1 gzip 增量 ≤8 kB 为准。
- Wave 2「巡山网 P1 + 寨志 L1」未开工：按方案须等 Wave 1 验收 + 3 人试玩门后决定；`learned` 字段仍为空（Wave 1 不写入任何 id）。

### 2.12 玩法 T2 坡地失衡（`slope`，默认关，2026-12-22；Wave 3 项提前落地）

方案与精确规格：`docs/v2/mountain-fun-plan.md` §3.3 T2 行、§12.6、§10.2 施工记录；实测报告 `docs/v2/mountain-t2-slope-survey.json`（脚本 `scripts/mountain-slope-survey.mjs`）。用户决定跳过 Wave 2/3 人试玩门先做武器线 T2；Wave 2 仍待试玩门，T2 只加 `slope` flag，默认关零行为（`?slope=1`、`?flags=all|slope` 或 `flags.set("slope", on)`）。

**阈值定稿（先量后定）**：0.42 rad 起、0.68 rad 封顶、线性收窄到 ×0.62；采样攻击者脚底 `slopeAt`。实测可走非水点 `>0.42 / >0.68`：foothill 0/0、pine-ambush 0.390/0.013、creek-ford 0.652/0.265、cliff-pass 0.895/0.731、stockade 0.847/0.616、summit 0.374/0.106；全图 22.3%/7.2%（max 0.803）；主路 `pathSamples` 仅 0.3% >0.42（max 0.424）。结论：山脚与主路基本不进入衰减，断崖隘口/寨门是强效果区；阈值保留。

**实现**：
- `combat.ts`：`SLOPE_START=0.42`、`SLOPE_FULL=0.68`、`SLOPE_CONE_MIN=0.62`、纯函数 `spearSlopeScale(slopeRad)`（≤0.42→1，0.42–0.68 线性，≥0.68→0.62，NaN→1）；`CombatWorld.slope?: boolean`；`resolveMelee` 只在 `world.slope && spec.kind === "thrust"` 时把 `spec.halfAngle` 乘 `spearSlopeScale(slopeAt(ax,az))`，**保留 `+0.1` 容差**（平地有效 0.45 rad 不变；封顶有效 0.35×0.62+0.1 = 0.317 rad；收窄生效区间为偏角 0.317–0.45 rad ≈ 18.2°–25.8°）。只缩半角，不改射程/伤害/冷却/多目标衰减；剑/鞭（sweep）/弓（shot）不受影响；敌我枪手同一 `resolveMelee` → 对称；`tryExecute` 仍为 `spec.halfAngle + 0.25` = 0.60 rad，不缩放；默认关不调 `slopeAt`。
- `features.ts`：`FeatureName` 加 `"slope"`，URL/`flags=all` 解析与 `setFlag` 同步；`world.ts`：`createWorld` 第 7 参 `slopeEnabled = flags.slope`、`World.slopeEnabled`、`setSlopeEnabled(on)` 只改同一 world 的 `state.slopeEnabled` 与 `terrain.slope`，不重填敌人、不消费 rng；`main.ts` boot 与 `flags.set` 同步。
- HUD：`weaponSlots()` 只在枪槽加独立 `<s class="slope-mark" hidden>坡</s>`（不占 `kbd`/名称/`<u>`）；`syncSlopeMark()` 仅在 `world.slopeEnabled && weapon === "spear" && slopeAt(player) > 0.42` 时去掉 `hidden`，在 `syncWeaponSlots()` 与每帧 `updateHud()` 调用；`style.css` 琥珀色 10.5 px 药丸 + `[hidden]{display:none}`。不给敌人挂「坡」、不写「站低处」/战场指令。AI 枪手起手逻辑未改：陡坡上仍会起手，结算时扇面收窄 → 「坡上空挥」是敌人枪手在陡坡的弱点，不是无预告落空（玩家侧有枪槽「坡」预告）。

**验证**：
- 逻辑 `node test/mountain/logic.mjs` **91/91**（原 88 + 新增 3：`spearSlopeScale` 边界/线性/封顶/NaN/单调；`resolveMelee` 阈值/区间/线性点/非 thrust 不受影响/缺省与 false 零变化/敌我对称/`stepFighter` 真实路径/`tryExecute` 不吃衰减；`createWorld` 默认关与开/真实地形 flat `(0,196)` vs steep `(-38,-42)`/运行时切换不动敌人与 rng）；`tsc --noEmit` 0 错。
- 构建：`dist/mountain.html` raw **3,785,790 B**、gzip-6 **963,128 B**（比基线 959,037 增 **+4,091 B**，余 **85,448 B**），SHA-256 `dc475f9b4af09dbbe088f8165e8a4b359f8b6cfd1e4917ea64e8f4dcd44f4ebc`（`dc475f9b4af0`）；`mountain-build-guard.mjs` `ok:true`、HTTP == 磁盘；`mountain-baseline-guard.mjs` 5 项全 true（默认关哈希未动）。
- 新探针 `MOUNTAIN_HEADED=1 node scripts/mountain-slope.mjs http://127.0.0.1:5392`（2026-12-22T03:58:20Z–04:02:44Z；headed Chrome、1280×720、DPR 1；负载启动 34% → 结束 100%；报告 `D:/opencode_temp/shots/mountain-slope-report.json`；截图 `slope-hud-steep.png` / `slope-hud-flat.png` / `slope-steep-miss.png`）：**4/4 act 全过、零 pageerror/console error**：
  - A 默认关：`flags.slope=false`、`world.slopeEnabled=false`、`world.slope=false`；枪槽「坡」节点存在但 `hidden` 且 `display:none`；真实陡坡 `(-38,-42)`（slope 0.7527）偏角 0.44 刺击命中（foe hp 100→33），HUD 仍隐藏。
  - B `?slope=1` HUD（真实键鼠 `2` 切枪）：陡坡 `(-38,-42)` 0.7527 显示「坡」；中坡 `(-1,-120)` 0.5404 仍显示；平地 `(0,196)` 0.0146 隐藏；回陡坡切剑隐藏、切回枪恢复；仅枪槽 1 个独立节点（`kbd=2`、文本「枪坡」）、10.5 px、可见；敌名牌无「坡」、页面无「站低处」。
  - C `?slope=1` 真实挥击：陡坡偏角 0.44（2.4 m）空挥（swing=true、无 hit、foe hp 100、HUD「坡」可见）→ `flags.set("slope", false)` 同一刀命中（100→51，HUD 隐藏，敌人数组引用/顺序/数量不变）→ `flags.set("slope", true)` 再空挥（100）→ 陡坡偏角 0.30 命中（100→50）→ 平地偏角 0.44 命中（100→48、HUD 隐藏）。
  - D `?slope=1` 非刺击：陡坡剑偏 0.88（1.2 m）命中（100→75）、鞭偏 1.45（2.2 m）命中（100→76），两者 HUD「坡」均隐藏（不持枪）。
  - 截图 sha256 前 12：`slope-hud-steep.png` `c4037f1ccd04`（740,650 B）、`slope-hud-flat.png` `d55c61b0b717`（481,142 B）、`slope-steep-miss.png` `cdef85f82bbe`（802,598 B）。
- 默认关回归（headed，构建 `dc475f9b4af0`，日志 `D:/opencode_temp/shots/t2-reg-*.log`）：`mountain-flow` **5/5**（结束时负载 88%）；`mountain-siege` **9/9**（负载 45%；曾于 99% 负载下在 `flee.despawned===4` 等待处超时，负载回落后通过）；`mountain-check`、`mountain-gong`、`mountain-clear`、`mountain-outpost`、`mountain-cg`、`mountain-character`（glb 801,912 B / buildGzip 963,128）、`mountain-training`、`mountain-save`、`mountain-feedback` 通过；`mountain-moves` 四兵器 16 招 + 行走（9.571 m）通过（100% 负载下剑连招出现过 `0>3>0>1` 输入时序抖动，负载回落后复跑 `0>1>2>3` 全过，脚本/阈值未改）。
- 默认关全山 `MOUNTAIN_HEADED=1 node scripts/mountain-campaign.mjs 4 600 http://127.0.0.1:5392`（2026-12-27 晚，构建 `dc475f9b4af0`）：
  - 受污染轮（`D:/opencode_temp/shots/t2-reg-campaign.log`，宿主采样 100% 负载、`msmpeng` 占 30–40% 单核）：foothill 0 死清、pine-ambush 2 死清、creek-ford 4 死 `FAILED`（`died#1..#4`），共 6 死，终点 `24,84`，`errors []`。与历史 100% 负载下卡断崖各 4 死、零报错同型，只记受污染读数。
  - 有效轮（`D:/opencode_temp/shots/t2-reg-campaign-2.log`）：**exit 0、六据点全清、共 1 死**——foothill 0 死清（hp 90）、pine-ambush 0 死清（hp 67）、creek-ford 0 死清（hp 89）、cliff-pass 0 死清（hp 40）、stockade 1 死清（`died#1 at 26.9,-82.2`）、summit 0 死清（hp 72）；终点 `-3.2,-157.7,137.1`，`missing=-`，`errors []`。说明：脚本无内建负载/时间戳采样，该轮未附起止负载读数；首轮（100% 负载）失败后原脚本原参数直接复跑通过，判为负载污染而非 T2 回归（默认关下 `world.slope` 恒 false、`slopeScale=1`）。

**边界/未做**：
- T2 的真人可读性（3 名玩家能否在陡坡空挥后说出「坡上枪偏了」）未做；本轮只给逻辑/探针/构建证据。
- 坡地只改枪的扇面半角，没有给枪加射程/伤害/冷却补偿；是否足够「一器一动词」的武器差异化仍要等试玩判断。
- 探针为确定性功能证据：`stageAt` 用固定地形夹具摆位（不改数值/规则），不能用于声称难度或手感。

### 2.13 完整版默认体验 + v2 战斗重制（2026-12-27，默认开；`?classic=1` 旧基线）

- **开关**：裸 URL = `full=true` 且 secrets/enemies/weather/siege/tempo/learning/slope 全开；`?classic=1` 全关（旧基线逐字节兼容）；其它显式参数从全关逐项解析、`full=false`。`window.__mountain.flags.set("full", on)` 同步 `world.setFullEnabled(on)`（导演名额/间隔、敌人伤害系数、`terrain.v2` 与 v2 临时状态；同一 world 对象、不消耗 rng）。
- **四兵器独有动词**：剑弹反开 2.2 s 反击窗（×1.6、破绽 +25）+ 举守拨箭（完美窗口箭折返 24 伤）；枪重刺破盾 ×1.3、击退 0.9 m、破绽 +20；鞭重扫/趁起手轻扫缴械非首领近战 3.2 s（名牌「缴械」+ AI 后撤）；弓箭打断起手（轻 0.45 s/破绽 +20，长按重箭 ×1.55、0.7 s/破绽 +30）。玩家 v2 受击 0.22 s 硬直（快刀 0.34 s）并断招（轻松模式保留旧霸体）；敌人收招 0.65/0.95/0.85 s、导演 3 人/0.45 s、杂兵/首领伤害系数 0.42/0.5。
- **发现性**：四兵器首次在平静时刻各弹一次新提示（不碰旧中文文案）；新增 `.riposte`/`.interrupt`/`.disarm` 飘字色、`.enemy-tag.disarmed u`「缴械」、`disarm` 音效。
- **验收**：`logic.mjs` **99/99**（新增 8 组 v2 断言）、`tsc --noEmit` 0 错、`mountain-baseline-guard` 5/5、`mountain-build-guard` HTTP==磁盘；`scripts/mountain-full.mjs` **4/4 act 全过**（`D:/opencode_temp/shots/mountain-full-report.json`，截图 `full-default-start.png` / `full-riposte-hit.png` / `full-disarm.png`）。构建 raw 3,792,376 B / gzip-6 965,949 B / SHA `ee04dfd4c6bd…`；旧探针全部改走 `?classic=1` 保持旧基线语义。详见 [mountain-fun-plan.md](mountain-fun-plan.md) §12.7。

### 2.14 视觉切片：引导风草浪 / 山岚云海 / 岸线泡沫（2026-12-28）

- `environment.ts`：注入 default 顶点着色器的 `uWindTime`/`uWindStrength`，仅草/花材质在 `onBindObservable` 开风（西南→东北同向草浪，卡高平方衰减）；草卡尺寸 0.72×0.52→0.92×0.72、取样 4.0/0.30→3.4/0.42；远山环 168→320 段、四频脊线+宽缓积雪、新增 `mist-0/1` 两层三行淡出雾带；湖面/泡沫步长 1.6→1.2 m、泡沫双侧淡出、浅/深水色与水法线强度微调（`materials.ts` 2.0→2.4）。不改高度场、人物模型、既有材质名与文案。
- 验收：`scripts/mountain-visual.mjs` 4 截图零报错（`visual-foothill-a/b.png` 双时刻、`visual-lake.png`、`visual-summit.png`；`VISUAL_TIER=high` 复核高密度草浪）；`mountain-full.mjs` 4/4、`mountain-check`、`logic.mjs` 99/99、基线 5/5、HTTP==磁盘；构建 gzip-6 968,761 B / SHA `74230f184985…`。`mountain-perf.mjs` 为 100% 负载污染轮，不作性能结论；`mountain-enemies.mjs` 仅两项既有过期阈值仍红。详见 [mountain-fun-plan.md](mountain-fun-plan.md) §12.8。

## 已知限制

- 敌人只有局部绕行、没有全局寻路；绕不过去的长断崖还是会放弃追击（追出据点就回头）。
- 一次攀爬在 46° 以上陡坡只能上约 4.6 m（体力 100、消耗 16/s），掉下崖必须沿山路绕回。
- 没有音乐/环境声，没有任务与对话；据点清除有横幅、锣声与 HUD 文本。**2026-12-27 起裸 URL 默认完整版**（隐藏点/神龛、盾匪/快刀手、寨门锣、读枪、坡地、天气、复盘与 v2 战斗全开）；旧基线（16 人原编组、259 网格、v1 战斗）改由 `?classic=1` 或 `?wpN=1` 显式参数打开，用于回归探针。
- WP6 的「盾匪教换解法、快刀手教弹反/翻滚」目前由逻辑矩阵与浏览器探针验证，**3 名新玩家 ≥2 人能复述的试玩门仍未做**；导演环位只用于走位，画面不画可视圆环；WP6 预算轮采样负载 56–100%，按停止规则只记受污染读数，性能门待低负载复测。
- 寨门（WP3 完整 + WP4 余项）默认关，需 `?flags=siege` / `?wp3=1` / `?wp4=1` 或 `flags.set("siege", true)`；开时寨门据点 5 人（含锣手与墙上弓手）、门洞+两翼短栅挡人、门闩 80 耐久、锣手 3.2 s 读条、援兵 7 s 到场 2 人、侧路走廊潜行、清寨残敌 5 s 内逃散、望楼灯单独熄灭。真人试玩（3 人里 2 人能说出清寨变化/强攻与偷锣手感）未做；`mountain-siege.mjs` 为跑完确定性状态机在部分 act 临时调高玩家气血，只作功能/视觉证据。
- 天气（WP7）默认关，需 `?wp7=1` 或 `flags.set("weather", true)`；只改视觉，不改弓手视野/体力/巡逻；按区域与海拔切换，无昼夜循环；雪是程序化薄实例球，不是粒子/贴图资产；松林 fps 轮的开关侧负载 84%，严格低负载复测待补（同轮 60/60、draw +0）。
- WP8 字体只覆盖 32 个标题/匾额用字，正文与长文本仍走系统宋体；配乐是程序化短循环，不是完整配乐；转场是 CSS 墨迹；10 分钟首局/3 名新玩家试玩与冷启动 ≤2 s 仍未做。
- 行者建模仍是程序化几何模型：手部有掌骨/指节棱与三节收握但仍是分段圆柱团握、没有雕刻级手指或布料模拟；四兵器均由 `scripts/build-arms-offline.py` 重建为 48 部件 GLB 并从 `arms.glb` 挂接（`weapon-*.png` 特写）；`art/preview/` 三张仍是首轮图，最新六机位看 `char-*.png`。
- 性能按四场景各 30 s 采样过（0.1 记录），但共享开发机负载波动 12–100%；97% 负载时 `camp-melee` 会回落到 p95 33.2 ms。Android Chrome 真机已测（0.3），iOS Safari 真机未测。
- 树、岩石、灌木、草丛不投射阴影（只接收建筑/人物阴影），以免阴影通道被 thin instance 拖垮；湖面是单层平面 + 法线流动，没有真实反射与折射；远山是无雾的三层环形剪影，不是真几何。
- 存档只写 `localStorage`（`yicun.mountain.save.v3`，旧 `v2` 键只读回退），不涉及后端与回放契约。
- 望楼不能爬上去，只是地标；匪首和普通敌人在同一套走路/战斗 AI 里，只是更大更能打。
- 寨墙/木栅现在挡移动、近战与箭矢（门洞、内门与聚义厅北口放行）；局部绕行仍有上限，长崖绕不过去时敌人会放弃追击。
- 派生招式只装在山地渲染器里；驿站模式仍用原素材的 8 段动画，四兵器多招不跨模式共享。弓在战斗层没有 `active` 帧（`windup` 结束直接进入 `recover` 并放箭），验收截图取的是放箭瞬间。
- 山海图是 2D 静态底图（启动时生成一次），不显示敌人朝向，也不随清剿改底图；标记每帧重绘。
- 玩法 Wave 1（`tempo` 读枪·滑步 / `learning` 死亡余韵复盘）默认关，需 `?tempo=1` / `?lessons=1` 或 `flags.set("tempo"|"learning", true)` 打开；T2 坡地失衡（`slope`）同样默认关，需 `?slope=1` / `?flags=all|slope` 或 `flags.set("slope", true)`，只缩枪在陡坡（>0.42 rad）的扇面半角（封顶 ×0.62、保留 +0.1 容差）、给枪槽挂「坡」小标，不改射程/伤害/冷却，也不改敌人枪手起手逻辑。只做了 T1/L2/T2 三项；Wave 2 巡山网与寨志未开工，`learned` 字段预留但未写入；3 名新玩家试玩门（含 T2 陡坡空挥可读性）、低负载性能整轮、iOS 真机待补。`mountain-enemies.mjs` 仍有 2 项 WP6 时代过期阈值（默认 259 网格 / gzip 预算 15 KB），已验证为 `41f2973` 即存在的历史项。

## 下一步（若继续）

1. 决定是否把 `engine/` 的武器表与山地共用，还是各自维护。
2. 据点清掉之后换己方旗帜（WP4 已做：旗→「义」、火弱/灯灭、地图注脚；寨门开/逃散/望楼灯在 `siege` 开关下）；剩余是真人试玩门与低负载性能整轮。
3. 敌人绕行只做局部切线，长断崖仍会放弃；要更远的追击需要一张导航图。
4. 真机（iOS Safari / Android Chrome）各跑一遍触屏。
5. 玩法扩建方案（数量换节奏、弹反/翻滚、铜锣警报、信筒主线等，**提案未实施**）：见 [mountain-plan.md](mountain-plan.md)。
6. 开源资产/玩法调研与许可核对（长风、ZzFX、字体图标等）：见 [mountain-open-source.md](mountain-open-source.md)。
7. 同类游戏经验与玩家反馈（弹反判定、引导、难度、触屏与网页门槛）：见 [mountain-player-research.md](mountain-player-research.md)。
8. 质量优先总方案（合并现状、玩法、开源与玩家反馈；不设工期，按质量门分层推进）：见 [mountain-quality-plan.md](mountain-quality-plan.md)。


