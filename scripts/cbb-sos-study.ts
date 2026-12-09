/**
 * Schedule-strength and metrics study (docs/cbb-sos-metrics-study.md).
 *
 * One row per Division I game the four-factors model reads (ratings from the games before each day only), with
 * the v5 parts the backtest rebuilds (scripts/cbb-plays-backtest.py): the spread read from ratings pulled toward
 * each team's last season (SPREAD_TEAM_PRIOR), the plain read's total, last season's read, games played, the
 * conference flag, the close and the final.
 *
 * CBB_STUDY (JSON, ratings.ts RatingsStudyOptions) changes how the ratings adjust for schedule: recency weights,
 * a cap on blowouts, additive opponent adjustment. Empty is the model as shipped.
 *
 * CBB_METRICS=1 adds each team's box-score profile from its games before the day (rates per possession or per
 * shot, offense and what it allowed, adjusted additively for its opponents' profiles), for the metrics scan.
 *
 * From scripts/cbb-4f-backfill.ts's cache; downloads nothing.
 *
 *   CBB_STUDY='{"halfLife":30}' npx tsx scripts/cbb-sos-study.ts <cache> <out.json> <season-start> <to> [...]
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parseCbbScoreboard, type CbbGame } from "@/lib/cbb/espnSlate";
import { parseBoxScore, closingOf, type CbbBox, type RawSummary } from "@/lib/cbb/boxScores";
import { computeRatings, MIN_GAMES, SPREAD_TEAM_PRIOR, type RatingsStudyOptions, type TeamRating } from "@/lib/cbb/ratings";
import { fourFactorsRead, leagueOf, type League } from "@/lib/cbb/fourFactors";
import { addDays } from "@/lib/cbb/fourFactorsDaily";

const [cache, out, ...spans] = process.argv.slice(2) as string[];
const STUDY = JSON.parse(process.env.CBB_STUDY || "{}") as RatingsStudyOptions;
const METRICS = process.env.CBB_METRICS === "1";
const teams = JSON.parse(readFileSync(join(cache!, "teams.json"), "utf8"));
const d1 = new Set<string>(teams.sports[0].leagues[0].teams.map((t: { team: { id: string } }) => t.team.id));

type Stats = Record<string, number>;
type RawTeams = { team: { id: string }; statistics: { name: string; displayValue: string }[] }[];
type RawPlayers = { team: { id: string }; statistics: { keys?: string[]; athletes: { didNotPlay?: boolean; stats: string[] }[] }[] }[];
interface Game {
  day: string;
  g: CbbGame;
  box: CbbBox | null;
  close: ReturnType<typeof closingOf>;
  conf: boolean | null;
  /** Team id -> raw box stats, from the summary. */
  stats: Map<string, Stats>;
  /** Team id -> share of minutes played by its top five players. */
  top5: Map<string, number>;
}

function statsOf(raw: { name: string; displayValue: string }[]): Stats {
  const s: Stats = {};
  for (const { name, displayValue } of raw) {
    if (name.includes("-")) {
      const [a, b] = name.split("-");
      const [x, y] = displayValue.split("-").map(Number);
      s[a!] = x!;
      s[b!] = y!;
    } else s[name] = Number(displayValue);
  }
  return s;
}

function load(from: string, to: string): Game[] {
  const games: Game[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const p = join(cache!, `scoreboard/${day}.json`);
    if (!existsSync(p)) continue;
    for (const g of parseCbbScoreboard(JSON.parse(readFileSync(p, "utf8"))).filter((x) => x.completed && x.homeScore !== null && x.awayScore !== null)) {
      const sp = join(cache!, `summary/${g.eventId.slice(5)}.json`);
      const s = existsSync(sp) ? (JSON.parse(readFileSync(sp, "utf8")) as RawSummary & { boxscore?: { teams?: RawTeams; players?: RawPlayers }; header?: { competitions?: { conferenceCompetition?: boolean }[] } }) : null;
      const b = s ? parseBoxScore(g.eventId.slice(5), s) : null;
      const stats = new Map<string, Stats>();
      const top5 = new Map<string, number>();
      if (METRICS) {
        for (const t of s?.boxscore?.teams ?? []) stats.set(t.team.id, statsOf(t.statistics));
        for (const t of s?.boxscore?.players ?? []) {
          const st = t.statistics[0];
          const mi = (st?.keys ?? []).indexOf("minutes");
          const mins = (st?.athletes ?? []).filter((a) => !a.didNotPlay).map((a) => Number(a.stats?.[mi])).filter((m) => Number.isFinite(m) && m > 0).sort((x, y) => y - x);
          const tot = mins.reduce((a, m) => a + m, 0);
          if (tot > 0) top5.set(t.team.id, mins.slice(0, 5).reduce((a, m) => a + m, 0) / tot);
        }
      }
      games.push({ day, g, box: b && d1.has(b.home.id) && d1.has(b.away.id) ? { ...b, day } : null, close: s ? closingOf(s) : null, conf: s?.header?.competitions?.[0]?.conferenceCompetition ?? null, stats, top5 });
    }
  }
  return games;
}

/** A team's metrics from one game: [offense, allowed]. */
const METRIC_KEYS = ["tpaRate", "tpPct", "twoPct", "ftPct", "ftRate", "astRate", "stlRate", "blkRate", "foulRate", "paintShare", "fastBreak", "ptsOffTo", "h1Share", "top5"] as const;
type Metrics = Record<(typeof METRIC_KEYS)[number], number>;
function metricsOf(me: Stats, them: Stats, pts: number, poss: number, h1: number | null, top5: number | undefined): Metrics | null {
  const twoA = me.fieldGoalsAttempted! - me.threePointFieldGoalsAttempted!;
  const twoM = me.fieldGoalsMade! - me.threePointFieldGoalsMade!;
  const oppTwoA = them.fieldGoalsAttempted! - them.threePointFieldGoalsAttempted!;
  const m: Metrics = {
    tpaRate: (100 * me.threePointFieldGoalsAttempted!) / me.fieldGoalsAttempted!,
    tpPct: me.threePointFieldGoalsAttempted! > 0 ? (100 * me.threePointFieldGoalsMade!) / me.threePointFieldGoalsAttempted! : NaN,
    twoPct: twoA > 0 ? (100 * twoM) / twoA : NaN,
    ftPct: me.freeThrowsAttempted! > 0 ? (100 * me.freeThrowsMade!) / me.freeThrowsAttempted! : NaN,
    ftRate: (100 * me.freeThrowsAttempted!) / me.fieldGoalsAttempted!,
    astRate: me.fieldGoalsMade! > 0 ? (100 * me.assists!) / me.fieldGoalsMade! : NaN,
    // Steals and blocks are the team's own (defense): a steal per opponent possession, a block per opponent 2PA.
    stlRate: (100 * me.steals!) / poss,
    blkRate: oppTwoA > 0 ? (100 * me.blocks!) / oppTwoA : NaN,
    foulRate: (100 * me.fouls!) / poss,
    paintShare: pts > 0 ? (100 * me.pointsInPaint!) / pts : NaN,
    fastBreak: (100 * me.fastBreakPoints!) / poss,
    ptsOffTo: (100 * me.turnoverPoints!) / poss,
    // First-half share of the team's points: fast and slow starters.
    h1Share: h1 !== null && pts > 0 ? (100 * h1) / pts : NaN,
    top5: top5 === undefined ? NaN : 100 * top5,
  };
  return m;
}

interface Profile { off: Record<string, [number, number]>; def: Record<string, [number, number]>; opps: string[] }

const rows: unknown[] = [];
let last: { ratings: Map<string, TeamRating>; plain: Map<string, TeamRating>; lg: League } | null = null;
for (let i = 0; i + 1 < spans.length; i += 2) {
  const from = spans[i]!;
  const to = spans[i + 1]!;
  const season = load(from, to);
  const boxes = season.flatMap((x) => (x.box ? [x.box] : []));
  const profiles = new Map<string, Profile>();
  const days = [...new Set(season.map((x) => x.day))].sort();
  for (const day of days) {
    const today = season.filter((x) => x.day === day);
    const before = boxes.filter((b) => b.day < day);
    const plain = computeRatings(before, { study: STUDY });
    const spread = last ? computeRatings(before, { study: STUDY, teamPrior: { ratings: last.plain, ...SPREAD_TEAM_PRIOR } }) : plain;
    const byId = new Map(plain.map((t) => [t.id, t]));
    const spById = new Map(spread.map((t) => [t.id, t]));
    const lg = leagueOf(plain);
    const spLg = leagueOf(spread);
    // League metric averages, for the opponent adjustment.
    const lgM: Record<string, number> = {};
    if (METRICS) {
      for (const k of METRIC_KEYS) {
        let s = 0;
        let n = 0;
        for (const p of profiles.values())
          if (p.off[k] && p.off[k][1] > 0) {
            s += p.off[k][0];
            n += p.off[k][1];
          }
        lgM[k] = n ? s / n : NaN;
      }
    }
    const avgOf = (p: Profile | undefined, side: "off" | "def", k: string) => (p && p.off[k] && p[side][k]![1] > 0 ? p[side][k]![0] / p[side][k]![1] : NaN);
    /** A team's metric, minus how far its opponents' other end sat from the league. */
    const adjusted = (id: string, side: "off" | "def") => {
      const p = profiles.get(id);
      const o: Record<string, number> = {};
      for (const k of METRIC_KEYS) {
        const raw = avgOf(p, side, k);
        const opps = (p?.opps ?? []).map((q) => avgOf(profiles.get(q), side === "off" ? "def" : "off", k)).filter((v) => Number.isFinite(v));
        const oppAvg = opps.length ? opps.reduce((a, v) => a + v, 0) / opps.length : lgM[k]!;
        o[k] = k === "h1Share" || k === "top5" ? raw : raw - (oppAvg - lgM[k]!);
      }
      return o;
    };
    for (const x of today) {
      const { g, box } = x;
      const a = box && byId.get(box.away.id);
      const h = box && byId.get(box.home.id);
      if (!box || !a || !h || a.games < MIN_GAMES || h.games < MIN_GAMES) continue;
      const gm = { away: g.away, home: g.home, neutral: g.neutral };
      const read = fourFactorsRead(gm, a, h, lg, { awaySpread: null, total: null });
      const sa = spById.get(box.away.id)!;
      const sh = spById.get(box.home.id)!;
      const sread = fourFactorsRead(gm, sa, sh, spLg, { awaySpread: null, total: null });
      // The read as the board makes it (fourFactorsDaily.ts): last season's prior, the conference flag, the spread
      // ratings. v6's margin, total and 3-point luck, exactly as shipped.
      const pa0 = last?.plain.get(box.away.id);
      const ph0 = last?.plain.get(box.home.id);
      const full = fourFactorsRead(gm, a, h, lg, { awaySpread: null, total: null }, { prior: last && pa0 && ph0 ? { away: pa0, home: ph0, lg: last.lg } : null, conference: x.conf, spread: last ? { away: sa, home: sh, lg: spLg } : null });
      let prior: { margin: number; total: number } | null = null;
      if (last) {
        const pa = last.plain.get(box.away.id);
        const ph = last.plain.get(box.home.id);
        if (pa && ph) {
          const p = fourFactorsRead(gm, pa, ph, last.lg, { awaySpread: null, total: null }).projection;
          prior = { margin: p.awayMargin, total: p.total };
        }
      }
      rows.push({
        season: from.slice(0, 4),
        day,
        id: g.eventId,
        neutral: g.neutral,
        conf: x.conf,
        proj: { margin: read.projection.awayMargin, total: read.projection.total, poss: read.projection.possessions },
        spread: sread.projection.awayMargin,
        v6: { margin: full.projection.awayMargin, total: full.projection.total, luck: full.adjustments.threeLuck?.awayMargin ?? 0, edge: full.adjustments.threeLuck?.edge ?? null },
        prior,
        games: { away: a.games, home: h.games },
        closeMargin: x.close?.awaySpread == null ? null : -x.close.awaySpread,
        closeTotal: x.close?.total ?? null,
        margin: g.awayScore! - g.homeScore!,
        total: g.awayScore! + g.homeScore!,
        h1Margin: g.h1Away !== null && g.h1Home !== null ? g.h1Away - g.h1Home : null,
        h1Total: g.h1Away !== null && g.h1Home !== null ? g.h1Away + g.h1Home : null,
        ...(METRICS
          ? {
              m: { away: { off: adjusted(box.away.id, "off"), def: adjusted(box.away.id, "def") }, home: { off: adjusted(box.home.id, "off"), def: adjusted(box.home.id, "def") } },
              r: { away: { efg: sa.efg, efgD: sa.efgD, tov: sa.tov, tovD: sa.tovD, orb: sa.orb, drb: sa.drb, ftr: sa.ftr, ftrD: sa.ftrD, t: sa.adjT, o: sa.adjOe, d: sa.adjDe }, home: { efg: sh.efg, efgD: sh.efgD, tov: sh.tov, tovD: sh.tovD, orb: sh.orb, drb: sh.drb, ftr: sh.ftr, ftrD: sh.ftrD, t: sh.adjT, o: sh.adjOe, d: sh.adjDe } },
            }
          : {}),
      });
    }
    if (METRICS)
      for (const x of today) {
        const b = x.box;
        if (!b) continue;
        const poss = (b.home.fga - b.home.orb + b.home.tov + 0.475 * b.home.fta + b.away.fga - b.away.orb + b.away.tov + 0.475 * b.away.fta) / 2;
        for (const [me, them] of [
          [b.home, b.away],
          [b.away, b.home],
        ] as const) {
          const ms = x.stats.get(me.id);
          const ts = x.stats.get(them.id);
          if (!ms || !ts) continue;
          // First-half points from the scoreboard (box scores stored before the split was kept have none).
          const h1Of = (id: string) => (id === b.home.id ? x.g.h1Home : x.g.h1Away);
          const mo = metricsOf(ms, ts, me.pts, poss, h1Of(me.id), x.top5.get(me.id));
          const md = metricsOf(ts, ms, them.pts, poss, h1Of(them.id), x.top5.get(them.id));
          if (!mo || !md) continue;
          const p = profiles.get(me.id) ?? profiles.set(me.id, { off: {}, def: {}, opps: [] }).get(me.id)!;
          p.opps.push(them.id);
          for (const k of METRIC_KEYS) {
            for (const [side, v] of [
              ["off", mo[k]],
              ["def", md[k]],
            ] as const) {
              if (!Number.isFinite(v)) continue;
              const c = p[side][k] ?? (p[side][k] = [0, 0]);
              c[0] += v;
              c[1] += 1;
            }
          }
        }
      }
    process.stdout.write(`${day} `);
  }
  const plainFinal = computeRatings(boxes, { study: STUDY });
  last = { ratings: new Map(plainFinal.map((t) => [t.id, t])), plain: new Map(plainFinal.map((t) => [t.id, t])), lg: leagueOf(plainFinal) };
  console.log(`\n${from}..${to}: ${rows.length} rows so far`);
}
writeFileSync(out!, JSON.stringify(rows));
console.log(`wrote ${out}`);
