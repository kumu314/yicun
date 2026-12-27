// 每个 WP / 玩法切片一个功能开关：默认全关，探针/试玩显式打开。
//
// 打开方式（任一）：
//   - URL：mountain.html?flags=secrets,enemies,weather,siege,tempo,learning,slope  或  ?flags=all
//     或  ?wp5=1 / ?wp6=1 / ?wp7=1 / ?wp3=1 / ?wp4=1 / ?tempo=1 / ?lessons=1 / ?slope=1
//   - 运行时：window.__mountain.flags.set("tempo", true) / set("learning", true) / set("slope", true) 等
// 逻辑测试里没有 location，默认保持关；测试直接传参或调 world.setXxxEnabled。
//
// siege：寨门铜锣/门闩/侧路/援兵/逃散/望楼灯。
// tempo：读枪·滑步（敌人侧后有落脚处时让开枪刺）；Wave 1 只做这一项。
// learning：死亡余韵复盘；Wave 1 只建开关/存档字段，不写入心得。
// slope：T2 坡地失衡（站在陡坡上刺击时枪的扇面半角收窄；HUD 枪槽「坡」小标）。

export type FeatureName = "secrets" | "enemies" | "weather" | "siege" | "tempo" | "learning" | "slope";
export type FeatureFlags = Record<FeatureName, boolean>;

function fromUrl(): FeatureFlags {
  const out: FeatureFlags = { secrets: false, enemies: false, weather: false, siege: false, tempo: false, learning: false, slope: false };
  if (typeof location === "undefined") return out;
  try {
    const q = new URLSearchParams(location.search);
    const list = (q.get("flags") ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (list.includes("all") || list.includes("secrets")) out.secrets = true;
    if (list.includes("all") || list.includes("enemies")) out.enemies = true;
    if (list.includes("all") || list.includes("weather")) out.weather = true;
    if (list.includes("all") || list.includes("siege")) out.siege = true;
    if (list.includes("all") || list.includes("tempo")) out.tempo = true;
    if (list.includes("all") || list.includes("learning")) out.learning = true;
    if (list.includes("all") || list.includes("slope")) out.slope = true;
    if (q.get("wp5") === "1") out.secrets = true;
    if (q.get("wp6") === "1") out.enemies = true;
    if (q.get("wp7") === "1") out.weather = true;
    if (q.get("wp3") === "1" || q.get("wp4") === "1") out.siege = true;
    if (q.get("tempo") === "1") out.tempo = true;
    if (q.get("lessons") === "1") out.learning = true;
    if (q.get("slope") === "1") out.slope = true;
  } catch {
    // 非法查询串：保持默认关。
  }
  return out;
}

export const flags: FeatureFlags = fromUrl();

export function setFlag(name: FeatureName, on: boolean): void {
  flags[name] = on;
}
