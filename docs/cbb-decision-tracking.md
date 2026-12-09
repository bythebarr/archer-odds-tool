# CBB: decision-time tracking and the prospective test

**Question.** Does ARCHR have a repeatable advantage against sportsbook prices that were actually available when the model published a selection?

The backtests (docs/cbb-plays.md, docs/cbb-market-audit.md) grade against DraftKings' **opening** line. Nobody can bet every opener, and by the close most of the edge is gone. So from 2026-12-10 the app logs every selection at the moment it is made, with the exact quote on offer, and grades it against that quote. No result exists yet. This page fixes the method before any result does.

The test is paper only. Nothing here changes what the app shows, ranks or posts: no live filter, no Discord change, no model change.

## What is logged, and when

**When.** The daily CBB job freezes each game's four-factors read once: in the evening before (11:37 pm ET) once a spread is posted, else at 10:37 am ET (`freezeFourFactors`). In the same call, for the same games and at the same moment, `recordDecisions` (`src/lib/cbb/decisionTrack.ts`) writes the decision ledger:
- one `PredictionRun` under model key `cbb:decision`;
- schema `cbb-decision-v1`;
- `lifecycle: experimental`.

A failure there never blocks the freeze.

**Eligible selections, per game** (`decisionSelections`, `src/lib/cbb/decision.ts`):

| Market | Side logged | Quote |
|---|---|---|
| Spread | the side v6 takes against the line on offer | real (DraftKings) |
| Total | over or under, the same way | real |
| Moneyline | the side whose model chance (normal around the margin, σ 11.37) beats the no-vig chance | real |
| First-half spread and total | the full-game side × the first-half share | **unavailable**: never priced, never graded |
| Alternates | not logged | none exists in the free feed |

A market without a quote is still logged: side `none`, status `missing`. That keeps coverage on the record.

**Each row** (`ModelPrediction.marketSnapshot`, frozen; `probability` = the model's chance) carries:

| Group | Fields |
|---|---|
| Identifiers | event id, market and side (`cbbdec:<market>` / side) |
| Model | version (`cbb-4f-v6@<sha>`); generation and publication timestamps; spread and total |
| Quote source | provider (`ESPN/DraftKings`) and book; quote source (`poll` or `slate`); the poll's quote time; fetch time; quote age |
| Quote status | `fresh` / `stale` (over 180 minutes old) / `missing` / `unavailable` |
| Side's price | the side's number and the model's on the same scale; the gap at publication; American and decimal price; implied and no-vig chance |
| Whole quote | both spreads and prices, total and prices, **both moneylines**, the spread's consistency check (`lineIntegrity.ts`) |
| Context | favorite / underdog / pick'em by the market; home / away / neutral; the book's favorite margin and the model's margin for the same team |
| As shown in the app | the confidence grade and its sample size; the play tier |
| Open | the side's opening number and price, and the opening spread's check |

**Quote source.** The free ESPN poll's stored rows (`SportEventLine`, DraftKings first, with their poll time) when it has the game. Otherwise it is the ESPN scoreboard's current quote, which has no timestamp of its own, so its quote time is null and it counts as fresh at fetch. A spread that contradicts its own moneyline is treated as missing, never flipped.

**Immutability.**
- Prediction rows are create-only (`src/lib/predictions/store.ts`); nothing updates or deletes them.
- A game already in the ledger is never logged again, and a game already started is never logged.
- `@@unique([runId, eventRef, marketKey, selectionKey])` backs this at the database.

**Settlement** (`settleDecisions`, run by both the morning and the evening jobs, three hours after each start) writes one `PredictionSettlement` per selection. `createMany` with `skipDuplicates` ensures a second run adds nothing. Each settlement holds:
- the result (`hit` / `miss` / `push` / `void`);
- the final;
- the **closing quote**: the poll's last rows before tip, from the same book and checked the same way;
- the side's closing number, price and no-vig chance;
- the closing quote's time.

A game not final after 3 days is void. An unpriced selection is always void and never counted as a bet.

## Migration

`20261209200000_settlement_closing_quote` adds three nullable columns to `PredictionSettlement`: `closingLine` (double), `closingQuotedAt` (timestamp) and `closingQuote` (jsonb).
- **Additive only:** no backfill, and no existing row changes.
- **Reversible:** drop the three columns.
- **Verified:** on a database built from main's schema, the migration applies, and `prisma migrate diff` against the new schema is empty.

## Feed coverage (checked 2026-12-09)

| Market | Free source | Logged |
|---|---|---|
| Full-game main spread, total, moneyline (both sides, with prices; open and current) | ESPN DraftKings (scoreboard, summary pickcenter, poll) | yes, with real prices |
| First-half spread, total, moneyline | none: ESPN's core odds API lists only DraftKings full game for CBB; its prop-bet endpoint returns 404; the pickcenter has no periods | logged `unavailable`, never priced |
| Alternate spreads and totals | none: the feed has only the main line | not logged |
| Other books | none free: The Odds API, odds-api.io and OddsBlaze are paid (credits) and stay off | none |

`OddsSnapshot.isAlternate` belongs to the app's typed sports (MLB, NFL, NBA, ...). College basketball isn't one, and no CBB row is written there.

**Gaps that limit the test:**
- No first-half or alternate quotes, so those questions can't be answered at real prices.
- ESPN gives no quote time, so a scoreboard-sourced quote's age is unknown.
- The close is only as good as the poll's last run before tip. Where the poll has no rows for a game, there is no close: CLV and the close record leave it out, and the report says how many settlements have one.

## The frozen cohorts (`src/lib/cbb/cohorts.ts`, `COHORTS_V1`)

- **Set:** `cbb-cohorts-v1`, model `cbb-4f-v6`.
- **Activation:** **2026-12-10 05:00 UTC** (midnight ET), frozen 2026-12-09, before any decision was logged.
- Selections published earlier, or by another model version, don't count.
- Nothing in v1 is ever changed. A new model version or a new idea gets a new set (v2) with its own activation, and v1 keeps being reported as defined.

| Cohort | Definition (decision-time quote, priced spread sides) |
|---|---|
| A | gap 4+ |
| B | gap 4–6 |
| C | gap 6–8 |
| D | ARCHR's margin for the book's favorite is 4+ smaller than the book's (the underdog side) |
| E | the same favorite as the book, with ARCHR's margin 2+ smaller (the underdog side) |
| F | neutral site, a clean line (passed the moneyline check), gap 4–6 |
| G | the model's frozen number against the **close**, gap 4–6; side by the close; graded at the close's number and price. Membership is known only at the close, so G is reported apart and is never a selection rule |
| Controls | every priced spread side; spread gap under 4; moneylines; totals; first halves (always empty: no quotes); alternates (not testable) |

Every cohort except G is decided from the frozen selection alone, so a later quote can't move a selection in or out.

## The scorecard (`src/lib/cbb/decisionEval.ts`)

`npx tsx scripts/cbb-decision-report.ts [out.md]` (needs `DATABASE_URL`, read-only) prints, per cohort:
- n, W–L–P and voids;
- hit rate;
- average implied and no-vig chance, and wins minus the no-vig expectation;
- **ROI at the decision's price** (a push returns the stake), with a slate-clustered bootstrap 95% interval (2,000 resamples of whole slates, seeded);
- CLV in points and in no-vig chance: the close's chance moved to the decision's number along the normal;
- the share of CLV that was positive;
- calibration (the model's chance against results);
- maximum drawdown;
- the same side's record at the open, at the decision and at the close;
- the line's move from the open to the decision;
- season and model-version splits;
- slate count and concentration;
- overlap between cohorts.

It also answers the brief's direct questions from the data so far.

## Checkpoints and status (primary cohorts A–G)

The status is computed at the latest checkpoint reached: **50, 100, 200, 300, 500** settled bets. It uses that many bets only, in publication order, so it doesn't drift between looks.

| Status | Rule |
|---|---|
| Collecting data | under 50 bets |
| Rejected | from 100 bets, the ROI interval's top is below 0; or at 500, ROI ≤ 0 |
| Validated | all of the following:<br>• ROI > 0 at decision-time prices;<br>• the one-sided slate-clustered p-value is under **this look's spent error rate ÷ 7**;<br>• not concentrated: the best slate is ≤ 25% of the profit, ROI stays positive without that slate, and the bets span 20+ slates |
| Promising but unvalidated | ROI > 0 and p < 0.10 before any correction |
| Inconclusive | anything else |

**How the validation threshold is set:**
- **Repeated looks:** O'Brien–Fleming-type spending (Lan–DeMets), one-sided 5% over the five looks. Each look may use only what the spending function adds since the previous look: under 0.001% at 50 and 100, 0.19% at 200, 0.95% at 300 and 3.86% at 500.
- **Multiple comparisons:** each look's share is split evenly across the 7 primary cohorts (Bonferroni).
- **Controls** are reported, never tested.

## When to expect enough evidence

**Volume.** The backtest gives the volumes:
- About 5,000 lined Division I games a season.
- About 10–11% of games sit 4+ off the open.
- About 8% sit 4–6 off the open or the close.
- About 2% sit 6–8 off.

Decision-time lines sit between the open and the close, so expect somewhat fewer. From 2026-12-10 to the end of 2026-27 (about 3,500 more games):

| Cohort | Settled bets by the end of 2026-27 | Looks reached |
|---|---|---|
| A (4+) | ~250–350 | 200, maybe 300 |
| B (4–6) / G | ~180–270 | 100–200 |
| C (6–8) | ~50–80 | 50 at most |
| D / E (underdog) | ~150–300 | 100–200 |
| F (neutral 4–6) | ~10–30 (neutral games are mostly November–December) | none this season |

**Power.** At −110 the profit per bet has a standard deviation near 0.95 units. Ignoring slate clustering (which only raises the bar), validation needs roughly:

| Look | Threshold (one-sided, after the split) | ROI needed | Winners at −110 |
|---|---|---|---|
| 200 | 0.028% | +23% | 64.5% |
| 300 | 0.135% | +16.5% | 61% |
| 500 | 0.55% | **+11%** | **58%** |

The backtest's best decision-free number, 4–6 off the open, was +15% before any line movement. At the close it was about half that.

**Timeline.**
- Validated before 300 bets would need a rate no backtest cohort held at the close.
- Realistically A can be judged around the end of this season.
- B, D and E can be judged during 2027-28.
- C and F will take two or more seasons.
- A "Promising" label before then is not evidence of an edge.
