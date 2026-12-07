# College basketball: TeamRankings matchup composite

**Status:** experimental and recorded before tip. Nothing here feeds production pricing.

## The method

For every NCAAB matchup, in every category, each team's TeamRankings **season average** and its **home** (host) or **away** (visitor) average are blended:

> composite = (season average + venue average) ÷ 2

> matchup = away composite − home composite, so **positive favors the away team**

A raw season average hides how differently a team plays at home and on the road. The composite blends the two so the number reflects tonight's conditions, and comparing the two teams' composites head to head is the read.

- **Neutral site:** neither team is home, so both use their away averages, and the game is flagged neutral.
- **Lower-is-better stats** (defensive efficiency, defensive eFG%, own turnover rate) are flipped, so positive always favors away.

| Category | TeamRankings stat(s) | Kind | Called when |
|---|---|---|---|
| Spread (point differential) | `average-scoring-margin` | margin | edge ≥ 12 pts vs the spread |
| Total (points for vs allowed) | `points-per-game`, `opponent-points-per-game` | total | edge ≥ 7 pts vs the total |
| 1st-half spread | `average-1st-half-margin` | margin | edge ≥ 9 pts vs a proxy line (half the full-game spread) |
| 1st-half total | `1st-half-points-per-game`, `opponent-1st-half-points-per-game` | total | not called (no 1H line in the free feed) |
| Offensive efficiency | `offensive-efficiency` | side | z ≥ 1.5 |
| Defensive efficiency | `defensive-efficiency` (flipped) | side | z ≥ 1.5 |
| Effective FG% | `effective-field-goal-pct` | side | z ≥ 1.5 |
| Defensive eFG% | `opponent-effective-field-goal-pct` (flipped) | side | z ≥ 1.5 |
| Turnover differential | `turnover-pct` (own rate, flipped) | side | z ≥ 1.5 |
| Defensive turnover differential | `opponent-turnover-pct` (forced rate) | side | z ≥ 1.5 |
| Rebounding | `total-rebounding-percentage` | side | z ≥ 1.5 |
| Free throws | `free-throw-rate` | side | z ≥ 1.5 |

**How each kind is read:**

- **Margin.** The matchup is a projected away margin: each team's margin against an average opponent, with home and road splits already in the composite. The edge is that projection plus the away team's line.
- **Total.** Away scoring is the mean of the away team's points-for composite and the home team's points-allowed composite, and home scoring the reverse. The projected total is the sum of the two, and the edge is that minus the posted total.
- **Side.** z is the matchup divided by the spread of a *two-team difference* in the stat (√2 × the spread of Division I season averages), so categories measured in different units share one threshold.
- **First-half margin.** The free feed has no first-half prices, so it's set against a **proxy line: half the full-game spread** (margins split roughly evenly by half) and graded the same way. The first-half total gets no proxy, because first halves aren't half the total.
- **Missing splits.** A team with no home (or road) games yet has no split. TeamRankings shows "--", and its season average stands alone. (Before 2026-12-07 the "--" was read as 0, which halved those teams' composites; see `docs/cbb-audit.md`.)

**The 1st-half lines shown on the 1st-half tab and the breakdowns** no longer come from this composite when the game has a four-factors read. They are the four-factors projection × the Division I first-half share, which missed this season's first halves by 7.9 points against the composite's 10.0 on the same games (`docs/cbb-audit.md`). The composite's first-half leans are still frozen and graded as described here.

**Thresholds** were set on 2026-12-04, before any outcome:

- **Sides:** z ≥ 1.5, about the top 13% of random pairings.
- **Spread, total and 1H spread:** 12, 7 and 9 points, about the top 15% of that day's slate.

Early-season composites sit far from the market: the median spread read was 7.3 points off the line. At first-draft bars (3 points, z 0.75 on a single team's spread) the slate called about seven leans a game. Revisit the bars only with graded results.

The stat choices and thresholds live in `src/lib/cbb/categories.ts`, one line each. Where a category's wording could mean more than one stat (turnover differential, free throws), the table above names the one used.

## Daily pull, freeze, grade

`npm run cbb:daily` runs once a day from `.github/workflows/cbb-daily.yml` at 15:37 UTC (10:37 ET in winter):

1. **Pull.** Today's TeamRankings stat pages go into `CbbTeamStat`, once per ET day.
   - These are public pages, and `robots.txt` allows them with `Crawl-delay: 10`. The pull waits 10.5 s between pages, about 2.5 minutes in all, which is why it runs as an Action and not inside a 60-second Vercel cron route.
   - A page that fails is reported, and that day's status reads error.
2. **Freeze.** For each game today that hasn't started:
   - every category's read is recorded, with both composites behind it and the line it saw, under `ModelPrediction`, model key `cbb:composite`;
   - each game is frozen once, before tip.
3. **Grade.** Each frozen lean whose game is final is judged against the closing line and the final, into `PredictionSettlement`:
   - **Margin and side categories:** against the closing spread.
   - **Totals:** against the closing total.
   - **First-half margin:** on the half score against the proxy line (half the closing spread).
   - **First-half total:** ungraded, with the actual 1H total kept.

**Sources (all free):**

- **TeamRankings** for the stats.
- **ESPN's Division I scoreboard** for the slate, neutral sites, finals and half scores.
- **Lines:** the free DraftKings prices the existing ESPN odds poll already stores. The closing line is the last one stored before tip.

**Page:** `/cbb` shows a day's frozen reads, with each side's season, venue and composite numbers behind every matchup. Only called leans show by default, and "Show every category" reveals the rest. The top table is each category's graded record: hit rate with a Wilson 95% range, ROI at the closing price, and straight-up rate. The page reads stored rows only, cached for five minutes.

## Team matching

ESPN names are mapped to TeamRankings slugs exactly, never fuzzily (`src/lib/cbb/teams.ts`). Measured 2026-12-04 against all 365 Division I teams on both sides:

- 282 slugs match exactly;
- 43 more match after normalizing "state" to "st" and dropping "university", "u" and "of";
- the last 40 are a one-to-one alias table.

A team that maps to nothing is skipped and the reason logged. A non-D1 opponent is never guessed onto a D1 team.

## Known limits

- **First-half prices.** The free feed carries none. The 1H margin is graded against a proxy line, and the 1H total isn't graded.
- **One book.** Closing lines are a single book (DraftKings via ESPN), polled about hourly, so "closing" means the last poll before tip.
- **Raw averages.** TeamRankings figures aren't opponent-adjusted; the composite is the method as specified.
- **Small samples.** Records start with the first frozen slate. Small samples say little, and a category earns trust only as its graded count grows.
- **Backfill.** This season (Nov 1 – Dec 3) was backfilled without lookahead: results and what they say in `docs/cbb-backfill.md`. No category beat the closing line.
