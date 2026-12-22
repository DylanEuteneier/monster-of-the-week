// @ts-check
/**
 * The tutorial (/tutorial): a guided walkthrough of the first draft's rules
 * (Appendix G) on a real game held in this tab, with three bots.
 *
 * Teaching order (designer, 2026-10-10; the goals first again, 2026-12-20):
 * the story; the whole game on one screen (a card's two ways, the fight, the vote,
 * nightfall), ending on how to win; one play, its fight and
 * its night on a small table; then a real round. It keeps to the teaching targets
 * in the design document (F.18; test/tutorial.test.js checks them): few words,
 * real pieces on every screen, no questions (designer, 2026-12-20), and exceptions
 * told when they first happen (the fine print lists them all).
 *
 * Ways of showing:
 * - modals, whose small tables play out by themselves;
 * - a spotlight (everything but the subject dimmed, scrolled into view) with
 *   a tooltip narrating it, for pointing at the table;
 * - moves played out, animated like any game (motion.js): the first time
 *   each kind of card play comes up, the first fight, and nightfall. Bots'
 *   other turns fast-forward (designer, 2026-10-10: cover the main card
 *   actions, then jump ahead).
 * From round 1 the learner makes every move on the real table (designer,
 * 2026-10-11): the narration names the move the deal was chosen around
 * (autoMove, as the bots play) with its reason (hints.js), and Next plays it
 * (2026-12-20), but any legal move is taken and the narration follows what
 * happens.
 * After round 1 the learner skips to the last round's fights, or plays on
 * against the bots; either way the game's end is explained from its real
 * result.
 *
 * Prototype tooling: it teaches the rules as the engine plays them and adds
 * none. Every number is read from the game's options.
 */
import { spec, factionById, locationById, cardById, describeTarget, playerView, resolveFight, clone, deckOf, printedOf, fightsDue } from './rules.js';
import { newTable, copyTable, autoMove, nextActor, play, botPicks, check, YOU, BOTS, endsPlay, beforeFights } from './tutorial-game.js';
import { suggest } from './hints.js';
import { tokenHtml, cubeHtml, hexHtml, SEAT_COLOURS } from './pieces.js';
import { flyPaths, SLOW } from './motion.js';
import { cardHtml, suitIcon } from './cards.js';
import { CLASH, tussleOn } from './fx.js';
import art from './assets/sprites.json' with { type: 'json' };

/** @typedef {import('./app.js').TableHooks} TableHooks */
/** @typedef {import('./rules.js').GameState} GameState */
/** @typedef {import('./rules.js').PlayerView} PlayerView */
/** @typedef {import('./rules.js').Move} Move */

/**
 * What a step shows. A step that shows nothing runs and the next one follows.
 * @typedef {{ type: 'modal', title: string, html: string, scene?: { from: Scene, to: Scene, focus?: string[], fight?: string }, stage?: { key: string, n: number }, buttons?: { label: string, primary?: boolean, run: () => void }[] }
 *   | { type: 'spot', target: string | string[], title: string, html: string, dwell?: number, auto?: boolean }
 *   | { type: 'wait', target: string[], title: string, html: string }} Show
 * @typedef {() => (Show | null | Promise<Show | null>)} Step
 */

const BOT_IDS = BOTS.map(([id]) => id);
/** How long each kind of step stays up when the tutorial runs itself (ms). */
const DWELL = { play: 1200, guided: 2400 };

/** @type {TableHooks} */
let hooks;

/** The runner. Everything a step may change is in `snapshot()`, so Back can undo it. */
const R = {
  table: newTable(),
  /** @type {Step[]} */
  queue: [],
  /** @type {{ table: import('./tutorial-game.js').Table, queue: Step[], taught: Record<string, boolean>, chapter: string, night: { round: number, before: GameState } | null }[]} */
  history: [],
  /** @type {Record<string, boolean>} things explained once, the first time they happen */
  taught: {},
  chapter: '',
  /** @type {{ round: number, before: GameState } | null} the board after a round's fights, kept while players take standing from it, so nightfall is told once they have (D55) */
  night: null,
  /** guided: Next by hand, the learner's moves played for them; play: runs itself, the learner moves */
  mode: /** @type {'guided' | 'play'} */ ('guided'),
  paused: false,
  busy: false,
  waiting: false,
  /** @type {ReturnType<typeof setTimeout> | null} */
  timer: null,
  /** @type {Show | null} */
  shown: null,
};

const snapshot = () => ({ table: copyTable(R.table), queue: R.queue.slice(), taught: { ...R.taught }, chapter: R.chapter, night: R.night && { round: R.night.round, before: clone(R.night.before) } });

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** @param {unknown} value */
const esc = (value) => String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch);
const F = (/** @type {string} */ f) => esc(factionById(f).name);
const L = (/** @type {string} */ l) => esc(locationById(l).name);
const who = (/** @type {string} */ pid) => (pid === YOU ? 'You' : esc(pid));
/** "plays" or "play", by who. @param {string} pid @param {string} s @param {string} [plain] */
const verb = (pid, s, plain = s.replace(/e?s$/, '')) => (pid === YOU ? plain : s);
const plural = (/** @type {number} */ n, /** @type {string} */ w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const colour = (/** @type {string} */ pid) => SEAT_COLOURS[Math.max(0, R.table.state.seating.indexOf(pid)) % SEAT_COLOURS.length];
const tokens = (/** @type {string} */ f, /** @type {number} */ n) => `<span class="tut-pieces">${Array.from({ length: n }, () => tokenHtml(f, 1)).join('')}</span>`;
const cubes = (/** @type {string} */ pid, /** @type {number} */ n) => `<span class="tut-pieces">${Array.from({ length: n }, () => cubeHtml(colour(pid), 9)).join('')}</span>`;
const view = () => playerView(R.table.state, YOU);
const opt = (/** @type {string} */ id) => Number(R.table.state.options[id]);
const rounds = () => view().rounds;

/** Your slayer group, its archetype and its faction in this game. */
function yours() {
  const v = view();
  const group = /** @type {typeof spec.slayerGroups[number]} */ (spec.slayerGroups.find((g) => g.id === v.players[YOU].group));
  const arch = /** @type {typeof spec.archetypes[number]} */ (spec.archetypes.find((a) => a.id === group.archetype));
  const faction = /** @type {string} */ (v.factions.find((f) => factionById(f).archetype === arch.id));
  return { group, arch, faction };
}

// Selectors on the table (app.js and index.html).
const SEL = {
  header: '#header',
  presence: '#board .gauge',
  factions: '#factions',
  board: '#board .map-window',
  players: '#players',
  hand: '#hand .card',
  bar: '#dock',
  supply: '#mine .chip',
  swayTab: '#sway',
  trophyTab: '#score',
  /** @param {string} loc */ hex: (loc) => `#board [data-tile="${loc}"]`,
  /** @param {string} f */ faction: (f) => `#factions .faction-row[data-faction="${f}"]`,
  /** @param {string} pid */ seat: (pid) => `#players .player[data-player="${pid}"]`,
  /** @param {string} id */ card: (id) => `#hand .card[data-card="${id}"]`,
};

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

/** @param {string} title @param {string} html @returns {Step} */
const modal = (title, html) => () => ({ type: 'modal', title, html });
/** @param {string | string[]} target @param {string} title @param {string} html @returns {Step} */
const spot = (target, title, html) => () => ({ type: 'spot', target, title, html });
/** A step that only changes the chapter shown in the tooltip. @param {string} name @returns {Step} */
const chapter = (name) => () => { R.chapter = name; return null; };
/** Put steps at the front of the queue, in order. @param {Step[]} steps */
const next = (...steps) => { R.queue.unshift(...steps); };

/** Show a game state on the table, animated (or at once; speed > 1 is faster). @param {GameState} state @param {{ instant?: boolean, speed?: number }} [o] */
const present = (state, o = {}) => hooks.present(playerView(state, YOU), BOT_IDS, o);

/** Explain something only the first time. @param {string} key */
function once(key) {
  if (R.taught[key] || R.mode !== 'guided') return false;
  R.taught[key] = true;
  return true;
}

// ---------------------------------------------------------------------------
// Scenes: a small table in a modal, made of the real assets (hexes, a faction
// row, each player's supply and trophies), where a rule is first shown with
// pieces flying as they would in play (designer, 2026-10-10: a simplified
// board teaches a rule best the first time it comes up).
// ---------------------------------------------------------------------------

/**
 * @typedef {{ loc: string, tokens: Record<string, number>, sway?: Record<string, number>, scorched?: boolean, doomed?: Record<string, number> }} SceneHex
 * @typedef {{ f: string, supply: number, sway: Record<string, number> }} SceneRow
 * @typedef {{ pid: string, supply?: number, trophies?: Record<string, number>, hand?: string[] }} ScenePlayer
 * @typedef {{ hexes?: SceneHex[], rows?: SceneRow[], players?: ScenePlayer[] }} Scene
 */

/** A run of pieces, with a count once it's long. @param {number} n @param {() => string} piece @param {number} [cap] */
const run = (n, piece, cap = 8) => (n > cap ? `${Array.from({ length: cap }, piece).join('')}<b class="tut-count">×${n >= 500 ? '∞' : n}</b>` : Array.from({ length: n }, piece).join(''));

/** A card in a scene's hand: its suit, name and printed sway, small. @param {string} id @param {boolean} [on] */
function miniCard(id, on = false) {
  if (id.startsWith('~')) return `<span class="tut-mini-card is-back" data-k="card:${id.slice(1)}"><b>?</b></span>`; // a rival's card, face down
  const c = cardById(id);
  return `<span class="tut-mini-card card-suit-${c.suit ?? 'none'}${on ? ' is-lit' : ''}" data-k="card:${id}">${suitIcon(c.suit, 1)}<b>${esc(c.name)}</b>${c.suit ? `<span class="tut-chip">+${printedOf(id)}</span>` : ''}</span>`;
}

/** A player's slayer group emblem (pixel art, 2×). @param {string} pid */
function emblem(pid) {
  const em = /** @type {Record<string, { width: number, height: number, src: string }>} */ (art.sprites)[R.table.state.players[pid]?.group ?? ''];
  return em ? `<img class="sprite" src="${esc(em.src)}" width="${em.width * 2}" height="${em.height * 2}" alt="">` : '';
}

/** A scene, its focused parts lit in the table's own way (tokens in their hover state; rows outlined; sway underlined; a lit hex, or a player's row holding a lit card, is simply not dimmed) and every part holding nothing lit dimmed. @param {Scene} sc @param {string[]} [focus] */
function sceneHtml(sc, focus = []) {
  const lit = (/** @type {string} */ k) => focus.includes(k);
  const part = (/** @type {boolean} */ on) => (focus.length && !on ? ' is-dim' : '');
  const hexes = (sc.hexes ?? []).map((h) => {
    // Tokens marked to die in this fight are drawn last in their row, crossed out.
    const rows = Object.entries(h.tokens).filter(([, n]) => n > 0).map(([f, n]) => {
      const doomed = Math.min(n, h.doomed?.[f] ?? 0);
      const state = lit(`hextok:${h.loc}:${f}`) ? 'hovered' : '';
      const t = (/** @type {boolean} */ dead) => (dead ? `<span class="tut-doomed">${tokenHtml(f, 1)}</span>` : tokenHtml(f, 1, state));
      return `<span class="piece-row" data-k="hextok:${h.loc}:${f}">${run(n - doomed, () => t(false), 6)}${Array.from({ length: doomed }, () => t(true)).join('')}</span>`;
    }).join('');
    const sway = Object.entries(h.sway ?? {}).filter(([, n]) => n > 0).map(([pid, n]) => run(n, () => cubeHtml(colour(pid), 8))).join('');
    const on = lit(`hex:${h.loc}`) || focus.some((k) => k.startsWith(`hextok:${h.loc}:`) || k === `hexsway:${h.loc}`);
    return `<div class="tut-scene-hex tut-part${h.scorched ? ' is-scorched' : ''}${part(on)}" data-k="hex:${h.loc}">${hexHtml(h.loc, 2, `${rows}<span class="piece-row${lit(`hexsway:${h.loc}`) ? ' is-lit' : ''}" data-k="hexsway:${h.loc}">${sway}</span>`)}<span class="small">${L(h.loc)}</span></div>`;
  }).join('');
  const rows = (sc.rows ?? []).map((r) => `<div class="tut-scene-row tut-part${lit(`row:${r.f}`) ? ' is-lit' : part(false)}" data-k="row:${r.f}">
      <span class="tut-scene-id">${tokenHtml(r.f, 2)}<b>${F(r.f)}</b></span>
      <span class="tut-scene-cell" data-k="rowsupply:${r.f}"><span class="tut-scene-label">supply</span>${run(r.supply, () => tokenHtml(r.f, 1))}</span>
      <span class="tut-scene-cell" data-k="rowsway:${r.f}"><span class="tut-scene-label">sway</span>${Object.entries(r.sway).filter(([, n]) => n > 0).map(([pid, n]) => `<span class="tut-scene-sway">${run(n, () => cubeHtml(colour(pid), 9))}</span>`).join('')}</span>
    </div>`).join('');
  const players = (sc.players ?? []).map((p) => `<div class="tut-scene-player tut-part${lit(`player:${p.pid}`) ? ' is-lit' : part(!!p.hand?.some((id) => lit(`card:${id.replace(/^~/, '')}`)))}" data-k="player:${p.pid}">
      <span class="tut-scene-id">${emblem(p.pid)}<span><b>${who(p.pid)}</b><span class="small muted">${esc(spec.slayerGroups.find((g) => g.id === R.table.state.players[p.pid]?.group)?.name ?? '')}</span></span></span>
      ${p.hand ? `<span class="tut-scene-cell tut-scene-hand" data-k="hand:${p.pid}"><span class="tut-scene-label">hand</span>${p.hand.map((id) => miniCard(id, lit(`card:${id.replace(/^~/, '')}`))).join('')}</span>` : ''}
      ${p.supply !== undefined ? `<span class="tut-scene-cell" data-k="supply:${p.pid}"><span class="tut-scene-label">supply</span>${run(p.supply, () => cubeHtml(colour(p.pid), 9))}</span>` : ''}
      ${p.trophies ? `<span class="tut-scene-cell" data-k="trophies:${p.pid}"><span class="tut-scene-label">trophies</span>${Object.entries(p.trophies).filter(([, n]) => n > 0).map(([f, n]) => run(n, () => tokenHtml(f, 1))).join('')}</span>` : ''}
    </div>`).join('');
  // One persistent layout: faction rows on top, the locations under them, the players under those.
  return `<div class="tut-scene">${rows}${hexes ? `<div class="tut-scene-board tut-grow" data-k="board">${hexes}</div>` : ''}${players ? `<div class="tut-scene-players tut-grow" data-k="players">${players}</div>` : ''}</div>`;
}

/**
 * Update a scene in place rather than redrawing it (designer, 2026-10-11:
 * smooth, no jumps): elements matched by their data-k key (or position) keep
 * their node, so class changes (lighting, dimming) transition; parts that are
 * new animate in quickly and the layout opens to make room.
 * @param {Element} into @param {string} html
 */
function morph(into, html) {
  const tpl = document.createElement('div');
  tpl.innerHTML = html;
  morphChildren(into, tpl);
}
/** @param {Element} a @param {Element} b */
function morphChildren(a, b) {
  const olds = [...a.childNodes];
  const keyed = new Map(olds.filter((n) => n instanceof HTMLElement && n.dataset.k).map((n) => [/** @type {HTMLElement} */ (n).dataset.k, n]));
  /** @type {Set<ChildNode>} */
  const used = new Set();
  let at = 0;
  const next = [...b.childNodes].map((nb) => {
    /** @type {ChildNode | null} */
    let na = null;
    if (nb instanceof HTMLElement && nb.dataset.k) na = keyed.get(nb.dataset.k) ?? null;
    else {
      while (at < olds.length && (used.has(olds[at]) || (olds[at] instanceof HTMLElement && /** @type {HTMLElement} */ (olds[at]).dataset.k))) at++;
      if (olds[at] && olds[at].nodeName === nb.nodeName) na = olds[at++];
    }
    if (na && na.nodeName === nb.nodeName) {
      used.add(na);
      if (na.nodeType === Node.TEXT_NODE) { if (na.textContent !== nb.textContent) na.textContent = nb.textContent; }
      else if (na instanceof Element && nb instanceof Element) {
        const entering = na.classList.contains('is-entering');
        for (const attr of [...na.attributes]) if (!nb.hasAttribute(attr.name)) na.removeAttribute(attr.name);
        for (const attr of [...nb.attributes]) if (na.getAttribute(attr.name) !== attr.value) na.setAttribute(attr.name, attr.value);
        if (entering) na.classList.add('is-entering');
        morphChildren(na, nb);
      }
      return na;
    }
    if (nb instanceof HTMLElement && (nb.classList.contains('tut-part') || nb.classList.contains('tut-grow'))) {
      nb.classList.add('is-entering');
      nb.addEventListener('animationend', () => nb.classList.remove('is-entering'), { once: true });
    }
    return nb;
  });
  for (const n of olds) if (!used.has(n)) n.remove();
  next.forEach((n, i) => { if (a.childNodes[i] !== n) a.insertBefore(n, a.childNodes[i] ?? null); });
}

/** Where each piece is in a scene, as signed changes between two scenes. @param {Scene} a @param {Scene} b */
function sceneChanges(a, b) {
  /** @type {Map<string, Map<string, number>>} piece kind → place key → change */
  const delta = new Map();
  const add = (/** @type {string} */ kind, /** @type {string} */ key, /** @type {number} */ d) => { if (!d) return; const m = delta.get(kind) ?? new Map(); m.set(key, (m.get(key) ?? 0) + d); delta.set(kind, m); };
  for (const [sc, sign] of /** @type {[Scene, number][]} */ ([[a, -1], [b, 1]])) {
    for (const h of sc.hexes ?? []) {
      for (const [f, n] of Object.entries(h.tokens)) add(`token:${f}`, `hex:${h.loc}`, sign * n);
      for (const [pid, n] of Object.entries(h.sway ?? {})) add(`cube:${pid}`, `hex:${h.loc}`, sign * n);
    }
    for (const r of sc.rows ?? []) {
      add(`token:${r.f}`, `rowsupply:${r.f}`, sign * r.supply);
      for (const [pid, n] of Object.entries(r.sway)) add(`cube:${pid}`, `rowsway:${r.f}`, sign * n);
    }
    for (const p of sc.players ?? []) {
      if (p.supply !== undefined) add(`cube:${p.pid}`, `supply:${p.pid}`, sign * p.supply);
      for (const id of p.hand ?? []) add(`card:${id.replace(/^~/, '')}`, `hand:${p.pid}`, sign);
      for (const [f, n] of Object.entries(p.trophies ?? {})) add(`token:${f}`, `trophies:${p.pid}`, sign * n);
    }
  }
  return delta;
}

/** What stays put between two scenes: every count at the lower of the two (pieces leave as they launch, arrive as they land). @param {Scene} a @param {Scene} b @returns {Scene} */
function sceneMid(a, b) {
  const lo = (/** @type {Record<string, number> | undefined} */ x, /** @type {Record<string, number> | undefined} */ y) => Object.fromEntries([...new Set([...Object.keys(x ?? {}), ...Object.keys(y ?? {})])].map((k) => [k, Math.min(x?.[k] ?? 0, y?.[k] ?? 0)]));
  const find = (/** @type {any[] | undefined} */ list, /** @type {string} */ key, /** @type {string} */ id) => (list ?? []).find((x) => x[key] === id);
  return {
    hexes: (b.hexes ?? []).map((h) => { const o = find(a.hexes, 'loc', h.loc); return { ...h, scorched: o?.scorched ?? false, tokens: lo(o?.tokens, h.tokens), sway: lo(o?.sway, h.sway) }; }),
    rows: (b.rows ?? []).map((r) => { const o = find(a.rows, 'f', r.f); return { ...r, supply: Math.min(o?.supply ?? 0, r.supply), sway: lo(o?.sway, r.sway) }; }),
    players: (b.players ?? []).map((p) => { const o = find(a.players, 'pid', p.pid); const had = (o?.hand ?? []).map((/** @type {string} */ x) => x.replace(/^~/, '')); return { ...p, supply: p.supply === undefined ? undefined : Math.min(o?.supply ?? 0, p.supply), trophies: lo(o?.trophies, p.trophies), hand: p.hand?.filter((x) => had.includes(x.replace(/^~/, ''))) }; }),
  };
}

/** A fixed, invisible stand-in at an element's place, so a flight keeps its ends while the scene is redrawn. @param {Element} el */
function ghost(el) {
  const r = el.getBoundingClientRect();
  const g = document.createElement('div');
  Object.assign(g.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, pointerEvents: 'none' });
  document.body.appendChild(g);
  return g;
}

/** A tussle on a scene's hex: it shakes, dust puffs up, a little blood flies, the clash shows. @param {HTMLElement} slot @param {string} loc */
function tussle(slot, loc) {
  const hex = slot.querySelector(`[data-k="hex:${loc}"]`);
  const at = hex?.querySelector('.hex');
  return hex && at ? tussleOn(hex, at) : Promise.resolve();
}

/** Fly a scene's pieces from one state to the next inside `slot` (a tussle first, if a hex fights), then draw the next. @param {HTMLElement} slot @param {Scene} a @param {Scene} b @param {string} [fight] */
function playScene(slot, a, b, fight = '', focus = /** @type {string[]} */ ([])) {
  /** @type {import('./motion.js').Path[]} */
  const paths = [];
  for (const [kind, places] of sceneChanges(a, b)) {
    const [what, who_] = kind.split(':');
    const out = [...places].filter(([, d]) => d < 0).map(([k, d]) => ({ k, n: -d }));
    const into = [...places].filter(([, d]) => d > 0).map(([k, d]) => ({ k, n: d }));
    for (const src of out) {
      for (const dst of into) {
        const n = Math.min(src.n, dst.n);
        if (n <= 0) continue;
        const from = slot.querySelector(`[data-k="${src.k}"]`), to = slot.querySelector(`[data-k="${dst.k}"]`);
        const off = (/** @type {string} */ k) => /^(supply|rowsupply|trophies):/.test(k);
        const piece = what === 'token' ? tokenHtml(who_, 1) : what === 'card' ? `<span class="tut-mini-card is-back"><b>?</b></span>` : cubeHtml(colour(who_), 9);
        if (from && to) paths.push({ from, to, n, piece, slow: off(src.k) || off(dst.k) ? SLOW : 1 });
        src.n -= n; dst.n -= n;
      }
    }
  }
  // The pieces in flight leave their places as they launch.
  return (fight ? tussle(slot, fight) : Promise.resolve()).then(() => {
    // Measure each path's ends now, then redraw without the pieces in flight; the ends keep where they were.
    const measured = paths.map((p) => ({ ...p, from: ghost(p.from), to: ghost(p.to) }));
    morph(slot, sceneHtml(sceneMid(a, b), focus));
    return flyPaths(measured).then(() => measured.forEach((p) => { p.from.remove(); p.to.remove(); }));
  }).then(() => { morph(slot, sceneHtml(b, focus)); });
}

/**
 * A beat of a scene in a modal: its pieces move from `from` to `to` once it's
 * up, and the parts named in `focus` (data-k keys) are lit, the rest dimmed,
 * so a scene can be walked through beat by beat on one layout.
 * @param {string} title @param {Scene} from @param {Scene} to @param {string} html @param {string[]} [focus] @param {string} [fight]  a hex that fights on this beat (a tussle first) @returns {Step}
 */
const sceneStep = (title, from, to, html, focus = [], fight = '') => () => ({ type: 'modal', title, html, scene: { from, to, focus, fight } });


// Visual words: equations built from the real pieces (designer, 2026-10-10: fewer
// words, more pictures).
/** @param {...string} parts */
const eq = (...parts) => `<div class="tut-eq">${parts.join('')}</div>`;
const op = (/** @type {string} */ s) => `<span class="tut-op">${s}</span>`;
const chip = (/** @type {string} */ s) => `<span class="tut-chip">${s}</span>`;
const more = (/** @type {string} */ label, /** @type {string} */ html) => `<details class="tut-more"><summary>${label}</summary>${html}</details>`;
/** How a fight's losses are counted, in pieces: the loser's whole group, then half that (rounded up) of the winners. @param {string} win @param {number} w @param {string} lose @param {number} l */
const fightMath = (win, w, lose, l) => `${eq(tokens(win, w), op('vs'), tokens(lose, l), op('→'), 'the bigger group wins')}${eq('the loser loses all', op('='), tokens(lose, l))}${eq(`the winner loses half that, rounded up`, op('='), tokens(win, Math.ceil(l / 2)))}${more('More examples', '<p>5 vs 2: the 2 die, the winners lose 1. 6 vs 5: the 5 die, the winners lose 3. 2 vs 1: the 1 dies, the winners lose 1.</p>')}`;
/** A small gauge like the island's: a count against the mark. @param {number} n @param {number} mark */
const miniGauge = (n, mark) => { const top = Math.max(n, mark * 2); return `<span class="tut-gauge${n > mark ? ' is-over' : ''}" style="--now:${(100 * n) / top}%;--mark:${(100 * mark) / top}%"><span class="tut-gauge-fill"></span><span class="tut-gauge-mark"></span></span>`; };
/** A callback to a rule taught earlier: one line, never the whole lesson again. @param {string} html */
const recall = (html) => `<p class="tut-recall">↩ ${html}</p>`;
/** One count per faction as tokens, the lowest picked out. @param {string[]} factions @param {number[]} counts */
const trophyRow = (factions, counts) => { const low = Math.min(...counts); return `<div class="tut-trophies">${factions.map((f, i) => `<span class="${counts[i] === low ? 'is-low' : ''}">${counts[i] ? tokens(f, counts[i]) : `<span class="tut-none">${tokenHtml(f, 1)}</span>`}<b>${counts[i]}</b></span>`).join('')}</div>`; };

/** The slayer groups at this table (yours first) and the factions in play (your nemesis first). */
function castOf() {
  const st = R.table.state;
  const { group, faction } = yours();
  const seated = st.seating.map((pid) => st.players[pid].group).filter((g) => g !== group.id);
  const groups = [group.id, ...seated, ...spec.slayerGroups.map((g) => g.id).filter((g) => g !== group.id && !seated.includes(g))];
  return { groups, factions: [faction, ...st.factions.filter((f) => f !== faction)] };
}
/** The order a column shows its items in: the first in the middle, the next two either side of it, the last two at the ends. @param {string[]} items */
const middleOut = (items) => [items[1], items[2], items[0], items[3], items[4]].filter((x) => x !== undefined);
/** Slayers against invaders: two columns, each grown out from its first item. @param {string[]} left @param {string[]} right */
const versus = (left, right, cls = '') => `<div class="tut-versus ${cls}"><div class="tut-side">${middleOut(left).join('')}</div><span class="tut-op tut-mid"><span class="tut-vs">vs</span><span class="tut-heart" aria-label="backs">${HEART}</span></span><div class="tut-side">${middleOut(right).join('')}</div></div>`;
/** Crossed swords for a fight, in palette colours (blades w, hilts y, ink k). */
/** A puff of dust (palette greys). */
/** A pixel heart, in the palette's red. */
const HEART = '<svg width="21" height="18" viewBox="0 0 7 6" shape-rendering="crispEdges"><path fill="#e7482d" d="M1 0h2v1h1V0h2v1h1v2H6v1H5v1H4v1H3V5H2V4H1V3H0V1h1z"/><path fill="#f47e20" d="M1 1h1v1H1z"/></svg>';
/** A slayer group in the versus layout. @param {string} id @param {boolean} _big (kept for call sites; every item looks the same) @param {number} [_i] unused @param {string} [cls] */
function groupItem(id, _big, _i = 0, cls = '') {
  const g = spec.slayerGroups.find((x) => x.id === id);
  const em = /** @type {Record<string, { width: number, height: number, src: string }>} */ (art.sprites)[id];
  const seat = R.table.state.seating.find((pid) => R.table.state.players[pid].group === id);
  return `<div class="tut-cast-item${seat ? '' : ' is-absent'} ${cls}">${em ? `<img class="sprite" src="${esc(em.src)}" width="${em.width * 3}" height="${em.height * 3}" alt="">` : ''}<b>${esc(g?.name ?? '')}</b><span class="small muted">${!seat ? 'not in this game' : seat === YOU ? `${esc(g?.trope ?? '')} · you` : esc(seat)}</span></div>`;
}
/** A faction in the versus layout. @param {string} f @param {boolean} first  your monster @param {number} [_i] unused @param {boolean} [brawl]  jostling the others @param {string} [cls] */
function factionItem(f, first, _i = 0, brawl = false, cls = '') {
  const arch = spec.archetypes.find((a) => a.id === factionById(f).archetype);
  const item = `<div class="tut-cast-item${brawl ? ' is-brawling' : ''} ${cls}">${tokenHtml(f, 3)}<b>${F(f)}</b><span class="small muted">${first ? 'your monster' : esc(arch?.name ?? '')}</span></div>`;
  return item;
}

/** @param {PlayerView} v */
const totalPresence = (v) => Object.values(v.board).reduce((n, p) => n + Object.values(p.tokens).reduce((a, b) => a + b, 0), 0);

// ---------------------------------------------------------------------------
// 1. The theme
// ---------------------------------------------------------------------------

function chapterTheme() {
  // The premise (designer) as one modal drawn once, in three stages (designer, 2026-10-11: fluid, no pauses, no
  // jumps): your group against your monster; every group and every monster, the monsters at each other's throats;
  // everyone else folding away and the vs turning to a heart. Next only changes the stage, so pieces move by
  // transition (and Back runs them in reverse), and the stacked titles and texts cross-fade in one fixed space.
  const intro = () => {
    const { group } = yours();
    const { groups, factions } = castOf();
    const wave = (/** @type {number} */ k) => `is-extra wave-${k + 1}`;
    const titles = ['Monster of the week', 'This week, they all show up', 'Until someone switches sides'];
    const texts = [
      `You're the ${esc(group.name)}. Every week a new monster comes to town, and it's up to you to stop it.`,
      'Five monsters, all after the island. You can\'t beat them head-on, so you trick them into tearing each other apart.',
      `Every group hunts every monster, <b>until one decides a monster is worth backing</b>. Say you fall for the ${F(factions[0])}: if they take the island and no one has more sway with them, you win.`,
    ];
    const stack = (/** @type {string[]} */ items, /** @type {string} */ tag) => `<div class="tut-stack">${items.map((x, i) => `<${tag} data-s="${i + 1}">${x}</${tag}>`).join('')}</div>`;
    return `<div class="tut-intro">${stack(titles, 'h2')}
      ${versus([groupItem(groups[0], true), ...groups.slice(1).map((g, k) => groupItem(g, false, 0, wave(k)))], [factionItem(factions[0], true), ...factions.slice(1).map((f, k) => factionItem(f, false, 0, true, wave(k)))])}
      ${stack(texts, 'p')}</div>`;
  };
  return [
    chapter('The story'),
    ...[1, 2, 3].map((n) => () => ({ type: /** @type {const} */ ('modal'), title: '', html: intro(), stage: { key: 'intro', n } })),
  ];
}

// ---------------------------------------------------------------------------
// 2. The whole game: the loop, and how to win
// ---------------------------------------------------------------------------

/** The loop's little stage, in px (app.css, .tut-reel). */
const REEL = { w: 264, h: 172 };
/**
 * A piece on the loop's stage, drawn where it ends up; `from` is where it flies in from (stage px), in beat 1, 2 or 3
 * of the cycle. With no `from` it fades in on its beat; with no beat it's there all along.
 * @param {number} x @param {number} y @param {string} html @param {number} [beat] @param {[number, number]} [from] @param {boolean} [hidden] unseen until it flies
 */
const put = (x, y, html, beat = 0, from = undefined, hidden = !from) => `<span class="tut-p${beat ? ` beat-${beat}${hidden ? ' is-new' : ''}` : ''}" style="left:${x}px;top:${y}px;--dx:${from ? from[0] - x : 0}px;--dy:${from ? from[1] - y : 0}px">${html}</span>`;

/**
 * What each step of the loop looks like (designer, 2026-12-20: the focused step's own moving picture, swapped for the
 * next one's): a card becomes sway, sway moves monsters, a fight pays out, the survivors fill the gauge, night brings
 * more, and who wins under each ending. All real pieces; they loop while their step is focused.
 * @param {string} faction @param {string} rival @param {number} mark @returns {string[]}
 */
function loopScenes(faction, rival, mark) {
  const v = view();
  const ash = v.seating.find((pid) => pid !== YOU) ?? YOU;
  const homeOf = (/** @type {string} */ f) => Object.keys(v.board).find((l) => locationById(l).archetype === factionById(f).archetype) ?? Object.keys(v.board)[0];
  const home = homeOf(faction), away = homeOf(rival);
  const card = deckOf().find((id) => cardById(id).suit === factionById(faction).archetype) ?? deckOf()[0];
  const mon = (/** @type {string} */ f, scale = 1) => tokenHtml(f, scale);
  const cube = (/** @type {string} */ pid) => cubeHtml(colour(pid), 11);
  // Your sway with the faction: its row, with a place for each cube, the same in the first two pictures so the sway that
  // comes in is seen going out (designer, 2026-12-20: where it comes from and goes to).
  const slot = (/** @type {number} */ k) => /** @type {[number, number]} */ ([174 + k * 20, 11]);
  const row = put(0, 0, `<span class="tut-reel-row">${mon(faction)}<b>${F(faction)}</b>${op('your sway')}</span>`) + [0, 1, 2, 3].map((k) => put(slot(k)[0] - 3, slot(k)[1] - 3, '<span class="tut-reel-slot"></span>')).join('');
  const left = [7, 6, 5, 4, 2];
  const crowd = v.factions.flatMap((f, i) => Array.from({ length: left[i] }, () => f));
  return [
    // A card: the only way to act, two ways to play it. Its sway number lights, then its action.
    `${put(8, 4, `<span class="tut-reel-card is-big">${cardHtml(card, { view: v })}</span>`)}${put(112, 14, `${op('←')} <b>Spend it</b> for sway with its faction`, 1, undefined, true).replace('tut-p', 'tut-p tut-reel-note')}${put(112, 84, `${op('←')} <b>Or play its action</b>: lure monsters across the island`, 2, undefined, true).replace('tut-p', 'tut-p tut-reel-note')}`,
    // A card is spent: its sway flies off it into your places in the faction's row.
    `${row}${[0, 1].map((k) => put(...slot(k), cube(YOU))).join('')}${put(8, 44, `<span class="tut-reel-card">${cardHtml(card, { view: v })}</span>`)}${[2, 3].map((k) => put(...slot(k), cube(YOU), k - 1, [64, 60])).join('')}
      ${put(104, 62, `<b>+2</b> ${op('sway ↑')}`, 1)}${put(104, 86, op('into their row'), 1)}`,
    // Two monsters cross, and it's paid from that same row: 1 of your sway goes where they left, 1 where they land.
    `${row}${[0, 1].map((k) => put(...slot(k), cube(YOU))).join('')}${put(10, 42, hexHtml(away, 2))}${put(146, 42, hexHtml(home, 2))}${[0, 1].map((k) => put(172 + k * 28, 80, mon(faction), 1, [36 + k * 28, 80])).join('')}
      ${put(58, 114, cube(YOU), 2, slot(2))}${put(194, 114, cube(YOU), 3, slot(3))}`,
    // A fight: the bigger pile to the most sway, the smaller to the second.
    `${put(0, 12, hexHtml(home, 2))}${[0, 1].map((k) => put(26 + k * 28, 34, mon(faction))).join('')}${[0, 1].map((k) => put(34 + k * 12, 92, cube(YOU))).join('')}${put(62, 92, cube(ash))}
      ${put(42, 48, CLASH, 1)}${put(122, 18, emblem(YOU))}${put(122, 86, emblem(ash))}${[0, 1].map((k) => put(180 + k * 28, 24, mon(rival), 2, [26 + k * 28, 62])).join('')}${put(180, 92, mon(faction), 3, [54, 8])}`,
    // The count: the survivors, then the gauge, then the vote.
    `${crowd.map((f, i) => put(2 + (i % 10) * 26, Math.floor(i / 10) * 28, mon(f))).join('')}${put(0, 92, `<span class="tut-reel-gauge">${miniGauge(crowd.length, mark)}</span>`)}${put(0, 118, `<b>${crowd.length}</b> ${op(`over ${mark}`)} ${op('→')} ${chip('invaders\' vote')}`, 3)}`,
    // Night falls: 1 monster for each sway, anyone's.
    `${put(78, 12, `<span class="tut-reel-night">${hexHtml(home, 2)}</span>`)}${put(118, 34, mon(faction))}${put(118, 94, cube(YOU))}${put(134, 94, cube(ash))}${put(104, 62, mon(faction), 2, [104, 10], true)}${put(132, 62, mon(faction), 3, [132, 10], true)}`,
    // The island won: one of every kind is a set, however many of the rest.
    `${put(0, 18, emblem(YOU))}${v.factions.map((f, i) => put(40 + i * 26, 20, mon(f), 1)).join('')}${put(188, 16, '<b>1 set</b>', 2)}${put(188, 38, chip('wins'), 3)}
      ${put(0, 90, emblem(ash))}${[0, 0, 0, 1, 1, 2, 3].map((f, i) => put(40 + i * 20, 92, mon(v.factions[f]), 1)).join('')}${put(188, 94, '<b>0 sets</b>', 2)}`,
    // The invaders won: sway with the faction that takes the island, minus trophies of it.
    `${put(0, 0, mon(faction))}${put(34, 6, op('takes the island'))}
      ${put(0, 42, emblem(YOU))}${[0, 1, 2, 3, 4].map((k) => put(40 + k * 13, 54, cube(YOU), 1)).join('')}${put(122, 50, op('−'), 2)}${put(136, 46, mon(faction), 2)}${put(168, 50, `${op('=')} <b>4</b>`, 3)}${put(206, 50, chip('wins'), 3)}
      ${put(0, 100, emblem(ash))}${[0, 1, 2, 3, 4, 5].map((k) => put(40 + k * 13, 112, cube(ash), 1)).join('')}${put(122, 108, op('−'), 2)}${[0, 1, 2].map((k) => put(136 + k * 22, 104, mon(faction), 2)).join('')}${put(214, 108, `${op('=')} <b>3</b>`, 3)}`,
  ];
}

/**
 * The whole game on one screen, before any rule in detail; cards first, as the only way to act, and their two ways apart (designer, 2026-12-20): sway's flow round to points, then how
 * each ending is won (designer: no screens of their own for winning; this one carries it). Each
 * Next focuses a step: it opens in full under its own moving picture, and the one before condenses to its line.
 * @returns {Step[]}
 */
function chapterLoop() {
  const mark = opt('threshold');
  const { faction } = yours();
  const rival = view().factions.find((f) => f !== faction) ?? faction;
  /** A step: its one line, and the fuller words shown while it's focused. @type {[string, string][]} */
  const steps = [
    ['Every turn, play a card.', 'Cards are your only way to act. Each is played once, one of two ways.'],
    ['Spend it for sway.', 'Its <b>sway</b> goes into a monster faction\'s row: your cubes, saved up with them.'],
    ['Or play its action.', 'It lures monsters across the island. You pay from their row: 1 sway goes where they left, 1 where they land.'],
    ['Monsters fight, and you collect.', 'Rivals in one place fight. The most sway there takes the bigger pile of dead; second most, the smaller.'],
    ['The survivors are counted.', `Over ${mark} left is a vote for the invaders; otherwise, for the island. Most votes after ${rounds()} rounds wins.`],
    ['Night brings more.', 'Where nothing fought, each sway on the board brings 1 monster of that place\'s own faction. Then the next round.'],
    ['If the island wins: the best hunter.', 'Dead monsters are <b>trophies</b>. One of every kind makes a set. Most sets wins.'],
    ['If the invaders win: the best backer.', 'The biggest faction takes the island. Most <b>sway</b> with it, minus your trophies of it, wins. So don\'t hunt what you back.'],
  ];
  const html = `<div class="tut-intro tut-steps"><div class="tut-reel" style="--w:${REEL.w}px;--h:${REEL.h}px" aria-hidden="true">${loopScenes(faction, rival, mark).map((x, i) => `<div data-s="${i + 1}">${x}</div>`).join('')}</div>
    <ol class="tut-loop">${steps.map(([line, full], i) => `<li data-s="${i + 1}"${i === 1 || i === 2 ? ' class="is-way"' : i > 5 ? ' class="is-end"' : ''}><div><b>${line}</b><div class="tut-fold"><p>${full}</p></div></div></li>`).join('')}</ol></div>`;
  return [chapter('The loop'), ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => () => ({ type: /** @type {const} */ ('modal'), title: 'The whole game', html, stage: { key: 'loop', n } }))];
}

// ---------------------------------------------------------------------------
// 3. One play: the core rules on a small table
// ---------------------------------------------------------------------------

/**
 * One play, its fight and its night, played out on one small table: your faction and a rival stand either side
 * of your own empty ground, another slayer bids too, and you hold Invite Them In (designer, 2026-10-31: the story is
 * built around that card).
 * @returns {Step[]}
 */
function chapterPlay() {
  const st = R.table.state;
  const v = view();
  const { arch, faction: F0 } = yours();
  const G = /** @type {string} */ (v.factions.find((f) => f !== F0));
  const ash = st.seating.find((pid) => pid !== YOU) ?? YOU;
  const map = /** @type {{ directions: { dq: number, dr: number }[], locations: Record<string, { q: number, r: number }> }} */ (/** @type {unknown} */ (spec.map));
  const adj = (/** @type {string} */ a, /** @type {string} */ b) => map.directions.some((d) => map.locations[a].q + d.dq === map.locations[b].q && map.locations[a].r + d.dr === map.locations[b].r);
  const homeOf = (/** @type {string} */ l, /** @type {string} */ f) => locationById(l).archetype === factionById(f).archetype;
  // E: your archetype's ground, empty; S and T: two neighbours of it that touch, your faction at S, the rival at T.
  const E = Object.keys(v.board).find((l) => homeOf(l, F0) && (v.board[l].sway[YOU] ?? 0) > 0) ?? Object.keys(v.board)[0];
  const near = Object.keys(map.locations).filter((l) => l !== E && adj(E, l));
  const [S, T] = near.flatMap((a) => near.filter((b) => b !== a && adj(a, b)).map((b) => [a, b])).find(([a, b]) => !homeOf(a, G) && !homeOf(b, G)) ?? near;
  const invite = deckOf().find((id) => cardById(id).action === 'invite') ?? deckOf()[0];
  const dead = Math.ceil(3 / 2); // the winners lose half the loser's group, rounded up
  /** @param {{ f?: number, g?: number, S?: any, E?: any, T?: any, you?: any, ash?: any }} o @returns {Scene} */
  const at = (o) => ({
    rows: [{ f: F0, supply: 9, sway: { [YOU]: o.f ?? 5, [ash]: 1 } }, { f: G, supply: 9, sway: { [YOU]: o.g ?? 2, [ash]: 2 } }],
    hexes: [{ loc: S, tokens: {}, ...o.S }, { loc: E, tokens: {}, ...o.E }, { loc: T, tokens: {}, ...o.T }],
    players: [{ pid: YOU, trophies: {}, ...o.you }, { pid: ash, trophies: {}, ...o.ash }],
  });
  const quiet = { sway: { [YOU]: 2, [ash]: 1 } };
  const start = at({ S: { tokens: { [F0]: 4 } }, E: quiet, T: { tokens: { [G]: 3 }, sway: { [ash]: 2 } }, you: { hand: [invite] } });
  const moved = { f: 3, g: 1, S: { sway: { [YOU]: 1 } }, T: { sway: { [YOU]: 1, [ash]: 2 } } };
  const bid = { [YOU]: 3, [ash]: 1 };
  /** The fight alone: no faction rows. @param {Scene} sc @returns {Scene} */ const close = (sc) => ({ hexes: sc.hexes, players: sc.players });
  const here = at({ ...moved, E: { tokens: { [F0]: 4, [G]: 3 }, sway: bid } });
  const face = close(here);
  const doomed = close(at({ ...moved, E: { tokens: { [F0]: 4, [G]: 3 }, sway: bid, doomed: { [G]: 3, [F0]: dead } } }));
  const paid = close(at({ ...moved, E: { tokens: { [F0]: 4 - dead }, sway: bid }, you: { trophies: { [G]: 3 } }, ash: { trophies: { [F0]: dead } } }));
  /** @type {Scene} */ const dusk = { rows: [{ f: F0, supply: 6, sway: {} }], hexes: [{ loc: E, tokens: { [F0]: 3 }, sway: { [YOU]: 1, [ash]: 1 } }] };
  /** @type {Scene} */ const night = { rows: [{ f: F0, supply: 4, sway: {} }], hexes: [{ loc: E, tokens: { [F0]: 5 }, sway: { [YOU]: 1, [ash]: 1 } }] };
  const icon = suitIcon(arch.id);
  return [
    chapter('One play'),
    sceneStep('Your sway is your bid', start, start, `<p>The ${F(F0)} and the ${F(G)} are next door to ${L(E)}. Cubes are sway: ${cubes(YOU, 1)} yours, ${cubes(ash, 1)} ${who(ash)}'s. On a location, sway bids for the dead.</p>`, [`hex:${S}`, `hex:${E}`, `hex:${T}`, `hexsway:${E}`, `hexsway:${T}`]),
    modal('One card, three ways', `<div class="tut-card">${cardHtml(invite, { view: v })}</div>
      <p>Play each card once, one way: for its <b>sway</b>, at a ${icon} <b>location</b>, or on the ${icon} <b>faction</b>.</p>`),
    sceneStep('Set the trap', start, here, `<p>Play ${miniCard(invite)} at ${L(E)}, and both groups come. You leave 1 sway at each place they left and add 1 here. You lead ${who(ash)}, 3 to 1.</p>`, [`hex:${S}`, `hex:${E}`, `hex:${T}`, `card:${invite}`]),
    sceneStep('The fight', face, doomed, `${eq(`${F(G)} lose all`, op('='), tokens(G, 3), op('·'), `${F(F0)} lose half that`, op('='), tokens(F0, dead))}<p>The bigger group wins. The loser loses everyone; the winner loses half as many, rounded up.</p>`, [`hextok:${E}:${F0}`, `hextok:${E}:${G}`], E),
    sceneStep('The spoils', doomed, paid, `${eq(cubes(YOU, 3), op('→'), tokens(G, 3), op('·'), cubes(ash, 1), op('→'), tokens(F0, dead))}<p>The most sway at the fight takes the bigger pile: you. Second most takes the smaller: ${who(ash)}.</p>`, [`hexsway:${E}`, `player:${YOU}`, `player:${ash}`]),
    sceneStep('Nightfall', dusk, night, `${eq(cubes(YOU, 1), cubes(ash, 1), op('→'), tokens(F0, 2))}<p>Where nothing fought, each sway, anyone's, brings 1 monster of that place's own faction. ${L(E)} is ${F(F0)} ground.</p>`, [`hex:${E}`, `hexsway:${E}`, `row:${F0}`]),
  ];
}

// ---------------------------------------------------------------------------
// 4. The real table
// ---------------------------------------------------------------------------

/** The round ahead, on your own first cards, then where the pieces live (drafting itself is familiar: designer, 2026-10-11). */
function chapterRound() {
  const st = R.table.state, v = view();
  const { arch, faction } = yours();
  const hand = /** @type {Record<string, number>} */ (spec.constants.handSize)[String(st.seating.length)];
  const ground_ = Object.keys(v.board).filter((l) => (v.board[l].sway[YOU] ?? 0) > 0);
  const other = /** @type {string} */ (v.factions.find((f) => f !== faction));
  return [
    chapter('Round 1'),
    modal('Now a real round', `<div class="tut-hand">${st.players[YOU].batch.map((id) => miniCard(id)).join('')}</div>
      <ol class="tut-list"><li><b>Draft</b> ${hand} cards: keep one, pass the rest.</li><li><b>Play</b> every card, one a turn.</li><li><b>Resolve:</b> ${CLASH} fights, the vote, standing from the board, nightfall.</li></ol>`),
    spot([`${SEL.faction(faction)}`, ...ground_.map(SEL.hex)], 'Where you start', `${eq(cubes(YOU, v.players[YOU].standing[faction]), op('→'), tokenHtml(faction, 1))}<p>${v.players[YOU].standing[faction]} sway with the ${F(faction)}, ${v.players[YOU].standing[other]} with each other faction, and ${v.board[ground_[0]]?.sway[YOU] ?? 0} on each ${suitIcon(arch.id)} location.</p>`),
  ];
}

/** Every lesson before the learner's own first move, in order (the teaching targets are checked on these). @returns {Step[]} */
const lessons = () => [...chapterTheme(), ...chapterLoop(), ...chapterPlay(), ...chapterRound()];

/** The lessons as they'd be shown, for the test of the teaching targets. @param {TableHooks} stub @returns {Promise<Show[]>} */
export async function lessonsShown(stub) {
  hooks = stub;
  const out = [];
  for (const step of lessons()) { const show = await step(); if (show) out.push(show); }
  return out;
}

/** The exceptions, all in one place; each is also told the first time it happens. */
const finePrint = () => more('The fine print', `<ul class="tut-list small">
  <li><b>Tied for most sway:</b> a group on its own archetype's ground wins the tie; otherwise nobody tied collects.</li>
  <li><b>Only one bidder:</b> they take both piles. <b>None:</b> the dead go back to their supplies.</li>
  <li><b>After a fight:</b> the top bidder's sway all goes home, to their supply. Everyone else's stays.</li>
  <li><b>Equal groups:</b> the one on its own ground wins. If neither is, both are wiped out, nobody collects, and the location is gone.</li>
  <li><b>Tied factions at the end:</b> the one controlling more locations wins.</li>
  <li><b>Tied players:</b> on sets, compare the next-fewest colour; on sway, fewest trophies of the winner, then affinity.</li></ul>`);

// ---------------------------------------------------------------------------
// 5. Playing a round
// ---------------------------------------------------------------------------

/**
 * What kind of card use a move is: the round teaches each kind the first
 * time it comes up and fast-forwards the rest (designer, 2026-10-10: cover
 * the main card actions, then jump ahead).
 * @param {Move} move @returns {'sway' | 'move' | 'special' | 'other'}
 */
function kindOf(move) {
  if (move.type !== 'play') return 'other';
  if (move.use === 'sway') return 'sway';
  const c = cardById(move.card);
  return c.suit ? 'move' : 'special';
}

/** The driver: decides what comes next from the game itself. @type {Step} */
function drive() {
  const s = R.table.state;
  if (R.night && s.phase !== 'night') { const n = R.night; R.night = null; next(nightfallStep(n), drive); return null; }
  if (s.phase === 'ended') { next(...endSteps()); return null; }
  if (s.round === 2 && !R.taught.roundOneDone) {
    R.taught.roundOneDone = true;
    next(choiceStep);
    return null;
  }
  if (s.phase === 'draft') { next(...draftSteps(), drive); return null; }
  const actor = nextActor(s);
  if (!actor) return null;
  if (s.phase === 'play' && R.mode === 'guided' && !R.taught.playIntro) {
    R.taught.playIntro = true;
    R.chapter = 'Round 1';
    const first = /** @type {string} */ (s.first);
    next(spot(SEL.players, 'Who goes first', `<p>${first === YOU ? 'You open' : `${esc(first)} opens`} round 1, drawn at random. We'll stop at each new kind of play and skip the rest.</p>`), drive);
    return null;
  }
  // D44: a round opened by whoever played Steal Their Playbook in the last one says so, once.
  if (s.phase === 'play' && s.round > 1 && s.first && R.taught[`stole:${s.first}:${s.round - 1}`] && !R.taught[`firstSaid:${s.round}`]) {
    R.taught[`firstSaid:${s.round}`] = true;
    next(spot(SEL.seat(s.first), 'Who goes first', `<p>${who(s.first)} ${verb(s.first, 'goes', 'go')} first this round: ${s.first === YOU ? 'you' : 'they'} played ${miniCard('playbook')} last round. Until someone plays it again, the first player stays.</p>`), drive);
    return null;
  }
  if (actor === YOU) {
    // The learner moves on the table, the narration naming a good move (designer, 2026-10-11 and 2026-12-20); the controls explained the first time.
    if (hooks.ui.note) { hooks.ui.note = null; hooks.render(); }
    if (s.phase === 'night' && s.earn) next(waitStep(earnTip), drive);
    else if (R.mode === 'guided' && !R.taught.yourTurn) { R.taught.yourTurn = true; next(waitStep(yourTurn), drive); } else next(waitStep(boardTip), drive);
    return null;
  }
  if (R.mode === 'guided') {
    // Teach a bot's turn if it's the first of its kind; otherwise fast-forward it.
    const move = /** @type {Move} */ (autoMove(R.table, actor));
    const kind = kindOf(move);
    const fresh = kind !== 'other' && !R.taught[`kind:${kind}`];
    if (fresh) {
      R.taught[`kind:${kind}`] = true;
      next(...turnSteps(actor, move, true), drive);
    } else next(fastStep(actor, move), drive);
    return null;
  }
  next(...turnSteps(actor), drive);
  return null;
}

/** A turn played quickly with no stop (its pieces still fly). @param {string} pid @param {Move} move @returns {Step} */
function fastStep(pid, move) {
  return () => {
    const s = R.table.state;
    if (endsPlay(s, move)) {
      hooks.ui.note = null;
      next(...resolveSteps(pid, move, 'teach'));
      return null;
    }
    play(R.table, pid, move);
    hooks.ui.note = 'Fast-forward';
    return present(R.table.state, { speed: 2.5 }).then(() => null);
  };
}

/**
 * The learner's move: a narration step like any other, beside what it's about, but with the table free to play. It
 * says what this moment teaches, if anything, then exactly the move its Next plays (designer, 2026-12-20).
 * @param {() => ({ target?: string | string[], title: string, html: string } | null)} [say] @returns {Step}
 */
const waitStep = (say) => () => {
  R.waiting = true;
  if (hooks.ui.note) { hooks.ui.note = null; hooks.render(); }
  ahead();
  const { target = [], title, html } = say?.() ?? { title: 'Your turn', html: '' };
  // The move it names, lit on the table click by click, only while round 1 is taught: playing on is the learner's own.
  hooks.focus(R.mode === 'guided' ? ahead().move : null);
  return { type: 'wait', target: [target].flat(), title, html: html + nextSays() };
};

/**
 * The scripted move for the learner's decision now, worked out while they
 * think (autoMove on a copy): the hint shows it, and the bots' dice move on
 * as it would, so nothing is computed after their click.
 * @type {{ state: GameState, move: Move | null, rng: number, memory: import('./tutorial-game.js').Table['memory'] } | null}
 */
let scripted = null;
function ahead() {
  if (scripted?.state === R.table.state) return scripted;
  const copy = copyTable(R.table);
  const move = autoMove(copy, YOU);
  scripted = { state: R.table.state, move, rng: copy.rng, memory: copy.memory };
  return scripted;
}

/** The draft: the first pass taught in round 1, the rest fast-forwarded; in play mode, the learner picks. @returns {Step[]} */
function draftSteps() {
  // The learner drafts by hand, the narration naming a good pick (designer, 2026-10-11 and 2026-12-20); the draft's rules came just before.
  const first = R.mode === 'guided' && !R.taught.draftIntro;
  const intro = () => {
    R.taught.draftIntro = true;
    return { title: 'Your turn now', html: `<p>Tick a card to keep, then ✓. When the next cards arrive you can put a pick back for something better.</p>` };
  };
  return [...(first ? [chapter('Round 1')] : []), waitStep(first ? intro : draftTip), () => { botPicks(R.table); return null; }, () => present(R.table.state).then(() => null)];
}

/** What's particular to the draft, one thing a pass, on the cards in front of the learner: said on that pass's own step. */
function draftTip() {
  if (R.mode !== 'guided') return null;
  const st = R.table.state;
  const cards = [...st.players[YOU].batch, ...st.players[YOU].hand];
  const wild = cards.find((id) => !cardById(id).suit);
  if (wild && once('wild')) return { target: SEL.hand, title: 'Suits', html: `${eq(...cards.filter((id) => cardById(id).suit).slice(0, 2).map((id) => miniCard(id)), miniCard(wild))}<p>A suited card works on its own faction or at its own locations. An <b>unsuited</b> card lists its own uses, or gives 2 sway with any one faction.</p>` };
  if (once('deck')) return { target: SEL.hand, title: 'The draft', html: `${eq(...cards.slice(0, 2).map((id) => miniCard(id)), op('→'), chip('play them all'))}<p>You'll play every card you keep. Each round drafts the whole deck again, with ${plural(st.leftOut.length, 'card')} left out unseen.</p>` };
  return null;
}

/** What the board adds, one thing a turn, on the board as it stands: said on that turn's own step. */
function boardTip() {
  const v = view();
  if (once('control')) {
    const held = Object.keys(v.board).map((loc) => { const n = Object.entries(v.board[loc].tokens).filter(([, k]) => k > 0).sort((a, b) => b[1] - a[1]); return { loc, n }; })
      .filter(({ n }) => n.length && (n.length === 1 || n[0][1] > n[1][1])).sort((a, b) => b.n.length - a.n.length || b.n[0][1] - a.n[0][1])[0];
    if (held) return { target: SEL.hex(held.loc), title: 'Control', html: `${eq(held.n.map(([f, k]) => tokens(f, k)).join(op('vs')), op('→'), `the ${F(held.n[0][0])} control it`)}<p>The most monsters at a location control it. At most two factions share one, unless a card says otherwise.</p>` };
  }
  return null;
}

/** The learner's choice of standing from the board (D55): what they're owed, and the control. */
function earnTip() {
  return { target: SEL.factions, title: 'Take your standing', html: '<p>Pick how many to take with each faction, then Take. Cubes you leave stay in your supply, to spend later.</p>' };
}

/** The learner's first turn in the play phase: the controls. */
function yourTurn() {
  return { title: 'Your turn', html: `${eq(chip('location'), chip('faction'), chip('sway'))}<p>Click the row on a card that says what to do, then a lit target. Or click its sway button.</p>` };
}

/**
 * The tutorial's hint: the move the deal was chosen around (autoMove, on a
 * copy so the game's dice are untouched), explained. @returns {import('./hints.js').Hint | null}
 */
function tutorialHint() {
  const a = ahead();
  if (!a.move) return null;
  return suggest(R.table.state, YOU, clone(a.memory[YOU] ?? {}), a.move);
}

/** The pieces that changed between two states, location by location, in words. @param {GameState} a @param {GameState} b */
function changes(a, b) {
  /** @type {string[]} */
  const locs = [];
  const lines = Object.keys(b.board).map((loc) => {
    const pa = a.board[loc], pb = b.board[loc];
    const parts = b.factions.map((f) => [f, (pb.tokens[f] ?? 0) - (pa.tokens[f] ?? 0)]).filter(([, n]) => n)
      .map(([f, n]) => `${Number(n) > 0 ? '+' : '−'}${Math.abs(Number(n))} ${F(String(f))}`);
    for (const pid of b.seating) {
      const n = (pb.sway[pid] ?? 0) - (pa.sway[pid] ?? 0);
      if (n) parts.push(`${n > 0 ? '+' : '−'}${Math.abs(n)} ${cubeHtml(colour(pid), 9)} ${who(pid)}`);
    }
    if (!parts.length) return '';
    locs.push(loc);
    return `<li><b>${L(loc)}</b>: ${parts.join(', ')}</li>`;
  }).filter(Boolean);
  return { locs, html: lines.length ? `<ul class="tut-changes">${lines.join('')}</ul>` : '' };
}

/** What a move did, in words, and what to point at. @param {string} pid @param {Move} move @param {GameState} a @param {GameState} b @returns {Show} */
function narrate(pid, move, a, b) {
  if (move.type === 'play' && move.use === 'sway') {
    const c = cardById(move.card);
    // An unsuited card gives its sway with any one faction (D45): the one that grew.
    const f = /** @type {string} */ (b.factions.find((x) => (c.suit ? factionById(x).archetype === c.suit : b.players[pid].standing[x] > a.players[pid].standing[x])) ?? b.factions[0]);
    const gain = b.players[pid].standing[f] - a.players[pid].standing[f];
    const teach = once('sway') ? recall('An offering: sway with that faction, fuel for gambits and a bet on it.') : '';
    return { type: 'spot', target: SEL.faction(f), title: `${who(pid)} ${verb(pid, 'spends')} ${esc(c.name)}`, html: `${eq(cubes(pid, gain), op('→'), tokenHtml(f, 1), `<b>+${gain}</b>`)}${teach}`, auto: pid !== YOU && !teach };
  }
  if (move.type === 'play') {
    const c = cardById(move.card);
    const ch = changes(a, b);
    // What it did: the target in words, or the card's own text when the target has none.
    const said = describeTarget(c.id, move.target ?? null);
    const what = (said || c.text).replace('standing with', 'sway with');
    // Paid from standing onto the board (a move), not from the supply.
    const placed = b.seating.some((x) => b.factions.some((f) => b.players[x].standing[f] < a.players[x].standing[f]) && Object.keys(b.board).some((l) => (b.board[l].sway[x] ?? 0) > (a.board[l].sway[x] ?? 0)));
    // D44: Steal Their Playbook's player goes first next round (remembered for that round's start).
    const stole = c.id === 'playbook' && !!move.target;
    if (stole) R.taught[`stole:${pid}:${a.round}`] = true;
    const teach = [
      stole && once('playbook') ? `<p>${who(pid)} now ${verb(pid, 'holds', 'hold')} one card more than the others, so ${pid === YOU ? 'you get' : 'they get'} the round's last move. The price: ${pid === YOU ? 'you go' : 'they go'} first next round${a.round >= Number(a.options.rounds) ? ', and this is the last round, so it costs nothing' : ''}.</p>` : '',
      placed && once('move') ? recall('Moving monsters costs sway with them. It lands on the board, where it bids.') : '',
      !c.suit && !R.taught.wild && once('special') ? '<p class="small muted">Unsuited cards belong to no faction: each has uses of its own, or is spent for sway with any one faction.</p>' : '',
    ].join('');
    // The learner's own play was just previewed: say what changed rather than repeat the target.
    const body = (pid === YOU && R.taught.yourTurn) ? '' : `<div class="tut-card">${cardHtml(c.id, { view: playerView(b, YOU) })}</div><p>${esc(what.replace(/\.$/, ''))}${ch.locs.length || !said || /no effect/.test(what) || b.factions.some((f) => b.players[pid].standing[f] !== a.players[pid].standing[f]) ? '' : ': no effect'}.</p>`;
    return { type: 'spot', target: ch.locs.length ? ch.locs.map(SEL.hex) : SEL.seat(pid), title: `${who(pid)} ${verb(pid, 'plays')} ${esc(c.name)}`,
      html: `${body}${teach}` || '<p>Done: see the board.</p>', auto: pid !== YOU && !teach, dwell: 3200 };
  }
  if (move.type === 'earn') {
    // Standing from the board (D55): what was taken, with each faction.
    const took = b.factions.map((f) => [f, b.players[pid].standing[f] - a.players[pid].standing[f]]).filter(([, n]) => Number(n) > 0);
    const n = took.reduce((t, [, k]) => t + Number(k), 0);
    return { type: 'spot', target: took.length ? took.map(([f]) => SEL.faction(String(f))) : SEL.seat(pid), title: `${who(pid)} ${verb(pid, 'takes', 'take')} ${n ? plural(n, 'standing') : 'no standing'}`,
      html: took.length ? eq(cubes(pid, n), op('→'), ...took.map(([f, k]) => `${tokenHtml(String(f), 1)}<b>+${k}</b>`)) : '<p>Keeping the cubes for later.</p>', auto: pid !== YOU };
  }
  return { type: 'spot', target: SEL.bar, title: who(pid), html: '' };
}

/**
 * One turn: in guided mode the learner's move is shown before it's played;
 * then it's played and narrated. `taught` marks a turn the guided round stops
 * on (otherwise bots' turns run by themselves).
 * @param {string} pid @param {Move} [given] @param {boolean} [taught] @returns {Step[]}
 */
function turnSteps(pid, given, taught = false) {
  /** @type {Move | null} */
  let move = given ?? null;
  /** @type {Step[]} */
  const steps = [() => {
    move ??= autoMove(R.table, pid);
    return null;
  }];
  steps.push(() => {
    const m = /** @type {Move} */ (move);
    hooks.ui.note = null;
    hooks.choose(null);
    const s = R.table.state;
    if (endsPlay(s, m)) {
      next(...resolveSteps(pid, m, R.mode === 'guided' ? 'teach' : 'show'));
      return null;
    }
    const before = s;
    play(R.table, pid, m);
    const after = R.table.state;
    const shown = narrate(pid, m, before, after);
    if (taught && shown.type === 'spot') shown.auto = false;
    // The learner's own move was made on the table: narrate it only when it teaches something.
    const quiet = pid === YOU && (R.mode === 'play' || shown.type !== 'spot' || !/tut-recall|<p>(?!Done)/.test(shown.html));
    // The learner's own move moves at once (designer, 2026-10-11: no pause after their click); a bot's is pointed at first.
    if (pid === YOU) return present(after).then(() => (quiet ? null : shown));
    return lead(shown, () => present(after)).then(() => (quiet ? null : shown));
  });
  return steps;
}

/**
 * The move that ends play (the last card), then the round's fights, then nightfall. The fights are shown on
 * copies (the engine's own fight, a location at a time, in board order as at
 * round end); the game itself moves on with the real move.
 * - teach: the first fight before and after, the rest fast-forwarded into one summary;
 * - show: every fight in turn, each on its own (play mode, the final round).
 * @param {string} pid @param {Move} move @param {'teach' | 'show'} style @returns {Step[]}
 */
function resolveSteps(pid, move, style) {
  // The last card's effect first (shown on a copy), so the fights are the ones it leaves.
  const pre = beforeFights(R.table.state, pid, move);
  const lastCard = narrate(pid, move, R.table.state, pre);
  const start = clone(pre);
  for (const id of start.seating) start.players[id].hand = [];
  // The engine's own list: three-sided fights too; a Gate's two ends are one fight, told at its first end.
  const due = fightsDue(start);
  const fights = due.filter((l, i) => !due.slice(0, i).includes(start.board[l].gate ?? ''));
  /** @type {GameState[]} */
  const chain = [start];
  for (const loc of fights) chain.push(resolveFight(chain[chain.length - 1], loc));
  const end = chain[chain.length - 1];
  const teach = style === 'teach';
  /** @type {Step[]} */
  const steps = [];
  steps.push(() => present(pre).then(() => (lastCard.type === 'spot' ? { ...lastCard, auto: lastCard.auto && style !== 'show' } : null)));
  steps.push(() => {
    if (teach) R.chapter = 'Round 1';
    hooks.ui.note = 'Resolve: fights';
    return present(start).then(() => ({ type: 'spot', target: fights.length ? fights.map(SEL.hex) : SEL.board, title: 'Every card is played: play is over',
      html: `${fights.length ? `${eq(op('2 factions'), op('='), 'a fight')}<p>${plural(fights.length, 'fight')} now.</p>` : '<p>No location holds two factions: no fights.</p>'}`, dwell: 1800 }));
  });
  fights.forEach((loc, i) => {
    const a = chain[i], b = chain[i + 1];
    if (teach && i > 0) return;
    if (teach) steps.push(() => present(a, { instant: true }).then(() => ({ type: 'spot', target: SEL.hex(loc), title: `Fight at ${L(loc)}`, html: `${before(a, loc)}${recall('The most sway takes the bigger pile, second most the smaller.')}` })));
    // Counting the dead (designer, 2026-10-11), with this fight's real numbers.
    if (teach) steps.push(() => ({ type: 'spot', target: SEL.hex(loc), title: 'Counting the dead', html: countDead(a, b, loc) }));
    steps.push(() => present(a, { instant: true }).then(() => lead({ type: 'spot', target: SEL.hex(loc), title: `Fight at ${L(loc)}`, html: after(a, b, loc), dwell: 2600 }, () => present(b))));
  });
  if (teach && fights.length > 1) {
    // The rest fast-forwarded, summed up in one step.
    steps.push(() => {
      hooks.ui.note = 'Resolve: fast-forward';
      let p = Promise.resolve();
      for (let i = 1; i < fights.length; i++) p = p.then(() => present(chain[i + 1], { speed: 2 }));
      const lines = fights.slice(1).map((loc, i) => `<p class="small"><b>${L(loc)}</b></p>${after(chain[i + 1], chain[i + 2], loc)}`).join('');
      return p.then(() => ({ type: 'spot', target: fights.slice(1).map(SEL.hex), title: `${plural(fights.length - 1, 'more fight')}`, html: lines }));
    });
  }
  steps.push(() => {
    // The round's vote, before nightfall (the last one is told with the end of the game).
    const s = R.table.state, mark = opt('threshold');
    if (s.round >= rounds() || !s.votes) return null;
    const n = totalPresence(/** @type {any} */ (end));
    const side = n > mark ? 'invaders' : 'island';
    const tally = { ...s.votes, [side]: s.votes[side] + 1 };
    hooks.ui.note = 'Resolve: the vote';
    return present(end, { instant: true }).then(() => ({ type: 'spot', target: SEL.presence, title: 'The vote', dwell: 2600,
      html: `${eq(miniGauge(n, mark), `<b>${n}</b>`, op(n > mark ? `over ${mark}` : `${mark} or fewer`), op('→'), `the ${side}`)}<p>Votes so far: island <b>${tally.island}</b>, invaders <b>${tally.invaders}</b>.</p>` }));
  });
  steps.push(() => {
    play(R.table, pid, move);
    const post = R.table.state;
    if (post.phase === 'ended') return present(end, { instant: true }).then(() => null);
    // Standing from the board (D55): each player takes theirs before nightfall, which is told once they have.
    if (post.phase === 'night' && post.earn) {
      R.night = { round: post.round, before: clone(post) };
      hooks.ui.note = 'Resolve: standing';
      const owed = Object.entries(post.earn.owed[YOU] ?? {}).filter(([, n]) => n > 0);
      if (!once('earn')) return present(post, { instant: true }).then(() => null);
      return present(post, { instant: true }).then(() => ({ type: 'spot', target: SEL.board, title: 'Standing from the board',
        html: `${owed.length ? eq(cubes(YOU, owed.reduce((t, [, n]) => t + n, 0)), op('→'), ...owed.map(([f, n]) => `${tokenHtml(f, 1)}<b>+${n}</b>`)) : ''}<p>Before night falls, each sway on a location with monsters earns 1 standing with that faction, paid from your own supply. Take as many as you like; cubes you keep stay yours to spend later.</p>${recall('The top bidder at a fight took their sway home, so it earns nothing there.')}` }));
    }
    return nightfallStep({ round: post.round, before: end })();
  }, () => {
    hooks.ui.note = null;
    const s = R.table.state;
    return present(s).then(() => null);
  });
  return steps;
}

/**
 * Nightfall on the round that just closed (the new round's deal is shown next): which quiet locations gained
 * monsters, against the board as the fights and the standing left it. @param {{ round: number, before: GameState }} n @returns {Step}
 */
function nightfallStep(n) {
  return () => {
    const post = R.table.state, end = n.before;
    // The pieces as they stand after everyone took standing, but before the new round's deal.
    const keep = (/** @type {GameState} */ b) => ({ ...clone(end), board: clone(b.board), supply: { ...post.supply },
      players: Object.fromEntries(end.seating.map((id) => [id, { ...end.players[id], standing: { ...post.players[id].standing }, supply: post.players[id].supply }])) });
    const dusk = keep(end), shown = keep(post);
    hooks.ui.note = 'Resolve: nightfall';
    const grew = Object.keys(post.board).filter((l) => post.factions.some((f) => (post.board[l].tokens[f] ?? 0) > (end.board[l].tokens[f] ?? 0)));
    const lesson = once('nightfall') ? recall('Nightfall: where there was no fight, each sway on a location brings 1 of its own faction.') : '';
    return present(dusk, { instant: true }).then(() => lead({ type: 'spot', target: grew.length ? grew.map(SEL.hex) : SEL.board, title: 'Nightfall',
      html: `<p>${grew.length ? `${plural(grew.length, 'quiet location')} gained monsters.` : 'Nightfall brought nothing: no sway on a quiet location.'}</p>${lesson}` }, () => present(shown)));
  };
}

/**
 * The first live fight's losses, counted out: the rule with this
 * fight's numbers. @param {GameState} a @param {GameState} b @param {string} loc
 */
function countDead(a, b, loc) {
  const sides = Object.entries(ground(a, loc).tokens).filter(([, n]) => n > 0).map(([f, n]) => ({ f, n, lost: n - (ground(b, loc, a).tokens[f] ?? 0) }));
  if (sides.length === 2) {
    const [x, y] = sides;
    if (x.n === y.n) {
      once('level'); // said here, with its numbers
      const home = sides.find((t) => factionById(t.f).archetype === locationById(loc).archetype);
      if (b.board[loc].scorched || !home) return `${eq(tokens(x.f, x.n), op('vs'), tokens(y.f, y.n), op('→'), 'level')}<p>A true tie on ground neither calls home: both groups wiped out, nobody collects, and ${L(loc)} is gone for good.</p>`;
      const away = /** @type {typeof home} */ (sides.find((t) => t !== home));
      return `${eq(tokens(x.f, x.n), op('vs'), tokens(y.f, y.n), op('→'), 'level')}<p>Level, but ${L(loc)} is ${suitIcon(locationById(loc).archetype)} ground, the ${F(home.f)}' own: they win, as in any fight.</p>${eq(`the ${F(away.f)} lose all`, op('='), tokens(away.f, away.n))}${eq('the winners lose half that, rounded up', op('='), tokens(home.f, Math.ceil(away.n / 2)))}`;
    }
    const [win, lose] = x.n > y.n ? [x, y] : [y, x];
    return fightMath(win.f, win.n, lose.f, lose.n);
  }
  return `${sides.map((s) => eq(`the ${F(s.f)} lose`, op('='), s.lost ? tokens(s.f, s.lost) : '0')).join('')}${recall('Bigger group wins; the loser loses all, the winner half that, rounded up.')}`;
}

/**
 * A fight's ground: the location, with its other end's pieces added if a Gate joins it (`at`: the state whose Gate
 * counts, as the fight closes it). @param {GameState} s @param {string} loc @param {GameState} [at]
 */
function ground(s, loc, at = s) {
  const other = at.board[loc].gate;
  const sum = (/** @type {Record<string, number>} */ x, /** @type {Record<string, number>} */ y) => Object.fromEntries([...new Set([...Object.keys(x), ...Object.keys(y)])].map((k) => [k, (x[k] ?? 0) + (y[k] ?? 0)]));
  return other ? { tokens: sum(s.board[loc].tokens, s.board[other].tokens), sway: sum(s.board[loc].sway, s.board[other].sway) } : s.board[loc];
}

/** A fight before it happens. @param {GameState} s @param {string} loc */
function before(s, loc) {
  const place = ground(s, loc);
  const sides = Object.entries(place.tokens).filter(([, n]) => n > 0).map(([f, n]) => `${tokens(f, n)}<b>${n}</b>`);
  const bids = s.seating.map((pid) => [pid, place.sway[pid] ?? 0]).filter(([, n]) => Number(n) > 0).sort((x, y) => Number(y[1]) - Number(x[1]));
  return `${eq(sides.join(op('vs')))}${bids.length ? eq(op('sway here'), ...bids.map(([pid, n]) => `${cubes(String(pid), Number(n))}<span class="small">${who(String(pid))}</span>`)) : '<p>Nobody has sway here: the dead go back to their supplies.</p>'}`;
}

/** The engine's log lines speak of the learner's seat in the third person ("You takes"); put them in the second. @param {string} line */
const youify = (line) => line.replace(/\bYou takes\b/g, 'You take').replace(/\bYou's\b/g, 'Your').replace(/\bYou plays\b/g, 'You play');

/**
 * A fight in a few short lines, from the engine's own log: who beat whom,
 * and each player's piles together.
 * @param {GameState} a @param {GameState} b @param {string} loc
 */
function fightLines(a, b, loc) {
  const was = a.log.find((e) => e.round === a.round)?.events.length ?? 0;
  const raw = (b.log.find((e) => e.round === b.round)?.events ?? []).slice(was).map((l) => youify(l.trim()));
  const name = locationById(loc).name;
  /** @type {Map<string, string[]>} */
  const piles = new Map();
  const out = [];
  for (const line of raw) {
    const pile = /^(.+?) takes? a pile of (\d+) (.+)\.$/.exec(line);
    if (pile) { piles.set(pile[1], [...(piles.get(pile[1]) ?? []), `${pile[2]} ${pile[3]}`]); continue; }
    const beat = /^.+?: (.+) beat (.+?);/.exec(line);
    if (beat) { out.push(`<b>${esc(beat[1])}</b> beat ${esc(beat[2])}`); continue; }
    out.push(esc(line.replace(`${name}: `, '')));
  }
  for (const [pid, ps] of piles) out.push(`${esc(pid)} ${pid === 'You' ? 'take' : 'takes'} ${esc(ps.join(' + '))}`);
  return `<ul class="tut-changes">${out.map((l) => `<li>${l}</li>`).join('')}</ul>`;
}

/**
 * A rule this fight is the first to show, said once, under it; one a fight, so the rest wait for the next that shows them.
 * @param {GameState} a @param {GameState} b @param {string} loc
 */
function firsts(a, b, loc) {
  const place = ground(a, loc), later = ground(b, loc, a);
  const bids = a.seating.map((pid) => ({ pid, n: place.sway[pid] ?? 0 })).filter((x) => x.n > 0).sort((x, y) => y.n - x.n);
  const sizes = Object.values(place.tokens).filter((n) => n > 0).sort((x, y) => y - x);
  const scorched = b.board[loc].scorched;
  const took = a.factions.some((f) => b.players[YOU].trophies[f] > a.players[YOU].trophies[f]);
  /** The rule's key, whether this fight shows it, and its words. @type {[string, boolean, string][]} */
  const rules = [
    ['scorch', scorched, 'Equal groups, on ground neither calls home: both are wiped out, nobody collects, and the location is gone for good.'],
    ['alone', !scorched && bids.length === 1, `Only one bidder, so ${who(bids[0]?.pid ?? YOU)} ${verb(bids[0]?.pid ?? YOU, 'takes', 'take')} both piles.`],
    ['tied', !scorched && bids.length > 1 && bids[0].n === bids[1].n, 'Tied for the most sway: a group on its own archetype\'s ground wins the tie. Otherwise nobody tied collects.'],
    ['level', !scorched && sizes.length === 2 && sizes[0] === sizes[1], 'Equal groups: the one on its own archetype\'s ground wins.'],
    ['claim', !scorched && bids.some((x) => x.n > (later.sway[x.pid] ?? 0)), 'The top bidder\'s sway leaves, all of it back to their supply. Everyone else\'s stays.'],
    ['secret', took, 'Everyone sees who takes a pile, but trophy totals stay secret.'],
  ];
  const rule = rules.find(([key, shows]) => shows && !R.taught[key]);
  return rule && once(rule[0]) ? `<p class="small">${rule[2]}</p>` : '';
}

/** A fight's result, from the engine's own log lines. @param {GameState} a @param {GameState} b @param {string} loc */
const after = (a, b, loc) => `${fightLines(a, b, loc)}${firsts(a, b, loc)}`;

/** The votes so far, as a short clause (rounds as votes, D51). */
function votesNow() {
  const votes = view().votes;
  return votes ? `; votes so far: invaders ${votes.invaders}, island ${votes.island}` : '';
}

/** After round 1: skip to the end, or play on. @type {Step} */
function choiceStep() {
  const t = opt('threshold');
  return { type: 'modal', title: 'That was a round', html: `
    ${eq(chip('draft'), op('→'), chip('play'), op('→'), CLASH, op('→'), miniGauge(totalPresence(view()), t), op('→'), chip('nightfall'))}
    <p>Night has left ${totalPresence(view())} monsters, against the mark of ${t}${votesNow()}. ${plural(rounds() - 1, 'round')} to go: play on, or skip to the ending.</p>`,
  buttons: [
    { label: 'Play the rest', run: () => { next(playHelp); void go(); } },
    { label: 'Skip to the end', primary: true, run: () => { next(skipStep, drive); void go(); } },
  ] };
}

/** Before playing on: how to play from the table. @type {Step} */
function playHelp() {
  return { type: 'modal', title: 'Your game', html: `
    <ul class="tut-list">
      <li><b>Draft:</b> tick the cards to keep in your hand, then ✓.</li>
      <li><b>A plan:</b> click a card, choose its location or faction row, then click the lit targets on the board.</li>
      <li><b>An offering:</b> the sway button by a suit card's name spends it for sway.</li>
      <li><b>Every card:</b> you play every card you keep, one a turn.</li>
      <li><b>Hints:</b> Hints, in the Table menu (top right), cycles off → marks → marks and panel.</li>
    </ul>
    <p class="small muted">Hover a lit target to preview what it does.</p>${finePrint()}`,
  buttons: [{ label: 'Play', primary: true, run: () => { R.mode = 'play'; R.chapter = 'Your game'; next(drive); void go(); } }] };
}

/** Fast-forward (unseen) to the move that ends the last round's play, then show its fights and the end. @type {Step} */
function skipStep() {
  R.chapter = 'The end';
  const last = rounds();
  /** @type {{ pid: string, move: Move } | null} */
  let final = null;
  for (let i = 0; i < 5000 && !final && R.table.state.phase !== 'ended'; i++) {
    const s = R.table.state;
    if (s.phase === 'draft') {
      const move = autoMove(R.table, YOU);
      if (move && !s.players[YOU].picked) play(R.table, YOU, move);
      botPicks(R.table);
      continue;
    }
    const pid = /** @type {string} */ (nextActor(s));
    const move = /** @type {Move} */ (autoMove(R.table, pid));
    if (s.round === last && endsPlay(s, move)) final = { pid, move };
    else play(R.table, pid, move);
  }
  return present(R.table.state, { instant: true }).then(() => {
    if (final) next(...resolveSteps(final.pid, final.move, 'show').map((step) => () => Promise.resolve(step()).then((sh) => (sh && sh.type === 'spot' ? { ...sh, auto: false } : sh))));
    return { type: 'spot', target: SEL.presence, title: `Round ${last}: the last fights`, html: `<p>The bots played rounds 2–${last - 1} and the last round's cards. ${totalPresence(view())} monsters before the last fights.</p>` };
  });
}

/** The end of the game, from its real result. @returns {Step[]} */
function endSteps() {
  return [() => present(R.table.state).then(() => {
    R.mode = 'guided';
    R.chapter = 'The end';
    const v = view();
    const r = /** @type {NonNullable<PlayerView['result']>} */ (v.result);
    const t = opt('threshold');
    const decide = r.side === 'island' ? '<b>complete sets decide</b>' : `<b>the ${r.factions.map(F).join(' and ')} decide</b>, by sway`;
    const html = v.votes
      ? `<p>The votes: invaders <b>${v.votes.invaders}</b>, island <b>${v.votes.island}</b>. The ${r.side === 'island' ? 'island' : 'invaders'} won, so ${decide}.</p><p class="small muted">${totalPresence(v)} monsters after the last fights, against the mark of ${t}.</p>`
      : `<p><b>${totalPresence(v)}</b> monsters left: ${r.side === 'island' ? `${t} or fewer` : `more than ${t}`}, so ${decide}.</p>`;
    return { type: 'spot', target: SEL.presence, title: v.votes ? 'The votes' : 'The count', html };
  }), () => {
    const v = view();
    const r = /** @type {NonNullable<PlayerView['result']>} */ (v.result);
    const mine = v.me.trophies;
    const rows = v.seating.slice().sort((x, y) => r.scores[y] - r.scores[x]).map((pid) => `<li>${cubeHtml(colour(pid), 10)} ${who(pid)}: <b>${r.scores[pid]}</b>${r.players.includes(pid) ? ' <span class="tag">wins</span>' : ''}</li>`).join('');
    const how = r.side === 'island'
      ? `<p>Complete sets decide: each score is your fewest colour. Yours:</p>${trophyRow(v.factions, v.factions.map((f) => mine[f]))}${Math.max(...v.seating.map((pid) => r.scores[pid])) === 0 ? '<p class="small">Nobody hunted every kind, so nobody completed a set.</p>' : ''}`
      : `<p>The ${r.factions.map(F).join(' and ')} decide: each score is sway with ${r.factions.length > 1 ? 'them' : 'them'} minus their trophies. Yours: ${r.factions.map((f) => `${v.players[YOU].standing[f]} − ${mine[f]}`).join(' + ')}.</p>`;
    const best = Math.max(...v.seating.map((pid) => r.scores[pid]));
    const tied = v.seating.filter((pid) => r.scores[pid] === best);
    const tie = tied.length > 1 ? `<p class="small">${tied.map(who).join(', ')} tied on ${best}. ${r.side === 'island' ? 'Ties go to the next-fewest colour, then the next.' : 'Ties go to the fewest trophies of the winning faction, then affinity, then the next faction down.'}${r.players.length > 1 ? ' Still tied, they share the win.' : ''}</p>` : '';
    return { type: 'modal', title: r.players.includes(YOU) ? 'You win!' : `${r.players.map(esc).join(' and ')} ${r.players.length > 1 ? 'win' : 'wins'}`, html: `${how}${tie}<ol class="tut-list tut-scores">${rows}</ol><p class="small muted">That's the whole game. Start a real one from the host page.</p>${finePrint()}`,
      buttons: [{ label: 'Start over', run: () => location.reload() }, { label: 'Host page', primary: true, run: () => { location.href = '/host'; } }] };
  }];
}

// ---------------------------------------------------------------------------
// The runner
// ---------------------------------------------------------------------------

/** Run steps until one shows something. */
async function go() {
  if (R.busy) return;
  R.busy = true;
  clearTimer();
  hideAll();
  try {
    for (;;) {
      const step = R.queue.shift();
      if (!step) break;
      const snap = snapshot();
      snap.queue.unshift(step);
      const show = await step();
      if (!show) continue;
      R.history.push(snap);
      display(show);
      break;
    }
  } finally {
    R.busy = false;
  }
}

/** Back one shown step: restore the game as it was before it, and show it again. */
async function back() {
  if (R.busy || R.mode !== 'guided' || R.history.length < 2) return;
  clearTimer();
  R.history.pop();
  const snap = /** @type {(typeof R.history)[number]} */ (R.history.pop());
  R.table = copyTable(snap.table);
  R.queue = snap.queue.slice();
  R.taught = { ...snap.taught };
  R.chapter = snap.chapter;
  R.night = snap.night && { round: snap.night.round, before: clone(snap.night.before) };
  hooks.ui.note = null;
  hooks.choose(null);
  await present(R.table.state, { instant: true });
  return go();
}

function clearTimer() {
  if (R.timer) clearTimeout(R.timer);
  R.timer = null;
}

// ---------------------------------------------------------------------------
// The overlay: spotlight, tooltip, modal
// ---------------------------------------------------------------------------

/** @type {{ root: HTMLElement, block: HTMLElement, dim: SVGSVGElement, holes: SVGGElement, tip: HTMLElement, wrap: HTMLElement, modal: HTMLElement }} */
let el;
/** The elements spotlit now. @type {string[]} */
let lit = [];

function build() {
  const root = document.createElement('div');
  root.className = 'tut';
  // The spotlight: a dimmed layer with a hole cut for each lit element (a hexagon for a hex), so several places can be lit at once.
  root.innerHTML = `<div class="tut-block"></div>
    <svg class="tut-dim" hidden aria-hidden="true"><defs><mask id="tut-holes"><rect width="100%" height="100%" fill="white"/><g class="tut-holes" fill="black"></g></mask></defs><rect class="tut-dim-fill" width="100%" height="100%" mask="url(#tut-holes)"/></svg>
    <div class="tut-tip" role="dialog" aria-live="polite" hidden></div>
    <div class="tut-wrap" hidden><div class="tut-modal panel" role="dialog" aria-modal="true"></div></div>`;
  document.body.appendChild(root);
  const q = (/** @type {string} */ s) => /** @type {HTMLElement} */ (root.querySelector(s));
  el = { root, block: q('.tut-block'), dim: /** @type {SVGSVGElement} */ (/** @type {unknown} */ (q('.tut-dim'))), holes: /** @type {SVGGElement} */ (/** @type {unknown} */ (q('.tut-holes'))), tip: q('.tut-tip'), wrap: q('.tut-wrap'), modal: q('.tut-modal') };
  root.addEventListener('click', (event) => {
    const b = event.target instanceof HTMLElement ? event.target.closest('[data-tut]') : null;
    if (!b) return;
    const what = /** @type {HTMLElement} */ (b).dataset.tut;
    // Next on a step that asks for a move on the table plays the hint's move for the learner (designer, 2026-12-20).
    if (what === 'next') advance();
    if (what === 'back') void back();
    if (what === 'pause') { R.paused = !R.paused; if (R.paused) clearTimer(); else void go(); renderTipNav(); }
    if (what === 'leave' && confirm('Leave the tutorial?')) location.href = '/host';
    if (what?.startsWith('button:')) R.shown?.type === 'modal' && R.shown.buttons?.[Number(what.slice(7))]?.run();
  });
  document.addEventListener('keydown', (event) => {
    if (R.shown?.type === 'modal' && R.shown.buttons) return;
    // Enter on a focused button is that button's click; anywhere else, Enter and → are Next, the same on every step.
    if (event.target instanceof HTMLInputElement || (event.key === 'Enter' && event.target instanceof HTMLButtonElement)) return;
    if (event.key === 'ArrowRight' || event.key === 'Enter') { event.preventDefault(); advance(); }
    if (event.key === 'ArrowLeft' && R.mode === 'guided') { event.preventDefault(); void back(); }
  });
  const follow = () => { place(); requestAnimationFrame(follow); };
  requestAnimationFrame(follow);
}

function hideAll() {
  el.dim.toggleAttribute('hidden', true);
  el.tip.hidden = true;
  el.wrap.hidden = true;
  lit = [];
}

/** The nav row: chapter, Back, Next (or Pause in the modes that run themselves), Leave. */
function nav() {
  const guided = R.mode === 'guided';
  const backBtn = guided ? `<button class="btn" data-tut="back"${R.history.length < 2 ? ' disabled' : ''}>Back</button>` : '';
  const auto = !guided || (R.shown?.type === 'spot' && !!R.shown.auto);
  const go_ = !auto ? '<button class="btn btn-primary" data-tut="next">Next</button>'
    : `<button class="btn" data-tut="pause">${R.paused ? 'Resume' : 'Pause'}</button>${R.paused ? '<button class="btn btn-primary" data-tut="next">Next</button>' : ''}`;
  return `<div class="tut-nav"><span class="tut-chapter">${esc(R.chapter)}</span><span class="tut-nav-btns"><button class="btn" data-tut="leave">Leave</button>${backBtn}${go_}</span></div>`;
}
function renderTipNav() {
  const n = el.tip.querySelector('.tut-nav');
  if (n) n.outerHTML = nav();
}

/** Elements fixed to the window (the hand, bar and tabs on desktop) never need scrolling to. @param {Element} x */
const fixedEl = (x) => { const f = x.closest('.dock, .hand, .side-stack, .overlay'); return !!f && getComputedStyle(f).position === 'fixed'; };
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Bring a step's subject into view before anything moves, so its pieces are
 * seen flying: all the lit places centred if they fit, else the first. The
 * hand collapses unless the step is about it.
 * @param {string | string[]} target @returns {Promise<void>}
 */
function focusOn(target) {
  const sels = [target].flat();
  hooks.hand(sels.every((t) => t.startsWith('#hand')) ? 'raise' : 'tuck');
  const els = sels.flatMap((sel) => [...document.querySelectorAll(sel)]).filter((x) => !fixedEl(x));
  if (!els.length) return Promise.resolve();
  const before = window.scrollY;
  if (phone()) els[0].scrollIntoView({ behavior: 'smooth', block: 'start', inline: 'center' });
  else {
    const rs = els.map((x) => x.getBoundingClientRect());
    const top = Math.min(...rs.map((r) => r.top)), bottom = Math.max(...rs.map((r) => r.bottom));
    const fits = bottom - top <= window.innerHeight * 0.8;
    const mid = fits ? (top + bottom) / 2 : (rs[0].top + rs[0].bottom) / 2;
    const y = Math.max(0, window.scrollY + mid - window.innerHeight / 2);
    if (Math.abs(y - before) > 4) window.scrollTo({ top: y, behavior: 'smooth' });
    else return Promise.resolve();
  }
  return sleep(450);
}

/** Point at a step's subject, then run what moves (so it's seen), then show the step. @param {Show} show @param {() => Promise<unknown>} run @returns {Promise<Show>} */
const lead = (show, run) => (show.type === 'spot' && R.mode !== 'play' ? focusOn(show.target) : Promise.resolve()).then(run).then(() => show);

/**
 * Swap a step's text in place: the old fades out where it was, the new fades
 * in, and the box eases to the new height (designer: text changes without
 * jumps). @param {Element} box  a .tut-textbox @param {string} html
 */
function swapText(box, html) {
  const old = box.querySelector('.tut-text:not(.is-leaving)');
  const fresh = document.createElement('div');
  fresh.className = 'tut-text is-arriving';
  fresh.innerHTML = html;
  const from = /** @type {HTMLElement} */ (box).offsetHeight;
  old?.classList.add('is-leaving');
  box.appendChild(fresh);
  const to = fresh.offsetHeight;
  const b = /** @type {HTMLElement} */ (box);
  b.style.height = `${from}px`;
  void b.offsetHeight;
  b.style.height = `${to}px`;
  requestAnimationFrame(() => fresh.classList.remove('is-arriving'));
  setTimeout(() => { old?.remove(); b.style.height = ''; }, 280);
}
/** Cross-fade a heading's text. @param {Element | null} h @param {string} text */
function swapTitle(h, text) {
  if (!h || h.textContent === text) return;
  h.classList.add('is-swapping');
  setTimeout(() => { h.textContent = text; h.classList.remove('is-swapping'); }, 120);
}

/** @param {Show} show */
function display(show) {
  const before = R.shown;
  R.shown = show;
  R.waiting = show.type === 'wait';
  if (show.type !== 'wait') hooks.focus(null); // the focus lasts while the learner's move is awaited
  el.block.hidden = show.type === 'wait' || R.mode === 'play';
  // The hand stays collapsed unless the step is about it (or it's the learner's move).
  if (show.type === 'modal') hooks.hand('tuck');
  if (show.type === 'wait') hooks.hand('rest');
  if (show.type === 'wait') {
    hideAll();
    if (R.mode !== 'guided') return; // watching or playing on: the table alone
  }
  if (show.type === 'modal') {
    el.wrap.hidden = false;
    const staged = el.modal.querySelector('.tut-intro, [data-stage-key]');
    if (show.stage && el.modal.dataset.stageKey === show.stage.key && staged) {
      // Same modal, next stage: no redraw, so everything moves by transition.
      el.modal.querySelectorAll('.tut-intro').forEach((x) => { /** @type {HTMLElement} */ (x).dataset.stage = String(show.stage?.n); });
      const navEl = el.modal.querySelector('.tut-nav');
      if (navEl) navEl.outerHTML = nav();
      /** @type {HTMLElement | null} */ (el.modal.querySelector('.btn-primary'))?.focus({ preventScroll: true });
      return;
    }
    // A scene beat that carries straight on from the last one: update it in place.
    const slotNow = el.modal.querySelector('.tut-scene-slot');
    if (show.scene && !show.buttons && before?.type === 'modal' && before.scene && slotNow && el.modal.querySelector('.tut-textbox')) {
      swapTitle(el.modal.querySelector('h2'), show.title);
      swapText(/** @type {Element} */ (el.modal.querySelector('.tut-textbox')), show.html);
      const navEl = el.modal.querySelector('.tut-nav');
      if (navEl) navEl.outerHTML = nav();
      const sc = show.scene;
      const slot = /** @type {HTMLElement} */ (slotNow);
      if (before.scene.to !== sc.from) morph(slot, sceneHtml(sc.from, sc.focus)); // the next picture opens from this one
      if (sc.from !== sc.to) setTimeout(() => { if (R.shown === show) void playScene(slot, sc.from, sc.to, sc.fight, sc.focus); }, 120);
      else {
        morph(slot, sceneHtml(sc.to, sc.focus));
        if (sc.fight) setTimeout(() => { if (R.shown === show) void tussle(slot, /** @type {string} */ (sc.fight)); }, 200);
      }
      /** @type {HTMLElement | null} */ (el.modal.querySelector('.btn-primary'))?.focus({ preventScroll: true });
      return;
    }
    const buttons = show.buttons
      ? `<div class="tut-nav"><span class="tut-chapter">${esc(R.chapter)}</span><span class="tut-nav-btns">${R.mode === 'guided' && R.history.length > 1 ? '<button class="btn" data-tut="back">Back</button>' : ''}${show.buttons.map((b, i) => `<button class="btn${b.primary ? ' btn-primary' : ''}" data-tut="button:${i}">${esc(b.label)}</button>`).join('')}</span></div>`
      : nav();
    el.modal.innerHTML = `${show.title ? `<h2>${esc(show.title)}</h2>` : ''}<div class="tut-body">${show.scene ? `<div class="tut-scene-slot">${sceneHtml(show.scene.from, show.scene.focus)}</div>` : ''}<div class="tut-textbox"><div class="tut-text">${show.html}</div></div></div>${buttons}`;
    el.modal.dataset.stageKey = show.stage?.key ?? '';
    if (show.stage) el.modal.querySelectorAll('.tut-intro').forEach((x) => { /** @type {HTMLElement} */ (x).dataset.stage = String(show.stage?.n); });
    const sc = show.scene;
    if (sc) {
      const slot = /** @type {HTMLElement} */ (el.modal.querySelector('.tut-scene-slot'));
      if (sc.from !== sc.to) setTimeout(() => { if (R.shown === show) void playScene(slot, sc.from, sc.to, sc.fight, sc.focus); }, 450);
      else if (sc.fight) setTimeout(() => { if (R.shown === show) void tussle(slot, /** @type {string} */ (sc.fight)); }, 450);
    }
    /** @type {HTMLElement | null} */ (el.modal.querySelector('.btn-primary'))?.focus({ preventScroll: true });
    return;
  }
  // The learner's move: the spotlight follows the focus marks click by click, the bar's prompt and buttons lit too;
  // the dimming never blocks a click (designer, 2026-12-20).
  // In the draft every card stays lit: the choice is among them all, the suggested keeps marked in gold.
  lit = show.type === 'wait' ? [...(R.table.state.phase === 'draft' ? [SEL.hand] : []), ...show.target, '#hand .card.is-lead', '.is-focus', '.is-focus-next', SEL.bar] : Array.isArray(show.target) ? show.target : [show.target];
  if (R.mode !== 'play' && show.type !== 'wait') void focusOn(lit); // the learner's move keeps the hand where play puts it
  el.dim.toggleAttribute('hidden', R.mode === 'play');
  el.tip.hidden = false;
  el.tip.classList.toggle('is-caption', R.mode === 'play');
  el.tip.classList.toggle('is-turn', show.type === 'wait'); // the learner's move: clear of the hand on a phone
  const box = el.tip.querySelector('.tut-textbox');
  if ((before?.type === 'spot' || before?.type === 'wait') && box && R.mode !== 'play') {
    // Spot after spot: the tooltip glides to its new place and its text cross-fades.
    swapTitle(el.tip.querySelector('h3'), show.title.replace(/<[^>]+>/g, ''));
    swapText(box, show.html);
    const navEl = el.tip.querySelector('.tut-nav');
    if (navEl) navEl.outerHTML = nav();
  } else {
    el.tip.style.left = ''; el.tip.style.top = ''; // each step finds its own place
    el.tip.innerHTML = `<h3>${show.title}</h3><div class="tut-body"><div class="tut-textbox"><div class="tut-text">${show.html}</div></div></div>${R.mode === 'play' ? '' : nav()}`;
  }
  place();
  if (show.type === 'spot' && (R.mode !== 'guided' || show.auto) && !R.paused) R.timer = setTimeout(() => void go(), show.dwell ?? DWELL[R.mode]);
}

/** The phone layout (app.css's phone block). */
const phone = () => window.matchMedia('(max-width: 600px), (hover: none) and (pointer: coarse)').matches;

/** Keep the spotlight on its elements and the tooltip beside it (every frame: pages scroll and cards move). */
function place() {
  if (!el || el.tip.hidden || !lit.length) return;
  const vw = window.innerWidth, vh = window.innerHeight;
  const pad = 6;
  // Each lit element, clamped to the window; a hex is lit as its own hexagon.
  const lits = lit.flatMap((s, i) => [...document.querySelectorAll(s)].map((x) => ({ x, i }))).map(({ x, i }) => {
    const hex = x.matches('[data-tile]') ? x.querySelector('.hex') ?? x : null;
    const r = (hex ?? x).getBoundingClientRect();
    return { i, hex: !!hex, left: Math.max(2, r.left - (hex ? 0 : pad)), top: Math.max(2, r.top - (hex ? 0 : pad)), right: Math.min(vw - 2, r.right + (hex ? 0 : pad)), bottom: Math.min(vh - 2, r.bottom + (hex ? 0 : pad)) };
  }).filter((r) => r.right > r.left && r.bottom > r.top);
  if (!lits.length) return;
  const holes = lits.map((r) => {
    if (!r.hex) return `<rect x="${r.left}" y="${r.top}" width="${r.right - r.left}" height="${r.bottom - r.top}" rx="3"/>`;
    const cx = (r.left + r.right) / 2, q = (r.bottom - r.top) / 4;
    return `<polygon points="${cx},${r.top} ${r.right},${r.top + q} ${r.right},${r.bottom - q} ${cx},${r.bottom} ${r.left},${r.bottom - q} ${r.left},${r.top + q}"/>`;
  }).join('');
  if (el.holes.innerHTML !== holes) el.holes.innerHTML = holes;
  if (R.mode === 'play' || phone()) { el.tip.style.left = ''; el.tip.style.top = ''; return; } // a caption or a phone's sheet: placed by its class
  // The tooltip goes where it covers the least of what's lit: beside all the
  // lit places, else beside the main one (the first target), else a corner.
  const tw = el.tip.offsetWidth, th = el.tip.offsetHeight, gap = 12, m = 16;
  const around = (/** @type {typeof lits} */ rs) => {
    const b = { left: Math.min(...rs.map((r) => r.left)), top: Math.min(...rs.map((r) => r.top)), right: Math.max(...rs.map((r) => r.right)), bottom: Math.max(...rs.map((r) => r.bottom)) };
    const cx = (b.left + b.right) / 2 - tw / 2, cy = (b.top + b.bottom) / 2 - th / 2;
    return [[cx, b.bottom + gap], [cx, b.top - gap - th], [b.right + gap, cy], [b.left - gap - tw, cy]];
  };
  const spots = [...around(lits), ...around(lits.filter((r) => r.i === lits[0].i)), [m, m], [vw - tw - m, m], [m, vh - th - m], [vw - tw - m, vh - th - m]]
    .map(([x, y]) => [Math.max(m, Math.min(vw - tw - m, x)), Math.max(m, Math.min(vh - th - m, y))]);
  const covered = (/** @type {number} */ x, /** @type {number} */ y) => lits.reduce((n, r) => n + Math.max(0, Math.min(x + tw, r.right) - Math.max(x, r.left)) * Math.max(0, Math.min(y + th, r.bottom) - Math.max(y, r.top)), 0);
  const nowX = parseFloat(el.tip.style.left), nowY = parseFloat(el.tip.style.top);
  let best = spots[0], least = Infinity;
  for (const [x, y] of spots) { const c = covered(x, y); if (c < least - 1) { least = c; best = [x, y]; } }
  // Stay put unless moving uncovers more (no jitter while cards settle).
  if (!Number.isNaN(nowX) && covered(nowX, nowY) <= least + 1 && nowX >= m - 1 && nowX <= vw - tw - m + 1 && nowY >= m - 1 && nowY <= vh - th - m + 1) return;
  el.tip.style.left = `${Math.round(best[0])}px`;
  el.tip.style.top = `${Math.round(best[1])}px`;
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

/** Next: on a step that waits for the learner's move, it plays the move it names. */
function advance() {
  if (R.shown?.type === 'wait') autoPlay();
  else void go();
}

/**
 * What Next plays, and why: the hint's own words (hints.js), said by the narration, the tutorial's one voice
 * (designer, 2026-12-20: one system, not a hint panel beside it).
 */
const nextSays = () => {
  const h = tutorialHint();
  return h ? `<p class="tut-next">Next: <b>${esc(h.title.replace(/ \((LOC|FAC)\)/, ''))}</b></p>${h.why.slice(0, 1).map((w) => `<p class="small">${esc(w)}</p>`).join('')}` : '';
};

/** Next, while round 1 waits on the learner: their move is the hint's, made as if they had clicked it. */
function autoPlay() {
  if (!R.waiting || R.busy) return;
  const move = ahead().move;
  if (!move) return;
  hooks.choose(null);
  onMove(move);
}

/** The player's own moves, in play mode. @param {Move} move */
function onMove(move) {
  if (!R.waiting || R.busy) return hooks.toast('Wait for your turn');
  const verdict = check(R.table, YOU, move);
  if (!verdict.ok) return hooks.toast(verdict.reason);
  R.waiting = false;
  // The bots' dice run as if the learner's move had been chosen by autoMove (as the deal was found), whatever they play.
  const a = ahead();
  R.table.rng = a.rng;
  R.table.memory = clone(a.memory);
  if (move.type === 'pick') {
    play(R.table, YOU, move);
    void present(R.table.state, { instant: true }).then(() => go());
    return;
  }
  next(...turnSteps(YOU, move));
  void go();
}

/** @param {TableHooks} h */
export function start(h) {
  hooks = h;
  hooks.ui.local = onMove;
  hooks.ui.connectionNote = '';
  build();
  R.queue = [...lessons(), drive];
  void present(R.table.state, { instant: true }).then(() => go());
}
