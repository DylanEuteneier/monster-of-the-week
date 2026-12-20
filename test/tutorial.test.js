// @ts-check
/**
 * The tutorial's table (public/tutorial-game.js) and the flight planner
 * (public/motion.js): both pure, so they run here without a page.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playerView, createGame, clone, validate } from '../public/rules.js';
import { newTable, copyTable, nextActor, autoMove, play, botPicks, YOU } from '../public/tutorial-game.js';
import { suggest } from '../public/hints.js';
import { planFlights } from '../public/motion.js';
import { lessonsShown } from '../public/tutorial.js';

/** Play the tutorial's game to the end, as its watch mode does. */
function playThrough() {
  const table = newTable();
  for (let i = 0; i < 5000 && table.state.phase !== 'ended'; i++) {
    if (table.state.phase === 'draft') {
      if (!table.state.players[YOU].picked) play(table, YOU, /** @type {any} */ (autoMove(table, YOU)));
      botPicks(table);
      continue;
    }
    const pid = /** @type {string} */ (nextActor(table.state));
    play(table, pid, /** @type {any} */ (autoMove(table, pid)));
  }
  return table.state;
}

test('the tutorial deal plays to the end, the same way every time', () => {
  const a = playThrough(), b = playThrough();
  assert.equal(a.phase, 'ended');
  assert.deepEqual(a.result, b.result);
  assert.deepEqual(a.log, b.log);
});

test('the tutorial\'s first round shows fights with piles for the learner, and nightfall', () => {
  const log = playThrough().log.find((e) => e.round === 1)?.events ?? [];
  assert.ok(log.some((l) => / beat /.test(l)), 'a fight');
  assert.ok(log.some((l) => l.startsWith(`  ${YOU} takes a pile`)), 'a pile for the learner');
  assert.ok(log.some((l) => /^Nightfall brings/.test(l.trim())), 'nightfall');
});

test('flights: every token and cube that moved is paired from where it was to where it went', () => {
  const before = playerView(createGame({ seed: 4, players: ['Ann', 'Bob', 'Cat'] }), 'Ann');
  const after = structuredClone(before);
  const f = before.factions[0];
  const [from, to] = Object.keys(before.board).filter((l) => (before.board[l].tokens[f] ?? 0) > 0);
  // 3 cubes from Ann's supply into standing with f; 1 of them onto `to` with 1 of f's tokens from `from`.
  after.players.Ann.supply -= 3;
  after.players.Ann.standing[f] += 2;
  after.board[to].sway.Ann = (after.board[to].sway.Ann ?? 0) + 1;
  after.board[from].tokens[f] -= 1;
  after.board[to].tokens[f] += 1;
  const flights = planFlights(before, after, () => '#fff');
  const token = flights.filter((x) => x.faction === f);
  const cube = flights.filter((x) => x.owner === 'Ann');
  assert.deepEqual(token.map((x) => [x.from, x.to, x.n]), [[{ kind: 'loc', loc: from }, { kind: 'loc', loc: to }, 1]]);
  assert.deepEqual(cube.map((x) => [x.from.kind, x.to.kind, x.n]), [['supply', 'standing', 2], ['supply', 'loc', 1]]);
});

/** Round 1, the learner's moves made by `pick` (the bots' dice kept as the tutorial keeps them). @param {(table: any) => any} pick */
function roundOne(pick) {
  const table = newTable();
  while (table.state.round === 1 && table.state.phase !== 'ended') {
    if (table.state.phase === 'draft') {
      if (!table.state.players[YOU].picked) { const m = pick(table); autoMove(table, YOU); play(table, YOU, m); }
      botPicks(table);
      continue;
    }
    const pid = /** @type {string} */ (nextActor(table.state));
    if (pid === YOU) { const m = pick(table); autoMove(table, YOU); play(table, YOU, m); } else play(table, pid, /** @type {any} */ (autoMove(table, pid)));
  }
  return table.state;
}

test('following the tutorial\'s hints replays its scripted round 1 exactly', () => {
  const scripted = roundOne((t) => autoMove(copyTable(t), YOU));
  const hinted = roundOne((t) => {
    const copy = copyTable(t);
    const move = autoMove(copy, YOU);
    const hint = suggest(t.state, YOU, clone(copy.memory[YOU] ?? {}), /** @type {any} */ (move));
    assert.ok(hint && hint.why.length && hint.plan && hint.rule);
    return hint?.move;
  });
  assert.deepEqual(hinted, scripted);
});

test('a hint (the bot\'s own choice) is always a legal move', () => {
  const memory = {};
  roundOne((t) => {
    const hint = suggest(t.state, YOU, memory);
    assert.ok(hint?.move);
    assert.ok(validate(t.state, { playerId: YOU, move: hint.move }).ok, JSON.stringify(hint.move));
    return hint.move;
  });
});

test('the lessons before round 1 hold to the teaching targets (design document, F.18)', async () => {
  const stub = /** @type {any} */ ({ present: () => Promise.resolve(), render() {}, hand() {}, choose() {}, hints() {}, toast() {}, ui: {} });
  const shown = await lessonsShown(stub);
  const words = (/** @type {string} */ html) => html.replace(/<[^>]+>/g, ' ').replace(/&\w+;/g, ' ').split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length;
  assert.ok(shown.length <= 20, `${shown.length} screens before the learner's first real move`);
  const asks = shown.map((s) => (s.type === 'modal' ? s.ask : undefined));
  assert.ok(asks.findIndex(Boolean) < 4, 'something to answer by the fourth screen');
  assert.ok(asks.filter(Boolean).length >= 7, 'the two endings, the vote, the play, the fight, the spoils and nightfall are each tried');
  for (const ask of asks) if (ask) assert.equal(ask.answers.filter((a) => a.right).length, 1, ask.text);
  for (const s of shown) {
    if (s.type === 'wait') continue;
    const name = s.title || `${s.type === 'modal' ? s.stage?.key : ''}`;
    assert.ok(/class="(token|cube|sprite|card|tut-mini-card|hex)/.test(s.html) || (s.type === 'modal' && s.scene), `${name}: a picture of real pieces`);
    // A staged box shows one part at a time: count the newest. A question's reasons come after it's answered.
    const n = s.type === 'modal' ? s.stage?.n : undefined;
    const prose = [...s.html.matchAll(n ? new RegExp(`data-s="${n}">(?:(?!data-s=)[\\s\\S])*?<p>([\\s\\S]*?)</p>|<p data-s="${n}">([\\s\\S]*?)</p>`, 'g') : /<(?:p|li)\b[^>]*>([\s\S]*?)<\/(?:p|li)>/g)].map((m) => m[1] ?? m[2]).join(' ');
    const ask = s.type === 'modal' ? s.ask : undefined;
    assert.ok(words(prose) > 0 && words(prose) + words(ask?.text ?? '') <= 35, `${name} ${n ?? ''}: ${words(prose) + words(ask?.text ?? '')} words`);
    for (const a of ask?.answers ?? []) assert.ok(words(a.say) <= 25, `${name}, "${a.label}": ${words(a.say)} words`);
  }
});
