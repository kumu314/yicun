// 会战沙盘（?battle=1 / 开始页「会战模式」）：山脚平原上两支约百人军阵的数据层。
//
// 纯确定性逻辑：不用 Math.random，只有整数哈希；固定步长推进（BATTLE_STEP），
// 与 world.ts / combat.ts 的 Fighter 体系完全隔离——这里是「军阵推进 + 抽象消耗」的
// 战术沙盘，不接管玩家战斗，也不写存档。
//
// 结构：
//   - 每方 9 队 × 11 人 = 99 人：4 刀队（其中 2 队持盾 → variant "shield"）+ 2 枪队 + 2 弓队 + 1 旗队。
//   - 刀/枪队向最近敌军推进，贴到接触圈后进入近战（每 0.5 s 一轮消耗）；
//     弓队原地齐射（盾队挡箭 ×0.25）；旗队压阵（存活时全军攻击 +12%）。
//   - 士气：己方每阵亡 1 人 −1.6、敌方每阵亡 1 人 +0.35、每队溃散 −8；
//     单队剩 ≤3 人溃散后撤；一方士气 ≤20 全军溃退离场 → 会战结束。
//
// 对外：createBattle / stepBattle / battleSnapshot / battleHudSummary / counterMultiplier。

export type Faction = "ally" | "enemy";
export type SquadType = "blade" | "spear" | "archer" | "banner";
export type UnitVariant = "blade" | "shield" | "spear" | "archer" | "banner";
export type Formation = "line" | "loose";
export type SquadPhase = "march" | "hold" | "volley" | "engage" | "rout" | "spent";
export type BattlePhase = "advance" | "clash" | "rout" | "ended";

export const BATTLE_STEP = 0.05;
export const BATTLE_SQUAD_SIZE = 11;
export const BATTLE_SQUADS_PER_SIDE = 9;
export const BATTLE_PER_SIDE = BATTLE_SQUAD_SIZE * BATTLE_SQUADS_PER_SIDE;

/** 山脚平原上的战场（x=0 为中线，z 轴：我军在北侧靠玩家，敌军在南侧）。 */
export const BATTLE_FIELD = {
  cx: 0,
  cz: 232,
  halfWidth: 30,
  allyLineZ: 227,
  enemyLineZ: 237,
  allyRoutZ: 212,
  enemyRoutZ: 252,
} as const;

export const BATTLE_TUNING = {
  marchSpeed: 3.2,
  routSpeed: 4.4,
  contactRange: 3.4,
  contactStop: 3.2,
  combatRound: 0.5,
  roundDamage: 0.16,
  killThreshold: 4.0,
  archerRange: 46,
  volleyInterval: 1.6,
  arrowPower: 0.55,
  routAt: 3,
  sideRoutMorale: 20,
  lossMorale: 1.6,
  killMoraleBonus: 0.35,
  squadRoutMorale: 8,
  squadLostMorale: 5,
} as const;

const BASE_POWER: Record<UnitVariant, number> = {
  blade: 1.0,
  shield: 0.85,
  spear: 1.1,
  archer: 0.35,
  banner: 0.25,
};

export type BattleEventKind = "contact" | "volley" | "casualty" | "rout" | "ended";

export interface BattleEvent {
  seq: number;
  t: number;
  kind: BattleEventKind;
  side?: Faction;
  squad?: string;
  target?: string;
  unit?: string;
  x?: number;
  z?: number;
  winner?: Faction | null;
}

export interface BattleUnit {
  /** 确定性单位 id：bt-a-0-3（我方） / bt-e-2-10（敌方）。 */
  id: string;
  squadId: string;
  side: Faction;
  index: number;
  variant: UnitVariant;
  alive: boolean;
  /** 阵位局部偏移：lx 横向，lz 纵深（向后）。 */
  lx: number;
  lz: number;
  x: number;
  z: number;
  yaw: number;
  /** 确定性动画相位 [0,1)。 */
  phase: number;
}

export interface BattleSquad {
  id: string;
  side: Faction;
  faction: Faction;
  index: number;
  type: SquadType;
  variant: UnitVariant;
  formation: Formation;
  initial: number;
  alive: number;
  morale: number;
  state: SquadPhase;
  anchorX: number;
  anchorZ: number;
  homeX: number;
  homeZ: number;
  yaw: number;
  target: string | null;
  engagedWith: string | null;
  kills: number;
  losses: number;
  dmg: number;
  volleyTimer: number;
  engagedAt: number | null;
  units: BattleUnit[];
}

export interface BattleArmy {
  side: Faction;
  faction: Faction;
  label: string;
  total: number;
  alive: number;
  losses: number;
  fled: number;
  morale: number;
  routed: boolean;
  kills: number;
  squads: BattleSquad[];
}

export interface BattleState {
  time: number;
  tick: number;
  round: number;
  acc: number;
  roundTimer: number;
  phase: BattlePhase;
  winner: Faction | null;
  armies: { ally: BattleArmy; enemy: BattleArmy };
  units: BattleUnit[];
  events: BattleEvent[];
  eventSeq: number;
  contactEvents: number;
  volleyEvents: number;
  casualties: { ally: number; enemy: number };
}

/** 每方 9 队的编成：4 刀（2 持盾）+ 2 枪 + 2 弓 + 1 旗；x 为列位，row 0 前 / 1 中 / 2 后。 */
type SquadPlan = { type: SquadType; variant: UnitVariant; formation: Formation; x: number; row: number };

export const ALLY_SQUAD_PLAN: readonly SquadPlan[] = [
  { type: "blade", variant: "blade", formation: "line", x: -18, row: 0 },
  { type: "blade", variant: "blade", formation: "line", x: -6, row: 0 },
  { type: "blade", variant: "shield", formation: "line", x: 6, row: 0 },
  { type: "blade", variant: "blade", formation: "loose", x: 18, row: 0 },
  { type: "spear", variant: "spear", formation: "line", x: -12, row: 1 },
  { type: "spear", variant: "spear", formation: "line", x: 12, row: 1 },
  { type: "archer", variant: "archer", formation: "loose", x: -21, row: 2 },
  { type: "archer", variant: "archer", formation: "loose", x: 21, row: 2 },
  { type: "banner", variant: "banner", formation: "loose", x: 0, row: 2 },
];

export const ENEMY_SQUAD_PLAN: readonly SquadPlan[] = [
  { type: "blade", variant: "blade", formation: "loose", x: -18, row: 0 },
  { type: "blade", variant: "shield", formation: "line", x: -6, row: 0 },
  { type: "blade", variant: "blade", formation: "line", x: 6, row: 0 },
  { type: "blade", variant: "shield", formation: "line", x: 18, row: 0 },
  { type: "spear", variant: "spear", formation: "line", x: -12, row: 1 },
  { type: "spear", variant: "spear", formation: "line", x: 12, row: 1 },
  { type: "archer", variant: "archer", formation: "loose", x: -21, row: 2 },
  { type: "archer", variant: "archer", formation: "loose", x: 21, row: 2 },
  { type: "banner", variant: "banner", formation: "loose", x: 0, row: 2 },
];

const ROW_DEPTH = 4.5;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function hash3(a: number, b: number, c: number): number {
  let h = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(c | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** yaw = 0 面向 +Z（南），yaw = π 面向 −Z（北）；我军在北侧面向 +Z 迎敌。 */
export function baseYaw(side: Faction): number {
  return side === "ally" ? 0 : Math.PI;
}

/** 兵种克制：枪克刀（swift）×1.35；刀近弓 ×1.3；盾挡箭雨 ×0.25。 */
export function counterMultiplier(attacker: UnitVariant, defender: UnitVariant): number {
  let m = 1;
  if (attacker === "spear" && (defender === "blade" || defender === "shield")) m *= 1.35;
  if ((attacker === "blade" || attacker === "shield") && defender === "archer") m *= 1.3;
  if (attacker === "archer" && defender === "shield") m *= 0.25;
  return m;
}

function slotFor(formation: Formation, i: number, squadIndex: number, side: Faction): { lx: number; lz: number } {
  let lx: number;
  let lz: number;
  if (formation === "line") {
    const file = i % 6;
    const rank = Math.floor(i / 6);
    lx = (file - 2.5) * 1.15;
    lz = rank * 1.3;
  } else {
    const file = i % 4;
    const rank = Math.floor(i / 4);
    lx = (file - 1.5) * 2.0 + (rank % 2 ? 0.85 : 0);
    lz = rank * 2.2;
  }
  // 确定性的轻微散开，避免队列像棋子一样死板。
  const salt = side === "ally" ? 7 : 23;
  lx += (hash3(squadIndex + 1, i + 3, salt) - 0.5) * 0.36;
  lz += (hash3(squadIndex + 5, i + 11, salt) - 0.5) * 0.3;
  return { lx, lz };
}

function updateUnitPositions(q: BattleSquad): void {
  const back = q.side === "ally" ? -1 : 1; // 纵深向后：我军 −Z，敌军 +Z
  for (const u of q.units) {
    if (!u.alive) continue;
    u.x = q.anchorX + u.lx;
    u.z = q.anchorZ + back * u.lz;
    u.yaw = q.yaw;
  }
}

function makeArmy(side: Faction, plan: readonly SquadPlan[]): BattleArmy {
  const tag = side === "ally" ? "a" : "e";
  const lineZ = side === "ally" ? BATTLE_FIELD.allyLineZ : BATTLE_FIELD.enemyLineZ;
  const back = side === "ally" ? -1 : 1;
  const squads: BattleSquad[] = plan.map((p, index) => {
    const anchorX = BATTLE_FIELD.cx + p.x;
    const anchorZ = lineZ + back * p.row * ROW_DEPTH;
    const q: BattleSquad = {
      id: `bt-${tag}-${index}`,
      side,
      faction: side,
      index,
      type: p.type,
      variant: p.variant,
      formation: p.formation,
      initial: BATTLE_SQUAD_SIZE,
      alive: BATTLE_SQUAD_SIZE,
      morale: 100,
      state: p.type === "archer" ? "volley" : p.type === "banner" ? "hold" : "march",
      anchorX,
      anchorZ,
      homeX: anchorX,
      homeZ: anchorZ,
      yaw: baseYaw(side),
      target: null,
      engagedWith: null,
      kills: 0,
      losses: 0,
      dmg: 0,
      volleyTimer: 0.7,
      engagedAt: null,
      units: [],
    };
    for (let i = 0; i < BATTLE_SQUAD_SIZE; i++) {
      const slot = slotFor(p.formation, i, index, side);
      q.units.push({
        id: `bt-${tag}-${index}-${i}`,
        squadId: q.id,
        side,
        index: i,
        variant: p.variant,
        alive: true,
        lx: slot.lx,
        lz: slot.lz,
        x: anchorX + slot.lx,
        z: anchorZ + back * slot.lz,
        yaw: baseYaw(side),
        phase: hash3(index + 17, i + 1, side === "ally" ? 3 : 19),
      });
    }
    return q;
  });
  return {
    side,
    faction: side,
    label: side === "ally" ? "我军" : "敌军",
    total: squads.reduce((n, q) => n + q.initial, 0),
    alive: squads.reduce((n, q) => n + q.alive, 0),
    losses: 0,
    fled: 0,
    morale: 100,
    routed: false,
    kills: 0,
    squads,
  };
}

export function createBattle(): BattleState {
  const ally = makeArmy("ally", ALLY_SQUAD_PLAN);
  const enemy = makeArmy("enemy", ENEMY_SQUAD_PLAN);
  const units: BattleUnit[] = [];
  for (const q of ally.squads) units.push(...q.units);
  for (const q of enemy.squads) units.push(...q.units);
  return {
    time: 0,
    tick: 0,
    round: 0,
    acc: 0,
    roundTimer: 0,
    phase: "advance",
    winner: null,
    armies: { ally, enemy },
    units,
    events: [],
    eventSeq: 0,
    contactEvents: 0,
    volleyEvents: 0,
    casualties: { ally: 0, enemy: 0 },
  };
}

function pushEvent(s: BattleState, ev: Omit<BattleEvent, "seq" | "t">): void {
  const full: BattleEvent = { seq: ++s.eventSeq, t: s.time, ...ev };
  s.events.push(full);
  if (s.events.length > 240) s.events.splice(0, s.events.length - 240);
}

function foeOf(s: BattleState, side: Faction): BattleArmy {
  return side === "ally" ? s.armies.enemy : s.armies.ally;
}

function bannerAura(army: BattleArmy): number {
  for (const q of army.squads) {
    if (q.type === "banner" && q.alive > 0 && q.state !== "rout" && q.state !== "spent") return 1.12;
  }
  return 1;
}

function nearestFoe(q: BattleSquad, foe: BattleArmy): BattleSquad | null {
  let best: BattleSquad | null = null;
  let bestScore = Infinity;
  for (const e of foe.squads) {
    if (e.alive <= 0 || e.state === "spent" || e.state === "rout") continue;
    const score = Math.abs(e.anchorX - q.anchorX) + 0.4 * Math.abs(e.anchorZ - q.anchorZ) + e.index * 1e-4;
    if (score < bestScore) {
      bestScore = score;
      best = e;
    }
  }
  return best;
}

function nearestInContact(q: BattleSquad, foe: BattleArmy): BattleSquad | null {
  const r2 = BATTLE_TUNING.contactRange * BATTLE_TUNING.contactRange;
  let best: BattleSquad | null = null;
  let bestD2 = r2 + 1e-9;
  for (const e of foe.squads) {
    if (e.alive <= 0 || e.state === "spent" || e.state === "rout") continue;
    const dx = e.anchorX - q.anchorX;
    const dz = e.anchorZ - q.anchorZ;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD2) {
      bestD2 = d2;
      best = e;
    }
  }
  return best;
}

function pickCasualty(q: BattleSquad): BattleUnit | null {
  // 前排先倒下（我军靠 +Z 一侧，敌军靠 −Z 一侧），同深按编号小者优先。
  let best: BattleUnit | null = null;
  for (const u of q.units) {
    if (!u.alive) continue;
    if (!best) {
      best = u;
      continue;
    }
    if (q.side === "ally" ? u.z > best.z + 1e-9 : u.z < best.z - 1e-9) best = u;
  }
  return best;
}

function routSquad(s: BattleState, q: BattleSquad): void {
  if (q.state === "rout" || q.state === "spent") return;
  q.state = "rout";
  q.engagedWith = null;
  q.target = null;
  q.yaw = baseYaw(q.side) + Math.PI; // 背身撤退
  const army = s.armies[q.side];
  army.morale = clamp(army.morale - BATTLE_TUNING.squadRoutMorale, 0, 100);
  q.morale = clamp(q.morale * 0.4, 0, 100);
  pushEvent(s, { kind: "rout", side: q.side, squad: q.id, x: round2(q.anchorX), z: round2(q.anchorZ) });
}

function squadMorale(army: BattleArmy, q: BattleSquad): number {
  const strength = q.alive / q.initial;
  return clamp(army.morale * 0.6 + strength * 40, 0, 100);
}

function applyKills(s: BattleState, killerArmy: BattleArmy, victimArmy: BattleArmy, victim: BattleSquad, killer: BattleSquad | null): number {
  let killed = 0;
  const T = BATTLE_TUNING;
  while (victim.alive > 0 && victim.dmg >= T.killThreshold - 1e-9) {
    victim.dmg -= T.killThreshold;
    if (victim.dmg < 0) victim.dmg = 0;
    const unit = pickCasualty(victim);
    if (!unit) break;
    unit.alive = false;
    victim.alive--;
    victim.losses++;
    if (killer) killer.kills++;
    killerArmy.kills++;
    victimArmy.alive--;
    victimArmy.losses++;
    s.casualties[victim.side]++;
    victimArmy.morale = clamp(victimArmy.morale - T.lossMorale, 0, 100);
    killerArmy.morale = clamp(killerArmy.morale + T.killMoraleBonus, 0, 100);
    killed++;
    pushEvent(s, {
      kind: "casualty",
      side: victim.side,
      squad: victim.id,
      unit: unit.id,
      target: killer ? killer.id : undefined,
      x: round2(unit.x),
      z: round2(unit.z),
    });
    if (victim.alive === 0) {
      victim.state = "spent";
      victim.engagedWith = null;
      victim.target = null;
      victimArmy.morale = clamp(victimArmy.morale - T.squadLostMorale, 0, 100);
    } else if (victim.alive <= T.routAt && victim.state !== "rout") {
      routSquad(s, victim);
    }
  }
  victim.morale = squadMorale(victimArmy, victim);
  return killed;
}

function fireVolley(s: BattleState, army: BattleArmy, q: BattleSquad, foe: BattleArmy): void {
  const T = BATTLE_TUNING;
  const cands: BattleSquad[] = [];
  for (const e of foe.squads) {
    if (e.alive <= 0 || e.state === "spent" || e.state === "rout") continue;
    const dx = e.anchorX - q.anchorX;
    const dz = e.anchorZ - q.anchorZ;
    if (dx * dx + dz * dz <= T.archerRange * T.archerRange) cands.push(e);
  }
  if (cands.length === 0) return;
  const pick = cands[Math.floor(hash3(q.index + 1, s.tick + 1, q.side === "ally" ? 11 : 29) * cands.length) % cands.length];
  const dmg = q.alive * T.arrowPower * counterMultiplier("archer", pick.variant) * bannerAura(army);
  s.volleyEvents++;
  pushEvent(s, { kind: "volley", side: q.side, squad: q.id, target: pick.id, x: round2(pick.anchorX), z: round2(pick.anchorZ) });
  pick.dmg += dmg;
  applyKills(s, army, foe, pick, q);
}

function resolveMelee(s: BattleState): void {
  s.round++;
  const T = BATTLE_TUNING;
  const byId = new Map<string, BattleSquad>();
  for (const q of s.armies.ally.squads) byId.set(q.id, q);
  for (const q of s.armies.enemy.squads) byId.set(q.id, q);
  const hits: { attacker: BattleSquad; target: BattleSquad; dmg: number; attackerArmy: BattleArmy; victimArmy: BattleArmy }[] = [];
  for (const side of ["ally", "enemy"] as const) {
    const army = s.armies[side];
    const foe = foeOf(s, side);
    const aura = bannerAura(army);
    const moraleF = 0.65 + 0.35 * clamp(army.morale, 0, 100) / 100;
    for (const q of army.squads) {
      if (q.alive <= 0 || q.state === "spent" || q.state === "rout" || !q.engagedWith) continue;
      const t = byId.get(q.engagedWith);
      if (!t || t.alive <= 0 || t.state === "rout" || t.state === "spent") continue;
      const dmg = q.alive * BASE_POWER[q.variant] * counterMultiplier(q.variant, t.variant) * moraleF * aura * T.roundDamage;
      hits.push({ attacker: q, target: t, dmg, attackerArmy: army, victimArmy: foe });
    }
  }
  for (const h of hits) {
    const t = h.target;
    if (t.alive <= 0 || t.state === "rout" || t.state === "spent") continue;
    t.dmg += h.dmg;
    applyKills(s, h.attackerArmy, h.victimArmy, t, h.attacker);
  }
}

function tickSquad(s: BattleState, army: BattleArmy, foe: BattleArmy, q: BattleSquad): void {
  const T = BATTLE_TUNING;
  if (q.state === "spent" || q.alive <= 0) return;
  if (q.state === "rout") {
    // 溃兵背身离场：我军退向北侧，敌军退向南侧。
    const dir = q.side === "ally" ? -1 : 1;
    q.anchorZ += dir * T.routSpeed * BATTLE_STEP;
    const limit = q.side === "ally" ? BATTLE_FIELD.allyRoutZ : BATTLE_FIELD.enemyRoutZ;
    if ((dir < 0 && q.anchorZ <= limit) || (dir > 0 && q.anchorZ >= limit)) {
      for (const u of q.units) u.alive = false;
      army.alive -= q.alive;
      army.fled += q.alive;
      q.alive = 0;
      q.state = "spent";
    } else {
      updateUnitPositions(q);
    }
    return;
  }

  const contact = nearestInContact(q, foe);
  if (contact) {
    if (q.engagedWith !== contact.id) {
      const first = q.engagedWith === null;
      q.engagedWith = contact.id;
      if (q.state !== "engage") {
        q.state = "engage";
        q.engagedAt = s.time;
      }
      if (first) {
        s.contactEvents++;
        pushEvent(s, { kind: "contact", side: q.side, squad: q.id, target: contact.id, x: round2(q.anchorX), z: round2(q.anchorZ) });
        if (s.phase === "advance") s.phase = "clash";
      }
    }
    q.yaw = Math.atan2(contact.anchorX - q.anchorX, contact.anchorZ - q.anchorZ);
    for (const u of q.units) if (u.alive) u.yaw = q.yaw;
    q.morale = squadMorale(army, q);
    return;
  }

  // 接触解除（目标溃散/被歼）：回到本职。
  q.engagedWith = null;
  if (q.type === "archer") {
    q.state = "volley";
    q.yaw = baseYaw(q.side);
    for (const u of q.units) if (u.alive) u.yaw = q.yaw;
    q.volleyTimer -= BATTLE_STEP;
    if (q.volleyTimer <= 1e-9) {
      q.volleyTimer += T.volleyInterval;
      fireVolley(s, army, q, foe);
    }
    q.morale = squadMorale(army, q);
    return;
  }
  if (q.type === "banner") {
    q.state = "hold";
    q.yaw = baseYaw(q.side);
    for (const u of q.units) if (u.alive) u.yaw = q.yaw;
    return;
  }

  // 刀 / 枪队：向最近的敌军推进，停在接触圈上。
  q.state = "march";
  const target = nearestFoe(q, foe);
  if (!target) {
    q.target = null;
    q.yaw = baseYaw(q.side);
    return;
  }
  q.target = target.id;
  let dx = q.anchorX - target.anchorX;
  let dz = q.anchorZ - target.anchorZ;
  let d = Math.hypot(dx, dz);
  if (d < 1e-4) {
    dx = 0;
    dz = q.side === "ally" ? -1 : 1;
    d = 1;
  }
  const gx = target.anchorX + (dx / d) * T.contactStop;
  const gz = target.anchorZ + (dz / d) * T.contactStop;
  const mx = gx - q.anchorX;
  const mz = gz - q.anchorZ;
  const md = Math.hypot(mx, mz);
  if (md > 1e-6) {
    const stepLen = Math.min(md, T.marchSpeed * BATTLE_STEP);
    q.anchorX += (mx / md) * stepLen;
    q.anchorZ += (mz / md) * stepLen;
  }
  q.yaw = Math.atan2(target.anchorX - q.anchorX, target.anchorZ - q.anchorZ);
  updateUnitPositions(q);
  q.morale = squadMorale(army, q);
}

function endBattle(s: BattleState, winner: Faction | null): void {
  if (s.phase === "ended") return;
  s.phase = "ended";
  s.winner = winner;
  pushEvent(s, { kind: "ended", winner });
}

function checkMoraleAndEnd(s: BattleState): void {
  const T = BATTLE_TUNING;
  for (const side of ["ally", "enemy"] as const) {
    const army = s.armies[side];
    if (!army.routed && army.morale <= T.sideRoutMorale && army.alive > 0 && s.phase !== "ended") {
      army.routed = true;
      s.phase = "rout";
      pushEvent(s, { kind: "rout", side });
      for (const q of army.squads) {
        if (q.alive > 0) routSquad(s, q);
      }
    }
  }
  if (s.phase === "ended") return;
  const a = s.armies.ally;
  const e = s.armies.enemy;
  const aGone = a.alive === 0 || (a.routed && a.squads.every((q) => q.state === "spent"));
  const eGone = e.alive === 0 || (e.routed && e.squads.every((q) => q.state === "spent"));
  if (aGone && eGone) endBattle(s, null);
  else if (aGone) endBattle(s, "enemy");
  else if (eGone) endBattle(s, "ally");
}

function fixedStep(s: BattleState): void {
  s.tick++;
  s.time = s.tick * BATTLE_STEP;
  if (s.phase === "ended") return;
  for (const side of ["ally", "enemy"] as const) {
    const army = s.armies[side];
    const foe = foeOf(s, side);
    for (const q of army.squads) tickSquad(s, army, foe, q);
  }
  s.roundTimer += BATTLE_STEP;
  if (s.roundTimer >= BATTLE_TUNING.combatRound - 1e-9) {
    s.roundTimer -= BATTLE_TUNING.combatRound;
    if (s.roundTimer < 0) s.roundTimer = 0;
    resolveMelee(s);
  }
  checkMoraleAndEnd(s);
}

/** 推进会战：内部按 BATTLE_STEP 固定步长消化 dt（同一总时长 → 同一结果）。 */
export function stepBattle(s: BattleState, dt: number): void {
  if (!(dt > 0)) return;
  s.acc += dt;
  let guard = 0;
  while (s.acc >= BATTLE_STEP - 1e-12 && guard < 64) {
    s.acc -= BATTLE_STEP;
    guard++;
    fixedStep(s);
  }
  if (guard >= 64) s.acc = 0;
  if (s.acc < 0) s.acc = 0;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export interface BattleSquadSnapshot {
  id: string;
  index: number;
  side: Faction;
  faction: Faction;
  type: SquadType;
  variant: UnitVariant;
  formation: Formation;
  initial: number;
  alive: number;
  morale: number;
  state: SquadPhase;
  x: number;
  z: number;
  yaw: number;
  target: string | null;
  engagedWith: string | null;
  kills: number;
  losses: number;
  engagedAt: number | null;
  units: { id: string; index: number; faction: Faction; type: SquadType; variant: UnitVariant; alive: boolean; x: number; z: number; yaw: number; phase: number }[];
}

export interface BattleArmySnapshot {
  side: Faction;
  faction: Faction;
  label: string;
  total: number;
  initial: number;
  alive: number;
  losses: number;
  fled: number;
  morale: number;
  routed: boolean;
  kills: number;
  squads: BattleSquadSnapshot[];
}

export interface BattleSnapshot {
  enabled: boolean;
  phase: BattlePhase;
  winner: Faction | null;
  time: number;
  tick: number;
  round: number;
  field: typeof BATTLE_FIELD;
  squadCount: number;
  unitCount: number;
  contactEvents: number;
  volleyEvents: number;
  casualties: { ally: number; enemy: number };
  ally: BattleArmySnapshot;
  enemy: BattleArmySnapshot;
  events: BattleEvent[];
}

function armySnapshot(a: BattleArmy): BattleArmySnapshot {
  return {
    side: a.side,
    faction: a.faction,
    label: a.label,
    total: a.total,
    initial: a.total,
    alive: a.alive,
    losses: a.losses,
    fled: a.fled,
    morale: Math.round(a.morale * 10) / 10,
    routed: a.routed,
    kills: a.kills,
    squads: a.squads.map((q) => ({
      id: q.id,
      index: q.index,
      side: q.side,
      faction: q.faction,
      type: q.type,
      variant: q.variant,
      formation: q.formation,
      initial: q.initial,
      alive: q.alive,
      morale: Math.round(squadMorale(a, q) * 10) / 10,
      state: q.state,
      x: round2(q.anchorX),
      z: round2(q.anchorZ),
      yaw: round3(q.yaw),
      target: q.target,
      engagedWith: q.engagedWith,
      kills: q.kills,
      losses: q.losses,
      engagedAt: q.engagedAt === null ? null : round2(q.engagedAt),
      units: q.units.map((u) => ({
        id: u.id,
        index: u.index,
        faction: u.side,
        type: q.type,
        variant: u.variant,
        alive: u.alive,
        x: round2(u.x),
        z: round2(u.z),
        yaw: round3(u.yaw),
        phase: round3(u.phase),
      })),
    })),
  };
}

/** 只读快照（window.__mountain.battle 用）：每次返回全新的纯数据对象。 */
export function battleSnapshot(s: BattleState, enabled = true): BattleSnapshot {
  return {
    enabled,
    phase: s.phase,
    winner: s.winner,
    time: round2(s.time),
    tick: s.tick,
    round: s.round,
    field: BATTLE_FIELD,
    squadCount: s.armies.ally.squads.length + s.armies.enemy.squads.length,
    unitCount: s.units.length,
    contactEvents: s.contactEvents,
    volleyEvents: s.volleyEvents,
    casualties: { ...s.casualties },
    ally: armySnapshot(s.armies.ally),
    enemy: armySnapshot(s.armies.enemy),
    events: s.events.slice(-48).map((e) => ({ ...e })),
  };
}

/** 顶部战况条用的轻量摘要（每帧调用，不分配整份快照）。 */
export function battleHudSummary(s: BattleState): { allyAlive: number; enemyAlive: number; allyMorale: number; enemyMorale: number; phase: BattlePhase; winner: Faction | null } {
  return {
    allyAlive: s.armies.ally.alive,
    enemyAlive: s.armies.enemy.alive,
    allyMorale: Math.round(s.armies.ally.morale),
    enemyMorale: Math.round(s.armies.enemy.morale),
    phase: s.phase,
    winner: s.winner,
  };
}
