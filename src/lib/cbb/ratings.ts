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
}

const FACTOR_KEYS = ["efg", "tov", "orb", "ftr"] as const;
type FKey = (typeof FACTOR_KEYS)[number];

/** One team's view of one game. */
interface TeamGame {
  boxId: string;
  opp: string;
  /** Home-court-neutral offensive and defensive efficiency, and tempo per 40. */
  oe: number;
  de: number;
  tempo: number;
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
export function computeRatings(boxes: CbbBox[], opts: { priorGames?: number; iterations?: number; factorVenue?: boolean; teamPrior?: { ratings: Map<string, TeamRating>; games: number; keep: number } } = {}): TeamRating[] {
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
      list.push({ boxId: b.eventId, opp: them.id, oe: oeRaw - h, de: deRaw + h, tempo, off: factorsOf(me, them, p), def: factorsOf(them, me, p) });
    }
  }
  // factorVenue (a study option, off): take home court out of each game's four factors too, half the league's
  // home-minus-away gap per side, none at a neutral site, as efficiency already is.
  if (opts.factorVenue) {
    const gap = {} as Record<FKey, number>;
    const ven = per.filter(({ b }) => !b.neutral);
    for (const f of FACTOR_KEYS) {
      gap[f] = ven.length ? ven.reduce((a, { b, p }) => a + factorsOf(b.home, b.away, p)[f] - factorsOf(b.away, b.home, p)[f], 0) / ven.length : 0;
    }
    for (const { b } of per) {
      if (b.neutral) continue;
      for (const [id, s] of [[b.home.id, 1], [b.away.id, -1]] as const) {
        const g = games.get(id)!.find((x) => x.boxId === b.eventId)!;
        for (const f of FACTOR_KEYS) {
          g.off[f] -= (s * gap[f]) / 2;
          g.def[f] += (s * gap[f]) / 2;
        }
      }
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
  // teamPrior (a study option, off): pull each team toward its own last-season rating (as a distance from
  // last season's average, × keep) instead of toward the D1 average, by `games` games' worth.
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
      for (const g of gs) {
        const opp = r.get(g.opp)!;
        o += (g.oe * avgEff) / opp.d;
        d += (g.de * avgEff) / opp.o;
        t += (g.tempo * avgT) / opp.t;
        for (const f of FACTOR_KEYS) {
          off[f] += g.off[f] - (opp.def[f] - lgF[f]);
          def[f] += g.def[f] - (opp.off[f] - lgF[f]);
        }
      }
      const n = gs.length;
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
