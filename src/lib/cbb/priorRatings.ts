/**
 * The shipped prior (scripts/cbb-prior-ratings.ts → priorRatings.json) and
 * v4's context for one game: last season's ratings for both teams, when the
 * table is for this season and has both, and the conference flag.
 */
import json from "./priorRatings.json";
import type { FourFactorsContext } from "./fourFactors";
import { contextFrom, type PriorTable } from "./prior";

const table = json as unknown as PriorTable;

/** v4's context for a game in `season` (cbbSeason: 2027 = 2026-27). No prior when the table is another season's. */
export function fourFactorsContext(season: number, awayId: string, homeId: string, conference: boolean | null): FourFactorsContext {
  return contextFrom(table, season, awayId, homeId, conference);
}
