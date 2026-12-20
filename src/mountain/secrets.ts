// WP5：隐藏点/支线的纯数据层（无 Babylon/DOM 依赖，逻辑测试直接断言）。
//
// 3 座神龛（直烟柱线索、存档/回气/一次性升级）+ 6 件遗物（盘旋鸟群线索、3–5 句文本）。
// 位置全部来自地形采样：可走、不落水、不在树石/寨墙内、离上山主路 ≥ 13 m。
// 升级只做血/体力/箭袋，不做第五招（与四兵器各四招的表冲突）。

import { MAX_STAMINA } from "./physics.ts";
import { heightAt } from "./terrain.ts";

export type ShrineStat = "hp" | "stamina" | "quiver";
export type RelicKind = "stele" | "gourd" | "bones";
export type SecretKind = "shrine" | RelicKind;

export const SHRINE_STATS: readonly ShrineStat[] = ["hp", "stamina", "quiver"] as const;
export const SHRINE_STAT_LABEL: Readonly<Record<ShrineStat, string>> = {
  hp: "气血",
  stamina: "体力",
  quiver: "箭袋",
};
/** 写进存档 `shrine[id]` 的升级编码：0 = 已到过、未选；1/2/3 = 已选血/体力/箭袋。 */
export const SHRINE_STAT_CODE: Readonly<Record<ShrineStat, number>> = {
  hp: 1,
  stamina: 2,
  quiver: 3,
};
export const SHRINE_UPGRADE: Readonly<Record<ShrineStat, number>> = {
  hp: 25,
  stamina: 25,
  quiver: 6,
};
export const BASE_MAX_HP = 100;
/** 基础箭袋容量与回箭速度：只影响玩家自己的弓，敌人弓手不受影响。 */
export const BASE_QUIVER = 12;
/** 每秒回 0.25 支箭（约 4 秒 1 支）：比弓的出手节奏（约 1.6 秒一箭）慢得多，连射约半分钟见底。 */
export const QUIVER_REGEN_PER_SEC = 0.25;
export const RELIC_KIND_LABEL: Readonly<Record<RelicKind, string>> = {
  stele: "石碑",
  gourd: "酒葫芦",
  bones: "遗骨",
};

export type SecretDef = Readonly<{
  id: string;
  kind: SecretKind;
  name: string;
  x: number;
  z: number;
  clue: "smoke-column" | "birds";
  /** 水平发现半径（米）。 */
  radius: number;
  /** 遗物 3–5 句；神龛是一句短引。 */
  lines: readonly string[];
}>;

export const SECRETS: readonly SecretDef[] = [
  // —— 3 座神龛：山脚 / 溪谷 / 断崖，沿上山顺序各一座 ——
  {
    id: "shrine-foot",
    kind: "shrine",
    name: "山脚土地龛",
    x: -40.4, z: 163.7,
    clue: "smoke-column",
    radius: 4.5,
    lines: ["香灰还是温的。在此歇脚，存个档，再把气血养回来。"],
  },
  {
    id: "shrine-creek",
    kind: "shrine",
    name: "溪谷石龛",
    x: -6.4, z: 25.5,
    clue: "smoke-column",
    radius: 4.5,
    lines: ["龛顶石缝里插着三炷没烧完的艾草。"],
  },
  {
    id: "shrine-cliff",
    kind: "shrine",
    name: "断崖风龛",
    x: -38.7, z: -82.3,
    clue: "smoke-column",
    radius: 4.5,
    lines: ["风从龛口穿过去，烟却笔直地往上走。"],
  },

  // —— 6 件遗物：石碑 / 酒葫芦 / 遗骨各两件，分布在山脚、溪谷、断崖与寨外 ——
  {
    id: "relic-stele-foothill",
    kind: "stele",
    name: "哨卡旧碑",
    x: 12.8, z: 175.4,
    clue: "birds",
    radius: 4.0,
    lines: [
      "半截石碑立在草里，正面朝着上山的路。",
      "「行人止步，暮鼓后封山。」",
      "背面另刻了一行歪斜的炭字：",
      "「如今不分早晚，只问身上有没有钱。」",
    ],
  },
  {
    id: "relic-gourd-west",
    kind: "gourd",
    name: "挑夫的酒葫芦",
    x: -65.8, z: 139.7,
    clue: "birds",
    radius: 4.0,
    lines: [
      "葫芦口用麻绳塞着，摇一摇，还有半口浊酒。",
      "绳结上系着一块小木牌，写着「平安」。",
      "山下的老规矩：挑夫出远门，家里人要讨一葫芦百家酒。",
      "他大概没走到山顶。",
    ],
  },
  {
    id: "relic-stele-creek",
    kind: "stele",
    name: "溪桥碑",
    x: -54, z: -4,
    clue: "birds",
    radius: 4.0,
    lines: [
      "碑面被水汽磨得发亮，只剩半行小字。",
      "「石梁三里，村人共修，过者不取一钱。」",
      "落款处的年月被人凿去，凿痕很新。",
      "碑脚压着一枚生锈的铜钱，是有人来还愿。",
    ],
  },
  {
    id: "relic-bones-pine",
    kind: "bones",
    name: "猎户遗骨",
    x: 9.4, z: 46.9,
    clue: "birds",
    radius: 4.0,
    lines: [
      "一副遗骨靠坐在背风的石凹里，手边还留着半截弓弦。",
      "他腰间挂着一串兽牙，每一颗都刻了一道短横。",
      "那是他教匪徒下套的日子——他一天刻一道。",
      "最后一颗牙上，刻痕是空的。",
    ],
  },
  {
    id: "relic-gourd-cliff",
    kind: "gourd",
    name: "守山人的葫芦",
    x: 45.9, z: -52.8,
    clue: "birds",
    radius: 4.0,
    lines: [
      "葫芦外壁刻着一道一道的刀痕，数到第十下就断了。",
      "守山人从前每月巡山一次，在崖口敲梆子报平安。",
      "后来梆子声停了，山下的灯还亮了三夜。",
      "葫芦里塞着一卷油纸，包着几粒没种完的松籽。",
    ],
  },
  {
    id: "relic-bones-lookout",
    kind: "bones",
    name: "望楼下的旧骨",
    x: 31.3, z: -127.9,
    clue: "birds",
    radius: 4.0,
    lines: [
      "土里露出半截指骨，朝着山顶寨的方向。",
      "旁边压着一面裂了缝的更锣，锣心被人敲凹了。",
      "他约莫是最后一个还守着时辰的人。",
      "山风从骨缝里穿过去，声音像一声很短的更点。",
    ],
  },
];

export const SECRET_SHRINES: readonly SecretDef[] = SECRETS.filter((s) => s.kind === "shrine");
export const SECRET_RELICS: readonly SecretDef[] = SECRETS.filter((s) => s.kind !== "shrine");

export function secretById(id: string): SecretDef | undefined {
  for (const s of SECRETS) if (s.id === id) return s;
  return undefined;
}

/** 世界高度一律现取 heightAt，不写死采样值。 */
export function secretY(secret: SecretDef): number {
  return heightAt(secret.x, secret.z);
}

export type ShrineBonuses = Readonly<{ maxHp: number; maxStamina: number; quiverCap: number }>;

/** 纯函数：从存档里的 `shrine` 记录推导当前加成（读档/升级/重置后都重算）。 */
export function shrineBonuses(shrine: Readonly<Record<string, number>>): ShrineBonuses {
  let hp = 0;
  let stamina = 0;
  let quiver = 0;
  for (const s of SECRET_SHRINES) {
    const code = shrine[s.id];
    if (code === SHRINE_STAT_CODE.hp) hp += SHRINE_UPGRADE.hp;
    else if (code === SHRINE_STAT_CODE.stamina) stamina += SHRINE_UPGRADE.stamina;
    else if (code === SHRINE_STAT_CODE.quiver) quiver += SHRINE_UPGRADE.quiver;
  }
  return {
    maxHp: BASE_MAX_HP + hp,
    maxStamina: MAX_STAMINA + stamina,
    quiverCap: BASE_QUIVER + quiver,
  };
}

export function isShrineStat(value: unknown): value is ShrineStat {
  return value === "hp" || value === "stamina" || value === "quiver";
}

/** 读档清洗：只保留已知神龛的 0–3 编码，丢掉未知键与越界值。 */
export function sanitizeShrine(raw: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of SECRET_SHRINES) {
    const v = raw[s.id];
    if (v === 0 || v === 1 || v === 2 || v === 3) out[s.id] = v;
  }
  return out;
}

/** 读档清洗：只保留已知隐藏点 id，去重。 */
export function sanitizeHidden(raw: readonly string[]): string[] {
  const out: string[] = [];
  for (const id of raw) {
    if (!out.includes(id) && secretById(id)) out.push(id);
  }
  return out;
}
