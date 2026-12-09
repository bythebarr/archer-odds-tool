# CBB cross-market edge and pricing-efficiency audit

2026-12-09. Research only: nothing in the app, the confidence grades, the plays or the Discord output was changed.
Script: `scripts/cbb-market-audit.py` (odds pass: `scripts/cbb-market-audit-odds.py`). Every table behind this
report, with intervals: `docs/cbb-market-audit-tables.md`.

## What was audited, and on what

- **The read:** the shipped v6 number (`fourFactorsRead`: ratings from the games before each day, last season's prior, the conference scale, 3-point luck), the same rows the tier backtest uses.
- **The prices:** DraftKings' opening and closing moneyline, spread and total, each with its odds, from ESPN's pickcenter. That covers 5,739 games: 4,738 in 2025-26 and 1,001 in 2026-27 through Dec 7. ESPN has no prices for 2024-25.
- **What does not exist anywhere in the data:** first-half prices of any kind, and alternate spreads or totals.
  - Those sections are graded outcomes only, never ROI.
  - The production database may hold alternate snapshots (`OddsSnapshot.isAlternate`), but this audit had no access to it.
  - Nothing here invents a price.
- **The splits:**
  - 2025-26 is discovery. The normal sigma that turns ARCHR's number into a probability is fitted on it alone.
  - 2026-27 is the check. It is not untouched: it was visible while v5, v6 and the tiers were chosen.
  - No game after Dec 7 was available, so **there is no truly untouched test set**. Untouched evidence starts with the games graded from now on.
- **Safeguards:**
  - 95% intervals are bootstrap intervals that resample whole slates.
  - Benjamini–Hochberg at q = 0.10 is applied across all 125 priced cells with 50+ bets (10,000 slate resamples each).
  - 9 cells survive, all the same signal: the full-game spread at 4+ points off the opener (gap 4–6, 6–8, the spread4 and spread6 tiers, scenarios D and E, the gap 4+ underdog side, and two 6+ splits). The spread6 tier survives only just (p = 0.007 against a cut-off of 0.007); with fewer resamples it fell either side, so treat it as borderline.
  - Cells under 50 bets are flagged insufficient.
  - Cells that split on where the close went use information unavailable at bet time. They are labelled diagnostic and are not tested.
  - Pushes are counted and excluded from hit rates.

## Executive summary

**The strongest demonstrated capability:**
- ARCHR's full-game spread number knows something the **opening** spread doesn't when the two disagree by 4+ points, most of all when the gap means taking the underdog because ARCHR projects a closer game.
- It holds in both seasons (2025-26 174–117, 2026-27 90–57 at 4–6 points) and survives the multiple-comparison correction.
- It is worth **+14% to +21% at DraftKings' quoted opening prices**.

**What breaks or weakens it:**

1. **Much of the edge is gone by the close: about half of it at 4–6 points, all of it at 6+.**
   - The line moves toward ARCHR 71–87% of the time on these games.
   - Against the close, the 4–6 point group still goes 57% (+8.8%, interval −1% to +18%).
   - The 6+ group is a coin flip (66–67 on the same games, −5.3%).
   - Whether the opener could actually be bet when ARCHR's read was ready is **unverified**, so the executable edge lies somewhere between the open and close numbers.
2. **A feed error inflated the neutral-site tiers.**
   - 167 opening spreads (78 of them at neutral sites) name a different favorite from the opening moneyline. The moneyline agrees with the close, so the spread's sign or team order is wrong in the feed.
   - On clean openers:

     | Tier | As shown | Clean openers |
     |---|---|---|
     | Neutral 6+ | 50–14 | 18–10 (28 games: insufficient) |
     | First-half neutral 6+ | 44–20 | 16–12 |

   - The non-neutral 6+ tier barely moves: 84–49 clean, against 89–49 as shipped.
3. **ARCHR is not more accurate than the opener on average.**
   - On clean games its margin miss is 9.066 points, against 9.031 for the DraftKings open and 8.960 for the close.
   - The earlier "v6 9.065 vs open 9.088" comparison included the bad openers.
   - Its value is in the tails, where it disagrees a lot. It is not a better line overall.

**The weakest:**
- **Moneylines.** ARCHR's win probabilities are worse than the no-vig price (Brier 0.1878 vs 0.1853 at the open). Its moneyline side loses 5.8% at quoted prices, and no odds bucket is reliably positive.
- **Model-favored underdogs to win outright:** 198–224, −0.5%. This is not a predictive category.
- **Totals:** not significant at any gap.
- **First halves:** no better than the full game in the same games, and they can't be priced.
- **Buying alternate-line protection:** shrinks the edge.

| Finding | Classification |
|---|---|
| FG spread, ARCHR side when 4+ points off the **opener** (4–6: 264–174, 6–8: 77–44) | **Validated**: both seasons, survives BH, at quoted prices. Its thresholds were chosen with both seasons visible |
| The same games' edge at the **close**; and whether the opener was bettable in time | **Promising but unvalidated** (4–6 gap to close 245–184, interval includes 0) |
| Scenario E: ARCHR projects a 4+ point closer game, take the underdog's spread (298–185, +17.2%) | **Validated** (same signal as above, seen from the underdog side) |
| Scenario D: ARCHR has the favorite winning, but by 2+ less (underdog spread 726–540, +9.2%) | **Validated**: both seasons, survives BH |
| Neutral-site 6+ tier (shown as 50–14) | **Rejected as shown**: a data artefact. Clean: **insufficient data** (18–10) |
| Neutral-site 4–6 bin (clean: 49 games at 69.4% in 2025-26, 34 at 70.6% in 2026-27) | **Promising but unvalidated** (small, and the bin was drawn with both seasons) |
| Spread 2–3 point bin (+6.1%, but 2026-27 89–82) | **Inconclusive**: did not replicate |
| Moneylines in every odds bucket | **Rejected** (−5.8% overall; ARCHR's probabilities lose to the no-vig price) |
| Model-favored underdogs to win outright (scenario C moneyline) | **Rejected** |
| −117 vs +127 at the same model edge | **Inconclusive / insufficient data** (27–123 bets per cell, no consistent pattern) |
| Totals at any gap (4–6: +4.5%, 6–8: +5.6%) | **Inconclusive** (intervals include 0; 0–1 is −6.8%) |
| First half beats the full game | **Rejected** on outcomes (FG covered 1.3 pts more often on the same games); **insufficient data** on prices |
| Buying alternate protection improves value | **Rejected** on outcomes (excess hit rate falls from +11.1 to +6.2–6.6 points); no executable quotes |
| The edge survives aggregation (paper) | **Promising but unvalidated**: it compounds arithmetically, but so does any error in the edge, and it rests on unverified openers |
| ARCHR's normal-curve probabilities (Φ) | **Rejected as calibrated**: 2–10 points over-confident; the empirical bins are what hold up |

## 1. Accuracy against the market before any bet

These are clean openers, 5,572 games. "Miss" is the mean absolute error in points.

| | ARCHR v6 | DK open | DK close |
|---|---|---|---|
| Margin miss, both seasons | 9.066 | 9.031 | 8.960 |
| Margin miss, 2026-27 | 9.603 | 9.618 | 9.505 |
| Total miss, both seasons | 13.479 | 13.429 | 13.234 |
| 1H margin miss (× share) | 7.449 | 7.435 (open × share) | – |
| Moneyline Brier (5,375 games) | 0.1878 | 0.1853 (no-vig) | 0.1840 (no-vig) |
| Moneyline log loss | 0.5507 | 0.5443 | 0.5416 |

**The answer to "winners or margins":**
- ARCHR's margin is about as accurate as the opener overall and less accurate than the close.
- Its win probabilities are worse than the price.
- What it has is a better read on *some* games: when it disagrees by 4+ points, the result lands on its side of the opener 60–64% of the time.
- Even then, only 36–43% of the disagreement shows up in the result on average ("captured" in the tables). The number points the right way but overstates how far.
- So ARCHR predicts **margins relative to the spread, in a minority of games**. It does not predict outright winners better than the market.

## 2. Market by odds bucket

ARCHR's side in every game, at DraftKings' opening price. The full bucket matrix, with no-vig probability, actual minus expected wins, CLV, both seasons and calibration, is in the tables file, sections 1–2.

| Market | Bets | Hit | Avg implied | ROI at quoted price (95%) | CLV | 2025-26 / 2026-27 ROI |
|---|---|---|---|---|---|---|
| FG moneyline | 5,375 | 48.8% | 50.3% | −5.8% (−9 to −2) | +0.007 prob. | −6% / −3% |
| FG spread | 5,572 | 52.9% | 52.5% | +0.7% (−1 to +3) | +0.37 pts | −0% / +6% |
| FG total | 5,559 | 51.9% | 52.4% | −1.0% (−4 to +2) | +0.76 pts | −1% / +1% |
| 1H spread (proxy, outcome only) | 5,572 | 51.7% | no price | – | – | – |
| 1H total (proxy, outcome only) | 5,559 | 51.5% | no price | – | – | – |
| 1H moneyline (half-time leader) | 5,572 | 65.8% (market favorite: 66.0%) | no price | – | – | – |
| Alternate spreads / totals | – | see section 5 | no price | – | – | – |

**Moneylines:**
- No odds bucket from −1000 to +1000 has an interval above zero.
- The best are +130 to +159 (+7.9%, −3% to +19%) and +110 to +129 (+2.5%). Both are within noise and neither survives the correction.
- Favorites lose 3.6%; underdogs lose 7.9%.
- Beyond ±1000, ARCHR's side loses 19%.

**Spreads and totals:**
- Almost every quote is −125 to −110 or −109 to +109, so most of the requested buckets are empty for these markets, not merely thin.
- Splits:

  | Split | Hit | ROI |
  |---|---|---|
  | Underdog | 54.2% | +3.1% (+0 to +6) |
  | Favorite | 50.5% | −3.7% |
  | Neutral site | 54.6% | +4.0% |
  | Home side | 51.4% | −2.3% |
  | Away side | 53.8% | +2.4% |
  | Overs | 51.3% | −2.2% |
  | Unders | 52.6% | +0.4% |

**At equivalent odds, does a market outperform?**
- Near −110, the spread outperforms the total at the same gap: 4–6 points is +14.4% on spreads against +4.5% on totals.
- At moneyline prices near −110 (pick'em games), the moneyline does nothing.
- Only the spread market shows a demonstrated edge, and only at 4+ points.

**−117 vs +127:**
- Holding ARCHR's moneyline edge fixed, the two buckets show no consistent difference. With 27–123 bets per cell, every difference is noise.
- On spreads, sides DraftKings priced at −108 or better did worse at 6+ points than sides priced −109 to −125 (54.9% vs 64–72%). That hints that heavier juice on ARCHR's side means the book leans the same way. It is a single post-hoc split, so it is inconclusive.

## 3. Discrepancy

ARCHR's side at the open, clean openers, with ROI at quoted prices.

| Gap | Spread record | Spread ROI (95%) | 2025-26 / 2026-27 | Total record | Total ROI (95%) |
|---|---|---|---|---|---|
| 0–1 | 940–936 | −4.5% (−8 to −1) | 821–836 / 119–100 | 732–769 | −6.8% (−12 to −2) |
| 1–2 | 793–752 | −2.2% | 678–652 / 115–100 | 675–655 | −3.2% |
| 2–3 | 568–451 | +6.1% (+1 to +12) | 479–369 / **89–82** | 558–492 | +1.3% |
| 3–4 | 281–252 | +0.1% | 222–199 / 59–53 | 398–339 | +3.0% |
| 4–6 | 264–174 | **+14.4% (+6 to +23)** | 174–117 / 90–57 | 381–313 | +4.5% (−4 to +13) |
| 6–8 | 77–44 | **+21.2% (+6 to +37)** | 40–28 / 37–16 | 113–91 | +5.6% (−7 to +18) |
| 8–10 | 15–10 ⚠ | +14.7% | 6–2 / 9–8 | 23–13 ⚠ | +21.1% |
| 10+ | 10–5 ⚠ | +26.3% | 2–1 / 8–4 | 4–3 ⚠ | – |

**What this shows:**
- Bigger is better up to 8 points on spreads. Above 8 there are too few clean games to say.
- The 2–3 point bump did not repeat in 2026-27.
- Totals rise with the gap, but no bin is significant.

**The normalized gap** (gap ÷ ARCHR's own historical miss at that stage of the season: sigma 14.2 with under 4 games played, about 11.2 later):
- It orders results the same way the raw gap does: z 0.45–0.6 is +15.6%, z 0.6+ is +23.5% on 74 bets.
- It does not separate them better, so it adds nothing over raw points.

**What the big gaps are made of:**

| Gap | Non-conference | Line 15+ | Fewer than 4 games played | Close moved toward ARCHR | Captured |
|---|---|---|---|---|---|
| 4–6 | 65% | 27% | 8% | 54% | 0.36 |
| 6–8 | 83% | 46% | 11% | 73% | 0.43 |

- These are mostly non-conference mismatches, the "buy game" spot the non-conference scale targets.
- "Captured" is far below 1 everywhere: the model overstates its gap.
- Within 6+ points, both large lines (15+: 58–30) and smaller ones (under 15: 44–29) won. Games with 4+ played won (87–48), while the 26 early-season games are noise (15–11).
- The largest raw gaps (10+) were mostly the contradicted openers: data quality, not information. Once those are removed, the remaining 10+ games are too few to judge.

## 4. Favorite vs underdog scenarios

Lines are read as the favorite's margin, at the open, clean openers.

| Scenario | Best market | Record | ROI (95%) | Other markets |
|---|---|---|---|---|
| A: agree on a narrow favorite (line ≤ 4.5) | none | – | – | fav spread 907–972 (−7.5%); dog spread −1.6%; fav ML −6.8%; total side −0.3% |
| B: agree on a big favorite (10+), ARCHR 4+ bigger | fav spread | 36–24 ⚠ (60 bets) | +13.9% (−13 to +39) | fav ML 50–6 at −1000ish, −3.9% |
| C: ARCHR has the other team winning outright | dog spread | 237–200 | +2.2% (−6 to +10) | **dog ML 198–224, −0.5%**; fav spread −11.0% |
| D: ARCHR still has the favorite winning, by 2+ less | **dog spread** | **726–540** | **+9.2% (+4 to +14)** | dog ML 258–920, −17.1% |
| E: ARCHR 4+ points closer | **dog spread** | **298–185** | **+17.2% (+10 to +25)** | dog ML −12.1%; fav spread −26.4% |
| F: ARCHR 4+ points more one-sided | fav spread | 68–48 | +11.2% (−8 to +29) | fav ML +1.0% |

**What this shows:**
- The repeatable advantage is **ARCHR projecting a closer game than the book, taken on the underdog's spread** (D and E, both seasons, both survive the correction).
- The same games on the underdog moneyline lose: the information is about the size of the margin, not about who wins.
- The mirror image (F, more one-sided than the book) points the same way but is inconclusive at 116 bets.
- Totals carry nothing extra inside any scenario.
- **Model-favored underdogs are a predictive category against the spread, not outright.**

## 5. Alternate lines

There are no quotes, so this is outcome-only. It compares the hit rate of ARCHR's side if the line moved k points against the market baseline (every side's hit rate at the same move).

| Spread, ARCHR gap 4+ | −6 | −4 | −2 | 0 | +2 | +4 | +6 |
|---|---|---|---|---|---|---|---|
| ARCHR hit rate | 39.1% | 44.4% | 51.9% | 61.1% | 65.1% | 70.3% | 77.0% |
| Market baseline | 29.6% | 35.9% | 43.0% | 50.0% | 57.0% | 64.1% | 70.4% |
| Excess | +9.4 | +8.5 | +8.9 | +11.1 | +8.1 | +6.2 | +6.6 |

**Buying protection (k > 0):**
- It lifts the hit rate from 61% to 70–77%, but the excess over the baseline falls from 11.1 to about 6 points.
- A fairly priced alternate already charges for the baseline's rise, so buying points gives back roughly 40% of the edge before any extra alternate margin.

**Laying points for plus money (k < 0):**
- It keeps most of the excess (+8.5 to +9.7). That is better than buying protection, but still below the main line.

**Totals:** the excess sits flat at about +4 to +6 at every move, so there is nothing to gain either way.

**The one real quote, the moneyline (the spread moved to zero), on the same picks:**

| Picks | Spread | Same picks on the moneyline |
|---|---|---|
| Gap 4+ underdogs | 260–158, +18.2% (+10 to +26) | 103–315, −12.1% |
| Gap 4+ favorites | +6.3% | +1.0% |

So moving off the main line destroys the edge in the one place it can be measured with real prices. **Alternate-line protection raises the hit rate and lowers the value.** Executable alternate ROI remains insufficient data.

## 6. First half vs full game

Same games, same side: the full-game spread at the open against the first half at the proxy (open × 53.5%). Outcome-only, since no first-half price exists.

| Stratum | Pairs | FG cover | 1H cover | FG − 1H (95%) |
|---|---|---|---|---|
| all | 5,572 | 52.9% | 51.7% | +1.3 (−0.1 to +2.6) |
| gap 4–6 | 438 | 60.3% | 54.6% | +5.7 (+0.4 to +11.1) |
| gap 6+ | 161 | 63.4% | 58.4% | +5.0 (−3.9 to +13.8) |
| mismatch (line in top third) | 2,088 | 55.4% | 52.4% | +3.0 (+0.9 to +5.2) |
| fast pace | 1,858 | 55.1% | 52.7% | +2.4 (+0.1 to +4.7) |
| 2025-26 / 2026-27 | – | 52.4% / 55.6% | 51.2% / 53.7% | +1.1 / +1.9 |

**What this shows:**
- In no stratum (gap, neutral site, home/away, favorite/underdog, pace, matchup size, season) does the first half beat the full game. The full game is ahead or level everywhere.
- The same holds at the close: 51.4% vs 50.3%.
- A game's FG and 1H results on the same side correlate at 0.44, so the first half is mostly the same bet, not separate evidence.
- The 1H tiers' good records come from the full-game signal carried into the half, plus the neutral-site feed error (section 7). They are not a first-half strength.
- On accuracy, ARCHR's first-half number is no closer than the proxy (7.449 vs 7.435).
- And the proxy is not a line any book posts, so **whether the first half could be bet profitably is insufficient data**.

## 7. Opening vs closing line

**Verified:** the tier records shown in the app reproduce exactly from the same code: spread6 89–49 at the open and 70–68 at the close, and neutral6 50–14 / 34–30.

**Are the opening and closing samples the same games?** Yes, the same games with the side fixed at the open. 437 of the 438 clean 4–6 games have a usable close.

**Data quality** comes first:
- 167 opening spreads contradict their own opening moneyline. 36 of the 64 neutral6 games and 5 of the 138 spread6 games are among them; those went 32–4 and 5–0, with mean "CLV" of +12 and +17 points.
- Those openers could not have been bet as recorded.
- Clean records:

  | Tier | Open | Close | Change |
  |---|---|---|---|
  | neutral6 | 18–10 | 16–12 | – |
  | spread6 | 84–49 (+20.1%) | 66–67 (−5.3%) | – |
  | spread4 | 264–174 (+14.4%) | 246–191 (+7.4%, −2 to +16) | – |

**Does the line move agree with ARCHR?** Yes:

| Games | Line moved toward ARCHR | Mean move |
|---|---|---|
| All games where the line moved | 63% | +0.37 pts |
| Gap 4–6 | 71% | +0.78 pts |
| Gap 6–8 | 87% | +1.60 pts |

The close almost never reaches ARCHR's number (2–3% of 4+ gaps). The market moves toward ARCHR, but only part of the way.

**Does ARCHR find information before the market?** The direction of the moves says partly yes. The DraftKings close is still the most accurate number of the three, though, and ARCHR's agreement with later moves can't be separated from ARCHR and the market reacting to the same public box scores.

**Was the opening price really available?**
- This is unverified. ESPN's "open" is DraftKings' first posted line, with no timestamp, and ARCHR's daily read is built the morning of the slate from the previous day's results.
- On games where the line later moved toward ARCHR, part of that move may have happened before the read existed.
- Opening limits are also low.
- So the opening ROI is an upper bound, not an executable figure.

**After the market moves toward ARCHR:**
- Spread6 games that moved toward ARCHR went 67–34 at the open and 49–52 at the close.
- Spread4 went 156–81 at the open and 135–102 at the close.
- This is diagnostic only, because it splits on the future. The 6+ edge is spent once the market moves. Some of the 4–6 edge remains.

**Do any thresholds still predict at the close?** This is a fresh decision at the close, graded at closing prices:

| Gap to the close | Record | ROI (95%) | 2025-26 / 2026-27 ROI |
|---|---|---|---|
| 0–1 | 891–979 | −9.1% (−13 to −4) | – |
| 2–3 | 547–466 | +2.7% | – |
| **4–6** | **245–184** | **+8.8% (−1 to +18)** | +8% / +12% |
| 4+ neutral | 53–35 | +14.5% (−3 to +30) | – |
| 6+ | 72–69 | −3.2% | – |

The 4–6 band holds in both seasons but did not survive the correction (p = 0.03), so it is **promising but unvalidated**. 6+ against the close is **rejected**: a 6+ disagreement with the close is usually ARCHR missing something the market knows.

## 8. Confidence calibration

**ARCHR's normal-curve probability** (Φ of the gap ÷ sigma 11.37, fitted on 2025-26) is over-confident almost everywhere:

| Predicted spread cover | 2025-26 actual | 2026-27 actual |
|---|---|---|
| 60–65% | 53.0% | 51.9% |
| 65–75% | 60.9% | 66.2% |

- Totals show the same pattern.
- On the moneyline, it overstates its side by 1.5–15 points depending on the bucket.
- It should not be read as a probability without shrinking.

**The app's empirical confidence bins**, rebuilt from 2025-26 alone and checked on 2026-27 (clean openers):

| Bin | 2025-26 | 2026-27 | Holds? |
|---|---|---|---|
| spread 6+ non-neutral | 61.0% (59) | 64.9% (74) | yes |
| spread 4–6 non-neutral | 57.9% (242) | 58.4% (113) | yes |
| spread 4–6 neutral | 69.4% (49) | 70.6% (34) | yes, small |
| spread 6+ neutral | 60.0% (20) | 75.0% (8) | insufficient |
| spread 2–3 | 56.5% (848) | 52.0% (171) | **no** |
| spread 0–1 / 1–2 | 49.5% / 51.0% | 54.3% / 53.5% | coin flip; 2026-27 noise |
| total 6+ | 54.9% (173) | 60.8% (74) | direction yes, not significant |
| total 4–6 | 55.2% (553) | 53.9% (141) | marginal |
| total 2–4 / 0–2 | 53.4% / 49.5% | 54.0% / 50.6% | yes / coin flip |

The empirical bins are honest where they have games. The neutral 6+ bin as shipped (78, "Strong") rests on the feed error.

## 9. Aggregation (paper only)

**Method:**
- Legs are ARCHR's spread sides at the open from different games on the same slate.
- Every pair and triple per slate is formed.
- Payout is the product of the legs' quoted prices, which is how a standard multi-leg ticket pays. It is not a quoted same-game price.
- Nothing here is a selection.

| Legs from | Legs | Combos | Joint hit | Single rate^k | No-vig expected | ROI (95%) |
|---|---|---|---|---|---|---|
| gap 4+ | 1 | 598 | 61.0% | – | 50.3% | +15.9% |
| gap 4+ | 2 | 2,537 | 36.6% | 37.3% | 25.2% | +32.2% (+12 to +53) |
| gap 4+ | 3 | 9,692 | 21.3% | 22.7% | 12.7% | +46.0% (+0 to +101) |
| all games | 2 | 181,120 | 28.1% | 28.0% | 25.2% | +1.8% (−3 to +7) |

**What this shows:**
- **Same-slate legs do slightly worse than independence would predict** (36.6% vs 37.3%, 21.3% vs 22.7%). Days when the model is wrong are wrong together.
- ARCHR's spread and total sides in the same game are close to independent (correlation 0.017).
- **The edge compounds arithmetically, and so does every error in it.**
  - At the open's 61% single rate, a 2-leg ticket returns about +35%.
  - At the close's rate for the 6+ group (49.6%), the same ticket loses about 10%.
  - Because the realistic single rate sits somewhere between the two (section 7), aggregation multiplies that uncertainty.
- **Variance:**
  - Singles run at 0.93 units of SD per ticket with a 10.4-unit worst drawdown.
  - Triples run at 2.94 SD with a 17.8-unit drawdown, on a quarter as many tickets.
- **Classification: promising but unvalidated.** The aggregated ROI is only as real as the single-leg edge at an executable price.

## 10. Limits and what to track from now on

**Limits:**
- No first-half or alternate quotes.
- No opening timestamps: the opener may predate ARCHR's read, and its limits are unknown.
- DraftKings only, via ESPN.
- 197 openers have no moneyline, so they could not be checked for the sign error.
- Totals have no equivalent consistency check: 10 clean games moved 10+ points, and they stayed in.
- No untouched season: 2026-27 shaped v5, v6 and the tier cut-offs.
- 2024-25 has no prices.
- Big-gap cells are small (6–8 points: 121 games).
- Sigma assumes a normal miss.

**Prospective tracking needed to settle the open questions** (proposals; none are built):

1. **The decision line.** Store the line and price at the moment each lean is published, plus the close, for every game. This turns "between the open and the close" into a measured executable record.
2. **First-half and alternate quotes.** Snapshot NCAAB first-half and alternate lines from the existing odds feed where the provider carries them (`OddsSnapshot.isAlternate` exists for this). Until then, first-half ROI and alternate ROI stay insufficient data.
3. **Sign check on ingest.** Reject or flag any spread whose favorite contradicts the moneyline.
4. **Freeze the rules now.** Spread gap 4+ at the decision line; the neutral 4–6 band; gap to the close 4–6. Grade from Dec 9, 2026 with no re-tuning, and judge after at least 300 bets per rule. That is about two months for the 4+ tier.
5. **Report CLV at the decision line** for every lean.

**Fixes these findings point to** (they change production behaviour, so they wait for your approval):
- Rebuild the tier records and the confidence bins without contradicted openers. This affects neutral 6+, which shows 50–14 and 78 "Strong", and its first-half twin, which shows 44–20.
- Correct "v6 beats the opener" in `docs/cbb-sos-metrics-study.md`.
- Live plays are graded against the current line from the odds feed, not ESPN's opener, so the live picks themselves are not touched by the feed error. The records and confidence scores shown beside them are.

## Direct answers

- **Outright winners or margins?** Margins relative to the spread, in the minority of games where ARCHR disagrees by 4+ points. Its winner probabilities are worse than the market's.
- **At equivalent odds, does a market outperform?** Near −110, the full-game spread outperforms totals at the same gap. Moneylines at comparable prices do not. No market outperforms across the board.
- **Does alternate-line protection add value?** No. On outcomes, buying points gives back about 40% of the excess. On the one real quote (the moneyline), moving the line removes the edge. It only raises the hit rate.
- **Are model-favored underdogs predictive?** Against the spread, yes: D and E, both seasons, survive the correction. Outright, no: 198–224 when ARCHR has the underdog winning, −0.5%.
- **Does the first half beat the full game after controlling for price?** No. On the same games the full game covers as often or more in every stratum, and there is no first-half price to control for.
- **Which signals hold on untouched future games?** None can be confirmed yet: there are no untouched games. On the 2026-27 check, the spread gap of 4+ at the open holds (90–57 at 4–6, 37–16 at 6–8), as does the neutral 4–6 band (70.6%, small). The gap to the close of 4–6 holds directionally (+12%).
- **Is there enough evidence of a repeatable advantage over sportsbook pricing?** Against DraftKings' opener on full-game spreads with a 4+ point gap: yes, statistically. Against an executable price: not yet. About half the 4–6 point edge and all of the 6+ edge are gone by the close, opener availability is unverified, and the one clean way to settle it is the decision-line tracking above.
