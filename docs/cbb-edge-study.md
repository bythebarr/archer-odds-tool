# College basketball: what the close knows that we don't

**Questions**
- How do the four-factors first-half lines and leans do against the books?
- Where the books are a little closer than we are, what are they seeing that we aren't?
- Is there a flaw we could fix to get past them?

**Data.** Cached ESPN data (scripts/cbb-4f-backfill.ts's cache); nothing was downloaded.
- 2025-26: 4,738 games with a DraftKings close.
- 2026-27 through Dec 6: 987 games.
- 2024-25: ESPN kept no closes, so it serves as "last season" for 2025-26 and as a third season of finals.

**Scripts**
- `scripts/cbb-edge-study.ts` builds the rows, with four-factors ratings from the games before each day only.
- `scripts/cbb-edge-study-audit.py` and `scripts/cbb-edge-study-fixes.py` run the tests.
- Every fix is fit on one season and scored on another.

## 1. First half

No book in our free feed posts first-half lines. "The close" here is the full-game close × the first-half share (53.5% of the margin, 46.8% of the total).

| Season | 1H spread miss: ours / proxy | 1H total miss: ours / proxy | Our side of the proxy won |
|---|---|---|---|
| 2025-26 | 7.46 / 7.38 | 8.06 / 7.96 | 50–51% at every gap size |
| 2026-27 | 7.86 / 7.52 | 8.17 / 8.01 | 45–51% |

- **The leans don't beat the proxy.** At 3+ points off it, our first-half side won 54.6% of 260 games last season but 49.0% of 247 this season. That gap carries no edge.
- **A flat share is right.** Making the share depend on game size (blowout or close game) didn't beat it out of sample. The first-half total share does rise from 46.5% to 48.7% as the spread grows, but the gain is under 0.03 points.
- **The first-half line is the full-game projection scaled.** Its accuracy rises and falls with the full game, so the full-game fixes below are the first-half fixes too.

## 2. Does our disagreement with the close carry anything?

**Test.** We fit actual − close = w × (ours − close) on one season and scored it on the other.

| Line | w | Close's miss | Close nudged toward us |
|---|---|---|---|
| Spread | +0.07 to +0.13 | 8.864 | 8.856 |
| Total | +0.05 to +0.16 | 12.871 | 12.864 |

- **Nudging the close toward us helps by about a hundredth of a point.** That's real but tiny.
- **Where we sit 4+ points off the close, our side wins 50.1%.** A −110 bet needs 52.4%.

## 3. What the close knows

The gap (close − ours) was checked against inputs the model doesn't use.

| Input | Explains the gap | Predicts the close's own miss |
|---|---|---|
| **Last season's ratings** (the same matchup read from last season's final ratings) | **r +0.49 (2025-26), +0.63 (2026-27)** | no (r −0.02 to −0.03) |
| Conference game | r −0.29 / −0.17: the close is tighter than us | barely |
| Recent form (last-5 misses) | r +0.13 / −0.05 | no |
| Regulars who sat (hindsight: who didn't play) | r +0.07 / +0.06 | no |
| Rest days, neutral site | ~0 | no |

- **The biggest thing the books have is last season.**
  - Our ratings start from zero each season. The close leans on what teams were last year, and prices it exactly right, since it doesn't predict the close's own misses.
  - The gap to the close is widest early: 0.8 points at 3–5 games played this season, 0.06 by 18+ games last season.
- **Injury and lineup news is a small part of it, on this measure.** Games where one side's regulars missed 20+ minutes a game moved the close only 0.2–1 point more than us. This measure is hindsight: it uses who actually played, which the books get from injury news before tip.
- **What's left, we can't see from free box scores:** transfers and recruits (who's new this year), sharper injury news, and the betting itself.

## 4. Flaws found, and what fixing them does

Two flaws hold up across seasons.

1. **No prior.** The fix adds `k/(k+n) × (last season's read − ours)`, where n is the fewer games either team has played.
   - The best k was 2 when fit on either season, so it fades out within a few games. For totals it was k 8 with 40% of the difference.
2. **Margins mis-scaled by game type.**
   - Actual non-conference margins run 13–16% bigger than ours in all three seasons. Buy-game favorites beat our line, and the close already has those spreads bigger (11.1 against our 9.9).
   - Actual conference margins run 5–13% smaller than ours.
   - The fix scales each by the slope fit on the other season.

**Out of sample**

| Line, season | v3 (today) | + prior | + prior + scale | Close |
|---|---|---|---|---|
| Spread, 2025-26 | 9.08 | 9.02 | **8.98** | 8.86 |
| Spread, 2026-27 | 10.08 | 9.81 | **9.72** | 9.48 |
| Total, 2025-26 | 13.55 | **13.52** | — | 13.29 |
| Total, 2026-27 | 13.28 | **13.22** | — | 12.87 |
| 1H spread, 2026-27 | 7.86 | — | **7.68** | 7.52 (proxy) |

- **Together the fixes close 40–60% of the spread gap to the close.** Neither season goes past it.
- **Where the fixed model sits 4+ points off the close, its side wins 53.0% of 366 and 52.9% of 208.** That's above 52.4% at −110, but about one standard error from 50%. It is not established.

**Tried and dropped** (no out-of-sample gain): neutral-site and conference offsets on totals, rest days, recent form, and a first-half share that depends on game size.

## Returning minutes (tested 2026-12-07)

Last season's ratings don't know who left, so the prior was weighted by each team's returning share: last season's minutes played by players who have played for it this season, counted before each day.

- **The measure is sound, but it isn't what matters.** The median team keeps 27% of its minutes (Duke 43%, Kansas 39%). Yet 56% of last season's minutes are still being played somewhere in Division I: the transfer portal moves production between teams.
- **The books don't key on it either.** The close moves 17–21% of the way to last season's read whether a team kept under 35% of its minutes or over 55% (2025-26). 2026-27 shows the same pattern at 34–43%.
- **Every weighting did worse than last season in full.** Fit on one season, scored on the other:

| Prior | 2025-26 spread miss | 2026-27 spread miss |
|---|---|---|
| None (v3) | 9.079 | 10.077 |
| **Last season in full** | **9.020** | **9.811** |
| Weighted 0.5 + 0.5 × returning | 9.053 | 9.989 |
| Weighted by returning | 9.072 | 10.131 |
| Half of last season, every team | 9.059 | 10.039 |

**What would follow the transfers:** a player-level prior. Each player's minutes and production last season, wherever they played, summed onto this season's roster. ESPN's box scores have the player ids for it. It is the next test.

## v4 (shipped 2026-12-08)

The prior in full (K 3 on the margin; K 6 × 40% on the total) and the conference / non-conference scale (×0.91 / ×1.18, fit on 2025-26 after the prior). Replayed through the shipped code (`scripts/cbb-board-audit.ts` with `CBB_PRIORS`):

| | v3 | v4 | Close |
|---|---|---|---|
| 2025-26 spread (4,738) | 9.08 | 8.97 | 8.86 |
| 2025-26 total | 13.58 | 13.53 | 13.31 |
| 2026-27 spread (987) | 10.08 | 9.72 | 9.48 |
| 2026-27 total | 13.28 | 13.22 | 12.87 |

- 2025-26's scale is in sample there. With the scale fit on 2024-25 instead, it was 8.98.
- **The leans don't improve with it.** v4 sits closer to the close, so it calls fewer leans: 73 spreads this season against v3's 148. They still hit about half (spreads 49.3% of 73, totals 55.4% of 101).
- **v4 is a better line, not yet an edge.**

## Player-level prior: following transfers (tested 2026-12-07)

`scripts/cbb-transfer-study.ts` and `scripts/cbb-transfer-study.py`. Each team's prior is built from its current roster: every player who has played for it this season, weighted by his share of its minutes before the day.
- **Veterans** (100+ Division I minutes last season) bring the ratings of the team(s) they played for, weighted by their minutes there.
- **Newcomers** count as an average team, half the program's last season, or all of it.
- **The box-score version** adds each player's game score per 40 minutes relative to his old teammates: a star off a weak team, a bench player off a strong one.

How much of this season's minutes come from players with D1 minutes last season: 64% (median). From Division I transfers: 30% in 2025-26 and 34% in 2026-27.

| Prior (fit on one season, scored on the other, then v4's scale) | 2025-26 spread miss | 2026-27 spread miss |
|---|---|---|
| Team's own last season (v4) | **9.083** | **9.718** |
| Roster, newcomers average | 9.344 | 9.882 |
| Roster, newcomers half the program | 9.193 | 9.737 |
| Roster, newcomers the program | 9.086 | 9.723 |
| Roster, + box score | 9.124–9.197 | 9.725–9.774 |

- **Following transfers did not beat the team's own last season.** The closer a roster prior came to the team's own ratings, the better it did.
- **The close follows the team, not the roster.** Regressing the gap (close − ours) on both priors at once: the team prior carries it (+0.17 / +0.59), the roster prior nothing or less (−0.00 / −0.33).
- **The box-score part moves the close a little,** but fit on one season it made the other season worse.
- **Totals:** every roster prior did worse than the team prior.
- **Why:** program strength (coaching, system, recruiting, how the newcomers are picked) carries over more than the players' old teams do. Free box scores can't measure a transfer's level-adjusted value well enough to beat that.
- **Left out.** v4's prior stays the team's own last season.

## Opening lines: where the close's lead comes from

ESPN's summaries also carry DraftKings' **opening** lines. On 5,725 games, the spread misses by: open 9.09, close 8.97, v4 9.10.
- **v4 is about as accurate as the open.** The close's lead over v4 is the line moving after the open, and v4 predicts that move: where v4 sits 6+ off the open, the line moves toward v4 82% of the time.
- **This is the usable edge.** v4's side wins 57–81% against the opening number, by tier, and about half against the close.
- See `docs/cbb-plays.md` and the best-plays engine on `/cbb`.

## v5: the spread prior inside the ratings (shipped 2026-12-08)

**What changed.** v4 blended last season into each game's read: the margin moved toward last season's read of the same matchup by 3/(3+n). v5 moves that inside the ratings for the spread: each team's rating is pulled toward its own last-season rating by 3 games' worth (`computeRatings` `teamPrior`, `SPREAD_TEAM_PRIOR`), instead of only toward the D1 average. Its opponents are pulled the same way, so early schedule adjustments start from a better guess. Last season isn't blended into the margin again. **The total is unchanged.** It keeps the plain ratings and v4's read-level prior, because every version of this made the total worse.

**Tested** with `CBB_TEAM_PRIOR=<games>[,<keep>]` in `scripts/cbb-transfer-study.ts`, with ratings from the games before each day only. Mean miss on the spread, in points:

| | v4 | v5 |
|---|---|---|
| 2025-26, against the close (4,738) | 1.809 | 1.807 |
| 2026-27, against the close (987) | 2.524 | 2.478 |
| 2025-26, against the final | 8.971 | 8.969 |
| 2026-27, against the final | 9.716 | 9.661 |
| Both seasons, final (DraftKings' open: 9.090) | 9.100 | 9.089 |

- **Neighbors agree:** pulls of 2 games (with a 1-game read blend) and of 4 games gave 2026-27 close misses of 2.43 and 2.40, both better than v4.
- **The total got worse in every version.** Against the close in 2025-26 it went from 2.39 to 2.43–3.19, so the total stays on v4.
- **Not yet significant.** Paired by game, the 2026-27 gain is 0.055 ± 0.076 points against the final, and 2025-26 is flat (−0.002 ± 0.013). It was shipped on the user's call, as the version that edges DraftKings' opening line over both seasons. Recheck as 2026-27 adds games.
- **Plays and confidence** were re-run on v5 for spreads (`docs/cbb-plays.md`). Spread 6+ went 59% → 62% and neutral 6+ went 81% → 79% (on 67 games, not 59). All spread plays went 59.6% → 60.1%.
- **Also tested 2026-12-08, not used:** taking home court out of the four factors (`CBB_FACTOR_VENUE=1` on the `claude/cbb-factor-venue` branch). It moved v4 further from the close in both seasons, on spreads and totals (2026-27 spread 2.52 → 2.66).

## The non-conference scale, blowouts only (shipped 2026-12-08)

**Found** while checking a Houston (−10.5) vs Alabama neutral-site game that v5 read as Houston by 20. The data was clean, but the ×1.18 non-conference scale added 3 of those points. It was fit on all non-conference games, which are mostly buy games. Split by the opening line (v5 spread, 2,000 non-conference games):

| Opening line | ×1.18 vs none, against the close (2025-26 / 2026-27) | Best fit |
|---|---|---|
| Under 8 | worse: 2.37 vs 2.12 / 2.31 vs 2.06 | ×0.88 / ×0.73 |
| 8–15 | worse: 2.60 vs 2.23 / 2.38 vs 2.37 | ×1.10 / ×0.99 |
| 15+ | better: 2.46 vs 4.30 / 3.14 vs 5.67 | ×1.20 / ×1.26 |

**The fix** (`NON_CONFERENCE_MIN`): the ×1.18 applies only when the model's unscaled margin is 10+ points. It uses the model's own number, not the line. Over all games, against the final and against the close:

| | 2025-26 final | 2025-26 close | 2026-27 final | 2026-27 close |
|---|---|---|---|---|
| Change in mean miss | −0.002 | −0.008 | **−0.053** (−0.097 to −0.009) | −0.038 (−0.076 to +0.001) |

- The 2026-27 final gain clears the noise.
- Cutoffs of 9 and 11 points agree.
- Both seasons together, the spread misses the final by **9.077** (v4 9.100; DraftKings' open 9.090).
- Plays were re-run (`docs/cbb-plays.md`): spread tiers held or improved, and all spread plays went 60.1% → 60.9%.
- Alabama–Houston itself doesn't change: its unscaled margin (Houston by 17) is a blowout. The model sees Alabama 3–3 against real teams this season (losses to Baylor, and twice to Miami); the market leans on last season (#13), which v5 counts as 3 games.

## Next steps

- **Done:**
  - v4 built, and v3's line tracked next to it in the audit.
  - Returning minutes and a player-level prior tested and left out (above).
  - Best plays built on the opening-line finding (`docs/cbb-plays.md`).
- **Next:** watch the plays' live record. If the morning line has already moved most of the way, move the freeze to the evening before.
