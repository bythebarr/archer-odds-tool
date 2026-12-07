/**
 * Frozen reads → audit rows (audit.ts): one row per model, period and kind for
 * each final game, with the parts of the projection measured against the
 * close and the inputs to check for drift. Pure; shared by the live audit
 * (auditBoard.ts) and the season replay (scripts/cbb-audit.ts).
 */
import { FIRST_HALF_MARGIN_SHARE, FIRST_HALF_TOTAL_SHARE, type AuditRow } from "./audit";
import { FACTORS, TOTAL_OPP3_ADJ, type FourFactorsRead } from "./fourFactors";
import type { CbbFrozenRead } from "./daily";

export interface AuditFinal {
  /** Away − home, and the sum, for the game and (when known) the first half. */
  margin: number;
  total: number;
  h1Margin: number | null;
  h1Total: number | null;
}

export interface AuditClose {
  awaySpread: number | null;
  total: number | null;
}

/** The close as a projection: the away margin it implies, and the total; the first half scaled by the D1 share. */
export function marketOf(close: AuditClose | null, kind: "margin" | "total", period: "game" | "1h"): number | null {
  const v = kind === "margin" ? (close?.awaySpread == null ? null : -close.awaySpread) : (close?.total ?? null);
  if (v === null) return null;
  return period === "game" ? v : v * (kind === "margin" ? FIRST_HALF_MARGIN_SHARE : FIRST_HALF_TOTAL_SHARE);
}

/**
 * The four-factors model's rows: full game, and the first half as the
 * full-game projection × the D1 first-half share (the candidate first-half
 * line). Parts are measured from the close, so they add up to how far the
 * line sat from it: efficiency alone, then each correction.
 */
export function fourFactorsAuditRows(day: string, game: string, read: FourFactorsRead, close: AuditClose | null, final: AuditFinal): AuditRow[] {
  const z = (end: "awayOffense" | "homeOffense", f: string) => read.battles.find((b) => b.end === end && b.factor === f)?.z ?? 0;
  const marginInputs: Record<string, number> = Object.fromEntries(FACTORS.map(({ key }) => [`${key} battle`, z("awayOffense", key) - z("homeOffense", key)]));
  marginInputs["home court"] = read.neutral ? 0 : 1;
  marginInputs["rank gap"] = read.ranks.home - read.ranks.away;
  const totalInputs: Record<string, number> = {
    "opponents' 3P% luck": read.adjustments.totalOpp3 / TOTAL_OPP3_ADJ,
    "shooting battles": z("awayOffense", "efg") + z("homeOffense", "efg"),
    tempo: read.projection.possessions,
  };
  const factorPts = FACTORS.reduce((a, { key }) => a + read.adjustments.margin[key], 0);
  const prior = read.adjustments.prior ?? null;
  const scale = read.adjustments.scale ?? 1;
  const rows: AuditRow[] = [];
  for (const period of ["game", "1h"] as const) {
    const ms = period === "game" ? 1 : FIRST_HALF_MARGIN_SHARE;
    const ts = period === "game" ? 1 : FIRST_HALF_TOTAL_SHARE;
    const margin = period === "game" ? final.margin : final.h1Margin;
    const total = period === "game" ? final.total : final.h1Total;
    const mMarket = marketOf(close, "margin", period);
    const tMarket = marketOf(close, "total", period);
    if (margin !== null)
      rows.push({
        day,
        game,
        model: "4f",
        kind: "margin",
        period,
        projected: read.projection.awayMargin * ms,
        market: mMarket,
        actual: margin,
        parts: {
          efficiency: read.adjustments.base.awayMargin * ms - (mMarket ?? 0),
          "factor matchup": factorPts * ms,
          ...(prior ? { "last season": prior.awayMargin * ms } : {}),
          ...(scale !== 1 ? { [read.conference ? "conference scale" : "non-conference scale"]: (scale - 1) * (read.adjustments.base.awayMargin + factorPts + (prior?.awayMargin ?? 0)) * ms } : {}),
        },
        inputs: marginInputs,
      });
    if (total !== null)
      rows.push({
        day,
        game,
        model: "4f",
        kind: "total",
        period,
        projected: read.projection.total * ts,
        market: tMarket,
        actual: total,
        parts: {
          efficiency: read.adjustments.base.total * ts - (tMarket ?? 0),
          "3-point luck": read.adjustments.totalOpp3 * ts,
          "shooting trim": read.adjustments.totalShooting * ts,
          ...(prior ? { "last season": prior.total * ts } : {}),
        },
        inputs: totalInputs,
      });
    // v3's line on the same game, from the read v4 keeps of it: tracked next to v4 (docs/cbb-edge-study.md).
    if (read.v3 && read.version !== "cbb-4f-v3") {
      if (margin !== null) rows.push({ day, game, model: "4f-v3", kind: "margin", period, projected: read.v3.awayMargin * ms, market: mMarket, actual: margin });
      if (total !== null) rows.push({ day, game, model: "4f-v3", kind: "total", period, projected: read.v3.total * ts, market: tMarket, actual: total });
    }
  }
  return rows;
}

const COMPOSITE = { spread: ["margin", "game"], total: ["total", "game"], h1Spread: ["margin", "1h"], h1Total: ["total", "1h"] } as const;

/**
 * The TeamRankings composite's rows (its spread, total and first-half lines).
 * Parts: the season averages' half of the composite and the home/road splits'
 * half, each measured from half the close, so a split that drags the line off
 * shows up as the culprit.
 */
export function compositeAuditRows(day: string, game: string, reads: Pick<CbbFrozenRead, "category" | "matchup" | "awayComposites" | "homeComposites">[], close: AuditClose | null, final: AuditFinal): AuditRow[] {
  const rows: AuditRow[] = [];
  for (const r of reads) {
    const spec = COMPOSITE[r.category as keyof typeof COMPOSITE];
    if (!spec || r.matchup === null || !Number.isFinite(r.matchup)) continue;
    const [kind, period] = spec;
    const actual = kind === "margin" ? (period === "game" ? final.margin : final.h1Margin) : period === "game" ? final.total : final.h1Total;
    if (actual === null) continue;
    const market = marketOf(close, kind, period);
    const a = r.awayComposites;
    const h = r.homeComposites;
    // margin: (away − home) composite; total: (awayFor + homeAllowed)/2 + (homeFor + awayAllowed)/2. Each composite is (season + split)/2.
    const half = (pick: "season" | "venueAvg") =>
      kind === "margin" ? (a[0]![pick] - h[0]![pick]) / 2 : (a[0]![pick] + h[1]![pick] + h[0]![pick] + a[1]![pick]) / 4;
    if (a.length < (kind === "margin" ? 1 : 2) || h.length < (kind === "margin" ? 1 : 2)) continue;
    rows.push({
      day,
      game,
      model: "composite",
      kind,
      period,
      projected: r.matchup,
      market,
      actual,
      parts: { "season averages": half("season") - (market ?? 0) / 2, "home/road splits": half("venueAvg") - (market ?? 0) / 2 },
    });
  }
  return rows;
}
