/**
 * Which matchup factors matter in college basketball, and which ones the
 * closing line misses (docs/cbb-factor-study.md).
 *
 * For every Division I game where both teams have MIN_GAMES rated games,
 * each factor is computed from games before that day only, oriented so a
 * positive value favors the away team. Two questions per factor:
 *
 *   1. Does it predict the result?      correlation with the away margin
 *   2. Does the market already know it? correlation with the away margin
 *                                       against the close (margin + away
 *                                       spread): non-zero means the close
 *                                       misprices it
 *
 * Totals factors are tested against the total and the total against the
 * close. Run on one season to find factors, on another to check them.
 * Reads the summaries cached by scripts/cbb-4f-backfill.ts.
 *
 *   npx tsx scripts/cbb-factor-study.ts <cacheDir> <from> <to> [--out file.json]
 */
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseCbbScoreboard } from "@/lib/cbb/espnSlate";
import { closingOf, parseBoxScore, type CbbBox, type RawSummary } from "@/lib/cbb/boxScores";
import { computeRatings, MIN_GAMES, type TeamRating } from "@/lib/cbb/ratings";
import { fourFactorsRead, leagueOf } from "@/lib/cbb/fourFactors";
import { addDays, cbbSeason, seasonStart } from "@/lib/cbb/fourFactorsDaily";
import { wilson } from "@/lib/cbb/grade";

const [CACHE, FROM, TO] = process.argv.slice(2) as [string, string, string];
const outI = process.argv.indexOf("--out");
const OUT = outI > 0 ? process.argv[outI + 1] : null;

/** The extra box figures the ratings don't keep. */
interface Extra {
  tpa: number;
  ftm: number;
  fgm: number;
  tpm: number;
  fga: number;
  fta: number;
}
function extraOf(s: RawSummary, ha: "home" | "away"): Extra | null {
  const t = s.boxscore?.teams?.find((x) => x.homeAway === ha);
  if (!t) return null;
  const m = new Map(t.statistics.map((x) => [x.name, x.displayValue]));
  const pair = (k: string) => (m.get(k) ?? "").split("-").map(Number);
  const [fgm, fga] = pair("fieldGoalsMade-fieldGoalsAttempted");
  const [tpm, tpa] = pair("threePointFieldGoalsMade-threePointFieldGoalsAttempted");
  const [ftm, fta] = pair("freeThrowsMade-freeThrowsAttempted");
  const e = { fgm, fga, tpm, tpa, ftm, fta } as Record<keyof Extra, number | undefined>;
  return Object.values(e).every((v) => typeof v === "number" && Number.isFinite(v)) ? (e as Extra) : null;
}

interface G {
  box: CbbBox;
  ex: { home: Extra; away: Extra };
  close: ReturnType<typeof closingOf>;
}

function load(): G[] {
  const teams = JSON.parse(readFileSync(join(CACHE, "teams.json"), "utf8")) as { sports: { leagues: { teams: { team: { id: string } }[] }[] }[] };
  const d1 = new Set(teams.sports[0]!.leagues[0]!.teams.map((t) => t.team.id));
  const out: G[] = [];
  for (let day = seasonStart(cbbSeason(TO)); day <= TO; day = addDays(day, 1)) {
    const p = join(CACHE, `scoreboard/${day}.json`);
    if (!existsSync(p)) continue;
    for (const g of parseCbbScoreboard(JSON.parse(readFileSync(p, "utf8"))).filter((x) => x.completed)) {
      const sp = join(CACHE, `summary/${g.eventId.slice(5)}.json`);
      if (!existsSync(sp)) continue;
      const s = JSON.parse(readFileSync(sp, "utf8")) as RawSummary;
      const box = parseBoxScore(g.eventId, s);
      const h = extraOf(s, "home");
      const a = extraOf(s, "away");
      if (!box || !h || !a || !d1.has(box.home.id) || !d1.has(box.away.id)) continue;
      out.push({ box: { ...box, day }, ex: { home: h, away: a }, close: closingOf(s) });
    }
  }
  return out;
}

/** A team's raw season-to-date figures (D1 games before the day). */
interface Running {
  games: number;
  tpa: number;
  fga: number;
  tpm: number;
  oppTpm: number;
  oppTpa: number;
  oppFtm: number;
  oppFta: number;
  ftm: number;
  fta: number;
  opp2m: number;
  opp2a: number;
  closeW: number;
  closeN: number;
  margins: { day: string; m: number; poss: number }[];
  lastDay: string | null;
}
const blank = (): Running => ({ games: 0, tpa: 0, fga: 0, tpm: 0, oppTpm: 0, oppTpa: 0, oppFtm: 0, oppFta: 0, ftm: 0, fta: 0, opp2m: 0, opp2a: 0, closeW: 0, closeN: 0, margins: [], lastDay: null });

function add(r: Running, me: Extra, them: Extra, myPts: number, theirPts: number, poss: number, day: string) {
  r.games++;
  r.tpa += me.tpa;
  r.fga += me.fga;
  r.tpm += me.tpm;
  r.ftm += me.ftm;
  r.fta += me.fta;
  r.oppTpm += them.tpm;
  r.oppTpa += them.tpa;
  r.oppFtm += them.ftm;
  r.oppFta += them.fta;
  r.opp2m += them.fgm - them.tpm;
  r.opp2a += them.fga - them.tpa;
  if (Math.abs(myPts - theirPts) <= 5) {
    r.closeN++;
    if (myPts > theirPts) r.closeW++;
  }
  r.margins.push({ day, m: myPts - theirPts, poss });
  r.lastDay = day;
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/** Each factor: a function of the matchup, positive favoring away (side factors) or the over (total factors). */
type Ctx = { a: TeamRating; h: TeamRating; ra: Running; rh: Running; lg: ReturnType<typeof leagueOf>; read: ReturnType<typeof fourFactorsRead>; day: string; neutral: boolean };
const em = (t: TeamRating) => t.adjOe - t.adjDe;
const battle = (c: Ctx, f: string) => {
  const z = (end: "awayOffense" | "homeOffense") => c.read.battles.find((b) => b.end === end && b.factor === f)!.z;
  return z("awayOffense") - z("homeOffense");
};
const SIDE: { key: string; label: string; f: (c: Ctx) => number | null }[] = [
  { key: "model", label: "Model margin (adjusted efficiency, home court)", f: (c) => c.read.projection.awayMargin },
  { key: "em", label: "Adjusted efficiency margin difference", f: (c) => em(c.a) - em(c.h) },
  { key: "battles", label: "Four-factor battles won (away − home)", f: (c) => c.read.wins.away - c.read.wins.home },
  { key: "factorEdge", label: "Oliver-weighted factor edge", f: (c) => c.read.factorEdge },
  { key: "efg", label: "Shooting battle (eFG%)", f: (c) => battle(c, "efg") },
  { key: "tov", label: "Turnover battle", f: (c) => battle(c, "tov") },
  { key: "orb", label: "Offensive rebounding battle", f: (c) => battle(c, "orb") },
  { key: "ftr", label: "Free-throw rate battle", f: (c) => battle(c, "ftr") },
  { key: "adjO", label: "Adjusted offense difference", f: (c) => c.a.adjOe - c.h.adjOe },
  { key: "adjD", label: "Adjusted defense difference (better away defense +)", f: (c) => c.h.adjDe - c.a.adjDe },
  // Luck: opponents' 3P% and FT% are mostly out of a defense's control (KenPom). A team whose opponents
  // have shot badly looks better than it is; + when the home team has had the luckier defense.
  { key: "opp3luck", label: "Opponents' 3P% luck (home lucky +)", f: (c) => c.ra.oppTpm / c.ra.oppTpa - c.rh.oppTpm / c.rh.oppTpa },
  { key: "oppFtLuck", label: "Opponents' FT% luck (home lucky +)", f: (c) => c.ra.oppFtm / Math.max(1, c.ra.oppFta) - c.rh.oppFtm / Math.max(1, c.rh.oppFta) },
  { key: "opp2", label: "2P% defense (better away 2P% D +)", f: (c) => c.rh.opp2m / c.rh.opp2a - c.ra.opp2m / c.ra.opp2a },
  { key: "own3", label: "Own 3P% (away hotter +)", f: (c) => c.ra.tpm / c.ra.tpa - c.rh.tpm / c.rh.tpa },
  { key: "ftPct", label: "Own FT% (away better +)", f: (c) => c.ra.ftm / Math.max(1, c.ra.fta) - c.rh.ftm / Math.max(1, c.rh.fta) },
  { key: "tpaRate", label: "3-point attempt rate (away more +)", f: (c) => c.ra.tpa / c.ra.fga - c.rh.tpa / c.rh.fga },
  { key: "closeLuck", label: "Close-game luck, wins over .500 in ≤5-pt games (home luckier +)", f: (c) => c.rh.closeW - c.rh.closeN / 2 - (c.ra.closeW - c.ra.closeN / 2) },
  {
    key: "form",
    label: "Recent form: last-5 raw margin per 100 minus adjusted margin (away hotter +)",
    f: (c) => {
      const recent = (r: Running, t: TeamRating) => {
        const l = r.margins.slice(-5);
        if (l.length < 5) return null;
        return (100 * l.reduce((a, x) => a + x.m, 0)) / l.reduce((a, x) => a + x.poss, 0) - em(t);
      };
      const x = recent(c.ra, c.a);
      const y = recent(c.rh, c.h);
      return x === null || y === null ? null : x - y;
    },
  },
  {
    key: "rest",
    label: "Rest days, capped at 7 (away more rested +)",
    f: (c) => (c.ra.lastDay && c.rh.lastDay ? Math.min(7, daysBetween(c.ra.lastDay, c.day)) - Math.min(7, daysBetween(c.rh.lastDay, c.day)) : null),
  },
  { key: "games", label: "Games played (away more +)", f: (c) => c.a.games - c.h.games },
];
const TOTAL: { key: string; label: string; f: (c: Ctx) => number | null }[] = [
  { key: "modelTotal", label: "Model total", f: (c) => c.read.projection.total },
  { key: "tempo", label: "Combined adjusted tempo", f: (c) => c.a.adjT + c.h.adjT },
  { key: "offSum", label: "Combined adjusted offense", f: (c) => c.a.adjOe + c.h.adjOe },
  { key: "defSum", label: "Combined adjusted defense (worse D +)", f: (c) => c.a.adjDe + c.h.adjDe },
  { key: "tpaSum", label: "Combined 3-point attempt rate", f: (c) => c.ra.tpa / c.ra.fga + c.rh.tpa / c.rh.fga },
  { key: "opp3Sum", label: "Combined opponents' 3P% (unlucky defenses +)", f: (c) => c.ra.oppTpm / c.ra.oppTpa + c.rh.oppTpm / c.rh.oppTpa },
  { key: "ftrSum", label: "Combined free-throw rate battles", f: (c) => c.read.battles.filter((b) => b.factor === "ftr").reduce((a, b) => a + b.z, 0) },
  { key: "efgSum", label: "Combined shooting battles", f: (c) => c.read.battles.filter((b) => b.factor === "efg").reduce((a, b) => a + b.z, 0) },
  { key: "tovSum", label: "Combined turnover battles (fewer TO +)", f: (c) => c.read.battles.filter((b) => b.factor === "tov").reduce((a, b) => a + b.z, 0) },
  { key: "orbSum", label: "Combined offensive rebounding battles", f: (c) => c.read.battles.filter((b) => b.factor === "orb").reduce((a, b) => a + b.z, 0) },
];

function stats(xs: number[], ys: number[]) {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
    syy += (ys[i]! - my) ** 2;
  }
  const r = sxy / Math.sqrt(sxx * syy);
  return { n, r, t: (r * Math.sqrt(n - 2)) / Math.sqrt(1 - r * r), perSd: (sxy / sxx) * Math.sqrt(sxx / n) };
}

/** The top fifth of games by the factor (either sign): back the side it favors against the close. */
function quintile(xs: number[], res: number[]) {
  const idx = xs.map((x, i) => [Math.abs(x), i] as const).sort((a, b) => b[0] - a[0]);
  const top = idx.slice(0, Math.floor(idx.length / 5)).map(([, i]) => i);
  let hits = 0;
  let n = 0;
  for (const i of top) {
    const v = Math.sign(xs[i]!) * res[i]!;
    if (v === 0 || xs[i] === 0) continue;
    n++;
    if (v > 0) hits++;
  }
  return { n, hits, rate: hits / n, ci: wilson(hits, n) };
}

function main() {
  const games = load();
  const all = games.map((g) => g.box);
  const run = new Map<string, Running>();
  const rows: { ctx: Ctx; margin: number; ats: number | null; total: number; totRes: number | null }[] = [];
  const homeMargins: number[] = [];
  const homeClose: number[] = [];
  const days = [...new Set(all.map((b) => b.day))].sort();
  for (const day of days) {
    const todays = games.filter((g) => g.box.day === day);
    if (day >= FROM) {
      const ratings = computeRatings(all.filter((b) => b.day < day));
      const byId = new Map(ratings.map((t) => [t.id, t]));
      const lg = ratings.length ? leagueOf(ratings) : null;
      for (const g of todays) {
        const b = g.box;
        if (!b.neutral) {
          homeMargins.push(b.home.pts - b.away.pts);
          if (g.close?.awaySpread != null) homeClose.push(g.close.awaySpread);
        }
        const a = byId.get(b.away.id);
        const h = byId.get(b.home.id);
        const ra = run.get(b.away.id);
        const rh = run.get(b.home.id);
        if (!lg || !a || !h || !ra || !rh || a.games < MIN_GAMES || h.games < MIN_GAMES) continue;
        const read = fourFactorsRead({ away: b.away.name, home: b.home.name, neutral: b.neutral }, a, h, lg, { awaySpread: null, total: null });
        const margin = b.away.pts - b.home.pts;
        const total = b.away.pts + b.home.pts;
        rows.push({
          // A copy as it stands now: the running figures keep growing after this game.
          ctx: { a, h, ra: structuredClone(ra), rh: structuredClone(rh), lg, read, day, neutral: b.neutral },
          margin,
          ats: g.close?.awaySpread == null ? null : margin + g.close.awaySpread,
          total,
          totRes: g.close?.total == null ? null : total - g.close.total,
        });
      }
    }
    // Then fold today's games into the running figures (after reading them: no lookahead).
    for (const g of todays) {
      const b = g.box;
      const poss = (b.home.fga - b.home.orb + b.home.tov + 0.475 * b.home.fta + b.away.fga - b.away.orb + b.away.tov + 0.475 * b.away.fta) / 2;
      const rh = run.get(b.home.id) ?? run.set(b.home.id, blank()).get(b.home.id)!;
      const ra = run.get(b.away.id) ?? run.set(b.away.id, blank()).get(b.away.id)!;
      add(rh, g.ex.home, g.ex.away, b.home.pts, b.away.pts, poss, day);
      add(ra, g.ex.away, g.ex.home, b.away.pts, b.home.pts, poss, day);
    }
  }

  const evalSet = (defs: typeof SIDE, y: (r: (typeof rows)[number]) => number, model: (r: (typeof rows)[number]) => number, res: (r: (typeof rows)[number]) => number | null) =>
    defs.map((d) => {
      const pts = rows
        .map((r) => ({ x: d.f(r.ctx), y: y(r), m: y(r) - model(r), res: res(r) }))
        .filter((p): p is { x: number; y: number; m: number; res: number } => p.x !== null && Number.isFinite(p.x) && p.res !== null);
      const xs = pts.map((p) => p.x);
      return {
        key: d.key,
        label: d.label,
        predicts: stats(xs, pts.map((p) => p.y)),
        // Beyond the model: does it explain what the model's projection missed?
        beyondModel: stats(xs, pts.map((p) => p.m)),
        vsClose: stats(xs, pts.map((p) => p.res)),
        topFifth: quintile(xs, pts.map((p) => p.res)),
      };
    });
  // Margin features compete with each other: also residualise on the model margin.
  const side = evalSet(SIDE, (r) => r.margin, (r) => r.ctx.read.projection.awayMargin, (r) => r.ats);
  const total = evalSet(TOTAL, (r) => r.total, (r) => r.ctx.read.projection.total, (r) => r.totRes);
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const out = {
    from: FROM,
    to: TO,
    games: rows.length,
    withClose: rows.filter((r) => r.ats !== null).length,
    homeCourt: { games: homeMargins.length, actual: mean(homeMargins), close: homeClose.length ? mean(homeClose) : null },
    // The model's average miss from the home side, true home games vs neutral sites: ~0 when HOME_COURT is right.
    modelMiss: {
      home: mean(rows.filter((r) => !r.ctx.neutral).map((r) => r.ctx.read.projection.awayMargin - r.margin)),
      homeN: rows.filter((r) => !r.ctx.neutral).length,
      neutral: mean(rows.filter((r) => r.ctx.neutral).map((r) => r.ctx.read.projection.awayMargin - r.margin)),
      neutralN: rows.filter((r) => r.ctx.neutral).length,
    },
    side,
    total,
  };
  if (OUT) writeFileSync(OUT, JSON.stringify(out, null, 1));
  // Per-game factor values, for fitting a correction on one season and testing it on another.
  const dumpI = process.argv.indexOf("--dump");
  if (dumpI > 0)
    writeFileSync(
      process.argv[dumpI + 1]!,
      JSON.stringify(
        rows.map((r) => ({
          day: r.ctx.day,
          margin: r.margin,
          total: r.total,
          awaySpread: r.ats === null ? null : r.ats - r.margin,
          closeTotal: r.totRes === null ? null : r.total - r.totRes,
          model: r.ctx.read.projection.awayMargin,
          modelTotal: r.ctx.read.projection.total,
          side: Object.fromEntries(SIDE.map((d) => [d.key, d.f(r.ctx)])),
          tot: Object.fromEntries(TOTAL.map((d) => [d.key, d.f(r.ctx)])),
        }))
      )
    );
  const f = (x: number, d = 3) => (x >= 0 ? " " : "") + x.toFixed(d);
  console.log(`${FROM}..${TO}: ${out.games} games, ${out.withClose} with a close. Home margin ${out.homeCourt.actual.toFixed(2)} (close ${out.homeCourt.close?.toFixed(2)}) over ${out.homeCourt.games}`);
  console.log(`Model miss toward home (projected away margin − actual): home sites ${out.modelMiss.home.toFixed(2)} over ${out.modelMiss.homeN}, neutral ${out.modelMiss.neutral.toFixed(2)} over ${out.modelMiss.neutralN}`);
  for (const [name, set] of [["SIDE", side], ["TOTAL", total]] as const) {
    console.log(`\n${name}  r(result)  t      r(beyond model) t   r(vs close) t      top-fifth ATS`);
    for (const s of set)
      console.log(
        `${s.key.padEnd(11)} ${f(s.predicts.r)}  ${f(s.predicts.t, 1).padStart(6)}  ${f(s.beyondModel.r)}  ${f(s.beyondModel.t, 1).padStart(6)}  ${f(s.vsClose.r)}  ${f(s.vsClose.t, 1).padStart(6)}  ${(100 * s.topFifth.rate).toFixed(1)}% of ${s.topFifth.n} (${s.topFifth.ci ? `${(100 * s.topFifth.ci[0]).toFixed(1)}–${(100 * s.topFifth.ci[1]).toFixed(1)}` : "—"})`
      );
  }
}

main();
