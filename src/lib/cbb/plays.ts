/**
 * The day's best college basketball plays (docs/cbb-plays.md): games where the
 * four-factors line (v6; v5 before 2026-12-09, v4 before 2026-12-08) sits far from the book's line, in the tiers that won
 * in both of the last two seasons. Pure.
 *
 * What the backtest found (scripts/cbb-plays-backtest.py, 2025-26 and
 * 2026-27 to Dec 7, ratings from the games before each day only; spreads
 * re-run on v6 2026-12-09, without the 59 opening spreads that contradict
 * their own opening moneyline, lineIntegrity.ts):
 *   - Where the model sat 6+ points off DraftKings' opening spread, the line
 *     then moved toward it in 88% of games, and its side won 63% at the
 *     opening number (64% at neutral sites on only 28 games, 63% elsewhere).
 *     At the closing number it won 51%: by the close the market has caught up.
 *     (Before the contradicted openers came out the neutral tier read 50–14,
 *     78%: most of that was the feed error.)
 *   - So the edge is in the timing: a play is worth what the line still
 *     offers when it's taken. The records below are at the opening line; the
 *     live record grades each play at the line when the daily job froze it
 *     (the evening before, 11:37 pm ET, once its line is posted; else 10:37
 *     am ET) and at the close.
 *
 * Tiers are judged on the line on offer now (the current line, else the
 * open). A game gets at most one spread play and one total play.
 */
import type { FourFactorsRead } from "./fourFactors";
import type { SlateLine } from "./espnSlate";

export interface PlayRecord {
  w: number;
  l: number;
}

export interface PlayTier {
  key: "neutral6" | "spread6" | "spread4" | "total6";
  label: string;
  kind: "spread" | "total";
  /** Points between v4 and the line: at least `min`, under `max`. */
  min: number;
  max: number;
  neutralOnly: boolean;
  /** Backtest, both seasons: v4's side at the opening line. */
  atOpen: PlayRecord;
  /** The same plays at the closing line. */
  atClose: PlayRecord;
  /** Games where the line moved from open to close, and how many moved toward v4. */
  moved: { toward: number; of: number };
  /** Each season at the opening line. */
  seasons: { season: string; w: number; l: number }[];
}

/** Ordered best first: a game takes the first tier it fits, so the tiers don't overlap (the 6+ tier's record leaves out neutral sites). */
export const PLAY_TIERS: PlayTier[] = [
  {
    key: "neutral6",
    label: "Neutral site, spread 6+ off",
    kind: "spread",
    min: 6,
    max: Infinity,
    neutralOnly: true,
    atOpen: { w: 18, l: 10 },
    atClose: { w: 16, l: 12 },
    moved: { toward: 22, of: 23 },
    seasons: [
      { season: "2025-26", w: 12, l: 8 },
      { season: "2026-27", w: 6, l: 2 },
    ],
  },
  {
    key: "spread6",
    label: "Spread 6+ off (not neutral)",
    kind: "spread",
    min: 6,
    max: Infinity,
    neutralOnly: false,
    atOpen: { w: 84, l: 49 },
    atClose: { w: 66, l: 67 },
    moved: { toward: 101, of: 117 },
    seasons: [
      { season: "2025-26", w: 36, l: 23 },
      { season: "2026-27", w: 48, l: 26 },
    ],
  },
  {
    key: "spread4",
    label: "Spread 4–6 off",
    kind: "spread",
    min: 4,
    max: 6,
    neutralOnly: false,
    atOpen: { w: 268, l: 177 },
    atClose: { w: 250, l: 195 },
    moved: { toward: 243, of: 338 },
    seasons: [
      { season: "2025-26", w: 176, l: 119 },
      { season: "2026-27", w: 92, l: 58 },
    ],
  },
  {
    key: "total6",
    label: "Total 6+ off",
    kind: "total",
    min: 6,
    max: Infinity,
    neutralOnly: false,
    atOpen: { w: 147, l: 111 },
    atClose: { w: 127, l: 131 },
    moved: { toward: 190, of: 231 },
    seasons: [
      { season: "2025-26", w: 100, l: 80 },
      { season: "2026-27", w: 47, l: 31 },
    ],
  },
];

export const winRate = (r: PlayRecord): number | null => (r.w + r.l ? r.w / (r.w + r.l) : null);
/** Return per unit staked at −110. */
export const roi110 = (r: PlayRecord): number | null => (r.w + r.l ? (r.w * (100 / 110) - r.l) / (r.w + r.l) : null);

export interface PlayGame {
  eventId: string;
  startsAt: string;
  away: string;
  home: string;
  neutral: boolean;
  read: FourFactorsRead;
  /** The line on offer now (or when the play was frozen). */
  line: SlateLine;
  /** The opening line, when known. */
  open: SlateLine | null;
}

export interface CbbPlay {
  eventId: string;
  startsAt: string;
  away: string;
  home: string;
  neutral: boolean;
  tier: PlayTier;
  side: "away" | "home" | "over" | "under";
  /** The number on offer for the side: its spread (+3.5), or the total. */
  line: number;
  /** v4's number for the same side, on the same scale. */
  model: number;
  /** Points between v4 and the line (always positive). */
  gap: number;
  /** The side's opening number, and how far the line has since moved toward it (+) or away (−). */
  open: number | null;
  moved: number | null;
}

function tierFor(kind: PlayTier["kind"], gap: number, neutral: boolean): PlayTier | null {
  return PLAY_TIERS.find((t) => t.kind === kind && gap >= t.min && gap < t.max && (!t.neutralOnly || neutral)) ?? null;
}

/** The plays in one game: at most one spread and one total. */
export function playsForGame(g: PlayGame): CbbPlay[] {
  const out: CbbPlay[] = [];
  const base = { eventId: g.eventId, startsAt: g.startsAt, away: g.away, home: g.home, neutral: g.neutral };
  const sp = g.line.awaySpread;
  if (sp !== null) {
    const d = g.read.projection.awayMargin - -sp; // + : v4 likes the away side more than the line
    const tier = tierFor("spread", Math.abs(d), g.neutral);
    if (tier) {
      const away = d > 0;
      const os = g.open?.awaySpread ?? null;
      out.push({
        ...base,
        tier,
        side: away ? "away" : "home",
        line: away ? sp : -sp,
        model: away ? -g.read.projection.awayMargin : g.read.projection.awayMargin,
        gap: Math.abs(d),
        open: os === null ? null : away ? os : -os,
        moved: os === null ? null : away ? os - sp : sp - os,
      });
    }
  }
  const tl = g.line.total;
  if (tl !== null) {
    const d = g.read.projection.total - tl;
    const tier = tierFor("total", Math.abs(d), g.neutral);
    if (tier) {
      const over = d > 0;
      const ot = g.open?.total ?? null;
      out.push({ ...base, tier, side: over ? "over" : "under", line: tl, model: g.read.projection.total, gap: Math.abs(d), open: ot, moved: ot === null ? null : over ? tl - ot : ot - tl });
    }
  }
  return out;
}

/** Every play on a slate, best tier first, then the widest gap. */
export function cbbPlays(games: PlayGame[]): CbbPlay[] {
  const rank = (p: CbbPlay) => PLAY_TIERS.indexOf(p.tier);
  return games.flatMap(playsForGame).sort((a, b) => rank(a) - rank(b) || b.gap - a.gap);
}

/** "Alabama +10.5", "Houston −3", "Over 155.5". */
export function pickLabel(p: Pick<CbbPlay, "side" | "line" | "away" | "home">, name = (s: string) => s): string {
  if (p.side === "over" || p.side === "under") return `${p.side === "over" ? "Over" : "Under"} ${p.line}`;
  const n = p.line === 0 ? "PK" : p.line > 0 ? `+${p.line}` : `−${Math.abs(p.line)}`;
  return `${name(p.side === "away" ? p.away : p.home)} ${n}`;
}

export interface FrozenPlayInput {
  game: PlayGame;
  /** The last line before tip. */
  close: SlateLine;
  final: { margin: number; total: number };
}

export interface LiveTierRecord {
  key: PlayTier["key"];
  /** At the line when the play was frozen, and at the close. */
  posted: PlayRecord & { p: number };
  close: PlayRecord & { p: number };
  /** Plays whose line moved between the freeze and the close, and how many moved toward the play. */
  moved: { toward: number; of: number };
}

/** +1 the side covers / goes over, −1 it doesn't, 0 a push. */
function result(p: CbbPlay, line: number, final: { margin: number; total: number }): number {
  if (p.side === "over" || p.side === "under") return Math.sign((final.total - line) * (p.side === "over" ? 1 : -1));
  const margin = p.side === "away" ? final.margin : -final.margin;
  return Math.sign(margin + line);
}

/** The live record of frozen plays, by tier: each play judged at the line it was frozen at, then at the close. */
export function gradePlays(inputs: FrozenPlayInput[]): LiveTierRecord[] {
  const out = new Map<PlayTier["key"], LiveTierRecord>(PLAY_TIERS.map((t) => [t.key, { key: t.key, posted: { w: 0, l: 0, p: 0 }, close: { w: 0, l: 0, p: 0 }, moved: { toward: 0, of: 0 } }]));
  const tally = (r: PlayRecord & { p: number }, x: number) => (x > 0 ? r.w++ : x < 0 ? r.l++ : r.p++);
  for (const x of inputs) {
    for (const p of playsForGame(x.game)) {
      const rec = out.get(p.tier.key)!;
      tally(rec.posted, result(p, p.line, x.final));
      const total = p.side === "over" || p.side === "under";
      const c = total ? x.close.total : x.close.awaySpread === null ? null : p.side === "away" ? x.close.awaySpread : -x.close.awaySpread;
      if (c === null) continue;
      tally(rec.close, result(p, c, x.final));
      // Toward the play: a smaller number for a spread side or an under, a bigger one for an over.
      const mv = p.side === "over" ? c - p.line : p.line - c;
      if (mv !== 0) {
        rec.moved.of++;
        if (mv > 0) rec.moved.toward++;
      }
    }
  }
  return [...out.values()];
}

/**
 * The gap as a share of the line, in whole percent: 9 points off a 27-point spread is 33%, 2 off a 4-point
 * spread is 50%. Context only, not a ranking: the backtest's win rates follow the points, not the share. Null
 * for a pick'em or a line under half a point, where a share means nothing.
 */
export function gapPercent(gap: number, line: number): number | null {
  return Math.abs(line) < 0.5 ? null : Math.round((100 * gap) / Math.abs(line));
}

/** "9.0 pts · 33% of the line", or just the points for a pick'em. */
export function gapLabel(gap: number, line: number): string {
  const pct = gapPercent(gap, line);
  return `${gap.toFixed(1)} pts${pct === null ? "" : ` · ${pct}% of the line`}`;
}
