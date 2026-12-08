/**
 * First-half plays and leans (docs/cbb-plays.md). Pure.
 *
 * No feed we read for free posts first-half lines for college basketball, so
 * the line is a proxy: the full-game line × the share of the margin (53.5%)
 * or total (46.8%) Division I teams score in the first half (audit.ts). Our
 * first-half number is the four-factors full-game number × the same share, so the
 * distance between them is the full-game distance × the share, and the tiers
 * and confidence bins are keyed on the full-game distance, as in the
 * backtest (scripts/cbb-plays-backtest.py, the first-half section): the
 * first-half score graded against the proxy built from DraftKings' opening
 * line, 2025-26 and 2026-27 to Dec 6.
 *
 * A proxy isn't a book's line: books shade first halves on their own, so
 * these rates can run lower against real prices. The live record grades
 * frozen plays on the actual first-half score against the proxy from the
 * frozen line and from the close.
 */
import { FIRST_HALF_MARGIN_SHARE, FIRST_HALF_TOTAL_SHARE } from "./audit";
import { confidenceRange, type Confidence, type ConfidenceBin, type GameLean } from "./leans";
import type { PlayGame, PlayRecord } from "./plays";

export interface H1Tier {
  key: "h1neutral6" | "h1total6";
  label: string;
  kind: "spread" | "total";
  /** Full-game points between the model and the line. */
  min: number;
  neutralOnly: boolean;
  /** Backtest: the first-half score against the proxy from the opening line, and from the close. */
  atOpen: PlayRecord;
  atClose: PlayRecord;
  seasons: { season: string; w: number; l: number }[];
}

/**
 * Only what held in both seasons. First-half spreads away from neutral sites
 * covered 50–57% with no order to it (v5: 6+ went 70–53, 4–6 went 161–157),
 * so they get no tier.
 */
export const H1_PLAY_TIERS: H1Tier[] = [
  {
    key: "h1neutral6",
    label: "1st half, neutral site, spread 6+ off",
    kind: "spread",
    min: 6,
    neutralOnly: true,
    atOpen: { w: 47, l: 20 },
    atClose: { w: 37, l: 30 },
    seasons: [
      { season: "2025-26", w: 26, l: 13 },
      { season: "2026-27", w: 21, l: 7 },
    ],
  },
  {
    key: "h1total6",
    label: "1st-half total, 6+ off",
    kind: "total",
    min: 6,
    neutralOnly: false,
    atOpen: { w: 153, l: 105 },
    atClose: { w: 141, l: 117 },
    seasons: [
      { season: "2025-26", w: 112, l: 68 },
      { season: "2026-27", w: 41, l: 37 },
    ],
  },
];

/**
 * First-half confidence: the first-half score's cover rate against the proxy
 * from the open, by the full-game distance. Away from neutral sites the
 * spread bins from 2 points up are pooled (v5: 51–57% with no order to it:
 * 6+ went 70–53, 4–6 161–157, 3–4 297–246), which is what they are: about a
 * coin flip. Spread bins re-run on v5 2026-12-08; totals unchanged.
 */
export const H1_CONFIDENCE: ConfidenceBin[] = [
  { kind: "spread", min: 6, max: Infinity, neutral: true, w: 47, l: 20 },
  { kind: "spread", min: 4, max: 6, neutral: true, w: 49, l: 37 },
  { kind: "spread", min: 2, max: Infinity, neutral: null, w: 1057, l: 961 },
  { kind: "spread", min: 0, max: 2, neutral: null, w: 1808, l: 1746 },
  { kind: "total", min: 6, max: Infinity, neutral: null, w: 153, l: 105 },
  { kind: "total", min: 4, max: 6, neutral: null, w: 377, l: 329 },
  { kind: "total", min: 2, max: 4, neutral: null, w: 977, l: 862 },
  { kind: "total", min: 0, max: 2, neutral: null, w: 1448, l: 1461 },
];

const share = (kind: "spread" | "total") => (kind === "spread" ? FIRST_HALF_MARGIN_SHARE : FIRST_HALF_TOTAL_SHARE);

export function h1ConfidenceFor(kind: "spread" | "total", fullGap: number, neutral: boolean): Confidence | null {
  const b = H1_CONFIDENCE.find((c) => c.kind === kind && fullGap >= c.min && fullGap < c.max && (c.neutral === null || c.neutral === neutral));
  if (!b || b.w + b.l === 0) return null;
  const score = Math.round((100 * b.w) / (b.w + b.l));
  const label = score >= 65 ? "Strong" : score >= 57 ? "Solid" : score >= 53 ? "Lean" : "Coin flip";
  return { score, label, w: b.w, l: b.l, range: confidenceRange(b.w, b.l) };
}

export function h1TierFor(kind: "spread" | "total", fullGap: number, neutral: boolean): H1Tier | null {
  return H1_PLAY_TIERS.find((t) => t.kind === kind && fullGap >= t.min && (!t.neutralOnly || neutral)) ?? null;
}

const r1 = (x: number) => Math.round(x * 10) / 10;

/**
 * The first-half lean from the full-game lean: the same side, every number
 * × the first-half share (the parts too, so they still add up to the gap),
 * first-half confidence, and a note saying the line is a proxy.
 */
export function h1Lean(full: GameLean | null, g: Pick<PlayGame, "neutral">): (GameLean & { h1Tier: H1Tier | null; proxy: true }) | null {
  if (!full) return null;
  const k = share(full.kind);
  const scale = (rs: GameLean["for"]) =>
    rs.map((r) => ({
      points: r.points === null ? null : r.points * k,
      text: r.text.startsWith("The line:")
        ? `The proxy line: the full-game line × ${Math.round(k * 1000) / 10}%, ${full.kind === "total" ? r1(full.line * k) : `${full.line * k > 0 ? "+" : "−"}${Math.abs(r1(full.line * k))}`}.`
        : r.text,
    }));
  return {
    ...full,
    // The proxy to a tenth of a point.
    line: r1(full.line * k),
    model: r1(full.model * k),
    gap: full.gap * k,
    confidence: h1ConfidenceFor(full.kind, full.gap, g.neutral),
    tier: null,
    h1Tier: h1TierFor(full.kind, full.gap, g.neutral),
    proxy: true,
    for: scale(full.for),
    against: scale(full.against),
    notes: [
      `No free feed posts first-half lines, so this is graded against a proxy: the full-game line × the first-half share (${Math.round(k * 1000) / 10}% of the ${full.kind === "total" ? "total" : "margin"}). Books shade first halves on their own.`,
      ...full.notes,
    ],
  };
}

export interface H1Play {
  eventId: string;
  startsAt: string;
  away: string;
  home: string;
  neutral: boolean;
  tier: H1Tier;
  side: GameLean["side"];
  /** The proxy line for the side and our first-half number, on the same scale. */
  line: number;
  model: number;
  gap: number;
}

/** The first-half plays on a slate (at most one per tier kind per game), best tier first, then the widest gap. */
export function cbbH1Plays(games: PlayGame[], lean: (g: PlayGame) => { spread: GameLean | null; total: GameLean | null }): H1Play[] {
  const out: H1Play[] = [];
  for (const g of games) {
    const l = lean(g);
    for (const full of [l.spread, l.total]) {
      const h = h1Lean(full, g);
      if (!h?.h1Tier) continue;
      out.push({ eventId: g.eventId, startsAt: g.startsAt, away: g.away, home: g.home, neutral: g.neutral, tier: h.h1Tier, side: h.side, line: h.line, model: h.model, gap: h.gap });
    }
  }
  const rank = (p: H1Play) => H1_PLAY_TIERS.indexOf(p.tier);
  return out.sort((a, b) => rank(a) - rank(b) || b.gap - a.gap);
}

export interface H1FrozenInput {
  game: PlayGame;
  close: { awaySpread: number | null; total: number | null };
  /** The first-half score, away − home and both. */
  h1: { margin: number; total: number };
}

export interface H1LiveRecord {
  key: H1Tier["key"];
  /** Against the proxy from the frozen line, and from the close. */
  posted: PlayRecord & { p: number };
  close: PlayRecord & { p: number };
}

/** The first-half plays' live record: each frozen read's first-half play, graded on the first-half score against the proxy. */
export function gradeH1Plays(inputs: H1FrozenInput[], lean: (g: PlayGame) => { spread: GameLean | null; total: GameLean | null }): H1LiveRecord[] {
  const out = new Map<H1Tier["key"], H1LiveRecord>(H1_PLAY_TIERS.map((t) => [t.key, { key: t.key, posted: { w: 0, l: 0, p: 0 }, close: { w: 0, l: 0, p: 0 } }]));
  const tally = (r: PlayRecord & { p: number }, x: number) => (x > 0 ? r.w++ : x < 0 ? r.l++ : r.p++);
  // +1 covers / goes over, −1 doesn't, 0 a push, for a side and a first-half line on its scale.
  const res = (side: GameLean["side"], line: number) => {
    if (side === "over" || side === "under") return (h: H1FrozenInput["h1"]) => Math.sign((h.total - line) * (side === "over" ? 1 : -1));
    return (h: H1FrozenInput["h1"]) => Math.sign((side === "away" ? h.margin : -h.margin) + line);
  };
  for (const x of inputs) {
    for (const p of cbbH1Plays([x.game], lean)) {
      const rec = out.get(p.tier.key)!;
      tally(rec.posted, res(p.side, p.line)(x.h1));
      const k = share(p.tier.kind);
      const c = p.tier.kind === "total" ? x.close.total : x.close.awaySpread === null ? null : p.side === "away" ? x.close.awaySpread : -x.close.awaySpread;
      if (c !== null) tally(rec.close, res(p.side, c * k)(x.h1));
    }
  }
  return [...out.values()];
}
