// 画质档位（低/中/高）与自动选档。
//
// 档位在建渲染器之前就要定下来：后处理管线、级联阴影、点光源、草丛密度都按档位
// 一次建好，低端机不会先编译用不上的着色器再丢掉。自动档 = 设备初判 + 运行中按
// 最近帧率只降不升；手动档存在 localStorage，下次打开仍是同一档。

export type Tier = "low" | "mid" | "high";
export type QualityChoice = "auto" | Tier;
export type PostLevel = "off" | "lite" | "full";

export type QualityConfig = Readonly<{
  tier: Tier;
  /** off 不建后处理；lite = FXAA + ACES + 暗角；full = 再加泛光。 */
  post: PostLevel;
  shadows: boolean;
  pointLights: boolean;
  /** 草丛/野花相对满密度的比例（0..1）。 */
  grass: number;
  flowers: number;
  /** 设备像素比上限与额外渲染缩放（低档降分辨率保帧率）。 */
  dprCap: number;
  renderScale: number;
}>;

export const TIER_ORDER: readonly Tier[] = ["low", "mid", "high"];
export const TIER_LABEL: Record<Tier, string> = { low: "流畅", mid: "均衡", high: "精细" };
export const CHOICE_LABEL: Record<QualityChoice, string> = { auto: "自动", low: "流畅", mid: "均衡", high: "精细" };

const TIER_CONFIG: Record<Tier, QualityConfig> = {
  low: { tier: "low", post: "off", shadows: false, pointLights: false, grass: 0.3, flowers: 0.25, dprCap: 1.0, renderScale: 0.85 },
  mid: { tier: "mid", post: "lite", shadows: true, pointLights: true, grass: 0.56, flowers: 0.5, dprCap: 1.25, renderScale: 1.0 },
  high: { tier: "high", post: "full", shadows: true, pointLights: true, grass: 1, flowers: 1, dprCap: 1.5, renderScale: 1.0 },
};

export function configFor(tier: Tier): QualityConfig {
  return TIER_CONFIG[tier];
}

export function lowerTier(tier: Tier): Tier | null {
  const i = TIER_ORDER.indexOf(tier);
  return i > 0 ? TIER_ORDER[i - 1] : null;
}

export function renderPixelRatio(config: QualityConfig, devicePixelRatio: number): number {
  return Math.min(devicePixelRatio || 1, config.dprCap) * config.renderScale;
}

// —— 选择持久化 ——

const CHOICE_KEY = "yicun.mountain.quality";

export function readQualityChoice(): QualityChoice {
  try {
    const raw = localStorage.getItem(CHOICE_KEY);
    if (raw === "auto" || raw === "low" || raw === "mid" || raw === "high") return raw;
  } catch {
    /* 隐私模式或禁用存储：按自动处理 */
  }
  return "auto";
}

export function writeQualityChoice(choice: QualityChoice): void {
  try {
    localStorage.setItem(CHOICE_KEY, choice);
  } catch {
    /* 存不了就只在本次生效 */
  }
}

// —— 设备初判（只决定自动档的起点，之后由帧率兜底降档） ——

export type DeviceInfo = Readonly<{ renderer: string; vendor?: string }>;

export function pickDeviceTier(info: DeviceInfo, hints?: { touch?: boolean; cores?: number; memory?: number; ua?: string }): Tier {
  const r = (info.renderer || "").toLowerCase();
  const ua = (hints?.ua ?? (typeof navigator !== "undefined" ? navigator.userAgent : "")).toLowerCase();
  const touch = hints?.touch ?? (typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches);
  const cores = hints?.cores ?? (typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 0 : 0);
  const memory = hints?.memory ?? (typeof navigator !== "undefined" ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 0 : 0);
  const mobile = touch || /android|iphone|ipad|ipod|mobile/.test(ua);

  // 软件光栅（无 GPU 加速）直接最低档。
  if (/swiftshader|llvmpipe|softpipe|basic render|software/.test(r)) return "low";

  if (mobile) {
    if ((cores && cores <= 4) || (memory && memory <= 3)) return "low";
    // 手机中端以「均衡」为目标；高端芯片再抬到精细。
    if (/adreno \(tm\) [78]\d\d|mali-g[78]\d|apple gpu|apple a1[5-9]/.test(r)) return "high";
    return "mid";
  }

  // 桌面独显 / Apple Silicon / 新一代核显：精细。
  if (/geforce (rtx|gtx)|rtx \d|quadro|radeon (rx|pro)|apple m\d|apple gpu|intel arc|iris xe max/.test(r)) return "high";
  if (/nvidia|geforce/.test(r) && !/mx\d/.test(r)) return "high";
  // 近几代 Iris Xe / UHD 7xx 核显能跑均衡；更老的 UHD/HD 核显给流畅。
  if (/iris xe|iris plus|uhd graphics 7\d\d/.test(r)) return "mid";
  if (/intel/.test(r)) return "low";
  if (/radeon.*graphics|vega \d+ graphics/.test(r)) return "mid";
  if ((cores && cores <= 4) || (memory && memory <= 4)) return "low";
  return "mid";
}

export function resolveTier(choice: QualityChoice, info: DeviceInfo, hints?: Parameters<typeof pickDeviceTier>[1]): Tier {
  return choice === "auto" ? pickDeviceTier(info, hints) : choice;
}

/** 把 GL 渲染器串压成适合放在开始页的一行短说明（去掉 ANGLE 包装与 vs 版本）。 */
export function shortRendererName(info: DeviceInfo): string {
  let name = (info.renderer || "未知显卡").replace(/^ANGLE \([^,]+,\s*/i, "").replace(/\s*\(0x[0-9a-f]+\)/i, "").replace(/,?\s*Direct3D\d+.*$/i, "").replace(/,?\s*OpenGL.*$/i, "").replace(/,?\s*vs_\d+.*$/i, "").trim();
  if (name.length > 44) name = name.slice(0, 44) + "…";
  return name;
}
