# CBB matchup composite: season backfill (Nov 1 – Dec 3, 2026)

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
| 33 | 1,810 | 1,442 | 1,441 | 368 (a non-Division I opponent, mostly November buy games) |

## Results

Hit rate against the closing line with a Wilson 95% range. ROI is at the closing price. "Called" means past the category's threshold.

| Category | Called | Hit (95% range) | ROI | Every read |
|---|---|---|---|---|
| Spread | 550 | 48.0% (43.9–52.2) | −8.3% | 49.1% of 1,438 |
| Total | 785 | 52.2% (48.7–55.7) | −0.4% | 52.4% of 1,438 |
| 1st-half spread | 522 | 51.0% (46.7–55.2) | −2.7% | 51.6% of 1,441 |
| Offensive efficiency | 342 | 50.3% (45.0–55.6) | −4.0% | 50.3% of 1,291 |
| Defensive efficiency | 365 | 43.6% (38.6–48.7) | −16.6% | 48.2% of 1,291 |
| Effective FG% | 346 | 50.9% (45.6–56.1) | −2.9% | 50.4% of 1,290 |
| Defensive eFG% | 362 | 45.6% (40.5–50.7) | −12.7% | 46.9% of 1,291 |
| Turnover differential | 268 | 45.5% (39.7–51.5) | −13.0% | 48.1% of 1,291 |
| Defensive turnover differential | 271 | 50.6% (44.6–56.5) | −3.7% | 49.7% of 1,291 |
| Rebounding | 358 | 47.8% (42.6–52.9) | −9.0% | 51.6% of 1,290 |
| Free throws | 276 | 54.3% (48.5–60.1) | +3.7% | 50.0% of 1,291 |

**Bigger edges don't do better.**

| Spread edge band | 0–4 pts | 4–8 | 8–12 | 12+ (called) |
|---|---|---|---|---|
| Hit rate | 48.9% | 50.9% | 49.4% | 48.0% |

Totals and the side categories are just as flat.

## What it says

- **No category beats the closing line.** Every range includes 50% or sits below it. A −110 bet needs 52.4% to break even.
- **Free throws** is the only positive ROI (+3.7%). Its range (48.5–60.1%) includes break-even, and with 11 graded categories, one landing there by chance is expected. That isn't an edge.
- **The 12-point spread bar called 550 of 1,438 games (38%).** Early-season TeamRankings composites sit far from the market. That disagreement is noise, not signal: at 12+ points off, the lean hits 48%.
- **Some categories run below 50%.** Defensive efficiency's whole range sits under 50% (38.6–48.7%); defensive eFG% and own turnover rate reach just past it. With 11 categories tested, one landing this far down by chance isn't surprising, so fading it isn't a validated play either. Watch it in the forward record.

**Bottom line:** the raw TeamRankings composite (season and venue averages, not opponent-adjusted) has shown no edge against the closing line this season. Its live leans should be read as context, not picks. This is part of why the opponent-adjusted four-factors model (`docs/cbb-four-factors.md`) exists. That model can only be graded going forward.

## Caveats

- **Against the close.** Closing lines are the hardest benchmark. A lean taken at the morning line could do better or worse.
- **Thresholds in view.** The thresholds were set with this season visible, which would tend to flatter the called records. They show no edge even so.
- **One book.** DraftKings via ESPN, and the 1st-half proxy line is an approximation.
- **Early season.** November samples are thin per team, so composites may sharpen as the season goes on. The forward record will show whether they do.
