# College basketball: which model prices the board

**Question.** The main board's full-game ARCHR line for college basketball came from the all-sports points rating (`src/lib/allSports/model/ratings.ts`, priced by `price.ts`). That rating is opponent-adjusted from results alone, the same engine every points sport uses. Does the four-factors projection (`docs/cbb-four-factors.md`) miss finals by less?

**Replay.** `scripts/cbb-board-audit.ts`, from scripts/cbb-4f-backfill.ts's cached ESPN downloads. It downloads nothing and reads no database.
- The board rating is rebuilt each day from every final before that day, over the 760 days production reads.
- The four-factors ratings are rebuilt from this season's Division I box scores before that day.
- Both are scored against the final, next to DraftKings' close, on the games both read.

```
npx tsx scripts/cbb-board-audit.ts --season "2025-26" 2025-11-03 2026-04-06 --season "2026-27" 2026-11-03 2026-12-06
```

## Results (mean miss against the final, points)

| Season, games | Line | Board rating | Four Factors | Close |
|---|---|---|---|---|
| 2025-26, 4,738 | Spread | 10.00 | **9.08** | 8.86 |
| 2025-26, 4,763 | Total | 13.82 | **13.58** | 13.31 |
| 2026-27 to Dec 6, 987 | Spread | 12.27 | **10.08** | 9.48 |
| 2026-27 to Dec 6, 987 | Total | 13.68 | **13.28** | 12.87 |

These are v3's numbers. Four Factors v4 (2026-12-08, `docs/cbb-edge-study.md`) misses spreads by 8.97 and 9.72 and totals by 13.53 and 13.22 on the same games, so the gap to the board rating widens.

**Other measures**

| | Board rating | Four Factors |
|---|---|---|
| Spread bias 2025-26: + means away teams beat the line | +2.19 | −0.02 |
| Spread bias 2026-27 | +5.25 | −0.98 |
| Side of the close that won, spread 2026-27 | 46.4% | 51.8% |
| Neutral sites 2026-27, spread miss (241 games) | 13.61 | 9.28 |

**What it says**

- **Four Factors misses less in both seasons, on spreads and totals.**
  - Spreads: by 0.9 points last season and 2.2 points this season.
  - Totals: by 0.2–0.4 points.
- **The board rating's spread leans to the home team, worst early in the season.** Two causes:
  - It gives home court at neutral sites. It has no neutral flag, and its neutral-site misses are the worst: 13.6 against 9.3.
  - Early in the season, buy games inflate home teams.
- **Neither model beats the close.**

## The change

ARCHR's full-game college basketball line now comes from the four-factors projection wherever that model reads the game. Where it doesn't (a team with under 3 rated Division I games, a non-D1 opponent, or a game under way with no frozen read), the board rating prices it as before. In 2026-27 to date, the board read 1,625 games, and 638 of those had no four-factors read.

- **The board rows (`getSportBoard`) and the event page's market board and breakdown (`getEventPage`):**
  - The league rating's expected score for that matchup is replaced by the four-factors points (`withExpected` in `price.ts`).
  - ARCHR's spread and total, its fair prices and the model side of the blend all follow.
  - The spread of outcomes and the history-based weight stay the league rating's.
- **Board events are matched to ESPN's slate** by id, exact names, or fuzzy names with both teams agreeing (`matchBoardGame`). This is needed because the odds feed spells some teams its own way.
- **The day's reads are cached:** `getCbbFourFactorsDay`, 15 minutes per date. Nothing is rebuilt per page view.
- **The event page's "ARCHR lines" panel and the /cbb per-game lines** take the full game from Four Factors too (`withFourFactors`). They previously came from the matchup composite, which misses by 13.1 on the same games (`docs/cbb-audit.md`). The composite's category reads and graded leans are unchanged.

## Limits

- **Live games without a frozen read keep the board rating's line.** `getCbbFourFactorsDay` computes reads for games that haven't started, plus the frozen ones.
- **The fair moneyline still uses the board rating's fitted spread of outcomes.** Four Factors misses by less, so that spread is a little wide. The model's prices therefore lean slightly toward 50%, which is the conservative direction.
