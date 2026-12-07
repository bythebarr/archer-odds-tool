/**
 * The models' self-audit (src/lib/cbb/audit.ts, docs/cbb-audit.md) replayed
 * over past seasons, from the downloads the two backfills cached:
 *
 *   - the four-factors model: ESPN box scores, scoreboards (half scores) and
 *     DraftKings closes from scripts/cbb-4f-backfill.ts's cache (CBB_4F_CACHE,
 *     default .cache/cbb-4f), ratings from games before each day only;
 *   - the TeamRankings composite: the stat pages as of each day from
 *     scripts/cbb-backfill.ts's cache (CBB_CACHE, default .cache/cbb-backfill),
 *     where present.
 *
 * Reads no database and downloads nothing: run both backfills first. Writes
 * src/lib/cbb/auditBackfill.json, shown on /cbb next to the live audit.
 *
 *   npx tsx scripts/cbb-audit.ts --season "2025-26" 2025-11-03 2026-04-06 --season "2026-27" 2026-11-03 2026-12-06
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseCbbScoreboard } from "@/lib/cbb/espnSlate";
import { parseBoxScore, closingOf, type CbbBox, type RawSummary } from "@/lib/cbb/boxScores";
import { computeRatings, MIN_GAMES } from "@/lib/cbb/ratings";
import { contextFrom, type PriorTable } from "@/lib/cbb/prior";
import { fourFactorsRead, leagueOf } from "@/lib/cbb/fourFactors";
import { seasonStart, cbbSeason, addDays } from "@/lib/cbb/fourFactorsDaily";
import { parseStatPage, type TrRow } from "@/lib/cbb/teamRankings";
import { ALL_STATS } from "@/lib/cbb/categories";
import { trResolver } from "@/lib/cbb/teams";
import { readsForGame } from "@/lib/cbb/daily";
import { audit, type AuditRow } from "@/lib/cbb/audit";
import { compositeAuditRows, fourFactorsAuditRows } from "@/lib/cbb/auditRows";

const FF = process.env.CBB_4F_CACHE ?? ".cache/cbb-4f";
const TR = process.env.CBB_CACHE ?? ".cache/cbb-backfill";
const OUT = "src/lib/cbb/auditBackfill.json";
/** v4's prior for each replayed season: CBB_PRIORS, comma-separated tables from scripts/cbb-prior-ratings.ts. Without one, v4 reads a season with no prior. */
const PRIORS: PriorTable[] = (process.env.CBB_PRIORS ?? "").split(",").filter(Boolean).map((p) => JSON.parse(readFileSync(p, "utf8")));
const priorFor = (season: number) => PRIORS.find((t) => t.forSeason === season) ?? null;
const read = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : null);

const seasons: { label: string; from: string; to: string }[] = [];
for (let i = 2; i < process.argv.length; i++) if (process.argv[i] === "--season") seasons.push({ label: process.argv[i + 1]!, from: process.argv[i + 2]!, to: process.argv[i + 3]! });
if (!seasons.length) throw new Error('usage: --season "<label>" <from> <to> [--season ...]');

function seasonRows(from: string, to: string): { rows: AuditRow[]; games: number; compositeGames: number } {
  const teams = JSON.parse(read(join(FF, "teams.json")) ?? "null");
  if (!teams) throw new Error(`no ${FF}/teams.json: run scripts/cbb-4f-backfill.ts first`);
  const d1 = new Set<string>(teams.sports[0].leagues[0].teams.map((t: { team: { id: string } }) => t.team.id));
  const boxes: CbbBox[] = [];
  const games = new Map<string, { day: string; g: ReturnType<typeof parseCbbScoreboard>[number]; close: ReturnType<typeof closingOf> }>();
  for (let day = seasonStart(cbbSeason(to)); day <= to; day = addDays(day, 1)) {
    const sb = read(join(FF, `scoreboard/${day}.json`));
    if (!sb) continue;
    for (const g of parseCbbScoreboard(JSON.parse(sb)).filter((x) => x.completed && x.homeScore !== null && x.awayScore !== null)) {
      const s = read(join(FF, `summary/${g.eventId.slice(5)}.json`));
      if (!s) continue;
      const summary = JSON.parse(s) as RawSummary;
      const b = parseBoxScore(g.eventId, summary);
      if (b && d1.has(b.home.id) && d1.has(b.away.id)) boxes.push({ ...b, day });
      games.set(g.eventId, { day, g, close: closingOf(summary) });
    }
  }
  const rows: AuditRow[] = [];
  let compositeGames = 0;
  let ffGames = 0;
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const today = [...games.values()].filter((x) => x.day === day);
    if (!today.length) continue;
    const ratings = computeRatings(boxes.filter((b) => b.day < day));
    const byId = new Map(ratings.map((t) => [t.id, t]));
    const lg = leagueOf(ratings);
    const snapshot = new Map<string, TrRow[]>();
    for (const stat of ALL_STATS) {
      const html = read(join(TR, `tr/${stat}/${day}.html`));
      if (!html) continue;
      try {
        snapshot.set(stat, parseStatPage(html));
      } catch {
        // no table that day
      }
    }
    const resolve = trResolver(new Set([...snapshot.values()].flatMap((l) => l.map((r) => r.teamSlug))));
    for (const { g, close } of today) {
      const final = {
        margin: g.awayScore! - g.homeScore!,
        total: g.awayScore! + g.homeScore!,
        h1Margin: g.h1Away !== null && g.h1Home !== null ? g.h1Away - g.h1Home : null,
        h1Total: g.h1Away !== null && g.h1Home !== null ? g.h1Away + g.h1Home : null,
      };
      const label = `${g.away} @ ${g.home}`;
      const box = boxes.find((b) => b.eventId === g.eventId);
      const a = box && byId.get(box.away.id);
      const h = box && byId.get(box.home.id);
      if (box && a && h && a.games >= MIN_GAMES && h.games >= MIN_GAMES) {
        ffGames++;
        const r = fourFactorsRead({ away: box.away.name, home: box.home.name, neutral: box.neutral }, a, h, lg, { awaySpread: close?.awaySpread ?? null, total: close?.total ?? null }, contextFrom(priorFor(cbbSeason(day)), cbbSeason(day), a.id, h.id, g.conference));
        rows.push(...fourFactorsAuditRows(day, label, r, close, final));
      }
      if (snapshot.size) {
        const { reads } = readsForGame(g, day, snapshot, resolve, { awaySpread: close?.awaySpread ?? null, total: close?.total ?? null });
        if (reads.length) compositeGames++;
        rows.push(...compositeAuditRows(day, label, reads, close, final));
      }
    }
    console.log(`${day}: ${rows.length} audit rows`);
  }
  return { rows, games: ffGames, compositeGames };
}

const out = {
  generatedAt: new Date().toISOString(),
  seasons: seasons.map(({ label, from, to }) => {
    const { rows, games, compositeGames } = seasonRows(from, to);
    return { label, from, to, games, compositeGames, audit: audit(rows, { missesPerModel: 0 }) };
  }),
};
writeFileSync(OUT, JSON.stringify(out, (_k, v) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 10_000) / 10_000 : v === Infinity ? null : v), 1));
console.log(`wrote ${OUT}`);
