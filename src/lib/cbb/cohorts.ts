/**
 * Frozen paper cohorts for the prospective test (docs/cbb-decision-tracking.md). Pure.
 *
 * Defined and frozen BEFORE any prospective result exists. A selection counts
 * in a cohort set only if it was published at or after that set's activation
 * and by the model version the set names. Nothing here is ever changed to fit
 * results: a new model version or a new idea is a new set (v2, ...) with its
 * own activation, and the old set keeps being reported as it was defined.
 *
 * Membership uses only what was known at the decision (the line, price and
 * gap when the selection was logged), except cohort G, which is defined
 * against the close and graded at the close's number and price. G's
 * membership is only known at the close, so it is reported apart and is
 * never a selection rule.
 */
import type { DecisionSelection } from "./decision";

export interface Cohort {
  key: string;
  label: string;
  /** Primary cohorts are the hypotheses; controls are reported for comparison and are not tested for validation. */
  primary: boolean;
  /** "decision": graded at the decision's number and price. "close": defined and graded at the close (no selection use). */
  timing: "decision" | "close";
  /** Decision-time membership. Cohort G's lives in `closeMember`. */
  member: (s: DecisionSelection) => boolean;
}

export interface CohortSet {
  version: string;
  /** Selections published before this don't count. */
  activatedAt: string;
  /** The model the set was defined for: FOUR_FACTORS_VERSION at activation. Selections from another version don't count. */
  modelVersion: string;
  cohorts: Cohort[];
}

const priced = (s: DecisionSelection) => s.side !== null && s.american !== null && (s.quoteStatus === "fresh" || s.quoteStatus === "stale");
const spread = (s: DecisionSelection) => s.market === "spread" && priced(s) && s.gap !== null;
const gapIn = (s: DecisionSelection, lo: number, hi: number) => s.gap! >= lo && s.gap! < hi;

/** Cohort G: the model's number (frozen at the decision) against the close, 4–6 points off. Side by the close. */
export function closeMember(s: DecisionSelection, closingAwaySpread: number | null): { side: "away" | "home"; line: number; gap: number } | null {
  if (s.market !== "spread" || closingAwaySpread === null || s.side === null) return null;
  const d = s.modelAwayMargin + closingAwaySpread;
  const gap = Math.abs(d);
  if (gap < 4 || gap >= 6) return null;
  const side = d > 0 ? "away" : "home";
  return { side, line: side === "away" ? closingAwaySpread : -closingAwaySpread, gap };
}

/**
 * v1, frozen 2026-12-09 before any decision was logged. Activation is the
 * first ET day the tracking could run (the morning of 2026-12-10); the
 * ledger holds nothing earlier.
 */
export const COHORTS_V1: CohortSet = {
  version: "cbb-cohorts-v1",
  activatedAt: "2026-12-10T05:00:00.000Z",
  modelVersion: "cbb-4f-v6",
  cohorts: [
    { key: "A", label: "Spread, decision-time gap 4+", primary: true, timing: "decision", member: (s) => spread(s) && s.gap! >= 4 },
    { key: "B", label: "Spread, gap 4–6", primary: true, timing: "decision", member: (s) => spread(s) && gapIn(s, 4, 6) },
    { key: "C", label: "Spread, gap 6–8", primary: true, timing: "decision", member: (s) => spread(s) && gapIn(s, 6, 8) },
    {
      key: "D",
      label: "Spread, ARCHR's margin for the book's favorite 4+ smaller than the book's (the underdog)",
      primary: true,
      timing: "decision",
      member: (s) => spread(s) && s.bookFavMargin !== null && s.modelFavMargin !== null && s.bookFavMargin - s.modelFavMargin >= 4,
    },
    {
      key: "E",
      label: "Spread, same favorite, ARCHR's margin 2+ smaller (the underdog)",
      primary: true,
      timing: "decision",
      member: (s) => spread(s) && s.bookFavMargin !== null && s.modelFavMargin !== null && s.modelFavMargin > 0 && s.bookFavMargin - s.modelFavMargin >= 2,
    },
    {
      key: "F",
      label: "Spread, neutral site, clean line, gap 4–6",
      primary: true,
      timing: "decision",
      member: (s) => spread(s) && s.neutral && s.quote.spreadCheck === "ok" && gapIn(s, 4, 6),
    },
    // G's membership is decided at the close (closeMember); `member` only says it's a spread selection that could qualify.
    { key: "G", label: "Spread, gap 4–6 against the close (graded at the close)", primary: true, timing: "close", member: (s) => s.market === "spread" && s.side !== null },
    { key: "ctl-spread", label: "Control: every priced spread side", primary: false, timing: "decision", member: spread },
    { key: "ctl-spread-lt4", label: "Control: spread, gap under 4", primary: false, timing: "decision", member: (s) => spread(s) && s.gap! < 4 },
    { key: "ctl-moneyline", label: "Control: moneylines", primary: false, timing: "decision", member: (s) => s.market === "moneyline" && priced(s) },
    { key: "ctl-total", label: "Control: totals", primary: false, timing: "decision", member: (s) => s.market === "total" && priced(s) },
    { key: "ctl-h1", label: "Control: first-half markets (no real quotes: always empty)", primary: false, timing: "decision", member: (s) => (s.market === "h1spread" || s.market === "h1total") && priced(s) },
  ],
};

/** Alternates are a control only "where real quotes exist"; none do (decision.ts UNAVAILABLE_MARKETS). */
export const ALTERNATES_NOTE = "Alternate lines: no real quotes in the free feed, so no alternate selections are logged or graded.";

export const COHORT_SETS: CohortSet[] = [COHORTS_V1];

/** Does a selection count for this set at all: published at or after activation, by the set's model version. */
export function inSet(set: CohortSet, s: Pick<DecisionSelection, "publishedAt" | "modelVersion">): boolean {
  return s.publishedAt >= set.activatedAt && (s.modelVersion === set.modelVersion || s.modelVersion.startsWith(`${set.modelVersion}@`));
}
