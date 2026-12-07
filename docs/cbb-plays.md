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
  - its v4 read (the frozen one after the 10:37 ET run, else computed from the latest ratings);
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
  - Every v4 read frozen at 10:37 ET is judged at the line it was frozen at, and at the close.
  - It counts how often the line moved toward the play after the freeze.
  - It starts with v4's first freeze (2026-12-08).

## What's next

- **Take the line as early as possible.** Plays post as soon as ESPN lists a line, the evening before. The 10:37 ET freeze is later than the open, so the live record will run below the backtest's opening-line numbers, by however much the line has moved by then.
- **Watch the live record by tier.** If the 10:37 lines have already moved most of the way, an earlier freeze (the evening before) is the fix.
