/**
 * The college basketball models' self-audit (docs/cbb-audit.md): after games
 * are graded, how far each ARCHR line missed the final next to how far
 * DraftKings' close missed it, where the misses come from, and whether any
 * category is under- or over-weighted. Pure.
 *
 *   Accuracy     per model and period: mean miss (|actual − projected|), the
 *                close's mean miss, bias (mean actual − projected: + means
 *                the line ran low on the away side / under on totals), and
 *                how often ARCHR landed closer than the close.
 *   Gaps         by how far ARCHR's line sits from the close: who was closer,
 *                and how often ARCHR's side of the close won. This answers
 *                "the line looks far off: is it seeing something, or wrong?"
 *   Drift        each input the model uses (the four-factors battles, 3-point
 *                luck, tempo) against what the model missed, as the factor
 *                study did once: r, and the points per unit a refit would
 *                add. Flagged only when |r| clears 2.5 standard errors on 200+
 *                games, so a short streak doesn't move anything.
 *   Misses       the biggest misses of the latest graded day, each with the
 *                part of the projection that pushed it furthest the wrong way.
 *
 * The first half's market line is the close × FIRST_HALF_MARGIN_SHARE (or
 * FIRST_HALF_TOTAL_SHARE): ESPN carries no first-half prices.
 */

/** Share of the final margin and total scored in the first half, D1 2025-26 (4,738 games; 53.6% / 46.8%). */
export const FIRST_HALF_MARGIN_SHARE = 0.535;
export const FIRST_HALF_TOTAL_SHARE = 0.468;

/** "4f": the four-factors model as frozen (v4 from 2026-12-08); "4f-v3": v3's line kept inside each v4 read; "composite": TeamRankings. */
export type AuditModel = "4f" | "4f-v3" | "composite";

export interface AuditRow {
  day: string;
  game: string;
  model: AuditModel;
  kind: "margin" | "total";
  period: "game" | "1h";
  /** ARCHR's projected away margin, or total. */
  projected: number;
  /** The close, on the same scale (−away spread, or the total; first half scaled by the share); null without one. */
  market: number | null;
  actual: number;
  /** The projection's parts, in points (four-factors: efficiency, factor matchup, 3-point luck). */
  parts?: Record<string, number>;
  /** Inputs to check for drift (battle z's, opponents' 3P%, tempo). */
  inputs?: Record<string, number>;
}

export interface Accuracy {
  model: AuditModel;
  kind: "margin" | "total";
  period: "game" | "1h";
  games: number;
  /** Mean absolute miss of ARCHR's line and of the close (games with a close). */
  archrMiss: number;
  marketMiss: number | null;
  /** Mean (actual − projected). */
  bias: number;
  /** Share of games (with a close, not tied) where ARCHR's line landed closer. */
  closer: number | null;
}

export interface GapBand {
  model: AuditModel;
  kind: "margin" | "total";
  period: "game" | "1h";
  lo: number;
  hi: number;
  games: number;
  archrMiss: number;
  marketMiss: number;
  /** ARCHR's side of the close: how often the result landed on it (pushes out). */
  sideHits: number;
  sideGames: number;
}

export interface Drift {
  model: AuditModel;
  kind: "margin" | "total";
  period: "game" | "1h";
  input: string;
  games: number;
  /** Correlation with the miss (actual − projected). */
  r: number;
  /** Points of miss per unit of the input: what a refit would add. */
  slope: number;
  flagged: boolean;
}

export interface Miss {
  day: string;
  game: string;
  model: AuditModel;
  kind: "margin" | "total";
  period: "game" | "1h";
  projected: number;
  market: number | null;
  actual: number;
  /** The part that pushed the projection furthest the wrong way, and by how much. */
  culprit: { part: string; points: number } | null;
}

export interface Audit {
  accuracy: Accuracy[];
  gaps: GapBand[];
  drift: Drift[];
  misses: Miss[];
  /** The latest day the misses come from. */
  latestDay: string | null;
}

export const GAP_CUTS = { margin: [0, 3, 6, 10, Infinity], total: [0, 4, 8, 12, Infinity] } as const;
export const DRIFT_MIN_GAMES = 200;
export const DRIFT_Z = 2.5;

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const groupKey = (r: Pick<AuditRow, "model" | "kind" | "period">) => `${r.model}|${r.kind}|${r.period}`;

function groups(rows: AuditRow[]): AuditRow[][] {
  const m = new Map<string, AuditRow[]>();
  for (const r of rows) (m.get(groupKey(r)) ?? m.set(groupKey(r), []).get(groupKey(r))!).push(r);
  return [...m.values()];
}

function correlation(xs: number[], ys: number[]): { r: number; slope: number } | null {
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < xs.length; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
    syy += (ys[i]! - my) ** 2;
  }
  if (!sxx || !syy) return null;
  return { r: sxy / Math.sqrt(sxx * syy), slope: sxy / sxx };
}

export function audit(rows: AuditRow[], opts: { missesPerModel?: number } = {}): Audit {
  const accuracy: Accuracy[] = [];
  const gaps: GapBand[] = [];
  const drift: Drift[] = [];
  for (const g of groups(rows)) {
    const { model, kind, period } = g[0]!;
    const withMarket = g.filter((r) => r.market !== null);
    const decided = withMarket.filter((r) => Math.abs(r.actual - r.projected) !== Math.abs(r.actual - r.market!));
    accuracy.push({
      model,
      kind,
      period,
      games: g.length,
      archrMiss: mean(g.map((r) => Math.abs(r.actual - r.projected))),
      marketMiss: withMarket.length ? mean(withMarket.map((r) => Math.abs(r.actual - r.market!))) : null,
      bias: mean(g.map((r) => r.actual - r.projected)),
      closer: decided.length ? decided.filter((r) => Math.abs(r.actual - r.projected) < Math.abs(r.actual - r.market!)).length / decided.length : null,
    });

    const cuts = GAP_CUTS[kind];
    for (let i = 0; i < cuts.length - 1; i++) {
      const band = withMarket.filter((r) => Math.abs(r.projected - r.market!) >= cuts[i]! && Math.abs(r.projected - r.market!) < cuts[i + 1]!);
      if (!band.length) continue;
      // ARCHR's side of the close: above it (away / over) or below it; a result exactly on the close is a push.
      const sided = band.filter((r) => r.projected !== r.market && r.actual !== r.market);
      gaps.push({
        model,
        kind,
        period,
        lo: cuts[i]!,
        hi: cuts[i + 1]!,
        games: band.length,
        archrMiss: mean(band.map((r) => Math.abs(r.actual - r.projected))),
        marketMiss: mean(band.map((r) => Math.abs(r.actual - r.market!))),
        sideHits: sided.filter((r) => r.projected > r.market! === r.actual > r.market!).length,
        sideGames: sided.length,
      });
    }

    const inputs = [...new Set(g.flatMap((r) => Object.keys(r.inputs ?? {})))];
    for (const input of inputs) {
      const have = g.filter((r) => r.inputs?.[input] !== undefined && Number.isFinite(r.inputs[input]));
      if (have.length < 30) continue;
      const c = correlation(
        have.map((r) => r.inputs![input]!),
        have.map((r) => r.actual - r.projected)
      );
      if (!c) continue;
      // Under no relationship, r's standard error is about 1/√n.
      const flagged = have.length >= DRIFT_MIN_GAMES && Math.abs(c.r) * Math.sqrt(have.length) >= DRIFT_Z;
      drift.push({ model, kind, period, input, games: have.length, r: c.r, slope: c.slope, flagged });
    }
  }

  const latestDay = rows.length ? rows.reduce((a, r) => (r.day > a ? r.day : a), rows[0]!.day) : null;
  const n = opts.missesPerModel ?? 5;
  const misses: Miss[] = [];
  for (const g of groups(rows.filter((r) => r.day === latestDay))) {
    const worst = [...g].sort((a, b) => Math.abs(b.actual - b.projected) - Math.abs(a.actual - a.projected)).slice(0, n);
    for (const r of worst) {
      const err = r.projected - r.actual; // + : the line ran too high (away side / over)
      // The part that pushed the projection furthest in the direction of the error.
      const parts = Object.entries(r.parts ?? {}).filter(([, v]) => Math.sign(v) === Math.sign(err) && v !== 0);
      const top = parts.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0];
      misses.push({ day: r.day, game: r.game, model: r.model, kind: r.kind, period: r.period, projected: r.projected, market: r.market, actual: r.actual, culprit: top ? { part: top[0], points: top[1] } : null });
    }
  }
  return { accuracy, gaps, drift, misses, latestDay };
}
