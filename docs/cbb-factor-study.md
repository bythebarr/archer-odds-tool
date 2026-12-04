# College basketball: which matchup factors matter

**Question.** The analytics literature (Dean Oliver, KenPom, T-Rank) names categories that decide college basketball games. Which of them actually predict results in our data? Which does the closing line already price in? And which should change the four-factors model?

**Data.** All of this comes from ESPN's free game summaries: every Division I game's box score and its DraftKings closing line.

| Season | Use | Games read | With a close |
|---|---|---|---|
| 2025-26 (Nov 3 – Apr 6) | Find and fit | 5,113 | 4,738 |
| 2026-27 (Nov 3 – Dec 3) | Test only: nothing was fitted on it | 822 | 822 |

**No lookahead.** Every factor uses games before that day only. A first run found a lookahead bug: running totals were read after later games had been folded in. That run gave a "recent form" factor beating the close 76% of the time. The bug was fixed (each row now takes a snapshot at read time) before any result below was looked at.

**Reproduce:** `scripts/cbb-4f-backfill.ts` caches the summaries, then `scripts/cbb-factor-study.ts <cache> <from> <to>` runs the study.

## The three questions per factor

Each factor is oriented so positive favors the away team. For example, the shooting battle is the away offense's edge minus the home offense's.

1. **Predicts the result?** Its correlation with the final margin. This is how much it matters in basketball.
2. **Beyond the model?** Its correlation with what the four-factors model missed (actual − projected margin). This asks whether the model under-uses it.
3. **Against the close?** Its correlation with the margin against the closing spread. This asks whether the market misprices it. The table also shows the cover rate when backing the side the factor favors, in the fifth of games where it is strongest.

## Side factors, 2025-26 (4,738 games with a close)

| Factor | r(result) | r(beyond model) | r(vs close) | Strongest fifth vs close |
|---|---|---|---|---|
| Model margin | **0.59** | 0.03 | −0.00 | 49.1% |
| Adjusted efficiency margin | **0.58** | 0.03 | −0.00 | 49.8% |
| Oliver-weighted factor edge | **0.58** | 0.04 | −0.00 | 50.2% |
| Four-factor battles won | **0.49** | 0.06 | 0.02 | 49.0% |
| Shooting battle (eFG%) | **0.48** | −0.01 | −0.02 | 46.3% |
| Offensive rebounding battle | **0.39** | **0.08** | 0.02 | 49.0% |
| 2P% defense | 0.36 | 0.04 | 0.01 | 48.5% |
| Turnover battle | 0.31 | 0.04 | 0.01 | 50.4% |
| Opponents' 3P% ("3-point defense") | −0.20 | **0.06** | 0.01 | 51.8% |
| Own 3P% | 0.18 | **−0.07** | −0.04 | 47.3% |
| Free-throw rate battle | 0.15 | 0.03 | 0.01 | 51.6% |
| Own FT% | 0.11 | 0.01 | 0.01 | 50.8% |
| Recent form (last 5 vs rating) | 0.11 | 0.02 | 0.02 | 50.1% |
| Close-game luck (≤5-pt record vs .500) | −0.10 | −0.01 | 0.01 | 50.4% |
| 3-point attempt rate | 0.05 | 0.03 | −0.00 | 48.6% |
| Opponents' FT% | −0.04 | 0.03 | 0.01 | 50.4% |
| Rest days | −0.01 | −0.01 | −0.02 | 48.6% |

With about 4,700 games, |r| ≈ 0.03 is two standard errors. With this many factors, anything under about 0.05 should be read as noise.

**Totals, 2025-26.** Model total r = 0.45 with the final total; tempo r = 0.37. Beyond the model, three factors push the other way:

- the combined shooting battles: r = −0.11;
- combined opponents' 3P%: r = −0.09;
- the model total itself: r = −0.08 (it overshoots at the extremes).

None correlates with the total against the close: every |r| ≤ 0.02.

## What it says

1. **What matters, in order:** efficiency margin (the four factors combined), then shooting, offensive rebounding, 2-point defense and turnovers. Free-throw rate matters least of the four factors. This matches Oliver's ordering and KenPom's regression.
2. **The market knows all of it.** No factor correlates with the margin against the close beyond |r| = 0.04. No "strongest fifth" cover rate's range sits clear of 50%. These categories decide games, and the closing line prices them in.
3. **Three-point "defense" is mostly luck, as KenPom found.** A defense whose opponents have shot poorly from three keeps scoring as if it were better than it is: the model over-rates it, r = +0.06 beyond the model. A team that has shot well from three is over-rated too (r = −0.07). Hot and cold 3P% runs regress. 2-point defense is the more reliable signal (r = 0.36 with the result, against −0.20 for opponents' 3P%).
4. **Offensive rebounding is under-weighted by efficiency alone** (r = +0.08 beyond the model, the largest of any factor). Shooting is already fully in efficiency (−0.01).
5. **Recent form, rest, close-game luck, FT% luck, 3-point attempt rate:** nothing beyond the model, nothing against the close. These are popular angles with no support here.
6. **Home court.** At true home sites the model missed home teams by +0.4 pts on average (2025-26). That means the 3-point home-court constant is about right. This season's early +2.2 comes from November buy games and isn't a signal yet.

## Changes to the model (v3), fitted on 2025-26, tested on 2026-27

The model's misses (actual − projected) were regressed on the four battles for the margin, and on combined opponents' 3P% and the shooting battles for the total. Fewer inputs were preferred. The fitted constants are `MARGIN_ADJ`, `TOTAL_OPP3_ADJ` and `TOTAL_EFG_ADJ` in `src/lib/cbb/fourFactors.ts`:

| Correction | Points |
|---|---|
| Shooting battle | −0.43 per D1 spread (already counted in efficiency) |
| Turnover battle | +0.35 |
| Offensive rebounding battle | +0.77 |
| Free-throw rate battle | +0.26 |
| Total, opponents' 3P% | −23.4 × (both defenses' opponents' 3P% − twice the league's). Two defenses whose opponents shot 2 points cold each add about +0.9 to the total. |
| Total, combined shooting battles | −1.15 per D1 spread |

**Out of sample (2026-27, 822 games):**

| | v2 | v3 | Closing line |
|---|---|---|---|
| Margin, mean absolute miss | 10.39 | **10.21** | 9.63 |
| Total, mean absolute miss | 13.58 | **13.31** | 12.96 |

The richer version with every factor did slightly better in-sample but no better out of sample, so the extra inputs were dropped. Recent form, rest and close-game luck added nothing.

The breakdown shows each correction in points: efficiency alone, then the factor matchup, then 3-point luck.

## The favorite flag: the one result that holds up

The four-factors model flags a market favorite that "loses the factors": it wins 3 or fewer of the 8 battles, or splits 4–4 with the weighted edge clearly the other way. That rule was set before any result was seen.

| Season | Flagged | Favorite covered | Against it hit | Other favorites covered |
|---|---|---|---|---|
| 2025-26 | 742 | 44.6% | **55.4% (51.8–58.9)**, ROI +5.1% | 48.9% of 3,996 |
| 2026-27 (out of sample) | 137 | 43.1% | **56.9% (48.6–64.9)**, ROI +8.0% | 46.1% of 685 |
| Both | 879 | 44.4% | **55.6% (52.3–58.9)** | |

- **It has held up so far.** It's the only factor or rule tested here whose range clears 50% in the large season, and it held direction and size on the season it wasn't tuned on.
- **It is still short of proof.** The combined range's low end (52.3%) sits right at the −110 break-even (52.4%), and the season-two sample is small.
- **What's changing:** it is now a tracked call (`cbb4f:flag`, the underdog), recorded before tip each day and graded against the close. The forward record decides it.

**Two other observations:**

- **High-confidence spread leans did worse, not better,** in both seasons: 45.8% of 177 in 2025-26 and 42.5% of 40 in 2026-27. That's consistent with the market pricing what the factors see. The tier rules aren't changed on one look; the forward record will show it.
- **v3's called totals** hit 60.3% of 136 in 2026-27, but 50.5% of 297 in 2025-26. There's no edge, and the smaller season's figure is noise.

## Not tested here

These need data the free box score doesn't carry:

- **Experience, height and roster continuity** (KenPom's): ESPN rosters have height and class for the current season only, not as they stood on past game days.
- **Injuries and lineups**, travel distance and altitude, referee crews.

Published work on experience and continuity is mixed: Neil Paine found the two decoupled in the transfer-portal era.

## Sources

- Dean Oliver, *Basketball on Paper* (2004): the four factors and their weights.
- KenPom: ["Defense has little control over opponents' 3P%"](https://kenpom.com/blog/defense-has-little-control-over-opponents-3p/) and ["one last post on 3P defense"](https://kenpom.com/blog/one-last-post-on-3p-defense/).
- KenPom, [home-court advantage](https://kenpom.com/blog/?p=146), and Chart Shots, ["The Long Arc of Home-Court Advantage"](https://medium.com/chart-shots/the-long-arc-of-home-court-advantage-dc54c591bb7f).
- Neil Paine, [experience and continuity in recent Sweet 16s](https://neilpaine.substack.com/p/this-is-one-of-the-best-and-the-most).
- The Power Rank, [guide to predictive college basketball analytics](https://thepowerrank.com/cbb-analytics/).
