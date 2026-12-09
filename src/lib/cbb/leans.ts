/**
 * Every game's lean, its confidence and why (docs/cbb-plays.md). Pure.
 *
 * The lean is the side of the line on offer that the four-factors line (v4)
 * takes. The reasons are the read's own arithmetic: the projected margin is
 * exactly efficiency + home court + the four factors' corrections + last
 * season's prior + the conference scale + 3-point luck (v6), so each part is listed with the
 * points it pushes toward the lean (for) or away from it (against). With the
 * line counted as one more part, they add up to the gap between v4 and the line.
 *
 * Confidence is not a feeling: it is how often v4's side covered the opening
 * line in the last two seasons at the same distance from the line
 * (CONFIDENCE), with the sample size beside it.
 */
import { wilson } from "./grade";
import { FACTORS, HOME_COURT, type Factor, type FourFactorsRead } from "./fourFactors";
import { playsForGame, type PlayGame, type PlayTier } from "./plays";

/** One bin of the backtest: v4's side at the opening line, at this distance from it (scripts/cbb-plays-backtest.py). */
export interface ConfidenceBin {
  kind: "spread" | "total";
  min: number;
  max: number;
  /** Neutral-site games get their own bins from 4 points up. */
  neutral: boolean | null;
  w: number;
  l: number;
}

/**
 * Both seasons (2025-26, 2026-27 to Dec 7; spreads on v6), first matching bin wins: at 4+
 * points a neutral-site game takes the neutral bins and the others hold the
 * rest. Only the distance (and the site) is used: winning more of the eight
 * four-factor matchups, or the weighted factor edge, did not add consistently
 * at the same distance, so neither is in the score (docs/cbb-plays.md).
 *
 * Rebuilt 2026-12-09 without the 59 opening spreads that contradict their own
 * opening moneyline (a feed error: the teams swapped; lineIntegrity.ts). Those
 * games' totals stay in. Before: neutral 6+ 50–14, neutral 4–6 66–28, 6+
 * 89–49 (docs/cbb-market-audit.md, data quality).
 */
export const CONFIDENCE: ConfidenceBin[] = [
  { kind: "spread", min: 6, max: Infinity, neutral: true, w: 18, l: 10 },
  { kind: "spread", min: 4, max: 6, neutral: true, w: 60, l: 25 },
  { kind: "spread", min: 6, max: Infinity, neutral: null, w: 84, l: 49 },
  { kind: "spread", min: 4, max: 6, neutral: null, w: 208, l: 152 },
  { kind: "spread", min: 3, max: 4, neutral: null, w: 291, l: 257 },
  { kind: "spread", min: 2, max: 3, neutral: null, w: 579, l: 459 },
  { kind: "spread", min: 1, max: 2, neutral: null, w: 808, l: 766 },
  { kind: "spread", min: 0, max: 1, neutral: null, w: 958, l: 956 },
  { kind: "total", min: 6, max: Infinity, neutral: null, w: 147, l: 111 },
  { kind: "total", min: 4, max: 6, neutral: null, w: 388, l: 323 },
  { kind: "total", min: 2, max: 4, neutral: null, w: 987, l: 855 },
  { kind: "total", min: 0, max: 2, neutral: null, w: 1458, l: 1457 },
];

/** Fewer decided games than this and a bin gets no grade, only "Small sample" (the audit's minimum cell, docs/cbb-market-audit.md). */
export const MIN_CONFIDENCE_SAMPLE = 50;

export interface Confidence {
  /** v4's side's cover rate at the opening line in the backtest, at this distance (0–100). */
  score: number;
  label: ConfidenceLabel;
  w: number;
  l: number;
  /** The 95% range for the true rate behind the score (Wilson), 0–100: how exactly the backtest pins it down. */
  range: [number, number];
}

/** The 95% range (Wilson) behind a w–l record, in whole percent. */
export function confidenceRange(w: number, l: number): [number, number] {
  const r = wilson(w, w + l)!;
  return [Math.round(r[0] * 100), Math.round(r[1] * 100)];
}

export type ConfidenceLabel = "Strong" | "Solid" | "Lean" | "Coin flip" | "Small sample";

/**
 * A bin's record as a confidence: the score is its cover rate; the label
 * needs the evidence behind it. Under MIN_CONFIDENCE_SAMPLE decided games
 * it's "Small sample", whatever the rate. "Strong" (65+) also needs the 95%
 * range's low end at Solid's 57 or better, else it shows as Solid.
 */
export function confidenceOf(w: number, l: number): Confidence | null {
  if (w + l === 0) return null;
  const score = Math.round((100 * w) / (w + l));
  const range = confidenceRange(w, l);
  // −110 needs 52.4%.
  const label: ConfidenceLabel =
    w + l < MIN_CONFIDENCE_SAMPLE ? "Small sample" : score >= 65 && range[0] >= 57 ? "Strong" : score >= 57 ? "Solid" : score >= 53 ? "Lean" : "Coin flip";
  return { score, label, w, l, range };
}

export function confidenceFor(kind: "spread" | "total", gap: number, neutral: boolean): Confidence | null {
  const b = CONFIDENCE.find((c) => c.kind === kind && gap >= c.min && gap < c.max && (c.neutral === null || c.neutral === neutral));
  return b ? confidenceOf(b.w, b.l) : null;
}

export interface Reason {
  /** Points toward the lean (+) or away from it (−); null for context with no points of its own. */
  points: number | null;
  text: string;
}

export interface GameLean {
  kind: "spread" | "total";
  side: "away" | "home" | "over" | "under";
  /** The line on offer for the side, and v4's number on the same scale. */
  line: number;
  model: number;
  gap: number;
  confidence: Confidence | null;
  /** The best-plays tier the lean falls in, if any. */
  tier: PlayTier | null;
  /** The parts of the projection that push toward the lean, biggest first, then those that push against it. */
  for: Reason[];
  against: Reason[];
  /** Context: the market's move, the battles count. */
  notes: string[];
}

const r1 = (x: number) => Math.round(x * 10) / 10;
const pct = (x: number) => `${x.toFixed(1)}%`;
const net = (e: { adjOe: number; adjDe: number }) => e.adjOe - e.adjDe;
const sgn = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(1)}`;
const school = (side: "away" | "home", g: PlayGame) => (side === "away" ? g.away : g.home);

/** A factor's matchup in words: both ends, offense against what the defense allows. */
function factorText(read: FourFactorsRead, f: Factor, g: PlayGame): string {
  const label = FACTORS.find((x) => x.key === f)!.label;
  const end = (e: "awayOffense" | "homeOffense") => {
    const b = read.battles.find((x) => x.end === e && x.factor === f)!;
    const o = e === "awayOffense" ? g.away : g.home;
    const d = e === "awayOffense" ? g.home : g.away;
    return `${o} ${pct(b.offense)} on offense vs ${d} allowing ${pct(b.defenseAllows)} (${b.winner === (e === "awayOffense" ? "away" : "home") ? o : d} wins it)`;
  };
  const why =
    f === "efg"
      ? "Efficiency already counts shooting, so the model trims this battle back"
      : "This battle decides more than efficiency alone shows, so the model adds to it";
  return `${label}: ${end("awayOffense")}; ${end("homeOffense")}. ${why} (fitted on 2025-26, checked on 2026-27).`;
}

function split(parts: Reason[]): { for: Reason[]; against: Reason[] } {
  const big = parts.filter((p) => p.points !== null && Math.abs(p.points) >= 0.05);
  return {
    for: big.filter((p) => p.points! > 0).sort((a, b) => b.points! - a.points!),
    against: big.filter((p) => p.points! < 0).sort((a, b) => a.points! - b.points!),
  };
}

/** A spread side's number as a bettor reads it: +3.5, −2, PK. */
const line = (x: number) => (x === 0 ? "PK" : `${x > 0 ? "+" : "−"}${Math.abs(x)}`);

function moveNote(open: number | null, now: number, toward: number | null, fmt: (x: number) => string = String): string | null {
  if (open === null || toward === null) return null;
  if (!toward) return `The line hasn't moved since it opened (${fmt(open)}).`;
  return `Opened ${fmt(open)}, now ${fmt(now)}: moved ${Math.abs(toward).toFixed(1)} ${toward > 0 ? "our way" : "against us"} so far.`;
}

/** The spread lean: the side v4 takes against the line on offer, with the parts of its margin. */
export function spreadLean(g: PlayGame): GameLean | null {
  const sp = g.line.awaySpread;
  if (sp === null) return null;
  const read = g.read;
  const d = read.projection.awayMargin + sp;
  if (d === 0) return null;
  const side: "away" | "home" = d > 0 ? "away" : "home";
  const s = side === "away" ? 1 : -1;
  const other = side === "away" ? "home" : "away";
  const lean = school(side, g);
  const opp = school(other, g);
  const parts: Reason[] = [];

  // Efficiency (the base margin without home court).
  const hca = read.neutral ? 0 : HOME_COURT;
  const eff = read.adjustments.base.awayMargin + hca;
  // v5 builds the margin from the spread ratings (last season inside them); v4 from the plain ones.
  const e = read.adjustments.spread?.efficiency ?? read.efficiency;
  const mine = side === "away" ? e.away : e.home;
  const theirs = side === "away" ? e.home : e.away;
  const rank = (x: "away" | "home") => (read.adjustments.spread?.ranks ?? read.ranks)[x];
  parts.push({
    points: s * eff,
    text: `Efficiency: ${lean} is ${sgn(net(mine))} per 100 possessions (offense ${mine.adjOe.toFixed(1)}, defense ${mine.adjDe.toFixed(1)}, #${rank(side)}) against ${opp}'s ${sgn(net(theirs))} (#${rank(other)}), over ${r1(read.projection.possessions)} possessions.`,
  });
  if (!read.neutral) parts.push({ points: s * -hca, text: `Home court: ${g.home} gets ${HOME_COURT} points.` });
  for (const { key } of FACTORS) {
    const pts = s * read.adjustments.margin[key];
    if (Math.abs(pts) >= 0.05) parts.push({ points: pts, text: factorText(read, key, g) });
  }
  const pr = read.adjustments.prior;
  if (pr && !read.adjustments.spread)
    parts.push({
      points: s * pr.awayMargin,
      text: `Last season: the same matchup from last season's final ratings had ${pr.read.awayMargin >= 0 ? g.away : g.home} by ${Math.abs(pr.read.awayMargin).toFixed(1)}; it counts ${Math.round(pr.weight * 100)}% with ${pr.games} games played.`,
    });
  const scale = read.adjustments.scale ?? 1;
  // v6's 3-point luck is added after the scale.
  const luck = read.adjustments.threeLuck ?? null;
  const scaled = read.projection.awayMargin - (luck?.awayMargin ?? 0);
  if (scale !== 1) {
    const before = scaled / scale;
    parts.push({
      points: s * (scaled - before),
      text:
        scale > 1
          ? `Non-conference blowout: projected margins of 10+ run ${Math.round((scale - 1) * 100)}% bigger than the raw line (favorites in buy games beat it).`
          : `Conference game: margins run ${Math.round((1 - scale) * 100)}% smaller than the raw line (teams that know each other play closer).`,
    });
  }
  if (luck && Math.abs(luck.awayMargin) >= 0.05) {
    const hot = luck.edge > 0 ? g.away : g.home;
    const cold = luck.edge > 0 ? g.home : g.away;
    parts.push({
      points: s * luck.awayMargin,
      text: `3-point luck: in this matchup, threes have gone ${Math.abs(luck.edge).toFixed(1)} points of 3P% better for ${hot} than for ${cold} (each offense's 3P% and what the other defense has allowed). Hot and cold runs from three even out, so the line moves ${Math.abs(luck.awayMargin).toFixed(1)} toward ${cold}.`,
    });
  }
  // The line itself, so the parts add up to the gap: points the line gives the lean side count for it, points it must win by count against.
  const pick = side === "away" ? sp : -sp;
  if (pick !== 0) parts.push({ points: pick, text: pick > 0 ? `The line: ${lean} gets ${pick} points.` : `The line: ${lean} has to win by more than ${-pick}.` });
  const play = playsForGame(g).find((p) => p.tier.kind === "spread") ?? null;
  const notes = [
    `${lean} wins ${read.wins[side]} of the 8 four-factor matchups.`,
    read.adjustments.spread && read.adjustments.prior
      ? `Early season: each team's ratings start from its own last season, worth 3 games, which fades as games come in (${read.adjustments.prior.games} played).`
      : null,
    moveNote(play?.open ?? (g.open?.awaySpread == null ? null : side === "away" ? g.open.awaySpread : -g.open.awaySpread), pick, play?.moved ?? (g.open?.awaySpread == null ? null : side === "away" ? g.open.awaySpread - sp : sp - g.open.awaySpread), line),
  ].filter((x): x is string => !!x);
  return {
    kind: "spread",
    side,
    line: pick,
    model: side === "away" ? -read.projection.awayMargin : read.projection.awayMargin,
    gap: Math.abs(d),
    confidence: confidenceFor("spread", Math.abs(d), g.neutral),
    tier: play?.tier ?? null,
    ...split(parts),
    notes,
  };
}

/** The total lean: over or under the line on offer, with the parts of the projected total. */
export function totalLean(g: PlayGame): GameLean | null {
  const tl = g.line.total;
  if (tl === null) return null;
  const read = g.read;
  const d = read.projection.total - tl;
  if (d === 0) return null;
  const side: "over" | "under" = d > 0 ? "over" : "under";
  const s = side === "over" ? 1 : -1;
  const e = read.efficiency;
  const parts: Reason[] = [
    {
      // Efficiency and pace against the line: the starting point.
      points: s * (read.adjustments.base.total - tl),
      text: `Efficiency and pace: ${r1(read.projection.possessions)} possessions (tempos ${e.away.adjT.toFixed(1)} and ${e.home.adjT.toFixed(1)}); ${g.away}'s offense ${e.away.adjOe.toFixed(1)} vs ${g.home}'s defense ${e.home.adjDe.toFixed(1)}, ${g.home}'s offense ${e.home.adjOe.toFixed(1)} vs ${g.away}'s defense ${e.away.adjDe.toFixed(1)}: ${r1(read.adjustments.base.total)} points before the corrections, against a line of ${tl}.`,
    },
    {
      points: s * read.adjustments.totalOpp3,
      text: `3-point luck: opponents have shot ${read.adjustments.totalOpp3 > 0 ? "cold" : "hot"} from three against these two defenses, which mostly evens out, so the total moves ${read.adjustments.totalOpp3 > 0 ? "up" : "down"}.`,
    },
    {
      points: s * read.adjustments.totalShooting,
      text: `Shooting: efficiency already counts the two offenses' shooting matchups, so the model trims them back, moving the total ${read.adjustments.totalShooting > 0 ? "up" : "down"}.`,
    },
  ];
  const pr = read.adjustments.prior;
  if (pr) parts.push({ points: s * pr.total, text: `Last season: the same matchup from last season's ratings totaled ${pr.read.total.toFixed(1)}; it counts with ${pr.games} games played.` });
  const play = playsForGame(g).find((p) => p.tier.kind === "total") ?? null;
  const ot = g.open?.total ?? null;
  return {
    kind: "total",
    side,
    line: tl,
    model: read.projection.total,
    gap: Math.abs(d),
    confidence: confidenceFor("total", Math.abs(d), g.neutral),
    tier: play?.tier ?? null,
    ...split(parts),
    notes: [moveNote(ot, tl, ot === null ? null : side === "over" ? tl - ot : ot - tl)].filter((x): x is string => !!x),
  };
}
