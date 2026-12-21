// 每个 WP 一个功能开关：默认全关，探针/试玩显式打开。
//
// 打开方式（任一）：
//   - URL：mountain.html?flags=secrets,enemies,weather,siege  或  ?flags=all  或  ?wp5=1 / ?wp6=1 / ?wp7=1 / ?wp3=1 / ?wp4=1
//   - 运行时：window.__mountain.flags.set("secrets", true) / set("enemies", true) / set("weather", true) / set("siege", true)
// 逻辑测试里没有 location，默认保持关；测试直接传参或调 world.setSecretsEnabled / setEnemiesEnabled / setSiegeEnabled。
//
// siege 同时承载 WP3 的寨门铜锣/门闩/侧路与 WP4 余下的寨门开、逃散敌、望楼灯：
// 两件都落在同一个寨门据点上，拆成两个开关只会让“门开了灯还亮着”这种半截状态出现。

export type FeatureName = "secrets" | "enemies" | "weather" | "siege";
export type FeatureFlags = Record<FeatureName, boolean>;

function fromUrl(): FeatureFlags {
  const out: FeatureFlags = { secrets: false, enemies: false, weather: false, siege: false };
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
    if (q.get("wp5") === "1") out.secrets = true;
    if (q.get("wp6") === "1") out.enemies = true;
    if (q.get("wp7") === "1") out.weather = true;
    if (q.get("wp3") === "1" || q.get("wp4") === "1") out.siege = true;
  } catch {
    // 非法查询串：保持默认关。
  }
  return out;
}

export const flags: FeatureFlags = fromUrl();

export function setFlag(name: FeatureName, on: boolean): void {
  flags[name] = on;
}
