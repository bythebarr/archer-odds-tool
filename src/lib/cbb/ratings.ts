/**
 * The four-factors model's own team ratings, built from ESPN box scores
 * (boxScores.ts) the way KenPom and T-Rank build theirs: possessions from
 * the box, efficiency per 100 possessions, then adjusted for the opponents a
 * team has played and for home court. Division I games only.
 * docs/cbb-four-factors.md. Pure.
 *
 *   Possessions  FGA − OR + TO + 0.475·FTA for each side, averaged between the
 *                two; tempo is that per 40 minutes (overtime is 5 more).
 *   Efficiency   points per 100 possessions. Home court is taken out of each
 *                game first: HOME_COURT/2 points per side, as points per 100
 *                at league tempo, none at a neutral site.
 *   Adjusting    multiplicative, as the projection uses it: a game's adjusted
 *                offense = its efficiency × league average ÷ the opponent's
 *                adjusted defense (and the mirror for defense, and for
 *                tempo); a team's rating is the mean over its games, solved
 *                by damped iteration to a fixed point.
 *   Four factors eFG%, turnover rate (per possession), offensive rebound rate,
 *                free-throw rate (FTA/FGA), on both ends: adjusted additively
 *                (a game's figure minus how far the opponent's other end
 *                sits from average), which is how the model's battles
 *                combine them.
 *   Early season every rating is pulled toward the D1 average by PRIOR_GAMES
 *                games' worth of average play, so a team two games in isn't
 *                rated on two games alone. Set 2026-12-04, before the
 *                backfill was run.
 */
import type { CbbBox, BoxLine } from "./boxScores";
import { HOME_COURT } from "./fourFactors";

/** Shrinkage toward the D1 average, in games. */
export const PRIOR_GAMES = 3;
/** A team needs this many Division I games before the model reads its games. */
export const MIN_GAMES = 3;
/**
 * v5's spread ratings: each team pulled toward its own last season by 3 games' worth (docs/cbb-edge-study.md,
 * "The spread prior inside the ratings"). The total keeps the plain ratings and v4's read-level prior.
 */
export const SPREAD_TEAM_PRIOR = { games: 3, keep: 1 } as const;

export interface TeamRating {
  /** ESPN team id. */
  id: string;
  /** ESPN location ("McNeese") and display name ("McNeese Cowboys"). */
  location: string;
  team: string;
  /** Division I games rated. */
  games: number;
  /** Adjusted offensive / defensive efficiency, points per 100 possessions. */
  adjOe: number;
  adjDe: number;
  /** Adjusted tempo, possessions per 40 minutes. */
  adjT: number;
  /** By adjusted efficiency margin, 1 = best. */
  rank: number;
  /** The four factors, opponent-adjusted percentages (52.1 = 52.1%). Offense, then what the defense allows. */
  efg: number;
  efgD: number;
  tov: number;
  tovD: number;
  orb: number;
  /** The offensive rebound rate the defense allows opponents (lower is better). */
  drb: number;
  ftr: number;
  ftrD: number;
  /** Opponents' 3P% this season, raw (0.33 = 33%): mostly luck, not defense (see docs/cbb-factor-study.md). */
  opp3: number;
  /**
   * v6's 3-point luck (docs/cbb-sos-metrics-study.md): the team's 3P% (per game, averaged) and what its opponents
   * shot (percent, 35.1 = 35.1%), each adjusted additively for the opponents' other end. Hot and cold 3-point runs
   * regress, so the spread fades them (fourFactors.ts THREE_LUCK). Absent on ratings stored before v6, and
   * undefined for a team with no 3-point attempts recorded.
   */
  tp3?: number;
  tp3D?: number;
}

const FACTOR_KEYS = ["efg", "tov", "orb", "ftr"] as const;
type FKey = (typeof FACTOR_KEYS)[number];

/** One team's view of one game. */
interface TeamGame {
  opp: string;
  /** Home-court-neutral offensive and defensive efficiency, and tempo per 40. */
  oe: number;
  de: number;
  tempo: number;
  /** Study weight (1 in the model). */
  w: number;
  /** Raw four factors: own offense, and what the opponent did. */
  off: Record<FKey, number>;
  def: Record<FKey, number>;
}

const possOf = (l: BoxLine) => l.fga - l.orb + l.tov + 0.475 * l.fta;
function factorsOf(own: BoxLine, opp: BoxLine, poss: number): Record<FKey, number> {
  return {
    efg: (100 * (own.fgm + 0.5 * own.tpm)) / own.fga,
    tov: (100 * own.tov) / poss,
    orb: own.orb + opp.drb > 0 ? (100 * own.orb) / (own.orb + opp.drb) : 0,
    ftr: (100 * own.fta) / own.fga,
  };
}

/** Pure: box scores (Division I against Division I) → a rating for every team in them. */
export interface RatingsStudyOptions {
  /** Weight each game by 0.5^(days before the latest game / halfLife). Off (equal weights) in the model. */
  halfLife?: number;
  /** Cap a game's opponent-adjusted efficiency margin at this many points per 100 possessions. Off in the model. */
  marginCap?: number;
  /** Adjust for opponents additively (efficiency − (opponent's rating − average)) instead of multiplicatively. */
  additive?: boolean;
}

export function computeRatings(boxes: CbbBox[], opts: { priorGames?: number; iterations?: number; teamPrior?: { ratings: Map<string, TeamRating>; games: number; keep: number }; study?: RatingsStudyOptions } = {}): TeamRating[] {
  const k = opts.priorGames ?? PRIOR_GAMES;
  const iterations = opts.iterations ?? 100;
  if (!boxes.length) return [];

  // League averages from the raw games.
  let pts = 0;
  let poss = 0;
  let tempoSum = 0;
  const per = boxes.map((b) => {
    const p = (possOf(b.home) + possOf(b.away)) / 2;
    const minutes = 40 + 5 * Math.max(0, b.periods - 2);
    pts += b.home.pts + b.away.pts;
    poss += 2 * p;
    tempoSum += (p * 40) / minutes;
    return { b, p, tempo: (p * 40) / minutes };
  });
  const avgEff = (100 * pts) / poss;
  const avgT = tempoSum / boxes.length;
  const hEff = (HOME_COURT / 2 / avgT) * 100;

  const study = opts.study ?? {};
  const lastDay = boxes.reduce((a, b) => (b.day > a ? b.day : a), "");
  const dayMs = (d: string) => Date.parse(`${d}T12:00:00Z`);
  const weightOf = (b: CbbBox) => (study.halfLife ? 0.5 ** ((dayMs(lastDay) - dayMs(b.day)) / 864e5 / study.halfLife) : 1);
  const games = new Map<string, TeamGame[]>();
  const opp3 = new Map<string, { m: number; a: number }>();
  const meta = new Map<string, { location: string; team: string }>();
  for (const { b, p, tempo } of per) {
    for (const [me, them, side] of [
      [b.home, b.away, "home"],
      [b.away, b.home, "away"],
    ] as const) {
      const oeRaw = (100 * me.pts) / p;
      const deRaw = (100 * them.pts) / p;
      const h = b.neutral ? 0 : side === "home" ? hEff : -hEff;
      meta.set(me.id, { location: me.location, team: me.name });
      const o3 = opp3.get(me.id) ?? opp3.set(me.id, { m: 0, a: 0 }).get(me.id)!;
      o3.m += them.tpm;
      o3.a += them.tpa ?? 0;
      const list = games.get(me.id) ?? games.set(me.id, []).get(me.id)!;
      list.push({ opp: them.id, oe: oeRaw - h, de: deRaw + h, tempo, w: weightOf(b), off: factorsOf(me, them, p), def: factorsOf(them, me, p) });
    }
  }
  const ids = [...games.keys()];
  const lgF = {} as Record<FKey, number>;
  for (const f of FACTOR_KEYS) {
    let s = 0;
    let n = 0;
    for (const id of ids)
      for (const g of games.get(id)!) {
        s += g.off[f];
        n++;
      }
    lgF[f] = s / n;
  }

  // Fixed point.
  type R = { o: number; d: number; t: number; off: Record<FKey, number>; def: Record<FKey, number> };
  let r = new Map<string, R>(ids.map((id) => [id, { o: avgEff, d: avgEff, t: avgT, off: { ...lgF }, def: { ...lgF } }]));
  const shrink = (sum: number, n: number, avg: number) => (sum + k * avg) / (n + k);
  // teamPrior: also pull each team toward its own last-season rating (as a distance from last season's
  // average, × keep), by `games` games' worth, so early opponent adjustments start from a better guess.
  // v5's spread ratings (SPREAD_TEAM_PRIOR); off for the total, where it made the read worse.
  const tp = opts.teamPrior;
  const tpAvg = tp ? (() => {
    const xs = [...tp.ratings.values()];
    const m = (f: (t: TeamRating) => number) => xs.reduce((a, t) => a + f(t), 0) / xs.length;
    return { o: m((t) => t.adjOe), d: m((t) => t.adjDe), t: m((t) => t.adjT), efg: m((t) => t.efg), efgD: m((t) => t.efgD), tov: m((t) => t.tov), tovD: m((t) => t.tovD), orb: m((t) => t.orb), drb: m((t) => t.drb), ftr: m((t) => t.ftr), ftrD: m((t) => t.ftrD) };
  })() : null;
  const FIELD = { off: { efg: "efg", tov: "tov", orb: "orb", ftr: "ftr" }, def: { efg: "efgD", tov: "tovD", orb: "drb", ftr: "ftrD" } } as const;
  const pull = (id: string, sum: number, n: number, avg: number, field: "o" | "d" | "t" | (typeof FIELD)["off" | "def"][FKey]) => {
    const pr = tp?.ratings.get(id);
    if (!tp || !pr || !tpAvg) return shrink(sum, n, avg);
    const val = field === "o" ? pr.adjOe : field === "d" ? pr.adjDe : field === "t" ? pr.adjT : pr[field];
    const target = avg + tp.keep * (val - tpAvg[field]);
    return (sum + k * avg + tp.games * target) / (n + k + tp.games);
  };
  for (let it = 0; it < iterations; it++) {
    const next = new Map<string, R>();
    for (const id of ids) {
      const gs = games.get(id)!;
      let o = 0;
      let d = 0;
      let t = 0;
      const off = { efg: 0, tov: 0, orb: 0, ftr: 0 };
      const def = { efg: 0, tov: 0, orb: 0, ftr: 0 };
      let n = 0;
      for (const g of gs) {
        const opp = r.get(g.opp)!;
        let go = study.additive ? g.oe - (opp.d - avgEff) : (g.oe * avgEff) / opp.d;
        let gd = study.additive ? g.de - (opp.o - avgEff) : (g.de * avgEff) / opp.o;
        if (study.marginCap !== undefined && Math.abs(go - gd) > study.marginCap) {
          const extra = (Math.abs(go - gd) - study.marginCap) / 2;
          const sgn = Math.sign(go - gd);
          go -= sgn * extra;
          gd += sgn * extra;
        }
        o += g.w * go;
        d += g.w * gd;
        t += g.w * ((g.tempo * avgT) / opp.t);
        for (const f of FACTOR_KEYS) {
          off[f] += g.w * (g.off[f] - (opp.def[f] - lgF[f]));
          def[f] += g.w * (g.def[f] - (opp.off[f] - lgF[f]));
        }
        n += g.w;
      }
      // Damped: half the new estimate, half the last. Offense is solved from defenses and defense from
      // offenses, so an undamped step can flip between two answers instead of settling.
      const prev = r.get(id)!;
      const step = (x: number, was: number) => (it === 0 ? x : (x + was) / 2);
      next.set(id, {
        o: step(pull(id, o, n, avgEff, "o"), prev.o),
        d: step(pull(id, d, n, avgEff, "d"), prev.d),
        t: step(pull(id, t, n, avgT, "t"), prev.t),
        off: Object.fromEntries(FACTOR_KEYS.map((f) => [f, step(pull(id, off[f], n, lgF[f], FIELD.off[f]), prev.off[f])])) as Record<FKey, number>,
        def: Object.fromEntries(FACTOR_KEYS.map((f) => [f, step(pull(id, def[f], n, lgF[f], FIELD.def[f]), prev.def[f])])) as Record<FKey, number>,
      });
    }
    // Re-centre so the ratings' averages stay the league's (the iteration can drift).
    const mo = [...next.values()].reduce((a, x) => a + x.o, 0) / ids.length;
    const md = [...next.values()].reduce((a, x) => a + x.d, 0) / ids.length;
    const mt = [...next.values()].reduce((a, x) => a + x.t, 0) / ids.length;
    for (const x of next.values()) {
      x.o *= avgEff / mo;
      x.d *= avgEff / md;
      x.t *= avgT / mt;
    }
    r = next;
  }

  // v6's 3-point luck: per-game 3P%, offense and allowed, adjusted for the opponents' other end (the study's form).
  const p3 = new Map<string, { off: number[]; def: number[]; opps: string[] }>();
  for (const b of boxes)
    for (const [me, them] of [
      [b.home, b.away],
      [b.away, b.home],
    ] as const) {
      const t = p3.get(me.id) ?? p3.set(me.id, { off: [], def: [], opps: [] }).get(me.id)!;
      t.opps.push(them.id);
      if (me.tpa > 0) t.off.push((100 * me.tpm) / me.tpa);
      if (them.tpa > 0) t.def.push((100 * them.tpm) / them.tpa);
    }
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : NaN);
  const allOff = [...p3.values()].flatMap((t) => t.off);
  const lgTp3 = mean(allOff);
  const tp3Of = (id: string, end: "off" | "def"): number | undefined => {
    const t = p3.get(id);
    const raw = t ? mean(t[end]) : NaN;
    if (!Number.isFinite(raw)) return undefined;
    const opp = mean(t!.opps.map((q) => mean(p3.get(q)?.[end === "off" ? "def" : "off"] ?? [])).filter(Number.isFinite));
    return raw - (Number.isFinite(opp) ? opp - lgTp3 : 0);
  };

  // League 3P%, for a team with no recorded attempts (box scores stored before 3PA was kept).
  let m3 = 0;
  let a3 = 0;
  for (const o of opp3.values()) {
    m3 += o.m;
    a3 += o.a;
  }
  const lg3 = a3 > 0 ? m3 / a3 : 0.33;
  const out: TeamRating[] = ids.map((id) => {
    const x = r.get(id)!;
    return {
      id,
      ...meta.get(id)!,
      games: games.get(id)!.length,
      adjOe: x.o,
      adjDe: x.d,
      adjT: x.t,
      rank: 0,
      efg: x.off.efg,
      efgD: x.def.efg,
      tov: x.off.tov,
      tovD: x.def.tov,
      orb: x.off.orb,
      drb: x.def.orb,
      ftr: x.off.ftr,
      ftrD: x.def.ftr,
      opp3: (() => {
        const o = opp3.get(id)!;
        return o.a > 0 ? o.m / o.a : lg3;
      })(),
      tp3: tp3Of(id, "off"),
      tp3D: tp3Of(id, "def"),
    };
  });
  out.sort((a, b) => b.adjOe - b.adjDe - (a.adjOe - a.adjDe));
  out.forEach((t, i) => (t.rank = i + 1));
  return out;
}

const norm = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[&'.]/g, "")
    .replace(/\bstate\b/g, "st")
    .replace(/\bsaint\b/g, "st")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * A board name ("Kansas St Wildcats", from ESPN or the odds feed) → a rated
 * team: the same display name after normalising, else the longest location
 * the name starts with followed by a mascot. Null when none, or when two
 * teams tie.
 */
export function ratingByDisplayName(teams: TeamRating[]): (display: string) => TeamRating | null {
  const byName = new Map<string, TeamRating[]>();
  for (const t of teams) byName.set(norm(t.team), [...(byName.get(norm(t.team)) ?? []), t]);
  const byLoc = [...teams].map((t) => [norm(t.location), t] as const).sort((a, b) => b[0].length - a[0].length);
  return (display) => {
    const d = norm(display);
    const exact = byName.get(d);
    if (exact) return exact.length === 1 ? exact[0]! : null;
    const hits = byLoc.filter(([k]) => d.startsWith(`${k} `));
    if (!hits.length) return null;
    const best = hits.filter(([k]) => k.length === hits[0]![0].length);
    return best.length === 1 ? best[0]![1] : null;
  };
}
