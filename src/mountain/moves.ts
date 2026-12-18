// 四兵器的招式表（纯数据，不依赖 Babylon）。
//
// 战斗层用 moveCount / moveSpec 决定每一刀轮换到哪一招；
// 渲染层用招式名选派生动画（actorClips.ts），用 sampleHand 控制兵器的指向。
// 招式只改变「怎么出手」的观感，伤害、射程、计时仍完全由 engine/weapons.ts 决定。
//
// 手的朝向关键帧格式：[进度 0..1, a, b, c]，角度制。
//   - 右手兵器（剑 / 枪 / 鞭）：[t, rx, ry, rz]
//       rx < 0 抬尖向上（-90 竖直向上），rx > 0 压尖向下（+75 指地）
//       ry > 0 偏向右（角色右侧），ry < 0 偏向左侧
//   - 弓（左手持弓）：[t, yaw, pitch, roll]
//       yaw > 0 偏右，pitch < 0 仰弓向上，roll 为横倾（基础 24° = 0.42 rad）

import type { WeaponId } from "../../contracts/v2/realtime.ts";

export type HandTrack = readonly (readonly [number, number, number, number])[];

export type MoveSpec = {
  readonly name: string;
  readonly label: string;
  readonly hand: HandTrack;
};

export const WEAPON_MOVES: Record<WeaponId, readonly MoveSpec[]> = {
  sword: [
    {
      name: "sword_cut",
      label: "横扫",
      hand: [
        [0, -11, 0, 0],
        [0.16, -14, 42, 0],
        [0.28, -15, 60, 0],
        [0.39, -4, 12, 0],
        [0.49, 8, -46, 0],
        [0.58, 12, -72, 0],
        [0.78, -4, -20, 0],
        [1, -11, 0, 0],
      ],
    },
    {
      name: "sword_chop",
      label: "下劈",
      hand: [
        [0, -11, 0, 0],
        [0.14, -58, 8, 0],
        [0.3, -126, 12, 0],
        [0.36, -112, 6, 0],
        [0.45, 30, -4, 0],
        [0.53, 72, -8, 0],
        [0.66, 66, -6, 0],
        [0.86, 8, 0, 0],
        [1, -11, 0, 0],
      ],
    },
    {
      name: "sword_slash",
      label: "横砍",
      hand: [
        [0, -11, 0, 0],
        [0.14, -18, 68, 0],
        [0.28, -12, 104, 0],
        [0.38, -4, 34, 0],
        [0.47, 4, -52, 0],
        [0.57, 6, -98, 0],
        [0.76, -6, -38, 0],
        [1, -11, 0, 0],
      ],
    },
    {
      name: "sword_thrust",
      label: "突刺",
      hand: [
        [0, -11, 0, 0],
        [0.16, -4, 36, 0],
        [0.28, -2, 44, 0],
        [0.4, -3, 2, 0],
        [0.56, -3, 0, 0],
        [0.72, -8, 12, 0],
        [1, -11, 0, 0],
      ],
    },
  ],

  spear: [
    {
      name: "spear_thrust",
      label: "中平刺",
      hand: [
        [0, -11, 0, 0],
        [0.17, -4, 12, 0],
        [0.29, -2, 16, 0],
        [0.4, -2, 0, 0],
        [0.55, -2, -2, 0],
        [0.78, -8, 6, 0],
        [1, -11, 0, 0],
      ],
    },
    {
      name: "spear_lift",
      label: "上挑",
      hand: [
        [0, -11, 0, 0],
        [0.15, 28, 8, 0],
        [0.28, 34, 12, 0],
        [0.38, -38, -4, 0],
        [0.47, -70, -8, 0],
        [0.62, -58, -6, 0],
        [0.82, -22, 0, 0],
        [1, -11, 0, 0],
      ],
    },
    {
      name: "spear_sweep",
      label: "横扫",
      hand: [
        [0, -11, 0, 0],
        [0.15, -6, 54, 0],
        [0.28, -2, 80, 0],
        [0.37, 2, 26, 0],
        [0.44, 6, -48, 0],
        [0.54, 8, -84, 0],
        [0.74, -4, -34, 0],
        [1, -11, 0, 0],
      ],
    },
    {
      name: "spear_smash",
      label: "下砸",
      hand: [
        [0, -11, 0, 0],
        [0.14, -62, 6, 0],
        [0.27, -116, 8, 0],
        [0.33, -102, 4, 0],
        [0.42, 34, -4, 0],
        [0.5, 64, -6, 0],
        [0.66, 58, -4, 0],
        [0.86, 6, 0, 0],
        [1, -11, 0, 0],
      ],
    },
  ],

  whip: [
    {
      name: "whip_cast",
      label: "抽打",
      hand: [
        [0, -11, 0, 0],
        [0.15, -54, 24, 0],
        [0.29, -76, 34, 0],
        [0.39, 8, -10, 0],
        [0.47, 54, -24, 0],
        [0.62, 40, -18, 0],
        [0.84, -5, 0, 0],
        [1, -11, 0, 0],
      ],
    },
    {
      name: "whip_lash",
      label: "下劈",
      hand: [
        [0, -11, 0, 0],
        [0.14, -70, 8, 0],
        [0.27, -126, 10, 0],
        [0.34, -106, 5, 0],
        [0.43, 38, -6, 0],
        [0.51, 74, -8, 0],
        [0.66, 64, -6, 0],
        [0.86, 8, 0, 0],
        [1, -11, 0, 0],
      ],
    },
    {
      name: "whip_sweep",
      label: "横扫",
      hand: [
        [0, -11, 0, 0],
        [0.15, -4, 64, 0],
        [0.28, 0, 94, 0],
        [0.37, 6, 30, 0],
        [0.45, 12, -58, 0],
        [0.56, 14, -98, 0],
        [0.76, -4, -38, 0],
        [1, -11, 0, 0],
      ],
    },
    {
      name: "whip_rise",
      label: "上撩",
      hand: [
        [0, -11, 0, 0],
        [0.14, 34, 28, 0],
        [0.27, 42, 40, 0],
        [0.37, -15, -24, 0],
        [0.46, -72, -44, 0],
        [0.6, -58, -38, 0],
        [0.82, -20, -10, 0],
        [1, -11, 0, 0],
      ],
    },
  ],

  bow: [
    {
      name: "bow_draw",
      label: "满弓",
      hand: [
        [0, 0, 0, 24],
        [0.3, 0, -4, 24],
        [0.42, 0, -6, 24],
        [0.46, 0, 3, 24],
        [0.7, 0, 0, 24],
        [1, 0, 0, 24],
      ],
    },
    {
      name: "bow_quick",
      label: "速射",
      hand: [
        [0, 0, 0, 24],
        [0.12, 0, -2, 24],
        [0.3, 0, -4, 24],
        [0.42, 0, -5, 24],
        [0.46, 0, 8, 24],
        [0.7, 0, 0, 24],
        [1, 0, 0, 24],
      ],
    },
    {
      name: "bow_lob",
      label: "仰射",
      hand: [
        [0, 0, 0, 24],
        [0.12, 0, -14, 24],
        [0.3, 0, -30, 24],
        [0.42, 0, -36, 24],
        [0.46, 0, -28, 24],
        [0.7, 0, -8, 24],
        [1, 0, 0, 24],
      ],
    },
    {
      name: "bow_low",
      label: "平射",
      hand: [
        [0, 0, 0, 24],
        [0.12, -4, 2, 24],
        [0.3, -4, -2, 24],
        [0.42, -4, -3, 24],
        [0.46, -4, 5, 24],
        [0.7, 0, 0, 24],
        [1, 0, 0, 24],
      ],
    },
  ],
};

export function moveCount(weapon: WeaponId): number {
  return WEAPON_MOVES[weapon].length;
}

export function moveSpec(weapon: WeaponId, strike: number): MoveSpec {
  const list = WEAPON_MOVES[weapon];
  const index = ((strike % list.length) + list.length) % list.length;
  return list[index];
}

/** 按进度采样手部朝向（返回角度制三元组，平滑缓动）。 */
export function sampleHand(track: HandTrack, progress: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, progress));
  const first = track[0];
  if (t <= first[0]) return [first[1], first[2], first[3]];
  for (let i = 1; i < track.length; i++) {
    const a = track[i - 1];
    const b = track[i];
    if (t <= b[0]) {
      const k = (t - a[0]) / Math.max(1e-6, b[0] - a[0]);
      const s = k * k * (3 - 2 * k);
      return [
        a[1] + (b[1] - a[1]) * s,
        a[2] + (b[2] - a[2]) * s,
        a[3] + (b[3] - a[3]) * s,
      ];
    }
  }
  const last = track[track.length - 1];
  return [last[1], last[2], last[3]];
}
