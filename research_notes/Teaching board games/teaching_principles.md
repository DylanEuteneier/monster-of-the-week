# Teaching a board game: evidence and targets

Researched 2026-12-20 for the tutorial (design document, F.18). Reference reading, not decisions. *Read* means the source itself was read; *summary* means only a search summary or abstract.

## What the evidence says

**People learn by doing, near the moment they need it**
- Andersen et al. 2012, 45,000+ players of three games (*read*): tutorials only mattered in the most complex one. There, instructions given when needed beat an up-front manual (16% more play time, 40% more progress). https://grail.cs.washington.edu/projects/game-abtesting/chi2012/chi2012.pdf
- Active learning, 225 studies (*summary*): 21.8% fail against 33.8% under lectures. https://pmc.ncbi.nlm.nih.gov/articles/PMC4060654/
- Carroll's minimal manual (*summary*): start on a real task at once, cut the text, help people recover from mistakes. https://www.instructionaldesign.org/theories/minimalism/
- George Fan, Plants vs. Zombies (*read*; a designer's advice): do rather than read, spread teaching out, about eight words at a time, teach with visuals. https://www.gamedeveloper.com/design/gdc-2012-10-tutorial-tips-from-i-plants-vs-zombies-i-creator-george-fan

**Show, then let them try, then step back**
- Worked examples, with help faded out, suit beginners (*read*). https://openlearning.mit.edu/mit-faculty/research-based-learning-findings/worked-and-faded-examples
- Rosenshine (*summary*): small steps, practice after each, check understanding. https://www.nepc.colorado.edu/sites/default/files/publications/Summary-09.Rosenshine.pdf
- Being tested beats rereading: 61% against 40% recalled after a week (*summary*). https://source.washu.edu/2006/03/repeated-testtaking-better-for-retention-than-repeated-studying/

**Pictures with words, in small pieces**
- Mayer's multimedia principles (*summary*): words beside their picture, short segments, key parts named first, attention signalled. https://pmc.ncbi.nlm.nih.gov/articles/PMC7940870

**At the table and in rulebooks** (advice, not studies)
- Goal first, a short theme, one ordinary turn shown with real pieces, a practice round, exceptions when they come up. https://donteatthemeeples.substack.com/p/nine-tips-for-teaching-board-games (*read*), https://boxkinggaming.com/blogs/news/how-to-teach-any-board-game-in-five-minutes-step-by-step-guide (*summary*)
- One name per thing, explained in the order needed, with examples and pictures. https://stonemaiergames.com/what-makes-a-great-rulebook/ (*summary*)

**Where it's thin or mixed**
- A Dark Souls board game study (16 people, *read*) found no significant difference between a guided tutorial and an assistant that answers questions; players preferred clear steps and wanted more pictures. https://public-pages-files-2025.frontiersin.org/journals/computer-science/articles/10.3389/fcomp.2025.1714046/pdf
- Outlining the whole before the parts has a modest, contested effect; ours is the designer's call. https://blog.tcea.org/tag/hattie/
- None of this tests our tutorial. Only watching new players will.

## The targets

Drawn from the above by Claude at the designer's request. The word, screen and question limits are our own working numbers, not from a study.

| # | Target | Before | After |
|---|---|---|---|
| 1 | The goal comes first, then the whole loop, then the parts | yes | yes |
| 2 | Something to answer by the 4th screen | none before round 1 | 4th |
| 3 | At most 20 screens before the first real move | about 41 | 20 |
| 4 | Each core rule is tried, with the reason given for either answer | 0 questions | 7 |
| 5 | At most 35 words a screen, and 25 in an answer's reason | up to 108 | 35 or fewer |
| 6 | Real pieces on every screen | 4 screens without | all |
| 7 | Exceptions are told when they first happen, one a fight, and listed once in the fine print | up front | in round 1 |
| 8 | Fits a 375 px phone with no sideways scroll | yes | yes |

`test/tutorial.test.js` checks 2 to 6 for the lessons before round 1.
