/**
 * One row per Division I game for model checks (docs/cbb-audit.md): the
 * four-factors projection with its parts and battles (ratings from the games
 * before each day only), DraftKings' close where ESPN has one, and the final
 * and first-half results. From scripts/cbb-4f-backfill.ts's cache; downloads
 * nothing. Feeds scripts/cbb-refit-check.ts.
 *
 *   npx tsx scripts/cbb-season-rows.ts <cache> <from> <to> <out.json>
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parseCbbScoreboard } from "@/lib/cbb/espnSlate";
import { parseBoxScore, closingOf, type CbbBox, type RawSummary } from "@/lib/cbb/boxScores";
import { computeRatings, MIN_GAMES } from "@/lib/cbb/ratings";
import { fourFactorsRead, leagueOf } from "@/lib/cbb/fourFactors";
import { seasonStart, cbbSeason, addDays } from "@/lib/cbb/fourFactorsDaily";
const [cache, from, to, out] = process.argv.slice(2) as [string, string, string, string];
const teams = JSON.parse(readFileSync(join(cache, "teams.json"), "utf8"));
const d1 = new Set(teams.sports[0].leagues[0].teams.map((t: { team: { id: string } }) => t.team.id));
const boxes: CbbBox[] = [];
const meta = new Map<string, { close: ReturnType<typeof closingOf>; h1Home: number | null; h1Away: number | null }>();
for (let day = seasonStart(cbbSeason(to)); day <= to; day = addDays(day, 1)) {
  const p = join(cache, `scoreboard/${day}.json`);
  if (!existsSync(p)) continue;
  for (const g of parseCbbScoreboard(JSON.parse(readFileSync(p, "utf8"))).filter((g) => g.completed)) {
    const sp = join(cache, `summary/${g.eventId.slice(5)}.json`);
    if (!existsSync(sp)) continue;
    const s = JSON.parse(readFileSync(sp, "utf8")) as RawSummary;
    const b = parseBoxScore(g.eventId.slice(5), s);
    if (b && d1.has(b.home.id) && d1.has(b.away.id)) boxes.push({ ...b, day });
    meta.set(`espn:${g.eventId.slice(5)}`, { close: closingOf(s), h1Home: g.h1Home, h1Away: g.h1Away });
  }
}
const rows = [];
for (let day = from; day <= to; day = addDays(day, 1)) {
  const today = boxes.filter((b) => b.day === day);
  if (!today.length) continue;
  const ratings = computeRatings(boxes.filter((b) => b.day < day));
  const byId = new Map(ratings.map((t) => [t.id, t]));
  const lg = leagueOf(ratings);
  for (const b of today) {
    const a = byId.get(b.away.id), h = byId.get(b.home.id);
    if (!a || !h || a.games < MIN_GAMES || h.games < MIN_GAMES) continue;
    const m = meta.get(b.eventId)!;
    const c = m?.close;
    const read = fourFactorsRead({ away: b.away.name, home: b.home.name, neutral: b.neutral }, a, h, lg, { awaySpread: c?.awaySpread ?? null, total: c?.total ?? null });
    rows.push({
      day, game: `${b.away.name} @ ${b.home.name}`, neutral: b.neutral,
      proj: read.projection, adj: read.adjustments, battles: read.battles.map((x) => ({ factor: x.factor, end: x.end, z: x.z })),
      closeSpread: c?.awaySpread ?? null, closeTotal: c?.total ?? null,
      margin: b.away.pts - b.home.pts, total: b.away.pts + b.home.pts,
      h1Margin: m?.h1Away != null && m?.h1Home != null ? m.h1Away - m.h1Home : null,
      h1Total: m?.h1Away != null && m?.h1Home != null ? m.h1Away + m.h1Home : null,
    });
  }
}
writeFileSync(out, JSON.stringify(rows));
console.log(rows.length, rows.filter((r) => r.h1Margin !== null).length);
