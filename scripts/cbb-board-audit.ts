/**
 * The board's full-game ARCHR line for college basketball (the all-sports
 * points rating, allSports/model/ratings.ts → price.ts archrRead) next to the
 * four-factors projection, replayed day by day over cached ESPN data: how far
 * each misses the final, next to DraftKings' close.
 *
 * Each day's board rating is rebuilt from every Division I final before that
 * day (the 760-day window production uses), the four-factors ratings from the
 * box scores before it. Reads scripts/cbb-4f-backfill.ts's cache only
 * (CBB_4F_CACHE): downloads nothing, reads no database.
 *
 * Results and the change they led to: docs/cbb-board-audit.md.
 *
 *   npx tsx scripts/cbb-board-audit.ts --season "2025-26" 2025-11-03 2026-04-06 --season "2026-27" 2026-11-03 2026-12-06
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseCbbScoreboard, type CbbGame } from "@/lib/cbb/espnSlate";
import { parseBoxScore, closingOf, type CbbBox, type RawSummary } from "@/lib/cbb/boxScores";
import { computeRatings, MIN_GAMES } from "@/lib/cbb/ratings";
import { contextFrom, type PriorTable } from "@/lib/cbb/prior";
import { fourFactorsRead, leagueOf } from "@/lib/cbb/fourFactors";
import { addDays, cbbSeason } from "@/lib/cbb/fourFactorsDaily";
import { rateLeague, type Result } from "@/lib/allSports/model/ratings";

const FF = process.env.CBB_4F_CACHE ?? ".cache/cbb-4f";
const HISTORY_DAYS = 760;
/** v4's prior for each replayed season: CBB_PRIORS, comma-separated tables from scripts/cbb-prior-ratings.ts. Without one, v4 reads a season with no prior. */
const PRIORS: PriorTable[] = (process.env.CBB_PRIORS ?? "").split(",").filter(Boolean).map((p) => JSON.parse(readFileSync(p, "utf8")));
const priorFor = (season: number) => PRIORS.find((t) => t.forSeason === season) ?? null;
const read = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : null);

const seasons: { label: string; from: string; to: string }[] = [];
for (let i = 2; i < process.argv.length; i++) if (process.argv[i] === "--season") seasons.push({ label: process.argv[i + 1]!, from: process.argv[i + 2]!, to: process.argv[i + 3]! });
if (!seasons.length) throw new Error('usage: --season "<label>" <from> <to> [--season ...]');

// Every cached day: finals, box scores, closes.
const days: string[] = [];
for (let d = "2024-11-01"; d <= seasons.reduce((m, s) => (s.to > m ? s.to : m), ""); d = addDays(d, 1)) if (existsSync(join(FF, `scoreboard/${d}.json`))) days.push(d);
const teams = JSON.parse(read(join(FF, "teams.json")) ?? "null");
if (!teams) throw new Error(`no ${FF}/teams.json: run scripts/cbb-4f-backfill.ts first`);
const d1 = new Set<string>(teams.sports[0].leagues[0].teams.map((t: { team: { id: string } }) => t.team.id));
const slate = new Map<string, { g: CbbGame; close: ReturnType<typeof closingOf>; box: CbbBox | null }[]>();
const boxes: CbbBox[] = [];
for (const day of days) {
  const list = [];
  for (const g of parseCbbScoreboard(JSON.parse(read(join(FF, `scoreboard/${day}.json`))!)).filter((x) => x.completed && x.homeScore !== null && x.awayScore !== null)) {
    const s = read(join(FF, `summary/${g.eventId.slice(5)}.json`));
    const summary = s ? (JSON.parse(s) as RawSummary) : null;
    const b = summary ? parseBoxScore(g.eventId, summary) : null;
    const box = b ? { ...b, day } : null;
    if (box && d1.has(box.home.id) && d1.has(box.away.id)) boxes.push(box); // the four-factors ratings rate D1 games only
    list.push({ g, close: summary ? closingOf(summary) : null, box });
  }
  slate.set(day, list);
}
const results: (Result & { day: string })[] = [...slate.entries()].flatMap(([day, list]) =>
  list.map(({ g }) => ({ day, date: new Date(g.startsAt), home: g.home, away: g.away, homeScore: g.homeScore!, awayScore: g.awayScore! }))
);

const fmt = (s: { n: number; miss: number; bias: number; closer: number; sideWon: number }) => `miss ${s.miss}  bias ${s.bias}  closer ${s.closer}%  side of close won ${s.sideWon}%`;
type Row = { board: number; ff: number | null; close: number | null; actual: number; neutral: boolean };
const stats = (rows: Row[], pick: (r: Row) => number | null) => {
  const xs = rows.filter((r) => pick(r) !== null);
  const miss = xs.reduce((s, r) => s + Math.abs(r.actual - pick(r)!), 0) / (xs.length || 1);
  const bias = xs.reduce((s, r) => s + (r.actual - pick(r)!), 0) / (xs.length || 1);
  const wc = xs.filter((r) => r.close !== null);
  const closer = wc.filter((r) => Math.abs(r.actual - pick(r)!) < Math.abs(r.actual - r.close!)).length / (wc.length || 1);
  const sided = wc.filter((r) => pick(r)! !== r.close! && r.actual !== r.close!);
  const side = sided.filter((r) => Math.sign(pick(r)! - r.close!) === Math.sign(r.actual - r.close!)).length / (sided.length || 1);
  return { n: xs.length, miss: +miss.toFixed(2), bias: +bias.toFixed(2), closer: +(closer * 100).toFixed(1), sideWon: +(side * 100).toFixed(1), sideN: sided.length };
};

for (const { label, from, to } of seasons) {
  const margin: Row[] = [];
  const total: Row[] = [];
  let boardOnly = 0;
  for (const day of days.filter((d) => d >= from && d <= to)) {
    const since = addDays(day, -HISTORY_DAYS);
    const board = rateLeague("points", "basketball", results.filter((r) => r.day < day && r.day >= since));
    const prior = boxes.filter((b) => b.day < day && b.day >= seasonFloor(day));
    const ffr = computeRatings(prior);
    const byId = new Map(ffr.map((t) => [t.id, t]));
    const lg = leagueOf(ffr);
    for (const { g, close, box } of slate.get(day)!) {
      if (Math.min(board.games(g.home), board.games(g.away)) < 3) continue; // archrRead's gate
      const e = board.expected(g.home, g.away)!;
      const a = box && byId.get(box.away.id);
      const h = box && byId.get(box.home.id);
      const ff = box && a && h && a.games >= MIN_GAMES && h.games >= MIN_GAMES ? fourFactorsRead({ away: g.away, home: g.home, neutral: g.neutral }, a, h, lg, { awaySpread: null, total: null }, contextFrom(priorFor(cbbSeason(day)), cbbSeason(day), a.id, h.id, g.conference)).projection : null;
      if (!ff) boardOnly++;
      margin.push({ board: e.away - e.home, ff: ff?.awayMargin ?? null, close: close?.awaySpread == null ? null : -close.awaySpread, actual: g.awayScore! - g.homeScore!, neutral: g.neutral });
      total.push({ board: e.away + e.home, ff: ff?.total ?? null, close: close?.total ?? null, actual: g.awayScore! + g.homeScore!, neutral: g.neutral });
    }
  }
  const both = (rows: Row[]) => rows.filter((r) => r.ff !== null && r.close !== null);
  const report = (name: string, rows: Row[]) => {
    const b = both(rows);
    console.log(`  ${name} — same ${b.length} games (both models, with a close):`);
    console.log(`    board  `, fmt(stats(b, (r) => r.board)));
    console.log(`    4F     `, fmt(stats(b, (r) => r.ff)));
    console.log(`    close  `, fmt(stats(b, (r) => r.close)));
    for (const nt of [true, false]) {
      const s = b.filter((r) => r.neutral === nt);
      console.log(`    ${nt ? "neutral" : "home/away"} (${s.length}): board ${stats(s, (r) => r.board).miss}  4F ${stats(s, (r) => r.ff).miss}  close ${stats(s, (r) => r.close).miss}`);
    }
    const bo = rows.filter((r) => r.ff === null && r.close !== null);
    console.log(`    board-only games with a close (${bo.length}): board ${stats(bo, (r) => r.board).miss}  close ${stats(bo, (r) => r.close).miss}`);
  };
  console.log(`\n${label} (${from} to ${to}): ${margin.length} games the board reads, ${boardOnly} without a four-factors read`);
  report("spread (away margin)", margin);
  report("total", total);
}

/** The four-factors ratings read this season's box scores only (as the daily job does). */
function seasonFloor(day: string): string {
  const y = Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < 7 ? 1 : 0);
  return `${y}-07-01`;
}
