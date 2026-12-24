# Monster of the Week: principles

The designer's goals, preferences and principles for this game, gathered from the whole design process into one place. CLAUDE.md imports this file, so it is in context for every decision. Every proposal, measurement and change is checked against it.

Everything here is the designer's own, said during the work. Each line cites where it was said (a design document section, a decision, or a date). It changes only when the designer states or changes a preference: add the new one here, with its source, in the session it's said. The design document's sections 1.2 to 1.4 point here; its 1.7 holds the working notes on how the game feels in play now.

## Goals

**Pillars** (1.2): what the game must be.

1. **Push and pull** between the players and the two major win conditions.
2. **Tough decisions** that spawn from a limited set of actions.
3. **Read the table.** Players constantly analyze other players' positions to understand how to advance their own.
4. **Simple mechanisms.**
5. **Few choices, huge consequences.** A thinky decision space built from very few possible decisions; each choice's consequences turn on what other players aim for and have invested in.

**Anti-goals** (1.3): what the game deliberately is not.

- **Not heavy or involved.** The game is light.
- **Not economy-focused.** An economic system is not the focus of play.

**Feel** (1.4)

- **A readable board state** is the main mechanism.
- **Never in control.** Players never feel in direct control of the island. As in monster-of-the-week shows, they launch gambits, hatch plans, set traps and conduct séances that make the invaders react.
- **Knife's edge.** The game balances on a knife's edge between its two endings: the island winning (players compete on trophies) and a faction winning (players compete on standing with it).
- **Ties are a tool:** for clearing factions and the sway around them off the board, and for stopping a player carrying an allied faction past the presence check.
- **Mostly open, with room for gambits:** just enough hidden to keep tension and let players deny each other.
- **Few enough pieces to read and handle.** Too many monsters on the map are hard to parse and fiddly to move around: 50 is a lot, though it may be workable; 100 is definitely too many (2026-12-23).
- **On the board, not in memory.** Wherever possible a rule is driven by a piece in the play space; persistent rules with no piece are hard to track.
- **Dynamic and active.** The board stays lively: things happen on it, and players have real options with their cards in every round (1.7, 2026-10-29).

## What a good game looks like

The game report (`scripts/measure.js`) measures each of these. Its targets are provisional, never decisions.

- **The island wins more than half the time** (1.4, 2026-10-07).
- **Every round matters.** Rounds build tension, and each helps decide the ending; one last round deciding everything would feel unsatisfying (RV1, 2026-10-31). Rounds as votes is the target ruleset for this (D51); rounds may be decided early, as long as every round stays competitive (2026-10-31). A last-round flip is welcome, but if it happens never or almost always, that's a worry. The ending must not be decided only in round 5, and no round-5 decider at all is bad too. Round 1 not being a contest is fine: the invaders have to win votes to have a shot at winning (3.14, 2026-11-05).
- **Stakes rise through the game.** Later rounds should have more riding on them than early ones; the designer finds this missing now (2026-12-23).
- **Games are close, and tied island scores are fine.** The island's score counts full sets, so one more set is a large step; ties at the top are expected, not a flaw (2026-12-23).
- **No runaway frontrunner.** A comeback is possible, even in round 5, and fortunes change.
- **Momentum is real and sticky.** In every round, momentum builds from start to end; the game never devolves into a back-and-forth take-that loop of moves made and undone by other players. The metrics carry an early-warning flag for it (2026-12-21). If rounds have no momentum, or can't be strategized effectively, the turns lose all meaning (2026-12-21). The concern is where monsters are moved, how often fights are made and then lessened, and how often an action's outcome is reset by another player; being outbid or competed with is different from being reset (2026-12-21). Watch the net change each round makes in where the fights concentrate, and how the board shifts round to round: rounds that all play out roughly the same way, or a round where little changes in where the action is, are warning signs (2026-12-21). Each location is measured for how alike its state at a round's end is to its state at the start, and each round's ending against the next round's, to see the game's arc; and how much all this varies between games (2026-12-21).
- **The invaders' ending is not a plain sway race:** not one sway bid for a single faction; players back different factions (3.15). It depends on someone taking the risk and pushing above the bar, so early backing paying less is intended (2026-11-05).
- **The table decides the ending.** A majority of the table should more or less always be able to ensure the ending it wants (2026-11-06).
- **Fights stay costly**; backing must not get easy, and doing your own thing away from the fights must not become too valuable (3.5, 2026-10-29).
- **Standing earned by holding quiet places is fine.** Sway parked at a quiet location that earns standing each night isn't the kind of "own thing away from the fights" to guard against (2026-12-21).
- **Fights pay trophies, the board pays standing** sounds like a good direction: standing from the board, chosen and limited by each player's own cubes, with the fight winner's sway all back to supply (2026-12-21; adopted as D55, 2026-12-22).
- **A hand gives real choices** (2026-11-07). The design feels sound; the cards are what need proving.

## Cards

- **Thematic above all.** Every card is incredibly thematic, feels very unique and fits its suit's theme; everything else serves that (3.7, 2026-10-05). Signatures are the most thematic and have the most interesting abilities in their suit (2026-10-15).
- **Written from the slayers' side,** never the monster's: something a slayer group would plausibly do that moves the monsters (3.7, principle 11).
- **Every card unique.** Each presence effect is its own way of moving, a gambit only its holder has (principle 13). Cards can't overlap: an effect like a gather appears once (2026-10-13).
- **A spread of power is good.** A weaker action is balanced in other ways: something special and slightly rule-breaking, more sway, or more flexibility (2026-10-07). Gut ranking, strongest first: alters a large, high-trophy fight; takes sway control of a contested region; moves tokens and places lots of sway; moves in ways that break the normal rules.
- **Fights are rarely made to disappear.** Being outbid at a location is the core struggle, not an undo. No mechanics that track what was done just to make undoing costlier: the answer is in the cards, by cutting or tightening the lazy, underdeveloped actions (2026-10-13).
- **Strong tropes with a puzzle for the player** (Invite Them In, Bait the Herd, The Big Chase, Plough Through were liked). No geometric movement: push chains, slides, leaps, shoves, swaps, straight lines, blasts (2026-10-17).
- **No "next door" targeting.** A card's reach isn't widened with "at or next to" style rules (2026-11-08, on Light of the Cross).
- **Card text is already a heavy load.** Prefer a global rule to more card text (GR5, 2026-10-29).
- **Watch the complexity of the cards as a whole.** Don't pile up edge cases in the rules to make a card stronger. Look to the core shared rules first, before changing cards again (2026-12-19).
- **A strike helps its player gather sway** at the location where it concentrates a fight (2026-12-19).
- **Moving a faction costs 1 sway with that faction, placed at the location it left,** more or less always: it's the requirement for making the move (2026-12-20). It also places 1 where they land, for strikes and shifts alike (2026-12-20).
- **Sway placement keeps feeding quiet places.** The growth that sway brings to quiet locations is liked, and an empty board is bad (2026-12-20).
- **Standing keeps growing through the game.** Players need more sway with the factions for agency: a continual source, not a one-time boost, and earned by what players do, never handed out automatically (2026-12-21).

## Tuning

- **One lever at a time, read against the baseline** (1.1, the process). Tests run the target ruleset: what we measure under is what the rulebook says (2026-11-08).
- **Cards are drafted in a row, then measured together:** several new cards are designed and built one after another, then the full suite runs once over them, not a measurement per card (2026-11-08). Until the cards are further along, those tests are small ones, not the full suite (2026-12-19).
- **Each preference is checked by more than one measure,** as long as each actually predicts the preference (2026-11-01).
- **Cards are judged as part of a hand's strategy,** and for what they're worth in later rounds, never one play at a time (2026-11-03).
- **The threshold is the last lever.** Keep the bar at 20 while testing. It only shifts the ending split, so moving it early hides what other changes do (2026-11-01).
- **Cards first, endings later.** While the cards are being worked on, a shift in who wins is noted, not fixed (2026-12-19).
- **Presence and the ending split are balanced together.** Raising presence pushes the split toward the invaders (1.7, 2026-10-29).
- **Bots are the instrument, not the target.** Bots play to win, as strongly and as naturally (human-like) as we can make them. Choose bot settings only by play quality, never toward the endings we hope to see; a strong, natural bot that shows bad dynamics is a finding about the game (2026-11-05). Marginally suboptimal, human choices are fine (2026-11-06). Bots may see hidden information in play-outs (2026-10-26).
- **Herding is fine for now.** When every seat converges on one ending, that's accepted; variety among players comes from the bots' dials (nerve, loyalty, sharpness), not from blurring how well they read the game (2026-12-21).
- **Remove weak bots** as soon as they measure clearly worse; a weak bot skews every card measurement (2026-10-09).
- **Data quality over speed**, so bots search as deep as helps. The limit is a live game against bots in the browser getting too slow to play (2026-11-05). No numbers taken from past tests are hard-coded into bot maths where the game itself can supply them.

## Player-facing words

- **Sway** for a player's standing with a faction and for what they place on locations. Call the piece a **cube** only when explaining the physical piece; never "coloured squares" (D18, 2026-10-10).
- Presence is "monsters on the island". Slayers hatch gambits (bait, traps, plans) hoping monsters react; sway is never command, nor a faction's liking (2026-10-10).

## The table (prototype)

Prototype choices are for testing only, never rules (2026-10-03). Within them:

- Printed art is pixel art, from the palette only, scaled by whole numbers. Physical things are UI. Tokens and cubes are CSS pieces (F.17).
- UI uses no pixel assets unless the designer asks: plain CSS from the palette, clean solid borders, pixel-font headers in all caps. Hover and target states never draw outside the art's footprint and never change hex borders; only the light changes (2026-10-06).
- On phones a regular game never scrolls the page by itself; prompts name where the next click is (2026-10-31).
- Cards: the icon appears once, in the topline; target rows have clear dividers and look clickable; colour blocks are full bleed; every card carries thematic text at the bottom (2026-10-30).
- The table's presentation (tooltips, panels, prompt wording) is Claude's call: decide, build, mention it. Rules, cards and the game's feel are the designer's (2026-10-29).
- The tutorial teaches the goals and the ways to win early, before the rules that serve them; without them the rest makes no sense (2026-10-10, again 2026-12-20). A super tight outline of the core loop, sway through fights and nightfall to points, comes before any specific rule (2026-12-20).
- The tutorial is clean and concise, uses as many visual aids and real game assets as it can, and holds to teaching targets drawn from research on teaching board games and teaching in general (2026-12-20; the targets are in the design document, F.18). What's cut from the front is fleshed out in the first round (2026-12-20).
- **No questions in the tutorial:** it shows and tells, and never quizzes the learner (2026-12-20). The loop's focused step has its own moving visual aid, swapped for the next step's when moving on (2026-12-20).
- Winning is taught inside the five-step loop screen, not on screens of its own before it; refine that screen rather than add others (2026-12-20).
- After every click on a card, the next step is obvious: what to click next is strongly highlighted and on screen, so a click never looks as if it had no effect (2026-12-20).
- Teaching sway shows where it comes from and where it goes: card to faction row, faction row to the board (2026-12-20).
- Cards are taught as the only way to act, and their two ways (spend for sway with a faction, or play the action on the board) are laid out apart (2026-12-20).
- In the tutorial's round, Next on a step that waits for the learner plays the suggested move and moves on (2026-12-20).
- The tutorial speaks with one voice, its narration: no second system beside it, such as a hint panel (2026-12-20).
- In the tutorial's round, the intended action is focused the tutorial's own way, apart from hints: its marks and the dimming spotlight cut out around them (2026-12-20).
- When a card has several actions and a hint or the tutorial points at one, that exact action is focused from the start, never the card first and its action after (2026-12-20).
- When the tutorial's turn names a card, that card stands up in the hand, visible and focused, never left hidden in the fan (2026-12-20).
- Hovering the hand while choosing an action fans every card into view, slightly overlapping like a real hand, the hovered card fully visible (2026-12-20).
- The tutorial guides only while it narrates: no focus marks once the learner plays on (2026-12-20).
- In the draft, never more cards ticked than the pass keeps: ticking another when full swaps it in, with no unticking first (2026-12-20).
- Once a card's action is chosen and the next click is on the board or a faction row, the hand gets out of the board's way, and which card is in play still shows (2026-12-20).
- What a card can do with your sway is shown glanceably, in the game's pieces and marks, not in sentences, and kept off the card (2026-12-20).
