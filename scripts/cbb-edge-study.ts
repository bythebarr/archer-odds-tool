/**
 * Rows for the "what does the close know that we don't" study
 * (docs/cbb-edge-study.md): one row per Division I game the four-factors model
 * reads, with its projection (ratings from the games before each day only),
 * DraftKings' close, the final and first-half results, and the candidate
 * inputs the model doesn't use:
 *
 *   - prior: the same matchup read from last season's final ratings
 *   - games: each team's rated games this season
 *   - rest: days since each team's last game (any opponent), capped at 10
 *   - form: each team's mean miss over its last 5 projected games
 *   - out: minutes per game, season to date, of each team's regulars (10+ mpg)
 *     who didn't play — known before tip only through injury news, so a
 *     hindsight measure of what lineup news is worth, not a model input
 *   - conf: a conference game
 *
 * From scripts/cbb-4f-backfill.ts's cache; downloads nothing.
 *
 *   npx tsx scripts/cbb-edge-study.ts <cache> <out.json> <season-start> <to> [<season-start> <to> ...]
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parseCbbScoreboard, type CbbGame } from "@/lib/cbb/espnSlate";
import { parseBoxScore, closingOf, type CbbBox, type RawSummary } from "@/lib/cbb/boxScores";
import { computeRatings, MIN_GAMES, type TeamRating } from "@/lib/cbb/ratings";
import { fourFactorsRead, leagueOf } from "@/lib/cbb/fourFactors";
import { addDays } from "@/lib/cbb/fourFactorsDaily";

const [cache, out, ...spans] = process.argv.slice(2) as string[];
const teams = JSON.parse(readFileSync(join(cache!, "teams.json"), "utf8"));
const d1 = new Set<string>(teams.sports[0].leagues[0].teams.map((t: { team: { id: string } }) => t.team.id));

interface Played { minutes: Map<string, number> }
interface Game { day: string; g: CbbGame; box: CbbBox | null; close: ReturnType<typeof closingOf>; played: Map<string, Played>; conf: boolean | null }

type RawPlayers = { team: { id: string }; statistics: { keys?: string[]; athletes: { athlete: { id: string }; didNotPlay?: boolean; stats: string[] }[] }[] }[];

function load(from: string, to: string): Game[] {
  const games: Game[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const p = join(cache!, `scoreboard/${day}.json`);
    if (!existsSync(p)) continue;
    for (const g of parseCbbScoreboard(JSON.parse(readFileSync(p, "utf8"))).filter((x) => x.completed && x.homeScore !== null && x.awayScore !== null)) {
      const sp = join(cache!, `summary/${g.eventId.slice(5)}.json`);
      const s = existsSync(sp) ? (JSON.parse(readFileSync(sp, "utf8")) as RawSummary & { boxscore?: { players?: RawPlayers }; header?: { competitions?: { conferenceCompetition?: boolean }[] } }) : null;
      const b = s ? parseBoxScore(g.eventId.slice(5), s) : null;
      const played = new Map<string, Played>();
      for (const t of s?.boxscore?.players ?? []) {
        const st = t.statistics[0];
        const mi = st?.keys?.indexOf("minutes") ?? 0;
        const minutes = new Map<string, number>();
        for (const a of st?.athletes ?? []) {
          const m = Number(a.stats?.[mi]);
          if (!a.didNotPlay && Number.isFinite(m) && m > 0) minutes.set(a.athlete.id, m);
        }
        played.set(t.team.id, { minutes });
      }
      games.push({ day, g, box: b && d1.has(b.home.id) && d1.has(b.away.id) ? { ...b, day } : null, close: s ? closingOf(s) : null, played, conf: s?.header?.competitions?.[0]?.conferenceCompetition ?? null });
    }
  }
  return games;
}

const rows: unknown[] = [];
let prior: TeamRating[] | null = null;
/** Last season's minutes by team, by player: the base of each team's returning share. */
let priorMinutes = new Map<string, Map<string, number>>();
const NUMERIC = ["adjOe", "adjDe", "adjT", "efg", "efgD", "tov", "tovD", "orb", "drb", "ftr", "ftrD", "opp3"] as const;
/** A team's ratings pulled toward the league average: weight 1 keeps them, 0 is an average team. */
function shrunk(t: TeamRating, w: number, mean: Record<string, number>): TeamRating {
  const out = { ...t } as TeamRating & Record<string, number>;
  for (const k of NUMERIC) out[k] = mean[k]! + w * ((t as unknown as Record<string, number>)[k]! - mean[k]!);
  return out;
}
for (let i = 0; i + 1 < spans.length; i += 2) {
  const from = spans[i]!;
  const to = spans[i + 1]!;
  const season = load(from, to);
  const boxes = season.flatMap((x) => (x.box ? [x.box] : []));
  const priorBy = new Map((prior ?? []).map((t) => [t.id, t]));
  const priorLg = prior ? leagueOf(prior) : null;
  const priorMean: Record<string, number> = {};
  for (const k of NUMERIC) priorMean[k] = prior?.length ? prior.reduce((a, t) => a + (t as unknown as Record<string, number>)[k]!, 0) / prior.length : 0;
  const lastPlayed = new Map<string, string>();
  const minutesLog = new Map<string, { games: number; mins: Map<string, number> }>();
  const formLog = new Map<string, { m: number; t: number }[]>();
  const days = [...new Set(season.map((x) => x.day))].sort();
  for (const day of days) {
    const today = season.filter((x) => x.day === day);
    const ratings = computeRatings(boxes.filter((b) => b.day < day));
    const byId = new Map(ratings.map((t) => [t.id, t]));
    const lg = leagueOf(ratings);
    for (const x of today) {
      const { g, box } = x;
      const a = box && byId.get(box.away.id);
      const h = box && byId.get(box.home.id);
      if (!box || !a || !h || a.games < MIN_GAMES || h.games < MIN_GAMES) continue;
      const read = fourFactorsRead({ away: g.away, home: g.home, neutral: g.neutral }, a, h, lg, { awaySpread: null, total: null });
      const pa = priorBy.get(box.away.id);
      const ph = priorBy.get(box.home.id);
      const priorRead = pa && ph && priorLg ? fourFactorsRead({ away: g.away, home: g.home, neutral: g.neutral }, pa, ph, priorLg, { awaySpread: null, total: null }).projection : null;
      // Returning share: last season's minutes of players who have played for the team this season (before today).
      const returning = (id: string) => {
        const last = priorMinutes.get(id);
        const seen = minutesLog.get(id)?.mins;
        if (!last || !seen) return null;
        let all = 0;
        let back = 0;
        for (const [pid, m] of last) {
          all += m;
          if (seen.has(pid)) back += m;
        }
        return all ? back / all : null;
      };
      const ra = returning(box.away.id);
      const rh = returning(box.home.id);
      const priorAt = (wa: number, wh: number) =>
        pa && ph && priorLg ? fourFactorsRead({ away: g.away, home: g.home, neutral: g.neutral }, shrunk(pa, wa, priorMean), shrunk(ph, wh, priorMean), priorLg, { awaySpread: null, total: null }).projection : null;
      const pr1 = ra !== null && rh !== null ? priorAt(ra, rh) : null;
      const pr2 = ra !== null && rh !== null ? priorAt(0.5 + 0.5 * ra, 0.5 + 0.5 * rh) : null;
      const pr0 = priorAt(0.5, 0.5);
      const rest = (id: string) => {
        const l = lastPlayed.get(id);
        if (!l) return null;
        return Math.min(10, Math.round((Date.parse(day) - Date.parse(l)) / 86_400_000));
      };
      const outMins = (id: string) => {
        const log = minutesLog.get(id);
        const now = x.played.get(id);
        if (!log || !now || log.games < 3) return null;
        let o = 0;
        for (const [pid, m] of log.mins) {
          const mpg = m / log.games;
          if (mpg >= 10 && !now.minutes.has(pid)) o += mpg;
        }
        return o;
      };
      const form = (id: string) => {
        const l = (formLog.get(id) ?? []).slice(-5);
        return l.length >= 3 ? { m: l.reduce((s, v) => s + v.m, 0) / l.length, t: l.reduce((s, v) => s + v.t, 0) / l.length } : null;
      };
      const margin = g.awayScore! - g.homeScore!;
      const total = g.awayScore! + g.homeScore!;
      rows.push({
        season: from.slice(0, 4),
        day,
        game: `${g.away} @ ${g.home}`,
        neutral: g.neutral,
        conf: x.conf,
        proj: { margin: read.projection.awayMargin, total: read.projection.total, poss: read.projection.possessions },
        prior: priorRead ? { margin: priorRead.awayMargin, total: priorRead.total } : null,
        returning: { away: ra, home: rh },
        priorRet: pr1 ? { margin: pr1.awayMargin, total: pr1.total } : null,
        priorRetHalf: pr2 ? { margin: pr2.awayMargin, total: pr2.total } : null,
        priorHalf: pr0 ? { margin: pr0.awayMargin, total: pr0.total } : null,
        games: { away: a.games, home: h.games },
        rank: { away: a.rank, home: h.rank },
        rest: { away: rest(box.away.id), home: rest(box.home.id) },
        out: { away: outMins(box.away.id), home: outMins(box.home.id) },
        form: { away: form(box.away.id), home: form(box.home.id) },
        closeMargin: x.close?.awaySpread == null ? null : -x.close.awaySpread,
        closeTotal: x.close?.total ?? null,
        margin,
        total,
        h1Margin: g.h1Away !== null && g.h1Home !== null ? g.h1Away - g.h1Home : null,
        h1Total: g.h1Away !== null && g.h1Home !== null ? g.h1Away + g.h1Home : null,
      });
      // Each side's miss, from its own point of view, for its form.
      for (const [id, sign] of [
        [box.away.id, 1],
        [box.home.id, -1],
      ] as const) {
        const l = formLog.get(id) ?? formLog.set(id, []).get(id)!;
        l.push({ m: sign * (margin - read.projection.awayMargin), t: total - read.projection.total });
      }
    }
    // After the day: rest and minutes logs take in every game played (any opponent).
    for (const x of today) {
      for (const id of [x.g.awayId, x.g.homeId]) {
        lastPlayed.set(id, day);
        const p = x.played.get(id);
        if (!p) continue;
        const log = minutesLog.get(id) ?? minutesLog.set(id, { games: 0, mins: new Map() }).get(id)!;
        log.games++;
        for (const [pid, m] of p.minutes) log.mins.set(pid, (log.mins.get(pid) ?? 0) + m);
      }
    }
    process.stdout.write(`${day} `);
  }
  prior = computeRatings(boxes);
  priorMinutes = new Map([...minutesLog].map(([id, log]) => [id, log.mins]));
  console.log(`\n${from}..${to}: ${rows.length} rows so far`);
}
writeFileSync(out!, JSON.stringify(rows));
console.log(`wrote ${out}`);
