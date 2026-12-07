/**
 * v4's early-season prior (src/lib/cbb/prior.ts, docs/cbb-edge-study.md):
 * last season's final four-factors ratings, with each team's returning share
 * of minutes (players who have played for it this season, through <through>)
 * recorded alongside. Writes src/lib/cbb/priorRatings.json.
 *
 * From scripts/cbb-4f-backfill.ts's cache (last season's box scores and this
 * season's to date); downloads nothing. Re-run each new season once teams
 * have played a game or two.
 *
 *   npx tsx scripts/cbb-prior-ratings.ts <cache> <last-season-start> <last-season-end> <this-season-start> <through> [out.json]
 *
 * Replays (scripts/cbb-4f-backfill.ts, cbb-audit.ts) read a past season's
 * table from CBB_PRIOR; pass an out path to write one there instead.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parseCbbScoreboard } from "@/lib/cbb/espnSlate";
import { parseBoxScore, type CbbBox, type RawSummary } from "@/lib/cbb/boxScores";
import { computeRatings } from "@/lib/cbb/ratings";
import { leagueOf } from "@/lib/cbb/fourFactors";
import { addDays, cbbSeason } from "@/lib/cbb/fourFactorsDaily";
import { returningShares, type PriorTable } from "@/lib/cbb/prior";

const [cache, lastFrom, lastTo, thisFrom, through, outArg] = process.argv.slice(2) as [string, string, string, string, string, string | undefined];
if (!through) throw new Error("usage: <cache> <last-season-start> <last-season-end> <this-season-start> <through>");
const teams = JSON.parse(readFileSync(join(cache, "teams.json"), "utf8"));
const d1 = new Set<string>(teams.sports[0].leagues[0].teams.map((t: { team: { id: string } }) => t.team.id));
type RawPlayers = { team: { id: string }; statistics: { keys?: string[]; athletes: { athlete: { id: string }; didNotPlay?: boolean; stats: string[] }[] }[] }[];

/** Every completed game's box score (D1 vs D1) and minutes by team and player. */
function season(from: string, to: string) {
  const boxes: CbbBox[] = [];
  const minutes = new Map<string, Map<string, number>>();
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const p = join(cache, `scoreboard/${day}.json`);
    if (!existsSync(p)) continue;
    for (const g of parseCbbScoreboard(JSON.parse(readFileSync(p, "utf8"))).filter((x) => x.completed)) {
      const sp = join(cache, `summary/${g.eventId.slice(5)}.json`);
      if (!existsSync(sp)) continue;
      const s = JSON.parse(readFileSync(sp, "utf8")) as RawSummary & { boxscore?: { players?: RawPlayers } };
      const b = parseBoxScore(g.eventId.slice(5), s);
      if (b && d1.has(b.home.id) && d1.has(b.away.id)) boxes.push({ ...b, day });
      for (const t of s.boxscore?.players ?? []) {
        const st = t.statistics[0];
        const mi = st?.keys?.indexOf("minutes") ?? 0;
        const team = minutes.get(t.team.id) ?? minutes.set(t.team.id, new Map()).get(t.team.id)!;
        for (const a of st?.athletes ?? []) {
          const m = Number(a.stats?.[mi]);
          if (!a.didNotPlay && Number.isFinite(m) && m > 0) team.set(a.athlete.id, (team.get(a.athlete.id) ?? 0) + m);
        }
      }
    }
  }
  return { boxes, minutes };
}

const last = season(lastFrom, lastTo);
const now = season(thisFrom, through);
const ratings = computeRatings(last.boxes);
const shares = returningShares(last.minutes, new Map([...now.minutes].map(([id, m]) => [id, new Set(m.keys())])));
const table: PriorTable = {
  forSeason: cbbSeason(thisFrom),
  returningThrough: through,
  lg: leagueOf(ratings),
  teams: ratings.map((t) => {
    const r = shares.get(t.id) ?? null;
    return { ...t, returning: r === null ? null : Math.round(r * 1000) / 1000 }; // ratings unweighted: see prior.ts
  }),
};
const OUT = outArg ?? "src/lib/cbb/priorRatings.json";
writeFileSync(OUT, JSON.stringify(table, (_k, v) => (typeof v === "number" && !Number.isInteger(v) ? Math.round(v * 10_000) / 10_000 : v)));
const known = table.teams.filter((t) => t.returning !== null);
console.log(`wrote ${OUT}: ${table.teams.length} teams for season ${table.forSeason}, ${known.length} with returning minutes (median ${known.map((t) => t.returning!).sort((a, b) => a - b)[Math.floor(known.length / 2)]})`);
