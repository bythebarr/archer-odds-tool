# College basketball: possession-based four-factors model

**Status:** experimental. Each read is recorded before tip and graded against the closing line. Nothing here feeds production pricing.

## What it answers

1. **The lean.** What does a possession-by-possession projection say the score should be, and how far is that from the line?
2. **How much to trust it.** Does the lean side actually win the matchup where games are decided: Dean Oliver's four factors, at both ends of the floor?
3. **The favorite flag.** Does the market's favorite *not* win those battles? A big favorite can come from reputation, schedule or a few blowouts and still lose the shooting, turnover, rebounding and free-throw matchups to this opponent.

## Data: our own ratings from ESPN box scores, free

The model first read Barttorvik's (T-Rank) public CSVs. On 2026-12-04 barttorvik.com began refusing our requests ("Request blocked", HTTP 403), both from GitHub's runners and from elsewhere. Getting around that block would override the site owner's decision, so the model now builds the same kind of numbers itself from data it is free to use. **KenPom** isn't used: it is paid and bars automated pulls.

**Box scores** (`src/lib/cbb/boxScores.ts`). For every final game, ESPN's free game summary supplies each side's points, FGM/FGA, 3PM, FTA, offensive and defensive rebounds, total turnovers, the number of periods (for overtime) and whether the site was neutral. They are stored once per game in `CbbGameBox`. ESPN's Division I list (365 teams) marks which games count: ratings use Division I against Division I only.

**Ratings** (`src/lib/cbb/ratings.ts`), the way KenPom and T-Rank build theirs:

| Piece | How |
|---|---|
| Possessions | FGA − OR + TO + 0.475·FTA per side, averaged between the two; tempo is per 40 minutes (overtime adds 5) |
| Efficiency | Points per 100 possessions, with home court taken out first: half of `HOME_COURT` per side, as points per 100 at league tempo; none at a neutral site |
| Opponent adjustment | Multiplicative, as the projection uses it: a game's adjusted offense = its efficiency × the D1 average ÷ the opponent's adjusted defense (mirrored for defense and for tempo). A team's rating is the mean over its games, solved by damped iteration to a fixed point and re-centred on the league average. |
| Four factors | eFG%, turnovers per possession, offensive rebound rate, FTA/FGA, on both ends, **opponent-adjusted** additively (a game's figure minus how far the opponent's other end sits from average), which is how the battles combine them |
| Early season | Every rating is pulled toward the D1 average by `PRIOR_GAMES` = 3 games of average play. A game is read only when both teams have `MIN_GAMES` = 3 rated Division I games. |

Both constants were set before the backfill was run and haven't been changed since. Games are matched by ESPN team id, with no name tables. For pages that only have a name, `ratingByDisplayName` matches the display name (St/State normalised), or else the longest school name followed by a mascot.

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
  - each team's rank, adjusted offense, defense and tempo;
  - the eight battles: rates, the expected rate and who wins by how much;
  - the flag, when it applies.

  It shows the frozen read when the daily job recorded one. Otherwise it's computed from ratings built on the stored box scores, cached for an hour per day, with the read itself cached 5 minutes. Nothing is fetched per view.
- **`/cbb` → Matchup composite**: the model's graded record, spread by confidence tier and total. Called leans and every read are shown side by side, so the record shows whether confidence means anything. The season backfill below appears under it, marked retrospective.

## Daily job and grading

`npm run cbb:daily` (the `cbb-daily` Action, 10:37 ET):

1. Stores the box score of every final game since the last stored day, rechecking the last 3 days for late finals. The first run stores the season so far (about 2,000 summaries, 4 at a time, a few minutes; the workflow allows 40).
2. Builds ratings from games before today and freezes a spread read and a total read for every game that hasn't started, under model key `cbb:fourfactors` (version `cbb-4f-v2`).
3. Grades both CBB models' leans against the closing DraftKings line and the final (`gradeFinals`).

Each model's steps fail independently, so a TeamRankings outage doesn't stop this model, and the reverse.

## Season backfill (Nov 3 – Dec 3, 2026)

`npx tsx scripts/cbb-4f-backfill.ts` replays the model: for each day, it builds ratings from the box scores of games before that day only, reads each game against its DraftKings closing line (ESPN summary), and grades it on the final. Results are in `src/lib/cbb/fourFactorsBackfill.json` and on `/cbb`.

**Coverage.** Of 1,320 Division I games, 822 were read. The other 498 came before both teams had 3 rated games, mostly in November.

**Accuracy against the close:**

| | Model | Closing line |
|---|---|---|
| Margin, mean absolute miss | 10.4 pts | 9.6 pts |
| Margin, RMSE | 13.2 | 12.0 |
| Total, mean absolute miss | 13.6 | 13.0 |
| Margin miss, November → December | 10.5 → 9.9 | 9.7 → 9.2 |

**Against the spread and total** (Wilson 95% range; ROI at the closing price):

| Read | Called | Hit | ROI | Every read |
|---|---|---|---|---|
| Spread, all tiers | 115 | 53.0% (44.0–61.9) | +0.9% | 52.1% of 822 |
| Spread, high confidence | 31 | 48.4% (32.0–65.2) | −7.3% | 53.3% of 90 |
| Spread, medium | 84 | 54.8% (44.1–65.0) | +3.9% | 48.1% of 235 |
| Spread, low (never called) | — | — | — | 53.7% of 497 |
| Total | 198 | 52.5% (45.6–59.4) | +0.3% | 50.2% of 822 |

**Bigger spread edges** (every read): 0–2 pts 53%, 2–4 50%, 4–6 55%, 6–8 48%, 8+ 52%. There's no slope.

**The favorite flag.** 137 market favorites lost the factors (3 or fewer of 8 battles). They covered 43.1%, so going against them hit 56.9% (48.6–64.9). Other favorites covered 46.1% of 685. That points the way the flag says, but the range includes 50%, and one look like this isn't proof.

**What it says:**

- **The ratings work as a projection.** They land within about 0.8 points of the closing line's accuracy, and closer in December as samples grow. That's the expected result for a public-data model: the close already prices in this kind of information.
- **No edge against the close yet.** No row's range sits clear of 50%.
- **The confidence tiers don't separate.** Low-confidence reads did no worse than high. The tier rules were set before any result and stay as they are. The forward record will show whether they mean anything once samples are bigger.
- **The favorite flag is the one thing to watch.** It is directionally right but not significant.

**Caveats.** Closing lines are the hardest benchmark (the live job reads the morning line). It covers one book. November ratings rest on 3–6 games per team.

## Known limits

- **Untuned home court.** It's a constant, not fitted to this season.
- **No preseason prior.** Early-season ratings shrink toward the D1 average, not toward a preseason projection (KenPom and T-Rank use last season and roster data). Seeding from last season's box scores is a possible next step.
- **Equal game weights.** There's no recency weighting and no blowout cap.
- **First-half lines** aren't modelled here. The composite's first-half reads are separate.
