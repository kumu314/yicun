# D · 角色、动作与水墨资产

负责人 `lishuyi6899528-stack` · [#12](https://github.com/kumu314/yicun/issues/12) · 推荐分支 `work/content/v2-assets`

## 首个资产包

源工程用 Blender，交付到 `public/assets/v2/` 的 GLB。先做一名人形角色与剑、枪，两套关键动作优先于敌群全套素材。角色可共用骨架，由衣着、体格、站姿和兵器剪影区分。使用 CC0 人形底模和八方向移动动作可降低工期，原始山道、侠客、刀兵图作为构图和风格参考。第三方来源与使用许可写在随包清单。[Quaternius 人形底模](https://quaternius.com/packs/universalbasecharacters.html) · [CC0 动作库](https://quaternius.com/packs/universalanimationlibrary.html) · [Blender GLB 导出](https://docs.blender.org/manual/en/5.1/addons/import_export/scene_gltf2.html)

- 世界单位为米，Y 向上、+Z 向前，角色站立时原点在双脚之间，应用导出变换。右手、左手兵器挂点分别固定为 `weapon_socket_r`、`weapon_socket_l`。兵器原点在握把，向前方向与持械挂点配对。
- 首批动作给出 `idle`、原地移步、枪刺、剑拨与受击。角色移动由 A 控制，基础动作在原地播放；给 B 留上身混合和移动的骨骼层。动作清单注明起手、接触有效和收招对应帧，武器端点与有效窗对照 [战斗设计](design.md)。
- 驿站先用门廊、柱、矮墙建立三维结构。光线用大片灰墨明暗，危险以朱砂、动作和音色提示。枪是短直线笔锋，剑是窄弧，鞭走长弧，箭留细痕；浓重墨迹避开敌人抬手。打击和收势适合电影化，持续交战时保住对手的剪影和落点。

## 验收与交接

在 Babylon.js 预览一人一剑一枪，确认原点、比例、挂点、法线及贴图齐全。录制走位同时枪刺和拨枪的慢放，分别截起手、接触、收招三帧，A 对照判定体，B 核对上半身动作与脚步。清单给出角色和武器路径、文件大小、动画名、来源、许可和自制部分。首批可以用灰材质，样机节奏通过后再交水墨材质、其他敌人和配音。
