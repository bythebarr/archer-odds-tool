/**
 * Last season's ratings as v4's early-season prior (fourFactors.ts,
 * docs/cbb-edge-study.md): each team's final ratings, with the share of its
 * playing time that returned recorded alongside. Pure.
 */
import type { TeamRating } from "./ratings";
import type { FourFactorsContext, League } from "./fourFactors";

/** The prior for one season: last season's final ratings, each team's returning share recorded, and that season's league. */
export interface PriorTable {
  /** The season it's a prior for (fourFactorsDaily's cbbSeason: 2027 = 2026-27). */
  forSeason: number;
  /** Returning minutes counted through this day of the new season. */
  returningThrough: string;
  lg: League;
  teams: (TeamRating & { returning: number | null })[];
}

const NUMERIC = ["adjOe", "adjDe", "adjT", "efg", "efgD", "tov", "tovD", "orb", "drb", "ftr", "ftrD", "opp3"] as const;

/*
 * Last season's ratings go in unweighted. Weighting them by the share of
 * minutes that returned made the prior worse out of sample in every form
 * tested (docs/cbb-edge-study.md): the median team keeps 27% of its minutes,
 * but 56% of last season's minutes are still being played somewhere, since
 * transfers carry production to other teams. The share is still recorded.
 */

/** A team's ratings pulled toward the league average: weight 1 keeps them, 0 is an average team. */
export function shrinkRating(t: TeamRating, w: number, mean: Record<(typeof NUMERIC)[number], number>): TeamRating {
  const out = { ...t };
  for (const k of NUMERIC) out[k] = mean[k] + w * (t[k] - mean[k]);
  return out;
}

/** Each numeric rating's league average. */
export function ratingMeans(teams: TeamRating[]): Record<(typeof NUMERIC)[number], number> {
  const out = {} as Record<(typeof NUMERIC)[number], number>;
  for (const k of NUMERIC) out[k] = teams.reduce((a, t) => a + t[k], 0) / Math.max(1, teams.length);
  return out;
}

/**
 * Each team's share of last season's minutes played by players who have
 * played for it this season. Minutes by team id, then by player id.
 */
export function returningShares(last: Map<string, Map<string, number>>, seen: Map<string, Set<string>>): Map<string, number> {
  const out = new Map<string, number>();
  for (const [team, mins] of last) {
    const now = seen.get(team);
    if (!now) continue;
    let all = 0;
    let back = 0;
    for (const [pid, m] of mins) {
      all += m;
      if (now.has(pid)) back += m;
    }
    if (all) out.set(team, back / all);
  }
  return out;
}

/** v4's context for a game from a prior table: both teams' prior ratings when the table is for `season` and has both, and the conference flag. */
export function contextFrom(table: PriorTable | null, season: number, awayId: string, homeId: string, conference: boolean | null): FourFactorsContext {
  const ok = table !== null && table.forSeason === season;
  const away = ok ? table.teams.find((t) => t.id === awayId) : undefined;
  const home = ok ? table.teams.find((t) => t.id === homeId) : undefined;
  return { prior: away && home ? { away, home, lg: table!.lg } : null, conference };
}
