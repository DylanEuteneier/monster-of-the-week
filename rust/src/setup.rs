//! Randomness, setup and the deal.

use crate::spec::{spec, Slot};
use crate::types::*;
use std::rc::Rc;

/// mulberry32: one step of the generator. Returns (value in [0, 1), next state).
#[inline]
pub fn next_random(state: i32) -> (f64, i32) {
    let next = (state as u32).wrapping_add(0x6d2b_79f5);
    let mut t = next;
    t = (t ^ (t >> 15)).wrapping_mul(t | 1);
    t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
    (((t ^ (t >> 14)) as f64) / 4_294_967_296.0, next as i32)
}

/// Fisher–Yates shuffle driven by the seeded generator.
pub fn shuffle<T: Clone>(items: &[T], rng_state: i32) -> (Vec<T>, i32) {
    let mut out = items.to_vec();
    let mut st = rng_state;
    let mut i = out.len();
    while i > 1 {
        i -= 1;
        let (v, next) = next_random(st);
        st = next;
        let j = (v * (i as f64 + 1.0)).floor() as usize;
        out.swap(i, j);
    }
    (out, st)
}

/// Add a line to this round's log (nothing in a quiet, imagined state).
/// The line is built only when the state logs (a bot's imagined states don't), from the state as it now is.
pub fn log_line(s: &mut GameState, line: impl FnOnce(&GameState) -> String) {
    if s.quiet {
        return;
    }
    let round = s.round;
    let text = line(s);
    if let Some(e) = s.log.iter_mut().find(|e| e.round == round) {
        Rc::make_mut(e).events.push(text);
    } else {
        s.log.push(Rc::new(RoundLog { round, events: vec![text] }));
    }
}

/// A new game (createGame). `seed` as JavaScript's `seed | 0`.
pub fn create_game(seed: i64, players: &[String], raw_options: &[(String, String)]) -> Result<GameState, String> {
    create_game_seated(seed, players, raw_options, false)
}

/// A new game; with `seat_groups`, the slayer groups go to the seats in order instead of at random (D49). Not a rule:
/// the tutorial's scripted table uses it so the learner is always the same group, on the same deal.
pub fn create_game_seated(seed: i64, players: &[String], raw_options: &[(String, String)], seat_groups: bool) -> Result<GameState, String> {
    let sp = spec();
    if players.len() < sp.min_players || players.len() > sp.max_players {
        return Err(format!("a game seats {}–{} players", sp.min_players, sp.max_players));
    }
    for (i, p) in players.iter().enumerate() {
        if players[..i].contains(p) {
            return Err("player names must be unique".into());
        }
    }
    let options = Options::resolve(raw_options)?;
    let mut rng = seed as i32;
    // One faction picked at random from each archetype (3.4).
    let mut factions = [0u8; 5];
    for (a, slot) in factions.iter_mut().enumerate() {
        let pool: Vec<u8> = (0..sp.factions.len() as u8).filter(|&f| sp.factions[f as usize].archetype == a).collect();
        let (items, st) = shuffle(&pool, rng);
        rng = st;
        *slot = items[0];
    }
    let mut board: Vec<Place> = (0..sp.locations.len()).map(|_| Place::default()).collect();
    let mut supply = [0i32; 5];
    for f in 0..5u8 {
        // SD1: 2 on each of the archetype's three locations (D33).
        let locs: Vec<Loc> = (0..sp.locations.len() as Loc).filter(|&l| sp.locations[l as usize].archetype == f as usize).collect();
        let (items, st) = shuffle(&locs, rng);
        rng = st;
        let mut placed = 0;
        for &l in &items {
            board[l as usize].tokens.set(f, sp.start_tokens);
            placed += sp.start_tokens;
        }
        supply[f as usize] = options.faction_tokens - placed;
    }
    let mut groups: Vec<u8> = (0..sp.slayer_groups.len() as u8).collect();
    // Slayer groups are dealt at random (D49).
    if !seat_groups {
        let (items, st) = shuffle(&groups, rng);
        rng = st;
        groups = items;
    }
    let mut ps = Vec::new();
    for (i, _) in players.iter().enumerate() {
        let group = groups[i];
        let arch = sp.slayer_groups[group as usize].archetype;
        // Starting setup (designer, 2026-10-07): more with the affinity faction, startOthers with every other faction.
        let mut standing = [0i32; 5];
        for (f, st) in standing.iter_mut().enumerate() {
            *st = if f == arch { options.start_sway } else { options.start_others };
        }
        let held: i32 = standing.iter().sum();
        let mut p = Player { group, supply: options.player_cubes - held, standing, trophies: [0; 5], hand: Hand::new(), kept: Hand::new(), batch: Hand::new(), picked: false };
        // Each slayer group starts with sway at each of its affinity locations, from its supply.
        for l in 0..sp.locations.len() {
            if sp.locations[l].archetype != arch {
                continue;
            }
            let n = options.start_board.min(p.supply);
            if n > 0 {
                board[l].sway.add(i as Pid, n);
                p.supply -= n;
            }
        }
        ps.push(p);
    }
    // D44: a random first player in round 1.
    let (r, next) = next_random(rng);
    rng = next;
    let first = ((r * players.len() as f64) as usize).min(players.len() - 1) as Pid;
    let mut s = GameState {
        version: Rc::from(sp.version.as_str()),
        options: Rc::new(options),
        rng_state: rng,
        phase: Phase::Draft,
        round: 1,
        seating: Rc::new(players.to_vec()),
        players: ps,
        factions,
        board: board.try_into().expect("15 locations"),
        supply,
        left_out: Small::new(),
        pass: 1,
        first: Some(first),
        next_first: None,
        turn: 0,
        opened: false,
        votes: [0, 0],
        last_close: None,
        round_plays: vec![],
        night: None,
        earn: None,
        log: vec![],
        result: None,
        quiet: false,
    };
    deal(&mut s);
    Ok(s)
}

/// The game's cards: the core deck, all 21 (PS1). Midnight Mass takes Spill Blood on the Altar's place when chosen
/// (variant demonSignature, testing); otherwise it is never dealt.
/// The deck as dealt by default.
pub fn deck() -> Vec<CardIx> {
    deck_for(&Options::resolve(&[]).expect("the default options"))
}

pub fn deck_for(o: &Options) -> Vec<CardIx> {
    let out = if o.midnight_mass { "spill-blood" } else { "midnight-mass" };
    (0..spec().cards.len() as CardIx).filter(|&c| spec().cards[c as usize].id != out).collect()
}

/// Start a round's draft: shuffle all 21 cards, deal hands, leave the rest out (PS1, DR4, DR5).
pub fn deal(s: &mut GameState) {
    let hand = spec().hand_size[s.n()];
    let (items, st) = shuffle(&deck_for(&s.options), s.rng_state);
    s.rng_state = st;
    for i in 0..s.n() {
        let p = &mut s.players[i];
        p.batch = Hand::from_slice(&items[i * hand..(i + 1) * hand]);
        p.kept = Hand::new();
        p.hand = Hand::new();
        p.picked = false;
    }
    s.left_out = Small::from_slice(&items[s.n() * hand..]);
    s.round_plays = vec![];
    s.phase = Phase::Draft;
    s.pass = 1;
    let (round, out) = (s.round, s.left_out.len());
    log_line(s, |_| format!("Round {round}: cards dealt, {out} left out unseen."));
}

/// A card's printed sway.
pub fn printed_of(card: CardIx) -> i32 {
    spec().cards[card as usize].sway
}

/// The Playbook (Steal Their Playbook).
pub fn playbook() -> CardIx {
    static PLAYBOOK: std::sync::OnceLock<CardIx> = std::sync::OnceLock::new();
    *PLAYBOOK.get_or_init(|| spec().card_ix("playbook").expect("playbook"))
}

/// The cards Steal Their Playbook may take back into your hand (D39): any card played earlier this round, by anyone,
/// however it was played, each once.
pub fn own_plays(s: &GameState, _pid: Pid) -> Vec<CardIx> {
    let pb = playbook();
    let mut out = Vec::new();
    for x in &s.round_plays {
        if x.card != pb && !out.contains(&x.card) {
            out.push(x.card);
        }
    }
    out
}

/// A card's sway for a player now (D24): a signature's is the cards in hand, itself included.
pub fn sway_for(s: &GameState, pid: Pid, card: CardIx) -> i32 {
    if spec().cards[card as usize].slot != Slot::Signature {
        return printed_of(card);
    }
    let hand = &s.players[pid as usize].hand;
    let held = hand.contains(&card);
    hand.len() as i32 + if held { 0 } else { 1 }
}

/// The sway a card gives when spent for sway: its sway plus cardSway on a suited card (designer, 2026-11-01: the
/// bonus is for the sway use only, never an action's numbers); an unsuited card's wild sway under unsuitedSway.
pub fn sway_gain(s: &GameState, pid: Pid, card: CardIx) -> i32 {
    if spec().cards[card as usize].suit.is_none() {
        return match s.options.unsuited_sway { 0 => 0, x if x < 0 => hand_x(s, pid, card), x => x };
    }
    sway_for(s, pid, card) + s.options.card_sway
}

/// The unsuited cards' X: the cards in hand, the one played included.
pub fn hand_x(s: &GameState, pid: Pid, card: CardIx) -> i32 {
    let hand = &s.players[pid as usize].hand;
    hand.len() as i32 + if hand.contains(&card) { 0 } else { 1 }
}
