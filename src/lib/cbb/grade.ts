/**
 * Grading the CBB composite's frozen leans (docs/cbb-composite.md), so the
 * record shows which categories actually predict. Pure.
 *
 *   margin, side (full game)  against the CLOSING spread: does the side the
 *                             category favored cover? (No closing spread: void.)
 *   total (full game)         against the closing total.
 *   1H margin                 on the first-half score against a PROXY
 *                             line, half the closing full-game spread (the
 *                             free feed has no first-half prices).
 *   1H total                  not graded (no line): void, actual kept.
 *
 * A lean is frozen before tip with the line it saw; it is judged against the
 * CLOSING line, the sharper number.
 */

export type Result = "hit" | "miss" | "push" | "void";

export interface Closing {
  /** The away team's closing spread and both sides' prices. */
  awaySpread: number | null;
  awaySpreadPrice: number | null;
  homeSpreadPrice: number | null;
  total: number | null;
  overPrice: number | null;
  underPrice: number | null;
}

export interface Final {
  homeScore: number;
  awayScore: number;
  /** First-half scores, when the scoreboard carried them. */
  h1Home: number | null;
  h1Away: number | null;
}

export interface LeanToGrade {
  kind: "side" | "margin" | "total";
  period: "game" | "1h";
  lean: "away" | "home" | "over" | "under";
  /**
   * First half: the share of the closing line that stands in for a first-half line. Without it, the
   * composite's convention: half the closing spread, and the first-half total ungraded. The four-factors
   * first-half leans use the D1 shares (53.5% of the spread, 46.8% of the total; docs/cbb-audit.md).
   */
  h1Share?: { margin: number; total: number };
}

export interface Graded {
  result: Result;
  /** The away margin (margin/side) or the total (total) the lean was judged on. */
  actual: number | null;
  /** The closing line it was judged against, from the lean's side; null when none. */
  line: number | null;
  /** The lean side's closing price, and its no-vig chance at close. */
  closingPrice: number | null;
  closingProb: number | null;
}

const implied = (a: number) => (a < 0 ? -a / (100 - a) : 100 / (a + 100));
const noVig = (mine: number | null, other: number | null) => (mine === null || other === null ? null : implied(mine) / (implied(mine) + implied(other)));
const verdict = (x: number): Result => (x > 0 ? "hit" : x < 0 ? "miss" : "push");

export function gradeLean(l: LeanToGrade, f: Final, c: Closing): Graded {
  const none: Graded = { result: "void", actual: null, line: null, closingPrice: null, closingProb: null };
  if (l.period === "1h") {
    if (f.h1Home === null || f.h1Away === null) return none;
    if (l.kind === "total") {
      const total = f.h1Home + f.h1Away;
      if (!l.h1Share || c.total === null) return { ...none, actual: total };
      const proxy = c.total * l.h1Share.total;
      const over = l.lean === "over";
      return { ...none, result: verdict(over ? total - proxy : proxy - total), actual: total, line: proxy };
    }
    const awayMargin = f.h1Away - f.h1Home;
    if (c.awaySpread === null) return { ...none, actual: awayMargin };
    const proxy = l.h1Share ? c.awaySpread * l.h1Share.margin : c.awaySpread / 2;
    const away = l.lean === "away";
    return { ...none, result: verdict(away ? awayMargin + proxy : -awayMargin - proxy), actual: awayMargin, line: away ? proxy : -proxy };
  }
  if (l.kind === "total") {
    const total = f.homeScore + f.awayScore;
    if (c.total === null) return { ...none, actual: total };
    const over = l.lean === "over";
    return {
      result: verdict(over ? total - c.total : c.total - total),
      actual: total,
      line: c.total,
      closingPrice: over ? c.overPrice : c.underPrice,
      closingProb: over ? noVig(c.overPrice, c.underPrice) : noVig(c.underPrice, c.overPrice),
    };
  }
  const awayMargin = f.awayScore - f.homeScore;
  if (c.awaySpread === null) return { ...none, actual: awayMargin };
  const away = l.lean === "away";
  const covered = away ? awayMargin + c.awaySpread : -awayMargin - c.awaySpread;
  return {
    result: verdict(covered),
    actual: awayMargin,
    line: away ? c.awaySpread : -c.awaySpread,
    closingPrice: away ? c.awaySpreadPrice : c.homeSpreadPrice,
    closingProb: away ? noVig(c.awaySpreadPrice, c.homeSpreadPrice) : noVig(c.homeSpreadPrice, c.awaySpreadPrice),
  };
}

/** Wilson 95% interval for a hit rate. */
export function wilson(hits: number, n: number): [number, number] | null {
  if (!n) return null;
  const z = 1.96;
  const p = hits / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const r = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [(c - r) / d, (c + r) / d];
}

export interface CategoryRecord {
  key: string;
  surfaced: boolean;
  graded: number;
  hits: number;
  pushes: number;
  hitRate: number | null;
  ci: [number, number] | null;
  /** Profit per unit at the closing price (−110 where none was recorded), pushes refunded. */
  roi: number | null;
  /** Side and spread categories: how often the favored side won outright. */
  straightUp: { n: number; wins: number } | null;
}

/** Each category's record, surfaced leans and every lean apart. */
export function categoryRecords(rows: { key: string; surfaced: boolean; lean: string; kind: string; period: string; result: Result; actual: number | null; closingPrice: number | null }[]): CategoryRecord[] {
  const groups = new Map<string, typeof rows>();
  for (const r of rows) for (const g of [`${r.key}|all`, ...(r.surfaced ? [`${r.key}|surfaced`] : [])]) (groups.get(g) ?? groups.set(g, []).get(g)!).push(r);
  return [...groups].map(([g, list]) => {
    const [key, which] = g.split("|") as [string, string];
    const decided = list.filter((r) => r.result === "hit" || r.result === "miss");
    const hits = decided.filter((r) => r.result === "hit").length;
    const pushes = list.filter((r) => r.result === "push").length;
    const staked = decided.length;
    const profit = decided.reduce((a, r) => {
      const price = r.closingPrice ?? -110;
      return a + (r.result === "hit" ? (price > 0 ? price / 100 : 100 / -price) : -1);
    }, 0);
    const su = list.filter((r) => r.period === "game" && r.kind !== "total" && r.actual !== null && r.actual !== 0);
    return {
      key,
      surfaced: which === "surfaced",
      graded: decided.length,
      hits,
      pushes,
      hitRate: decided.length ? hits / decided.length : null,
      ci: wilson(hits, decided.length),
      roi: staked ? profit / staked : null,
      straightUp: su.length ? { n: su.length, wins: su.filter((r) => (r.lean === "away") === r.actual! > 0).length } : null,
    };
  });
}
