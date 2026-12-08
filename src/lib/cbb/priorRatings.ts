/**
 * The shipped prior (scripts/cbb-prior-ratings.ts → priorRatings.json) and
 * v4's context for one game: last season's ratings for both teams, when the
 * table is for this season and has both, and the conference flag.
 */
import json from "./priorRatings.json";
import type { FourFactorsContext, League } from "./fourFactors";
import type { TeamRating } from "./ratings";
import { contextFrom, type PriorTable } from "./prior";

const table = json as unknown as PriorTable;

/** v4's context for a game in `season` (cbbSeason: 2027 = 2026-27). No prior when the table is another season's. */
export function fourFactorsContext(season: number, awayId: string, homeId: string, conference: boolean | null): FourFactorsContext {
  return contextFrom(table, season, awayId, homeId, conference);
}

/** Last season's ratings by team id when the shipped table is for `season`, for v5's spread ratings (ratings.ts teamPrior). */
export function priorRatingsFor(season: number): Map<string, TeamRating> | null {
  return table.forSeason === season ? new Map(table.teams.map((t) => [t.id, t])) : null;
}

/** v5: adds both teams' spread ratings to a game's context, when the day has them. */
export function withSpread(ctx: FourFactorsContext, spread: { byId: Map<string, TeamRating>; lg: League } | null, awayId: string, homeId: string): FourFactorsContext {
  const away = spread?.byId.get(awayId);
  const home = spread?.byId.get(homeId);
  return away && home ? { ...ctx, spread: { away, home, lg: spread!.lg } } : ctx;
}
