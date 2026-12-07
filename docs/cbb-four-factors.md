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

**Fitted corrections (v3).** On top of efficiency, the projection adds corrections fitted on the 2025-26 season and checked on 2026-27 games the fit never saw (`docs/cbb-factor-study.md`):

- **Margin:** points per D1 spread of each battle. Shooting −0.43 (already counted in efficiency), turnovers +0.35, offensive rebounding +0.77, free throws +0.26.
- **Total:** opponents' 3P% is mostly luck, so two defenses whose opponents have shot cold add to the total (−23.4 × the combined opponents' 3P% against the league's). The shooting battles are trimmed by −1.15 per D1 spread.

The breakdown shows efficiency alone, then each correction in points. Out of sample, the margin miss fell from 10.39 to 10.21 and the total miss from 13.58 to 13.31.

**Last season and the conference scale (v4, from 2026-12-08).** Two corrections from `docs/cbb-edge-study.md`, for what the close knew that v3 didn't:

- **Last season as an early prior.** v3's ratings start from nothing each season. v4 reads the same matchup on last season's final ratings (`src/lib/cbb/priorRatings.json`, built by `scripts/cbb-prior-ratings.ts`) and pulls the projection toward it by 3/(3 + n), where n is the fewer games either team has played: 43% at 4 games, 23% at 10, 9% at 30. On the total, it pulls 40% of 6/(6 + n). A team or opponent missing from last season's table (a new D1 program) gets no prior.
- **Conference / non-conference scale.** In all three seasons replayed, non-conference margins ran 13–16% bigger than projected (buy games) and conference margins 5–13% smaller. v4 multiplies the margin by 1.18 or 0.91, using ESPN's conference-game flag (×1 when the flag is missing).
- **Returning minutes were tested and left out.** Weighting last season's ratings by the share of minutes that came back made the prior worse in both seasons. The median team keeps 27% of its minutes, but 56% of last season's minutes are still being played somewhere: transfers carry production to other teams, which a team-level share can't follow. The share is still stored in the table.
- **Out of sample**, the margin miss fell from 9.08 to 8.98 on 2025-26 (prior and scale fit on other seasons) and from 10.08 to 9.72 on 2026-27, against the close's 8.86 and 9.48. Totals improved by 0.05.
- **Every v4 read keeps v3's projection** (`read.v3`), so the audit tracks both lines on the same games. The breakdown lists the prior and the scale after the fitted corrections.

**Lean.** Spread edge = projected away margin + the away line; total edge = projected total − the total. A side lean is called at 4+ points and a total at 6+. Both bars were set 2026-12-04, before any result, and are revisited only with graded results.

**Confidence (side leans):**

| Tier | Rule |
|---|---|
| High | The lean side wins 6+ of 8 battles, and the weighted factor edge points its way by 0.25+ |
| Medium | The lean side wins 4+ of 8, and the weighted edge points its way |
| Low | Otherwise: the factors don't back the projection. A low-confidence lean is never called, whatever its size |

**Favorite flag.** The market's favorite, or the model's when no line is posted, "loses the factors" when it wins 3 or fewer of the 8 battles, or splits 4–4 with the weighted edge 0.25+ the other way. The breakdown says so in words. When the market's favorite is flagged, the underdog is recorded as a call of its own (`cbb4f:flag`) and graded against the close. Across two seasons, going against flagged favorites hit 55.6% of 879 (52.3–58.9; `docs/cbb-factor-study.md`). That is the one rule tested that has held up, and the forward record decides whether it lasts.

## Where it shows

- **Game breakdown** (`/sports/basketball/event/…`, NCAAB), "Four Factors matchup", which shows:
  - the lean with its confidence;
  - the projected score, ARCHR spread and total against the market;
  - each team's rank, adjusted offense, defense and tempo;
  - the eight battles: rates, the expected rate and who wins by how much;
  - the flag, when it applies.

  It shows the frozen read when the daily job recorded one. Otherwise it's computed from ratings built on the stored box scores, cached for an hour per day, with the read itself cached 5 minutes. Nothing is fetched per view.
- **`/cbb` → Matchup composite**: the model's graded record: spread by confidence tier, total, and against flagged favorites. Called leans and every read are shown side by side, so the record shows whether confidence means anything. The season backfill below appears under it, marked retrospective.

## Daily job and grading

`npm run cbb:daily` (the `cbb-daily` Action, 10:37 ET):

1. Stores the box score of every final game since the last stored day, rechecking the last 3 days for late finals. The first run stores the season so far (about 2,000 summaries, 4 at a time, a few minutes; the workflow allows 40).
2. Builds ratings from games before today and freezes a spread read and a total read for every game that hasn't started, plus the flag call when it applies, under model key `cbb:fourfactors` (version `cbb-4f-v4` from 2026-12-08; `cbb-4f-v3` before). Each read passes v4's context: last season's ratings for both teams and ESPN's conference flag.
3. Grades both CBB models' leans against the closing DraftKings line and the final (`gradeFinals`).

Each model's steps fail independently, so a TeamRankings outage doesn't stop this model, and the reverse.

## Season backfill (Nov 3 – Dec 3, 2026), v3

`npm run cbb:4f-backfill` replays the model: for each day, it builds ratings from the box scores of games before that day only, reads each game against its DraftKings closing line (ESPN summary), and grades it on the final. Results are in `src/lib/cbb/fourFactorsBackfill.json` and on `/cbb`. v3's corrections were fitted on 2025-26 only, so this season is out of sample for them. The full 2025-26 replay (4,738 games) is in `docs/cbb-factor-study.md`.

**Coverage.** Of 1,320 Division I games, 822 were read. The other 498 came before both teams had 3 rated games, mostly in November.

**Accuracy against the close:**

| | v2 | v3 | Closing line |
|---|---|---|---|
| Margin, mean absolute miss | 10.39 | 10.21 | 9.63 |
| Margin, RMSE | 13.17 | 12.87 | 12.00 |
| Total, mean absolute miss | 13.58 | 13.31 | 12.96 |
| Margin miss, November → December (v3) | | 10.31 → 9.72 | 9.73 → 9.15 |

For 2025-26 as a whole, v3 missed the margin by 9.08 and the close by 8.86. By February it was 8.79 against 8.75.

**Against the spread and total**, v3 (Wilson 95% range; ROI at the closing price):

| Read | Called | Hit | ROI | Every read |
|---|---|---|---|---|
| Spread, all tiers | 126 | 48.4% (39.9–57.1) | −7.8% | 52.1% of 822 |
| Spread, high confidence | 40 | 42.5% (28.5–57.8) | −18.7% | 53.0% of 117 |
| Spread, medium | 86 | 51.2% (40.8–61.4) | −2.8% | 47.8% of 245 |
| Spread, low (never called) | — | — | — | 54.1% of 460 |
| Total | 136 | 60.3% (51.9–68.1) | +15.0% | 51.1% of 822 |
| Against flagged favorites | 137 | 56.9% (48.6–64.9) | +8.0% | |

**Reading it:**

- **The projection is close to the market**, and closer as the season goes on. That's the expected result for a public-data model.
- **No edge on spreads.** The confidence tiers don't separate, and high confidence did worst in both seasons.
- **The called totals' 60.3% doesn't hold in 2025-26** (50.5% of 297): it's noise.
- **The flag held up in both seasons**, as above.

**Caveats.** Closing lines are the hardest benchmark (the live job reads the morning line). It covers one book. November ratings rest on 3–6 games per team.

## Known limits

- **Home court** is a constant (3 pts). In 2025-26 the model's average miss at true home sites was +0.4 pts, so it's about right.
- **No preseason prior.** Early-season ratings shrink toward the D1 average, not toward a preseason projection (KenPom and T-Rank use last season and roster data). Seeding from last season's box scores is a possible next step.
- **Equal game weights.** There's no recency weighting and no blowout cap.
- **First-half lines** aren't modelled here. The composite's first-half reads are separate.

## First-half leans (tracked from 2026-12-08)

The daily job also freezes a first-half spread and total for each game it reads (`cbb4f:h1Spread`, `cbb4f:h1Total`). The 1st-half tab and the breakdowns show this line.

- **The line:** the full-game projection × the Division I first-half share, 53.5% of the margin and 46.8% of the total (fitted on 2025-26; `docs/cbb-audit.md`).
- **The lean:** the full-game lean's side, and called when the full-game lean is. Scaling the projection and the line by the same share can't flip the side, so this tests whether the full-game read carries over to the first half's own result.
- **Grading:** on the first-half score, against the close × the same share, because no book in the free feed posts first-half prices. There's no first-half price either, so ROI is at −110.

**Re-run** (`scripts/cbb-4f-backfill.ts`, ratings from the games before each day only):

| Season | Called 1st-half spreads | Every 1st-half spread read | Called 1st-half totals |
|---|---|---|---|
| 2025-26, v3 | 53.4% of 363 (48.3–58.5) | 50.7% of 4,738 | 48.8% of 297 |
| 2026-27 to Dec 6, v3 | 48.6% of 148 (40.7–56.6) | 48.0% of 987 | 52.7% of 148 |
| 2025-26, v4 | 50.9% of 167 (43.4–58.4) | 50.3% of 4,738 | 47.0% of 219 |
| 2026-27 to Dec 6, v4 | 37.0% of 73 (26.8–48.5) | 49.4% of 987 | 46.5% of 101 |

v4's lines are closer to the finals (above), but sitting closer to the close it calls fewer leans, and those have done no better.

Neither season's range clears the −110 break-even (52.4%), so this is a tracked read, not a validated edge.

