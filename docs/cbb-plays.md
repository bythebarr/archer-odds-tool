# College basketball: the day's best plays

**Question.** Which of the day's games fall into categories that have actually won, by the audit numbers?

**Answer.** The plays that win are the ones taken **before the line moves**.
- Four Factors v4 is about as accurate as DraftKings' **opening** line: it misses by 9.10 points, against the open's 9.09.
- Where v4 and the open disagree by a lot, the line usually moves toward v4 by the close.
- v4's side wins against the opening number, but only about half the time against the closing number.

So the engine lists the games where v4 sits far from the line on offer. It shows how far the line has already moved, and each tier's record.

**Data.** Cached ESPN data (scripts/cbb-4f-backfill.ts's cache); nothing was downloaded.
- 5,725 games with DraftKings' opening and closing lines: 2025-26, and 2026-27 through Dec 6.
- ESPN's game summaries carry the open (`pickcenter[0].pointSpread.*.open`). Its free scoreboard carries the open and the current line for upcoming games, the evening before.
- v4 is rebuilt from the games before each day only, with last season's ratings as the prior.

## The backtest

`scripts/cbb-plays-backtest.py` (rows from `scripts/cbb-transfer-study.ts`). Each game takes the first tier it fits, judged against the opening line, so the tiers don't overlap.

v5 since 2026-12-08: spreads re-run with the spread prior inside the ratings and the non-conference ×1.18 on projected blowouts only (the table below; v4's spread rows were 48–11, 78–54 and 237–181). Totals are unchanged.

| Tier | At the open | ROI at −110 | At the close | Line moved toward the model | 2025-26 | 2026-27 |
|---|---|---|---|---|---|---|
| Neutral site, spread 6+ off | 51–13 (80%) | +52% | 35–29 (55%) | 57 of 59 | 30–10 | 21–3 |
| Spread 6+ off (not neutral) | 76–47 (62%) | +18% | 61–62 (50%) | 89 of 105 | 36–24 | 40–23 |
| Spread 4–6 off | 229–169 (58%) | +10% | 214–184 (54%) | 211 of 297 | 145–107 | 84–62 |
| Total 6+ off | 147–111 (57%) | +9% | 127–131 (49%) | 190 of 231 | 100–80 | 47–31 |

A −110 bet needs 52.4%.

**What it says**
- **Every tier won at the open in both seasons and gave most of it back by the close.** The edge is in the timing, not in beating the final number.
- **The neutral-site tier is the "80%" category, but treat it with care.**
  - It is the smallest tier (59 games).
  - It was found by sorting the games into groups (neutral site, favorite or underdog, conference, line size, and so on). Some of its rate is luck from that sorting.
  - It held in both seasons separately: 78% and 87%.
  - The likely reason: books shade early-season tournament lines, and v4 has no home court to get wrong there.
- **What the line does is the steadier 80%.** Where v4 sits 6+ off the open, the line moves toward it 82–98% of the time.
- **Other tiers were tested and not used:**
  - Favorite or underdog side, and away or home: these flipped between seasons.
  - Totals at neutral sites: 37% in 2025-26.
- **Caveats on the backtest:**
  - 2025-26 is partly in sample: v4's conference scale was fit on it. 2026-27 is not.
  - DraftKings' opening lines in college basketball take small limits, and many open the evening before.

## The engine

`src/lib/cbb/plays.ts` (pure), `getCbbPlays` and `getCbbPlaysRecord` in `fourFactorsBoard.ts`, shown at the top of `/cbb` (`CbbPlays.tsx`).

- **Each game not yet started gets:**
  - its v4 read (the frozen one once a run has frozen it, else computed from the latest ratings);
  - ESPN's current DraftKings line, else the lines on file;
  - ESPN's opening line.
- **Tiers are judged on the line on offer now.** If the line has already moved toward v4, the gap shrinks and the play can drop a tier or out of the list.
- **Each play shows:**
  - the pick (side and number) and ours on the same scale;
  - the gap, in points and as a share of the line (`gapLabel`: 9 off a 27-point spread is 33%, 2 off a 4-point spread is 50%; none for a pick'em). The share is context only: tiers and confidence follow the points, which is what the backtest's win rates track. Leans and first-half plays show it too;
  - the open, and how far the line has moved toward or against the play.
- **A game gets at most one spread play and one total play.**
- **Caching:** the list is built at most every 15 minutes per day, and the record once an hour.
- **Live record:**
  - The daily freeze now also stores ESPN's opening line in each read's market snapshot.
  - Every frozen v4 read is judged at the line it was frozen at, and at the close.
  - It counts how often the line moved toward the play after the freeze.
  - It starts with v4's first freeze (2026-12-08).

## What's next

- **Take the line as early as possible.** Plays post as soon as ESPN lists a line, the evening before. The live record will run below the backtest's opening-line numbers by however much the line has moved before the freeze.
- **Watch the live record by tier**, and the share of plays frozen the evening before.

## The evening-before freeze (2026-12-08)

**Why.** The edge is at the opening line, and the 10:37 am freeze came after the line had already moved. The daily workflow (`.github/workflows/cbb-daily.yml`) now also runs at **11:37 pm ET** (`npm run cbb:daily -- --evening`, `runCbbEvening` in `daily.ts`).

**What the evening run does**
1. Stores the box scores of every game final by then, so tomorrow's ratings include tonight's games, except the few still going.
2. Freezes the v4 read of each of tomorrow's games that has a spread posted: the free poll's stored line, else ESPN's current DraftKings line.
   - Games with no line yet are left for the 10:37 am run, which freezes everything that's left as before.
   - A frozen read is never redone, so each game keeps the earliest read that had a line.

**Details**
- The day is read 6 hours ahead, so a run that GitHub starts after midnight still freezes the right day.
- Each run records whether it was "evening" or "morning".
- The poll log is `cbb-evening`.

**Cost.** Ratings in the evening miss the day's late games. Replayed with ratings that leave out the whole previous day (`CBB_RATINGS_LAG=1` in `scripts/cbb-transfer-study.ts`), which is harsher than the evening run:

| At the opening line | Ratings through the day before | Leaving out the day before too |
|---|---|---|
| v4 spread miss | 9.100 | 9.107 |
| Neutral site, 6+ | 48–11 (81.4%) | 50–12 (80.6%) |
| Spread 6+ | 78–54 (59.1%) | 75–55 (57.7%) |
| Spread 4–6 | 237–181 (56.7%) | 231–182 (55.9%) |
| Total 6+ | 147–111 (57.0%) | 156–115 (57.6%) |

- At worst, the staler ratings cost about a point of cover rate.
- That's small next to the move the earlier freeze gets ahead of: at the close, the same plays win only about half.

## The Best plays tab, and every game's lean

`/cbb?view=plays`, its own tab next to Full game, 1st half and Matchup composite.

**At the top: the best plays and the tiers' records** (`CbbPlays.tsx`), as above.

**Below: every game** (`CbbLeans.tsx`, `src/lib/cbb/leans.ts`), highest confidence first. Each game gets:
- **The lean:** the side v4 takes against the line on offer, on the spread and on the total, with our number and the gap.
- **A confidence score:** how often v4's side covered the opening line at the same gap over the last two seasons (`CONFIDENCE`, from `scripts/cbb-plays-backtest.py`). Neutral-site games have their own bins from 4 points up. The record sits beside the score, and labels are:
  - Strong: 65%+
  - Solid: 57%+
  - Lean: 53%+
  - Coin flip: below that; −110 needs 52.4%

| Gap (spread) | Cover rate at the open | Gap (total) | Cover rate at the open |
|---|---|---|---|
| 6+, neutral site | 51–13 (80%) | 6+ | 147–111 (57%) |
| 4–6, neutral site | 59–24 (71%) | 4–6 | 387–319 (55%) |
| 6+ | 76–47 (62%) | 2–4 | 986–853 (54%) |
| 4–6 | 170–145 (54%) | 0–2 | 1,455–1,454 (50%) |
| 3–4 | 303–234 (56%) | | |
| 2–3 | 547–460 (54%) | | |
| 1–2 | 832–784 (51%) | | |
| 0–1 | 993–987 (50%) | | |

Spread bins are v5's (2026-12-08).

**The range beside the score** (2026-12-08): each score shows its 95% range (Wilson), e.g. 55 (52–58). That's how exactly the bin's record pins down the true rate: the 2–3 point spread bin, with 1,007 games, is 51–57, and the neutral 6+ bin, with 64, is 68–88. The ranges narrow as the backtest adds games.

**A finer score was tested and not used** (2026-12-08). A smooth curve (a logistic fit on the gap, plus a neutral-site slope for spreads) gives every game its own number, and it beat the bins in both directions (fit on one season, tested on the other). The gain was within noise, though: spreads +0.0011 and +0.0017 log loss, with 95% ranges crossing zero. Adding early season, line size, conference and favorite made one season much worse than the bins. So the bins stay. Recheck the curve as 2026-27 adds games.

- **Why, in points:** the read's own arithmetic, so the reasons are what the model actually did.
  - **Spread:** the projected margin is efficiency + home court + the four factors' fitted corrections + last season's prior + the conference scale. With the line counted as one more part, the parts add up to the gap.
  - Each part is listed for or against the lean, with its points, and each factor shows both ends of the matchup.
  - **Total:** efficiency and pace against the line, 3-point luck, the shooting trim, and last season.
  - **Notes:** how many of the eight four-factor matchups the lean side wins, and the line's move since it opened.
- **What isn't scored:** winning more of the four-factor matchups, or the weighted factor edge.
  - At the same gap, neither added consistently. At 2–4 points, the lean side covered 51.0% when the weighted edge backed it and 56.8% when it didn't.
  - So they are shown as context, not counted in the score.
  - To recheck, the transfer study's rows now carry each game's battles.

## First-half plays, against a proxy line (2026-12-08)

**No real first-half lines.** No free feed we read posts them for college basketball. ESPN's odds API carries DraftKings' full game only, and its prop-bet endpoint returns nothing. So the first half is judged against a **proxy**:
- the full-game line × the share Division I teams score in the first half: **53.5% of the margin, 46.8% of the total** (`FIRST_HALF_MARGIN_SHARE` / `FIRST_HALF_TOTAL_SHARE` in `audit.ts`);
- our first-half number is v4's full-game number × the same share, so the first-half gap is the full-game gap × the share. Tiers and bins are keyed on the full-game gap.

**The backtest** (`scripts/cbb-plays-backtest.py`, first-half section): the same 2025-26 and 2026-27 games, graded on the **first-half score** against the proxy built from DraftKings' opening line, and from the close.

| Tier | At the open (proxy) | At the close (proxy) | 2025-26 | 2026-27 | Used |
|---|---|---|---|---|---|
| Neutral site, spread 6+ off | 46–18 (72%) | 36–28 (56%) | 27–13 | 19–5 | yes |
| Spread 6+ off (not neutral) | 69–54 (56%) | 62–61 (50%) | 35–25 | 34–29 | no |
| Spread 4–6 off | 209–189 (53%) | | | | no |
| Total 6+ off | 153–105 (59%) | 141–117 (55%) | 112–68 | 41–37 | yes |
| Total 4–6 off | 377–329 (53%) | | | | no |

**What it says**
- **Two first-half tiers:** neutral-site spreads 6+ off, and totals 6+ off (`H1_PLAY_TIERS` in `src/lib/cbb/h1.ts`).
- **First-half spreads away from neutral sites are about a coin flip** (50–57%, with no order to it by distance), so they get no tier and their confidence bins are pooled.
- **The first-half total held up better at the close than the full-game total** (55% vs 49%), but it was much stronger last season (62%) than this one so far (53%).

**First-half confidence** (`H1_CONFIDENCE`): the first-half score's cover rate against the proxy from the open, by the full-game gap.

| Gap (spread) | Cover rate | Gap (total) | Cover rate |
|---|---|---|---|
| 6+, neutral site | 46–18 (72%) | 6+ | 153–105 (59%) |
| 4–6, neutral site | 48–35 (58%) | 4–6 | 377–329 (53%) |
| 2+, other | 1,043–939 (53%) | 2–4 | 977–862 (53%) |
| 0–2 | 1,809–1,787 (50%) | 0–2 | 1,448–1,461 (50%) |

First-half spread rows are v5's (2026-12-08). On v5 the non-neutral 6+ first-half spread went 56%, but its neighbors are coin flips (4–6: 161–154), so it stays out: a tier is added only when its distance band holds up as a whole.

**On the Best plays tab**
- **Best 1st-half plays** (`CbbH1Plays.tsx`), under the full-game plays: the pick at the proxy line, ours, the gap, and the tiers' records.
- **Every game** also gets a first-half spread and total lean: the full-game lean's side, its numbers and reasons × the share, with first-half confidence and a note that the line is a proxy.
- **Live record:** each frozen read's first-half play, graded on the stored first-half score against the proxy from the frozen line and from the close (`gradeH1Plays`, in `getCbbPlaysRecord`).

**Caveats**
- **A proxy isn't a book's line.** Books set first halves on their own (rounded, shaded, and usually a little different from a straight share), so real first-half prices can take some of this back. Check the actual number before betting.
- The proxy rates aren't comparable to the full-game ones for the same reason.
- To grade against real first-half lines, a first-half odds feed is needed. That's a paid plan, so it's left for later.
