// 死亡余韵复盘的纯逻辑：致命证据 → 一句可学的话。
//
// 证据只来自 world 锁存的「把玩家气血打到 0 的那一条事件」；没有证据就返回 null，
// 不猜方位/不编原因。文案表只在这里定义，world 只发 lessonId，main 查表渲染。
// 本文件禁止 Math.random（逻辑测试静态扫描）。

export type DeathLessonId = "red" | "arrow" | "back" | "fall" | "reinforce";

export type FatalKind = "melee" | "arrow" | "fall" | "blocked";

export type FatalEvidence = Readonly<{
  kind: FatalKind | null;
  /** 红刀（不可格挡 / attackKind=red）。 */
  unblockable?: boolean;
  /** 真后锥：攻击者位于目标朝向背后 ±54° 内。 */
  fromBack?: boolean;
  /** 致命一击的施加者 id；援兵句只认已到场援兵实体（*-rein-N）。 */
  attacker?: string | null;
}>;

export type LessonCopy = Readonly<{ short: string; text: string }>;

/** 文案冻结表（mountain-fun-plan.md §12.2）：短句 4–6 字；完整句不带第二人称/命令式催逼。 */
export const DEATH_LESSONS: Readonly<Record<DeathLessonId, LessonCopy>> = {
  red: { short: "红刀难挡", text: "红刀不能格挡。翻滚可穿过，或退出刀圈。" },
  arrow: { short: "远处冷箭", text: "这一箭来自弓手。掩体可挡，也可先射弓手。" },
  back: { short: "背后受敌", text: "这一刀来自背后。" },
  fall: { short: "失足坠落", text: "摔落会受伤。下坡可走缓坡或石阶。" },
  reinforce: { short: "援兵合围", text: "锣响七秒后援兵到场。可先射锣或杀锣手。" },
};

export const DEATH_LESSON_IDS: readonly DeathLessonId[] = ["red", "arrow", "back", "fall", "reinforce"];

/**
 * 判定表（优先级由致命事件类型天然分层）：
 *   近战：red（unblockable）> back（真后锥）> reinforce（仅已到场援兵 *-rein-N）> null
 *   箭：arrow；坠落：fall；格挡致死 blocked / 无证据：null
 */
export function diagnoseDeath(fatal: FatalEvidence | null | undefined): DeathLessonId | null {
  if (!fatal || !fatal.kind) return null;
  if (fatal.kind === "melee") {
    if (fatal.unblockable) return "red";
    if (fatal.fromBack) return "back";
    if (fatal.attacker && /-rein-\d+$/.test(fatal.attacker)) return "reinforce";
    return null;
  }
  if (fatal.kind === "arrow") return "arrow";
  if (fatal.kind === "fall") return "fall";
  return null;
}

export function lessonCopy(id: DeathLessonId): LessonCopy {
  return DEATH_LESSONS[id];
}
