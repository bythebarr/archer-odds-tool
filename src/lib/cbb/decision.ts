/**
 * Decision-time tracking for CBB (docs/cbb-decision-tracking.md). Pure.
 *
 * Every eligible selection the four-factors read makes when the daily job
 * freezes a game, with the exact quote that was on offer at that moment:
 * the line, its price, both moneylines, how old the quote was, and whether
 * it passed the spread/moneyline check (lineIntegrity.ts). Written once to
 * the immutable prediction ledger (ModelPrediction under DECISION_MODEL_KEY)
 * and never updated; the result, the close and its price attach later as a
 * PredictionSettlement. Paper only: nothing here selects, ranks or posts.
 *
 * The only free source is ESPN's DraftKings feed: full-game main spread,
 * total and moneyline. No first-half or alternate quotes exist in it, so
 * first-half selections are logged with the quote "unavailable" and never
 * priced, and alternates are not logged at all (the run records why).
 */
import { americanToDecimal, americanToImpliedProbability } from "@/lib/odds/americanOdds";
import type { FourFactorsRead } from "./fourFactors";
import { normInv, noVigAway, type LineCheck } from "./lineIntegrity";
import { confidenceFor, type ConfidenceLabel } from "./leans";
import { PLAY_TIERS } from "./plays";
import { h1ConfidenceFor } from "./h1";

export const DECISION_MODEL_KEY = "cbb:decision";
export const DECISION_SCHEMA = "cbb-decision-v1";
export const DECISION_PROVIDER = "ESPN/DraftKings";
/** A poll quote older than this at the decision is "stale" (the poll runs every few hours; ESPN gives no quote time of its own). */
export const STALE_AFTER_MINUTES = 180;
/** Normal sigma of the final around the market's number, fitted on 2025-26 (docs/cbb-market-audit.md). */
export const MARGIN_SIGMA = 11.37;
export const TOTAL_SIGMA = 17.04;
/** The first-half shares the proxy uses (audit.ts); recorded, never priced. */
export const UNAVAILABLE_MARKETS = [
  "first-half spread, total and moneyline: ESPN's DraftKings feed posts none for college basketball (scoreboard, summary pickcenter and core odds API checked 2026-12-09; the prop-bet endpoint returns 404)",
  "alternate spreads and totals: the feed carries only the main line; no free provider in this app carries CBB alternates (the paid feeds are off-limits)",
] as const;

export type QuoteStatus = "fresh" | "stale" | "missing" | "unavailable";
export type DecisionMarket = "spread" | "total" | "moneyline" | "h1spread" | "h1total";
export type DecisionSide = "away" | "home" | "over" | "under";

/** One book's full quote at one moment. Spreads are the away side's number (−3.5 = away favored). */
export interface Quote {
  awaySpread: number | null;
  awaySpreadPrice: number | null;
  homeSpreadPrice: number | null;
  total: number | null;
  overPrice: number | null;
  underPrice: number | null;
  awayMl: number | null;
  homeMl: number | null;
  /** The spread's check against the moneyline quoted with it; a contradicted spread is already null above. */
  spreadCheck: LineCheck;
  /** The spread as the feed posted it, before the check. */
  postedAwaySpread: number | null;
}

/** The quote the decision was made against, and where and when it came from. */
export interface DecisionQuote extends Quote {
  source: "poll" | "slate" | null;
  provider: string;
  book: string | null;
  /** When the quote was taken: the poll's polledAt; null from the scoreboard, which gives no time (it is the current quote at fetch). */
  quotedAt: string | null;
  fetchedAt: string;
  ageMinutes: number | null;
}

export interface DecisionGame {
  eventId: string;
  startsAt: string;
  season: string;
  neutral: boolean;
  away: string;
  home: string;
}

/** One logged selection: everything known at the decision, frozen. */
export interface DecisionSelection {
  schema: typeof DECISION_SCHEMA;
  eventId: string;
  startsAt: string;
  season: string;
  /** The ET date of the start: the slate, for clustering. */
  slate: string;
  market: DecisionMarket;
  /** Null when there's no quote to take a side against. */
  side: DecisionSide | null;
  modelVersion: string;
  generatedAt: string;
  publishedAt: string;
  provider: string;
  book: string | null;
  quoteSource: DecisionQuote["source"];
  quotedAt: string | null;
  quoteAgeMinutes: number | null;
  quoteStatus: QuoteStatus;
  /** The model's numbers: the away margin and the total (full game; the first half is these × the share). */
  modelAwayMargin: number;
  modelTotal: number;
  /** The side's number on offer (+3.5, 145.5; null for a moneyline or no quote) and the model's on the same scale. */
  line: number | null;
  modelLine: number | null;
  /** Points from the line toward the side (spread/total), always ≥ 0 once a side is taken. */
  gap: number | null;
  american: number | null;
  decimal: number | null;
  /** The price's implied chance, and the no-vig chance from both sides of the same market. */
  implied: number | null;
  noVig: number | null;
  /** The model's chance for the side at this number (normal around its projection). */
  modelProb: number | null;
  /** The market at the decision: both moneylines, the full spread and total with prices. */
  quote: Quote;
  /** Favorite or underdog by the market at the decision (spread, else moneyline); null for totals. */
  role: "favorite" | "underdog" | "pickem" | null;
  /** The side's venue: home, away, or neutral site; totals carry the game's ("neutral" or null). */
  location: "home" | "away" | "neutral" | null;
  neutral: boolean;
  /** The book's favorite margin and the model's margin for that same team (spread only), for the cohorts. */
  bookFavMargin: number | null;
  modelFavMargin: number | null;
  /** The live app's confidence grade and its sample at this distance, and the play tier, as shown then. */
  confidence: { label: ConfidenceLabel; score: number; n: number } | null;
  tier: string | null;
  /** The side's opening number and price (null where none, or the open spread was contradicted). */
  open: { line: number | null; american: number | null; check: LineCheck | null };
}

export const etDate = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(iso));

/** Standard normal CDF (Zelen & Severo 26.2.17 via erf, |error| < 1.5e-7). */
export function normCdf(x: number): number {
  const t = 1 / (1 + 0.3275911 * (Math.abs(x) / Math.SQRT2));
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

/** fresh / stale / missing from a quote's presence and age; "unavailable" is for markets the provider never posts. */
export function quoteStatus(hasQuote: boolean, ageMinutes: number | null): QuoteStatus {
  if (!hasQuote) return "missing";
  if (ageMinutes !== null && ageMinutes > STALE_AFTER_MINUTES) return "stale";
  return "fresh";
}

const valid = (x: number | null | undefined): x is number => typeof x === "number" && Number.isFinite(x) && Math.abs(x) >= 100;

/** No-vig chance of side A from both prices; null without both. */
export function noVig(a: number | null, b: number | null): number | null {
  if (!valid(a) || !valid(b)) return null;
  const pa = americanToImpliedProbability(a);
  const pb = americanToImpliedProbability(b);
  return pa / (pa + pb);
}

/** Profit per unit staked at an American price: +0.909 at −110 on a win, −1 on a loss, 0 on a push. */
export function unitProfit(result: "hit" | "miss" | "push" | "void", american: number): number {
  if (result === "hit") return americanToDecimal(american) - 1;
  if (result === "miss") return -1;
  return 0;
}

function roleOf(quote: Quote, side: "away" | "home"): DecisionSelection["role"] {
  if (quote.awaySpread !== null) {
    if (quote.awaySpread === 0) return "pickem";
    const awayFav = quote.awaySpread < 0;
    return (side === "away") === awayFav ? "favorite" : "underdog";
  }
  if (valid(quote.awayMl) && valid(quote.homeMl)) {
    const p = noVigAway(quote.awayMl, quote.homeMl);
    if (p === 0.5) return "pickem";
    return (side === "away") === p > 0.5 ? "favorite" : "underdog";
  }
  return null;
}

/**
 * Every eligible selection for one game at the decision: the spread side and
 * the total side the model takes against the quote, the moneyline side whose
 * model chance beats the no-vig chance, and the first-half spread and total
 * (logged "unavailable": no real quote exists). A market with no quote is
 * still logged, side null, status "missing", so coverage is on the record.
 */
export function decisionSelections(
  game: DecisionGame,
  read: Pick<FourFactorsRead, "projection">,
  quote: DecisionQuote,
  open: Quote | null,
  meta: { modelVersion: string; generatedAt: Date; publishedAt: Date; h1Share: { margin: number; total: number } }
): DecisionSelection[] {
  const m = read.projection.awayMargin;
  const t = read.projection.total;
  const base = {
    schema: DECISION_SCHEMA as typeof DECISION_SCHEMA,
    eventId: game.eventId,
    startsAt: game.startsAt,
    season: game.season,
    slate: etDate(game.startsAt),
    modelVersion: meta.modelVersion,
    generatedAt: meta.generatedAt.toISOString(),
    publishedAt: meta.publishedAt.toISOString(),
    provider: quote.provider,
    book: quote.book,
    quoteSource: quote.source,
    quotedAt: quote.quotedAt,
    quoteAgeMinutes: quote.ageMinutes,
    modelAwayMargin: m,
    modelTotal: t,
    quote: {
      awaySpread: quote.awaySpread,
      awaySpreadPrice: quote.awaySpreadPrice,
      homeSpreadPrice: quote.homeSpreadPrice,
      total: quote.total,
      overPrice: quote.overPrice,
      underPrice: quote.underPrice,
      awayMl: quote.awayMl,
      homeMl: quote.homeMl,
      spreadCheck: quote.spreadCheck,
      postedAwaySpread: quote.postedAwaySpread,
    },
    neutral: game.neutral,
  };
  const empty = {
    side: null,
    line: null,
    modelLine: null,
    gap: null,
    american: null,
    decimal: null,
    implied: null,
    noVig: null,
    modelProb: null,
    role: null,
    location: null,
    bookFavMargin: null,
    modelFavMargin: null,
    confidence: null,
    tier: null,
    open: { line: null, american: null, check: null },
  };
  const loc = (side: "away" | "home"): DecisionSelection["location"] => (game.neutral ? "neutral" : side);
  const priced = (american: number | null, other: number | null) => ({
    american: valid(american) ? american : null,
    decimal: valid(american) ? americanToDecimal(american) : null,
    implied: valid(american) ? americanToImpliedProbability(american) : null,
    noVig: noVig(american, other),
  });
  const conf = (c: ReturnType<typeof confidenceFor>) => (c ? { label: c.label, score: c.score, n: c.w + c.l } : null);
  const out: DecisionSelection[] = [];

  // Spread.
  const sp = quote.awaySpread;
  const spreadStatus = quoteStatus(sp !== null && valid(quote.awaySpreadPrice) && valid(quote.homeSpreadPrice), quote.ageMinutes);
  const d = sp === null ? 0 : m + sp; // + : the model likes the away side more than the line
  if (sp === null || d === 0) out.push({ ...base, ...empty, market: "spread", quoteStatus: sp === null ? "missing" : spreadStatus });
  else {
    const side = d > 0 ? "away" : "home";
    const line = side === "away" ? sp : -sp;
    const favIsAway = sp < 0;
    const os = open?.awaySpread ?? null;
    const gap = Math.abs(d);
    out.push({
      ...base,
      market: "spread",
      side,
      quoteStatus: spreadStatus,
      line,
      modelLine: side === "away" ? -m : m,
      gap,
      ...priced(side === "away" ? quote.awaySpreadPrice : quote.homeSpreadPrice, side === "away" ? quote.homeSpreadPrice : quote.awaySpreadPrice),
      modelProb: normCdf(((side === "away" ? m : -m) + line) / MARGIN_SIGMA),
      role: roleOf(quote, side),
      location: loc(side),
      bookFavMargin: sp === 0 ? null : Math.abs(sp),
      modelFavMargin: sp === 0 ? null : favIsAway ? m : -m,
      confidence: conf(confidenceFor("spread", gap, game.neutral)),
      tier: PLAY_TIERS.find((x) => x.kind === "spread" && gap >= x.min && gap < x.max && (!x.neutralOnly || game.neutral))?.key ?? null,
      open: { line: os === null ? null : side === "away" ? os : -os, american: open ? (side === "away" ? open.awaySpreadPrice : open.homeSpreadPrice) : null, check: open?.spreadCheck ?? null },
    });
  }

  // Total.
  const tl = quote.total;
  const totalStatus = quoteStatus(tl !== null && valid(quote.overPrice) && valid(quote.underPrice), quote.ageMinutes);
  if (tl === null || t === tl) out.push({ ...base, ...empty, market: "total", quoteStatus: tl === null ? "missing" : totalStatus });
  else {
    const side = t > tl ? "over" : "under";
    const gap = Math.abs(t - tl);
    out.push({
      ...base,
      market: "total",
      side,
      quoteStatus: totalStatus,
      line: tl,
      modelLine: t,
      gap,
      ...priced(side === "over" ? quote.overPrice : quote.underPrice, side === "over" ? quote.underPrice : quote.overPrice),
      modelProb: normCdf(((side === "over" ? 1 : -1) * (t - tl)) / TOTAL_SIGMA),
      role: null,
      bookFavMargin: null,
      modelFavMargin: null,
      location: game.neutral ? "neutral" : null,
      confidence: conf(confidenceFor("total", gap, game.neutral)),
      tier: PLAY_TIERS.find((x) => x.kind === "total" && gap >= x.min && gap < x.max)?.key ?? null,
      open: { line: open?.total ?? null, american: open ? (side === "over" ? open.overPrice : open.underPrice) : null, check: null },
    });
  }

  // Moneyline: the side whose model chance (normal around the projected margin) beats the no-vig chance.
  const nvAway = noVig(quote.awayMl, quote.homeMl);
  if (nvAway === null) out.push({ ...base, ...empty, market: "moneyline", quoteStatus: "missing" });
  else {
    const pAway = normCdf(m / MARGIN_SIGMA);
    const side = pAway >= nvAway ? "away" : "home";
    const own = side === "away" ? quote.awayMl : quote.homeMl;
    const other = side === "away" ? quote.homeMl : quote.awayMl;
    out.push({
      ...base,
      ...empty,
      market: "moneyline",
      side,
      quoteStatus: quoteStatus(true, quote.ageMinutes),
      ...priced(own, other),
      modelProb: side === "away" ? pAway : 1 - pAway,
      // The gap for a moneyline is in chance: the model's minus the no-vig, for the side.
      gap: Math.abs(pAway - nvAway),
      role: roleOf(quote, side),
      location: loc(side),
      open: { line: null, american: open ? (side === "away" ? open.awayMl : open.homeMl) : null, check: null },
    });
  }

  // First half: the full-game side × the share, against no real quote. Logged so the gap in coverage is on the record.
  for (const market of ["h1spread", "h1total"] as const) {
    const full = out.find((x) => x.market === (market === "h1spread" ? "spread" : "total"))!;
    const share = market === "h1spread" ? meta.h1Share.margin : meta.h1Share.total;
    const c = full.gap === null ? null : h1ConfidenceFor(market === "h1spread" ? "spread" : "total", full.gap, game.neutral);
    out.push({
      ...base,
      ...empty,
      market,
      side: full.side,
      quoteStatus: "unavailable",
      modelLine: full.modelLine === null ? null : full.modelLine * share,
      role: full.role,
      location: full.location,
      confidence: c ? { label: c.label, score: c.score, n: c.w + c.l } : null,
    });
  }
  return out;
}

/** The decision's selection key in the ledger: the side, or "none". */
export const selectionKeyOf = (s: DecisionSelection) => s.side ?? "none";
export const marketKeyOf = (s: DecisionSelection) => `cbbdec:${s.market}`;

export interface Final {
  homeScore: number;
  awayScore: number;
}

export interface DecisionGrade {
  result: "hit" | "miss" | "push" | "void";
  /** Away margin for spreads and moneylines, the total for totals; null when void without a score. */
  actual: number | null;
  /** The side's closing number (spread/total) and price, the no-vig chance at the close, and the close's poll time. */
  closingLine: number | null;
  closingPrice: number | null;
  closingProb: number | null;
  closingQuotedAt: Date | null;
  /** The whole closing quote (both sides, both moneylines, the total), for cohort G and audits. */
  closingQuote: Quote | null;
}

/** The side's result at a number (+1 cover / win, −1 not, 0 push). */
export function outcomeAt(market: DecisionMarket, side: DecisionSide, line: number | null, final: { margin: number; total: number }): number {
  if (market === "total") return Math.sign((final.total - line!) * (side === "over" ? 1 : -1));
  const margin = side === "away" ? final.margin : -final.margin;
  if (market === "moneyline") return Math.sign(margin);
  return Math.sign(margin + line!);
}

const resultOf = (x: number): DecisionGrade["result"] => (x > 0 ? "hit" : x < 0 ? "miss" : "push");

/**
 * Settle one logged selection. Void when the game didn't finish, the
 * selection took no side, or it had no real price at the decision (first
 * halves, missing quotes): an unpriced selection is never graded as a bet.
 * The close is the last quote before tip, from the same book, checked the
 * same way; a contradicted closing spread counts as no close.
 */
export function gradeDecision(s: DecisionSelection, final: Final | null, close: (Quote & { quotedAt: Date | null }) | null): DecisionGrade {
  const none = { closingLine: null, closingPrice: null, closingProb: null, closingQuotedAt: null, closingQuote: null };
  if (!final) return { result: "void", actual: null, ...none };
  const f = { margin: final.awayScore - final.homeScore, total: final.awayScore + final.homeScore };
  const actual = s.market === "total" || s.market === "h1total" ? f.total : f.margin;
  if (!s.side || s.american === null || s.quoteStatus === "missing" || s.quoteStatus === "unavailable") return { result: "void", actual, ...none };
  const result = resultOf(outcomeAt(s.market, s.side, s.line, f));
  if (!close) return { result, actual, ...none };
  const { quotedAt, ...closingQuote } = close;
  let closingLine: number | null = null;
  let closingPrice: number | null = null;
  let closingProb: number | null = null;
  if (s.market === "spread" && close.awaySpread !== null) {
    closingLine = s.side === "away" ? close.awaySpread : -close.awaySpread;
    closingPrice = s.side === "away" ? close.awaySpreadPrice : close.homeSpreadPrice;
    closingProb = noVig(closingPrice, s.side === "away" ? close.homeSpreadPrice : close.awaySpreadPrice);
  } else if (s.market === "total" && close.total !== null) {
    closingLine = close.total;
    closingPrice = s.side === "over" ? close.overPrice : close.underPrice;
    closingProb = noVig(closingPrice, s.side === "over" ? close.underPrice : close.overPrice);
  } else if (s.market === "moneyline") {
    closingPrice = s.side === "away" ? close.awayMl : close.homeMl;
    closingProb = noVig(closingPrice, s.side === "away" ? close.homeMl : close.awayMl);
  }
  return { result, actual, closingLine, closingPrice: valid(closingPrice) ? closingPrice : null, closingProb, closingQuotedAt: quotedAt, closingQuote };
}

/**
 * Closing-line value of one settled selection.
 *   points: how many points better the decision's number was than the close's, for the side (spread, total).
 *   prob: the market's no-vig chance at the close that the side wins at the DECISION's number, minus the
 *         no-vig chance at the decision. Spreads and totals move the close's chance to the decision's number
 *         along the normal (MARGIN_SIGMA / TOTAL_SIGMA); a moneyline compares the chances directly.
 */
export function clv(s: Pick<DecisionSelection, "market" | "side" | "line" | "noVig">, g: Pick<DecisionGrade, "closingLine" | "closingProb">): { points: number | null; prob: number | null } {
  if (!s.side || s.noVig === null) return { points: null, prob: null };
  if (s.market === "moneyline") return { points: null, prob: g.closingProb === null ? null : g.closingProb - s.noVig };
  if (s.line === null || g.closingLine === null) return { points: null, prob: null };
  // A bigger spread number is better for the side; for totals a lower over / higher under is better.
  const points = s.market === "spread" ? s.line - g.closingLine : s.side === "over" ? g.closingLine - s.line : s.line - g.closingLine;
  if (g.closingProb === null) return { points, prob: null };
  const sigma = s.market === "spread" ? MARGIN_SIGMA : TOTAL_SIGMA;
  const atDecision = normCdf(normInv(g.closingProb) + points / sigma);
  return { points, prob: atDecision - s.noVig };
}
