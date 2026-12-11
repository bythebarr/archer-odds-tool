# College basketball: schedule strength and a metrics scan against the open (2026-12-09)

**Questions**
1. Is the schedule-strength adjustment as accurate as it can be?
2. Beyond the four factors, does any box-score metric or style matchup find an edge against DraftKings' opening line, which is where the best plays win?
3. Do teams' own first-half tendencies (fast and slow starters) beat the flat first-half share?

**Data.** The ESPN cache (`scripts/cbb-4f-backfill.ts`), nothing downloaded. 2024-25 serves as last season; 2025-26 (4,738 games) and 2026-27 to Dec 7 (1,001 games) are scored. Every number uses games before each day only.

**Scripts**
- `scripts/cbb-sos-study.ts` replays the seasons (v5 as shipped, or with `CBB_STUDY` changing the ratings; `CBB_METRICS=1` adds each team's metric profile).
- `scripts/cbb-sos-study.py` compares the variants; `scripts/cbb-metrics-scan.py` runs the scan.
- `computeRatings`'s `study` options are off by default: the model is unchanged.

## 1. Schedule strength: today's method is the best of those tried

The ratings already adjust the way KenPom does: each game's efficiency × league average ÷ the opponent's adjusted rating, solved to a fixed point, home court taken out first, every game weighted the same and full margins counted.

| Variant | Spread miss vs final, 2025-26 / 2026-27 (change) | Plays 4+ at the open |
|---|---|---|
| **v5 as shipped** | 8.967 / 9.591 | neutral6 51-13, spread6 77-48, spread4 231-169 |
| Recent games count more (half-life 30 days) | +0.205 / +0.428 | 68.5%, 57.6%, 55.5% |
| Recent games count more (half-life 90 days) | +0.022 / +0.072 | 83.1%, 58.5%, 58.1% |
| Blowouts capped at 30 pts per 100 possessions | +0.127 / +0.156 | 74.4%, 62.5%, 53.5% |
| Blowouts capped at 50 | +0.008 / +0.005 | 84.2%, 57.9%, 59.2% |
| Additive opponent adjustment | −0.002 / +0.010 (noise) | 79.4%, 63.3%, 58.5% |

- **Every game counts, at full margin.** Discounting older games or blowouts made the line worse in both seasons, and the plays didn't improve. The market prices blowouts as real information too.
- **Additive and multiplicative adjustment are the same within noise.** Kept as is.

## 2. Metrics scan against the open

Fourteen metrics per team from ESPN's box scores, offense and allowed, adjusted for opponents: 3-point attempt rate, 3P%, 2P%, FT%, FT rate, assist rate, steal rate, block rate, foul rate, share of points in the paint, fast-break points, points off turnovers, first-half share of points, and minutes held by the top five players. Each became a matchup edge, a style clash (an offense's strength meeting the defense's weakness) and a total. Named style matchups were added: 3-point-heavy offense against a defense that allows threes, turnover-prone offense against a ball-hawking defense, offensive rebounding against weak defensive rebounding, and tempo clash.

**Test:** does the feature explain what the opening line missed, with the same sign and past two standard errors in both seasons? With about 45 features, about 0.05 would pass by chance.

- **Almost nothing passes.** Steals, blocks, assists, fouls, paint points, fast breaks, depth and the style clashes all priced in by the open.
- **Two pass:**
  - **3-point shooting luck (spread):** r −0.045 / −0.069 with the open's miss. A team that has been shooting hot from three, or whose defense has seen opponents shoot cold, is over-rated by the open and by v5. Fading it wins. KenPom found the same: 3P% runs regress.
  - **2P% (total):** r −0.040 / −0.081, but the fitted correction made totals worse out of sample (+0.020 to +0.028). Dropped.

**The 3-point luck correction, fit on one season and scored on the other:** v5 margin − 0.07 × (each side's 3P% edge, offense plus what the opponent allows). Its typical size is 0.5 points, at most about 2.

| Scored on | Final miss | v5 plays 4+ at the open | With the correction | Shuffled feature beats it |
|---|---|---|---|---|
| 2026-27 (fit on 2025-26) | 9.591 → 9.565 (−0.027 ± 0.018) | 148-89 (62.4%) | 164-89 (64.8%), +14.5 units | 0.5% of 200 shuffles |
| 2025-26 (fit on 2026-27) | 8.967 → 8.962 (−0.005 ± 0.007) | 211-141 (59.9%) | 249-154 (61.8%), +21.5 units | 4.0% |

- **It holds in both directions:** more plays, at a higher rate. A shuffled version of the same feature almost never does as well.
- **As a line, the gain is small and within noise.** It's a play-finder more than a better line.
- **Shipped as v6 on 2026-12-09** (section 4).

## 3. First half: fast and slow starters

Each side's first-half share of its points (and what its opponent allows), applied to v5's projection, against the flat 53.5% / 46.8%:

| Season | Margin r | Miss flat → with splits | Total r | Miss flat → with splits |
|---|---|---|---|---|
| 2025-26 | +0.047 | 7.422 → 7.469 | +0.059 | 8.053 → 8.083 |
| 2026-27 | +0.005 | 7.618 → 7.800 | +0.010 | 8.149 → 8.384 |

**Team first-half tendencies are noise.** Using them makes the first-half number worse. The flat share stays.

## 4. v6: 3-point luck on the spread (shipped 2026-12-09)

**What changed**
- `computeRatings` adds each team's 3P% (`tp3`) and what its opponents shoot (`tp3D`), per game and averaged, adjusted for the opponents' other end: the study's own form.
- `fourFactorsRead` adds `THREE_LUCK` (−0.073) × the 3P% edge to the margin, after the scale, from the spread ratings. The total is unchanged. The breakdown lists it as "3-point luck".
- The first-half number is the full game × 53.5%, so it carries the correction too.
- The daily box-score pull re-fetches this season's box scores stored before 3-point attempts were kept (2026-12-04), up to 3,000 a run, so the 3P% reads every game.

**Checks**
- **The shipped read matches the study.** `scripts/cbb-sos-study.ts` now writes the read exactly as the board makes it (`v6` in its rows). Less the luck, it equals the v5 rebuild to 0.0000 points in all 5,739 games.
- **The constant.** Refit on the shipped feature: −0.068 (2025-26), −0.086 (2026-27), −0.074 pooled. Each season's fit, scored on the other:
  - 2026-27: miss 9.591 → 9.564; plays 4+ off the open 148–89 → 165–89.
  - 2025-26: miss 8.967 → 8.960; plays 211–141 → 254–159.
- **The first half:** first-half spreads 4+ off the proxy went 327–262 → 374–282 with the shipped constant. Neutral 6+ and non-neutral 4+ with each season's fit scored on the other: 279–227 → 326–243. The neutral 6+ tier gave back two games; the non-neutral 6+ band now holds in both seasons and became a tier (`docs/cbb-plays.md`).

**Against the books, 5,739 games with both DraftKings lines** (spread, mean miss against the final)

| | 2025-26 (4,738) | 2026-27 (1,001) | Both |
|---|---|---|---|
| v5 | 8.967 | 9.591 | 9.076 |
| **v6** | **8.960** | **9.563** | **9.065** |
| DraftKings open | 8.963 | 9.683 | 9.088 |
| DraftKings close | 8.863 | 9.461 | 8.968 |

Both tables count the contradicted openers (corrected figures below them).

| Plays at the open (spread, 4+ off) | Record | ROI at −110 | At the close |
|---|---|---|---|
| v5 | 359–230 (61.0%) | +16.4% | 311–278 (52.8%) |
| **v6** | **413–243 (63.0%)** | **+20.2%** | **359–297 (54.7%)** |

- ~~v6 beats the opening spread as a line, by 0.023 points a game.~~ **Corrected 2026-12-09: it doesn't.** The table above includes 59 opening spreads that contradict their own opening moneyline (a feed error with the teams swapped: `src/lib/cbb/lineIntegrity.ts`, `docs/cbb-market-audit.md` data quality). Without them (5,680 games) the open misses by **9.031** and v6 by **9.061**: the open is 0.030 better, the close (8.968) better still. Without them the v6 plays 4+ off the open are **370–236 (61.1%, +16.6% at −110)**, and 332–274 (54.8%) at the close.
- **The edge is in the plays.** 67 more plays at a higher rate, about +36 units on 1-unit bets over the two seasons. They win at the close too now: 54.7%, above the 52.4% a −110 bet needs.

## 5. Also checked after v6

Every metric in section 2 was scanned again against v6's misses:
- **3-point luck is fully absorbed:** its correlation with v6's miss is +0.003 / −0.009.
- **Assist rate** (a team that assists more of its baskets) is the strongest thing left against the model's miss (r +0.08 / +0.06), and it makes the line a little better (−0.025 / −0.017 points out of sample). But the open already prices it (r +0.02 / −0.02), and it cost plays in both seasons (4+: 165–91 → 146–78; 248–152 → 215–136). It moves the model toward the books rather than past them, so it isn't shipped.
- **Totals:** free-throw rate and foul rate pass the model's miss in one season only; out of sample they made the total 6+ plays worse or no better. Nothing ships on the total.

## 6. RPI, NET and record (checked 2026-12-11)

**Question.** Do the NCAA's selection rankings, or a team's win-loss record, know something the model and the opening line don't?

- **RPI** is public arithmetic on results, so it was rebuilt from the cached ESPN scoreboards (Division I games only, before each day): 25% weighted win percentage (road wins ×1.4, home wins ×0.6, home losses ×1.4, road losses ×0.6), 50% opponents' win percentage, 25% opponents' opponents'. A sanity check on 2025-26 through Mar 8: values run 0.33 to 0.69, with Michigan, Duke and Arizona on top.
- **NET** can't be rebuilt. Its results half (the Team Value Index) isn't published, and past daily NET rankings aren't freely archived. Its other half is adjusted net efficiency, which is already v6's base (section 1).
- **Tested:** RPI, SOS (RPI's schedule part) and weighted win percentage, away minus home, against what the opening line and v6 missed. 5,680 games (2025-26 and 2026-27 to Dec 7), contradicted openers left out. Script: `scripts/cbb-rpi-study.py`.

| Feature | Season | vs the open's miss (r ± SE) | vs v6's miss |
|---|---|---|---|
| RPI | 2025-26 | −0.004 ± 0.015 | +0.039 ± 0.015 |
| RPI | 2026-27 | −0.081 ± 0.032 | −0.004 ± 0.032 |
| SOS | 2025-26 | +0.001 ± 0.015 | +0.044 ± 0.015 |
| SOS | 2026-27 | −0.058 ± 0.032 | −0.013 ± 0.032 |
| Weighted win % | 2025-26 | −0.006 ± 0.015 | +0.020 ± 0.015 |
| Weighted win % | 2026-27 | −0.046 ± 0.032 | +0.009 ± 0.032 |

**Nothing passes** (same sign, past 2 standard errors, in both seasons). The signs flip between seasons.

**Fit on one season, scored on the other** (v6 + b × feature):

| Feature | Fit → scored | Spread miss | Plays 4+ off the open |
|---|---|---|---|
| RPI | 2025-26 → 2026-27 | 9.601 → 9.618 | 146–86 → 121–79 |
| RPI | 2026-27 → 2025-26 | 8.950 → 8.950 | 224–150 → 227–154 |
| SOS | 2025-26 → 2026-27 | 9.601 → 9.653 | 146–86 → 133–89 |
| SOS | 2026-27 → 2025-26 | 8.950 → 8.952 | 224–150 → 229–151 |
| Weighted win % | 2025-26 → 2026-27 | 9.601 → 9.607 | 146–86 → 137–76 |
| Weighted win % | 2026-27 → 2025-26 | 8.950 → 8.950 | 224–150 → 221–145 |

- **Not shipped.** None of them makes the line better out of sample; RPI and SOS make it worse.
- **Units on the plays, both directions added, against 200 shuffles of the same feature:**
  - RPI: −18.7 units (93% of shuffles do as well).
  - SOS: −12.4 (90%).
  - Weighted win %: +4.5 (6%). It trims plays (146 → 137 wins; 224 → 221) at a slightly higher rate.
- **Weighted win % misses the bar.** v6's 3-point luck shipped at 0.5% and 4% of shuffles, with more plays at a higher rate and a feature that passed the miss test in both seasons. Win % passes neither the miss test nor the line test, and 6% across three features tried is what chance gives. Recorded here to re-check at season's end, not shipped.
- **Why that fits.** RPI and the NET's results half judge who won, built for tournament selection. Margins against opponent-adjusted efficiency already hold that information, and more: a 2-point win and a 30-point win count the same in RPI.

## Not testable from free box scores

Shot location beyond paint points (rim, mid-range, corner threes), lineups and on/off, injuries before tip, experience and height as they stood on game days, referee crews, and travel. These would need other data.
