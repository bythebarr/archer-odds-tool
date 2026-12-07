import { describe, expect, it } from "vitest";
import { audit, FIRST_HALF_MARGIN_SHARE, type AuditRow } from "./audit";
import { compositeAuditRows, marketOf } from "./auditRows";
import { fourFactorsH1 } from "./projections";

const row = (o: Partial<AuditRow>): AuditRow => ({ day: "2026-12-06", game: "A @ B", model: "4f", kind: "margin", period: "game", projected: 0, market: 0, actual: 0, ...o });

describe("the self-audit", () => {
  it("measures each line's miss next to the close's, its bias, and how often it landed closer", () => {
    const a = audit([row({ projected: 4, market: 2, actual: 5 }), row({ projected: -6, market: -2, actual: 0 }), row({ projected: 1, market: null, actual: 3 })]);
    const acc = a.accuracy[0]!;
    expect(acc).toMatchObject({ games: 3, closer: 0.5 });
    expect(acc.archrMiss).toBeCloseTo((1 + 6 + 2) / 3);
    expect(acc.marketMiss).toBeCloseTo((3 + 2) / 2); // games with a close only
    expect(acc.bias).toBeCloseTo((1 + 6 + 2) / 3);
  });

  it("splits games by how far ARCHR sat from the close, and scores ARCHR's side of it", () => {
    const a = audit([
      row({ projected: 12, market: 0, actual: 3 }), // 12 off, ARCHR's side (above) won
      row({ projected: -11, market: 0, actual: 4 }), // 11 off, lost
      row({ projected: 1, market: 0, actual: 0 }), // landed on the close: no side
    ]);
    const far = a.gaps.find((g) => g.lo === 10)!;
    expect(far).toMatchObject({ games: 2, sideHits: 1, sideGames: 2 });
    expect(far.archrMiss).toBeCloseTo((9 + 15) / 2);
    expect(a.gaps.find((g) => g.lo === 0)).toMatchObject({ games: 1, sideGames: 0 });
  });

  it("flags an input the misses track, and only with enough games", () => {
    // Misses that follow the input exactly: the model under-weights it by 2 points per unit.
    const rows = Array.from({ length: 300 }, (_, i) => {
      const x = ((i * 37) % 101) / 50 - 1;
      const noise = ((i * 53) % 7) - 3;
      return row({ projected: 0, actual: 2 * x + noise * 0.1, inputs: { "orb battle": x, junk: ((i * 17) % 13) - 6 } });
    });
    const d = audit(rows).drift;
    const orb = d.find((x) => x.input === "orb battle")!;
    expect(orb.flagged).toBe(true);
    expect(orb.slope).toBeCloseTo(2, 0);
    expect(audit(rows.slice(0, 150)).drift.find((x) => x.input === "orb battle")!.flagged).toBe(false); // under 200 games
  });

  it("names the part that pushed a miss furthest the wrong way, for the latest day only", () => {
    const a = audit([
      row({ day: "2026-12-05", projected: 30, actual: 0 }),
      row({ projected: 10, market: 2, actual: -5, parts: { efficiency: 3, "factor matchup": 5 } }),
      row({ game: "C @ D", projected: 1, market: 0, actual: 0 }),
    ]);
    expect(a.latestDay).toBe("2026-12-06");
    expect(a.misses.map((m) => m.game)).toEqual(["A @ B", "C @ D"]);
    expect(a.misses[0]!.culprit).toEqual({ part: "factor matchup", points: 5 });
  });
});

describe("audit rows", () => {
  it("reads the close as a projection, the first half scaled by the D1 share", () => {
    expect(marketOf({ awaySpread: 4, total: 140 }, "margin", "game")).toBe(-4);
    expect(marketOf({ awaySpread: 4, total: 140 }, "margin", "1h")).toBeCloseTo(-4 * FIRST_HALF_MARGIN_SHARE);
    expect(marketOf(null, "total", "game")).toBeNull();
  });

  it("splits a composite line into its season and home/road halves, measured from the close", () => {
    const parts = (season: number, venueAvg: number) => ({ stat: "s", season, venueAvg, venue: "home", composite: (season + venueAvg) / 2 });
    const [r] = compositeAuditRows(
      "2026-12-06",
      "A @ B",
      [{ category: "spread", matchup: -10, awayComposites: [parts(0, -4)], homeComposites: [parts(4, 12)] }],
      { awaySpread: 3, total: null },
      { margin: -2, total: 140, h1Margin: null, h1Total: null }
    );
    // season half: (0 − 4)/2 = −2; split half: (−4 − 12)/2 = −8; the close says −3, half each.
    expect(r!.parts).toEqual({ "season averages": -2 + 1.5, "home/road splits": -8 + 1.5 });
    expect(r!.projected).toBe(-10);
    expect(r!.market).toBe(-3);
  });

  it("takes the first-half line from the full-game projection", () => {
    const h1 = fourFactorsH1({ projection: { possessions: 70, awayPts: 70, homePts: 80, awayMargin: -10, total: 150 } });
    expect(h1.awayMargin).toBeCloseTo(-5.35);
    expect(h1.total).toBeCloseTo(70.2);
  });
});
