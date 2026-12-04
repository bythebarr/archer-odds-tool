# College basketball: possession-based four-factors model

**Status:** experimental. Each read is recorded before tip and graded against the closing line. Nothing here feeds production pricing.

## What it answers

1. **The lean.** What does a possession-by-possession projection say the score should be, and how far is that from the line?
2. **How much to trust it.** Does the lean side actually win the matchup where games are decided: Dean Oliver's four factors, at both ends of the floor?
3. **The favorite flag.** Does the market's favorite *not* win those battles? A big favorite can come from reputation, schedule or a few blowouts and still lose the shooting, turnover, rebounding and free-throw matchups to this opponent.

## Data: Barttorvik (T-Rank), free

Two public CSV files, pulled once a day by the CBB daily job (`src/lib/cbb/torvik.ts`):

| File | What it gives |
|---|---|
| `{season}_team_results.csv` | Adjusted offensive and defensive efficiency (points per 100 possessions, opponent-adjusted), adjusted tempo, Barthag, rank |
| `{season}_fffinal.csv` | The four factors on both ends: eFG%, turnover rate, offensive rebound rate, free-throw rate, for the offense and what the defense allows (season figures, not opponent-adjusted) |

- **robots.txt.** barttorvik.com disallows its `.json` files, the "time machine" pages, `matchup.php` and the game database. None of those are read. The CSVs are allowed, and the job pauses 10.5 s between the two requests (the site asks for a 10 s crawl delay).
- **No backfill.** Past days' numbers (as of a date) live only on the disallowed time-machine pages, and `trank.php` sits behind a browser check that isn't worked around. So this model is graded forward only, from its first frozen slate.
- **KenPom** is not used. It needs a paid subscription and doesn't allow automated pulls. Barttorvik covers the same ground: adjusted efficiency, tempo and the four factors.

**Team matching** is ESPN's school name ("McNeese") to T-Rank's ("McNeese St."), exact after normalising "State" and "Saint", then by a 28-entry alias table. All 365 Division I teams were checked on 2026-12-04. Non-D1 opponents map to nothing and are skipped.

## The model (`src/lib/cbb/fourFactors.ts`)

**Score.**

- possessions = away tempo × home tempo ÷ D1 average tempo
- points per 100 = own adjusted offense × opponent's adjusted defense ÷ D1 average efficiency
- home court = 3 points, split across the two sides; none at a neutral site

This is a long-run D1 figure, set as a constant and not fitted here. The result is a projected score, margin (the ARCHR spread) and total.

**The eight battles.** Each factor is fought twice: the away offense against the home defense, and the home offense against the away defense.

- **Expected rate in this meeting** = the offense's rate + what the defense allows − the D1 average.
- **The edge (z)** is that rate against the D1 average, in D1 standard deviations. For turnovers, fewer is better for the offense.
- **The offense wins the battle** when it beats the average, and the defense wins when it holds the offense under.
- **A team's count** is its wins across the eight, on either end.

**Weighted factor edge.** Oliver's weights are eFG 40%, turnovers 25%, offensive rebounding 20% and free throws 15%. The edge is the weighted sum of (away offense's z − home offense's z), so positive favors away.

**Lean.** Spread edge = projected away margin + the away line; total edge = projected total − the total. A side lean is called at 4+ points and a total at 6+. Both bars were set 2026-12-04, before any result, and are revisited only with graded results.

**Confidence (side leans):**

| Tier | Rule |
|---|---|
| High | The lean side wins 6+ of 8 battles, and the weighted factor edge points its way by 0.25+ |
| Medium | The lean side wins 4+ of 8, and the weighted edge points its way |
| Low | Otherwise: the factors don't back the projection. A low-confidence lean is never called, whatever its size |

**Favorite flag.** The market's favorite, or the model's when no line is posted, "loses the factors" when it wins 3 or fewer of the 8 battles, or splits 4–4 with the weighted edge 0.25+ the other way. The breakdown says so in words.

## Where it shows

- **Game breakdown** (`/sports/basketball/event/…`, NCAAB), "Four Factors matchup", which shows:
  - the lean with its confidence;
  - the projected score, ARCHR spread and total against the market;
  - each team's T-Rank, adjusted offense, defense and tempo;
  - the eight battles: rates, the expected rate and who wins by how much;
  - the flag, when it applies.

  It shows the frozen read when the daily job recorded one. Otherwise it's computed from the latest stored T-Rank table, a read of stored rows cached 5 minutes.
- **`/cbb` → Matchup composite**: the model's graded record, spread by confidence tier and total. Called leans and every read are shown side by side, so the record shows whether confidence means anything.

## Daily job and grading

`npm run cbb:daily` (the `cbb-daily` Action, 10:37 ET):

1. Pulls T-Rank into `CbbTeamStat`: `stat = "torvik:<field>"`, `teamSlug` = the T-Rank name. No new table.
2. Freezes a spread read and a total read for every game that hasn't started, under model key `cbb:fourfactors`.
3. Grades both CBB models' leans against the closing DraftKings line and the final (`gradeFinals`).

Each model's steps fail independently, so a TeamRankings outage doesn't stop this model, and the reverse.

## Known limits

- **Raw factors.** The four factors are season figures, not opponent-adjusted. Efficiency and tempo are adjusted.
- **Untuned home court.** It's a constant, not fitted to this season.
- **Early season.** Small samples move T-Rank a lot in November and December.
- **Forward record only**, as above.
