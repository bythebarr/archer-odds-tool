/**
 * The four-factors model, replayed over this season (docs/cbb-four-factors.md).
 *
 * For every day D: ratings from the Division I box scores of games before D
 * only (no lookahead), then the model's read of each of D's games against
 * that game's DraftKings closing line from ESPN's summary, graded on the
 * final. Same code as the daily job (computeRatings, fourFactorsRead,
 * gradeLean); the thresholds, PRIOR_GAMES and MIN_GAMES were set before this
 * was first run. Every download is cached under CBB_CACHE (default
 * .cache/cbb-4f), so a stopped run resumes.
 *
 *   npx tsx scripts/cbb-4f-backfill.ts [--from 2026-11-03] [--to 2026-12-03]
 */
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ESPN_CBB, parseCbbScoreboard } from "@/lib/cbb/espnSlate";
import { ESPN_CBB_SUMMARY, ESPN_CBB_TEAMS, closingOf, parseBoxScore, type CbbBox, type RawSummary } from "@/lib/cbb/boxScores";
import { computeRatings, MIN_GAMES } from "@/lib/cbb/ratings";
import { contextFrom, type PriorTable } from "@/lib/cbb/prior";
import { fourFactorsRead, leagueOf } from "@/lib/cbb/fourFactors";
import { categoryRecords, gradeLean, type Result } from "@/lib/cbb/grade";
import { seasonStart, cbbSeason, addDays } from "@/lib/cbb/fourFactorsDaily";
import { FIRST_HALF_MARGIN_SHARE, FIRST_HALF_TOTAL_SHARE } from "@/lib/cbb/audit";

const arg = (name: string, d: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1]! : d;
};
const TO = arg("--to", "2026-12-03");
const FROM = arg("--from", "2026-11-03");
const CACHE = process.env.CBB_CACHE ?? ".cache/cbb-4f";
const OUT = arg("--out", "src/lib/cbb/fourFactorsBackfill.json");
/** v4's prior for each replayed season: CBB_PRIORS, comma-separated tables from scripts/cbb-prior-ratings.ts. Without one, v4 reads a season with no prior. */
const PRIORS: PriorTable[] = (process.env.CBB_PRIORS ?? "").split(",").filter(Boolean).map((p) => JSON.parse(readFileSync(p, "utf8")));
const priorFor = (season: number) => PRIORS.find((t) => t.forSeason === season) ?? null;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function cached(path: string, url: string): Promise<string> {
  const p = join(CACHE, path);
  if (existsSync(p)) return readFileSync(p, "utf8");
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, { headers: { Accept: "application/json" } }).catch(() => null);
    if (res?.ok) {
      const body = await res.text();
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, body);
      return body;
    }
    await sleep(3_000 * (attempt + 1));
  }
  throw new Error(`failed: ${url}`);
}

async function pool<T>(items: T[], limit: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: limit }, async () => {
    while (i < items.length) await fn(items[i++]!);
  }));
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
  const start = seasonStart(cbbSeason(TO));
  const teams = JSON.parse(await cached("teams.json", `${ESPN_CBB_TEAMS}?groups=50&limit=500`)) as { sports: { leagues: { teams: { team: { id: string } }[] }[] }[] };
  const d1 = new Set(teams.sports[0]!.leagues[0]!.teams.map((t) => t.team.id));

  // Every final from the season's start through TO, with its box score and closing line.
  const boxes: CbbBox[] = [];
  const closes = new Map<string, ReturnType<typeof closingOf>>();
  const halves = new Map<string, { h1Home: number | null; h1Away: number | null }>();
  const conference = new Map<string, boolean | null>();
  for (let day = start; day <= TO; day = addDays(day, 1)) {
    const sb = parseCbbScoreboard(JSON.parse(await cached(`scoreboard/${day}.json`, `${ESPN_CBB}?dates=${day.replace(/-/g, "")}&limit=500&groups=50`)));
    const finals = sb.filter((g) => g.completed);
    await pool(finals, 4, async (g) => {
      const id = g.eventId.slice(5);
      const summary = JSON.parse(await cached(`summary/${id}.json`, `${ESPN_CBB_SUMMARY}?event=${id}`)) as RawSummary;
      const box = parseBoxScore(id, summary);
      if (box) boxes.push({ ...box, day }); // the scoreboard's day, the one the slate was on
      closes.set(g.eventId, closingOf(summary));
      halves.set(g.eventId, { h1Home: g.h1Home, h1Away: g.h1Away });
      conference.set(g.eventId, g.conference);
    });
    console.log(`${day}: ${finals.length} finals, ${boxes.length} box scores so far`);
  }
  const isD1 = (b: CbbBox) => d1.has(b.home.id) && d1.has(b.away.id);
  const d1Boxes = boxes.filter(isD1);

  const rows: Row[] = [];
  const coverage = { days: 0, finals: boxes.length, d1Games: 0, rated: 0, withLine: 0, thin: 0 };
  const err = { n: 0, model: 0, market: 0, modelSq: 0, marketSq: 0, tn: 0, tModel: 0, tMarket: 0 };
  const errByMonth = new Map<string, { n: number; model: number; market: number }>();
  const fav = { n: 0, covers: 0, pushes: 0, wins: 0, ctrlN: 0, ctrlCovers: 0, ctrlPushes: 0 };
  for (let day = FROM; day <= TO; day = addDays(day, 1)) {
    coverage.days++;
    const ratings = computeRatings(d1Boxes.filter((b) => b.day < day));
    if (!ratings.length) continue;
    const byId = new Map(ratings.map((t) => [t.id, t]));
    const lg = leagueOf(ratings);
    for (const b of d1Boxes.filter((x) => x.day === day)) {
      coverage.d1Games++;
      const a = byId.get(b.away.id);
      const h = byId.get(b.home.id);
      if (!a || !h || a.games < MIN_GAMES || h.games < MIN_GAMES) {
        coverage.thin++;
        continue;
      }
      coverage.rated++;
      const close = closes.get(b.eventId);
      if (!close || close.awaySpread === null) continue;
      coverage.withLine++;
      const ctx = contextFrom(priorFor(cbbSeason(day)), cbbSeason(day), a.id, h.id, conference.get(b.eventId) ?? null);
      const read = fourFactorsRead({ away: b.away.name, home: b.home.name, neutral: b.neutral }, a, h, lg, { awaySpread: close.awaySpread, total: close.total }, ctx);
      const final = { homeScore: b.home.pts, awayScore: b.away.pts, h1Home: halves.get(b.eventId)?.h1Home ?? null, h1Away: halves.get(b.eventId)?.h1Away ?? null };
      const game = `${b.away.name} @ ${b.home.name}`;

      // How close the projection lands, next to the closing line's own miss.
      const margin = b.away.pts - b.home.pts;
      err.n++;
      err.model += Math.abs(read.projection.awayMargin - margin);
      err.market += Math.abs(-close.awaySpread - margin);
      err.modelSq += (read.projection.awayMargin - margin) ** 2;
      err.marketSq += (-close.awaySpread - margin) ** 2;
      const m = errByMonth.get(day.slice(0, 7)) ?? errByMonth.set(day.slice(0, 7), { n: 0, model: 0, market: 0 }).get(day.slice(0, 7))!;
      m.n++;
      m.model += Math.abs(read.projection.awayMargin - margin);
      m.market += Math.abs(-close.awaySpread - margin);
      if (close.total !== null) {
        err.tn++;
        err.tModel += Math.abs(read.projection.total - (b.home.pts + b.away.pts));
        err.tMarket += Math.abs(close.total - (b.home.pts + b.away.pts));
      }

      if (read.spread.lean) {
        const g = gradeLean({ kind: "margin", period: "game", lean: read.spread.lean }, final, close);
        const base = { date: day, game, kind: "margin", period: "game", surfaced: read.spread.surfaced, lean: read.spread.lean, edge: read.spread.edge, result: g.result, actual: g.actual, closingPrice: g.closingPrice };
        rows.push({ ...base, key: "4f:spread" });
        rows.push({ ...base, key: `4f:spread:${read.spread.confidence}` });
      }
      if (read.total.lean) {
        const g = gradeLean({ kind: "total", period: "game", lean: read.total.lean }, final, close);
        rows.push({ date: day, game, key: "4f:total", kind: "total", period: "game", surfaced: read.total.surfaced, lean: read.total.lean, edge: read.total.edge, result: g.result, actual: g.actual, closingPrice: g.closingPrice });
      }
      // The first half, as the daily job freezes it: the full-game lean, graded on the half against the close × the D1 share.
      const h1Share = { margin: FIRST_HALF_MARGIN_SHARE, total: FIRST_HALF_TOTAL_SHARE };
      if (read.spread.lean) {
        const g = gradeLean({ kind: "margin", period: "1h", lean: read.spread.lean, h1Share }, final, close);
        rows.push({ date: day, game, key: "4f:h1Spread", kind: "margin", period: "1h", surfaced: read.spread.surfaced, lean: read.spread.lean, edge: read.spread.edge, result: g.result, actual: g.actual, closingPrice: null });
      }
      if (read.total.lean) {
        const g = gradeLean({ kind: "total", period: "1h", lean: read.total.lean, h1Share }, final, close);
        rows.push({ date: day, game, key: "4f:h1Total", kind: "total", period: "1h", surfaced: read.total.surfaced, lean: read.total.lean, edge: read.total.edge, result: g.result, actual: g.actual, closingPrice: null });
      }
      // The market favorite the factors don't back: does it cover?
      if (read.favorite?.by === "market") {
        const g = gradeLean({ kind: "margin", period: "game", lean: read.favorite.side }, final, close);
        const won = read.favorite.side === "away" ? margin > 0 : margin < 0;
        if (read.favorite.losesFactors) {
          const dog = read.favorite.side === "away" ? "home" : "away";
          const d = gradeLean({ kind: "margin", period: "game", lean: dog }, final, close);
          rows.push({ date: day, game, key: "4f:flag", kind: "margin", period: "game", surfaced: true, lean: dog, edge: read.spread.edge, result: d.result, actual: d.actual, closingPrice: d.closingPrice });
        }
        if (read.favorite.losesFactors) {
          fav.n++;
          if (g.result === "hit") fav.covers++;
          if (g.result === "push") fav.pushes++;
          if (won) fav.wins++;
        } else {
          fav.ctrlN++;
          if (g.result === "hit") fav.ctrlCovers++;
          if (g.result === "push") fav.ctrlPushes++;
        }
      }
    }
    console.log(`${day}: ${rows.length} graded rows so far`);
  }

  const records = categoryRecords(rows);
  const band = (key: string, cuts: number[]) => {
    const list = rows.filter((r) => r.key === key && r.edge !== null && (r.result === "hit" || r.result === "miss"));
    return cuts.slice(0, -1).map((lo, i) => {
      const hi = cuts[i + 1]!;
      const b = list.filter((r) => Math.abs(r.edge!) >= lo && Math.abs(r.edge!) < hi);
      return { lo, hi, n: b.length, hits: b.filter((r) => r.result === "hit").length };
    });
  };
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const out = {
    generatedAt: new Date().toISOString(),
    from: FROM,
    to: TO,
    minGames: MIN_GAMES,
    coverage,
    accuracy: {
      games: err.n,
      marginMae: { model: r2(err.model / err.n), close: r2(err.market / err.n) },
      marginRmse: { model: r2(Math.sqrt(err.modelSq / err.n)), close: r2(Math.sqrt(err.marketSq / err.n)) },
      totalMae: { games: err.tn, model: r2(err.tModel / err.tn), close: r2(err.tMarket / err.tn) },
      byMonth: [...errByMonth].map(([month, x]) => ({ month, games: x.n, model: r2(x.model / x.n), close: r2(x.market / x.n) })),
    },
    records,
    bands: { spread: band("4f:spread", [0, 2, 4, 6, 8, 99]), total: band("4f:total", [0, 3, 6, 9, 99]) },
    favoriteLosesFactors: fav,
  };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(out, null, 1));
  writeFileSync(join(CACHE, "rows.json"), JSON.stringify(rows));
  console.log(`@@4F@@${JSON.stringify({ coverage, accuracy: out.accuracy, fav })}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
