/**
 * The CBB matchup composite (docs/cbb-composite.md). For every game and every
 * category:
 *
 *   composite(team) = mean(season average, venue average)
 *
 * where the venue average is the team's HOME average when it hosts and its
 * AWAY average when it travels — a raw season average hides how differently a
 * team plays at home and on the road; the composite blends the two so the
 * number reflects tonight's conditions. At a neutral site neither team is at
 * home: both use their away averages (the road splits are the closer read of
 * a game away from home), and the game is flagged neutral.
 *
 *   matchup = away composite − home composite   (positive favors the away team)
 *
 * oriented per category so positive always favors away (a lower-is-better
 * stat flips). Margin and total categories turn the composites into points
 * and are set against the posted line (the 1H margin against half the
 * full-game spread, a proxy); side categories are scaled into a z-score by
 * how widely a two-team difference in the stat varies across Division I. A
 * lean surfaces only past its category's threshold. Pure.
 */
import { CATEGORIES, type Category } from "./categories";
import type { TrRow } from "./teamRankings";

export type Venue = "home" | "away" | "neutral-away";

export interface CompositeParts {
  season: number;
  /** The venue split used (home or away average). */
  venueAvg: number;
  venue: "home" | "away";
  composite: number;
  /** No games at this venue yet: the season average stands in for the split. */
  noSplit?: true;
}

/**
 * A team's composite for a stat at a venue; null without a season average. A
 * team with no games at that venue yet (early season: a team that has only
 * played at home) has no split, so its season average stands alone.
 */
export function compositeOf(row: Pick<TrRow, "season" | "home" | "away"> | undefined, venue: Venue): CompositeParts | null {
  if (!row || row.season === null) return null;
  const split = venue === "home" ? "home" : "away";
  const venueAvg = row[split];
  if (venueAvg === null) return { season: row.season, venueAvg: row.season, venue: split, composite: row.season, noSplit: true };
  return { season: row.season, venueAvg, venue: split, composite: (row.season + venueAvg) / 2 };
}

/** The standard deviation of a stat's season averages across every team (a side category's scale). */
export function statSpread(rows: Pick<TrRow, "season">[]): number | null {
  const v = rows.map((r) => r.season).filter((x): x is number => x !== null);
  if (v.length < 20) return null;
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1));
  return sd > 0 ? sd : null;
}

export interface GameLines {
  /** The away team's spread (e.g. +5.5 when the home team is favored by 5.5); null without one. */
  awaySpread: number | null;
  total: number | null;
}

export interface CategoryRead {
  key: string;
  label: string;
  kind: Category["kind"];
  period: Category["period"];
  /** The composites behind the number, per stat: [points for, allowed] on a total. */
  away: CompositeParts[];
  home: CompositeParts[];
  /** side: oriented away − home; margin: projected away margin; total: projected total. */
  matchup: number;
  /** side: matchup ÷ (√2 × the stat's D1 spread); margin/total: points past the line, the 1H margin past half the full-game spread (null without a line). */
  edge: number | null;
  /** "away" | "home" | "over" | "under", or null when there's no lean (no line on a margin/total, or exactly even). */
  lean: "away" | "home" | "over" | "under" | null;
  /** Past the category's threshold: a lean worth surfacing. */
  surfaced: boolean;
  threshold: number;
  /** Why there's no read, when there isn't one. */
  missing?: string;
}

/**
 * Every category's read for one game. `stats` holds each TeamRankings stat's
 * rows by team slug; `spreads` each stat's D1 spread (statSpread).
 */
export function matchupReads(
  game: { awaySlug: string; homeSlug: string; neutral: boolean },
  stats: Map<string, Map<string, TrRow>>,
  spreads: Map<string, number | null>,
  lines: GameLines,
  categories: Category[] = CATEGORIES
): CategoryRead[] {
  const awayVenue: Venue = "away";
  const homeVenue: Venue = game.neutral ? "neutral-away" : "home";
  return categories.map((c): CategoryRead => {
    const base = { key: c.key, label: c.label, kind: c.kind, period: c.period, threshold: c.threshold };
    const away = c.stats.map((s) => compositeOf(stats.get(s)?.get(game.awaySlug), awayVenue));
    const home = c.stats.map((s) => compositeOf(stats.get(s)?.get(game.homeSlug), homeVenue));
    if (away.some((x) => !x) || home.some((x) => !x)) {
      return { ...base, away: away.filter(Boolean) as CompositeParts[], home: home.filter(Boolean) as CompositeParts[], matchup: NaN, edge: null, lean: null, surfaced: false, missing: "a team has no TeamRankings number for this stat" };
    }
    const a = away as CompositeParts[];
    const h = home as CompositeParts[];
    if (c.kind === "side") {
      const matchup = c.orientation * (a[0]!.composite - h[0]!.composite);
      const sd = spreads.get(c.stats[0]!) ?? null;
      // A matchup is a DIFFERENCE of two teams: its natural spread is √2 × one team's.
      const edge = sd ? matchup / (Math.SQRT2 * sd) : null;
      const lean = matchup > 0 ? "away" : matchup < 0 ? "home" : null;
      return { ...base, away: a, home: h, matchup, edge, lean, surfaced: edge !== null && lean !== null && Math.abs(edge) >= c.threshold };
    }
    if (c.kind === "margin") {
      // Each team's margin against an average opponent, venue split included: the gap is the projected away margin.
      const matchup = a[0]!.composite - h[0]!.composite;
      // The first half has no price in the free feed: its proxy line is half the full-game spread.
      const line = lines.awaySpread === null ? null : c.period === "game" ? lines.awaySpread : lines.awaySpread / 2;
      if (line === null) return { ...base, away: a, home: h, matchup, edge: null, lean: null, surfaced: false, missing: "no spread posted" };
      const edge = matchup + line;
      return { ...base, away: a, home: h, matchup, edge, lean: edge > 0 ? "away" : edge < 0 ? "home" : null, surfaced: Math.abs(edge) >= c.threshold };
    }
    // total: each side's scoring against the other's allowing.
    const awayPts = (a[0]!.composite + h[1]!.composite) / 2;
    const homePts = (h[0]!.composite + a[1]!.composite) / 2;
    const matchup = awayPts + homePts;
    const line = c.period === "game" ? lines.total : null;
    if (line === null) return { ...base, away: a, home: h, matchup, edge: null, lean: null, surfaced: false, missing: c.period === "game" ? "no total posted" : "no first-half total in the free feed" };
    const edge = matchup - line;
    return { ...base, away: a, home: h, matchup, edge, lean: edge > 0 ? "over" : edge < 0 ? "under" : null, surfaced: Math.abs(edge) >= c.threshold };
  });
}

/** Rows by team slug, for matchupReads. */
export function indexStats(rows: Map<string, TrRow[]>): Map<string, Map<string, TrRow>> {
  return new Map([...rows].map(([stat, list]) => [stat, new Map(list.map((r) => [r.teamSlug, r]))]));
}
