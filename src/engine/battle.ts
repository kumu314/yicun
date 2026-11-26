import type {
  ActionResult,
  BattleAction,
  BattleEvent,
  BattleMode,
  BattleSnapshot,
  BattleState,
  BattleView,
  CardDef,
  CardInstance,
  CardPreview,
  CardView,
  EnemyIntent,
  RejectionReason,
  Stance,
} from './types.ts';
import { STANCES } from './types.ts';
import { ContentError, parseBattleContent } from './content.ts';
import {
  computeDamage,
  distanceLabel,
  energyCap,
  energyOf,
  intentText,
  rangeLabel,
  stepDistance,
} from './rules.ts';

export interface StartOptions {
  content: unknown;
  mode?: BattleMode;
  seed?: number;
  school?: string;
  battleId?: string;
}

export function start(options: StartOptions): BattleState {
  const content = parseBattleContent(options.content);
  const mode = options.mode ?? 'tutorial';
  const seed = options.seed ?? 1;
  const initial = content.initial;
  const stance = initial.stance;
  const cap = energyCap(stance);
  let energySpent = 0;
  if (initial.energy !== undefined) {
    if (initial.energy > cap) {
      throw new ContentError(`起始能量 ${initial.energy} 超过${stance}上限 ${cap}`);
    }
    energySpent = cap - initial.energy;
  }

  let seq = 0;
  const instances = (cardIds: readonly string[]): CardInstance[] =>
    cardIds.map((cardId) => ({ instanceId: `${cardId}#${++seq}`, cardId }));

  return {
    setup: {
      mode,
      seed,
      ...(options.school === undefined ? {} : { school: options.school }),
      battleId: options.battleId ?? `${mode}:${seed}:${options.school ?? 'none'}`,
      content,
    },
    turn: initial.turn ?? 1,
    phase: 'player',
    distance: initial.distance,
    playerHp: initial.playerHp,
    playerMaxHp: initial.playerHp,
    enemyHp: initial.enemyHp,
    enemyMaxHp: initial.enemyHp,
    stance,
    energySpent,
    hand: instances(initial.hand),
    drawPile: instances(initial.drawPile ?? []),
    discardPile: instances(initial.discardPile ?? []),
    enemyRooted: initial.enemyRooted ?? false,
    intentIndex: 0,
    playedThisTurn: 0,
    adjustUsed: false,
    result: null,
    lastAttackDamageBeforeHpClamp: null,
    log: [],
    eventSeq: 1,
    undoStack: [],
    retries: 0,
  };
}

export function dispatch(state: BattleState, action: BattleAction): ActionResult {
  switch (action.type) {
    case 'chooseStance':
      return chooseStance(state, action.stance);
    case 'play':
      return playCard(state, action.cardInstanceId);
    case 'adjustDistance':
      return adjustDistance(state, action.direction);
    case 'undo':
      return undo(state);
    case 'endTurn':
      return endTurn(state);
    case 'pickReward':
      return reject(state, 'notAvailable', '首战版本尚未开放奖励选卡');
    case 'retryBattle':
    case 'restart':
      return reset(state);
    default:
      return reject(state, 'unknownAction', '未识别的动作');
  }
}

export function view(state: BattleState): BattleView {
  const cards = cardMap(state);
  const intent = currentIntent(state);
  const rooted = state.enemyRooted;
  const predictedDistance = rooted ? state.distance : stepDistance(state.distance, intent.movement);
  const enemy = enemyOf(state);
  return {
    battleId: `${state.setup.battleId}@${state.retries}`,
    turn: state.turn,
    phase: state.phase,
    distance: state.distance,
    playerHp: state.playerHp,
    playerMaxHp: state.playerMaxHp,
    enemyHp: state.enemyHp,
    enemyMaxHp: state.enemyMaxHp,
    stance: state.stance,
    energy: energyOf(state),
    energyCap: energyCap(state.stance),
    enemyRooted: rooted,
    enemy: { id: enemy.id, weapon: enemy.weapon, range: [...enemy.range] },
    intent: {
      movement: intent.movement,
      damage: intent.damage,
      ...(intent.note === undefined ? {} : { note: intent.note }),
      text: intentText(intent),
      predictedDistance,
      predictedHit: enemy.range.includes(predictedDistance),
      rooted,
    },
    hand: state.hand.map((instance) => {
      const card = cards.get(instance.cardId);
      if (!card) throw new Error(`卡牌定义缺失：${instance.cardId}`);
      const blocked = playability(state, card);
      const cardView: CardView = {
        instanceId: instance.instanceId,
        cardId: card.id,
        name: card.name,
        weapon: card.weapon,
        cost: card.cost,
        baseDamage: card.baseDamage,
        range: [...card.range],
        playable: blocked === null,
        ...(blocked === null ? { preview: previewPlay(state, card) } : { rejection: blocked.reason, detail: blocked.detail }),
      };
      return cardView;
    }),
    canUndo: state.phase === 'player' && state.result === null && state.undoStack.length > 0,
    result: state.result,
    log: structuredClone(state.log),
  };
}

function chooseStance(state: BattleState, stance: Stance): ActionResult {
  if (state.phase === 'over') return reject(state, 'battleOver', '战斗已结束');
  if (!(STANCES as readonly string[]).includes(stance)) {
    return reject(state, 'stanceInvalid', `未知的劲：${String(stance)}`);
  }
  if (state.playedThisTurn > 0) {
    return reject(state, 'cannotChangeStance', '本回合已出牌，不能再换劲');
  }
  if (state.stance === stance) return { accepted: true, state, events: [] };

  const next = structuredClone(state);
  next.stance = stance;
  const hp = hpOf(next);
  addEvent(next, {
    actor: 'player',
    kind: 'stance',
    distanceBefore: next.distance,
    distanceAfter: next.distance,
    damage: 0,
    hpBefore: hp,
    hpAfter: hp,
    note: `选择${stance}，本回合 ${energyCap(stance)} 点能量`,
  });
  return { accepted: true, state: next, events: [next.log[next.log.length - 1]] };
}

function playCard(state: BattleState, cardInstanceId: string): ActionResult {
  if (state.phase === 'over') return reject(state, 'battleOver', '战斗已结束');
  if (state.stance === null) return reject(state, 'stanceNotChosen', '先选择本回合的劲');
  const index = state.hand.findIndex((instance) => instance.instanceId === cardInstanceId);
  if (index === -1) return reject(state, 'cardNotInHand', '手牌中没有这张牌');

  const instance = state.hand[index];
  const card = cardMap(state).get(instance.cardId);
  if (!card) throw new Error(`卡牌定义缺失：${instance.cardId}`);

  const blocked = playability(state, card);
  if (blocked !== null) return reject(state, blocked.reason, blocked.detail);

  const next = structuredClone(state);
  next.undoStack.push(snapshotOf(state));

  const distanceBefore = next.distance;
  next.hand.splice(index, 1);
  next.discardPile.push(instance);
  next.energySpent += card.cost;
  next.playedThisTurn += 1;

  const enemy = enemyOf(next);
  const { damage, advantage } = computeDamage({
    cardRange: card.range,
    enemyRange: enemy.range,
    distance: distanceBefore,
    stance: next.stance,
    baseDamage: card.baseDamage,
    ...(card.bonusWhenRangeAdvantage === undefined
      ? {}
      : { bonusWhenRangeAdvantage: card.bonusWhenRangeAdvantage }),
  });

  const hpBefore = hpOf(next);
  next.enemyHp = Math.max(0, next.enemyHp - damage);
  next.lastAttackDamageBeforeHpClamp = damage;

  const notes: string[] = [];
  if (advantage) notes.push('距离优势 +2');
  if (next.enemyHp === 0) {
    next.phase = 'over';
    next.result = 'win';
    next.undoStack = [];
    notes.push('一击致命，敌方行动取消');
  } else {
    switch (card.afterHit ?? 'stay') {
      case 'rootEnemy':
        next.enemyRooted = true;
        notes.push('定身：敌方本回合无法移位');
        break;
      case 'retreatOne':
        next.distance = stepDistance(next.distance, 'retreatOne');
        notes.push('退一格');
        break;
      case 'advanceOne':
        next.distance = stepDistance(next.distance, 'advanceOne');
        notes.push('进一格');
        break;
      case 'stay':
        break;
    }
  }

  addEvent(next, {
    actor: 'player',
    kind: 'play',
    cardInstanceId: instance.instanceId,
    cardId: card.id,
    distanceBefore,
    distanceAfter: next.distance,
    damage,
    hit: true,
    hpBefore,
    hpAfter: hpOf(next),
    ...(notes.length === 0 ? {} : { note: notes.join('；') }),
  });
  if (next.result !== null) addResultEvent(next);
  return { accepted: true, state: next, events: next.log.slice(state.log.length) };
}

function adjustDistance(state: BattleState, direction: 'near' | 'far'): ActionResult {
  if (state.phase === 'over') return reject(state, 'battleOver', '战斗已结束');
  if (state.setup.mode === 'tutorial') {
    return reject(state, 'adjustNotAvailable', '教学局不提供通用调距');
  }
  if (state.stance === null) return reject(state, 'stanceNotChosen', '先选择本回合的劲');
  if (state.adjustUsed) return reject(state, 'adjustAlreadyUsed', '本回合已调过距');
  if (energyOf(state) < 1) return reject(state, 'notEnoughEnergy', '能量不足：调距需要 1 点');
  if (direction !== 'near' && direction !== 'far') {
    return reject(state, 'unknownAction', `未知的调距方向：${String(direction)}`);
  }

  const movement = direction === 'near' ? 'advanceOne' : 'retreatOne';
  const target = stepDistance(state.distance, movement);
  if (target === state.distance) {
    return reject(state, 'distanceBoundary', `已在${distanceLabel(state.distance)}，无法再${direction === 'near' ? '进' : '退'}`);
  }

  const next = structuredClone(state);
  next.undoStack.push(snapshotOf(state));
  const distanceBefore = next.distance;
  next.distance = target;
  next.energySpent += 1;
  next.adjustUsed = true;
  const hp = hpOf(next);
  addEvent(next, {
    actor: 'player',
    kind: 'adjustDistance',
    distanceBefore,
    distanceAfter: target,
    damage: 0,
    hpBefore: hp,
    hpAfter: hp,
    note: direction === 'near' ? '前进一格' : '后退一格',
  });
  return { accepted: true, state: next, events: [next.log[next.log.length - 1]] };
}

function undo(state: BattleState): ActionResult {
  if (state.phase === 'over') return reject(state, 'battleOver', '战斗已结束，撤销边界已关闭');
  if (state.undoStack.length === 0) return reject(state, 'nothingToUndo', '本回合没有可撤销的动作');

  const snapshot = state.undoStack[state.undoStack.length - 1];
  const restored = structuredClone(snapshot) as BattleState;
  return {
    accepted: true,
    state: {
      ...restored,
      setup: state.setup,
      stance: state.stance,
      undoStack: state.undoStack.slice(0, -1),
    },
    events: [],
  };
}

function endTurn(state: BattleState): ActionResult {
  if (state.phase === 'over') return reject(state, 'battleOver', '战斗已结束');

  const next = structuredClone(state);
  next.undoStack = [];
  const logStart = next.log.length;
  const intent = currentIntent(next);
  const enemy = enemyOf(next);
  const hpBefore = hpOf(next);

  if (next.enemyRooted) {
    addEvent(next, {
      actor: 'enemy',
      kind: 'enemyRooted',
      distanceBefore: next.distance,
      distanceAfter: next.distance,
      damage: 0,
      hit: false,
      hpBefore,
      hpAfter: hpBefore,
      note: '定身生效：取消本回合位移',
    });
  } else if (intent.movement !== 'stay') {
    const distanceBefore = next.distance;
    next.distance = stepDistance(next.distance, intent.movement);
    addEvent(next, {
      actor: 'enemy',
      kind: 'enemyMove',
      distanceBefore,
      distanceAfter: next.distance,
      damage: 0,
      hpBefore,
      hpAfter: hpBefore,
      note: intent.movement === 'advanceOne' ? '进一格' : '退一格',
    });
  }

  if (enemy.range.includes(next.distance)) {
    const damage = intent.damage;
    next.playerHp = Math.max(0, next.playerHp - damage);
    addEvent(next, {
      actor: 'enemy',
      kind: 'enemyAttack',
      distanceBefore: next.distance,
      distanceAfter: next.distance,
      damage,
      hit: true,
      hpBefore,
      hpAfter: hpOf(next),
      note: '命中',
    });
    if (next.playerHp === 0) {
      next.phase = 'over';
      next.result = 'lose';
    }
  } else {
    addEvent(next, {
      actor: 'enemy',
      kind: 'enemyMiss',
      distanceBefore: next.distance,
      distanceAfter: next.distance,
      damage: 0,
      hit: false,
      hpBefore,
      hpAfter: hpOf(next),
      note: '够不着，攻击落空',
    });
  }

  next.enemyRooted = false;

  if (next.result !== null) {
    addResultEvent(next);
    return { accepted: true, state: next, events: next.log.slice(logStart) };
  }

  next.turn += 1;
  next.stance = null;
  next.energySpent = 0;
  next.playedThisTurn = 0;
  next.adjustUsed = false;
  next.intentIndex = (next.intentIndex + 1) % enemy.intents.length;
  return { accepted: true, state: next, events: next.log.slice(logStart) };
}

function reset(state: BattleState): ActionResult {
  const next = start({
    content: state.setup.content,
    mode: state.setup.mode,
    seed: state.setup.seed,
    ...(state.setup.school === undefined ? {} : { school: state.setup.school }),
    battleId: state.setup.battleId,
  });
  next.retries = state.retries + 1;
  return { accepted: true, state: next, events: [] };
}

function playability(state: BattleState, card: CardDef): { reason: RejectionReason; detail: string } | null {
  if (state.phase === 'over') return { reason: 'battleOver', detail: '战斗已结束' };
  if (state.stance === null) return { reason: 'stanceNotChosen', detail: '先选择本回合的劲' };
  if (!card.range.includes(state.distance)) {
    return {
      reason: 'outOfRange',
      detail: `${card.name}只能在${rangeLabel(card.range)}使用，当前是${distanceLabel(state.distance)}`,
    };
  }
  const energy = energyOf(state);
  if (energy < card.cost) {
    return { reason: 'notEnoughEnergy', detail: `能量不足：需要 ${card.cost}，剩余 ${energy}` };
  }
  return null;
}

function previewPlay(state: BattleState, card: CardDef): CardPreview {
  const enemy = enemyOf(state);
  const { damage, advantage } = computeDamage({
    cardRange: card.range,
    enemyRange: enemy.range,
    distance: state.distance,
    stance: state.stance,
    baseDamage: card.baseDamage,
    ...(card.bonusWhenRangeAdvantage === undefined
      ? {}
      : { bonusWhenRangeAdvantage: card.bonusWhenRangeAdvantage }),
  });
  const lethal = damage >= state.enemyHp;
  const movement = card.afterHit === 'retreatOne' || card.afterHit === 'advanceOne' ? card.afterHit : 'stay';
  return {
    damage,
    distanceAfter: lethal ? state.distance : stepDistance(state.distance, movement),
    lethal,
    advantage,
  };
}

function currentIntent(state: BattleState): EnemyIntent {
  const intents = enemyOf(state).intents;
  return intents[state.intentIndex % intents.length];
}

function enemyOf(state: BattleState) {
  return state.setup.content.initial.enemy;
}

function cardMap(state: BattleState): Map<string, CardDef> {
  return new Map(state.setup.content.cards.map((card) => [card.id, card]));
}

function hpOf(state: BattleState) {
  return { player: state.playerHp, enemy: state.enemyHp };
}

function snapshotOf(state: BattleState): BattleSnapshot {
  const clone = structuredClone(state) as Partial<BattleState>;
  delete clone.setup;
  delete clone.stance;
  delete clone.undoStack;
  return clone as BattleSnapshot;
}

function addEvent(next: BattleState, event: Omit<BattleEvent, 'id' | 'turn'>): BattleEvent {
  const full: BattleEvent = { id: `evt-${next.eventSeq}`, turn: next.turn, ...event };
  next.eventSeq += 1;
  next.log.push(full);
  return full;
}

function addResultEvent(next: BattleState): void {
  const hp = hpOf(next);
  addEvent(next, {
    actor: 'system',
    kind: 'result',
    distanceBefore: next.distance,
    distanceAfter: next.distance,
    damage: 0,
    hit: true,
    hpBefore: hp,
    hpAfter: hp,
    ...(next.result === null ? {} : { result: next.result }),
    note: next.result === 'win' ? '战斗胜利' : '战斗失败',
  });
}

function reject(state: BattleState, reason: RejectionReason, detail: string): ActionResult {
  return { accepted: false, state, reason, detail, events: [] };
}
