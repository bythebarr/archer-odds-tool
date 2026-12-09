/**
 * The possession-based model with Dean Oliver's four factors
 * (docs/cbb-four-factors.md). Pure.
 *
 * Score. Possessions = away tempo × home tempo ÷ the D1 average tempo. Each
 * side's points per 100 = its adjusted offense × the other's adjusted defense
 * ÷ the D1 average efficiency (the ratings are already opponent-adjusted:
 * ratings.ts builds them from ESPN box scores). Home court is worth HOME_COURT points, split across the two
 * sides, none at a neutral site. That gives a projected score, margin and total.
 *
 * Battles. Each factor is fought at both ends of the floor: the away offense
 * against the home defense, and the home offense against the away defense.
 * The expected rate in that meeting is offense + defense allowed − D1
 * average; in units of the D1 spread (z), the offense wins the battle when
 * it beats the average, the defense when it holds it under. Four factors ×
 * two ends = eight battles; a team's count is the battles it wins on either
 * end. Oliver's weights (eFG 40%, turnovers 25%, offensive rebounding 20%,
 * free throws 15%) turn the eight into one factor edge.
 *
 * Lean and confidence. The lean is the projected margin against the spread
 * (and the projected total against the total). Confidence asks whether the
 * four factors back it up: does the lean side win most of the eight battles,
 * and does the weighted factor edge point its way? The model also flags the
 * game where the market's favorite does not win the matchup on the factors.
 */
import type { TeamRating } from "./ratings";

/** Home-court advantage in points (the long-run Division I figure, about 3). A model constant, not fitted here. */
export const HOME_COURT = 3;
/** Oliver's weights. */
export const FACTOR_WEIGHTS = { efg: 0.4, tov: 0.25, orb: 0.2, ftr: 0.15 } as const;
export type Factor = keyof typeof FACTOR_WEIGHTS;
export const FACTORS: { key: Factor; label: string }[] = [
  { key: "efg", label: "Shooting (eFG%)" },
  { key: "tov", label: "Turnovers (TO%)" },
  { key: "orb", label: "Offensive rebounding (OR%)" },
  { key: "ftr", label: "Free throws (FT rate)" },
];
/**
 * Corrections fitted on the 2025-26 season (5,113 games) and checked on
 * 2026-27 games the fit never saw (docs/cbb-factor-study.md). Each is in
 * points.
 *
 * Margin: per D1 spread of each battle (away offense's edge − home
 * offense's). Efficiency already counts shooting, so the shooting battle is
 * trimmed; offensive rebounding, turnovers and free throws decide more than
 * efficiency alone shows. Out of sample: the margin miss fell 10.39 → 10.20.
 *
 * Total: opponents' 3P% is mostly luck (KenPom's finding, and this data's),
 * so a matchup of two defenses whose opponents have shot cold scores more
 * than their efficiency says; the combined shooting battles are trimmed the
 * same way as above. Out of sample: the total miss fell 13.58 → 13.32.
 */
export const MARGIN_ADJ: Record<Factor, number> = { efg: -0.431, tov: 0.35, orb: 0.768, ftr: 0.257 };
export const TOTAL_OPP3_ADJ = -23.44;
export const TOTAL_EFG_ADJ = -1.148;

/**
 * v4 (docs/cbb-edge-study.md): what the close knew that v3 didn't.
 *
 * Prior: v3's ratings start from nothing each season, and the gap between the
 * close and v3 tracks last season's ratings (r 0.5-0.6). Early on, the
 * projection is pulled toward the same matchup read from last season's
 * final ratings, by K/(K + n) where n is the fewer games either team has
 * played: K 3 on the margin (43% of the way at 4 games, 23% at 10); on the
 * total, K 6 times 40% of the difference. Fitted on 2025-26 and checked on
 * 2026-27, and the reverse; both fits picked the same K. Weighting last
 * season's ratings by the minutes that returned made it worse (transfers
 * carry most of last season's minutes to other teams).
 *
 * Scale: in all three seasons replayed, non-conference margins ran 13-16%
 * bigger than projected (buy games) and conference margins 5-13% smaller.
 * Fitted on 2025-26 after the prior: ×1.18 and ×0.91.
 */
export const PRIOR_K = { margin: 3, total: 6 } as const;
export const PRIOR_TOTAL_SHARE = 0.4;
export const MARGIN_SCALE = { conference: 0.91, nonConference: 1.18 } as const;
/**
 * v5 (2026-12-08): the non-conference ×1.18 applies only when the unscaled projection is a blowout, 10+ points.
 * It was fit on buy games; in closer non-conference games it made the read worse in both seasons, against the
 * final and the close (docs/cbb-edge-study.md, "The non-conference scale, blowouts only").
 */
export const NON_CONFERENCE_MIN = 10;
/**
 * v6 (2026-12-09): 3-point luck on the spread. Points added to the away margin per point of the 3P% edge:
 * (away 3P% + what home's opponents shoot) − (home 3P% + what away's opponents shoot), from the spread ratings
 * (ratings.ts tp3, tp3D). A team that has shot hot from three, or whose opponents have shot cold, is over-rated by
 * the open and by v5; the runs regress (KenPom found the same). Fit on 2025-26 and 2026-27; each season's fit,
 * scored on the other, added plays 4+ off the open at a higher rate (docs/cbb-sos-metrics-study.md). Spread only:
 * on the total it added nothing.
 */
export const THREE_LUCK = -0.073;

/** What v4 adds to a read beyond the two teams' ratings. */
export interface FourFactorsContext {
  /** Last season's final ratings for both teams, and that season's league (prior.ts). */
  prior?: { away: TeamRating; home: TeamRating; lg: League } | null;
  /** A conference game, from ESPN's scoreboard; unknown leaves the margin unscaled. */
  conference?: boolean | null;
  /**
   * v5: both teams' spread ratings (ratings.ts SPREAD_TEAM_PRIOR: pulled toward their own last season inside
   * the ratings) and their league. When given, the margin, the battles and the factor corrections come from
   * these, and last season isn't blended into the margin again; the total is unchanged.
   */
  spread?: { away: TeamRating; home: TeamRating; lg: League } | null;
}

/** A side lean is called at this many points off the spread, a total at this many off the total — set 2026-12-04, before any result. */
export const SPREAD_CALL = 4;
export const TOTAL_CALL = 6;

export interface League {
  eff: number;
  tempo: number;
  /** Mean opponents' 3P%. */
  opp3: number;
  mean: Record<Factor, number>;
  sd: Record<Factor, number>;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sd = (xs: number[]) => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, xs.length - 1));
};

/** Division I averages and spreads, from the whole ratings table. */
export function leagueOf(teams: TeamRating[]): League {
  const col = (f: (t: TeamRating) => number) => teams.map(f);
  return {
    eff: mean(col((t) => t.adjOe)),
    tempo: mean(col((t) => t.adjT)),
    opp3: mean(col((t) => t.opp3)),
    mean: { efg: mean(col((t) => t.efg)), tov: mean(col((t) => t.tov)), orb: mean(col((t) => t.orb)), ftr: mean(col((t) => t.ftr)) },
    sd: { efg: sd(col((t) => t.efg)), tov: sd(col((t) => t.tov)), orb: sd(col((t) => t.orb)), ftr: sd(col((t) => t.ftr)) },
  };
}

/** What a team's offense does, and what its defense lets an opponent do, per factor. */
function offense(t: TeamRating): Record<Factor, number> {
  return { efg: t.efg, tov: t.tov, orb: t.orb, ftr: t.ftr };
}
function defenseAllows(t: TeamRating): Record<Factor, number> {
  // drb is the offensive rebound rate the defense allows (lower is better).
  return { efg: t.efgD, tov: t.tovD, orb: t.drb, ftr: t.ftrD };
}

export interface Battle {
  factor: Factor;
  /** Which end: the away team's offense, or the home team's. */
  end: "awayOffense" | "homeOffense";
  offense: number;
  defenseAllows: number;
  /** The expected rate in this meeting. */
  expected: number;
  /** Offense's edge in D1 spreads: positive, the offense wins this battle; negative, the defense does. */
  z: number;
  winner: "away" | "home";
}

export interface FourFactorsRead {
  version: string;
  away: string;
  home: string;
  awayTeam: string;
  homeTeam: string;
  neutral: boolean;
  ranks: { away: number; home: number };
  efficiency: { away: { adjOe: number; adjDe: number; adjT: number }; home: { adjOe: number; adjDe: number; adjT: number } };
  /** v3's projection: this season's ratings and the fitted corrections, before the prior and the scale. Absent on reads frozen before v4. */
  v3?: { awayMargin: number; total: number };
  /** A conference game, when known (v4). */
  conference?: boolean | null;
  /** The projection after the fitted corrections, the prior and the scale; `adjustments.base` is efficiency alone. */
  projection: { possessions: number; awayPts: number; homePts: number; awayMargin: number; total: number };
  adjustments: {
    base: { awayMargin: number; total: number };
    /** Points added to the away margin, by factor. */
    margin: Record<Factor, number>;
    /** Points added to the total: opponents' 3-point luck, and the shooting trim. */
    totalOpp3: number;
    totalShooting: number;
    /** v4: points the prior moved the margin and total (before the scale), and its weight on the margin. Null without a prior. */
    prior?: { awayMargin: number; total: number; weight: number; games: number; read: { awayMargin: number; total: number } } | null;
    /** v5: the spread ratings' efficiency and ranks, which the margin was built from (the total uses `efficiency`). */
    spread?: { efficiency: FourFactorsRead["efficiency"]; ranks: FourFactorsRead["ranks"] };
    /** v4: the margin's scale (conference / non-conference), 1 when unknown. */
    scale?: number;
    /** v6: points the 3-point luck correction moved the margin (after the scale), and the 3P% edge it read. */
    threeLuck?: { awayMargin: number; edge: number } | null;
  };
  battles: Battle[];
  wins: { away: number; home: number };
  /** Oliver-weighted factor edge, positive favors away (in D1 spreads). */
  factorEdge: number;
  lines: { awaySpread: number | null; total: number | null };
  spread: { edge: number | null; lean: "away" | "home" | null; confidence: Confidence | null; surfaced: boolean };
  total: { edge: number | null; lean: "over" | "under" | null; surfaced: boolean };
  /** The market's favorite (the model's, with no line) and how it fares on the factors. */
  favorite: { side: "away" | "home"; by: "market" | "model"; wins: number; losesFactors: boolean } | null;
  notes: string[];
}

export type Confidence = "high" | "medium" | "low";

/** v6: 3-point luck on the spread. v5: the spread's early prior moves inside the ratings (each team pulled toward its own last season); the total keeps v4's. v4: last season's ratings as an early prior, and the conference / non-conference scale. v3: fitted factor and 3-point-luck corrections. v2: ratings built from ESPN box scores (v1 read T-Rank's). */
export const FOUR_FACTORS_VERSION = "cbb-4f-v6";
/** Versions whose frozen reads the plays and their record use (v5 and v6 changed the spread only). */
export const PLAY_VERSIONS: readonly string[] = ["cbb-4f-v4", "cbb-4f-v5", "cbb-4f-v6"];

/** Pure: the full read for one game. */
export function fourFactorsRead(
  g: { away: string; home: string; neutral: boolean },
  away: TeamRating,
  home: TeamRating,
  lg: League,
  lines: { awaySpread: number | null; total: number | null },
  ctx: FourFactorsContext = {}
): FourFactorsRead {
  // Score, from efficiency alone (corrected below, once the battles are known).
  const possessions = (away.adjT * home.adjT) / lg.tempo;
  const hca = g.neutral ? 0 : HOME_COURT / 2;
  const baseAway = ((away.adjOe * home.adjDe) / lg.eff) * (possessions / 100) - hca;
  const baseHome = ((home.adjOe * away.adjDe) / lg.eff) * (possessions / 100) + hca;

  // Battles.
  let battles: Battle[] = [];
  for (const [end, off, def] of [
    ["awayOffense", away, home],
    ["homeOffense", home, away],
  ] as const) {
    const o = offense(off);
    const d = defenseAllows(def);
    for (const { key } of FACTORS) {
      const expected = o[key] + d[key] - lg.mean[key];
      // Turnovers: fewer is better for the offense.
      const z = ((key === "tov" ? -1 : 1) * (expected - lg.mean[key])) / lg.sd[key];
      const offenseSide = end === "awayOffense" ? "away" : "home";
      const defenseSide = offenseSide === "away" ? "home" : "away";
      battles.push({ factor: key, end, offense: o[key], defenseAllows: d[key], expected, z, winner: z > 0 ? offenseSide : defenseSide });
    }
  }
  let wins = { away: battles.filter((b) => b.winner === "away").length, home: battles.filter((b) => b.winner === "home").length };
  const zOf = (end: Battle["end"], f: Factor) => battles.find((b) => b.end === end && b.factor === f)!.z;
  let factorEdge = FACTORS.reduce((a, { key }) => a + FACTOR_WEIGHTS[key] * (zOf("awayOffense", key) - zOf("homeOffense", key)), 0);

  // The fitted corrections (MARGIN_ADJ, TOTAL_*), split evenly between the two sides' points.
  let marginAdj = Object.fromEntries(FACTORS.map(({ key }) => [key, MARGIN_ADJ[key] * (zOf("awayOffense", key) - zOf("homeOffense", key))])) as Record<Factor, number>;
  let dMargin = FACTORS.reduce((a, { key }) => a + marginAdj[key], 0);
  const totalOpp3 = TOTAL_OPP3_ADJ * (away.opp3 + home.opp3 - 2 * lg.opp3);
  const totalShooting = TOTAL_EFG_ADJ * (zOf("awayOffense", "efg") + zOf("homeOffense", "efg"));
  const dTotal = totalOpp3 + totalShooting;
  const v3 = { awayMargin: baseAway - baseHome + dMargin, total: baseAway + baseHome + dTotal };
  let baseMargin = baseAway - baseHome;

  // v5: the margin from the spread ratings (the total above stays on these ratings).
  const sp = ctx.spread ? fourFactorsRead(g, ctx.spread.away, ctx.spread.home, ctx.spread.lg, { awaySpread: null, total: null }) : null;
  if (sp) {
    battles = sp.battles;
    wins = sp.wins;
    factorEdge = sp.factorEdge;
    marginAdj = sp.adjustments.margin;
    dMargin = FACTORS.reduce((a, { key }) => a + marginAdj[key], 0);
    baseMargin = sp.adjustments.base.awayMargin;
    v3.awayMargin = sp.projection.awayMargin;
  }

  // v4: the prior (last season's read, fading with games played), then the conference / non-conference scale.
  const n = Math.min(away.games, home.games);
  const pr = ctx.prior ? fourFactorsRead(g, ctx.prior.away, ctx.prior.home, ctx.prior.lg, { awaySpread: null, total: null }).projection : null;
  // With spread ratings, last season is already inside them: no second blend on the margin.
  const weight = pr && !sp ? PRIOR_K.margin / (PRIOR_K.margin + n) : 0;
  const prior = pr
    ? { awayMargin: weight * (pr.awayMargin - v3.awayMargin), total: (PRIOR_K.total / (PRIOR_K.total + n)) * PRIOR_TOTAL_SHARE * (pr.total - v3.total), weight, games: n, read: { awayMargin: pr.awayMargin, total: pr.total } }
    : null;
  const unscaled = v3.awayMargin + (prior?.awayMargin ?? 0);
  const scale = ctx.conference == null ? 1 : ctx.conference ? MARGIN_SCALE.conference : Math.abs(unscaled) >= NON_CONFERENCE_MIN ? MARGIN_SCALE.nonConference : 1;
  // v6: 3-point luck, from the spread ratings, after the scale (as fit).
  const sa = ctx.spread?.away;
  const sh = ctx.spread?.home;
  const luckEdge = sa?.tp3 !== undefined && sa.tp3D !== undefined && sh?.tp3 !== undefined && sh.tp3D !== undefined ? sa.tp3 + sh.tp3D - (sh.tp3 + sa.tp3D) : null;
  const threeLuck = luckEdge === null ? null : { awayMargin: THREE_LUCK * luckEdge, edge: luckEdge };
  const awayMargin = unscaled * scale + (threeLuck?.awayMargin ?? 0);
  const total = v3.total + (prior?.total ?? 0);
  const awayPts = (total + awayMargin) / 2;
  const homePts = (total - awayMargin) / 2;

  // Lean and confidence. A weighted factor edge under MEANINGFUL is a wash, not a direction.
  const MEANINGFUL = 0.25;
  const spreadEdge = lines.awaySpread === null ? null : awayMargin + lines.awaySpread;
  const spreadLean = spreadEdge === null || spreadEdge === 0 ? null : spreadEdge > 0 ? "away" : "home";
  let confidence: Confidence | null = null;
  if (spreadLean) {
    const w = wins[spreadLean];
    const backs = spreadLean === "away" ? factorEdge > 0 : factorEdge < 0;
    // High needs the weighted edge clearly the lean's way, not just a tilt.
    confidence = w >= 6 && backs && Math.abs(factorEdge) >= MEANINGFUL ? "high" : w >= 4 && backs ? "medium" : "low";
  }
  const totalEdge = lines.total === null ? null : total - lines.total;
  const totalLean = totalEdge === null || totalEdge === 0 ? null : totalEdge > 0 ? "over" : "under";

  const favSide: "away" | "home" | null = lines.awaySpread !== null && lines.awaySpread !== 0 ? (lines.awaySpread < 0 ? "away" : "home") : awayMargin !== 0 ? (awayMargin > 0 ? "away" : "home") : null;
  const against = (side: "away" | "home") => (side === "away" ? factorEdge <= -MEANINGFUL : factorEdge >= MEANINGFUL);
  const favorite = favSide
    ? {
        side: favSide,
        by: (lines.awaySpread !== null && lines.awaySpread !== 0 ? "market" : "model") as "market" | "model",
        wins: wins[favSide],
        // Loses the matchup on the factors: three or fewer of the eight, or an even split with the weighted edge clearly the other way.
        losesFactors: wins[favSide] <= 3 || (wins[favSide] === 4 && against(favSide)),
      }
    : null;

  const notes: string[] = [];
  const name = (s: "away" | "home") => (s === "away" ? g.away : g.home);
  if (favorite?.losesFactors)
    notes.push(`${name(favorite.side)} ${favorite.by === "market" ? "is the market favorite" : "projects to win"} but wins only ${favorite.wins} of 8 four-factor battles${against(favorite.side) ? ", and the weighted factor edge goes the other way" : ""}.`);
  if (spreadLean && confidence === "low" && spreadEdge !== null && Math.abs(spreadEdge) >= SPREAD_CALL / 2) notes.push(`The efficiency projection leans ${name(spreadLean)}, but the four factors don't back it: treat the lean with caution.`);

  return {
    version: FOUR_FACTORS_VERSION,
    away: g.away,
    home: g.home,
    awayTeam: away.team,
    homeTeam: home.team,
    neutral: g.neutral,
    ranks: { away: away.rank, home: home.rank },
    efficiency: { away: { adjOe: away.adjOe, adjDe: away.adjDe, adjT: away.adjT }, home: { adjOe: home.adjOe, adjDe: home.adjDe, adjT: home.adjT } },
    v3,
    conference: ctx.conference ?? null,
    projection: { possessions, awayPts, homePts, awayMargin, total },
    adjustments: { base: { awayMargin: baseMargin, total: baseAway + baseHome }, margin: marginAdj, totalOpp3, totalShooting, prior, scale, ...(sp ? { threeLuck } : {}), ...(sp ? { spread: { efficiency: sp.efficiency, ranks: sp.ranks } } : {}) },
    battles,
    wins,
    factorEdge,
    lines,
    spread: { edge: spreadEdge, lean: spreadLean, confidence, surfaced: spreadEdge !== null && Math.abs(spreadEdge) >= SPREAD_CALL && confidence !== "low" },
    total: { edge: totalEdge, lean: totalLean, surfaced: totalEdge !== null && Math.abs(totalEdge) >= TOTAL_CALL },
    favorite,
    notes,
  };
}
