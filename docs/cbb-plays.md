# College basketball: the day's best plays

**Question.** Which of the day's games fall into categories that have actually won, by the audit numbers?

**Answer.** The plays that win are the ones taken **before the line moves**.
- Four Factors is **not** more accurate than DraftKings' opening spread. With the 59 opening spreads that contradict their own moneyline left out (a feed error, below), v6 misses the final by 9.061 points and the open by 9.031 (5,680 games, 2025-26 and 2026-27 to Dec 7); the close is better still, at 8.968. An earlier version of this page said v6 beat the open (9.065 vs 9.088): the bad openers made that comparison.
- Where v4 and the open disagree by a lot, the line usually moves toward v4 by the close.
- v4's side wins against the opening number, but only about half the time against the closing number.

So the engine lists the games where v4 sits far from the line on offer. It shows how far the line has already moved, and each tier's record.

**Data.** Cached ESPN data (scripts/cbb-4f-backfill.ts's cache); nothing was downloaded.
- 5,725 games with DraftKings' opening and closing lines: 2025-26, and 2026-27 through Dec 6.
- **Corrected 2026-12-09: opening spreads that contradict their own moneyline are left out** (`lineIntegrity.ts`, `docs/cbb-market-audit.md` data quality). In 59 games the opening spread favors one team while the opening moneyline, posted with it, favors the other, and flipping the spread's sign fits the moneyline's margin (11.4 × Φ⁻¹ of the no-vig chance) by 2+ points better. The moneyline agrees with the close, so the spread had the teams swapped. Those spreads are excluded, never flipped; their totals stay in, and the cached data is left as it came. 71 more disagree only near a pick'em, where a spread and a moneyline quoted moments apart can straddle zero; they are kept and flagged as possible timing mismatches. `--raw` reproduces the records shipped before.
- ESPN's game summaries carry the open (`pickcenter[0].pointSpread.*.open`). Its free scoreboard carries the open and the current line for upcoming games, the evening before.
- v4 is rebuilt from the games before each day only, with last season's ratings as the prior.

## The backtest

`scripts/cbb-plays-backtest.py` (rows from `scripts/cbb-transfer-study.ts`). Each game takes the first tier it fits, judged against the opening line, so the tiers don't overlap.

v6 since 2026-12-09: spreads re-run with 3-point luck (`THREE_LUCK`, docs/cbb-sos-metrics-study.md), through Dec 7 (the table below). v5's spread rows over the same games were 51–13, 77–48 and 231–169; v4's 48–11, 78–54 and 237–181. Rows now come from `scripts/cbb-sos-study.ts`, whose margin is the shipped read's own. Totals are unchanged.

| Tier | At the open | ROI at −110 | At the close | Line moved toward the model | 2025-26 | 2026-27 |
|---|---|---|---|---|---|---|
| Neutral site, spread 6+ off | 18–10 (64%) | +23% | 16–12 (57%) | 22 of 23 | 12–8 | 6–2 |
| Spread 6+ off (not neutral) | 84–49 (63%) | +21% | 66–67 (50%) | 101 of 117 | 36–23 | 48–26 |
| Spread 4–6 off | 268–177 (60%) | +15% | 250–195 (56%) | 243 of 338 | 176–119 | 92–58 |
| Total 6+ off | 147–111 (57%) | +9% | 127–131 (49%) | 190 of 231 | 100–80 | 47–31 |

A −110 bet needs 52.4%. Before the contradicted openers came out these read 50–14, 89–49 and 274–180.

**What it says**
- **Every tier won at the open in both seasons and gave most of it back by the close.** The edge is in the timing, not in beating the final number.
- **The neutral-site 6+ tier is not an "80%" category.** It read 50–14 (78%) only because 36 of its 64 games had a contradicted opening spread. Without them it is 18–10 (64%; 95% range 46–79) on 28 games: too few to say it beats the ordinary 6+ tier. It was also found by sorting the games into groups (neutral site, favorite or underdog, conference, line size, and so on). The tier stays in its place (the structure is unchanged), but its record no longer supports a Strong grade.
- **What the line does is the steadier signal.** Where v4 sits 6+ off the open, the line moves toward it 86–96% of the time.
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

**The ⓘ details** (2026-12-09, `Info.tsx`): every row shows the at-a-glance read (the pick, the tier's win rate or the confidence score, our number and the gap) and folds the rest behind a circled i. Tap anywhere on the row to open it: the matchup, the line's move since the open and the tier's record on the best plays; the full why (each part of the projection in points) on every game. The section intros, the tier tables and each game's first-half leans fold the same way. It is native `<details>`, so it needs no JavaScript and nothing is fetched on tap.

**Below: every game** (`CbbLeans.tsx`, `src/lib/cbb/leans.ts`), highest confidence first. Each game gets:
- **The lean:** the side v4 takes against the line on offer, on the spread and on the total, with our number and the gap.
- **A confidence score:** how often v4's side covered the opening line at the same gap over the last two seasons (`CONFIDENCE`, from `scripts/cbb-plays-backtest.py`). Neutral-site games have their own bins from 4 points up. The record sits beside the score, and labels are:
  - Strong: 65%+
  - Solid: 57%+
  - Lean: 53%+
  - Coin flip: below that; −110 needs 52.4%
  - **Small sample** (2026-12-09): a bin with under 50 graded games gets no grade, whatever its rate (`MIN_CONFIDENCE_SAMPLE`). Strong also needs the 95% range's low end at 57 or more, else it shows as Solid. Today that takes the grade off the neutral 6+ bins only (full game 18–10, first half 16–12).

| Gap (spread) | Cover rate at the open | Gap (total) | Cover rate at the open |
|---|---|---|---|
| 6+, neutral site | 18–10 (64%), small sample | 6+ | 147–111 (57%) |
| 4–6, neutral site | 60–25 (71%) | 4–6 | 388–323 (55%) |
| 6+ | 84–49 (63%) | 2–4 | 987–855 (54%) |
| 4–6 | 208–152 (58%) | 0–2 | 1,458–1,457 (50%) |
| 3–4 | 291–257 (53%) | | |
| 2–3 | 579–459 (56%) | | |
| 1–2 | 808–766 (51%) | | |
| 0–1 | 958–956 (50%) | | |

Spread bins are v6's (2026-12-09), through Dec 7, without the contradicted opening spreads. Before: neutral 6+ 50–14, neutral 4–6 66–28, 6+ 89–49, 3–4 291–259, 2–3 581–461, 0–1 960–957. Neutral 4–6 held its rate on the audit's split (69% on 2025-26, 71% on 2026-27), so it keeps Strong.

**The range beside the score** (2026-12-08): each score shows its 95% range (Wilson), e.g. 55 (52–58). That's how exactly the bin's record pins down the true rate: the 2–3 point spread bin, with 1,038 games, is 53–59, and the neutral 6+ bin, with 28, is 46–79. The ranges narrow as the backtest adds games.

**A finer score was tested and not used** (2026-12-08). A smooth curve (a logistic fit on the gap, plus a neutral-site slope for spreads) gives every game its own number, and it beat the bins in both directions (fit on one season, tested on the other). The gain was within noise, though: spreads +0.0011 and +0.0017 log loss, with 95% ranges crossing zero. Adding early season, line size, conference and favorite made one season much worse than the bins. So the bins stay. Recheck the curve as 2026-27 adds games.

- **Why, in points:** the read's own arithmetic, so the reasons are what the model actually did.
  - **Spread:** the projected margin is efficiency + home court + the four factors' fitted corrections + last season's prior + the conference scale + 3-point luck (v6). With the line counted as one more part, the parts add up to the gap.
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
| Neutral site, spread 6+ off | 16–12 (57%) | 14–14 (50%) | 11–9 | 5–3 | yes (small sample) |
| Spread 6+ off (not neutral) | 78–55 (59%) | 71–62 (53%) | 35–24 | 43–31 | yes, from v6 |
| Spread 4–6 off | 242–203 (54%) | 234–211 (53%) | 154–141 | 88–62 | no |
| Total 6+ off | 153–105 (59%) | 141–117 (55%) | 112–68 | 41–37 | yes |
| Total 4–6 off | 377–329 (53%) | | | | no |

**What it says**
- **Three first-half tiers:** spreads 6+ off at neutral sites and elsewhere, and totals 6+ off (`H1_PLAY_TIERS` in `src/lib/cbb/h1.ts`). Without the contradicted openers (2026-12-09) the neutral 6+ tier fell from 44–20 to 16–12: 28 games, no better than the ordinary 6+ tier. It keeps its place; its record says how little it shows.
- **v6's 3-point luck carries into the first half,** since the first-half number is the full game × the share. First-half spreads 4+ off the open went 374–282 (57.0%), against v5's 327–262 (55.5%) on the same games. The non-neutral 6+ band now holds in both seasons (58.7% each), so it became a tier. The neutral 6+ tier gave back two games (46–18 → 44–20).
- **First-half spreads away from neutral sites under 6 points are still about a coin flip** (2–6: 1,040–906, with no order to it by distance), so those bins are pooled.
- **The first-half total held up better at the close than the full-game total** (55% vs 49%), but it was much stronger last season (62%) than this one so far (53%).

**First-half confidence** (`H1_CONFIDENCE`): the first-half score's cover rate against the proxy from the open, by the full-game gap.

| Gap (spread) | Cover rate | Gap (total) | Cover rate |
|---|---|---|---|
| 6+, neutral site | 16–12 (57%), small sample | 6+ | 153–105 (59%) |
| 4–6, neutral site | 47–38 (55%) | 4–6 | 378–333 (53%) |
| 6+, other | 78–55 (59%) | 2–4 | 978–864 (53%) |
| 2–6, other | 1,040–906 (53%) | 0–2 | 1,451–1,464 (50%) |
| 0–2 | 1,749–1,739 (50%) | | |

First-half rows are v6's (2026-12-09), through Dec 7. On v5 the non-neutral 6+ first-half spread went 56% with coin-flip neighbors (4–6: 161–154), so it stayed out. On v6 it went 58.7% in each season and its 4–6 neighbor 54%, so it is a tier now.

**On the Best plays tab**
- **Best 1st-half plays** (`CbbH1Plays.tsx`), under the full-game plays: the pick at the proxy line, ours, the gap, and the tiers' records.
- **Every game** also gets a first-half spread and total lean: the full-game lean's side, its numbers and reasons × the share, with first-half confidence and a note that the line is a proxy.
- **Live record:** each frozen read's first-half play, graded on the stored first-half score against the proxy from the frozen line and from the close (`gradeH1Plays`, in `getCbbPlaysRecord`).

**Caveats**
- **A proxy isn't a book's line.** Books set first halves on their own (rounded, shaded, and usually a little different from a straight share), so real first-half prices can take some of this back. Check the actual number before betting.
- The proxy rates aren't comparable to the full-game ones for the same reason.
- To grade against real first-half lines, a first-half odds feed is needed. That's a paid plan, so it's left for later.
