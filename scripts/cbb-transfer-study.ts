/**
 * Player-level prior study (docs/cbb-transfer-study.md): does building each
 * team's early-season prior from its current roster, with every player's
 * production last season wherever he played, beat v4's prior (the team's own
 * last-season ratings)?
 *
 * One row per Division I game the four-factors model reads (ratings from the
 * games before each day only), with:
 *
 *   - proj: this season's four-factors read (no prior)
 *   - prior: the matchup read from each team's own final ratings last season (v4's prior)
 *   - roster{0,50,100}: the matchup read from roster-built ratings. Each player
 *     who played this season before the day counts by his share of the team's
 *     minutes. A player with 100+ Division I minutes last season brings the
 *     minutes-weighted ratings of the team(s) he played for. A newcomer
 *     (freshman, non-D1 transfer, little-used) counts as the team's own
 *     last-season ratings pulled 0/50/100% of the way to them from average.
 *   - box: each side's roster-weighted individual box value last season
 *     relative to his team's, per 40 minutes (Hollinger game score), for a
 *     fitted correction: a star off a weak team, a bench player off a strong one
 *   - vet: share of this season's minutes from players with D1 minutes last season
 *   - moved: share of this season's minutes from D1 transfers
 *   - closes, finals, conference flag, games played
 *
 * From scripts/cbb-4f-backfill.ts's cache; downloads nothing. Only box scores
 * from before each day are used, so the roster is what was known at tip.
 * CBB_RATINGS_LAG=1 builds the ratings without the previous day's games too,
 * as an evening-before freeze sees them.
 *
 *   npx tsx scripts/cbb-transfer-study.ts <cache> <out.json> <season-start> <to> [<season-start> <to> ...]
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parseCbbScoreboard, type CbbGame } from "@/lib/cbb/espnSlate";
import { parseBoxScore, closingOf, type CbbBox, type RawSummary } from "@/lib/cbb/boxScores";
import { computeRatings, MIN_GAMES, type TeamRating } from "@/lib/cbb/ratings";
import { fourFactorsRead, leagueOf, type League } from "@/lib/cbb/fourFactors";
import { addDays } from "@/lib/cbb/fourFactorsDaily";

const [cache, out, ...spans] = process.argv.slice(2) as string[];
const LAG = Number(process.env.CBB_RATINGS_LAG ?? 0);
// CBB_FACTOR_VENUE=1 takes home court out of the four factors too (computeRatings factorVenue).
const FACTOR_VENUE = process.env.CBB_FACTOR_VENUE === "1";
// CBB_TEAM_PRIOR=<games>[,<keep>] pulls each team's ratings toward its own last season inside the ratings (computeRatings teamPrior).
const [TP_GAMES, TP_KEEP] = (process.env.CBB_TEAM_PRIOR ?? "").split(",").map(Number);
const teams = JSON.parse(readFileSync(join(cache!, "teams.json"), "utf8"));
const d1 = new Set<string>(teams.sports[0].leagues[0].teams.map((t: { team: { id: string } }) => t.team.id));

/** One player's line in one game. */
interface Line { min: number; gs: number }
interface Game { day: string; g: CbbGame; box: CbbBox | null; close: ReturnType<typeof closingOf>; lines: Map<string, Map<string, Line>>; conf: boolean | null }
type RawPlayers = { team: { id: string }; statistics: { keys?: string[]; athletes: { athlete: { id: string }; didNotPlay?: boolean; stats: string[] }[] }[] }[];

/** Hollinger's game score from an ESPN box line. */
function gameScore(keys: string[], s: string[]): number | null {
  const at = (k: string) => s[keys.indexOf(k)] ?? "";
  const n = (k: string) => Number(at(k));
  const pair = (k: string) => at(k).split("-").map(Number) as [number, number];
  const [fgm, fga] = pair("fieldGoalsMade-fieldGoalsAttempted");
  const [ftm, fta] = pair("freeThrowsMade-freeThrowsAttempted");
  const v = n("points") + 0.4 * fgm - 0.7 * fga - 0.4 * (fta - ftm) + 0.7 * n("offensiveRebounds") + 0.3 * n("defensiveRebounds") + n("steals") + 0.7 * n("assists") + 0.7 * n("blocks") - 0.4 * n("fouls") - n("turnovers");
  return Number.isFinite(v) ? v : null;
}

function load(from: string, to: string): Game[] {
  const games: Game[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const p = join(cache!, `scoreboard/${day}.json`);
    if (!existsSync(p)) continue;
    for (const g of parseCbbScoreboard(JSON.parse(readFileSync(p, "utf8"))).filter((x) => x.completed && x.homeScore !== null && x.awayScore !== null)) {
      const sp = join(cache!, `summary/${g.eventId.slice(5)}.json`);
      const s = existsSync(sp) ? (JSON.parse(readFileSync(sp, "utf8")) as RawSummary & { boxscore?: { players?: RawPlayers }; header?: { competitions?: { conferenceCompetition?: boolean }[] } }) : null;
      const b = s ? parseBoxScore(g.eventId.slice(5), s) : null;
      const lines = new Map<string, Map<string, Line>>();
      for (const t of s?.boxscore?.players ?? []) {
        const st = t.statistics[0];
        const keys = st?.keys ?? [];
        const mi = keys.indexOf("minutes");
        const m = new Map<string, Line>();
        for (const a of st?.athletes ?? []) {
          const min = Number(a.stats?.[mi]);
          const gs = gameScore(keys, a.stats ?? []);
          if (!a.didNotPlay && Number.isFinite(min) && min > 0 && gs !== null) m.set(a.athlete.id, { min, gs });
        }
        lines.set(t.team.id, m);
      }
      games.push({ day, g, box: b && d1.has(b.home.id) && d1.has(b.away.id) ? { ...b, day } : null, close: s ? closingOf(s) : null, lines, conf: s?.header?.competitions?.[0]?.conferenceCompetition ?? null });
    }
  }
  return games;
}

const NUMERIC = ["adjOe", "adjDe", "adjT", "efg", "efgD", "tov", "tovD", "orb", "drb", "ftr", "ftrD", "opp3"] as const;
type Num = Record<(typeof NUMERIC)[number], number>;
const numOf = (t: TeamRating): Num => Object.fromEntries(NUMERIC.map((k) => [k, t[k]])) as Num;
const blend = (parts: { w: number; v: Num }[]): Num => {
  const tot = parts.reduce((a, p) => a + p.w, 0);
  return Object.fromEntries(NUMERIC.map((k) => [k, parts.reduce((a, p) => a + p.w * p.v[k], 0) / tot])) as Num;
};

/** Last season, per player: minutes by D1 team, game score, and his relative box value. */
interface LastSeason {
  ratings: Map<string, TeamRating>;
  lg: League;
  mean: Num;
  /** player -> team -> minutes */
  mins: Map<string, Map<string, number>>;
  /** player -> game score per 40 minus his team's (minutes-weighted), per 40 */
  rel: Map<string, number>;
}
const MIN_VET = 100;

function summarize(season: Game[], ratings: TeamRating[]): LastSeason {
  const mins = new Map<string, Map<string, number>>();
  const gs = new Map<string, { min: number; gs: number }>(); // per player, D1 teams
  const team = new Map<string, { min: number; gs: number }>();
  const playerTeam = new Map<string, string>();
  for (const x of season)
    for (const [tid, ls] of x.lines) {
      if (!d1.has(tid)) continue;
      const tt = team.get(tid) ?? team.set(tid, { min: 0, gs: 0 }).get(tid)!;
      for (const [pid, l] of ls) {
        const pm = mins.get(pid) ?? mins.set(pid, new Map()).get(pid)!;
        pm.set(tid, (pm.get(tid) ?? 0) + l.min);
        const p = gs.get(pid) ?? gs.set(pid, { min: 0, gs: 0 }).get(pid)!;
        p.min += l.min;
        p.gs += l.gs;
        tt.min += l.min;
        tt.gs += l.gs;
        playerTeam.set(pid, tid);
      }
    }
  const rel = new Map<string, number>();
  for (const [pid, p] of gs) {
    if (p.min < MIN_VET) continue;
    // Relative to the minutes-weighted average of the teams he played for.
    let base = 0;
    let w = 0;
    for (const [tid, m] of mins.get(pid)!) {
      const t = team.get(tid)!;
      base += m * (t.gs / t.min);
      w += m;
    }
    rel.set(pid, 40 * (p.gs / p.min - base / w));
  }
  const byId = new Map(ratings.map((t) => [t.id, t]));
  const mean = Object.fromEntries(NUMERIC.map((k) => [k, ratings.reduce((a, t) => a + t[k], 0) / ratings.length])) as Num;
  return { ratings: byId, lg: leagueOf(ratings), mean, mins, rel };
}

const rows: unknown[] = [];
let last: LastSeason | null = null;
for (let i = 0; i + 1 < spans.length; i += 2) {
  const from = spans[i]!;
  const to = spans[i + 1]!;
  const season = load(from, to);
  const boxes = season.flatMap((x) => (x.box ? [x.box] : []));
  /** This season so far: team -> player -> minutes. */
  const roster = new Map<string, Map<string, number>>();
  const days = [...new Set(season.map((x) => x.day))].sort();
  for (const day of days) {
    const today = season.filter((x) => x.day === day);
    // CBB_RATINGS_LAG=1 leaves out the day before too: an evening-before freeze (docs/cbb-plays.md) has no box scores from that day yet.
    const ratings = computeRatings(boxes.filter((b) => b.day < addDays(day, -LAG)), { factorVenue: FACTOR_VENUE, teamPrior: TP_GAMES && last ? { ratings: last.ratings, games: TP_GAMES, keep: TP_KEEP || 1 } : undefined });
    const byId = new Map(ratings.map((t) => [t.id, t]));
    const lg = leagueOf(ratings);
    for (const x of today) {
      const { g, box } = x;
      const a = box && byId.get(box.away.id);
      const h = box && byId.get(box.home.id);
      if (!box || !a || !h || a.games < MIN_GAMES || h.games < MIN_GAMES) continue;
      const gm = { away: g.away, home: g.home, neutral: g.neutral };
      const read = fourFactorsRead(gm, a, h, lg, { awaySpread: null, total: null });
      let prior: { margin: number; total: number } | null = null;
      const rosterReads: Record<string, { margin: number; total: number } | null> = { roster0: null, roster50: null, roster100: null };
      const side = { box: { away: null as number | null, home: null as number | null }, vet: { away: null as number | null, home: null as number | null }, moved: { away: null as number | null, home: null as number | null } };
      if (last) {
        const L = last;
        const pa = L.ratings.get(box.away.id);
        const ph = L.ratings.get(box.home.id);
        if (pa && ph) {
          const p = fourFactorsRead(gm, pa, ph, L.lg, { awaySpread: null, total: null }).projection;
          prior = { margin: p.awayMargin, total: p.total };
        }
        /** Roster-built ratings for a team, newcomers at `s` of the way from average to the program's own last season. */
        const built = (tid: string, s: number, who: "away" | "home"): TeamRating | null => {
          const r = roster.get(tid);
          if (!r || !r.size) return null;
          const program = L.ratings.get(tid);
          const fresh = program ? blend([{ w: 1 - s, v: L.mean }, { w: s, v: numOf(program) }]) : L.mean;
          const parts: { w: number; v: Num }[] = [];
          let tot = 0;
          let vet = 0;
          let moved = 0;
          let bx = 0;
          for (const [pid, m] of r) {
            tot += m;
            const lm = L.mins.get(pid);
            const lt = lm ? [...lm].filter(([t2]) => L.ratings.has(t2)) : [];
            const lmin = lt.reduce((q, [, v]) => q + v, 0);
            if (lmin >= MIN_VET) {
              vet += m;
              if (!lm!.has(tid)) moved += m;
              parts.push({ w: m, v: blend(lt.map(([t2, v]) => ({ w: v, v: numOf(L.ratings.get(t2)!) }))) });
              bx += m * (L.rel.get(pid) ?? 0);
            } else parts.push({ w: m, v: fresh });
          }
          side.box[who] = bx / tot;
          side.vet[who] = vet / tot;
          side.moved[who] = moved / tot;
          const base = program ?? (who === "away" ? a : h);
          return { ...base, ...blend(parts) };
        };
        for (const [key, s] of [["roster0", 0], ["roster50", 0.5], ["roster100", 1]] as const) {
          const ra = built(box.away.id, s, "away");
          const rh = built(box.home.id, s, "home");
          if (ra && rh) {
            const p = fourFactorsRead(gm, ra, rh, L.lg, { awaySpread: null, total: null }).projection;
            rosterReads[key] = { margin: p.awayMargin, total: p.total };
          }
        }
      }
      rows.push({
        season: from.slice(0, 4),
        day,
        id: g.eventId,
        game: `${g.away} @ ${g.home}`,
        neutral: g.neutral,
        conf: x.conf,
        proj: { margin: read.projection.awayMargin, total: read.projection.total, poss: read.projection.possessions },
        // The four-factor battles (this season's ratings): battles won by each side and the weighted edge (+ favors away).
        battles: { away: read.wins.away, home: read.wins.home, edge: read.factorEdge },
        prior,
        ...rosterReads,
        ...side,
        games: { away: a.games, home: h.games },
        closeMargin: x.close?.awaySpread == null ? null : -x.close.awaySpread,
        closeTotal: x.close?.total ?? null,
        margin: g.awayScore! - g.homeScore!,
        total: g.awayScore! + g.homeScore!,
        h1Margin: g.h1Away !== null && g.h1Home !== null ? g.h1Away - g.h1Home : null,
        h1Total: g.h1Away !== null && g.h1Home !== null ? g.h1Away + g.h1Home : null,
      });
    }
    // After the day: every game's minutes join the rosters.
    for (const x of today)
      for (const [tid, ls] of x.lines) {
        const r = roster.get(tid) ?? roster.set(tid, new Map()).get(tid)!;
        for (const [pid, l] of ls) r.set(pid, (r.get(pid) ?? 0) + l.min);
      }
    process.stdout.write(`${day} `);
  }
  last = summarize(season, computeRatings(boxes, { factorVenue: FACTOR_VENUE }));
  console.log(`\n${from}..${to}: ${rows.length} rows so far, ${last.rel.size} players with ${MIN_VET}+ D1 minutes`);
}
writeFileSync(out!, JSON.stringify(rows));
console.log(`wrote ${out}`);
