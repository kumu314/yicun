import type { BattleState, Distance, EnemyIntent, Movement, Stance } from './types.ts';
import { DISTANCE_ORDER, STANCE_ENERGY } from './types.ts';

export function isDistance(value: unknown): value is Distance {
  return typeof value === 'string' && (DISTANCE_ORDER as readonly string[]).includes(value);
}

export function distanceLabel(distance: Distance): string {
  switch (distance) {
    case 'near':
      return '近距';
    case 'middle':
      return '中距';
    case 'far':
      return '远距';
  }
}

export function rangeLabel(range: readonly Distance[]): string {
  return range.map(distanceLabel).join('、');
}

export function stepDistance(distance: Distance, movement: Movement): Distance {
  const index = DISTANCE_ORDER.indexOf(distance);
  if (movement === 'advanceOne') return DISTANCE_ORDER[Math.max(0, index - 1)];
  if (movement === 'retreatOne') return DISTANCE_ORDER[Math.min(DISTANCE_ORDER.length - 1, index + 1)];
  return distance;
}

export function energyCap(stance: Stance | null): number {
  return stance === null ? 0 : STANCE_ENERGY[stance];
}

export function energyOf(state: BattleState): number {
  return Math.max(0, energyCap(state.stance) - state.energySpent);
}

export interface DamageInput {
  cardRange: readonly Distance[];
  enemyRange: readonly Distance[];
  distance: Distance;
  stance: Stance | null;
  baseDamage: number;
  bonusWhenRangeAdvantage?: number;
}

export function computeDamage(input: DamageInput): { damage: number; advantage: boolean; stanceBonus: number } {
  const advantage =
    input.cardRange.includes(input.distance) && !input.enemyRange.includes(input.distance);
  const stanceBonus = input.stance === '强劲' ? 1 : 0;
  let damage = input.baseDamage + stanceBonus;
  if (advantage) damage += 2 + (input.bonusWhenRangeAdvantage ?? 0);
  return { damage: Math.max(0, damage), advantage, stanceBonus };
}

export function intentText(intent: EnemyIntent): string {
  const move =
    intent.movement === 'advanceOne' ? '进 1' : intent.movement === 'retreatOne' ? '退 1' : '守位';
  const attack = intent.damage > 0 ? `，再尝试造成 ${intent.damage} 点伤害` : '';
  return `${move}${attack}`;
}
