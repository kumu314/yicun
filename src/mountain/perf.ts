// 冷启动分阶段打点：只写 performance.mark（开销可忽略）。
// 验收探针用 performance.getEntriesByType("mark") 读取，不需要额外全局状态。
export function mark(name: string) {
  if (typeof performance !== "undefined") performance.mark(`mountain:${name}`);
}
