// 功能开关（2026-12-27 起）：**默认进完整版**。
//
// 背景：此前所有玩法/战斗 flag 默认关，玩家直接打开 mountain.html 玩到的是剥离版
// （无盾匪/快刀手、无寨门铜锣、无读枪滑步、无坡地、无战斗重制），与试玩反馈
// 「难度很低、武器没有区别」直接相关。现在默认 = full（全部子开关 + v2 战斗）。
//
// 打开/关闭方式：
//   - 默认（无参数）：full = true，其余全部 true → 完整体验。
//   - 旧基线/回归：?classic=1 → 全关（v1 战斗 + 旧编组 + 旧判定，逐字节兼容）。
//   - 隔离测试：?flags=tempo,slope 或 ?wp6=1 / ?wp5=1 / ?wp7=1 / ?wp3=1 / ?wp4=1
//     / ?tempo=1 / ?lessons=1 / ?slope=1 → 只开列出的子开关，full = false（不启用 v2 战斗重制）。
//   - 显式完整：?full=1 或 ?flags=all（含 full）→ 全开。
//   - 运行时：window.__mountain.flags.set("full", true) 等；Node 逻辑测试无 location → 默认全关，
//     测试直接传参或调 world.setXxxEnabled / world.setCombatV2Enabled。
//
// 子开关：
//   secrets：隐藏点/神龛/箭袋（弓耗箭）；enemies：盾匪/快刀手与群战导演；
//   weather：WP7 视觉天气；siege：寨门铜锣/门闩/侧路/援兵/逃散/望楼灯；
//   tempo：读枪·滑步；learning：死亡余韵复盘；slope：T2 坡地失衡；
//   full：v2 战斗重制（武器独有动词、敌人压力、玩家受击断招）。

export type FeatureName = "full" | "secrets" | "enemies" | "weather" | "siege" | "tempo" | "learning" | "slope" | "war" | "assault" | "battle";
export type FeatureFlags = Record<FeatureName, boolean>;

const GAMEPLAY: readonly FeatureName[] = ["secrets", "enemies", "weather", "siege", "tempo", "learning", "slope"];

function allOff(): FeatureFlags {
  return { full: false, secrets: false, enemies: false, weather: false, siege: false, tempo: false, learning: false, slope: false, war: false, assault: false, battle: false };
}

function allOn(): FeatureFlags {
  // war / assault / battle 是独立模式（?war=1 / ?assault=1 / ?battle=1 或开始页开关），不随 full 自动打开。
  return { full: true, secrets: true, enemies: true, weather: true, siege: true, tempo: true, learning: true, slope: true, war: false, assault: false, battle: false };
}

const EXPLICIT_KEYS = ["classic", "full", "flags", "wp5", "wp6", "wp7", "wp3", "wp4", "tempo", "lessons", "slope", "war", "assault", "battle"] as const;

function fromUrl(): FeatureFlags {
  // 逻辑测试/Node 无 location：保持全关，既有确定性测试不受影响。
  if (typeof location === "undefined") return allOff();
  let out = allOff();
  try {
    const q = new URLSearchParams(location.search);
    const explicit = EXPLICIT_KEYS.some((key) => q.has(key));
    // 默认（无任何参数）= 完整版；显式参数则从全关开始逐项解析。
    if (!explicit) out = allOn();
    if (q.get("classic") === "1") return allOff();
    if (q.get("full") === "1") out = allOn();
    const list = (q.get("flags") ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (list.includes("all") || list.includes("full")) out = allOn();
    if (list.includes("secrets")) out.secrets = true;
    if (list.includes("enemies")) out.enemies = true;
    if (list.includes("weather")) out.weather = true;
    if (list.includes("siege")) out.siege = true;
    if (list.includes("tempo")) out.tempo = true;
    if (list.includes("learning")) out.learning = true;
    if (list.includes("slope")) out.slope = true;
    if (q.get("wp5") === "1") out.secrets = true;
    if (q.get("wp6") === "1") out.enemies = true;
    if (q.get("wp7") === "1") out.weather = true;
    if (q.get("wp3") === "1" || q.get("wp4") === "1") out.siege = true;
    if (q.get("tempo") === "1") out.tempo = true;
    if (q.get("lessons") === "1") out.learning = true;
    if (q.get("slope") === "1") out.slope = true;
    if (q.get("war") === "1") {
      out.war = true;
      // 战争模式默认带着完整版一起开（除非显式只选了别的子开关）。
      if (!out.full && !out.secrets && !out.enemies && !out.weather && !out.siege && !out.tempo && !out.learning && !out.slope) {
        out = { ...allOn(), war: true };
      }
    }
    if (q.get("assault") === "1") {
      out.assault = true;
      if (!out.full && !out.secrets && !out.enemies && !out.weather && !out.siege && !out.tempo && !out.learning && !out.slope) {
        out = { ...allOn(), assault: true };
      }
    }
    if (q.get("battle") === "1") {
      out.battle = true;
      // 会战沙盘同样默认带着完整版一起开（除非显式只选了别的子开关）。
      if (!out.full && !out.secrets && !out.enemies && !out.weather && !out.siege && !out.tempo && !out.learning && !out.slope) {
        out = { ...allOn(), battle: true };
      }
    }
  } catch {
    // 非法查询串：保持全关（安全回退到旧基线）。
    return allOff();
  }
  return out;
}

export const flags: FeatureFlags = fromUrl();

export function setFlag(name: FeatureName, on: boolean): void {
  flags[name] = on;
  // 打开 full = 打开整套完整体验；关闭 full 不反向清子开关（便于逐个隔离调试）。
  if (name === "full" && on) {
    for (const key of GAMEPLAY) flags[key] = true;
  }
  // 关掉任一子开关时，若 full 还开着则退出 full：避免「显示关着实际 v2 仍在跑」的半状态。
  if (name !== "full" && !on && flags.full) flags.full = false;
}
