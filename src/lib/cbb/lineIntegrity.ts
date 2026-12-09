/**
 * A consistency check on one book's spread against its own moneyline, from
 * the same quote (docs/cbb-market-audit.md, data quality). Pure.
 *
 * ESPN's DraftKings feed sometimes posts an opening spread with the teams
 * swapped: the spread favors one side while the moneyline posted with it
 * favors the other, and the moneyline agrees with the close. Graded as it
 * stands, such a line hands the model a large fake gap. The check:
 *
 *   - The moneyline's margin: 11.4 × Φ⁻¹(no-vig away win chance), the normal
 *     fit of a college margin around the market's line (2025-26).
 *   - "contradicted" when the spread and the moneyline favor different teams
 *     AND the spread with its sign flipped sits at least 2 points closer to
 *     the moneyline's margin than the spread as posted. That's a feed error:
 *     the spread is treated as unavailable (never flipped), and the raw quote
 *     is kept as it came.
 *   - "mismatch" when they favor different teams but flipping doesn't fit
 *     better: near a pick'em, a spread and a moneyline quoted moments apart
 *     can straddle zero. The line is kept and the flag recorded.
 *   - "ok" when they agree (or either is a pick'em), "unchecked" without both
 *     moneylines or a spread.
 */
import { americanToImpliedProbability } from "@/lib/odds/americanOdds";

/** College margin sigma around the market (docs/cbb-market-audit.md, fitted on 2025-26). */
export const ML_MARGIN_SIGMA = 11.4;
/** How much better the flipped spread must fit the moneyline before the posted one is called an error. */
export const FLIP_FIT_POINTS = 2;

export type LineCheck = "ok" | "mismatch" | "contradicted" | "unchecked";

/** The inverse of the standard normal CDF (Acklam's rational approximation, |error| < 1.2e-9). */
export function normInv(p: number): number {
  if (!(p > 0 && p < 1)) return p <= 0 ? -Infinity : Infinity;
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - lo) return -normInv(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** The no-vig away win chance from both moneylines. */
export function noVigAway(mlAway: number, mlHome: number): number {
  const a = americanToImpliedProbability(mlAway);
  const h = americanToImpliedProbability(mlHome);
  return a / (a + h);
}

/** The away margin the moneyline implies. */
export const moneylineMargin = (mlAway: number, mlHome: number): number => ML_MARGIN_SIGMA * normInv(noVigAway(mlAway, mlHome));

const valid = (x: number | null | undefined): x is number => typeof x === "number" && Number.isFinite(x) && Math.abs(x) >= 100;

/** Check an away spread (−3.5 = away favored) against the moneyline quoted with it. */
export function checkSpread(awaySpread: number | null | undefined, mlAway: number | null | undefined, mlHome: number | null | undefined): LineCheck {
  if (typeof awaySpread !== "number" || !Number.isFinite(awaySpread) || !valid(mlAway) || !valid(mlHome)) return "unchecked";
  const p = noVigAway(mlAway, mlHome);
  const spreadMargin = -awaySpread;
  const mlFav = Math.sign(p - 0.5);
  const spreadFav = Math.sign(spreadMargin);
  if (mlFav === 0 || spreadFav === 0 || mlFav === spreadFav) return "ok";
  const m = ML_MARGIN_SIGMA * normInv(p);
  return Math.abs(-spreadMargin - m) + FLIP_FIT_POINTS <= Math.abs(spreadMargin - m) ? "contradicted" : "mismatch";
}

/** The spread to use: null when the check calls it a feed error. */
export const usableSpread = (awaySpread: number | null, check: LineCheck): number | null => (check === "contradicted" ? null : awaySpread);
