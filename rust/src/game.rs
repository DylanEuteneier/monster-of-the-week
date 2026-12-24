//! Validation, applying moves, the resolve phase and the end of the game .

use crate::board::*;
use crate::cards::*;
use crate::setup::*;
use crate::spec::spec;
use crate::types::*;
use std::rc::Rc;

/// A move's verdict: None is legal, Some(reason) is not.
pub type Verdict = Option<String>;

fn no(m: &str) -> Verdict {
    Some(m.to_string())
}


/// Is a move legal? (validate)
pub fn validate(s: &GameState, pid: Pid, m: &Move) -> Verdict {
    if pid as usize >= s.n() {
        return no("You are not seated at this table.");
    }
    if s.phase == Phase::Ended {
        return no("The game is over.");
    }
    let p = &s.players[pid as usize];
    match s.phase {
        Phase::Draft => {
            let Move::Pick { keep } = m else { return no("Pick cards in the draft.") };
            if p.picked {
                return no("You have already picked from this batch.");
            }
            if keep.len() != p.kept.len() + 1 {
                return Some(format!("Keep {} cards.", p.kept.len() + 1));
            }
            let dup = keep.iter().enumerate().any(|(i, c)| keep[..i].contains(c));
            if dup || keep.iter().any(|c| !p.kept.contains(c) && !p.batch.contains(c)) {
                return no("Keep cards from your kept cards and this batch.");
            }
            None
        }
        Phase::Night if s.earn.is_some() => {
            let e = s.earn.as_ref().expect("earn");
            let Move::Earn { take } = m else { return no("Night has fallen: choose the standing you take.") };
            if e.player != pid {
                return no("Another player chooses at nightfall.");
            }
            let owed = e.owed[pid as usize];
            if take.iter().zip(owed.iter()).any(|(t, o)| *t < 0 || t > o) {
                return no("Take at most the standing you're owed with each faction.");
            }
            if take.iter().sum::<i32>() > s.players[pid as usize].supply {
                return no("Take at most the cubes in your supply.");
            }
            None
        }
        Phase::Night if matches!(m, Move::Siphon { .. }) => {
            let (Move::Siphon { location, faction }, Some(n)) = (m, s.night.as_ref()) else { return no("Midnight: decide what each mark gives.") };
            if n.player != pid {
                return no("Another player decides at midnight.");
            }
            if !n.left.contains(location) || s.board[*location as usize].mass != Some(pid) {
                return no("Choose one of your marks.");
            }
            match faction {
                Some(f) if !siphon_options(s, *location).contains(f) => no("From a fight, 1 of the larger side, never its last; from a quiet location, its faction."),
                _ => None,
            }
        }
        Phase::Night => {
            let (Move::Flee { location, faction, to, follow }, Some(n)) = (m, s.night.as_ref()) else { return no("Night has fallen: decide who flees from each mark.") };
            if n.player != pid {
                return no("Another player decides at nightfall.");
            }
            if !n.left.contains(location) || s.board[*location as usize].terror.is_none() {
                return no("Choose one of your marks.");
            }
            let Some(f) = faction else { return None };
            let exits = flee_options(s, *location).into_iter().find(|o| o.0 == *f).map(|o| o.1).unwrap_or_default();
            if !matches!(to, Some(t) if exits.contains(t)) {
                return no("1 token flees to a neighbouring location it can enter (from a fight, half may leave).");
            }
            if follow.unwrap_or(false) && s.board[*location as usize].sway.get(pid) < 1 { no("You have no sway there to follow.") } else { None }
        }
        Phase::Play => {
            if s.turn != pid as usize {
                return no("It is not your turn.");
            }
            match m {
                Move::Play { card, use_, target } => {
                    if !p.hand.contains(card) {
                        return no("That card is not in your hand.");
                    }
                    let c = &spec().cards[*card as usize];
                    match use_ {
                        PlayUse::Sway => {
                            if c.suit.is_none() {
                                if s.options.unsuited_sway == 0 {
                                    return no("Unsuited cards have no sway use.");
                                }
                                let f = target.as_ref().and_then(|t| t.as_ref()).and_then(|t| crate::cards::as_fac(t.faction));
                                if f.is_none_or(|f| f as usize >= s.factions.len()) {
                                    return no("Pick the faction to gain sway with.");
                                }
                            }
                            if p.supply <= 0 { no("Your supply is empty.") } else { None }
                        }
                        PlayUse::Action => check_target(s, pid, *card, target.as_ref().and_then(|t| t.as_ref())),
                    }
                }
                _ => no("Play a card."),
            }
        }
        Phase::Ended => no("The game is over."),
    }
}

/// Validates, copies, changes the copy, and runs any automatic steps (applyMove).
pub fn apply_move(s: &GameState, pid: Pid, m: &Move) -> Result<GameState, String> {
    if let Some(reason) = validate(s, pid, m) {
        return Err(reason);
    }
    Ok(apply_legal(s, pid, m))
}

/// Applies a move already known to be legal (a bot's search, which validated it when it made it). Debug builds check.
pub fn apply_legal(s: &GameState, pid: Pid, m: &Move) -> GameState {
    debug_assert!(validate(s, pid, m).is_none(), "apply_legal with an illegal move: {m:?}");
    let mut next = s.clone();
    let me = pid as usize;
    let seating = s.seating.clone();
    let who: &str = &seating[me];
    match m {
        Move::Pick { keep } => {
            let p = &mut next.players[me];
            let pool: Vec<CardIx> = p.kept.iter().chain(p.batch.iter()).copied().collect();
            p.kept = Hand::from_slice(keep);
            p.batch = pool.into_iter().filter(|c| !keep.contains(c)).collect();
            p.picked = true;
            if next.players.iter().all(|p| p.picked) {
                pass_batches(&mut next);
            }
        }
        Move::Earn { take } => earn(&mut next, pid, take),
        Move::Flee { location, faction, to, follow } => {
            let loc = *location;
            if let (Some(f), Some(to)) = (*faction, *to) {
                take_tokens(&mut next, loc, f, 1);
                add_tokens(&mut next, to, f, 1);
                let follow = follow.unwrap_or(false);
                if follow {
                    let sw = &mut next.board[loc as usize].sway;
                    let v = sw.get(pid) - 1;
                    sw.set(pid, v);
                    if v == 0 {
                        sw.remove(pid);
                    }
                    next.board[to as usize].sway.add(pid, 1);
                }
                let fnm = fname(&next, f);
                log_line(&mut next, |_| format!("  Night terrors at {}: 1 {fnm} flees to {}{}.", lname(loc), lname(to), if follow { format!(", {who}'s sway following") } else { String::new() }));
            }
            next.board[loc as usize].terror = None;
            boil(&mut next, s);
            let n = next.night.as_mut().expect("night");
            n.left.retain(|l| l != loc);
            if n.left.is_empty() {
                midnight(&mut next);
            }
        }
        Move::Siphon { location, faction } => {
            let loc = *location;
            if let Some(f) = *faction {
                take_tokens(&mut next, loc, f, 1);
                next.players[me].trophies[f as usize] += 1;
                let fnm = fname(&next, f);
                log_line(&mut next, |_| format!("  Midnight Mass at {}: 1 {fnm} is siphoned into the death ceremony, {who}'s trophy.", lname(loc)));
            }
            next.board[loc as usize].mass = None;
            let n = next.night.as_mut().expect("night");
            n.left.retain(|l| l != loc);
            match n.left.first().copied() {
                Some(l) => n.player = next.board[l as usize].mass.unwrap_or(n.player),
                None => close_round(&mut next),
            }
        }
        Move::Play { card, use_, target } => {
            let ci = *card;
            next.players[me].hand.retain(|c| c != ci);
            next.round_plays.push(RoundPlay { pid, card: ci, use_: *use_ });
            if Some(pid) == next.first {
                next.opened = true;
            }
            let c = &spec().cards[ci as usize];
            match use_ {
                PlayUse::Sway => {
                    let f = match c.suit { Some(x) => x as Fac, None => target.as_ref().and_then(|t| t.as_ref()).and_then(|t| crate::cards::as_fac(t.faction)).expect("a faction") };
                    let gain = sway_gain(s, pid, ci).min(next.players[me].supply);
                    next.players[me].supply -= gain;
                    next.players[me].standing[f as usize] += gain;
                    let fnm = fname(&next, f);
                    log_line(&mut next, |_| format!("{who} plays {} for {gain} sway with {fnm}.", c.name));
                }
                PlayUse::Action => {
                    log_line(&mut next, |_| format!("{who} plays {}.", c.name));
                    match target {
                        Some(Some(t)) => {
                            act(&mut next, pid, ci, t);
                            boil(&mut next, s);
                            // D44: Steal Their Playbook's player goes first next round.
                            if c.action == crate::spec::Action::Playbook {
                                next.next_first = Some(pid);
                            }
                        }
                        _ if c.action == crate::spec::Action::Playbook && s.players[me].hand.len() == 1 => log_line(&mut next, |_| format!("{who} discards {}: it can't be the last card played.", c.name)),
                        _ => log_line(&mut next, |_| format!("{} has nothing to act on.", c.name)),
                    }
                }
            }
            next.turn = (next.turn + 1) % next.n();
            // D29: the round's play ends when the last card is played; a seat with an empty hand is skipped.
            if next.players.iter().all(|p| p.hand.is_empty()) {
                end_of_play(&mut next);
            } else {
                while next.players[next.turn].hand.is_empty() {
                    next.turn = (next.turn + 1) % next.n();
                }
            }
        }
    }
    next
}

/// Everyone has picked: pass the rest on; when the batches are empty the draft is over.
fn pass_batches(s: &mut GameState) {
    let n = s.n();
    let batches: Vec<Hand> = s.players.iter().map(|p| p.batch).collect();
    for i in 0..n {
        s.players[i].batch = batches[(i + n - 1) % n];
        s.players[i].picked = false;
    }
    s.pass += 1;
    if s.players.iter().all(|p| p.batch.len() == 1) {
        for p in s.players.iter_mut() {
            let b = std::mem::take(&mut p.batch);
            p.kept.extend(b);
        }
    }
    if s.players.iter().all(|p| p.batch.is_empty()) {
        start_play(s);
    }
}

/// The draft is done: hands are the kept cards. D44: the first player stays, unless Steal Their Playbook was played
/// last round (its player goes first); round 1's is random (create_game). The first player opens with any card.
fn start_play(s: &mut GameState) {
    for p in s.players.iter_mut() {
        p.hand = std::mem::take(&mut p.kept);
    }
    let first = s.next_first.take().or(s.first).unwrap_or(0);
    s.first = Some(first);
    s.turn = first as usize;
    s.opened = true;
    s.phase = Phase::Play;
    let name = s.seating[first as usize].clone();
    log_line(s, |_| format!("Draft done. {name} goes first."));
}

/// The round's play is over: unplayed cards go back; nightfall, or the fights.
fn end_of_play(s: &mut GameState) {
    for p in s.players.iter_mut() {
        p.hand = Hand::new();
    }
    // Nightfall: a planted cross comes off, and those hiding from it come out (designer, 2026-11-08).
    for p in s.board.iter_mut() {
        p.cross = 0;
        p.cross_at = false;
        p.hidden = 0;
    }
    let marks: Vec<Loc> = (0..s.board.len() as Loc).filter(|&l| s.board[l as usize].terror.is_some()).collect();
    if !marks.is_empty() {
        s.phase = Phase::Night;
        s.night = Some(Night { player: s.board[marks[0] as usize].terror.unwrap(), left: Locs::from_slice(&marks) });
        log_line(s, |_| "Every card is played. Night falls.".to_string());
        return;
    }
    midnight(s);
}

/// Midnight Mass at midnight (designer, 2026-12-23): after Night Terrors' flights, before the fights, each mark still as
/// it was may give its owner 1 monster. Marks with nothing to give lapse.
fn midnight(s: &mut GameState) {
    let marks: Vec<Loc> = (0..s.board.len() as Loc).filter(|&l| s.board[l as usize].mass.is_some()).collect();
    let live: Vec<Loc> = marks.iter().copied().filter(|&l| !siphon_options(s, l).is_empty()).collect();
    for &l in &marks {
        if !live.contains(&l) {
            s.board[l as usize].mass = None;
        }
    }
    if let Some(&first) = live.first() {
        s.phase = Phase::Night;
        s.night = Some(Night { player: s.board[first as usize].mass.expect("a mark"), left: Locs::from_slice(&live) });
        log_line(s, |_| "Midnight: the mass's marks.".to_string());
        return;
    }
    s.night = None;
    close_round(s);
}

// Tokens leaving the board in the real game's fights and coming onto it by growth, since last taken (the game-feel
// measurements, `motw tournament`; imagined states don't count). A measuring aid.
thread_local! {
    static FLOW: std::cell::Cell<(i32, i32)> = const { std::cell::Cell::new((0, 0)) };
}

/// Takes the flow since last taken: (lost in fights, grown).
pub fn take_flow() -> (i32, i32) {
    FLOW.with(|f| f.replace((0, 0)))
}

thread_local! {
    static PRE_FIGHTS: std::cell::RefCell<Vec<[i32; 5]>> = const { std::cell::RefCell::new(Vec::new()) };
    static PRE_SWAY: std::cell::RefCell<Vec<[i32; 5]>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// The tokens at each location just before the round's fights, by faction slot (a measuring aid: the runner's
/// momentum log, designer 2026-12-21, reads a closing play's board before its fights).
pub fn take_pre_fights() -> Vec<[i32; 5]> {
    PRE_FIGHTS.with(|p| std::mem::take(&mut *p.borrow_mut()))
}

/// Each seat's sway at each location just before the round's fights (with take_pre_fights).
pub fn take_pre_sway() -> Vec<[i32; 5]> {
    PRE_SWAY.with(|p| std::mem::take(&mut *p.borrow_mut()))
}

/// The same, left in place.
pub fn peek_pre_fights() -> Vec<[i32; 5]> {
    PRE_FIGHTS.with(|p| p.borrow().clone())
}

/// Put back what take_flow and take_fights took (the runner's what-if checks play real states).
pub fn put_back(flow: (i32, i32), fights: Vec<([i32; 5], [i32; 5], usize)>, log: Vec<FightRec>) {
    FLOW.with(|f| f.set(flow));
    FIGHTS.with(|f| *f.borrow_mut() = fights);
    FIGHT_LOG.with(|f| *f.borrow_mut() = log);
}

thread_local! {
    static FIGHTS: std::cell::RefCell<Vec<([i32; 5], [i32; 5], usize)>> = const { std::cell::RefCell::new(Vec::new()) };
    static FIGHT_LOG: std::cell::RefCell<Vec<FightRec>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// One real fight, for measuring how the bots contest fights (designer, 2026-11-03): the round, the location, each
/// seat's sway there before it, and each pile (its size and who took it; None: back to supply). Scorched: piles empty.
#[derive(Clone, Debug)]
pub struct FightRec {
    pub round: i32,
    pub loc: Loc,
    pub sway: [i32; 5],
    pub piles: Vec<(i32, Option<Pid>)>,
    pub scorched: i32,
    /// Each seat's unspent sway and cards in hand when the fight came (could a tie have been broken?).
    pub supply: [i32; 5],
    pub hand: [i32; 5],
    /// The move of the game it came in (set by the runner, to order it against sway changes).
    pub mv: usize,
    /// Each seat's sway left at the location after the fight (AF3: all but first claim's; none when scorched).
    pub left: [i32; 5],
    /// Each pile's faction (with piles), the winning faction (-1 when scorched), each seat's trophies taken by faction
    /// (piles and Study the Bodies) (measuring aids, bot-focus).
    pub colours: Vec<i32>,
    pub winner: i32,
    pub took: [[i32; 5]; 5],
}

/// One nightfall arrival (a measuring aid, `motw tournament`, designer 2026-11-04): the round, the location, the
/// tokens it brought, and each seat's sway there that brought them.
#[derive(Clone, Debug)]
pub struct NightRec {
    pub round: i32,
    pub loc: Loc,
    pub n: i32,
    pub sway: [i32; 5],
}

thread_local! {
    static NIGHT_LOG: std::cell::RefCell<Vec<NightRec>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// The real game's nightfall arrivals since last taken.
pub fn take_night_log() -> Vec<NightRec> {
    NIGHT_LOG.with(|f| std::mem::take(&mut *f.borrow_mut()))
}

/// Put back what take_night_log took (the runner's what-if checks play real states).
pub fn put_back_night(log: Vec<NightRec>) {
    NIGHT_LOG.with(|f| *f.borrow_mut() = log);
}

/// The real game's fights since last taken (a measuring aid, `motw tournament`).
pub fn take_fight_log() -> Vec<FightRec> {
    FIGHT_LOG.with(|f| std::mem::take(&mut *f.borrow_mut()))
}

/// The real game's round closes since last taken: each faction's presence just before and just after the fights (the
/// vote's moment). A measuring aid (`motw tournament`).
pub fn take_fights() -> Vec<([i32; 5], [i32; 5], usize)> {
    FIGHTS.with(|f| std::mem::take(&mut *f.borrow_mut()))
}

fn by_faction(s: &GameState) -> [i32; 5] {
    let mut out = [0; 5];
    for (f, x) in out.iter_mut().enumerate() {
        *x = presence_of(s, f as Fac);
    }
    out
}

fn note_flow(lost: i32, grown: i32) {
    FLOW.with(|f| { let (a, b) = f.get(); f.set((a + lost, b + grown)); });
}

/// The fights, then growth.
fn close_round(s: &mut GameState) {
    s.phase = Phase::Play;
    s.night = None;
    let boils = s.options.boil_over > 0;
    if !boils {
        log_line(s, |_| "Fights:".to_string());
    }
    let before = total_presence(s);
    let before_by = by_faction(s);
    let due = if s.quiet { 0 } else { fights_due(s).len() };
    if !s.quiet {
        let grid: Vec<[i32; 5]> = s.board.iter().map(|p| std::array::from_fn(|f| p.tokens.get(f as Fac))).collect();
        PRE_FIGHTS.with(|p| *p.borrow_mut() = grid);
        let sway: Vec<[i32; 5]> = s.board.iter().map(|p| std::array::from_fn(|o| p.sway.get(o as u8))).collect();
        PRE_SWAY.with(|p| *p.borrow_mut() = sway);
    }
    // With boil-overs every fight has already come, in its own moment; what is left is standoffs, which stay, and every
    // location grows.
    let mut fought: Vec<bool> = (0..s.board.len() as Loc).map(|l| !boils && !s.board[l as usize].scorched && count_at(s, l) >= 2).collect();
    for l in 0..s.board.len() as Loc {
        if let Some(g) = gate_of(s, l).filter(|_| !boils) {
            let both = fought[l as usize] || fought[g as usize] || (count_at(s, l) + count_at(s, g) >= 2 && factions_at(s, l).iter().chain(factions_at(s, g).iter()).collect::<std::collections::BTreeSet<_>>().len() >= 2);
            fought[l as usize] = both;
            fought[g as usize] = both;
        }
    }
    if !boils {
        for l in 0..s.board.len() as Loc {
            fight_at(s, l);
        }
    }
    if !s.quiet {
        note_flow(before - total_presence(s), 0);
        let after_by = by_faction(s);
        FIGHTS.with(|f| f.borrow_mut().push((before_by, after_by, due)));
    }
    let after_fights = total_presence(s);
    s.last_close = Some([s.round, before, after_fights, 0]);
    let (total, bar) = (total_presence(s), s.options.threshold);
    let over = total > bar;
    s.votes[if over { 0 } else { 1 }] += s.options.vote_weight(s.round);
    let (a, b) = (s.votes[0], s.votes[1]);
    log_line(s, |_| format!("Round's vote: presence {total} is {} {bar}: {}. Invaders {a}, island {b}.", if over { "more than" } else { "not more than" }, if over { "the invaders" } else { "the island" }));
    // The last round's monsters don't grow (D41; designer, 2026-10-31): the game ends after its fights.
    let last = s.round >= s.options.rounds;
    // Standing from the board (D55): each player owed some chooses how much to take, from their own supply.
    if !last {
        let owed = owed_standing(s);
        for (p, o) in owed.iter().enumerate() {
            if o.iter().sum::<i32>() > 0 && s.players[p].supply <= 0 {
                note_earn(s, p as Pid, *o, [0; 5]);
            }
        }
        if let Some(p) = (0..s.n()).find(|&p| can_earn(s, &owed, p)) {
            s.phase = Phase::Night;
            s.earn = Some(Earn { player: p as Pid, owed, fought });
            log_line(s, |_| "Nightfall: each player chooses the standing they take from the board.".to_string());
            return;
        }
    }
    finish_night(s, &fought, last);
}

/// The rest of a round's close, after the fights, the vote and the standing from the board: nightfall's tokens, the
/// round's marks cleared, and the next round.
fn finish_night(s: &mut GameState, fought: &[bool], last: bool) {
    if s.options.nightfall && !last {
        nightfall_tokens(s, fought);
        if let Some([r, before, after_fights, _]) = s.last_close {
            let brought = total_presence(s) - after_fights;
            s.last_close = Some([r, before, after_fights, brought]);
        }
    }
    for p in s.board.iter_mut() {
        p.gate = None;
        p.gate_loss = None;
        p.study = None;
        p.terror = None;
        p.mass = None;
        p.mass_violent = false;
    }
    end_round(s);
}

/// The standing each seat is owed from the board at nightfall, by faction slot: 1 for each of its sway on an unscorched
/// location holding a faction (D55).
pub fn owed_standing(s: &GameState) -> Vec<[i32; 5]> {
    let mut owed = vec![[0; 5]; s.players.len()];
    for (l, b) in s.board.iter().enumerate() {
        if b.scorched {
            continue;
        }
        // A standoff (boil-overs, testing) earns no standing: the sway there is a bet on its fight (designer, 2026-12-23).
        if count_at(s, l as Loc) > 1 {
            continue;
        }
        let Some(f) = b.tokens.iter().find(|e| e.1 > 0).map(|e| e.0) else { continue };
        for (p, o) in owed.iter_mut().enumerate() {
            o[f as usize] += b.sway.get(p as u8).max(0);
        }
    }
    owed
}

fn can_earn(s: &GameState, owed: &[[i32; 5]], p: usize) -> bool {
    owed[p].iter().sum::<i32>() > 0 && s.players[p].supply > 0
}

/// A player takes standing at nightfall (D55), from their own supply; the next player owed some
/// chooses, and once none is left the round's close goes on.
fn earn(s: &mut GameState, pid: Pid, take: &[i32; 5]) {
    let me = pid as usize;
    let owed = s.earn.as_ref().map_or([0; 5], |e| e.owed[me]);
    note_earn(s, pid, owed, *take);
    let total: i32 = take.iter().sum();
    for f in 0..5 {
        s.players[me].standing[f] += take[f];
    }
    s.players[me].supply -= total;
    let who = s.seating[me].clone();
    let of: i32 = owed.iter().sum();
    log_line(s, |_| format!("  {who} takes {total} of {of} standing from the board."));
    let Some(e) = s.earn.as_ref() else { return };
    let next = (me + 1..s.n()).find(|&p| can_earn(s, &e.owed, p));
    match next {
        Some(p) => s.earn.as_mut().expect("earn").player = p as Pid,
        None => {
            let e = s.earn.take().expect("earn");
            s.phase = Phase::Play;
            finish_night(s, &e.fought, false);
        }
    }
}

/// One player's standing from the board at a nightfall (a measuring aid): the round, the seat, what it was owed and
/// took with each faction, and its supply then.
#[derive(Clone, Debug)]
pub struct EarnRec {
    pub round: i32,
    pub seat: Pid,
    pub owed: [i32; 5],
    pub took: [i32; 5],
    pub supply: i32,
}

thread_local! {
    static EARN_LOG: std::cell::RefCell<Vec<EarnRec>> = const { std::cell::RefCell::new(Vec::new()) };
}

fn note_earn(s: &GameState, pid: Pid, owed: [i32; 5], took: [i32; 5]) {
    if !s.quiet {
        let supply = s.players[pid as usize].supply;
        EARN_LOG.with(|l| l.borrow_mut().push(EarnRec { round: s.round, seat: pid, owed, took, supply }));
    }
}

/// The real game's standing from the board since last taken.
pub fn take_earn_log() -> Vec<EarnRec> {
    EARN_LOG.with(|l| std::mem::take(&mut *l.borrow_mut()))
}

/// Put back what take_earn_log took (the runner's what-if checks play real states).
pub fn put_back_earn(log: Vec<EarnRec>) {
    EARN_LOG.with(|l| *l.borrow_mut() = log);
}

/// Nightfall tokens (D38, GR6; designer, 2026-10-30): each location where there was no fight gains 1 of its own
/// faction's tokens per sway there, if it can. *Prototype:* a short supply fills locations in board order.
fn nightfall_tokens(s: &mut GameState, fought: &[bool]) {
    let mut brought = 0;
    for (l, n) in nightfall_due(s, fought) {
        let f = alignment_of(l) as Fac;
        s.board[l as usize].tokens.add(f, n);
        s.supply[f as usize] -= n;
        brought += n;
        if !s.quiet {
            let sway: [i32; 5] = std::array::from_fn(|o| s.board[l as usize].sway.get(o as u8));
            NIGHT_LOG.with(|x| x.borrow_mut().push(NightRec { round: s.round, loc: l, n, sway }));
        }
    }
    if !s.quiet {
        note_flow(0, brought);
    }
    if brought > 0 {
        log_line(s, |_| format!("Nightfall brings {brought} token{}.", if brought == 1 { "" } else { "s" }));
    }
}

/// Several locations' fights in turn (resolveFights).
pub fn resolve_fights(s: &mut GameState, locs: &[Loc]) {
    for &l in locs {
        fight_at(s, l);
    }
}

/// The locations that will fight at round end as things stand: none with boil-overs, whose fights come mid-round.
pub fn fights_due(s: &GameState) -> Vec<Loc> {
    if s.options.boil_over > 0 { Vec::new() } else { fights_now(s) }
}

/// The monsters at a location, a Gate's two ends together.
fn held_at(s: &GameState, l: Loc) -> i32 {
    let held = |x: Loc| s.board[x as usize].tokens.iter().map(|e| e.1).sum::<i32>();
    held(l) + gate_of(s, l).map_or(0, held)
}

/// Boil-overs (variant boilOver): after an action, once its sway has landed, each contested location it added monsters
/// to that holds the number or more fights at once. Nightfall's growth never sets one off: a location it fills waits for
/// the next action that adds to it (designer, 2026-12-23). Fights are independent, so their order doesn't matter.
fn boil(s: &mut GameState, before: &GameState) {
    if s.options.boil_over <= 0 {
        return;
    }
    let hot: Vec<Loc> = fights_now(s).into_iter().filter(|&l| held_at(s, l) >= s.options.boil_over && held_at(s, l) > held_at(before, l)).collect();
    for l in hot {
        let gate = gate_of(s, l);
        let there = total_presence(s);
        if s.board[l as usize].scorched || count_at(s, l) < 2 {
            continue; // fought already, through its Gate
        }
        log_line(s, |_| format!("{} boils over:", fight_name(l, gate)));
        fight_at(s, l);
        if !s.quiet {
            note_flow(there - total_presence(s), 0);
        }
    }
}

/// A location's fight: a Gate's two ends fight once, as one.
pub fn fight_at(s: &mut GameState, loc: Loc) {
    if s.board[loc as usize].scorched || count_at(s, loc) < 2 {
        return;
    }
    match gate_of(s, loc) {
        Some(g) => joined_fight(s, loc, g),
        None => fight(s, loc, None),
    }
}

/// `{ ...x }` merged with y's counts (y's new keys after x's).
fn merge(x: &OMap, y: &OMap) -> OMap {
    let mut out = x.clone();
    for (k, n) in y.iter() {
        out.add(k, n);
    }
    out
}

/// The Gate's fight: its two ends fight as one location.
fn joined_fight(s: &mut GameState, a: Loc, b: Loc) {
    let (ai, bi) = (a as usize, b as usize);
    let loss_end = s.board[ai].gate_loss.or(s.board[bi].gate_loss).unwrap_or(a);
    let other = if loss_end == a { b } else { a };
    let before_a = s.board[ai].tokens.clone();
    let before_b = s.board[bi].tokens.clone();
    let sway_a = s.board[ai].sway.clone();
    let sway_b = s.board[bi].sway.clone();
    for i in [ai, bi] {
        s.board[i].gate = None;
        s.board[i].gate_loss = None;
    }
    s.board[ai].tokens = merge(&before_a, &before_b);
    s.board[ai].sway = merge(&sway_a, &sway_b);
    if s.board[bi].study.is_some() && s.board[ai].study.is_none() {
        s.board[ai].study = s.board[bi].study;
    }
    s.board[bi].tokens = OMap::new();
    s.board[bi].sway = OMap::new();
    fight(s, a, Some(b));
    if s.board[ai].scorched {
        s.board[bi].scorched = true;
        return;
    }
    let after = std::mem::take(&mut s.board[ai].tokens);
    s.board[bi].tokens = OMap::new();
    let before_of = |end: Loc, f: Fac| if end == a { before_a.get(f) } else { before_b.get(f) };
    for (f, n) in after.iter() {
        if n <= 0 {
            continue;
        }
        let mut lost = before_a.get(f) + before_b.get(f) - n;
        for end in [loss_end, other] {
            let k = lost.max(0).min(before_of(end, f));
            add_tokens(s, end, f, before_of(end, f) - k);
            lost -= k;
        }
    }
    let kept = std::mem::take(&mut s.board[ai].sway);
    s.board[bi].sway = OMap::new();
    for pid in kept.keys() {
        for (end, sw) in [(a, &sway_a), (b, &sway_b)] {
            let v = sw.get(pid);
            if v != 0 {
                s.board[end as usize].sway.set(pid, v);
            }
        }
    }
}

/// A fight's name in the log: the location, or a Gate's two ends.
fn fight_name(loc: Loc, other: Option<Loc>) -> String {
    match other {
        Some(b) => format!("{} and {}, through the Gate", lname(loc), lname(b)),
        None => lname(loc).to_string(),
    }
}

/// One fight (FR5, TF1, TD1, AF3 adjusted). `joined`: a Gate's fight on the merged location (the other end).
fn fight(s: &mut GameState, loc: Loc, joined: Option<Loc>) {
    let li = loc as usize;
    let sides = factions_at(s, loc);
    let sway0: [i32; 5] = std::array::from_fn(|p| s.board[li].sway.get(p as u8));
    let supply0: [i32; 5] = std::array::from_fn(|p| s.players.get(p).map_or(0, |q| q.supply));
    let hand0: [i32; 5] = std::array::from_fn(|p| s.players.get(p).map_or(0, |q| q.hand.len() as i32));
    let strength = |s: &GameState, f: Fac| s.board[li].tokens.get(f);
    let mut ranked = sides.clone();
    ranked.sort_by(|&x, &y| strength(s, y).cmp(&strength(s, x)));
    let top: Vec<Fac> = ranked.iter().copied().filter(|&f| strength(s, f) == strength(s, ranked[0])).collect();
    let other = joined;
    let aligned = top.iter().copied().find(|&f| f as usize == alignment_of(loc) || other.is_some_and(|o| f as usize == alignment_of(o)));
    if top.len() > 1 && aligned.is_none() {
        // TF1 + TM1: both wiped, the location scorched, nothing rewarded; everything back to its supply.
        for &f in &sides {
            s.supply[f as usize] += s.board[li].tokens.get(f);
        }
        let sway = s.board[li].sway.clone();
        for (p, n) in sway.iter() {
            s.players[p as usize].supply += n;
        }
        s.board[li].tokens = OMap::new();
        s.board[li].sway = OMap::new();
        s.board[li].scorched = true;
        if !s.quiet {
            let lost: i32 = s.board[li].tokens.iter().map(|e| e.1).sum::<i32>();
            FIGHT_LOG.with(|f| f.borrow_mut().push(FightRec { round: s.round, loc, sway: sway0, piles: vec![], scorched: lost.max(0), supply: supply0, hand: hand0, mv: 0, left: [0; 5], colours: vec![], winner: -1, took: [[0; 5]; 5] }));
        }
        let all = if sides.len() > 2 { "Every side is" } else { "Both sides are" };
        log_line(s, |_| { let name = fight_name(loc, other); format!("  {name}: a true tie. {all} wiped out and {name} is scorched.") });
        return;
    }
    let winner = if top.len() > 1 { aligned.unwrap() } else { ranked[0] };
    let losers: Vec<Fac> = sides.iter().copied().filter(|&f| f != winner).collect();
    let mut by_size = losers.clone();
    by_size.sort_by(|&x, &y| s.board[li].tokens.get(y).cmp(&s.board[li].tokens.get(x)));
    let loser = by_size[0];
    let lost: Vec<(Fac, i32)> = losers.iter().map(|&f| (f, s.board[li].tokens.get(f))).collect();
    let nl = s.board[li].tokens.get(loser);
    // D25: the winner loses half the (larger) loser's number, rounded up.
    let winner_loss = (nl + 1).div_euclid(2).min(s.board[li].tokens.get(winner));
    for &(f, n) in &lost {
        let v = s.board[li].tokens.get(f) - n;
        s.board[li].tokens.set(f, v);
    }
    let v = s.board[li].tokens.get(winner) - winner_loss;
    s.board[li].tokens.set(winner, v);
    for &f in &sides {
        if s.board[li].tokens.get(f) <= 0 {
            s.board[li].tokens.remove(f);
        }
    }
    if !s.quiet {
        let (wn, ln, ls) = (fname(s, winner).to_string(), losers.iter().map(|&f| fname(s, f)).collect::<Vec<_>>().join(" and "), lost.iter().map(|x| x.1.to_string()).collect::<Vec<_>>().join(", "));
        let name = fight_name(loc, other);
        log_line(s, |_| format!("  {name}: {wn} beat {ln}; casualties {ls} and {winner_loss}."));
    }
    // Trophies (TD1): bigger pile to first claim, smaller to second claim; with three piles, first claim takes the two larger.
    let mut piles: Vec<(Fac, i32)> = lost.iter().copied().chain(std::iter::once((winner, winner_loss))).filter(|x| x.1 > 0).collect();
    piles.sort_by(|x, y| y.1.cmp(&x.1));
    let place_for = |i: usize, n: usize| if n > 1 && i == n - 1 { 1 } else { 0 };
    let (places, involved, tied_first) = rank_at(s, loc);
    let trophies0: Vec<[i32; 5]> = if s.quiet { vec![] } else { s.players.iter().map(|p| p.trophies).collect() };
    if let Some(st) = s.board[li].study {
        if places.first().copied().flatten() == Some(st) && places.get(1).copied().flatten().is_some() && piles.len() > 1 {
            // Study the Bodies: first claim also takes 1 from second claim's pile, the smallest.
            let last = piles.len() - 1;
            piles[last].1 -= 1;
            let rf = piles[last].0;
            s.players[st as usize].trophies[rf as usize] += 1;
            let (seating, fnm) = (s.seating.clone(), fname(s, rf));
            log_line(s, |_| format!("  {} studies one of the {fnm} dead.", seating[st as usize]));
            if piles[last].1 == 0 {
                piles.pop();
            }
        } else if places.get(1).copied().flatten() == Some(st) && piles.len() > 1 {
            // From second claim, 1 from first claim's (bigger) pile.
            piles[0].1 -= 1;
            let rf = piles[0].0;
            s.players[st as usize].trophies[rf as usize] += 1;
            let (seating, fnm) = (s.seating.clone(), fname(s, rf));
            log_line(s, |_| format!("  {} studies one of the {fnm} dead.", seating[st as usize]));
        }
    }
    let give = |s: &mut GameState, (f, n): (Fac, i32), pid: Option<Pid>| match pid {
        Some(p) => {
            s.players[p as usize].trophies[f as usize] += n;
            let (seating, fnm) = (s.seating.clone(), fname(s, f));
            log_line(s, |_| format!("  {} takes a pile of {n} {fnm}.", seating[p as usize]));
        }
        None => s.supply[f as usize] += n,
    };
    let mut taken: Vec<(i32, Option<Pid>)> = Vec::new();
    let colours: Vec<i32> = piles.iter().map(|p| p.0 as i32).collect();
    if involved == 1 && places.first().copied().flatten().is_some() {
        for &pile in &piles {
            give(s, pile, places[0]); // UP1
            taken.push((pile.1, places[0]));
        }
    } else {
        let n = piles.len();
        for (i, &pile) in piles.iter().enumerate() {
            let who = places.get(place_for(i, n)).copied().flatten();
            give(s, pile, who);
            taken.push((pile.1, who));
        }
    }
    if !s.quiet {
        FIGHT_LOG.with(|f| f.borrow_mut().push(FightRec { round: s.round, loc, sway: sway0, piles: taken, scorched: 0, supply: supply0, hand: hand0, mv: 0, left: [0; 5], colours, winner: winner as i32, took: std::array::from_fn(|p| s.players.get(p).map_or([0; 5], |x| std::array::from_fn(|f| x.trophies[f] - trophies0[p][f]))) }));
    }
    // Sway after the fight (AF3, D55; AS1): first claim's sway all goes back to their supply.
    if let Some(first) = places.first().copied().flatten() {
        let n = s.board[li].sway.get(first);
        s.players[first as usize].supply += n;
        s.board[li].sway.remove(first);
    }
    for p in tied_first {
        let n = s.board[li].sway.get(p);
        s.players[p as usize].supply += n;
        s.board[li].sway.remove(p);
    }
    if !s.quiet {
        let left: [i32; 5] = std::array::from_fn(|o| s.board[li].sway.get(o as u8));
        FIGHT_LOG.with(|f| if let Some(r) = f.borrow_mut().last_mut() { if r.loc == loc { r.left = left; } });
    }
}

/// Rank players by sway at a location (AB1, PT2, ST1): (places: who collects first and second, None where a tie used
/// the place up; how many are involved; players tied for first claim).
pub fn rank_at(s: &GameState, loc: Loc) -> (List<Option<Pid>, 2>, usize, Small<5>) {
    let sway = &s.board[loc as usize].sway;
    let mut involved = 0;
    // Each amount with the players on it, in first-seen order (a Map by amount).
    let mut by_amount: List<(i32, Small<5>), 5> = List::new();
    for (p, n) in sway.iter() {
        if n <= 0 {
            continue;
        }
        involved += 1;
        match by_amount.iter_mut().find(|e| e.0 == n) {
            Some(e) => e.1.push(p),
            None => by_amount.push((n, Small::from_slice(&[p]))),
        }
    }
    let mut amounts: Small<5> = Small::new();
    let mut vals: [i32; 5] = [0; 5];
    for (k, e) in by_amount.iter().enumerate() {
        vals[k] = e.0;
        amounts.push(k as u8);
    }
    amounts.sort_by(|&x, &y| vals[y as usize].cmp(&vals[x as usize]));
    let mut places: List<Option<Pid>, 2> = List::new();
    let mut tied_first: Small<5> = Small::new();
    for k in amounts {
        if places.len() >= 2 {
            break;
        }
        let mut tied = by_amount[k as usize].1;
        if tied.len() > 1 {
            let aff: Small<5> = tied.iter().copied().filter(|&p| affinity_of(s, p) == alignment_of(loc)).collect();
            if aff.len() == 1 {
                places.push(Some(aff[0]));
                tied.retain(|p| p != aff[0]);
                if places.len() >= 2 {
                    break;
                }
                if tied.len() == 1 {
                    places.push(Some(tied[0]));
                    continue;
                }
            }
            if places.is_empty() {
                tied_first = tied;
            }
            let mut i = 0;
            while i < tied.len() && places.len() < 2 {
                places.push(None);
                i += 1;
            }
        } else {
            places.push(Some(tied[0]));
        }
    }
    (places, involved, tied_first)
}

/// Where nightfall brings tokens and how many (each of the location's own faction), on a board whose fights are
/// done: every location not in `fought`, 1 per sway there, if its faction can enter and has them in supply.
pub fn nightfall_due(s: &GameState, fought: &[bool]) -> Vec<(Loc, i32)> {
    let mut supply = s.supply.clone();
    let mut due = Vec::new();
    for l in 0..s.board.len() as Loc {
        if fought.get(l as usize).copied().unwrap_or(false) {
            continue;
        }
        let f = alignment_of(l) as Fac;
        let sway = s.board[l as usize].sway.iter().map(|e| e.1).sum::<i32>();
        let n = if s.options.grow_one { sway.min(1) } else { sway }.min(supply[f as usize]);
        if n <= 0 || !can_enter(s, l, f) {
            continue;
        }
        supply[f as usize] -= n;
        due.push((l, n));
    }
    due
}

fn end_round(s: &mut GameState) {
    s.phase = Phase::Play;
    if s.round >= s.options.rounds {
        end_game(s);
        return;
    }
    s.round += 1;
    deal(s);
}

/// The end of the game (G.5): the invaders or the island, the scores and the winners.
fn end_game(s: &mut GameState) {
    s.phase = Phase::Ended;
    let n = s.n();
    // Rounds as votes: the invaders need strictly more votes; a tie goes to the island (designer, 2026-11-01).
    let invaders = s.votes[0] > s.votes[1];
    if invaders {
        // TH1: the invaders win; most presence, then most locations controlled (FX1), else they win together (FX2).
        let mut ranked: Vec<(Fac, i32, usize)> = (0..5u8).map(|f| (f, presence_of(s, f), (0..s.board.len() as Loc).filter(|&l| controller_of(s, l) == Some(f)).count())).collect();
        ranked.sort_by(|x, y| y.1.cmp(&x.1).then(y.2.cmp(&x.2)));
        let top: Vec<Fac> = ranked.iter().filter(|x| x.1 == ranked[0].1 && x.2 == ranked[0].2).map(|x| x.0).collect();
        let scores: Vec<i32> = (0..n).map(|p| top.iter().map(|&f| s.players[p].standing[f as usize] - s.players[p].trophies[f as usize]).sum()).collect();
        let order: Vec<Fac> = ranked.iter().map(|x| x.0).collect();
        let tiebreak = |a: Pid, b: Pid| -> i32 {
            let (pa, pb) = (&s.players[a as usize], &s.players[b as usize]);
            let ta: i32 = top.iter().map(|&f| pa.trophies[f as usize]).sum();
            let tb: i32 = top.iter().map(|&f| pb.trophies[f as usize]).sum();
            if ta != tb {
                return ta - tb;
            }
            let aa = top.iter().any(|&f| f as usize == affinity_of(s, a));
            let ab = top.iter().any(|&f| f as usize == affinity_of(s, b));
            if aa != ab {
                return if aa { -1 } else { 1 };
            }
            for &f in order.iter().filter(|f| !top.contains(f)) {
                let sa = pa.standing[f as usize] - pa.trophies[f as usize];
                let sb = pb.standing[f as usize] - pb.trophies[f as usize];
                if sa != sb {
                    return sb - sa;
                }
            }
            0
        };
        let winners = rank_players(n, &scores, &tiebreak);
        let placings = placings(n, &scores, &winners, &tiebreak);
        let names = top.iter().map(|&f| fname(s, f)).collect::<Vec<_>>().join(" and ");
        let wn = winners.iter().map(|&p| s.seating[p as usize].clone()).collect::<Vec<_>>().join(", ");
        s.result = Some(GameResult { island: false, factions: top, players: winners, scores, placings });
        let why = format!("The invaders took {} of the rounds to the island's {}", s.votes[0], s.votes[1]);
        log_line(s, |_| format!("{why}: the invaders win. {names} take the island. Winner: {wn}."));
    } else {
        // TS2: the count of the colour held fewest of; ties go to the most trophies in total (WT2, D56).
        let scores: Vec<i32> = (0..n).map(|p| s.players[p].trophies.iter().copied().min().unwrap_or(0)).collect();
        let total = |p: Pid| s.players[p as usize].trophies.iter().sum::<i32>();
        let tiebreak = |a: Pid, b: Pid| -> i32 { total(b) - total(a) };
        let winners = rank_players(n, &scores, &tiebreak);
        let placings = placings(n, &scores, &winners, &tiebreak);
        let wn = winners.iter().map(|&p| s.seating[p as usize].clone()).collect::<Vec<_>>().join(", ");
        s.result = Some(GameResult { island: true, factions: vec![], players: winners, scores, placings });
        let why = format!("The island took {} of the rounds to the invaders' {}", s.votes[1], s.votes[0]);
        log_line(s, |_| format!("{why}: the island wins. Winner: {wn}."));
    }
}

fn ord(x: i32) -> std::cmp::Ordering {
    x.cmp(&0)
}

/// The best score wins; ties go to the tiebreak; players still tied share it.
fn rank_players(n: usize, scores: &[i32], tiebreak: &dyn Fn(Pid, Pid) -> i32) -> Vec<Pid> {
    let best = *scores.iter().max().unwrap();
    let mut tied: Vec<Pid> = (0..n as Pid).filter(|&p| scores[p as usize] == best).collect();
    tied.sort_by(|&a, &b| ord(tiebreak(a, b)));
    let first = tied[0];
    tied.into_iter().filter(|&p| tiebreak(p, first) == 0).collect()
}

/// Every seat in order, by the same score and tiebreaks as the winners (a measuring aid).
fn placings(n: usize, scores: &[i32], winners: &[Pid], tiebreak: &dyn Fn(Pid, Pid) -> i32) -> Vec<Pid> {
    let mut rest: Vec<Pid> = (0..n as Pid).filter(|p| !winners.contains(p)).collect();
    rest.sort_by(|&a, &b| ord(scores[b as usize] - scores[a as usize]).then(ord(tiebreak(a, b))));
    winners.iter().copied().chain(rest).collect()
}

/// Seats the current phase is waiting on.
pub fn waiting_on(s: &GameState) -> Vec<Pid> {
    match s.phase {
        Phase::Ended => vec![],
        Phase::Draft => (0..s.n() as Pid).filter(|&p| !s.players[p as usize].picked).collect(),
        Phase::Night => match (&s.earn, &s.night) {
            (Some(e), _) => vec![e.player],
            (None, Some(n)) => vec![n.player],
            (None, None) => vec![s.turn as Pid],
        },
        Phase::Play => vec![s.turn as Pid],
    }
}

/// Share the log between copies (a bot's imagined states don't need it).
pub fn drop_log(s: &mut GameState) {
    s.log = Vec::<Rc<RoundLog>>::new();
}
