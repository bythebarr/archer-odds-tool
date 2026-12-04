/**
 * The CBB matchup composite's categories (docs/cbb-composite.md): each one
 * names the TeamRankings stat page(s) it reads and how its matchup number is
 * judged. Pure.
 *
 *   side    one stat, compared head to head: matchup = orientation × (away
 *           composite − home composite), so a positive number always favors
 *           the away team. Graded on the side it favors against the closing
 *           spread (and straight up).
 *   margin  a scoring-margin stat: the matchup number IS a projected away
 *           margin (each team's margin against an average opponent, home and
 *           road splits already in the composite), so it is set against the
 *           spread: edge = projected away margin + the away team's line.
 *   total   points for and points allowed: projected total = mean(away
 *           scored, home allowed) + mean(home scored, away allowed), set
 *           against the posted total.
 * First-half categories read the first-half pages. The free feed carries no
 * first-half prices: the 1H margin is set against a PROXY line, half the
 * full-game spread (margins split roughly evenly by half), and graded the
 * same way on the first-half score; the 1H total is shown but not graded
 * (first halves aren't half the total, so no proxy is fair).
 *
 * Thresholds (pre-registered 2026-12-04, before any outcome): a side
 * category's z is the matchup over the spread of a DIFFERENCE of two teams
 * (√2 × the stat's Division I spread), called at 1.5 — about the top 13% of
 * random pairings. Spread 12, total 7 and 1H spread 9 points are about the
 * top 15% of the 2026-12-04 slate's distribution (early-season composites sit
 * far from the market: the median spread read was 7.3 points off the line).
 * Revisit only with graded results.
 */

export type CategoryKind = "side" | "margin" | "total";

export interface Category {
  key: string;
  label: string;
  kind: CategoryKind;
  period: "game" | "1h";
  /** side/margin: one stat. total: [points for, points allowed]. */
  stats: string[];
  /** side: +1 when higher is better, −1 when lower is better (so positive always favors away). */
  orientation: 1 | -1;
  /** A lean surfaces only past this: points of edge (margin/total) or a z-score (side, on the two-team difference). */
  threshold: number;
}

export const CATEGORIES: Category[] = [
  { key: "spread", label: "Spread (point differential)", kind: "margin", period: "game", stats: ["average-scoring-margin"], orientation: 1, threshold: 12 },
  { key: "total", label: "Total (points for vs allowed)", kind: "total", period: "game", stats: ["points-per-game", "opponent-points-per-game"], orientation: 1, threshold: 7 },
  { key: "h1Spread", label: "1st-half spread", kind: "margin", period: "1h", stats: ["average-1st-half-margin"], orientation: 1, threshold: 9 },
  { key: "h1Total", label: "1st-half total", kind: "total", period: "1h", stats: ["1st-half-points-per-game", "opponent-1st-half-points-per-game"], orientation: 1, threshold: 3 },
  { key: "offEff", label: "Offensive efficiency", kind: "side", period: "game", stats: ["offensive-efficiency"], orientation: 1, threshold: 1.5 },
  { key: "defEff", label: "Defensive efficiency", kind: "side", period: "game", stats: ["defensive-efficiency"], orientation: -1, threshold: 1.5 },
  { key: "efg", label: "Effective FG%", kind: "side", period: "game", stats: ["effective-field-goal-pct"], orientation: 1, threshold: 1.5 },
  { key: "defEfg", label: "Defensive effective FG%", kind: "side", period: "game", stats: ["opponent-effective-field-goal-pct"], orientation: -1, threshold: 1.5 },
  { key: "tov", label: "Turnover differential (own turnover rate)", kind: "side", period: "game", stats: ["turnover-pct"], orientation: -1, threshold: 1.5 },
  { key: "defTov", label: "Defensive turnover differential (forced rate)", kind: "side", period: "game", stats: ["opponent-turnover-pct"], orientation: 1, threshold: 1.5 },
  { key: "reb", label: "Rebounding (total rebounding %)", kind: "side", period: "game", stats: ["total-rebounding-percentage"], orientation: 1, threshold: 1.5 },
  { key: "ft", label: "Free throws (free-throw rate)", kind: "side", period: "game", stats: ["free-throw-rate"], orientation: 1, threshold: 1.5 },
];

/** Every TeamRankings stat page the composite reads (one daily pull fetches each once). */
export const ALL_STATS: string[] = [...new Set(CATEGORIES.flatMap((c) => c.stats))];
