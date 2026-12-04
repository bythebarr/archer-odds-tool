/**
 * Retrospective backfill of the CBB matchup composite over this season's
 * slates (docs/cbb-backfill.md). For each ET day D:
 *
 *   - TeamRankings' stat pages AS OF D (`?date=D`, which holds games through
 *     D − 1: checked against Florida's Dec 1 game — no lookahead);
 *   - ESPN's Division I scoreboard for D: finals, half scores, neutral sites;
 *   - each final game's DraftKings line from ESPN's game summary (pickcenter:
 *     the last line before tip, i.e. the close);
 *
 * then every category's read for every game (src/lib/cbb), each lean graded
 * against that closing line and the final, and each category's record.
 *
 * Retrospective, so labeled apart from the forward record: it touches no
 * database (no ModelPrediction can be written for a game already played, by
 * design) and writes its result to src/lib/cbb/backfill.json, which /cbb
 * shows as a retrospective section. The lean is set against the closing line
 * here (the live job uses the morning line); the composites themselves use
 * only pregame stats.
 *
 * Polite: TeamRankings' 10-second crawl delay (10.5 s), ESPN at a gentle
 * pace; every download cached under CBB_CACHE (default
 * .cache/cbb-backfill), so a stopped run resumes where it left off.
 *
 *   npx tsx scripts/cbb-backfill.ts [--from 2026-11-03] [--to 2026-12-03]
 */
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ALL_STATS, CATEGORIES } from "@/lib/cbb/categories";
import { CRAWL_DELAY_MS, parseStatPage, statUrl, type TrRow } from "@/lib/cbb/teamRankings";
import { trResolver } from "@/lib/cbb/teams";
import { ESPN_CBB, parseCbbScoreboard } from "@/lib/cbb/espnSlate";
import { readsForGame } from "@/lib/cbb/daily";
import { categoryRecords, gradeLean, type Closing, type Result } from "@/lib/cbb/grade";

const arg = (name: string, d: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1]! : d;
};
const FROM = arg("--from", "2026-11-03");
const TO = arg("--to", "2026-12-03");
const CACHE = process.env.CBB_CACHE ?? ".cache/cbb-backfill";
const OUT = arg("--out", "src/lib/cbb/backfill.json");
const UA = "Mozilla/5.0 (compatible; ArcherEdge daily stats pull; respects robots.txt crawl-delay)";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function days(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T12:00:00Z`); t <= Date.parse(`${to}T12:00:00Z`); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

async function cached(path: string, fetcher: () => Promise<string>, afterFetchMs = 0): Promise<string> {
  const p = join(CACHE, path);
  if (existsSync(p)) return readFileSync(p, "utf8");
  const body = await fetcher();
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, body);
  if (afterFetchMs) await sleep(afterFetchMs);
  return body;
}

/** TeamRankings gets the identifying crawler UA; ESPN's API refuses it (403), so it gets the same bare request the odds poll makes. */
async function get(url: string, accept: string): Promise<string> {
  const headers: Record<string, string> = url.includes("teamrankings.com") ? { "User-Agent": UA, Accept: accept } : { Accept: accept };
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, { headers }).catch(() => null);
    if (res?.ok) return res.text();
    await sleep(5_000 * (attempt + 1));
  }
  throw new Error(`failed: ${url}`);
}

interface Pick {
  spread?: number;
  overUnder?: number;
  overOdds?: number;
  underOdds?: number;
  awayTeamOdds?: { spreadOdds?: number };
  homeTeamOdds?: { spreadOdds?: number };
}

/** The game's DraftKings close from ESPN's summary (pickcenter `spread` is the home team's number). */
function closingOf(summary: { pickcenter?: Pick[] } | null): Closing | null {
  const p = summary?.pickcenter?.[0];
  if (!p) return null;
  const spread = typeof p.spread === "number" ? p.spread : null;
  const total = typeof p.overUnder === "number" ? p.overUnder : null;
  if (spread === null && total === null) return null;
  return {
    awaySpread: spread === null ? null : -spread,
    awaySpreadPrice: p.awayTeamOdds?.spreadOdds ?? null,
    homeSpreadPrice: p.homeTeamOdds?.spreadOdds ?? null,
    total,
    overPrice: p.overOdds ?? null,
    underPrice: p.underOdds ?? null,
  };
}

interface Row {
  date: string;
  game: string;
  key: string;
  kind: string;
  period: string;
  surfaced: boolean;
  lean: string;
  edge: number | null;
  result: Result;
  actual: number | null;
  closingPrice: number | null;
}

async function main() {
  const all = days(FROM, TO);
  const rows: Row[] = [];
  const coverage = { days: all.length, games: 0, mapped: 0, withLine: 0, skipped: 0 };
  for (const day of all) {
    // TeamRankings as of the day: games through the day before.
    const snapshot = new Map<string, TrRow[]>();
    for (const stat of ALL_STATS) {
      const html = await cached(`tr/${stat}/${day}.html`, () => get(statUrl(stat, day), "text/html"), CRAWL_DELAY_MS);
      try {
        snapshot.set(stat, parseStatPage(html));
      } catch {
        // No table that day (before the season's first games): the stat reads as missing.
      }
    }
    const raw = await cached(`espn/scoreboard/${day}.json`, () => get(`${ESPN_CBB}?dates=${day.replace(/-/g, "")}&limit=500&groups=50`, "application/json"), 250);
    const games = parseCbbScoreboard(JSON.parse(raw)).filter((g) => g.completed && g.homeScore !== null && g.awayScore !== null);
    const resolve = trResolver(new Set([...snapshot.values()].flatMap((l) => l.map((r) => r.teamSlug))));
    for (const g of games) {
      coverage.games++;
      if (!resolve(g.home) || !resolve(g.away)) {
        coverage.skipped++;
        continue;
      }
      coverage.mapped++;
      const id = g.eventId.slice(5);
      const summary = JSON.parse(await cached(`espn/summary/${id}.json`, () => get(`${ESPN_CBB.replace("/scoreboard", "/summary")}?event=${id}`, "application/json"), 150)) as { pickcenter?: Pick[] };
      const close = closingOf(summary);
      if (!close) continue;
      coverage.withLine++;
      const { reads } = readsForGame(g, day, snapshot, resolve, { awaySpread: close.awaySpread, total: close.total });
      for (const r of reads) {
        if (!r.lean) continue;
        const graded = gradeLean({ kind: r.kind, period: r.period, lean: r.lean }, { homeScore: g.homeScore!, awayScore: g.awayScore!, h1Home: g.h1Home, h1Away: g.h1Away }, close);
        rows.push({ date: day, game: `${g.away} @ ${g.home}`, key: r.category, kind: r.kind, period: r.period, surfaced: r.surfaced, lean: r.lean, edge: r.edge, result: graded.result, actual: graded.actual, closingPrice: graded.closingPrice });
      }
    }
    console.log(`${day}: ${games.length} finals, ${rows.length} graded reads so far`);
  }

  const records = categoryRecords(rows);
  // Each category's record by how far past its line the lean sat (does a bigger edge do better?).
  const bands = CATEGORIES.map((c) => {
    const list = rows.filter((r) => r.key === c.key && r.edge !== null && (r.result === "hit" || r.result === "miss"));
    const cuts = c.kind === "side" ? [0, 0.5, 1, 1.5, 2.5] : c.key === "total" ? [0, 3, 7, 12, 99] : [0, 4, 8, 12, 99];
    return {
      key: c.key,
      bands: cuts.slice(0, -1).map((lo, i) => {
        const hi = cuts[i + 1]!;
        const b = list.filter((r) => Math.abs(r.edge!) >= lo && Math.abs(r.edge!) < hi);
        return { lo, hi, n: b.length, hits: b.filter((r) => r.result === "hit").length };
      }),
    };
  });
  const out = { generatedAt: new Date().toISOString(), from: FROM, to: TO, coverage, reads: rows.length, records, bands };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(out, null, 1));
  writeFileSync(join(CACHE, "rows.json"), JSON.stringify(rows));
  console.log(`@@BACKFILL@@${JSON.stringify({ coverage, reads: rows.length })}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
