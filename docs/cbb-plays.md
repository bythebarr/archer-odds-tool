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

| Tier | At the open | ROI at −110 | At the close | Line moved toward v4 | 2025-26 | 2026-27 |
|---|---|---|---|---|---|---|
| Neutral site, spread 6+ off | 48–11 (81%) | +55% | 34–25 (58%) | 52 of 53 | 28–8 | 20–3 |
| Spread 6+ off (not neutral) | 78–54 (59%) | +13% | 64–68 (48%) | 82 of 111 | 33–21 | 45–33 |
| Spread 4–6 off | 237–181 (57%) | +8% | 220–198 (53%) | 243 of 317 | 155–113 | 82–68 |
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
  - the gap;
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
| 6+, neutral site | 48–11 (81%) | 6+ | 147–111 (57%) |
| 4–6, neutral site | 56–31 (64%) | 4–6 | 387–319 (55%) |
| 6+ | 78–54 (59%) | 2–4 | 986–853 (54%) |
| 4–6 | 181–150 (55%) | 0–2 | 1,455–1,454 (50%) |
| 3–4 | 280–235 (54%) | | |
| 2–3 | 568–479 (54%) | | |
| 1–2 | 816–763 (52%) | | |
| 0–1 | 1,009–966 (51%) | | |

- **Why, in points:** the read's own arithmetic, so the reasons are what the model actually did.
  - **Spread:** the projected margin is efficiency + home court + the four factors' fitted corrections + last season's prior + the conference scale. With the line counted as one more part, the parts add up to the gap.
  - Each part is listed for or against the lean, with its points, and each factor shows both ends of the matchup.
  - **Total:** efficiency and pace against the line, 3-point luck, the shooting trim, and last season.
  - **Notes:** how many of the eight four-factor matchups the lean side wins, and the line's move since it opened.
- **What isn't scored:** winning more of the four-factor matchups, or the weighted factor edge.
  - At the same gap, neither added consistently. At 2–4 points, the lean side covered 51.0% when the weighted edge backed it and 56.8% when it didn't.
  - So they are shown as context, not counted in the score.
  - To recheck, the transfer study's rows now carry each game's battles.
