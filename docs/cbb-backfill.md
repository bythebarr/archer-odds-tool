# CBB matchup composite: season backfill (Nov 3 – Dec 6, 2026)

**Status:** retrospective, and **not** the forward record. Produced by `scripts/cbb-backfill.ts`, with the results in `src/lib/cbb/backfill.json`, shown on `/cbb` → Matchup composite.

## How it was run

- **Stats.** For each day D, TeamRankings' stat pages as of D (`?date=D`, which holds games through D − 1), so there's no lookahead. This was checked on Florida's Dec 1 game.
- **Games.** ESPN's Division I scoreboard supplied finals, half scores and neutral sites.
- **Lines.** Each game's DraftKings closing spread and total, from ESPN's game summary.
- **Reads.** Every category read was computed exactly as the daily job does (`readsForGame`) and graded with `gradeLean`:
  - ATS against the closing spread;
  - totals against the closing total;
  - the first-half margin against half the closing spread;
  - the first-half total isn't graded.
- **Two ways it differs from the live job:**
  - The lean is set against the **closing** line; the live job uses the morning line.
  - The thresholds were chosen on 2026-12-04, with this season's slates in view.

**Coverage:**

| Days | Finals | Both teams mapped to TeamRankings | With a closing line | Skipped |
|---|---|---|---|---|
| 34 | 1,809 | 1,486 | 1,485 | 323 (a non-Division I opponent, mostly November buy games) |

Re-run 2026-12-07 after fixing how TeamRankings' empty home/road splits were read (`docs/cbb-audit.md`). Before the fix, a team with no games at a venue averaged 0 there. Side categories now read about 100 more games, because those teams no longer drop out. The records moved by a point or two, and no conclusion changed.

## Results

Hit rate against the closing line with a Wilson 95% range. ROI is at the closing price. "Called" means past the category's threshold.

| Category | Called | Hit (95% range) | ROI | Every read |
|---|---|---|---|---|
| Spread | 515 | 48.7% (44.4–53.0) | −6.9% | 48.8% of 1,391 |
| Total | 425 | 54.4% (49.6–59.0) | +3.6% | 51.4% of 1,386 |
| 1st-half spread | 498 | 51.6% (47.2–56.0) | −1.5% | 52.1% of 1,391 |
| Offensive efficiency | 195 | 48.7% (41.8–55.7) | −6.7% | 50.0% of 1,391 |
| Defensive efficiency | 243 | 44.9% (38.7–51.1) | −14.1% | 48.3% of 1,391 |
| Effective FG% | 214 | 46.3% (39.7–52.9) | −11.4% | 48.7% of 1,389 |
| Defensive eFG% | 251 | 45.8% (39.8–52.0) | −12.3% | 47.9% of 1,391 |
| Turnover differential | 215 | 48.4% (41.8–55.0) | −7.5% | 49.7% of 1,391 |
| Defensive turnover differential | 219 | 49.8% (43.2–56.3) | −5.1% | 48.7% of 1,391 |
| Rebounding | 219 | 43.4% (37.0–50.0) | −17.2% | 50.2% of 1,390 |
| Free throws | 222 | 55.4% (48.8–61.8) | +5.7% | 50.1% of 1,391 |

**Bigger edges don't do better.**

| Spread edge band | 0–4 pts | 4–8 | 8–12 | 12+ (called) |
|---|---|---|---|---|
| Hit rate | 48.9% | 48.9% | 48.8% | 48.7% |

The side categories are just as flat. Totals run 50% under 7 points of edge and 54% past it (282 and 143 games), and the range still includes 50%.

## What it says

- **No category beats the closing line.** Every range includes 50% or sits below it. A −110 bet needs 52.4% to break even.
- **Free throws (+5.7%) and the total (+3.6%) are the only positive ROIs.** Both ranges include 50%, and with 11 graded categories, one or two landing there by chance is expected. That isn't an edge.
- **The 12-point spread bar called 515 of 1,391 games (37%).** The composite's spread sits 10+ points from the close in 45% of games, and there it misses the final by twice as much as the close (`docs/cbb-audit.md`). That disagreement is noise, not signal.
- **Some categories run below 50%.** Rebounding's and defensive efficiency's ranges barely reach 50%. With 11 categories tested, a couple landing this far down by chance isn't surprising, so fading them isn't a validated play either.

**Bottom line:** the raw TeamRankings composite (season and venue averages, not opponent-adjusted) has shown no edge against the closing line this season. Its live leans should be read as context, not picks. This is part of why the opponent-adjusted four-factors model (`docs/cbb-four-factors.md`) exists, and why the 1st-half tab now takes its line from that model (`docs/cbb-audit.md`).

## Caveats

- **Against the close.** Closing lines are the hardest benchmark. A lean taken at the morning line could do better or worse.
- **Thresholds in view.** The thresholds were set with this season visible, which would tend to flatter the called records. They show no edge even so.
- **One book.** DraftKings via ESPN, and the 1st-half proxy line is an approximation.
- **Early season.** November samples are thin per team, so composites may sharpen as the season goes on. The forward record will show whether they do.
