import { readFileSync } from 'node:fs';
import {
  dispatch,
  distanceLabel,
  energyOf,
  start,
  view,
  type BattleAction,
  type BattleState,
  type Stance,
} from './index.ts';

interface Route {
  name: string;
  actions: string[];
  expected: Record<string, unknown>;
}

const fixture = JSON.parse(
  readFileSync(new URL('../../fixtures/first-battle.json', import.meta.url), 'utf8'),
) as { routes: Route[]; [key: string]: unknown };

const extra: Route[] = [
  {
    name: '补充：首回合鞭枪箭斩杀',
    actions: ['play:whip', 'play:spear', 'play:arrow'],
    expected: { playerHp: 20, enemyHp: 0, distance: 'far', result: 'win', lastAttackDamageBeforeHpClamp: 7 },
  },
];

const routes = [...fixture.routes, ...extra];
const args = process.argv.slice(2);
const routeFilter = args.includes('--route') ? Number(args[args.indexOf('--route') + 1]) : null;
const asJson = args.includes('--json');

function toAction(state: BattleState, step: string): BattleAction {
  if (step.startsWith('play:')) {
    const cardId = step.slice('play:'.length);
    const instance = state.hand.find((card) => card.cardId === cardId);
    if (!instance) throw new Error(`手牌里没有 ${cardId}`);
    return { type: 'play', cardInstanceId: instance.instanceId };
  }
  if (step.startsWith('chooseStance:')) {
    return { type: 'chooseStance', stance: step.slice('chooseStance:'.length) as Stance };
  }
  if (step === 'endTurn') return { type: 'endTurn' };
  if (step === 'undo') return { type: 'undo' };
  throw new Error(`未知动作：${step}`);
}

function describe(state: BattleState): string {
  const result = state.result === 'win' ? '胜' : state.result === 'lose' ? '败' : '进行中';
  const enemy = state.setup.content.initial.enemy.id;
  return `玩家 ${state.playerHp}/${state.playerMaxHp} · ${enemy} ${state.enemyHp}/${state.enemyMaxHp} · ${distanceLabel(state.distance)} · 能量 ${energyOf(state)} · 定身 ${state.enemyRooted ? '是' : '否'} · ${result}`;
}

function check(state: BattleState, expected: Record<string, unknown>): string[] {
  const seen: Record<string, unknown> = {
    playerHp: state.playerHp,
    enemyHp: state.enemyHp,
    distance: state.distance,
    energy: energyOf(state),
    hand: state.hand.map((card) => card.cardId),
    enemyRooted: state.enemyRooted,
    result: state.result,
    lastAttackDamageBeforeHpClamp: state.lastAttackDamageBeforeHpClamp,
  };
  const failures: string[] = [];
  for (const [key, value] of Object.entries(expected)) {
    if (key === 'rejection') continue;
    if (key === 'enemyAttack') {
      const kind = [...state.log].reverse().find((event) => event.actor === 'enemy')?.kind;
      const got = kind === 'enemyAttack' ? 'hit' : kind === 'enemyMiss' ? 'miss' : String(kind);
      if (got !== value) failures.push(`enemyAttack 期望 ${value}，实际 ${got}`);
      continue;
    }
    if (JSON.stringify(seen[key]) !== JSON.stringify(value)) {
      failures.push(`${key} 期望 ${JSON.stringify(value)}，实际 ${JSON.stringify(seen[key])}`);
    }
  }
  return failures;
}

let failed = 0;
const summaries: unknown[] = [];

if (args.includes('--sample')) {
  const initial = start({ mode: 'tutorial', seed: 1, content: fixture, battleId: 'replay-sample' });
  const sample = routes.slice(0, 2).map((route) => {
    let state = start({ mode: 'tutorial', seed: 1, content: fixture, battleId: 'replay-sample' });
    let rejection: string | null = null;
    for (const step of route.actions) {
      const result = dispatch(state, toAction(state, step));
      if (!result.accepted) {
        rejection = result.reason ?? 'unknown';
        break;
      }
      state = result.state;
    }
    return { name: route.name, actions: route.actions, rejection, final: view(state) };
  });
  console.log(JSON.stringify({ ruleVersion: 'engine-0.1', initial: view(initial), routes: sample }, null, 2));
  process.exit(0);
}

routes.forEach((route, index) => {
  if (routeFilter !== null && routeFilter !== index + 1) return;
  let state = start({ mode: 'tutorial', seed: 1, content: fixture, battleId: `replay-${index + 1}` });
  let rejection: string | null = null;
  for (const step of route.actions) {
    const result = dispatch(state, toAction(state, step));
    if (!result.accepted) {
      rejection = result.reason ?? 'unknown';
      break;
    }
    state = result.state;
  }

  const failures = check(state, route.expected);
  if (route.expected.rejection !== undefined) {
    if (rejection !== route.expected.rejection) {
      failures.push(`期望被拒绝（${String(route.expected.rejection)}），实际 ${rejection ?? '接受'}`);
    }
  } else if (rejection !== null) {
    failures.push(`动作被拒绝：${rejection}`);
  }
  const ok = failures.length === 0;
  if (!ok) failed += 1;

  const label = `路线 ${index + 1} ${route.name}`;
  console.log(`${ok ? '✔' : '✘'} ${label}`);
  console.log(`  ${describe(state)}`);
  console.log(`  意图：${view(state).intent.text}`);
  for (const failure of failures) console.log(`  ! ${failure}`);
  if (route.expected.rejection !== undefined) console.log(`  拒绝原因：${rejection}`);
  console.log('');

  summaries.push({ route: label, ok, state: asJson ? state : undefined });
});

if (asJson) console.log(JSON.stringify(summaries, null, 2));
console.log(failed === 0 ? '全部路线通过样例断言' : `${failed} 条路线与样例不符`);
process.exitCode = failed === 0 ? 0 : 1;
