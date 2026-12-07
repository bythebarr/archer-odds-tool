# College basketball: the models' self-audit

**Question.** After each day's games, how far did each ARCHR line miss, next to how far DraftKings' close missed? Which part of the projection caused the misses? Is any input under- or over-weighted?

**Code.**
- `src/lib/cbb/audit.ts`: the math. Pure.
- `src/lib/cbb/auditRows.ts`: turns frozen reads into audit rows.
- `src/lib/cbb/auditBoard.ts`: the live audit. It reads stored rows only and is rebuilt at most hourly.
- `scripts/cbb-audit.ts`: the season replay. Its output is `src/lib/cbb/auditBackfill.json`.

All of it shows on `/cbb` → Matchup composite.

## What it reports

1. **Accuracy**, for each model and line (full-game and 1st-half spread and total):
   - ARCHR's mean miss, next to the close's;
   - bias: the mean of actual − ARCHR; + means results ran above the line, toward the away side or over;
   - how often ARCHR landed closer than the close.
2. **Gaps.** Games are split by how far ARCHR's spread sat from the close, showing who was closer and how often ARCHR's side of the close won. This answers "the line looks far off: is it seeing something, or wrong?"
3. **Inputs that look mis-weighted.** Each input the four-factors model uses is checked against what the model missed: the four battles, home court, the rank gap, opponents' 3P% luck, the combined shooting battles and tempo. This is the factor study (`docs/cbb-factor-study.md`) run continuously.
   - The audit shows r and the points per unit a refit would add.
   - An input is flagged only when |r| clears 2.5 standard errors on 200+ games.
   - A flag is a prompt to refit and test (see below), not a change.
4. **Biggest misses** of the latest graded day (live only), each with the part of the projection that pushed it furthest the wrong way.
   - The parts are measured from the close, so they add up to how far ARCHR sat from it.
   - Four Factors: efficiency alone, the factor matchup, 3-point luck and the shooting trim.
   - Composite: the season-average half and the home/road-split half.

**First half.** ESPN carries no first-half prices, so the close's first-half line is the close × the Division I first-half share: 53.5% of the margin and 46.8% of the total, from 2025-26's 4,738 games. On 2026-27, half the close misses the first half by about the same as this (7.53 against 7.52), and both beat a pick'em first half by about two points.

## Season replay, 2026-27 (Nov 3 – Dec 6)

The replay uses ratings and TeamRankings numbers from the games before each day only. It covers:
- 1,392 games with a composite read;
- 987 with a four-factors read (both teams need 3+ rated games).

**On the same 987 games**, the mean miss against the final:

| Line | Four Factors | TeamRankings composite | DraftKings close |
|---|---|---|---|
| Full-game spread | **10.08** | 13.06 | 9.48 |
| Full-game total | **13.28** | 13.72 | 12.87 |
| 1st-half spread | **7.86** | 10.00 | 7.52 |
| 1st-half total | **8.17** | 8.44 | 8.01 |

**Over all 1,392 composite games:**

| Composite spread's gap from the close | Games | Composite missed by | Close missed by | Composite's side won |
|---|---|---|---|---|
| 0–3 | 217 | 9.5 | 9.4 | 49% |
| 3–6 | 273 | 10.1 | 9.3 | 48% |
| 6–10 | 278 | 11.2 | 8.8 | 50% |
| 10+ | **623** | **20.3** | 9.8 | 48% |

**What it says**

- **The composite's gappy lines are noise.**
  - Its full-game spread sits 10+ points from the close in 45% of games.
  - In those games it misses the final by twice as much as the close, and its side of the close wins 48%.
  - The cause is raw averages that don't adjust for opponents. A home split built on buy games makes a team look 10–15 points better at home than it is. The composite's bias of +4.4 on full-game spreads (away teams beat its line by 4.4 on average) is that same effect.
- **The 1st-half line now comes from Four Factors.**
  - It is the opponent-adjusted full-game projection × the first-half share.
  - It misses first halves by 7.9 points, against 10.0 for the composite's own first-half line on the same games.
  - The 1st-half tab and each breakdown use it whenever the game has a four-factors read, and fall back to the composite's line otherwise (a team with under 3 rated games).
  - The composite's first-half leans are still frozen and graded as before.
- **Nothing beats the close yet.** The four-factors lines are the closest ARCHR has, and they still miss by 0.3–0.6 points more than the close.

## Refitting a flagged input: 2026-12-07

This season's audit flagged three four-factors inputs:
- **offensive rebounding battle**: r +0.08, +0.57 pts per D1 spread;
- **free-throw rate battle**: r +0.10, +0.65;
- **tempo** on totals: r +0.09, +0.51 per possession.

Each was refitted on 2025-26 and tested on two seasons the fit never saw: 2024-25 (5,111 games, pulled from ESPN for this) and 2026-27. Reproduce with `scripts/cbb-season-rows.ts`, then `scripts/cbb-refit-check.ts`.

| Refit | Spread miss, out of sample | Total miss, out of sample |
|---|---|---|
| On 2026-27's flags directly | 2025-26 worse: 9.19 → 9.29 | 2025-26: 13.58 → 13.59 |
| Flagged inputs, Nov–Dec and Jan-on apart | 2024-25 +0.01, 2026-27 −0.02 | 2024-25 −0.02, 2026-27 −0.05 |
| All four battles, apart | 2024-25 ±0.01, 2026-27 −0.02 | 2024-25 −0.03, 2026-27 −0.07 |
| One stretch factor on the projection, apart | ±0.01 | ±0.01 |

**What happened**

- **The flags are an early-season pattern, and they run the same way in every season.**
  - November–December: all four battles and tempo look under-weighted (2025-26: offensive rebounding r +0.06, tempo +0.07).
  - January on: they look over-weighted (offensive rebounding −0.05).
  - v3's single season-wide fit averages the two, so a December audit flags them, and the flags fade as the season goes on.
- **No refit earned its place.** The early-season spread corrections help one held-out season and hurt the other. The only consistent gain is a tempo nudge on early-season totals, worth 0.02–0.05 points, which is too small to matter at a −110 price.
- **The weights stay at v3.** The audit's text now says a flag needs confirming on another season.

## Fixed alongside: TeamRankings' empty splits

TeamRankings shows a venue split with no games as "--" but sorts it as `data-sort="0"`. The parser read the sort value, so a team with no road (or home) games yet averaged 0 there, and its composite was halved toward zero.

- **Example:** Mercyhurst at Coppin State read a 48-point first half; the real numbers give about 66. 19 teams had an empty split on 2026-12-07.
- **Fix:** "--" now reads as no number, and a team with no games at a venue uses its season average alone, marked in the breakdown.
- **Effect:** the composite's season replay (`docs/cbb-backfill.md`) was re-run with the fix. Its records moved by a point or two and no category's conclusion changed.

## v3 next to v4 (from 2026-12-08)

Four Factors v4 adds last season's ratings as an early prior and the conference / non-conference scale (`docs/cbb-four-factors.md`, `docs/cbb-edge-study.md`). Each v4 read keeps v3's projection, and the audit scores it as its own line ("Four Factors v3"), on the same games, so the live record shows whether v4's gain holds.

## Limits

- **The live audit starts with the first frozen slate (2026-12-05).** Until it has a few hundred games, read the season replay.
- **Box scores stored before first-half points were kept** get them filled in from the scoreboard by the daily job, over its window (the last stored day − 3). Older ones have no first-half rows in the live audit.
- **The four-factors 1st-half leans are tracked from 2026-12-08** (`cbb4f:h1Spread`, `cbb4f:h1Total`; see `docs/cbb-four-factors.md`). Before that, the graded 1st-half leans were the composite's only, against half the close.
