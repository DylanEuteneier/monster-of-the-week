// @ts-check
/**
 * Monster of the Week — the table. Renders one player's view and sends moves.
 *
 * The client never decides anything: every move round-trips to the Durable
 * Object. The engine is imported only for previews and derived values.
 *
 * The first draft (Appendix G): the island with its pieces, each player's
 * standing, and one panel per phase (draft, play, nightfall, the end). Targets
 * are chosen on the board one step at a time: each step's candidates are
 * spotlit (hexes) or lit gold (tokens), and the server checks the result.
 */
import { spec, factionById, locationById, cardById, waitingOn, nextChoice, checkTarget, previewTarget, fleeOptions, returnRoom, readingConditions, pickConditions, describeTarget, listTargets } from './rules.js';
import art from './assets/sprites.json' with { type: 'json' };
import { SEAT_COLOURS, tokenHtml, cubeHtml, hexHtml, effectHtml, markImg, EFFECTS } from './pieces.js';
import { cardHtml as baseCardHtml, suitIcon } from './cards.js';
import { NOUNS, suitedMark } from './icons.js';
import { planFlights, fly } from './motion.js';
import { targetSteps } from './guide.js';
import { tussleOn } from './fx.js';

/** @typedef {import('./rules.js').PlayerView} PlayerView */
/** @typedef {import('./rules.js').Move} Move */
/** @typedef {{ from: string, text: string, at: number }} ChatLine */

const PALETTE = SEAT_COLOURS;   // seat colours match the sway cubes
const SPRITES = /** @type {Record<string, { width: number, height: number, src: string }>} */ (art.sprites);
const HEXES = /** @type {Record<string, { width: number, height: number, src: string }>} */ (art.hexes ?? {});
const TOAST_MS = 4000;
const RECONNECT_MS = 2000;
const HOST_KEY_STORAGE = 'motw-host-key';

// ---------------------------------------------------------------------------
// Client state
// ---------------------------------------------------------------------------

const ui = {
  token: location.pathname.startsWith('/p/') ? location.pathname.slice(3) : '',
  /** The tutorial (/tutorial): a game held in this tab, driven by tutorial.js; moves go to `local`. */
  tutorial: location.pathname === '/tutorial',
  /** @type {((move: Move) => void) | null} where moves go instead of the server (the tutorial) */
  local: null,
  /** words for the bar and header in place of the phase's own (the tutorial's resolve steps) */
  /** @type {string | null} */
  note: null,
  /** raise the whole hand, as in the draft (the tutorial shows a card) */
  raise: false,
  /** collapse the hand out of the way (the tutorial points at the board or elsewhere) */
  tuck: false,
  /** Hotseat: one tab plays every human seat. Tokens come from the admin API with the host key. */
  hotseat: {
    enabled: location.pathname === '/hotseat',
    /** @type {{ player: string, token: string }[]} */
    seats: [],
    /** A seat clicked to look at: the seat that was to act then (undefined when following the action). @type {string | null | undefined} */
    peek: undefined,
    /** set while we deliberately close a socket to switch seats, so the close handler does not reconnect */
    switching: false,
  },
  /** @type {string[]} */
  bots: [],
  /** Night Terrors' nightfall (Nocturnal signature): the flight being chosen at the current mark */
  /** @type {{ faction?: string, to?: string }} */
  flee: {},
  /** Standing from the board at nightfall (nightStanding = choose): how much to take with each faction */
  /** @type {Record<string, number> | null} */
  earn: null,
  /** A way back (2026-10-26): the suit card being played to bring its faction back, and where each token goes */
  /** @type {{ card: string, places: string[] } | null} */
  returning: null,
  /** an unsuited card being spent for sway: the faction is picked next (D45) */
  wild: /** @type {string | null} */ (null),
  /** a move sent, its view not back yet */
  sending: false,
  /** the server runs older rules than these files (wrangler dev stopped reloading) */
  stale: false,
  /** @type {PlayerView | null} */
  view: null,
  /** @type {string[]} */
  online: [],
  /** @type {ChatLine[]} */
  chat: [],
  /** @type {WebSocket | null} */
  socket: null,
  connectionNote: location.pathname === '/tutorial' ? 'Setting up the tutorial…' : 'Connecting…',
  /** round:phase; unsent choices reset when it changes */
  phaseKey: '',
  /** @type {{ text: string, kind: 'error' | 'info' } | null} */
  toast: null,
  /** draft: cards ticked to keep */
  /** @type {string[]} */
  keep: [],
  /** play: the card whose target is being built on the board */
  /** @type {string | null} */
  choosing: null,
  /** @type {import('./rules.js').Target} */
  target: {},
  /** the game end the summary was shown for (it opens once by itself) */
  endShown: '',
  /** a marking card (Spill Blood, Study the Bodies): the location picked whose payer is still to choose */
  /** @type {string | null} */
  payerAt: null,
  /** the lit choice whose outcome is previewed on the board */
  /** @type {HTMLElement | null} */
  previewing: null,
  /** the target before each pick, so Back undoes one step at a time */
  /** @type {import('./rules.js').Target[]} */
  undo: [],
  /** The step leadOn last brought into view. */
  ledTo: '',
  /** A count being chosen (a pick the rules take again at once): the target before it, what was picked, how many, the most.
   * @type {{ before: import('./rules.js').Target, action: string, location: string, faction: string, n: number, max: number } | null} */
  stepper: null,
  /** table talk lines arrived while the overlay was closed */
  unread: 0,
  /** draft: how many cards were kept when ui.keep was last reset */
  keepFor: -1,
  /** the phone map window has been centred once */
  boardCentred: false,
  /** a side stack opened by a tap: 'sway', 'score' or null */
  /** @type {string | null} */
  sideOpen: null,
  /** The tutorial's focus (designer, 2026-12-20): the move its narration names, lit click by click in the tutorial's
   * gold, apart from hints. @type {Move | null} */
  focus: null,
  /**
   * Hints (designer, 2026-10-11): a suggested move with its reasons and the
   * rule it uses, everywhere but multiplayer games. The server answers each
   * request in order (got catches up with asked). Not in the tutorial.
   * mode (designer, 2026-10-11, cycled by the Hints button): off; marks (the
   * card, its way of playing and the locations marked on the table); full
   * (marks and the panel).
   * want: the position (hint key) a hint was asked for; byKey: the last hint the server sent, by its position
   * @type {{ on: boolean, mode: 'off' | 'marks' | 'full' | 'ask', hint: import('./hints.js').Hint | null, asked: number, got: number, want: string, byKey: Record<string, import('./hints.js').Hint | null>, lean: number }}
   */
  hints: { on: false, mode: 'off', hint: null, asked: 0, got: 0, want: '', byKey: {}, lean: -0.3 },
  /** the move being shown as it animates (another seat's, or your own): the bar says it in its chip */
  /** @type {{ player: string, move: import('./guide.js').SeenMove } | null} */
  acting: null,
  /** your move on its way to the server */
  /** @type {import('./rules.js').Move | null} */
  sendingMove: null,
  /** the server's hint key for the view on screen (which position a hint must be for) */
  viewKey: '',
  /** the slayer group card open in the accordion (null: your own) */
  /** @type {string | null} */
  expanded: null,
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** @param {unknown} value */
function esc(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch);
}

/** A supply drawn piece by piece; above 30, one piece and the number. @param {number} n @param {() => string} piece */
const pile = (n, piece) => (n > 30 ? `${piece()}<b class="pile-count">×${n}</b>` : Array.from({ length: n }, piece).join(''));

/** Last HTML written to each panel, so unchanged panels aren't rebuilt. @type {Map<string, string>} */
const written = new Map();

/** Replace a panel's HTML only if it changed (rebuilding hundreds of pieces is costly). @param {string} id @param {string} html */
function setHtml(id, html) {
  if (written.get(id) === html) return;
  written.set(id, html);
  $(id).innerHTML = html;
}

/** @param {string} id */
function $(id) {
  const element = document.getElementById(id);
  if (!element) throw new Error(`missing element #${id}`);
  return element;
}

/**
 * A sprite from public/assets/ at a whole-number scale, or '' if it isn't drawn yet.
 * @param {string} id
 * @param {number} scale
 */
function spriteImg(id, scale) {
  const sprite = SPRITES[id];
  if (!sprite) return '';
  return `<img class="sprite" src="${esc(sprite.src)}" width="${sprite.width * scale}" height="${sprite.height * scale}" alt="">`;
}

/** @param {string} playerId */
function colourOf(playerId) {
  const idx = ui.view?.seating.indexOf(playerId) ?? 0;
  return PALETTE[Math.max(idx, 0) % PALETTE.length];
}

/** @param {string} text @param {'error' | 'info'} [kind] */
function toast(text, kind = 'error') {
  ui.toast = { text, kind };
  renderToast();
  setTimeout(() => {
    if (ui.toast?.text === text) {
      ui.toast = null;
      renderToast();
    }
  }, TOAST_MS);
}

// ---------------------------------------------------------------------------
// Networking
// ---------------------------------------------------------------------------

function connect() {
  const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
  const socket = new WebSocket(`${protocol}://${location.host}/ws/${ui.token}`);
  ui.socket = socket;
  socket.addEventListener('open', () => {
    ui.connectionNote = '';
    render();
  });
  socket.addEventListener('message', (event) => handleServerMessage(String(event.data)));
  socket.addEventListener('close', (event) => handleClose(event));
}

/** @param {CloseEvent} event */
function handleClose(event) {
  ui.socket = null;
  if (ui.hotseat.switching) return;
  const permanent = event.code === 4000 || event.code === 4001 || event.code === 1008;
  ui.connectionNote = permanent ? `Disconnected: ${event.reason || 'this link is no longer valid'}` : 'Reconnecting…';
  render();
  if (!permanent) setTimeout(connect, RECONNECT_MS);
}

/** @param {string} raw */
function handleServerMessage(raw) {
  const message = JSON.parse(raw);
  if (message.type === 'state') { queueNow.got.push(`${message.view.toAct}<${message.last?.player ?? '-'}`); queueNow.got.splice(0, queueNow.got.length - 20); }
  if (message.type === 'state') {
    ui.bots = message.bots ?? [];
    ui.sending = false; // any new view answers a sent move (a draft pick's view names no move: it's secret)
    return void receiveState(message.view, message.online, false, undefined, { last: message.last, fights: message.fights, hintKey: message.hintKey });
  }
  if (message.type === 'presence') {
    ui.online = message.online;
    return renderPlayers();
  }
  if (message.type === 'chat') return receiveChat(message.lines, message.reset === true);
  if (message.type === 'error') { if (ui.sending) { ui.sending = false; renderPhase(); } return toast(message.reason); }
  if (message.type === 'stale') { ui.stale = true; return renderHeader(); }
  if (message.type === 'hint') {
    // Hints come when they are ready, asked for or worked out ahead (designer, 2026-10-28: they never block): kept by
    // position, shown if it is the one on screen.
    ui.hints.byKey = { ...ui.hints.byKey, [message.key]: message.hint };
    if (message.key === ui.hints.want) { ui.hints.got = ui.hints.asked; ui.hints.hint = message.hint; renderHint(); }
  }
}

/**
 * Views waiting to be shown. Each new view is shown in turn, after the pieces
 * that moved since the last one have flown there (motion.js), so every move,
 * bot turns included, is seen in order. A long queue flies faster.
 * meta: the move that made the view (another seat's turn is told by the
 * guide, at this screen's speed) and, at a round's end, its fights.
 * @typedef {{ last?: { player: string, move: import('./guide.js').SeenMove }, fights?: import('./guide.js').Fight[], hintKey?: string }} ViewMeta
 * @type {{ view: PlayerView, online: string[], instant: boolean, speed?: number, meta?: ViewMeta, done: () => void }[]}
 */
const incoming = [];
let animating = false;
/** What the view queue is doing, for scripts/watch-play.mjs when a table stalls (dev aid, not UI). */
/** @type {{ step: string, at: number, got: string[], shown: string[] }} */
const queueNow = { step: 'idle', at: 0, got: /** @type {string[]} */ ([]), shown: /** @type {string[]} */ ([]) };
/** @param {string} step */
const mark = (step) => { queueNow.step = step; queueNow.at = Date.now(); };
/** @type {any} */ (globalThis).motwQueue = () => ({ got: queueNow.got.slice(-6), shown: queueNow.shown.slice(-6), animating, queued: incoming.length, step: queueNow.step, forMs: Date.now() - queueNow.at, toAct: ui.view?.toAct, sending: ui.sending, speed: speedNow().id });

/** @param {PlayerView} view @param {string[]} online @param {boolean} [instant] skip the flight @param {number} [speed] how fast pieces fly (default: faster as the queue grows) @param {ViewMeta} [meta] @returns {Promise<void>} once shown */
function receiveState(view, online, instant = false, speed = undefined, meta = undefined) {
  return new Promise((done) => {
    incoming.push({ view, online, instant, speed, meta, done });
    if (!animating) void showNext();
  });
}

/** Show queued views one after another. Runs synchronously when nothing moves. */
async function showNext() {
  animating = true;
  while (incoming.length) {
    const item = /** @type {(typeof incoming)[number]} */ (incoming.shift());
    const before = ui.view;
    // The position's hint key first, whichever way the view is shown (a guided turn shows it too): a hint asked for
    // under an old key never matches the one that comes back.
    if (item.meta?.hintKey && item.meta.hintKey !== ui.viewKey) { ui.viewKey = item.meta.hintKey; ui.hints.byKey = Object.fromEntries(Object.entries(ui.hints.byKey).filter(([k]) => k.startsWith(ui.viewKey))); }
    const last = item.meta?.last;
    mark(`view ${item.view.round}:${item.view.phase} after ${last ? `${last.player} ${last.move.type}` : 'nothing'}`);
    // Another seat's move plays at this screen's speed (your own always at once, unpaused: designer, 2026-10-11).
    const other = !!before && !!last && last.player !== before.you && before.you === item.view.you;
    // The bar says the move while it plays out (designer, 2026-10-28).
    ui.acting = last && before && before.you === item.view.you && !item.instant ? { player: last.player, move: last.move } : null;
    if (ui.acting) renderPhase();
    const s = speedNow();
    try {
      if (before && !item.instant && item.meta?.fights?.length && !s.instant && before.you === item.view.you) {
        if (other && last && s.guide) await guideTurn(before, before, last, s);
        await tellRoundEnd(before, item.view, item.meta.fights, s);
        ui.acting = null;
        renderPhase(); // the bar leaves the move it was telling
        item.done();
        continue;
      }
      if (other && last && !item.instant && s.guide) {
        mark(`guide ${last.player} ${last.move.type}`);
        await guideTurn(before, item.view, last, s);
        ui.acting = null;
        renderPhase(); // the bar leaves the move it was telling
        item.done();
        continue;
      }
    } catch (error) {
      console.error('telling a turn failed:', error);
      $('guide').hidden = true; $('round-frame').hidden = true; unlight();
      ui.acting = null;
    }
    const instant = item.instant || (other && s.instant);
    const flights = before && !instant ? planFlights(before, item.view, colourOf) : [];
    mark(`fly ${flights.length}`);
    if (flights.length) await fly(flights, item.view.you, { speed: item.speed ?? (other ? s.speed : 1) + incoming.length * 0.75 });
    ui.acting = null;
    showState(item.view, item.online);
    item.done();
  }
  animating = false;
  mark('idle');
}

/** @param {PlayerView} view @param {string[]} online */
function showState(view, online) {
  queueNow.shown.push(String(view.toAct));
  queueNow.shown.splice(0, queueNow.shown.length - 20);
  ui.view = view;
  ui.online = online;
  const phaseKey = `${view.round}:${view.phase}`;
  if (phaseKey !== ui.phaseKey) resetDrafts(phaseKey);
  render();
  if (myDecision(view)) ownScroll = false; // your move: the guide may scroll again next time
  followTheAction(view);
  requestHint();
}

/** Clear the player's unsent choices; add fields here as real phases land. @param {string} phaseKey */
function resetDrafts(phaseKey) {
  ui.phaseKey = phaseKey;
  ui.keep = [];
  ui.choosing = null;
  ui.target = {}; ui.payerAt = null;
  ui.undo = [];
  ui.keepFor = -1;
}

/** @param {ChatLine[]} lines @param {boolean} reset */
function receiveChat(lines, reset) {
  ui.chat = [...(reset ? [] : ui.chat), ...lines].slice(-100);
  const open = !document.getElementById('chat-overlay')?.hidden;
  if (!reset && !open) ui.unread += lines.length;
  renderChat();
  renderUnread();
}

/** The Table menu closes on a click outside it, or after one of its items opens a panel. */
document.addEventListener('click', (event) => {
  const menu = document.getElementById('table-menu');
  if (!(menu instanceof HTMLDetailsElement) || !menu.open || !(event.target instanceof Element)) return;
  if (!event.target.closest('#table-menu') || event.target.closest('[data-closes-menu]')) menu.open = false;
});

/** The unread count on the Table menu's button (table talk). */
function renderUnread() {
  const badge = document.getElementById('chat-unread');
  if (!badge) return;
  badge.hidden = ui.unread === 0;
  badge.textContent = String(ui.unread);
}

/** @param {Move} move */
function sendMove(move) {
  if (ui.local) return ui.local(move);
  if (!ui.socket || ui.socket.readyState !== WebSocket.OPEN) return toast('Not connected');
  ui.socket.send(JSON.stringify({ type: 'move', move }));
  ui.sending = true;
  ui.sendingMove = move;
  // Your move starts moving the moment you click (designer, 2026-10-11): the table's own preview of it is shown at
  // once; the server's view, when it comes, corrects anything the preview couldn't know.
  const guess = ui.view && foresee(ui.view, move);
  if (guess) void receiveState(guess, ui.online);
  else renderPhase();
}

/**
 * Your own move, as the table can preview it (an action through the engine's
 * preview; an offering's sway), or null when there's nothing to show early.
 * @param {PlayerView} view @param {Move} move @returns {PlayerView | null}
 */
function foresee(view, move) {
  if (move.type !== 'play') return null;
  try {
    const next = structuredClone(view);
    next.me.hand = next.me.hand.filter((c) => c !== move.card);
    next.toAct = null;
    if (move.use === 'sway') {
      const f = view.factions.find((x) => factionById(x).archetype === cardById(move.card).suit);
      if (!f) return null;
      next.players[view.you].standing[f] = (next.players[view.you].standing[f] ?? 0) + (view.printed?.[move.card] ?? cardById(move.card).sway ?? 0);
      return next;
    }
    if (!move.target) return null;
    const { board, players } = previewTarget(view, view.you, move.card, move.target);
    next.board = /** @type {PlayerView['board']} */ (/** @type {unknown} */ (board));
    for (const pid of view.seating) if (players[pid]) { next.players[pid].standing = { ...players[pid].standing }; next.players[pid].supply = players[pid].supply; }
    return next;
  } catch { return null; }
}

/** @param {string} text */
function sendChat(text) {
  if (!ui.socket || ui.socket.readyState !== WebSocket.OPEN) return toast('Not connected');
  ui.socket.send(JSON.stringify({ type: 'chat', text }));
}

// ---------------------------------------------------------------------------
// Rendering — header and seats
// ---------------------------------------------------------------------------

/** @type {Record<PlayerView['phase'], string>} */
const PHASE_LABELS = { draft: 'Draft', play: 'Play', night: 'Nightfall', ended: 'Game over' };

/** @param {string} f */
const fname = (f) => factionById(f).name;

function renderHeader() {
  const view = ui.view;
  const status = view ? `Round ${view.round} of ${view.rounds}` : ui.connectionNote;
  // The game type heads the Table menu (designer, 2026-10-31), not the header or the seat bar.
  const type = document.getElementById('game-type');
  if (type) type.textContent = `Game: ${ui.tutorial ? 'Tutorial' : ui.hotseat.enabled ? 'Hotseat' : 'Online'}`;
  setHtml('header-main', `
    <h1>MONSTER OF THE WEEK</h1>
    <span class="topbar-round"><span class="phase-label">${view ? `<span class="round-long">${esc(status)}</span><span class="round-short">${view.round}/${view.rounds}</span><span class="phase-word"> · ${esc(ui.note ?? PHASE_LABELS[view.phase])}</span>` : esc(status)}</span>${view ? '<span class="topbar-status" id="topbar-status"></span>' : ''}</span>
    ${ui.connectionNote && view ? `<span class="muted small">${esc(ui.connectionNote)}</span>` : ''}
    ${ui.stale ? '<span class="tag stale-tag" title="The worker hasn\'t reloaded since the game files changed; the table and the rules may not match.">Server running old code: restart npm run dev</span>' : ''}`);
}

/** @param {string} playerId */
function playerStatus(playerId) {
  const view = ui.view;
  if (!view) return '';
  if (view.phase === 'draft') return view.players[playerId].picked ? 'picked' : 'picking…';
  if (view.phase === 'ended') return view.result?.players.includes(playerId) ? 'wins' : '';
  return waitingOn(view).includes(playerId) ? 'to act' : '';
}

/** Hotseat with several humans: a button on another human seat's panel to play as it (in place of the seat bar). @param {string} id */
function seatSwitch(id) {
  const view = ui.view;
  if (!ui.hotseat.enabled || !view || id === view.you || ui.bots.includes(id) || !ui.hotseat.seats.some((s) => s.player === id)) return '';
  return ` <button class="btn btn-small seat-switch" data-action="switch-seat" data-player="${esc(id)}" title="Play as ${esc(id)}">Play</button>`;
}

/** Cards in hand as little card backs, one each. @param {number} n */
function miniCards(n) {
  return n > 0 ? `<span class="mini-cards" title="${n} card${n === 1 ? '' : 's'} in hand">${'<span class="mini-card"></span>'.repeat(n)}</span>` : '';
}

/** The slayer groups: a horizontal accordion, one card open at a time (yours by default). */
function renderPlayers() {
  const view = ui.view;
  if (!view) return;
  const open = ui.expanded && view.seating.includes(ui.expanded) ? ui.expanded : view.you;
  const rows = view.seating.map((id) => {
    const p = view.players[id];
    const group = spec.slayerGroups.find((g) => g.id === p.group);
    const isOpen = id === open;
    // Your trophies; everyone's once the game has ended (nothing is secret then).
    const theirs = id === view.you ? view.me.trophies : p.trophies;
    const trophies = theirs ? view.factions.filter((f) => theirs[f]).map((f) => Array.from({ length: theirs[f] }, () => tokenHtml(f, 1)).join('')).join('') : '';
    const row = (/** @type {string} */ label, /** @type {string} */ value) => `<span class="player-row"><span class="field-label">${label}</span><span class="field-value">${value}</span></span>`;
    const rows = [
      row('Group', `${suitIcon(group?.archetype)} ${esc(group?.name ?? '')}`),
      row('Supply', `<span class="supply-row tokens" title="${p.supply} in supply">${pile(p.supply, () => cubeHtml(colourOf(id), 8))}</span>`),
      row('Hand', miniCards(p.handSize) || '<span class="muted">empty</span>'),
      id === view.you || theirs ? row('Trophies', `<span class="trophies" title="${view.phase === 'ended' ? 'The game is over: every seat\'s trophies are shown' : 'Secret: only you see these (IN2)'}">${trophies || '<span class="muted">none</span>'}</span>`) : '',
    ].join('');
    return `
      <div class="player ${id === view.you ? 'player-you' : ''} ${isOpen ? 'is-open' : ''}" data-action="expand-player" data-player="${esc(id)}" aria-expanded="${isOpen}" style="--seat:${colourOf(id)}">
        <span class="player-row player-head"><span class="player-name"><span class="presence ${ui.online.includes(id) ? 'presence-on' : ''}"></span>${esc(id)}${id === view.you ? ' <span class="muted small">(you)</span>' : ''}${ui.bots.includes(id) ? ' <span class="tag">bot</span>' : ''}${seatSwitch(id)}</span><span class="player-status">${esc(playerStatus(id))}${miniCards(p.handSize)}</span></span>
        <span class="player-supply-mini" title="${p.supply} in supply">${pile(p.supply, () => cubeHtml(colourOf(id), 7))}</span>
        <span class="player-detail" aria-hidden="${!isOpen}">${rows}</span>
      </div>`;
  });
  setHtml('players', `<h2>Slayer groups</h2><div class="player-list accordion">${rows.join('')}</div>`);
}

// ---------------------------------------------------------------------------
// Rendering — the island
// ---------------------------------------------------------------------------

/** @typedef {import('./rules.js').Target} Target */

/** The step being chosen, if a target is being built. @param {Target} [t] */
function currentChoice(t = ui.target) {
  const view = ui.view;
  if (!view || !ui.choosing) return null;
  return nextChoice(/** @type {any} */ (view), view.you, ui.choosing, t);
}

/** The uses of an unsuited card you could pick now, as its first choice (none for a suited card). @param {string} id */
function usesOf(id) {
  const view = ui.view;
  if (!view || cardById(id).suit) return undefined;
  const c = nextChoice(/** @type {any} */ (view), view.you, id, {});
  return c?.kind === 'use' && c.key === 'use' ? c.options.map(String) : undefined;
}

/**
 * What can be clicked on the board and the faction table right now: places,
 * groups (a faction at a location) and factions. While a suit card's reading
 * is still open nothing here lights: the next click is on the card.
 */
/** A marking card's group step (Spill Blood on the Altar, Study the Bodies): the location is the target, the group only says who pays. @param {ReturnType<typeof currentChoice>} c */
const marking = (c) => !!c && c.kind === 'group' && c.key === 'move' && !!ui.choosing && ['altar', 'study'].includes(String(cardById(ui.choosing).action));

function picks() {
  const view = ui.view;
  /** @type {{ spots: string[], groups: { location: string, faction: string }[], factions: string[] }} */
  const out = { spots: [], groups: [], factions: [] };
  if (!view) return out;
  if (ui.returning && view.phase === 'play') {
    out.spots = returnRoom(/** @type {any} */ (view), view.you, ui.returning.card).spots;
    return out;
  }
  if (view.phase === 'night') {
    // Nightfall (Night Terrors): at the first mark left, pick who flees, then where.
    if (view.night?.player !== view.you) return out;
    const loc = view.night.left[0];
    const opts = fleeOptions(/** @type {any} */ (view), loc);
    if (!ui.flee.faction) out.groups = opts.map((o) => ({ location: loc, faction: o.faction }));
    else if (!ui.flee.to) out.spots = opts.find((o) => o.faction === ui.flee.faction)?.to ?? [];
    return out;
  }
  const choice = currentChoice();
  if (!choice) return out;
  const steps = choice.kind === 'mode' ? [] : [choice];
  for (const c of steps) {
    if (!c) continue;
    if (c.kind === 'location') out.spots.push(...c.options);
    if (c.kind === 'group' && marking(c)) {
      // Locations first (the location spotlight); where more than one faction there could pay, then those groups.
      const at = c.options.filter((o) => o.location === ui.payerAt);
      if (at.length) out.groups.push(...at);
      else out.spots.push(...new Set(c.options.map((o) => o.location)));
    } else if (c.kind === 'group') out.groups.push(...c.options);
    if (c.kind === 'faction') out.factions.push(...c.options);
  }
  return out;
}

/**
 * The pieces on one hex, as repeated pieces in rows: each faction's tokens in
 * its own row (a location holds at most two factions, LL1), then the
 * players' sway cubes. A candidate group's row is lit and clickable, and
 * so is every group of a candidate faction.
 * @param {string} loc @param {ReturnType<typeof picks>} lit @param {PlayerView['board']} [board]
 */
function piecesAt(loc, lit, board = /** @type {PlayerView} */ (ui.view).board) {
  const view = /** @type {PlayerView} */ (ui.view);
  const place = board[loc];
  const rows = Object.entries(place.tokens).filter(([, n]) => n > 0).map(([f, n]) => {
    // A group step lights the group; a faction step lights every group of that faction, and picking one picks the faction.
    const group = lit.groups.some((g) => g.location === loc && g.faction === f);
    const faction = !group && lit.factions.includes(f);
    const action = group ? ` data-action="pick-group" data-location="${esc(loc)}" data-faction="${esc(f)}"` : faction ? ` data-action="pick-faction" data-faction="${esc(f)}"` : '';
    const tokens = Array.from({ length: n }, () => tokenHtml(f, 1, group || faction ? 'candidate' : '')).join('');
    return `<span class="token-stack piece-row"${action}${group ? '' : ` data-location="${esc(loc)}"`}${group || faction ? '' : ` data-faction="${esc(f)}"`} title="${n} ${esc(fname(f))}">${tokens}</span>`;
  });
  const cubes = Object.entries(place.sway).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])
    .flatMap(([pid, n]) => Array.from({ length: n }, () => cubeHtml(colourOf(pid), 8))).join('');
  // Effects a card left here for the round, each as a token with its icon.
  const effects = /** @type {(keyof typeof EFFECTS)[]} */ (Object.keys(EFFECTS)).filter((k) => !!(/** @type {Record<string, unknown>} */ (place)[k]) && !(k === 'cross' && place.crossAt)).map(effectHtml).join('');
  // Effect tokens sit in a column at the location's side, apart from the groups and sway (designer, 2026-10-11).
  return `${rows.join('')}<span class="cube-row piece-row">${cubes}</span>${effects ? `<span class="side-marks">${effects}</span>` : ''}`;
}

/** The faction summaries: one row per faction in play. @param {ReturnType<typeof picks>} lit */
function factionTable(lit) {
  const view = /** @type {PlayerView} */ (ui.view);
  const rows = view.factions.map((f) => {
    const faction = factionById(f);
    const arch = spec.archetypes.find((a) => a.id === faction.archetype);
    const best = Math.max(0, ...view.seating.map((pid) => view.players[pid].standing[f] ?? 0));
    const sway = view.seating.filter((pid) => (view.players[pid].standing[f] ?? 0) > 0)
      .sort((a, b) => view.players[b].standing[f] - view.players[a].standing[f]).map((pid) => {
      const n = view.players[pid].standing[f];
      return `<span class="standing-group${n === best ? ' is-leading' : ''}" title="${esc(pid)}: ${n}">${Array.from({ length: n }, () => cubeHtml(colourOf(pid), 8)).join('')}</span>`;
    }).join('');
    const on = lit.factions.includes(f);
    return `<div class="faction-row${on ? ' is-candidate' : ''}" data-faction="${esc(f)}"${on ? ' data-action="pick-faction"' : ''}>
      <span class="faction-id cell-id">${tokenHtml(f, 2, on ? 'candidate' : '')}<span><b>${esc(faction.name)}</b><span class="small muted suit-line">${suitIcon(arch?.id)} ${esc(arch?.name ?? '')}</span></span></span>
      <span class="faction-cell cell-supply" data-label="Supply">${view.supply[f] >= 500 ? `<span class="supply-row" title="Unlimited supply">${tokenHtml(f, 1)}<b class="pile-count">×∞</b></span>` : `<span class="supply-row" title="${view.supply[f]} in supply">${pile(view.supply[f], () => tokenHtml(f, 1))}</span>`}</span>
      <span class="faction-cell cell-sway" data-label="Sway"><span class="standing-row">${sway || '<span class="small muted">—</span>'}</span><span class="row-preview"></span></span>
    </div>`;
  });
  return `<div class="faction-table">
    <div class="faction-row faction-head small muted"><span>Faction</span><span>Supply</span><span>Sway</span></div>
    ${rows.join('')}</div>`;
}

/**
 * Total presence as a gauge at the top of the island: the bar is the
 * invaders' tokens on the board, the mark the threshold (TH1). Red past the
 * mark: as things stand, the round's vote would go to the invaders (D51).
 * Under rounds as votes, the note under it keeps the tally.
 * @param {number} total @param {number} threshold @param {number} rounds
 * @param {{ invaders: number, island: number } | undefined} votes
 */
function presenceGauge(total, threshold, rounds, votes) {
  const top = Math.max(total, threshold * 2, 1);
  const over = total > threshold;
  const title = votes
    ? `${total} monster tokens on the island: after each round's fights, more than ${threshold} is a vote for the invaders, ${threshold} or fewer a vote for the island.`
    : `${total} monster tokens on the island: the invaders win if more than ${threshold} are left at the end of round ${rounds}.`;
  const note = votes
    ? `<p class="small muted gauge-note">Each round's fights end in a vote: more than ${threshold} left, a vote for the invaders (invader sway decides); ${threshold} or fewer, a vote for the island (complete trophy sets decide). <b class="gauge-votes">Votes: invaders ${votes.invaders} · island ${votes.island}</b> of ${rounds}.</p>`
    : `<p class="small muted gauge-note">After round ${rounds}: more than ${threshold} left, invader sway decides the winner; ${threshold} or fewer, complete trophy sets decide it.</p>`;
  return `<div class="gauge${over ? ' is-over' : ''}" style="--now:${(100 * total) / top}%;--mark:${(100 * threshold) / top}%" title="${title}">
      <span class="gauge-label">Monsters on the island</span>
      <span class="gauge-track"><span class="gauge-fill"></span><span class="gauge-mark"><b>${threshold}</b></span></span>
      <span class="gauge-value"><b>${total}</b></span>
    </div>
    ${note}`;
}

/**
 * Where the next click is, brought into view (2026-12-20): when a step's targets change and some are off the screen,
 * a desktop scrolls to them; a phone never scrolls by itself (designer, 2026-10-31), so its prompt's button does it.
 * The prompt blinks once, so a click always shows something happening.
 * @param {boolean} [asked]  the button was pressed
 */
function leadOn(asked = false) {
  const view = ui.view;
  const mine = !!view && ((view.phase === 'play' && view.toAct === view.you && !!(ui.choosing || ui.returning)) || (view.phase === 'night' && view.night?.player === view.you));
  const lit = mine ? picks() : { spots: [], groups: [], factions: [] };
  const key = mine ? JSON.stringify([ui.choosing, ui.returning?.card, ui.target, lit]) : '';
  const fresh = key !== ui.ledTo;
  ui.ledTo = key;
  $('board').classList.toggle('is-picking', !!(lit.spots.length || lit.groups.length || lit.factions.length));
  $('factions').classList.toggle('is-picking', !!lit.factions.length);
  if (!key || (!fresh && !asked)) return;
  for (const t of document.querySelectorAll('#phase .bar-text')) { t.classList.remove('is-fresh'); void /** @type {HTMLElement} */ (t).offsetWidth; t.classList.add('is-fresh'); }
  if (!asked && globalThis.matchMedia?.('(max-width: 600px), (hover: none) and (pointer: coarse)').matches) return;
  const els = [...document.querySelectorAll(lit.factions.length ? '#factions .faction-row.is-candidate' : '#board .board-tile:has(.is-candidate)')];
  if (!els.length) return;
  const boxes = els.map((x) => x.getBoundingClientRect());
  const top = Math.min(...boxes.map((b) => b.top)), bottom = Math.max(...boxes.map((b) => b.bottom));
  // The room between the top of the window and the resting hand.
  const bar = $('dock').getBoundingClientRect();
  const floor = getComputedStyle($('dock')).position === 'fixed' ? bar.top - 90 : globalThis.innerHeight;
  if (!asked && top >= 60 && bottom <= floor) return;
  const room = floor - 60;
  const by = bottom - top <= room ? (top + bottom) / 2 - (60 + room / 2) : top - 60;
  globalThis.scrollBy({ top: by, behavior: globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

function renderBoard() {
  const view = ui.view;
  if (!view) return;
  const board = /** @type {{ width: number, height: number, src: string, tiles: { loc: string, x: number, y: number }[] } | undefined} */ (art.board);
  const S = 2;
  const lit = picks();
  const chosen = new Set([ui.target.location, ui.target.to, ...(ui.target.path ?? []), ...(ui.target.from ?? []), ...(ui.choosing && ['altar', 'study', 'split'].includes(String(cardById(ui.choosing).action)) ? (ui.target.moves ?? []).flatMap((m) => [m.location, m.to]) : [])].filter(Boolean));
  const shown = view.board;
  const tiles = (board?.tiles ?? []).map((t) => {
    const place = shown[t.loc];
    const on = lit.spots.includes(t.loc);
    const state = on ? 'candidate' : ui.choosing && chosen.has(t.loc) ? 'hovered' : '';
    return `<div class="board-tile${place.scorched ? ' is-scorched' : ''}" data-tile="${esc(t.loc)}"${on ? ` data-action="pick-location" data-location="${esc(t.loc)}"` : ''} title="${esc(locationById(t.loc).name)}" style="position:absolute;left:${t.x * S}px;top:${t.y * S}px">${hexHtml(t.loc, S, place.scorched ? `<span class="rubble">${markImg('rubble', S)}</span>` : piecesAt(t.loc, lit, shown), /** @type {import('./pieces.js').TargetState} */ (state))}<div class="hex-preview" aria-hidden="true"></div></div>`;
  });
  const total = Object.values(view.board).reduce((n, pl) => n + Object.values(pl.tokens).reduce((a, b) => a + b, 0), 0);
  // Display tables are never narrower than the map (they may be wider).
  if (board) document.documentElement.style.setProperty('--map-width', `${board.width * S}px`);
  // Phones: start the map window centred on the island, once.
  if (board && !ui.boardCentred && typeof requestAnimationFrame === 'function') requestAnimationFrame(() => {
    const box = /** @type {HTMLElement} */ (document.querySelector('#board .map-window'));
    if (!box || ui.boardCentred || box.scrollWidth <= box.clientWidth) return;
    box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2;
    ui.boardCentred = true;
  });
  setHtml('factions', `<h2>Factions</h2>
    ${factionTable(lit)}`);
  setHtml('board', `
    <h2>The island</h2>
    ${presenceGauge(total, Number(view.options.threshold), view.rounds, view.votes)}
    ${board ? `<div class="map-window"><div class="board" style="width:${board.width * S}px;height:${board.height * S}px"><img class="sprite" src="${esc(board.src)}" width="${board.width * S}" height="${board.height * S}" alt="The island" style="position:absolute;left:0;top:0">${tiles.join('')}</div></div>` : ''}`);
}

// ---------------------------------------------------------------------------
// Rendering — cards and the phase panel
// ---------------------------------------------------------------------------

/** A card, as the table shows it (cards.js), with the current view. @param {string} id @param {import('./cards.js').CardOptions} [o] */
const cardHtml = (id, o = {}) => baseCardHtml(id, { ...o, view: ui.view });

/** Per view and card: its legal finished targets (for previews). @type {WeakMap<object, Map<string, import('./rules.js').Target[]>>} */
const targetsMemo = new WeakMap();
/**
 * The first legal finished target agreeing with every pick in a partial one: each key it sets is the same, and each
 * list it has begun begins the same way. @param {PlayerView} view @param {string} id @param {import('./rules.js').Target} part
 */
function completionOf(view, id, part) {
  let memo = targetsMemo.get(view);
  if (!memo) { memo = new Map(); targetsMemo.set(view, memo); }
  let all = memo.get(id);
  if (!all) { try { all = listTargets(/** @type {any} */ (view), view.you, id, 300).targets; } catch { all = []; } memo.set(id, all); }
  const same = (/** @type {unknown} */ a, /** @type {unknown} */ b) => JSON.stringify(a) === JSON.stringify(b);
  return all.find((full) => Object.entries(part).every(([k, v]) => {
    const w = /** @type {Record<string, unknown>} */ (full)[k];
    if (v === undefined || (Array.isArray(v) && !v.length)) return true;
    return Array.isArray(v) && Array.isArray(w) ? v.every((x, i) => same(x, w[i])) : same(v, w);
  })) ?? null;
}

/** The frame's card now, and for which view. @type {{ id: string | null, view: object | null }} */
const framed = { id: null, view: null };

/**
 * The card frame (designer, 2026-12-20): for a hovered card in your hand, or a picked one whose way is being chosen,
 * each way to play it, what it could target and who could pay with your sway (or what it's missing), and its spend;
 * the places it could target light faintly on the board. Cards carry none of this. @param {string | null} id
 */
function cardFrame(id) {
  const view = ui.view;
  const show = !!id && !!view && view.phase === 'play' && myDecision(view) && view.me.hand.includes(id);
  if (show && framed.id === id && framed.view === view) return;
  framed.id = show ? id : null; framed.view = view;
  let el = document.getElementById('card-frame');
  if (!el) { el = document.createElement('aside'); el.id = 'card-frame'; el.className = 'panel card-frame'; el.setAttribute('aria-live', 'polite'); document.body.appendChild(el); }
  for (const x of document.querySelectorAll('#board .board-tile.is-could')) x.classList.remove('is-could');
  el.hidden = !show;
  if (!show || !view || !id) return;
  const c = cardById(id);
  const me = view.players[view.you].standing;
  const sf = c.suit ? view.factions.find((f) => factionById(f).archetype === c.suit) : undefined;
  // Glanceable (designer, 2026-12-20: not text): each way as the card's own mark, how many it could target, and each
  // faction that could pay as its token with your cubes.
  const mark = (/** @type {string} */ svg, /** @type {string} */ title) => `<span class="frame-mark" title="${esc(title)}">${svg}</span>`;
  const pay = (/** @type {string} */ f) => `<span class="frame-pay" title="Your sway with ${esc(fname(f))}">${tokenHtml(f, 1)}${cubeHtml(colourOf(view.you), 9)}<b>${me[f] ?? 0}</b></span>`;
  const off = (/** @type {string} */ why) => `<span class="frame-x">✗</span><span class="frame-miss">${esc(why)}</span>`;
  /** @type {Set<string>} */
  const could = new Set();
  const lines = [];
  if (c.action && c.suit) {
    for (const mode of /** @type {const} */ (['location', 'faction'])) {
      const ch = nextChoice(/** @type {any} */ (view), view.you, id, { mode });
      const opts = 'options' in ch ? ch.options : [];
      const m = mode === 'location' ? mark(suitedMark('location', c.suit), 'Location way') : mark(suitedMark(/** @type {any} */ (c.layout?.facMark ?? 'group'), c.suit), 'Faction way');
      if (ch.kind !== 'done' && !opts.length) {
        const miss = (readingConditions(/** @type {any} */ (view), view.you, id, mode) ?? []).find((x) => !x.met);
        lines.push(`<li class="is-off">${m}${off(miss?.label ?? "Can't play now")}</li>`);
        continue;
      }
      for (const o of opts) { if (typeof o === 'string' && view.board[o]) could.add(o); else if (o && typeof o === 'object' && 'location' in o) could.add(String(o.location)); }
      const pays = mode === 'faction' ? (sf ? [sf] : []) : (locationPayers(id) ?? []);
      lines.push(`<li>${m}<span class="frame-n" title="Targets now">×${ch.kind === 'done' ? 1 : opts.length}</span><span class="frame-pays">${pays.map(pay).join('') || '<span class="frame-miss">no sway to pay</span>'}</span></li>`);
    }
  } else if (c.action && c.layout?.uses) {
    const open = usesOf(id) ?? [];
    for (const u of c.layout.uses) lines.push(`<li class="${open.includes(u.id) ? '' : 'is-off'}">${mark(NOUNS[u.mark]?.svg ?? '', u.text)}${open.includes(u.id) ? '<span class="frame-ok">✓</span>' : off("can't play now")}</li>`);
  }
  const now = view.printed?.[id] ?? c.sway ?? 0;
  if (sf) lines.push(`<li class="frame-spend">${mark(suitedMark('standing', c.suit ?? ''), 'Spend for sway')}<b>+${now}</b><span class="frame-arrow">→</span>${tokenHtml(sf, 1)}${cubeHtml(colourOf(view.you), 9)}<span>${me[sf] ?? 0} → <b>${(me[sf] ?? 0) + Number(now)}</b></span></li>`);
  else if (now > 0) lines.push(`<li class="frame-spend">${mark(NOUNS.standing?.svg ?? '', 'Spend for sway')}<b>+${now}</b><span class="frame-arrow">→</span><span class="frame-miss">any one faction</span></li>`);
  el.innerHTML = `<h4>${esc(c.name)}</h4><ul>${lines.join('')}</ul>`;
  for (const l of could) document.querySelector(`#board .board-tile[data-tile="${CSS.escape(l)}"]`)?.classList.add('is-could');
}

/** Per view: each suited card's location payers (worked out once a view). @type {WeakMap<object, Map<string, string[]>>} */
const payersMemo = new WeakMap();
/**
 * The factions a suited card's location reading could spend your sway with now (designer, 2026-12-20): every faction
 * one of its legal targets charges, from the rules' own preview of each. @param {string} id @returns {string[] | undefined}
 */
function locationPayers(id) {
  const view = ui.view;
  const c = cardById(id);
  if (!view || !c.suit || !c.action) return undefined;
  let memo = payersMemo.get(view);
  if (!memo) { memo = new Map(); payersMemo.set(view, memo); }
  const known = memo.get(id);
  if (known) return known;
  const pays = new Set();
  const mine = view.players[view.you].standing;
  try {
    for (const t of listTargets(/** @type {any} */ (view), view.you, id, 120).targets) {
      if (t.mode !== 'location') continue;
      const after = previewTarget(view, view.you, id, t).players[view.you].standing;
      for (const f of view.factions) if ((after[f] ?? 0) < (mine[f] ?? 0)) pays.add(f);
    }
  } catch { /* a card the preview can't take: no list */ }
  const out = view.factions.filter((f) => pays.has(f));
  memo.set(id, out);
  return out;
}

// ---------------------------------------------------------------------------
// The bottom bar (2026-10-06): one slim bar along the bottom with your
// resources (left), the current step in a few plain words and its buttons
// (middle), and your trophies with a score popover (right). Your hand sits
// above the bar, tops peeking, and rises on hover. The bar's colour shows the
// turn: gold for your move.
// ---------------------------------------------------------------------------

/**
 * What the bar shows, collected while the phase renders.
 * @typedef {{ cards: string[], open: boolean, actions: string[], state: 'turn' | 'wait' | 'end', text: string, extra: string }} BarNext
 */
/** @type {BarNext} */
let handNext = { cards: [], open: false, actions: [], state: 'wait', text: '', extra: '' };

const LABELS = /** @type {Record<string, string>} */ ({ results: 'Results', 'ask-hint': 'Hint', 'let-be': 'Let them be', 'flee-follow': 'Your sway follows', 'flee-stay': 'Your sway stays', pick: 'Keep', 'target-none': 'No effect', back: 'Back', skip: 'Done' });
const ACTION_ICONS = /** @type {Record<string, string>} */ ({ 'ask-hint': 'HINT', pick: '✓', 'target-none': '⊘', back: '↩', skip: '✓' });

/** A labelled button on the bar. @param {string} action @param {{ primary?: boolean, disabled?: boolean, label?: string, tip?: string }} [o] */
function handAction(action, o = {}) {
  const name = o.label ?? LABELS[action];
  const tip = o.tip ? `${name}: ${o.tip}` : name;
  // An icon button is square; a button with words keeps its own width.
  const icon = ACTION_ICONS[action];
  handNext.actions.push(`<button class="bar-btn${icon && icon.length <= 2 ? ' bar-icon' : ''}${o.primary ? ' is-primary' : ''}" data-action="${action}" title="${esc(tip)}" aria-label="${esc(name)}"${o.disabled ? ' disabled' : ''}>${icon ?? esc(name)}</button>`);
  return '';
}

/** Send cards to the hand; `open` raises them all (the draft). @param {string[]} cards @param {boolean} open */
function toHand(cards, open) {
  handNext = { ...handNext, cards, open };
  return '';
}

/** The bar's turn colour, its few words, and anything extra (direction arrows, a count). @param {BarNext['state']} state @param {string} text @param {string} [extra] */
function step(state, text, extra = '') {
  handNext = { ...handNext, state, text, extra };
}

/** Animated dots: something is under way (designer, 2026-10-28). */
const DOTS = '<span class="dots" aria-hidden="true"><span>.</span><span>.</span><span>.</span></span>';

/**
 * The bar's status (designer, 2026-10-28): who, as a static label ("Dan is"), then what, as a live chip: what they
 * are thinking about while they decide (with the dots), then the move itself while it plays out.
 * @param {string} who @param {string} what @param {boolean} [live]  still deciding (the dots)
 */
const status = (who, what, live = true) => `<span class="bar-who">${who}</span> <span class="bar-chip${live ? ' is-live' : ''}">${what}${live ? DOTS : ''}</span>`;

/** What a phase's decision is about, for the chip. @param {PlayerView} view */
const thinkingAbout = (view) => (view.phase === 'draft' ? 'picking a card' : view.phase === 'night' ? 'deciding at nightfall' : 'choosing a play');

/** A move in a few words, for the chip ("playing The Gate: …"). @param {import('./rules.js').Move} m */
function moveWords(m) {
  if (m.type === 'pick') return 'picking a card';
  if (m.type === 'earn') return `taking ${Object.values(m.take).reduce((a, b) => a + b, 0)} standing from the board`;
  if (m.type === 'flee') return m.faction && m.to ? `sending 1 ${esc(fname(m.faction))} to ${esc(lname(m.to))}` : `letting the ${esc(lname(m.location))} mark be`;
  const c = cardById(m.card);
  if (m.use === 'sway') return `playing ${esc(c.name)} for sway`;
  if (m.use === 'return') return `playing ${esc(c.name)} to bring tokens back`;
  if (!m.target) return `playing ${esc(c.name)} for no effect`;
  return `playing ${esc(c.name)}: ${esc(describeTarget(c.id, m.target).replace(/ \((faction|location) target\)/, ''))}`;
}

/** Who is being waited on, and what they are deciding, as the bar's status. */
function waitingText() {
  const view = /** @type {PlayerView} */ (ui.view);
  const others = waitingOn(view).filter((id) => id !== view.you);
  if (!others.length) return status('', 'waiting');
  return status(`${esc(others.join(', '))} ${others.length === 1 ? 'is' : 'are'}`, thinkingAbout(view));
}

/** The hand, above the bar. */
function renderHand() {
  const { cards, open } = handNext;
  const n = cards.length;
  const fanned = cards.map((html, i) => html.replace('<div class="card', `<div style="--i:${i};--off:${i - (n - 1) / 2}" class="card`)).join('');
  setHtml('hand', n ? `<div class="fan">${fanned}</div>` : '');
  const el = $('hand');
  el.classList.toggle('is-open', (open || ui.raise) && !ui.tuck);
  el.classList.toggle('is-tucked', ui.tuck && !ui.raise);
  el.classList.toggle('is-locked', !!ui.choosing);
  // Aside (designer, 2026-12-20): once the card's way is chosen and the next click is on the island or a faction row,
  // the whole hand drops to its top bands, clear of the board; the bar's chip names the card in play.
  const c = ui.choosing ? currentChoice() : null;
  el.classList.toggle('is-aside', !!c && ['location', 'group', 'faction'].includes(c.kind));
  el.style.setProperty('--n', String(n));
  markHint();
}

/** A small chip: an icon and a number, with a tooltip. @param {string} icon @param {number | string} value @param {string} tip */
const chip = (icon, value, tip) => `<span class="chip" title="${esc(tip)}">${icon}<b>${value}</b></span>`;

/** Your resources, left of the bar: supply, and standing with each faction. */
function renderMine() {
  const view = /** @type {PlayerView} */ (ui.view);
  const me = view.players[view.you];
  const standing = view.factions.filter((f) => (me.standing[f] ?? 0) > 0).sort((a, b) => me.standing[b] - me.standing[a])
    .map((f) => `<span class="side-row">${tokenHtml(f, 1)}<b>${me.standing[f]}</b><span class="side-name">${esc(fname(f))}</span></span>`).join('');
  setHtml('mine', `${chip(cubeHtml(colourOf(view.you), 9), me.supply, `Supply: ${me.supply} sway`)}`);
  setHtml('sway', `<span class="side-head" data-action="toggle-side" data-side="sway">Sway</span>${standing || '<span class="side-row is-zero"><span class="muted">—</span></span>'}`);
  $('sway').classList.toggle('is-open', ui.sideOpen === 'sway');
}

/** Your trophies (secret): a token and count per faction. */
function renderScore() {
  const view = /** @type {PlayerView} */ (ui.view);
  const t = view.me.trophies;
  setHtml('score', `<span class="side-head">Trophies <span class="muted">(secret)</span></span>${view.factions.map((f) => `<span class="side-row${t[f] ? '' : ' is-zero'}"><span class="side-name">${esc(fname(f))}</span><b>${t[f]}</b>${tokenHtml(f, 1)}</span>`).join('')}`);
  $('score').classList.toggle('is-open', ui.sideOpen === 'score');
}

function renderPhase() {
  if (!ui.choosing) ui.stepper = null;
  handNext = { cards: [], open: false, actions: [], state: 'wait', text: '', extra: '' };
  const view = ui.view;
  if (!view) {
    if (ui.hotseat.enabled) return renderHotseatEmpty();
    setHtml('phase', ui.token ? `<span class="bar-text">${esc(ui.connectionNote)}</span>` : '<span class="bar-text">Open the player link you were given (/p/…).</span>');
    return;
  }
  const renderers = { draft: renderDraft, play: renderPlay, night: renderNight, ended: renderEnded };
  renderers[view.phase]();
  if (ui.note) handNext = { ...handNext, actions: [], state: 'wait', text: esc(ui.note) };
  // A move on its way to the server: said at once, so a click never looks dead (designer, 2026-10-11).
  // A move playing out on the table (another seat's, or yours): said in the chip while it animates.
  // Hints on demand (designer, 2026-10-28): a Hint button on your decisions; nothing is worked out until it is pressed.
  if (ui.hints.mode === 'ask' && hintsAvailable() && myDecision(view) && !ui.sending && !ui.acting) handNext = { ...handNext, actions: [...handNext.actions, `<button class="bar-btn" data-action="ask-hint" title="Hint: the best play now, or with your chosen card">HINT</button>`] };
  if (ui.acting) handNext = { ...handNext, actions: [], state: 'wait', text: status(ui.acting.player === view.you ? 'You are' : `${esc(ui.acting.player)} is`, moveWords(ui.acting.move), false) };
  else if (ui.sending) handNext = { ...handNext, actions: [], text: ui.sendingMove ? status('You are', moveWords(ui.sendingMove)) : status('', `sending`) };
  setHtml('phase', `<span class="bar-text">${handNext.text}</span>${handNext.extra}<span class="bar-actions">${handNext.actions.join('')}</span>`);
  // The same options under the hand (shown on phones only, by CSS): above and below the cards (designer, 2026-10-31).
  const below = $('phase-below');
  below.hidden = !handNext.text && !handNext.actions.length && !handNext.extra;
  setHtml('phase-below', `<span class="bar-text">${handNext.text}</span>${handNext.extra}<span class="bar-actions">${handNext.actions.join('')}</span>`);
  const dock = $('dock');
  for (const s of ['turn', 'wait', 'end']) dock.classList.toggle(`is-${s}`, handNext.state === s);
  // Your turn tints the top bar too (designer, 2026-10-31: in place of the hotseat seat bar).
  $('header').classList.toggle('is-turn', handNext.state === 'turn');
  // The round's status pill (designer, 2026-10-31): the phase, or a gold "Your turn"; on phones, the bottom bar's
  // status itself, since the bar sits below the island there.
  const pill = document.getElementById('topbar-status');
  if (pill) {
    const turn = handNext.state === 'turn';
    pill.classList.toggle('is-turn', turn);
    pill.innerHTML = `<span class="status-desk">${turn ? 'Your turn' : esc(ui.note ?? PHASE_LABELS[view.phase])}</span><span class="status-phone">${handNext.text}</span>`;
  }
  renderHand();
  renderMine();
  renderScore();
}

function renderDraft() {
  const view = /** @type {PlayerView} */ (ui.view);
  const me = view.me;
  if (me.picked) {
    toHand(me.kept.map((c) => cardHtml(c)), false);
    return step('wait', waitingText());
  }
  const need = me.kept.length + 1;
  const pool = [...me.kept, ...me.batch];
  if (ui.keepFor !== me.kept.length) {
    ui.keep = me.kept.slice();
    ui.keepFor = me.kept.length;
  }
  ui.keep = ui.keep.filter((c) => pool.includes(c));
  step('turn', `Keep ${need}: tick ${need === 1 ? 'a card' : `${need} cards`} in your hand, then ✓ · ${ui.keep.length}/${need} picked`);
  handAction('pick', { primary: true, disabled: ui.keep.length !== need });
  toHand(pool.map((c) => cardHtml(c, { mode: 'keep', ticked: ui.keep.includes(c) })), true);
}

function renderPlay() {
  const view = /** @type {PlayerView} */ (ui.view);
  const me = view.me;
  const myTurn = view.toAct === view.you;
  if (ui.choosing && !me.hand.includes(ui.choosing)) ui.choosing = null;
  if (myTurn && ui.choosing) return renderTargeting(ui.choosing);
  if (myTurn && ui.returning && me.hand.includes(ui.returning.card)) {
    const room = returnRoom(/** @type {any} */ (view), view.you, ui.returning.card);
    if (ui.returning.places.length) handAction('skip', { label: 'Done' });
    handAction('back');
    toHand(me.hand.map((c) => cardHtml(c, c === ui.returning?.card ? { selected: true } : { dim: true })), false);
    return step('turn', `Bring ${esc(fname(room.faction))} back: pick where each token goes, on the island · ${room.max - ui.returning.places.length} more at most`);
  }
  if (ui.returning && !(myTurn && me.hand.includes(ui.returning.card))) ui.returning = null;
  if (myTurn && ui.wild && me.hand.includes(ui.wild)) {
    // D45: an unsuited card spent for sway: pick the faction it goes to.
    const n = view.printed?.[ui.wild] ?? 0;
    const pick = `<span class="bar-actions">${view.factions.map((f) => `<button class="bar-btn" data-action="wild-faction" data-faction="${esc(f)}">${esc(fname(f))}</button>`).join('')}</span>`;
    handAction('back', { tip: 'Put the card down' });
    toHand(me.hand.map((c) => cardHtml(c, c === ui.wild ? { selected: true } : { dim: true })), false);
    return step('turn', `Spend ${esc(cardById(ui.wild).name)} for ${n} sway: pick the faction`, pick);
  }
  ui.wild = null;
  toHand(me.hand.map((c) => {
    const card = cardById(c);
    const canAct = myTurn && !!card.action;
    const mode = canAct ? 'act' : '';
    // Steal Their Playbook says what it could take now.
    const copies = c !== 'playbook' ? undefined
      : me.hand.length === 1 ? '<div class="card-copy small">Your last card: it can only be discarded, for no effect</div>'
      : copyable().length ? `<div class="card-copy small">Can take: <b>${copyable().map((x) => esc(cardById(x).name)).join(', ')}</b></div>` : undefined;
    const spend = myTurn && (!!card.suit || (view.printed?.[c] ?? 0) > 0);
    return cardHtml(c, { mode, canUse: canAct ? usesOf(c) : undefined, sway: spend, back: myTurn && returnRoom(/** @type {any} */ (view), view.you, c).max > 0, dim: !mode && !spend, extra: copies });
  }), false);
  if (myTurn) {
    // D44: the round's first player opens with any card.
    return step('turn', view.first === view.you && Object.values(view.players).every((p) => p.handSize === me.hand.length) ? 'You go first: pick any card in your hand' : 'Your turn: pick a card in your hand');
  }
  return step('wait', waitingText());
}

/** The current view (for helpers that need it). */
const view0 = () => /** @type {PlayerView} */ (ui.view);

/** The cards Steal Their Playbook may take (D39): any card played this round, by anyone, however played. */
function copyable() {
  const view = ui.view;
  return [...new Set((view?.roundPlays ?? []).filter((p) => p.card !== 'playbook').map((p) => p.card))];
}

// A suit's locations by name (designer, 2026-10-30: the archetype glyphs are retired), with its article.
const SUIT_PLACE = /** @type {Record<string, string>} */ ({ nocturnals: 'a Nocturnal', scifi: 'a Sci-Fi', sentients: 'a Sentient', undead: 'an Undead', demonic: 'a Demon' });

/** The Done button says what stopping does (designer, 2026-10-29: so no one presses it too early). @param {string | undefined} action */
function doneLabel(action) {
  if (action === 'chase') return 'End the chase here';
  if (action === 'herd') return 'Done ringing';
  if (action === 'altar' || action === 'study' || action === 'terror') return 'Done marking';
  if (action === 'burst') return 'Done sending';
  if (action === 'well') return 'Done calling';
  return 'Done';
}

/**
 * The bar's words for each step of a suited card or Showdown (designer, 2026-10-29: walk the rules through as you
 * go: what this click does, how many so far, and what Done leaves). '' where the older wording stands.
 * @param {import('./rules.js').Card} card @param {NonNullable<ReturnType<typeof currentChoice>>} choice
 */
function cardSteps(card, choice) {
  const view = view0();
  const t = ui.target;
  const locMode = t.mode === 'location';
  const aSuit = SUIT_PLACE[card.suit ?? ''] ?? 'a';
  const suitFac = view.factions.find((f) => factionById(f).archetype === card.suit);
  const SF = suitFac ? `the ${fname(suitFac)}` : '';
  const F = t.faction ? `the ${fname(String(t.faction))}` : '';
  const L = t.location ? lname(String(t.location)) : '';
  const left = 'left' in choice && choice.left ? choice.left : 0;
  const from = Array.isArray(t.from) ? t.from.filter((x) => x !== 'stop') : [];
  const path = Array.isArray(t.path) ? t.path.filter((x) => x !== 'stop') : [];
  const key = choice.kind === 'mode' ? 'mode' : `${choice.kind}:${'key' in choice ? choice.key ?? '' : ''}`;
  const where = locMode ? `at ${aSuit} location` : `of ${SF}`;
  if (key === 'mode' && card.suit) return `Choose how to play it: LOC (a group or place at ${aSuit} location) or FAC (${SF}), or its +${view.printed?.[card.id] ?? card.sway} to spend it for sway with ${SF}`;
  switch (card.action) {
    case 'invite':
      if (key === 'location:location') return locMode ? `Pick an empty ${SUIT_PLACE[card.suit ?? ''].replace(/^an? /, '')} location to invite them into` : `Pick where ${SF} are invited: a location held by a lone group of another faction, next to ${SF}`;
      if (choice.kind === 'group') return locMode ? ((t.moves?.length ?? 0) ? `Pick the second group next door, of another faction` : `Pick the first group next door to invite into ${L}`) : `Pick the group of ${SF} that comes into ${L}`;
      if (key === 'faction:payer') return `Pick whose standing pays the sway at ${L} (one of the two invited factions)`;
      return '';
    case 'gate':
      if (key === 'location:location') return locMode ? `Pick the Gate's first end: ${aSuit} location` : `Pick the Gate's first end: a location holding ${SF}`;
      if (key === 'location:to') return `Pick the other end: any location, as long as no more than two factions are across them`;
      if (key === 'faction:payer') return `Pick whose standing pays the Gate's sway, 1 at each end: a faction at either end (${SF} isn't there)`;
      return '';
    case 'threat':
      if (choice.kind === 'group') return `Pick the group to fool (${where})`;
      if (key === 'location:to') return `Pick the group they march on: the largest lone group of another faction within two (a tie is your choice)`;
      return '';
    case 'herd':
      if (key === 'location:location') return locMode ? `Pick where the bell rings: a lone group at ${aSuit} location` : `Pick where the bell rings: another faction's lone group, anywhere`;
      if (choice.kind === 'faction') return `Pick the faction that answers the bell at ${L}`;
      if (key === 'location:from') return from.length ? `${from.length} answering: pick another group of ${F} to send 1, or Done ringing` : `Pick a group of ${F} to send 1 token to ${L} (1 sway where it leaves, and 1 at the bell)`;
      return '';
    case 'well':
      if (key === 'location:location') return locMode ? `Pick the centre: ${aSuit} location that is empty or holds one faction` : `Pick the centre: a location next to ${SF} that is empty or holds one faction`;
      if (choice.kind === 'faction') return `Pick the faction called to ${L}: every lone group of it next door comes whole`;
      if (key === 'location:from') return `${from.length ? `${from.length} pulled from fights: ` : ''}pick a fight next door to pull 1 more of ${F} from (lone groups come anyway), or Done calling`;
      return '';
    case 'burst':
      if (choice.kind === 'group') return `Pick the group (${where}): it comes apart toward your sway within 2 steps`;
      if (key === 'location:from') return from.length ? `${from.length === 1 ? 'Stop here and half goes' : `${from.length} picked: the whole group goes, split evenly`}; pick another place you have sway, or Done sending` : `Pick a location within 2 steps where you have sway (at one, half goes; at two or more, the whole group)`;
      return '';
    case 'chase':
      if (choice.kind === 'group') return `Pick the group to chase (${where})`;
      if (key === 'location:path') return path.length ? `${path.length} step${path.length === 1 ? '' : 's'}, 1 token left at each: pick the next, or end the chase here (the rest arrive) · up to ${left} more` : `Pick the first step of the chase: 1 token stays at each location passed`;
      return '';
    case 'rejoin':
      if (choice.kind === 'group') return `Pick the group (${where}): it falls back to its faction's other groups`;
      if (key === 'location:from') return from.length ? `${from.length} picked: pick another of its groups to join, or Done` : `Pick a group of ${F} for them to join, anywhere on the island (1 sway at each, and 1 where they left)`;
      if (key === 'location:path') return `They don't split evenly: pick which group gets 1 more · ${left} left`;
      return '';
    case 'plough':
      if (key === 'location:location') return locMode ? `Pick a fight at ${aSuit} location to plough through` : `Pick a fight ${SF} are in to plough through`;
      if (key === 'location:from') return `Pick a neighbour for the next token leaving (each side leaves by half, never two sides to one place) · ${left} left`;
      return '';
    case 'split': {
      const fled = (t.moves ?? []).filter((m) => m.to).length;
      if (key === 'group:group') return `Pick the group to plant the cross on (${where}): its faction flees the cross's reach`;
      if (choice.kind === 'group') return `${fled} driven out: pick the next group of ${F} to flee`;
      if (choice.kind === 'location') return `Pick where the group at ${lname(String((t.moves ?? []).at(-1)?.location ?? ''))} flees to: just outside the cross's reach, each group to a place of its own`;
      return '';
    }
    case 'raise':
      if (key === 'location:location') return locMode ? `Pick ${aSuit} location for the dead to rise at` : `Pick where ${SF} are: the risen join them`;
      if (key === 'location:from') return from.length ? `${from.length} risen: click ${L} again to raise 1 more (1 sway each, up to ${left} more), or Done` : `Click ${L} to raise 1 of the dead (1 sway each); again for each more (up to ${left})`;
      return '';
    case 'control':
      if (key === 'location:location') return locMode ? `Pick a fight at ${aSuit} location` : `Pick a fight ${SF} are in`;
      if (choice.kind === 'faction') return 'Pick the faction the machines turn on (never the Sentients)';
      if (key === 'location:from') { const x = view.me.hand.length; return from.length ? `${from.length} sway spent: click ${L} again to spend 1 more and take up to ${x} more (up to ${left} more sway), or Done` : `Click ${L} to spend 1 of your sway there: it takes up to ${x} of ${F}, 1 for each card in your hand (up to ${left} sway)`; }
      return '';
    case 'showdown':
      if (choice.kind === 'group') return 'Pick a lone group (never a fight) where you have sway';
      if (key === 'location:from') return from.length ? `${from.length} slain: click ${L} again to burn 1 more of your sway and slay 1 more (up to ${left} more), or Done` : `Click ${L} to burn 1 of your sway there and slay 1 token (your trophy); again for each more (up to ${left})`;
      return '';
    case 'altar': case 'study': case 'terror': {
      const marks = (t.moves ?? []).filter((m) => m.location !== 'stop').length + from.length;
      if (choice.kind === 'group' && ui.payerAt) return '';
      const what = locMode ? `${aSuit} location` : `a location holding ${SF}`;
      return marks ? `${marks} marked: pick another ${what} to mark (1 sway each), or Done marking` : `Pick ${what} to mark: 1 of your sway goes on it`;
    }
    default:
      return '';
  }
}

/**
 * What each use of an unsuited card gives, with X (the cards in your hand, this one included; Call in Favours also
 * capped by your supply). @param {string | undefined} action @param {number} favoursX @returns {Record<string, string>}
 */
function unsuitedUses(action, favoursX) {
  const x = view0().me.hand.length;
  if (action === 'favours') return { sway: `Sway: 1 at each of up to ${favoursX} fights`, standing: `Standing: up to ${favoursX} with one faction` };
  if (action === 'stakes') return { standing: `Standing: 1 from each of up to ${x} factions, into one`, sway: `Sway: gather up to ${x} of yours from next door`, tokens: `Tokens: up to ${x} of a faction come in from next door` };
  if (action === 'exit') return { standing: `Standing: 1 from one faction to each of up to ${x} others`, sway: `Sway: send 1 of yours to each of up to ${x} neighbours`, tokens: `Tokens: a group sends 1 to each of up to ${x} neighbours` };
  if (action === 'switch') return { standing: `Standing: burn up to ${x} with one faction, gain as much with another`, sway: `Sway: move up to ${x} of yours from one location to another` };
  return {};
}

/**
 * The bar's words for the unsuited cards that are picked a click at a time (Raise the Stakes, Cover Every Exit,
 * Switch Allegiance; designer, 2026-10-29: say what to click, how many so far, and Done). '' for anything else.
 * @param {string | undefined} action @param {NonNullable<ReturnType<typeof currentChoice>>} choice
 */
function unsuitedWords(action, choice) {
  const words = unsuitedSteps(action, choice);
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** @param {string | undefined} action @param {NonNullable<ReturnType<typeof currentChoice>>} choice */
function unsuitedSteps(action, choice) {
  if (action !== 'stakes' && action !== 'exit' && action !== 'switch') return '';
  const t = ui.target;
  const x = view0().me.hand.length;
  const use = String(t.use ?? '');
  const n = (t.payers?.length ?? 0) + (Array.isArray(t.from) ? t.from.length : 0);
  const F = t.faction ? `the ${fname(String(t.faction))}` : '';
  const G = t.to && use === 'standing' ? `the ${fname(String(t.to))}` : '';
  const L = t.location ? lname(String(t.location)) : '';
  const left = 'left' in choice && choice.left ? choice.left : 0;
  const more = (/** @type {string} */ what) => (n ? `${n} ${what} so far: ` : '');
  const tail = n ? `, or Done` : '';
  const key = choice.kind === 'use' ? 'use' : `${choice.kind}:${'key' in choice ? choice.key ?? '' : ''}`;
  if (key === 'use') return `Choose one (X = ${x}, the cards in your hand)`;
  if (action === 'stakes') {
    if (use === 'standing') return key === 'faction:faction' ? 'Pick the faction that gains: 1 standing comes to it from each faction you pick next' : `${more('taken')}pick a faction to take 1 standing from, into ${F} (each once, up to ${x})${tail}`;
    if (use === 'sway') return key === 'location:location' ? 'Pick where your sway gathers (next to some of your sway)' : `${more('gathered')}pick a neighbour to pull 1 of your sway from, into ${L} (up to ${left} more)${tail}`;
    if (key === 'location:location') return 'Pick where they come: a location where you have sway';
    if (key === 'faction:faction') return `Pick the faction that comes into ${L}`;
    return `${more('come in')}pick a group of ${F} next door to bring 1 in from (up to ${left} more)${tail}`;
  }
  if (action === 'exit') {
    if (use === 'standing') return key === 'faction:faction' ? 'Pick the faction to take standing from' : `${more('given')}pick a faction to get 1 standing from ${F} (each once)${tail}`;
    if (use === 'sway') return key === 'location:location' ? 'Pick where your sway spreads from' : `${more('sent')}pick a neighbour to send 1 of your sway to, from ${L} (up to ${left} more)${tail}`;
    if (choice.kind === 'group') return 'Pick the group that spreads out';
    return `${more('sent')}pick a neighbour to send 1 ${F} token to (each once, up to ${left} more)${tail}`;
  }
  // switch
  if (use === 'standing') {
    if (key === 'faction:faction') return 'Pick the faction to burn standing with';
    if (key === 'faction:to') return `Pick the faction you gain with (from ${F})`;
    return n ? `${n} switched from ${F} to ${G}: click ${F} again for 1 more, or Done` : `Click ${F} to switch 1 standing to ${G}; again for each more`;
  }
  if (key === 'location:location') return 'Pick where your sway comes from';
  if (key === 'location:to') return `Pick where it goes (from ${L})`;
  const to = t.to ? lname(String(t.to)) : '';
  return n ? `${n} moved to ${to}: click it again for 1 more (up to ${left} more), or Done` : `Click ${to} to move 1 of your sway there; again for each more (up to ${left})`;
}

/** The readings of a suited card that have something to target now. @param {string} id */
function playable(id) {
  const view = view0();
  return /** @type {('location' | 'faction')[]} */ (['location', 'faction']).filter((mode) => { const c = nextChoice(/** @type {any} */ (view), view.you, id, { mode }); return c.kind === 'done' || ('options' in c && c.options.length > 0); });
}

/** Building a card's target: the bar names the step in a few words. @param {string} cardId */
function renderTargeting(cardId) {
  const choice = /** @type {NonNullable<ReturnType<typeof currentChoice>>} */ (currentChoice());
  const card = cardById(cardId);
  const suit = spec.archetypes.find((a) => a.id === card.suit);
  const WORDS = /** @type {Record<string, string>} */ ({
    mode: 'Pick a reading', location: 'Pick a location', to: 'Pick where they go', path: 'Pick the next step',
    from: 'Pick where they come from', group: 'Pick a group', faction: 'Pick a faction', use: 'Pick a use', done: 'Ready',
  });
  const key = choice.kind === 'location' ? choice.key : choice.kind;
  // Call in Favours: X is the cards in your hand (this one included), capped by your supply; the count so far.
  const favoursX = Math.min(view0().me.hand.length, view0().players[view0().you].supply);
  const favoursN = (ui.target.payers?.length ?? 0) + (Array.isArray(ui.target.from) ? ui.target.from.length : 0);
  const favoursFac = ui.target.payers?.[0] ? fname(String(ui.target.payers[0])) : '';
  const gateWords = /** @type {Record<string, string>} */ ({ losses: 'Pick which end the winner\'s losses come off first (they leave the board)' });
  const words = cardSteps(card, choice) || unsuitedWords(card.action, choice) || (card.action === 'gate' && choice.kind === 'location' && gateWords[choice.key] ? gateWords[choice.key]
    : choice.kind === 'use' && choice.key === 'back' ? 'Pick a card played earlier this round: it comes into your hand, to play later, with 2 sway with its suit\'s faction'
    : card.action === 'favours' && choice.kind === 'location' ? (favoursN ? `${favoursN} placed: pick another fight for 1 more sway, up to ${choice.left} more, or Done` : `Pick a fight: 1 of your sway goes there, from your supply (up to ${favoursX} fights, each once)`)
    : card.action === 'favours' && choice.kind === 'faction' ? (favoursN ? `${favoursN} standing with the ${esc(favoursFac)} so far: click them again for 1 more (up to ${favoursX}), or Done` : `Pick one faction: each click gives you 1 standing with it, from your supply (up to ${favoursX})`)
    : card.action === 'favours' && choice.kind === 'use' ? `Choose one: sway at fights, or standing with one faction (X = ${favoursX})`
    : card.action === 'showdown' && choice.kind === 'location' ? `Burn 1 more of your sway there to slay 1 more · up to ${choice.left} more`
    : (card.action === 'altar' || card.action === 'study') && choice.kind === 'group' && ui.payerAt && choice.options.some((o) => o.location === ui.payerAt) ? `Pick who pays at ${lname(ui.payerAt)}: a faction there`
    : (card.action === 'altar' || card.action === 'study') && choice.kind === 'group' ? 'Pick a location to mark · Skip to finish'
    : (card.action === 'altar' || card.action === 'study') && choice.kind === 'location' ? `Pick an empty ${card.action === 'altar' ? 'Demon' : 'Sci-Fi'} location to mark (the suit's faction pays) · Skip to finish`
    : card.action === 'raise' && choice.kind === 'location' && choice.key === 'from' ? `Raise one more of the dead · up to ${choice.left} more`
    : card.action === 'plough' && choice.kind === 'faction' && choice.key === 'payers' ? 'Pick who pays the next sway: each exit, then the fight (a faction in the fight, or the Nocturnals)'
    : card.action === 'raise' && choice.kind === 'faction' && choice.key === 'payer' ? 'Pick whose standing pays for the dead (a faction there, or the Undead)'
    : card.action === 'plough' && choice.kind === 'location' && choice.key === 'from' ? `Pick an exit for the next token · ${choice.left} left`
    : choice.kind === 'location' && choice.key === 'path' ? `Pick the next step · ${choice.left} left` : WORDS[key] ?? '');
  const USE_LABELS = /** @type {Record<string, string>} */ ({ standing: 'Standing', sway: 'Sway on the board', tokens: 'Tokens', yours: 'Take a played card into your hand' });
  // The unsuited cards' uses say what each gives, with X.
  const useLabel = (/** @type {string} */ u) => (choice.kind === 'use' && choice.key === 'back' ? cardById(u).name : unsuitedUses(card.action, favoursX)[u] ?? USE_LABELS[u] ?? u);
  const arrows = choice.kind === 'use' ? `<span class="bar-actions">${choice.options.map((u) => `<button class="bar-btn" data-action="pick-use" data-use="${esc(u)}">${esc(useLabel(u))}</button>`).join('')}</span>` : '';
  const t = ui.target;
  // A step with no candidates: say so, and point at playing it for no effect.
  const none = 'options' in choice && choice.options.length === 0 && !('optional' in choice && choice.optional);
  const view = /** @type {PlayerView} */ (ui.view);
  const empty = card.suit && card.action ? /** @type {('location' | 'faction')[]} */ (['location', 'faction']).filter((m) => !playable(cardId).includes(m)) : [];

  // Steal Their Playbook as the last card in hand (designer, 2026-10-29): it can only be discarded.
  if (cardId === 'playbook' && view.me.hand.length === 1) {
    step('turn', "Steal Their Playbook can't be your last card played: discard it with ⊘, for no effect");
    handAction('target-none', { primary: true, tip: 'Discard it, for no effect' });
    handAction('back', { tip: 'Put the card down' });
    return toHand(view.me.hand.map((c) => cardHtml(c, { selected: true })), false);
  }
  // Every prompt says where the next click is (designer, 2026-10-31): on the card, on the island, in the faction rows,
  // or the buttons beside it.
  const where = choice.kind === 'faction' ? 'In the faction rows' : choice.kind === 'location' || choice.kind === 'group' ? 'On the island' : '';
  const said = choice.kind === 'mode' ? (empty.length === 2 ? 'Nothing to target: play it for no effect with ⊘' : 'Pick how to play it: one of the gold rows on the card') : none ? 'Nothing to target: play it for no effect with ⊘' : words;
  const st = ui.stepper;
  if (st) {
    // A count: how many, then Confirm.
    const at = st.action === 'pick-faction' ? `with the ${esc(fname(st.faction))}` : `at ${esc(lname(st.location))}`;
    const counts = `<span class="bar-actions bar-count">${Array.from({ length: st.max }, (_, i) => i + 1).map((k) => `<button class="bar-btn${k === st.n ? ' is-primary' : ''}" data-action="step-count" data-n="${k}" aria-pressed="${k === st.n}">${k}</button>`).join('')}</span>`;
    step('turn', `How many ${at}? Pick a number, then Confirm`, counts);
    handAction('step-confirm', { label: 'Confirm', primary: true });
    handAction('step-cancel', { label: 'Cancel', tip: 'Undo this pick' });
  } else {
    // The card in play, named in the bar while the hand is aside; hovering or focusing it shows the whole card.
    const inPlay = ['location', 'group', 'faction'].includes(choice.kind)
      ? `<button class="bar-btn bar-card" title="The card you're playing">${suitIcon(card.suit ?? '')}${esc(card.name)}<span class="bar-card-full">${cardHtml(cardId, { reading: t.mode, use: t.use ? String(t.use) : undefined })}</span></button> ` : '';
    step('turn', inPlay + esc(said), `${where && !none ? `<button class="bar-btn bar-where" data-action="show-targets" title="Show me where">${where}</button>` : ''}${arrows}`);
    if ((choice.kind === 'location' || choice.kind === 'group' || choice.kind === 'faction') && 'optional' in choice && choice.optional) handAction('skip', { label: doneLabel(card.action) });
    const dead = none || empty.length === 2;
    handAction('target-none', { primary: dead, tip: 'Play it for no effect' });
    handAction('back', { tip: ui.undo.length ? 'Undo the last pick' : 'Put the card down' });
  }
  toHand(view.me.hand.map((c) => cardHtml(c, c === cardId ? { selected: true, sway: true, next: !t.mode && !!card.suit && empty.length < 2, raise: choice.kind === 'mode' || choice.kind === 'use', reading: t.mode, use: t.use ? String(t.use) : undefined, uses: choice.kind === 'use' && choice.key === 'use' ? choice.options.map(String) : undefined, empty } : { dim: true })), false);
}

/**
 * Standing from the board (nightStanding = choose): one row of counts per faction you're owed standing with, from 0 to
 * what you're owed, never past your supply; it starts at all of it, the factions in order, as far as the cubes go.
 * @param {PlayerView} view
 */
function renderEarn(view) {
  const e = /** @type {NonNullable<PlayerView['earn']>} */ (view.earn);
  if (e.player !== view.you) return step('wait', `Night falls · ${waitingText()}`);
  const owed = Object.entries(e.owed[view.you] ?? {}).filter(([, n]) => n > 0);
  const supply = view.players[view.you].supply;
  if (!ui.earn) {
    let left = supply;
    ui.earn = Object.fromEntries(owed.map(([f, n]) => { const k = Math.min(n, left); left -= k; return [f, k]; }));
  }
  const take = ui.earn;
  const taken = Object.values(take).reduce((a, b) => a + b, 0);
  const rows = owed.map(([f, n]) => `<span class="earn-row"><span class="earn-name">${esc(fname(f))}</span><span class="bar-actions bar-count">${Array.from({ length: n + 1 }, (_, k) => `<button class="bar-btn${k === (take[f] ?? 0) ? ' is-primary' : ''}" data-action="earn-count" data-faction="${esc(f)}" data-n="${k}" aria-pressed="${k === (take[f] ?? 0)}"${taken - (take[f] ?? 0) + k > supply ? ' disabled' : ''}>${k}</button>`).join('')}</span></span>`).join('');
  handAction('earn-take', { primary: true, label: `Take ${taken}` });
  return step('turn', `Nightfall: take standing from the board, paid from your ${supply} cubes; cubes you keep stay yours for next round`, `<span class="earn">${rows}</span>`);
}

function renderNight() {
  const view = /** @type {PlayerView} */ (ui.view);
  if (view.earn) return renderEarn(view);
  const n = view.night;
  if (!n || n.player !== view.you) return step('wait', `Night falls · ${waitingText()}`);
  const loc = locationById(n.left[0]).name;
  if (!ui.flee.faction) { handAction('let-be', { label: 'Let them be' }); return step('turn', `Night terrors at ${esc(loc)}: pick a group there, on the island, to lose 1 token into the dark, or Let them be`); }
  if (!ui.flee.to) { handAction('back'); return step('turn', `1 ${esc(fname(ui.flee.faction))} flees from ${esc(loc)}: pick where, on the island`); }
  handAction('flee-follow', { primary: true, label: 'Your sway follows' });
  handAction('flee-stay', { label: 'Your sway stays' });
  return step('turn', `1 ${esc(fname(ui.flee.faction))} flees to ${esc(locationById(ui.flee.to).name)}: does your sway follow?`);
}

function renderEnded() {
  const view = /** @type {PlayerView} */ (ui.view);
  const r = view.result;
  if (!r) return step('end', 'Game over');
  const side = r.side === 'island' ? 'The island wins' : `${r.factions.map(fname).join(' and ')} win`;
  handAction('results', { label: 'Results' });
  step('end', `${esc(side)} · winner: <b>${r.players.map(esc).join(', ')}</b>`);
  // The summary opens by itself once, when the game ends; Results opens it again.
  const key = `${view.round}:${r.players.join(',')}:${r.side}`;
  if (ui.endShown !== key) { ui.endShown = key; renderEndSummary(); $('end-overlay').hidden = false; }
}

/**
 * The game's end in a few sentences (designer, 2026-10-29: why the winner won, and how), from what decided it: the
 * presence against the threshold, then the island's complete sets or the invaders' backers. @param {PlayerView} view
 */
function endStory(view) {
  const r = /** @type {NonNullable<PlayerView['result']>} */ (view.result);
  const total = Object.values(view.board).reduce((n, place) => n + Object.values(place.tokens).reduce((a, b) => a + b, 0), 0);
  const threshold = Number(view.options.threshold);
  const order = r.placings?.length ? r.placings : view.seating;
  const lines = [];
  const trophiesOf = (/** @type {string} */ id) => (id === view.you ? view.me.trophies : view.players[id].trophies) ?? {};
  const [w, second] = [order[0], order[1]];
  const all = (/** @type {string} */ id) => Object.values(trophiesOf(id)).reduce((a, b) => a + b, 0);
  if (r.side === 'island') {
    lines.push(`${total} monsters were left on the island, not more than ${threshold}: <b>the island held</b>, and complete trophy sets decided it. Each slayer group scores the colour they hold fewest of.`);
    // Each seat's colours, weakest first.
    const sets = (/** @type {string} */ id) => view.factions.map((f) => ({ f, n: trophiesOf(id)[f] ?? 0 })).sort((a, b) => a.n - b.n);
    const sw = sets(w);
    lines.push(`<b>${esc(w)}</b> won with ${sw[0].n} complete set${sw[0].n === 1 ? '' : 's'} from ${all(w)} trophies: at least ${sw[0].n} of every colour, ${esc(fname(sw[0].f))} the scarcest.`);
    if (second) {
      const ss = sets(second);
      if (ss[0].n === sw[0].n) {
        // WT1: the tie goes to the next weakest colour, then the next, until they differ.
        const k = sw.findIndex((x, i) => i > 0 && x.n !== ss[i].n);
        lines.push(k > 0 ? `${esc(second)} also had ${ss[0].n}; the tie went to the next weakest colours, and at the ${['', 'second', 'third', 'fourth', 'fifth'][k]} weakest ${esc(w)} held ${sw[k].n} to ${esc(second)}'s ${ss[k].n}.` : `${esc(second)} also had ${ss[0].n}, with the same colours: they share the win.`);
      } else lines.push(`${esc(second)} came next with ${ss[0].n}, held back by ${esc(fname(ss[0].f))} (${ss[0].n}) despite ${all(second)} trophies.`);
    }
    const hoard = order.slice(1).find((id) => all(id) > all(w));
    if (hoard) lines.push(`${esc(hoard)} took more trophies (${all(hoard)}) but too few of one colour: sets count, not piles.`);
  } else {
    const facs = r.factions;
    const presence = (/** @type {string} */ f) => Object.values(view.board).reduce((n, place) => n + (place.tokens[f] ?? 0), 0);
    // The factions with the most presence: one, a few tied, or every faction tied.
    const names = (/** @type {string[]} */ fs) => { const n = fs.map((f) => `the ${esc(fname(f))}`); return n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`; };
    const who = facs.length === 1 ? `${names(facs).replace(/^the/, 'The')} had the most presence (${presence(facs[0])}), so their backers decided it.`
      : facs.length === view.factions.length ? `Every faction tied for the most presence (${presence(facs[0])} each), so backing any of them counted.`
      : `${names(facs).replace(/^the/, 'The')} tied for the most presence (${presence(facs[0])} each), so backing any of them counted.`;
    lines.push(`${total} monsters were left on the island, more than ${threshold}: <b>the invaders took it</b>. ${who}`);
    const net = (/** @type {string} */ id) => facs.map((f) => `${esc(fname(f))} ${view.players[id].standing[f] ?? 0}${trophiesOf(id)[f] ? ` − ${trophiesOf(id)[f]}` : ''}`).join(', ');
    lines.push(`A backer scores standing with ${facs.length === 1 ? 'that faction' : 'those factions'}, less the trophies they took of ${facs.length === 1 ? 'it' : 'them'}.`);
    const shared = r.players.length > 1;
    const tops = (/** @type {string} */ id) => facs.reduce((n, f) => n + (trophiesOf(id)[f] ?? 0), 0);
    if (shared) lines.push(`<b>${r.players.map(esc).join(' and ')}</b> share the win with ${r.scores[w]} each (${r.players.map((p) => `${esc(p)}: ${net(p)}`).join('; ')}), and nothing broke the tie.`);
    else if (second && r.scores[second] === r.scores[w]) lines.push(`<b>${esc(w)}</b> and ${esc(second)} both scored ${r.scores[w]}; ${tops(w) !== tops(second) ? `the tie went to fewer trophies of those factions (${tops(w)} to ${tops(second)})` : 'the tie went to the backer of their own faction, then to standing with the other factions'}, so <b>${esc(w)}</b> won.`);
    else lines.push(`<b>${esc(w)}</b> won with ${r.scores[w]} (${net(w)})${second ? `; ${esc(second)} came next with ${r.scores[second]} (${net(second)})` : ''}.`);
  }
  return lines.map((l) => `<p>${l}</p>`).join('');
}

/** The end summary panel: the story, then every seat's result (all revealed). */
function renderEndSummary() {
  const view = ui.view;
  const r = view?.result;
  if (!view || !r) return;
  const order = r.placings?.length ? r.placings : view.seating;
  const cells = (/** @type {string} */ id) => view.factions.map((f) => {
    const t = id === view.you ? view.me.trophies : view.players[id].trophies;
    return `<td>${t?.[f] ?? 0}</td>`;
  }).join('');
  const rows = order.map((id, i) => `<tr class="${r.players.includes(id) ? 'is-winner' : ''}"><td>${i + 1}</td><td><b style="color:${colourOf(id)}">${esc(id)}</b>${ui.bots.includes(id) ? ' <span class="tag">bot</span>' : ''}</td>${cells(id)}<td><b>${r.scores[id] ?? ''}</b></td></tr>`).join('');
  $('end-summary').innerHTML = `
    <h2>${r.side === 'island' ? 'The island holds' : 'The invaders take the island'}</h2>
    <div class="end-story">${endStory(view)}</div>
    <table class="end-table">
      <thead><tr><th>#</th><th>Seat</th>${view.factions.map((f) => `<th title="${esc(fname(f))} trophies">${tokenHtml(f, 1)}</th>`).join('')}<th>${r.side === 'island' ? 'Sets' : 'Score'}</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

// ---------------------------------------------------------------------------
// Rendering — log, chat, toast
// ---------------------------------------------------------------------------

function renderLog() {
  const view = ui.view;
  if (!view) return;
  const rounds = view.log.slice().reverse().map((entry) => `<div class="log-round">${entry.events.map((line) => `<span>${esc(line)}</span>`).join('')}</div>`);
  setHtml('log', `<h2>Log</h2>${rounds.join('') || '<p class="muted small">Nothing has resolved yet.</p>'}`);
}

function renderChat() {
  const lines = ui.chat.map((line) => `<div class="chat-line"><b style="color:${colourOf(line.from)}">${esc(line.from)}</b> ${esc(line.text)}</div>`);
  const box = $('chat-lines');
  box.innerHTML = lines.join('');
  box.scrollTop = box.scrollHeight;
}

function renderToast() {
  const element = $('toast');
  element.hidden = ui.toast === null;
  element.textContent = ui.toast?.text ?? '';
  element.className = `toast ${ui.toast?.kind === 'info' ? 'info' : ''}`;
}

function render() {
  renderHeader();
  renderPhase();
  if (!ui.view) return;
  renderPlayers();
  renderBoard();
  renderLog();
  $('hint-button').hidden = !hintsAvailable();
  renderHintAim();
  renderSpeed();
  markHint();
  // A new choice (a card picked or put down, a reading, a pick): the hint recomputes for it.
  const focus = hintFocus();
  const fk = focus ? `${focus.card}|${JSON.stringify(focus.target)}` : '';
  if (fk !== hintFocusAsked) { hintFocusAsked = fk; requestHint(); }
  leadOn();
  // The frame: the picked card while its way is chosen, else the card under the pointer.
  cardFrame(ui.choosing ? (currentChoice()?.kind === 'mode' ? ui.choosing : null) : /** @type {HTMLElement | null} */ (document.querySelector?.('#hand .card.is-active'))?.dataset.card ?? null);
}

// ---------------------------------------------------------------------------
// Other seats' turns and the round's end, told on the table
// ---------------------------------------------------------------------------

/**
 * How other seats' turns play on this screen (designer, 2026-10-11: a button
 * cycles them; each player's own setting, never applied to their own moves).
 * guide: the turn told step by step (the card, each step of its target, the
 * pieces moving, the result), pausing this long between steps (ms).
 */
const SPEEDS = /** @type {const} */ ([
  { id: 'instant', label: 'Instant', speed: 1, instant: true, guide: 0 },
  { id: 'very-fast', label: 'Very fast', speed: 3, instant: false, guide: 0 },
  { id: 'normal', label: 'Normal', speed: 1, instant: false, guide: 0 },
  { id: 'guide', label: 'Normal + guide', speed: 1, instant: false, guide: 1100 },
  { id: 'slow', label: 'Slow + guide', speed: 0.8, instant: false, guide: 2000 },
  { id: 'very-slow', label: 'Very slow + guide', speed: 0.6, instant: false, guide: 3400 },
]);
const SPEED_KEY = 'motw-bot-speed';
let speedAt = 3;
try { const i = SPEEDS.findIndex((x) => x.id === localStorage.getItem(SPEED_KEY)); if (i >= 0) speedAt = i; } catch { /* a convenience only */ }
const speedNow = () => SPEEDS[speedAt];
function renderSpeed() {
  const b = document.getElementById('speed-button');
  if (!b) return;
  b.textContent = `Turns: ${speedNow().label}`;
  b.title = 'How other seats\' turns play: Instant → Very fast → Normal → Normal + guide → Slow + guide → Very slow + guide';
}
function cycleSpeed() {
  speedAt = (speedAt + 1) % SPEEDS.length;
  try { localStorage.setItem(SPEED_KEY, speedNow().id); } catch { /* a convenience only */ }
  renderSpeed();
}

const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const lname = (/** @type {string} */ l) => locationById(l).name;
/** A seat's name in a sentence. @param {string} pid */
const seatName = (pid) => (pid === ui.view?.you ? 'You' : pid);

/** Light a table element for the guide or the round frame (cleared by unlight). @param {Element | null | undefined} el */
function light(el) { if (el) el.classList.add('is-guided'); }
function unlight() { for (const x of document.querySelectorAll('.is-guided')) x.classList.remove('is-guided'); }
const tileOf = (/** @type {string} */ l) => document.querySelector(`#board [data-tile="${CSS.escape(l)}"]`);
const hexOf = (/** @type {string} */ l) => tileOf(l)?.querySelector('.hex');

/**
 * You took the scroll yourself while other seats' turns were being told
 * (designer, 2026-10-11): the guide leaves the page where you put it until
 * your next move. Real input only (wheel, touch, scroll keys); the guide's own
 * scrolling doesn't count.
 */
let ownScroll = false;
const tookScroll = () => { if (animating) ownScroll = true; };
globalThis.addEventListener?.('wheel', tookScroll, { passive: true });
globalThis.addEventListener?.('touchmove', tookScroll, { passive: true });
globalThis.addEventListener?.('keydown', (/** @type {KeyboardEvent} */ e) => { if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)) tookScroll(); });

/** Bring an element into view if it's off screen (desktop only; phones never scroll on their own). @param {Element | null | undefined} el */
function reveal(el) {
  // Phones: a game never scrolls the page on its own (designer, 2026-10-31); you scroll to what you want to see.
  if (!el || ownScroll || window.matchMedia('(max-width: 600px), (hover: none) and (pointer: coarse)').matches) return Promise.resolve();
  const r = el.getBoundingClientRect();
  if (r.top >= 60 && r.bottom <= window.innerHeight - 120) return Promise.resolve();
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  return wait(400);
}

/**
 * Put a floating panel beside some table elements, covering as little of them
 * and of the hand as it can (as the tutorial's tooltip and the hint panel do).
 * @param {HTMLElement} panel @param {Element[]} anchors
 */
function placeNear(panel, anchors) {
  if (window.matchMedia('(max-width: 600px), (hover: none) and (pointer: coarse)').matches) { panel.style.left = panel.style.top = ''; return; }
  const vw = window.innerWidth, vh = window.innerHeight, gap = 12, m = 12;
  const rs = anchors.map((x) => x.getBoundingClientRect()).filter((r) => r.width && r.bottom > 0 && r.top < vh);
  const avoid = [...rs, ...[...document.querySelectorAll('#hand .card, #dock')].map((x) => x.getBoundingClientRect())];
  const pw = panel.offsetWidth, ph = panel.offsetHeight;
  /** @type {number[][]} */
  const spots = [];
  if (rs.length) {
    const b = { left: Math.min(...rs.map((r) => r.left)), top: Math.min(...rs.map((r) => r.top)), right: Math.max(...rs.map((r) => r.right)), bottom: Math.max(...rs.map((r) => r.bottom)) };
    const cx = (b.left + b.right) / 2 - pw / 2, cy = (b.top + b.bottom) / 2 - ph / 2;
    spots.push([b.right + gap, cy], [b.left - gap - pw, cy], [cx, b.top - gap - ph], [cx, b.bottom + gap]);
  }
  spots.push([m, 56], [vw - pw - m, 56]);
  const fit = spots.map(([x, y]) => [Math.max(m, Math.min(vw - pw - m, x)), Math.max(56, Math.min(vh - ph - m, y))]);
  const covered = (/** @type {number} */ x, /** @type {number} */ y) => avoid.reduce((n, r) => n + Math.max(0, Math.min(x + pw, r.right) - Math.max(x, r.left)) * Math.max(0, Math.min(y + ph, r.bottom) - Math.max(y, r.top)), 0);
  let best = fit[0], least = Infinity;
  for (const [x, y] of fit) { const c = covered(x, y); if (c < least - 1) { least = c; best = [x, y]; } }
  panel.style.left = `${Math.round(best[0])}px`;
  panel.style.top = `${Math.round(best[1])}px`;
}

/** What changed on the table between two views, as short lines. @param {PlayerView} a @param {PlayerView} b */
function changeLines(a, b) {
  const out = [];
  for (const loc of Object.keys(b.board)) {
    const pa = a.board[loc], pb = b.board[loc];
    const parts = b.factions.map((f) => [f, (pb.tokens[f] ?? 0) - (pa.tokens[f] ?? 0)]).filter(([, n]) => n).map(([f, n]) => `${Number(n) > 0 ? '+' : '−'}${Math.abs(Number(n))} ${fname(String(f))}`);
    for (const pid of b.seating) { const n = (pb.sway[pid] ?? 0) - (pa.sway[pid] ?? 0); if (n) parts.push(`${n > 0 ? '+' : '−'}${Math.abs(n)} sway (${seatName(pid)})`); }
    if (parts.length) out.push(`${lname(loc)}: ${parts.join(', ')}`);
  }
  for (const pid of b.seating) for (const f of b.factions) {
    const n = (b.players[pid].standing[f] ?? 0) - (a.players[pid].standing[f] ?? 0);
    if (n) out.push(`${seatName(pid)}: ${n > 0 ? '+' : '−'}${Math.abs(n)} sway with the ${fname(f)}`);
  }
  return out;
}

/**
 * Tell another seat's turn on the table (the guide): who plays which card
 * and how (its text too), then each step of its target lit in turn, then the
 * pieces moving, then what changed. No buttons: it pauses between steps.
 * @param {PlayerView} before @param {PlayerView} after @param {{ player: string, move: import('./guide.js').SeenMove }} last @param {(typeof SPEEDS)[number]} s
 */
async function guideTurn(before, after, last, s) {
  const panel = $('guide');
  const pid = last.player, m = last.move;
  const seat = document.querySelector(`#players .player[data-player="${CSS.escape(pid)}"]`);
  /** @type {string[]} */
  const lines = [];
  let head = '';
  /** @type {Element[]} */
  let anchors = seat ? [seat] : [];
  const draw = () => { panel.innerHTML = `${head}${lines.length ? `<ol class="guide-steps">${lines.map((l) => `<li>${l}</li>`).join('')}</ol>` : ''}`; placeNear(panel, anchors); };
  const who = `<span class="swatch" style="background:${colourOf(pid)}"></span><b>${esc(seatName(pid))}</b>`;
  if (m.type === 'play') {
    const c = cardById(m.card);
    const how = m.use === 'sway' ? `+${before.printed?.[m.card] ?? c.sway} sway` : m.target?.mode === 'faction' ? 'FAC' : m.target?.mode === 'location' ? 'LOC' : '';
    head = `<p class="guide-head">${who} ${m.use === 'sway' ? 'spends' : 'plays'} <b class="guide-card card-suit-${c.suit ?? 'none'}">${c.suit ? suitIcon(c.suit) : ''} ${esc(c.name)}</b>${how ? ` <span class="tag">${esc(how)}</span>` : ''}</p>${m.use === 'action' ? `<p class="guide-text small">${esc(c.text)}</p>` : ''}`;
  } else head = `<p class="guide-head">${who}</p>`;
  panel.hidden = false; light(seat); draw();
  await wait(s.guide);
  // Each step of the target, lit in turn.
  /** @type {import('./guide.js').Step[]} */
  let steps = [];
  if (m.type === 'play' && m.use === 'action' && m.target) { try { steps = targetSteps(before, pid, m.card, m.target); } catch { steps = []; } }
  if (m.type === 'play' && m.use === 'sway') {
    const f = before.factions.find((x) => factionById(x).archetype === cardById(m.card).suit);
    if (f) steps = [{ kind: 'faction', faction: f, label: `with the ${fname(f)}` }];
  }
  for (const step of steps) {
    const el = step.kind === 'location' ? tileOf(step.location)
      : step.kind === 'group' ? document.querySelector(`#board .token-stack[data-location="${CSS.escape(step.location)}"][data-faction="${CSS.escape(step.faction)}"]`) ?? tileOf(step.location)
      : step.kind === 'faction' ? document.querySelector(`#factions .faction-row[data-faction="${CSS.escape(step.faction)}"]`) : null;
    await reveal(el);
    if (step.kind === 'location') light(hexOf(step.location)); else light(el);
    if (el) anchors = [el];
    lines.push(esc(step.label));
    draw();
    await wait(s.guide * 0.7);
  }
  // The pieces move, then what changed.
  const flights = planFlights(before, after, colourOf);
  if (flights.length) await fly(flights, after.you, { speed: s.speed });
  showState(after, ui.online);
  const changed = changeLines(before, after);
  if (changed.length) { lines.push(`<span class="guide-result">${changed.map(esc).join('<br>')}</span>`); draw(); }
  await wait(s.guide);
  panel.hidden = true;
  unlight();
}

/**
 * The round's end, told (designer, 2026-10-11): a frame listing every fight
 * with its numbers; each fight then plays on the board one at a time (the
 * tussle, the dead flying to trophies and supplies) and its row in the frame
 * fills in with the result; then nightfall's arrivals. Piles taken are public (IN2: the
 * running totals stay secret).
 * @param {PlayerView} before @param {PlayerView} final @param {import('./guide.js').Fight[]} fights @param {(typeof SPEEDS)[number]} s
 */
async function tellRoundEnd(before, final, fights, s) {
  const frame = $('round-frame');
  const pause = s.guide || (s.speed > 1 ? 150 : 600);
  const icon = (/** @type {string} */ f, /** @type {number} */ n) => `${tokenHtml(f, 1)}<b>${n}</b>`;
  const bids = (/** @type {Record<string, number>} */ sway) => Object.entries(sway).filter(([, n]) => n > 0).sort((x, y) => y[1] - x[1]).map(([pid, n]) => `<span class="round-bid"><span class="swatch" style="background:${colourOf(pid)}"></span>${esc(seatName(pid))} ${n}</span>`).join('') || '<span class="muted">no sway</span>';
  const result = (/** @type {import('./guide.js').Fight} */ x) => {
    const winner = x.sides.find((t) => t.lost < t.n);
    const level = x.sides.length === 2 && x.sides[0].n === x.sides[1].n;
    const fightLine = !winner ? 'Level: both wiped out' : `${fname(winner.f)} win${level ? ' on their own ground' : ''}, losing ${winner.lost}`;
    // Each player's piles together (IN2: who takes which pile is seen; totals stay secret).
    const by = new Map();
    for (const p of x.piles) by.set(p.pid, [...(by.get(p.pid) ?? []), `${p.n} ${p.n === 1 ? fname(p.f).replace(/ves$/, 'f').replace(/s$/, '') : fname(p.f)}`]);
    const piles = [...by].map(([pid, ps]) => `${esc(seatName(pid))} ${pid === final.you ? 'take' : 'takes'} ${esc(ps.join(' + '))}`).join(' · ');
    return `<b>${esc(fightLine)}</b>${x.scorched ? ' · the location is scorched' : ''} · ${piles || 'nobody collects'}`;
  };
  frame.innerHTML = `<h2>Round ${before.round} · the fights</h2>
    <ol class="round-fights">${fights.map((x, i) => `<li class="round-fight" data-i="${i}"><span class="round-where">${esc(lname(x.loc))}</span>
      <span class="round-sides">${x.sides.map((t) => icon(t.f, t.n)).join('<span class="muted">vs</span>')}</span>
      <span class="round-bids">${bids(x.sway)}</span>
      <span class="round-result muted">…</span></li>`).join('')}</ol>
    <p class="round-growth small muted" hidden></p>`;
  frame.hidden = false;
  placeNear(frame, fights.map((x) => hexOf(x.loc)).filter((x) => !!x));
  await wait(pause);
  let cur = before;
  for (const [i, x] of fights.entries()) {
    const row = frame.querySelector(`.round-fight[data-i="${i}"]`);
    row?.classList.add('is-active');
    const tile = tileOf(x.loc), hex = hexOf(x.loc);
    await reveal(tile);
    light(hex);
    if (hex) placeNear(frame, [hex]); // step aside from the fight being told
    if (s.speed <= 1 && tile && hex) await tussleOn(tile, hex, s.guide ? 1100 : 700);
    // The pieces after this fight: the location, the supplies, everyone's sway; your own piles to your trophies.
    const next = structuredClone(cur);
    next.board[x.loc] = { ...next.board[x.loc], ...x.place };
    next.supply = { ...x.supply };
    for (const [pid, p] of Object.entries(x.players)) if (next.players[pid]) { next.players[pid].standing = { ...p.standing }; next.players[pid].supply = p.supply; }
    for (const p of x.piles) if (p.pid === next.you) next.me.trophies[p.f] = (next.me.trophies[p.f] ?? 0) + p.n;
    const flights = planFlights(cur, next, colourOf);
    if (flights.length) await fly(flights, next.you, { speed: s.speed });
    ui.view = next;
    render();
    const res = row?.querySelector('.round-result');
    if (res) { res.innerHTML = result(x); res.classList.remove('muted'); }
    row?.classList.remove('is-active');
    row?.classList.add('is-done');
    await wait(pause);
    unlight();
    cur = next;
  }
  // Nightfall's arrivals (and the next round's deal), then the frame steps aside.
  const grew = Object.keys(final.board).filter((l) => final.factions.some((f) => (final.board[l].tokens[f] ?? 0) > (cur.board[l].tokens[f] ?? 0)));
  const g = frame.querySelector('.round-growth');
  if (g instanceof HTMLElement && grew.length) { g.hidden = false; g.textContent = `Nightfall: ${grew.map(lname).join(', ')}`; for (const l of grew) light(hexOf(l)); }
  const flights = planFlights(cur, final, colourOf);
  if (flights.length) await fly(flights, final.you, { speed: s.speed });
  showState(final, ui.online);
  await wait(pause * 1.5);
  unlight();
  frame.hidden = true;
}

// ---------------------------------------------------------------------------
// Hints
// ---------------------------------------------------------------------------

/** Hints are for the tutorial and games with one human seat (designer: not multiplayer). */
function hintsAvailable() {
  const view = ui.view;
  if (!view) return false;
  if (ui.tutorial) return false; // the tutorial's narration is its one voice (designer, 2026-12-20)
  return view.seating.filter((id) => !ui.bots.includes(id)).length === 1; // hotseat too, when it's one human against bots
}

/** Whether this seat has a decision to make now. @param {PlayerView} view */
function myDecision(view) {
  if (view.phase === 'ended') return false;
  if (view.phase === 'draft') return !view.players[view.you].picked;
  return waitingOn(view).includes(view.you);
}

/** Ask for a hint for the view now showing (when hints are on and it's this seat's move). */
/** @param {boolean} [asked]  pressed Hint (on demand); otherwise automatic, which on demand never is */
function requestHint(asked = false) {
  const view = ui.view;
  if (!ui.hints.on || !view || !hintsAvailable() || ui.sending) return;
  ui.hints.hint = null;
  if (ui.hints.mode === 'ask' && !asked) return renderHint();
  if (!myDecision(view)) return renderHint();
  ui.hints.asked++;
  if (!ui.socket || ui.socket.readyState !== WebSocket.OPEN) return;
  // The hint follows the player's choice (designer, 2026-10-28): the best play overall, or with the chosen card, its
  // reading and what is picked so far. Each has its own key; a hint is shown only for the choice on screen.
  const focus = hintFocus();
  const key = ui.viewKey + (focus ? `|${focus.card}|${JSON.stringify(focus.target)}` : '') + `|L${ui.hints.lean}`;
  ui.hints.want = key;
  if (key in ui.hints.byKey) { ui.hints.got = ui.hints.asked; ui.hints.hint = ui.hints.byKey[key]; return renderHint(); }
  renderHint();
  // auto: the Worker may work out this seat's next hints as its turns come (not on demand).
  const auto = ui.hints.mode !== 'ask';
  const lean = ui.hints.lean;
  ui.socket.send(JSON.stringify(focus ? { type: 'hint', focus, auto, lean } : { type: 'hint', auto, lean }));
}

/** What the hint is for: the card being played and the target so far, while one is chosen in the play phase. */
function hintFocus() {
  return ui.choosing && ui.view?.phase === 'play' ? { card: ui.choosing, target: ui.target } : null;
}
/** The focus a hint was last asked for, so a change of choice asks again. */
let hintFocusAsked = '';

const HINT_MODES = /** @type {const} */ (['off', 'marks', 'full', 'ask']);
const HINT_LABELS = { off: 'Hints: off', marks: 'Hints: marks', full: 'Hints: full', ask: 'Hints: on demand' };
/** The hint aim's slider: shown only while hints are on (not in the tutorial, whose hints are scripted). */
function renderHintAim() {
  const aim = document.getElementById('hint-aim');
  if (!aim) return;
  aim.hidden = !ui.view || !hintsAvailable() || !ui.hints.on;
  const at = Math.max(0, HINT_LEANS.findIndex(([v]) => v === ui.hints.lean));
  const slider = /** @type {HTMLInputElement | null} */ (document.getElementById('hint-lean'));
  if (slider) { slider.value = String(at); slider.style.setProperty('--aim', `${at * 25}%`); }
  aim.style.setProperty('--aim-n', String(at / 4));
}

/** The hint aim: the lean of the bot that suggests your moves, from the island (−0.3) to backing a faction (+0.3). */
const HINT_LEANS = /** @type {const} */ ([[-0.3, 'the island'], [-0.15, 'mostly the island'], [0, 'either side'], [0.15, 'mostly backing a faction'], [0.3, 'backing a faction']]);
/** Set the hint aim (the player's preference; remembered in this browser). @param {number} lean */
function setHintLean(lean) {
  ui.hints.lean = lean;
  try { localStorage.setItem('motw-hint-lean', String(lean)); } catch { /* a convenience only */ }
  ui.hints.byKey = {};
  requestHint(ui.hints.mode === 'ask' && !!ui.hints.hint);
}

/** Set the hint mode (the Hints button cycles it; the tutorial starts full). @param {'off' | 'marks' | 'full' | 'ask'} mode */
function setHints(mode) {
  ui.hints.mode = mode;
  const on = mode !== 'off';
  try { localStorage.setItem('motw-hints', mode); } catch { /* a convenience only */ }
  ui.hints.on = on;
  if (on) requestHint();
  else ui.hints.hint = null;
  renderHint();
  renderPhase(); // the Hint button, on demand
}

/**
 * The hint panel (designer, 2026-10-11): concise (the move in a few words and
 * its main reason), opening on hover or tap to the full move, every reason,
 * the plan, the rule it uses and other options. Shown only while there's a
 * hint (or one is coming); placed beside what it suggests (placeHint).
 */
function renderHint() {
  const h = ui.hints.hint;
  const view = ui.view;
  const waiting = !!view && myDecision(view) && ui.hints.got < ui.hints.asked;
  // A chosen card or reading with no legal play: the hint says so.
  const nothing = !h && !waiting && !!view && myDecision(view) && !!hintFocus();
  const panel = $('hint-overlay');
  panel.hidden = (ui.hints.mode !== 'full' && ui.hints.mode !== 'ask') || (!h && !waiting && !nothing);
  renderHintAim();
  const button = $('hint-button');
  button.classList.toggle('is-on', ui.hints.on);
  button.textContent = HINT_LABELS[ui.hints.mode];
  button.title = 'Hints: off → marks on the table → marks and the panel → on demand (a Hint button)';
  if (panel.hidden) return markHint();
  panel.classList.remove('is-open');
  $('hint').innerHTML = nothing
    ? '<p class="muted small">Nothing to play with this choice.</p>'
    : !h
    ? `<p class="muted small">Thinking${DOTS}</p>`
    : `<h3 class="hint-title">${esc(h.short ?? h.title)}</h3>
      <p class="hint-gist">${esc(h.why[0] ?? '')}</p>
      <div class="hint-more"><div class="hint-more-inner">
        ${h.short && h.title !== h.short ? `<p class="hint-full">${esc(h.title)}</p>` : ''}
        ${h.why.length > 1 ? `<ul class="hint-why">${h.why.slice(1).map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
        <p class="hint-plan"><span class="field-label">Plan</span> ${esc(h.plan)}</p>
        <p class="hint-rule">↩ ${esc(h.rule)}</p>
        ${h.others.length ? `<div class="hint-others"><span class="field-label">Other options</span>${h.others.map((o) => `<p><b>${esc(o.title)}</b><br><span class="small muted">${esc(o.why.join(' '))}</span></p>`).join('')}</div>` : ''}
        <p class="small muted">A suggestion only: any legal move is fine.</p>
      </div></div>`;
  markHint();
  placeHint(true);
}

/**
 * Put the hint panel beside what it suggests, as the tutorial's tooltip sits
 * beside what it points at: the move's locations, else the suggested card,
 * covering as little of those and of the hand as it can. In the lower half
 * it hangs from its bottom edge, so opening grows it upward. Phones: a sheet
 * placed by its class. @param {boolean} [fresh] a new hint: free to move
 */
function placeHint(fresh = false) {
  const panel = $('hint-overlay');
  const h = ui.hints.hint;
  if (panel.hidden || !h || window.matchMedia('(max-width: 600px), (hover: none) and (pointer: coarse)').matches) { panel.style.left = panel.style.top = panel.style.bottom = ''; return; }
  const vw = window.innerWidth, vh = window.innerHeight, gap = 12, m = 12;
  const rect = (/** @type {Element} */ x) => x.getBoundingClientRect();
  const tiles = h.tiles.map((l) => document.querySelector(`#board [data-tile="${CSS.escape(l)}"] .hex`)).filter((x) => !!x).map((x) => rect(/** @type {Element} */ (x)));
  // A hand card where it stands raised (hovered or picked), not tucked: the panel never sits where a card will rise.
  const base = document.getElementById('hand')?.getBoundingClientRect().bottom ?? vh;
  const raised = (/** @type {Element} */ x) => { const r = rect(x); return { left: r.left, right: r.right, bottom: Math.max(r.bottom, base), top: Math.min(r.top, base - r.height) }; };
  const cards = [...document.querySelectorAll('#hand .card.is-suggested')].map(raised);
  const hand = [...document.querySelectorAll('#hand .card')].map(raised).concat([...document.querySelectorAll('#dock, .tut-tip')].map(rect));
  const anchors = (tiles.length ? tiles : cards).filter((r) => r.bottom > 0 && r.top < vh);
  const avoid = [...tiles, ...cards, ...hand];
  const pw = panel.offsetWidth, ph = panel.offsetHeight;
  /** @type {number[][]} */
  const spots = [];
  if (anchors.length) {
    const b = { left: Math.min(...anchors.map((r) => r.left)), top: Math.min(...anchors.map((r) => r.top)), right: Math.max(...anchors.map((r) => r.right)), bottom: Math.max(...anchors.map((r) => r.bottom)) };
    const cx = (b.left + b.right) / 2 - pw / 2, cy = (b.top + b.bottom) / 2 - ph / 2;
    spots.push([b.right + gap, cy], [b.left - gap - pw, cy], [cx, b.top - gap - ph], [cx, b.bottom + gap]);
  }
  spots.push([vw - pw - m, 56], [m, 56]);
  const fit = spots.map(([x, y]) => [Math.max(m, Math.min(vw - pw - m, x)), Math.max(m, Math.min(vh - ph - m, y))]);
  const covered = (/** @type {number} */ x, /** @type {number} */ y) => avoid.reduce((n, r) => n + Math.max(0, Math.min(x + pw, r.right) - Math.max(x, r.left)) * Math.max(0, Math.min(y + ph, r.bottom) - Math.max(y, r.top)), 0);
  let best = fit[0], least = Infinity;
  for (const [x, y] of fit) { const c = covered(x, y); if (c < least - 1) { least = c; best = [x, y]; } }
  if (!fresh && panel.dataset.placed) return; // stays put while you read it (and while it opens)
  panel.dataset.placed = '1';
  panel.style.left = `${Math.round(best[0])}px`;
  if (best[1] + ph / 2 > vh / 2) { panel.style.top = ''; panel.style.bottom = `${Math.round(vh - best[1] - ph)}px`; }
  else { panel.style.bottom = ''; panel.style.top = `${Math.round(best[1])}px`; }
}

/**
 * Mark the hint on the table (designer, 2026-10-11: every click needed to
 * follow it): the move's locations in their hover light; the card with its
 * HINT tab naming the way to play it and that button outlined; then, once the
 * card is picked, the next thing to click as the target is built (a location,
 * a group, a faction, an arrow, or Done), step by step until it plays.
 */
function markHint() {
  for (const x of document.querySelectorAll('.is-suggested, .is-hint-next, .is-focus, .is-focus-next, .is-lead')) x.classList.remove('is-suggested', 'is-hint-next', 'is-focus', 'is-focus-next', 'is-lead');
  for (const x of document.querySelectorAll('#hand .card[data-hint]')) x.removeAttribute('data-hint');
  const hint = ui.hints.on ? ui.hints.hint : null;
  // The tutorial's focus follows the same clicks as a hint, in its own gold and with no HINT tabs (designer, 2026-12-20).
  // In the draft the focus marks only the new pick, not the cards already kept.
  const h = hint ?? (ui.focus ? { keep: ui.focus.type === 'pick' ? ui.focus.keep.filter((c) => !ui.view?.me.kept.includes(c)) : [], tiles: [], move: ui.focus } : null);
  if (!h) return;
  const ON = hint ? 'is-suggested' : 'is-focus', NEXT = hint ? 'is-hint-next' : 'is-focus-next';
  const q = (/** @type {string} */ sel) => document.querySelector(sel);
  const tile = (/** @type {string} */ l) => q(`#board [data-tile="${CSS.escape(l)}"]`);
  for (const id of h.keep ?? []) q(`#hand .card[data-card="${CSS.escape(id)}"]`)?.classList.add(ON);
  for (const l of h.tiles) tile(l)?.querySelector('.hex')?.classList.add(ON);
  const m = h.move;
  if (m?.type !== 'play') return;
  const card = q(`#hand .card[data-card="${CSS.escape(m.card)}"]`);
  const mode = m.use === 'sway' ? 'sway' : m.target?.mode;
  const use = m.use === 'action' ? /** @type {string | undefined} */ (m.target?.use) : undefined;
  // The exact action is marked from the start (designer, 2026-12-20): its row or button; the hint's tab stays on its card.
  if (hint) card?.classList.add(ON);
  else card?.classList.add('is-lead'); // the tutorial's card stands up in the hand, in full view (designer, 2026-12-20)
  // The tab names the way to play it; the button or row itself is lit too.
  if (hint && card instanceof HTMLElement) card.dataset.hint = mode === 'sway' ? ' · SWAY' : mode === 'faction' ? ' · FACTION' : mode === 'location' ? ' · LOCATION' : '';
  if (ui.choosing !== m.card || m.use === 'sway') {
    // The way to play it: its LOC, FAC or +N button; an unsuited card has none, so the card itself is the click.
    const exact = mode ? card?.querySelector(mode === 'sway' ? '[data-action="sway"]' : `[data-action="set-mode"][data-mode="${mode}"]`)
      : use ? card?.querySelector(`[data-action="pick-use"][data-use="${CSS.escape(use)}"]`) : null;
    if (exact) exact.classList.add(ON);
    else card?.classList.add(NEXT);
    return;
  }
  // A card played for no effect (nothing to target): its ⊘ button is the click.
  if (!m.target) { q('[data-action="target-none"]')?.classList.add(NEXT); return; }
  const next = hintNext(m.target);
  if (!next) return;
  if (next.kind === 'tile') tile(next.location)?.classList.add(NEXT);
  if (next.kind === 'group' && marking(currentChoice())) (ui.payerAt ? q(`#board .token-stack[data-location="${CSS.escape(next.location)}"][data-faction="${CSS.escape(next.faction)}"]`) : tile(next.location))?.classList.add(NEXT);
  else if (next.kind === 'group') q(`#board .token-stack[data-location="${CSS.escape(next.location)}"][data-faction="${CSS.escape(next.faction)}"]`)?.classList.add(NEXT);
  if (next.kind === 'faction') {
    q(`#factions .faction-row[data-faction="${CSS.escape(next.faction)}"]`)?.classList.add(NEXT);
    for (const x of document.querySelectorAll(`#board .token-stack[data-faction="${CSS.escape(next.faction)}"][data-action="pick-faction"]`)) x.classList.add(NEXT);
  }
  if (next.kind === 'use') for (const x of document.querySelectorAll(`[data-action="pick-use"][data-use="${CSS.escape(next.use)}"]`)) x.classList.add(NEXT);
  if (next.kind === 'skip') q('[data-action="skip"]')?.classList.add(NEXT);
}

/**
 * The next click towards the hint's target, from the step the table is on
 * (the same steps applyPick fills in). @param {import('./rules.js').Target} ht
 * @returns {{ kind: 'tile', location: string } | { kind: 'group', location: string, faction: string } | { kind: 'faction', faction: string } | { kind: 'use', use: string } | { kind: 'skip' } | null}
 */
function hintNext(ht) {
  const c = currentChoice();
  const t = ui.target;
  if (!c) return null;
  const real = (/** @type {string[] | undefined} */ xs) => (xs ?? []).filter((l) => l !== '__stop');
  if (c.kind === 'location') {
    /** @type {string | undefined} */
    let l;
    if (c.key === 'path') l = real(ht.path)[real(t.path).length];
    else if (c.key === 'from') l = real(ht.from)[real(t.from).length];
    else if (c.key === 'land') l = ht.moves?.[(t.moves ?? []).length - 1]?.to;
    else l = /** @type {string | undefined} */ (ht[c.key]);
    return l && c.options.includes(l) ? { kind: 'tile', location: l } : c.optional ? { kind: 'skip' } : null;
  }
  if (c.kind === 'group') {
    const g = c.key === 'move' ? ht.moves?.[(t.moves ?? []).length]
      : { location: ht.location ?? '', faction: ht.faction ?? '' };
    return g && c.options.some((o) => o.location === g.location && o.faction === g.faction) ? { kind: 'group', location: g.location, faction: g.faction } : c.optional ? { kind: 'skip' } : null;
  }
  if (c.kind === 'faction') {
    const f = /** @type {string | undefined} */ (ht[c.key ?? 'faction']);
    return f ? { kind: 'faction', faction: f } : null;
  }
  if (c.kind === 'use') { const u = /** @type {string | undefined} */ (ht[c.key]); return u ? { kind: 'use', use: u } : null; }
  return null;
}

// ---------------------------------------------------------------------------
// Hotseat — one tab, every human seat
// ---------------------------------------------------------------------------

/** @param {{ needKey: boolean }} state */
function renderHotseatEmpty(state = { needKey: false }) {
  $('phase').innerHTML = state.needKey
    ? `<h2>Hotseat</h2><p class="small">This server is locked. Enter the host key to load every seat into this tab.</p>
       <form class="inline" id="hotseat-key-form"><input type="password" id="hotseat-key" placeholder="host key" aria-label="Host key"><button class="btn btn-primary" type="submit">Unlock</button></form>`
    : `<h2>Hotseat</h2><p class="muted">${esc(ui.connectionNote || 'Loading seats…')}</p>`;
  document.getElementById('hotseat-key-form')?.addEventListener('submit', onHotseatKey);
}

/** @param {SubmitEvent} event */
function onHotseatKey(event) {
  event.preventDefault();
  const input = /** @type {HTMLInputElement | null} */ (document.getElementById('hotseat-key'));
  const key = input?.value.trim();
  if (!key) return;
  sessionStorage.setItem(HOST_KEY_STORAGE, key);
  void loadHotseat();
}

async function loadHotseat() {
  const key = sessionStorage.getItem(HOST_KEY_STORAGE);
  /** @type {HeadersInit} */
  const headers = key ? { authorization: `Bearer ${key}` } : {};
  try {
    const [links, status] = await Promise.all([fetch('/admin/links', { headers }), fetch('/admin/status', { headers })]);
    if (links.status === 401) {
      if (key) toast('That host key was not accepted');
      sessionStorage.removeItem(HOST_KEY_STORAGE);
      return renderHotseatEmpty({ needKey: true });
    }
    if (!links.ok) throw new Error((await links.json()).error ?? `${links.status}`);
    const body = /** @type {{ links: { player: string, url: string }[] }} */ (await links.json());
    const bots = /** @type {{ bots?: string[] }} */ (status.ok ? await status.json() : {}).bots ?? [];
    ui.hotseat.seats = body.links.filter((link) => !bots.includes(link.player)).map((link) => ({ player: link.player, token: link.url.split('/p/')[1] ?? '' }));
    ui.bots = bots;
      if (ui.hotseat.seats.length) switchSeat(ui.hotseat.seats[0].player);
  } catch (error) {
    ui.connectionNote = error instanceof Error ? error.message : String(error);
    renderHotseatEmpty({ needKey: false });
  }
}

/** @param {string} player */
function switchSeat(player) {
  const seat = ui.hotseat.seats.find((candidate) => candidate.player === player);
  if (!seat || seat.token === ui.token) return;
  ui.hotseat.switching = true;
  ui.socket?.close(1000, 'switching seat');
  ui.hotseat.switching = false;
  ui.socket = null;
  ui.token = seat.token;
  ui.view = null;
  ui.phaseKey = '';
  ui.connectionNote = `Connecting as ${player}…`;
  connect();
}

/** Who needs to act next, from a view anyone at the table can see. @param {PlayerView} view */
function whoShouldAct(view) {
  return waitingOn(view).find((id) => !ui.bots.includes(id)) ?? null;
}

/** @param {PlayerView} view */
function followTheAction(view) {
  if (!ui.hotseat.enabled) return;
  // A seat you clicked to look at stays until the turn moves on to someone new; then following resumes.
  const next = whoShouldAct(view);
  if (ui.hotseat.peek !== undefined && next === ui.hotseat.peek) return;
  ui.hotseat.peek = undefined;
  if (next && next !== view.you && ui.hotseat.seats.some((seat) => seat.player === next)) switchSeat(next);
}


// ---------------------------------------------------------------------------
// Interaction
// ---------------------------------------------------------------------------

/** @param {MouseEvent} event */
function onClick(event) {
  if (event.target instanceof HTMLElement && event.target.closest('[data-action="close-why"]')) return hideWhy();
  // Clicking a group the card can't take: say why, for a moment (designer, 2026-10-28).
  if (ui.choosing && event.target instanceof HTMLElement && !event.target.closest('[data-action]') && showWhy(event)) return;
  // Clicking away from a selected card (on nothing you can choose) unselects it.
  if (ui.choosing && event.target instanceof HTMLElement
    && !event.target.closest('[data-action], .card-selected, #dock, .side-stack, .overlay, .topbar-buttons, .tut')) {
    ui.choosing = null;
    ui.target = {}; ui.payerAt = null;
    return render();
  }
  const target = /** @type {HTMLElement | null} */ (event.target instanceof HTMLElement ? event.target.closest('[data-action]') : null);
  if (!target) return;
  const action = target.dataset.action;
  const view = ui.view;
  const card = target.dataset.card ?? '';
  if (action === 'ask-hint') return requestHint(true);
  if (action === 'show-targets') return leadOn(true);
  if (action === 'results') { renderEndSummary(); $('end-overlay').hidden = false; return; }
  if (action === 'pick') return sendMove({ type: 'pick', keep: ui.keep.slice() });
  if (action === 'sway') {
    ui.choosing = null;
    ui.target = {}; ui.payerAt = null;
    if (!cardById(card).suit) { ui.wild = card; return render(); }
    return sendMove({ type: 'play', card, use: 'sway' });
  }
  if (action === 'wild-faction' && ui.wild) {
    const c = ui.wild; ui.wild = null;
    return sendMove({ type: 'play', card: c, use: 'sway', target: { faction: target.dataset.faction ?? '' } });
  }
  if (action === 'back' && ui.wild) { ui.wild = null; return render(); }
  if (action === 'return') { ui.choosing = null; ui.target = {}; ui.payerAt = null; ui.returning = { card, places: [] }; return render(); }
  if (ui.returning && view) {
    const r = ui.returning;
    const room = returnRoom(/** @type {any} */ (view), view.you, r.card);
    if (action === 'back') { ui.returning = null; return render(); }
    if (action === 'skip' && r.places.length) { ui.returning = null; return sendMove({ type: 'play', card: r.card, use: 'return', places: r.places }); }
    if (action === 'pick-location' && room.spots.includes(target.dataset.location ?? '')) {
      r.places = [...r.places, target.dataset.location ?? ''];
      if (r.places.length >= room.max) { ui.returning = null; return sendMove({ type: 'play', card: r.card, use: 'return', places: r.places }); }
      return render();
    }
  }
  if (action === 'back') {
    ui.stepper = null;
    if (ui.payerAt) { ui.payerAt = null; return render(); }
    // Undo the last pick (a reading counts); with nothing left to undo, put the card down.
    const last = ui.choosing ? ui.undo.pop() : undefined;
    if (last) {
      ui.target = last;
      return render();
    }
    ui.choosing = null;
    ui.target = {}; ui.payerAt = null;
    return render();
  }
  if (action === 'target-none' && ui.choosing) {
    const id = ui.choosing;
    ui.choosing = null;
    ui.target = {}; ui.payerAt = null;
    return sendMove({ type: 'play', card: id, use: 'action', target: null });
  }
  const loc = target.dataset.location ?? '';
  if (view?.phase === 'night' && view.earn) {
    if (action === 'earn-count') { ui.earn = { ...ui.earn, [target.dataset.faction ?? '']: Number(target.dataset.n) }; return render(); }
    if (action === 'earn-take') { const take = ui.earn ?? {}; ui.earn = null; return sendMove({ type: 'earn', take }); }
  }
  if (view?.phase === 'night' && view.night) {
    const mark = view.night.left[0];
    if (action === 'pick-group') { ui.flee = { faction: target.dataset.faction }; return render(); }
    if (action === 'pick-location') { ui.flee = { ...ui.flee, to: loc }; return render(); }
    if (action === 'back') { ui.flee = {}; return render(); }
    if (action === 'let-be') { ui.flee = {}; return sendMove({ type: 'flee', location: mark }); }
    if (action === 'flee-follow' || action === 'flee-stay') {
      const f = ui.flee;
      ui.flee = {};
      return sendMove({ type: 'flee', location: mark, faction: f.faction, to: f.to, follow: action === 'flee-follow' });
    }
  }
  // A count: pick how many, then Confirm (designer, 2026-10-31: no clicking the same thing again and again).
  if (ui.choosing && ui.stepper && action === 'step-count') return setCount(Number(target.dataset.n));
  if (ui.choosing && ui.stepper && action === 'step-cancel') { ui.target = ui.stepper.before; ui.undo.pop(); ui.stepper = null; return render(); }
  if (ui.choosing && ui.stepper && action === 'step-confirm') { ui.stepper = null; return currentChoice()?.kind === 'done' ? playTarget() : render(); }
  // A use clicked straight from the hand: that card is picked, then the use, in one click.
  if (action === 'pick-use' && target.dataset.card && ui.choosing !== target.dataset.card) {
    ui.choosing = target.dataset.card; ui.target = {}; ui.payerAt = null; ui.undo = []; ui.stepper = null;
  }
  if (ui.choosing && ['pick-location', 'pick-group', 'pick-faction', 'pick-use', 'skip'].includes(action ?? '')) {
    // With a count open, the same target again is one more; anything else confirms the count first.
    const st = ui.stepper;
    if (st && action === st.action && (target.dataset.location ?? '') === st.location && (target.dataset.faction ?? '') === st.faction) return setCount(Math.min(st.n + 1, st.max));
    ui.stepper = null;
    const t = ui.target;
    const before = structuredClone(t);
    if (!applyPick(t, action ?? '', target)) return;
    ui.undo.push(before);
    // A finished target plays the card at once.
    if (currentChoice()?.kind === 'done') return playTarget();
    // The rules take the same pick again: open a count (1 picked), up to as many as they allow.
    if (pickAgain(t, action ?? '', target)) {
      const probe = structuredClone(t);
      let max = 1;
      while (max < 40 && pickAgain(probe, action ?? '', target) && applyPick(probe, action ?? '', target)) max += 1;
      ui.stepper = { before, action: action ?? '', location: target.dataset.location ?? '', faction: target.dataset.faction ?? '', n: 1, max };
    }
    return render();
  }
  if (action === 'toggle-side' || target.closest('.side-stack')) {
    const side = /** @type {HTMLElement} */ (target.closest('.side-stack'))?.id ?? null;
    ui.sideOpen = ui.sideOpen === side ? null : side;
    for (const id of ['sway', 'score']) document.getElementById(id)?.classList.toggle('is-open', ui.sideOpen === id);
    return;
  }
  if (action === 'set-mode') {
    // Picking or switching the reading (on the card) restarts the target in that reading.
    ui.choosing = target.dataset.card ?? ui.choosing;
    ui.undo.push(structuredClone(ui.target));
    ui.stepper = null;
    const mode = /** @type {'location' | 'faction'} */ (target.dataset.mode);
    ui.target = { mode };
    return render();
  }
  if (action === 'expand-player') {
    // Switch the open card in place, so the accordion animates.
    ui.expanded = target.dataset.player ?? null;
    for (const el of document.querySelectorAll('#players .player')) {
      const open = /** @type {HTMLElement} */ (el).dataset.player === ui.expanded;
      el.classList.toggle('is-open', open);
      el.setAttribute('aria-expanded', String(open));
      el.querySelector('.player-detail')?.setAttribute('aria-hidden', String(!open));
    }
    return;
  }
  if (action === 'cycle-speed') return cycleSpeed();
  if (action === 'toggle-overlay') {
    if (target.dataset.target === 'hint-overlay') {
      // The Hints button cycles off → marks → full; the panel's × drops to marks.
      if (target.id === 'hint-button') setHints(HINT_MODES[(HINT_MODES.indexOf(ui.hints.mode) + 1) % HINT_MODES.length]);
      else setHints('marks');
      return;
    }
    const panel = document.getElementById(target.dataset.target ?? '');
    if (!panel) return;
    const opening = panel.hidden;
    for (const id of ['log-overlay', 'chat-overlay', 'hint-overlay']) {
      const other = document.getElementById(id);
      if (other) other.hidden = true; // the hint panel steps aside until the next hint
    }
    panel.hidden = !opening;
    if (opening && target.dataset.target === 'chat-overlay') {
      ui.unread = 0;
      renderUnread();
    }
    return;
  }
  if (action === 'switch-seat') {
    ui.hotseat.peek = ui.view ? whoShouldAct(ui.view) : null;
    switchSeat(target.dataset.player ?? '');
    return render();
  }
}

/**
 * Outcome preview: hovering a lit choice that would finish the target (or
 * extend a path or a list of sources) shows on each hex what the play would
 * change: +n / -n tokens per faction, and your sway placed.
 * @param {PointerEvent} event
 */
function onPreview(event) {
  const el = event.target instanceof HTMLElement ? /** @type {HTMLElement | null} */ (event.target.closest('#board [data-action^="pick-"], #factions [data-action^="pick-"]')) : null;
  if (el === ui.previewing) return;
  ui.previewing = el;
  for (const box of document.querySelectorAll('#board .hex-preview, #factions .row-preview')) box.innerHTML = '';
  const view = ui.view;
  if (!el || !view || !ui.choosing) return;
  const t = structuredClone(ui.target);
  if (!applyPick(t, el.dataset.action ?? '', el)) return;
  // A pick that leaves choices open previews one likely completion (designer, 2026-12-20): the first legal finished
  // target that agrees with every pick so far, so its cost and effect show before the last questions are answered.
  let done = finish(t);
  if (checkTarget(/** @type {any} */ (view), view.you, cardById(ui.choosing), done)) {
    const likely = completionOf(view, ui.choosing, done);
    if (!likely) return;
    done = likely;
  }
  const preview = previewTarget(view, view.you, ui.choosing, done);
  // What it costs, where your sway lives (designer, 2026-12-20): each paying faction's row says what leaves it and what's left.
  const had = view.players[view.you].standing, left = preview.players[view.you].standing;
  for (const f of view.factions) {
    const spent = (had[f] ?? 0) - (left[f] ?? 0);
    const box = document.querySelector(`#factions .faction-row[data-faction="${CSS.escape(f)}"] .row-preview`);
    if (spent && box) box.innerHTML = `<span class="preview-chip ${spent > 0 ? 'is-down' : 'is-up'}">${cubeHtml(colourOf(view.you), 8)}${spent > 0 ? '−' : '+'}${Math.abs(spent)}</span><span class="row-preview-left">${had[f] ?? 0} → <b>${left[f] ?? 0}</b> left</span>`;
  }
  const after = preview.board;
  const now = view.board;
  for (const [loc, place] of Object.entries(after)) {
    const was = now[loc];
    const chips = view.factions.map((f) => [f, (place.tokens[f] ?? 0) - (was.tokens[f] ?? 0)]).filter(([, n]) => n)
      .map(([f, n]) => `<span class="preview-chip ${Number(n) > 0 ? 'is-up' : 'is-down'}">${tokenHtml(String(f), 1)}${Number(n) > 0 ? '+' : '−'}${Math.abs(Number(n))}</span>`);
    const mine = (place.sway[view.you] ?? 0) - (was.sway[view.you] ?? 0);
    if (mine) chips.push(`<span class="preview-chip ${mine > 0 ? 'is-up' : 'is-down'}">${cubeHtml(colourOf(view.you), 8)}${mine > 0 ? '+' : '−'}${Math.abs(mine)}</span>`);
    const box = document.querySelector(`#board [data-tile="${CSS.escape(loc)}"] .hex-preview`);
    if (box) box.innerHTML = chips.join('');
  }
}

/**
 * Apply one board pick (a lit location, group, faction or direction, or Done)
 * to a target being built. Mutates `t`; false if the pick fits no step.
 * @param {import('./rules.js').Target} t @param {string} action @param {HTMLElement} el
 */
function applyPick(t, action, el) {
  const loc = el.dataset.location ?? '';
  let choice = currentChoice(t);
  // A suit card's reading is decided by what is clicked: one of its
  // locations (location target) or one of its faction's groups (faction).
  if (choice?.kind === 'mode') {
    const asLocation = currentChoice({ ...t, mode: 'location' });
    const asFaction = currentChoice({ ...t, mode: 'faction' });
    const fits = (/** @type {ReturnType<typeof currentChoice>} */ c) => !!c && ((action === 'pick-location' && (c.kind === 'location') && c.options.includes(loc))
      || (action === 'pick-group' && c.kind === 'group' && c.options.some((g) => g.location === loc && g.faction === el.dataset.faction))
      || (action === 'pick-faction' && c.kind === 'faction' && c.options.includes(el.dataset.faction ?? '')));
    t.mode = fits(asLocation) ? 'location' : fits(asFaction) ? 'faction' : t.mode;
    if (!t.mode) return false;
    choice = currentChoice(t);
  }
  if (action === 'pick-faction' && choice?.kind === 'faction' && choice.key === 'payers') t.payers = [...(t.payers ?? []), el.dataset.faction ?? ''];
  else if (action === 'pick-faction') t[/** @type {'faction' | 'to' | 'payer'} */ (choice?.kind === 'faction' ? choice.key ?? 'faction' : 'faction')] = el.dataset.faction;
  else if (action === 'pick-use' && choice?.kind === 'use') t[choice.key] = el.dataset.use;
  else if (action === 'pick-location' && marking(choice)) {
    const at = /** @type {{ location: string, faction: string }[]} */ (choice && 'options' in choice ? choice.options : []).filter((o) => typeof o === 'object' && o.location === loc);
    if (!at.length) return false;
    if (at.length > 1) { ui.payerAt = loc; render(); return false; } // then pick who pays there
    t.moves = [...(t.moves ?? []), { location: loc, faction: at[0].faction, to: '' }];
  } else if (action === 'pick-group' && choice?.kind === 'group') {
    ui.payerAt = null;
    if (choice.key === 'move') t.moves = [...(t.moves ?? []), { location: loc, faction: el.dataset.faction ?? '', to: '' }];
    else Object.assign(t, { location: loc, faction: el.dataset.faction });
    nextToFlee(t);
  } else if (action === 'pick-location' && choice?.kind === 'location') {
    if (choice.key === 'path') t.path = [...(t.path ?? []), loc];
    else if (choice.key === 'from') t.from = [...(t.from ?? []), loc];
    else if (choice.key === 'land') { t.moves = (t.moves ?? []).map((m, i, all) => (i === all.length - 1 ? { ...m, to: loc } : m)); nextToFlee(t); }
    else t[choice.key] = loc;
  } else if (action === 'skip' && choice?.kind === 'location') {
    if (choice.key === 'path') t.path = [...(t.path ?? []), '__stop'];
    else if (choice.key === 'from') t.from = [...(t.from ?? []), '__stop'];
  } else if (action === 'skip' && choice?.kind === 'faction' && choice.key === 'payers') t.payers = [...(t.payers ?? []), '__stop'];
  else if (action === 'skip' && choice?.kind === 'group') t.moves = [...(t.moves ?? []), { location: '__stop', faction: '', to: '__stop' }];
  return true;
}

/**
 * Light of the Cross: when only one group can flee next (always so for the group at the cross), it is picked for you,
 * so the next click is where it goes. @param {import('./rules.js').Target} t
 */
function nextToFlee(t) {
  if (!ui.choosing || cardById(ui.choosing).action !== 'split') return;
  const c = currentChoice(t);
  if (c?.kind === 'group' && c.key === 'move' && c.options.length === 1) t.moves = [...(t.moves ?? []), { ...c.options[0], to: '' }];
}

/** Play the finished target. */
function playTarget() {
  const id = /** @type {string} */ (ui.choosing);
  const t = ui.target;
  ui.choosing = null; ui.stepper = null;
  ui.target = {}; ui.payerAt = null;
  sendMove({ type: 'play', card: id, use: 'action', target: finish(t) });
}

/**
 * Whether the rules would take the same pick again right now: a count (a faction paying again, the same location as
 * another `from`).
 * @param {import('./rules.js').Target} t @param {string} action @param {HTMLElement} el
 */
function pickAgain(t, action, el) {
  const c = currentChoice(t);
  if (!c || !('options' in c)) return false;
  if (action === 'pick-faction') return c.kind === 'faction' && c.key === 'payers' && c.options.includes(el.dataset.faction ?? '');
  if (action === 'pick-location') return c.kind === 'location' && c.key === 'from' && c.options.includes(el.dataset.location ?? '');
  return false;
}

/** Set the open count to n: the target rebuilt from before the count with the pick made n times. @param {number} n */
function setCount(n) {
  const st = /** @type {NonNullable<typeof ui.stepper>} */ (ui.stepper);
  const el = /** @type {HTMLElement} */ (/** @type {unknown} */ ({ dataset: { location: st.location, faction: st.faction } }));
  const t = structuredClone(st.before);
  for (let i = 0; i < Math.max(1, Math.min(n, st.max)); i++) if (!applyPick(t, st.action, el)) break;
  ui.target = t;
  st.n = Math.max(1, Math.min(n, st.max));
  render();
}

/** Strip the "stop" markers the step-by-step builder uses. @param {import('./rules.js').Target} t */
function finish(t) {
  const out = structuredClone(t);
  if (out.path) out.path = out.path.filter((l) => l !== '__stop');
  if (out.from) out.from = out.from.filter((l) => l !== '__stop');
  if (out.moves) out.moves = out.moves.filter((m) => m.location !== '__stop');
  return out;
}

/** How long a "why not" tooltip stays (designer, 2026-10-28: three seconds, with a close button). */
const WHY_MS = 3000;
/** @type {ReturnType<typeof setTimeout> | null} */
let whyTimer = null;

/**
 * A click on the board that the card being played can't take: a tooltip by the click listing what that choice needs,
 * met (✓) or not (✗). Only for a card's first pick of a group, and only for cards the engine describes; false if
 * there is nothing to say (the click then puts the card down, as before).
 * @param {MouseEvent} event
 */
function showWhy(event) {
  const view = ui.view;
  const el = /** @type {HTMLElement} */ (event.target);
  const tile = /** @type {HTMLElement | null} */ (el.closest('#board .board-tile'));
  if (!view || !ui.choosing || !tile) return false;
  const choice = currentChoice();
  // The card's first pick only: a reading still open, or its first group or location (or a marking card's first mark).
  const first = !!choice && (choice.kind === 'mode' || (choice.kind === 'group' && (choice.key === 'group' || (choice.key === 'move' && !(ui.target.moves ?? []).length))) || (choice.kind === 'location' && choice.key === 'location'));
  if (!first) return false;
  const loc = tile.dataset.tile ?? '';
  const here = Object.entries(view.board[loc]?.tokens ?? {}).filter(([, n]) => n > 0).map(([f]) => f);
  const stack = /** @type {HTMLElement | null} */ (el.closest('.token-stack[data-faction]'));
  const faction = stack?.dataset.faction ?? (here.length === 1 ? here[0] : '');
  const card = cardById(ui.choosing);
  const mode = ui.target.mode ?? (locationById(loc).archetype === card.suit ? 'location' : 'faction');
  const conds = pickConditions(/** @type {any} */ (view), view.you, ui.choosing, mode, loc, faction);
  if (!conds) return false;
  const tip = $('why-tip');
  tip.innerHTML = `<button class="why-close" data-action="close-why" aria-label="Close">×</button><div class="why-title">${esc(card.name)}: ${faction ? `${esc(fname(faction))} at ` : ''}${esc(lname(loc))}</div><ul>${conds.map((x) => `<li class="${x.met ? 'is-met' : 'is-unmet'}">${x.met ? '✓' : '✗'} ${esc(x.label)}</li>`).join('')}</ul>`;
  tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = `${Math.max(8, Math.min(event.clientX + 12, window.innerWidth - w - 8))}px`;
  tip.style.top = `${Math.max(8, Math.min(event.clientY + 12, window.innerHeight - h - 8))}px`;
  if (whyTimer) clearTimeout(whyTimer);
  whyTimer = setTimeout(hideWhy, WHY_MS);
  return true;
}

function hideWhy() {
  if (whyTimer) clearTimeout(whyTimer);
  whyTimer = null;
  const tip = document.getElementById('why-tip');
  if (tip) tip.hidden = true;
}

/** Clicking a card: keep it (draft) or play its action. @param {MouseEvent} event */
function onCardClick(event) {
  const view = ui.view;
  const el = event.target instanceof HTMLElement ? event.target.closest('[data-card-mode]') : null;
  if (!view || !el || (event.target instanceof HTMLElement && event.target.closest('[data-action]'))) return;
  const id = /** @type {HTMLElement} */ (el).dataset.card ?? '';
  const mode = /** @type {HTMLElement} */ (el).dataset.cardMode;
  if (mode === 'keep') {
    // Never more ticked than the pass keeps (designer, 2026-12-20): a card ticked when they're full takes the place of
    // the last one ticked, so a change of mind is one click.
    const need = (view.me.kept.length ?? 0) + 1;
    ui.keep = ui.keep.includes(id) ? ui.keep.filter((c) => c !== id) : [...(ui.keep.length >= need ? ui.keep.slice(0, need - 1) : ui.keep), id];
    return renderPhase();
  }
  if (mode === 'act') {
    ui.choosing = id;
    ui.target = {}; ui.payerAt = null;
    ui.undo = [];
    if (currentChoice()?.kind === 'done') {
      ui.choosing = null;
      return sendMove({ type: 'play', card: id, use: 'action', target: {} });
    }
    // Only one of its two readings can be played: that one is picked for you, so the click lights the board at once.
    if (currentChoice()?.kind === 'mode') {
      const open = playable(id);
      if (open.length === 1) ui.target = { mode: open[0] };
    }
    return render();
  }
}

/** @param {SubmitEvent} event */
function onChatSubmit(event) {
  event.preventDefault();
  const input = /** @type {HTMLInputElement} */ ($('chat-input'));
  const text = input.value.trim();
  if (!text) return;
  sendChat(text);
  input.value = '';
}

/**
 * The hand's hover zone, in script (reliable where a CSS zone wasn't): the fan
 * opens when the pointer touches a card and stays open while the pointer is
 * within the cards' outline, widened 70px to the sides, down to the bottom of
 * the window and 16px above. Checked once per frame while the pointer moves.
 */
function watchHand() {
  let queued = false;
  /** @type {{ x: number, y: number }} */
  let at = { x: -1, y: -1 };
  const check = () => {
    queued = false;
    const hand = document.getElementById('hand');
    if (!hand) return;
    const cards = [...hand.querySelectorAll('.card')];
    if (!cards.length || hand.classList.contains('is-locked')) {
      hand.classList.remove('is-hovering');
      cards.forEach((x) => x.classList.remove('is-active'));
      return;
    }
    const over = document.elementFromPoint(at.x, at.y);
    const card = over ? over.closest('#hand .card') : null;
    const onCard = !!card;
    // The raised card keeps its place until another card is touched or the pointer leaves the hand.
    const activate = (/** @type {Element | null} */ c) => { cards.forEach((x) => x.classList.toggle('is-active', x === c)); cardFrame(c instanceof HTMLElement ? c.dataset.card ?? null : null); };
    if (card) activate(card);
    if (!hand.classList.contains('is-hovering')) {
      if (onCard) hand.classList.add('is-hovering');
      return;
    }
    const boxes = cards.map((c) => c.getBoundingClientRect());
    // Slop: a little room beside the spread cards, so the hand doesn't drop at its edges but never spans the screen.
    const left = Math.min(...boxes.map((b) => b.left)) - 24;
    const right = Math.max(...boxes.map((b) => b.right)) + 24;
    const top = Math.min(...boxes.map((b) => b.top)) - 16;
    const inside = at.x >= left && at.x <= right && at.y >= top;
    if (!inside && !onCard) {
      hand.classList.remove('is-hovering');
      activate(null);
    }
  };
  // A click in the slop (anywhere not on a card) drops the hand; it rises again only from a card.
  document.addEventListener('pointerdown', (event) => {
    const hand = document.getElementById('hand');
    if (!hand?.classList.contains('is-hovering') || (event.target instanceof Element && event.target.closest('#hand .card'))) return;
    hand.classList.remove('is-hovering');
    hand.querySelectorAll('.card').forEach((x) => x.classList.remove('is-active'));
    cardFrame(null);
  });
  document.addEventListener('pointermove', (event) => {
    at = { x: event.clientX, y: event.clientY };
    if (!queued) {
      queued = true;
      requestAnimationFrame(check);
    }
  }, { passive: true });
}

/**
 * What the tutorial (tutorial.js) may do with the table: show views (animated,
 * in order), take the player's moves, and set the few display flags above.
 * @typedef {typeof tableHooks} TableHooks
 */
const tableHooks = {
  ui,
  render,
  toast,
  /** @param {PlayerView} view @param {string[]} [bots] @param {{ instant?: boolean, speed?: number }} [o] */
  present: (view, bots = ui.bots, o = {}) => { ui.bots = bots; return receiveState(view, view.seating, !!o.instant, o.speed); },
  /** How the hand sits: collapsed out of the way, raised to be read, or at rest. @param {'tuck' | 'raise' | 'rest'} mode */
  hand: (mode) => { if (ui.tuck !== (mode === 'tuck') || ui.raise !== (mode === 'raise')) { ui.tuck = mode === 'tuck'; ui.raise = mode === 'raise'; renderHand(); } },
  /** Tick the cards to keep in the draft. @param {string[]} keep */
  setKeep: (keep) => { ui.keep = keep.slice(); ui.keepFor = ui.view?.me.kept.length ?? -1; renderPhase(); },
  /** Select a card with a finished target (shown as chosen), or put it down. @param {string | null} card @param {import('./rules.js').Target} [target] */
  choose: (card, target = {}) => { ui.choosing = card; ui.target = structuredClone(target); ui.undo = []; render(); },
  /** The tutorial's focus: the move its narration names, lit click by click, or none. @param {Move | null} move */
  focus: (move) => { ui.focus = move; markHint(); },
};

function main() {
  watchHand();
  $('hint-overlay').addEventListener('click', (event) => { if (!(event.target instanceof HTMLElement && event.target.closest('button'))) $('hint-overlay').classList.toggle('is-open'); });
  let hintQueued = false;
  const replace = () => { if (hintQueued) return; hintQueued = true; requestAnimationFrame(() => { hintQueued = false; placeHint(true); }); };
  globalThis.addEventListener?.('resize', replace);
  globalThis.addEventListener?.('scroll', replace, { passive: true });
  document.addEventListener('click', onClick);
  document.getElementById('hint-lean')?.addEventListener('change', (event) => setHintLean(HINT_LEANS[Number(/** @type {HTMLInputElement} */ (event.target).value)]?.[0] ?? -0.3));
  document.getElementById('hint-lean')?.addEventListener('input', (event) => { const el = /** @type {HTMLInputElement} */ (event.target); el.style.setProperty('--aim', `${Number(el.value) * 25}%`); document.getElementById('hint-aim')?.style.setProperty('--aim-n', String(Number(el.value) / 4)); });

  document.addEventListener('pointerover', onPreview);
  document.addEventListener('click', onCardClick);
  $('chat-form').addEventListener('submit', onChatSubmit);
  render();
  let saved = null;
  try { saved = localStorage.getItem('motw-hints'); } catch { /* a convenience only */ }
  // Hints start on, as marks (designer, 2026-10-31); a seat that turned them off keeps them off.
  if (!ui.tutorial && saved !== 'off') { ui.hints.mode = saved === 'full' || saved === 'ask' ? saved : 'marks'; ui.hints.on = true; }
  try { const l = Number(localStorage.getItem('motw-hint-lean')); if (HINT_LEANS.some(([v]) => v === l) && localStorage.getItem('motw-hint-lean') !== null) ui.hints.lean = l; } catch { /* a convenience only */ }
  if (ui.tutorial) return void import('./tutorial.js').then((m) => m.start(tableHooks));
  if (ui.hotseat.enabled) return void loadHotseat();
  if (ui.token) connect();
}

main();
