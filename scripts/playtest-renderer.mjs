// A WebGL context alone cannot identify the device: privacy settings can hide the renderer.
export function classifyRenderer({ webgl, renderer, unmasked }) {
  if (webgl === "none") return { software: null, renderKind: "WebGL 不可用" };
  const name = String(renderer || "");
  if (/swiftshader|llvmpipe|softpipe|software|basic render|mesa offscreen|\bwarp\b/i.test(name)) {
    return { software: true, renderKind: "软件渲染（按 renderer 标识）" };
  }
  if (unmasked && /nvidia|geforce|quadro|radeon|intel.*(?:graphics|arc|iris|uhd)|apple (?:m\d+|gpu)|adreno|mali|powervr/i.test(name)) {
    return { software: false, renderKind: "硬件渲染器标识（不代表已完成真机性能验收）" };
  }
  return { software: null, renderKind: "无法判定（渲染器标识隐藏或未识别）" };
}
