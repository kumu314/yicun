import type {
  BattleContent,
  CardDef,
  CardEffect,
  ContentInitial,
  Distance,
  EnemyDef,
  EnemyIntent,
  Movement,
  Stance,
} from './types.ts';
import { STANCES, STANCE_ENERGY } from './types.ts';
import { isDistance } from './rules.ts';

export class ContentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ContentError';
  }
}

const MOVEMENTS: readonly Movement[] = ['advanceOne', 'retreatOne', 'stay'];
const CARD_EFFECTS: readonly CardEffect[] = [...MOVEMENTS, 'rootEnemy'];

export function parseBattleContent(raw: unknown): BattleContent {
  const root = record(raw, '战斗数据');
  const version = number(root.version, 'version');
  const cardsRaw = array(root.cards, 'cards');
  if (cardsRaw.length === 0) throw new ContentError('cards 不能为空');

  const cards = cardsRaw.map((card, index) => parseCard(card, `cards[${index}]`));
  const ids = new Set<string>();
  for (const card of cards) {
    if (ids.has(card.id)) throw new ContentError(`重复的卡牌定义：${card.id}`);
    ids.add(card.id);
  }

  const initial = parseInitial(root.initial);
  for (const id of [...initial.hand, ...(initial.drawPile ?? []), ...(initial.discardPile ?? [])]) {
    if (!ids.has(id)) throw new ContentError(`起始牌缺少卡牌定义：${id}`);
  }

  return { version, initial, cards };
}

function parseCard(raw: unknown, path: string): CardDef {
  const card = record(raw, path);
  const afterHit = card.afterHit === undefined ? undefined : effect(card.afterHit, `${path}.afterHit`);
  return {
    id: text(card.id, `${path}.id`),
    name: text(card.name, `${path}.name`),
    weapon: text(card.weapon, `${path}.weapon`),
    range: distances(card.range, `${path}.range`),
    cost: count(card.cost, `${path}.cost`),
    baseDamage: count(card.baseDamage, `${path}.baseDamage`),
    ...(afterHit === undefined ? {} : { afterHit }),
    ...(card.bonusWhenRangeAdvantage === undefined
      ? {}
      : { bonusWhenRangeAdvantage: count(card.bonusWhenRangeAdvantage, `${path}.bonusWhenRangeAdvantage`) }),
  };
}

function parseInitial(raw: unknown): ContentInitial {
  const initial = record(raw, 'initial');
  const playerHp = positive(initial.playerHp, 'initial.playerHp');
  const enemyHp = positive(initial.enemyHp, 'initial.enemyHp');
  if (!isDistance(initial.distance)) throw new ContentError(`initial.distance 越界：${String(initial.distance)}`);

  const stance = parseStance(initial.stance);
  const energy =
    initial.energy === undefined ? undefined : count(initial.energy, 'initial.energy');
  if (energy !== undefined) {
    if (stance === null) throw new ContentError('initial.energy 需要先有 initial.stance');
    const cap = STANCE_ENERGY[stance];
    if (energy > cap) throw new ContentError(`initial.energy 超过${stance}上限：${energy} > ${cap}`);
  }

  const turn = initial.turn === undefined ? 1 : integer(initial.turn, 'initial.turn');
  if (turn < 1) throw new ContentError(`initial.turn 必须从 1 开始：${turn}`);

  return {
    turn,
    playerHp,
    enemyHp,
    distance: initial.distance,
    stance,
    ...(energy === undefined ? {} : { energy }),
    ...(initial.enemyRooted === undefined
      ? {}
      : { enemyRooted: boolean(initial.enemyRooted, 'initial.enemyRooted') }),
    hand: cardIds(initial.hand, 'initial.hand'),
    ...(initial.drawPile === undefined ? {} : { drawPile: cardIds(initial.drawPile, 'initial.drawPile') }),
    ...(initial.discardPile === undefined
      ? {}
      : { discardPile: cardIds(initial.discardPile, 'initial.discardPile') }),
    enemy: parseEnemy(initial.enemy),
  };
}

function parseEnemy(raw: unknown): EnemyDef {
  const enemy = record(raw, 'initial.enemy');
  const intentsRaw = enemy.intents;
  const intents: EnemyIntent[] =
    intentsRaw === undefined
      ? [parseIntent(enemy, 'initial.enemy')]
      : array(intentsRaw, 'initial.enemy.intents').map((intent, index) =>
          parseIntent(intent, `initial.enemy.intents[${index}]`),
        );
  if (intents.length === 0) throw new ContentError('initial.enemy.intents 不能为空');
  return {
    id: text(enemy.id, 'initial.enemy.id'),
    weapon: text(enemy.weapon, 'initial.enemy.weapon'),
    range: distances(enemy.range, 'initial.enemy.range'),
    intents,
  };
}

function parseIntent(raw: unknown, path: string): EnemyIntent {
  const intent = record(raw, path);
  const movement = intent.movement;
  if (typeof movement !== 'string' || !MOVEMENTS.includes(movement as Movement)) {
    throw new ContentError(`${path}.movement 越界：${String(movement)}`);
  }
  const note = intent.note === undefined ? undefined : text(intent.note, `${path}.note`);
  return {
    movement: movement as Movement,
    damage: count(intent.damage, `${path}.damage`),
    ...(note === undefined ? {} : { note }),
  };
}

function parseStance(raw: unknown): Stance | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string' || !(STANCES as readonly string[]).includes(raw)) {
    throw new ContentError(`initial.stance 越界：${String(raw)}`);
  }
  return raw as Stance;
}

function distances(raw: unknown, path: string): Distance[] {
  const list = array(raw, path);
  if (list.length === 0) throw new ContentError(`${path} 不能为空`);
  return list.map((item, index) => {
    if (!isDistance(item)) throw new ContentError(`${path}[${index}] 越界：${String(item)}`);
    return item;
  });
}

function cardIds(raw: unknown, path: string): string[] {
  return array(raw, path).map((item, index) => text(item, `${path}[${index}]`));
}

function effect(raw: unknown, path: string): CardEffect {
  if (typeof raw !== 'string' || !CARD_EFFECTS.includes(raw as CardEffect)) {
    throw new ContentError(`${path} 越界：${String(raw)}`);
  }
  return raw as CardEffect;
}

function record(raw: unknown, path: string): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new ContentError(`${path} 必须是对象`);
  }
  return raw as Record<string, unknown>;
}

function array(raw: unknown, path: string): unknown[] {
  if (!Array.isArray(raw)) throw new ContentError(`${path} 必须是数组`);
  return raw;
}

function text(raw: unknown, path: string): string {
  if (typeof raw !== 'string' || raw.trim() === '') throw new ContentError(`${path} 必须是非空字符串`);
  return raw;
}

function number(raw: unknown, path: string): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) throw new ContentError(`${path} 必须是数值`);
  return raw;
}

function count(raw: unknown, path: string): number {
  const value = number(raw, path);
  if (value < 0) throw new ContentError(`${path} 不能为负数：${value}`);
  return value;
}

function integer(raw: unknown, path: string): number {
  const value = count(raw, path);
  if (!Number.isInteger(value)) throw new ContentError(`${path} 必须是整数：${value}`);
  return value;
}

function positive(raw: unknown, path: string): number {
  const value = number(raw, path);
  if (value <= 0) throw new ContentError(`${path} 必须大于 0：${value}`);
  return value;
}

function boolean(raw: unknown, path: string): boolean {
  if (typeof raw !== 'boolean') throw new ContentError(`${path} 必须是布尔值`);
  return raw;
}
