import { describe, expect, it } from "vitest";
import type { TeamRating } from "./ratings";
import { fourFactorsRead, type League } from "./fourFactors";
import { spreadLean, totalLean } from "./leans";
import { cbbH1Plays, gradeH1Plays, h1ConfidenceFor, h1Edges, h1Lean, h1TierFor, H1_CONFIDENCE } from "./h1";
import type { PlayGame } from "./plays";

const team = (team: string, o: Partial<TeamRating> = {}): TeamRating => ({
  id: team, location: team, team, games: 8, rank: 100, adjOe: 105, adjDe: 105, adjT: 68,
  efg: 50, efgD: 50, tov: 18, tovD: 18, orb: 30, drb: 30, ftr: 35, ftrD: 35, opp3: 0.33, ...o,
});
const LG: League = { eff: 105, tempo: 68, opp3: 0.33, mean: { efg: 50, tov: 18, orb: 30, ftr: 35 }, sd: { efg: 3, tov: 2, orb: 4, ftr: 6 } };

/** A home favorite that beats its line, with a prior and the non-conference scale, so every part shows up. */
function game(o: { neutral?: boolean; awaySpread?: number; total?: number } = {}): PlayGame {
  const neutral = o.neutral ?? false;
  const g = { away: "Away U", home: "Home U", neutral };
  const away = team("A", { adjOe: 102, adjDe: 108, tov: 21, orb: 26, rank: 200 });
  const home = team("H", { adjOe: 115, adjDe: 96, efg: 54, orb: 34, ftr: 38, rank: 10 });
  const read = fourFactorsRead(g, away, home, LG, { awaySpread: o.awaySpread ?? 9.5, total: o.total ?? 140 }, {
    prior: { away: team("A", { adjOe: 100, adjDe: 110 }), home: team("H", { adjOe: 118, adjDe: 95 }), lg: LG },
    conference: false,
  });
  return { eventId: "espn:1", startsAt: "2026-12-08T23:30:00Z", away: "Away U", home: "Home U", neutral, read, line: { awaySpread: o.awaySpread ?? 9.5, total: o.total ?? 140 }, open: { awaySpread: 8.5, total: 141 } };
}
const sum = (l: NonNullable<ReturnType<typeof spreadLean>>) => [...l.for, ...l.against].reduce((a, r) => a + (r.points ?? 0), 0);


const lean = (g: PlayGame) => ({ spread: spreadLean(g), total: totalLean(g) });

describe("first-half leans (proxy)", () => {
  it("scales the full-game lean by the first-half share, parts still adding up to the gap", () => {
    const g = game();
    const full = spreadLean(g)!;
    const h = h1Lean(full, g)!;
    expect(h.side).toBe(full.side);
    expect(h.line).toBeCloseTo(-5.1, 5); // −9.5 × 0.535 = −5.08
    expect(h.gap).toBeCloseTo(full.gap * 0.535);
    expect(sum(h)).toBeCloseTo(h.gap, 0);
    expect(h.against.some((r) => r.text.startsWith("The proxy line: the full-game line × 53.5%, −5.1"))).toBe(true);
    expect(h.notes[0]).toMatch(/proxy/);
    expect(h.tier).toBeNull();
    const t = h1Lean(totalLean(game({ total: 120 })), g)!;
    expect(t.line).toBeCloseTo(56.2, 5); // 120 × 0.468
    expect(h1Lean(null, g)).toBeNull();
  });

  it("scores confidence from the first-half bins, keyed on the full-game distance", () => {
    expect(h1ConfidenceFor("spread", 7, true)).toMatchObject({ w: 16, l: 12, label: "Small sample" });
    expect(h1ConfidenceFor("spread", 7, false)).toMatchObject({ w: 78, l: 55, label: "Solid" });
    expect(h1ConfidenceFor("spread", 3, false)).toMatchObject({ w: 1040, l: 906, label: "Lean" });
    expect(h1ConfidenceFor("total", 6.5, false)).toMatchObject({ w: 153, l: 105, label: "Solid" });
    expect(h1ConfidenceFor("total", 1, false)!.label).toBe("Coin flip");
    for (const kind of ["spread", "total"] as const)
      for (const neutral of [true, false]) for (const gap of [0, 1.5, 3, 5, 9]) expect(H1_CONFIDENCE.some((b) => b.kind === kind && gap >= b.min && gap < b.max && (b.neutral === null || b.neutral === neutral))).toBe(true);
  });

  it("gives first-half tiers to spreads and totals 6+ off, neutral sites first", () => {
    expect(h1TierFor("spread", 6, true)?.key).toBe("h1neutral6");
    expect(h1TierFor("spread", 10, false)?.key).toBe("h1spread6");
    expect(h1TierFor("spread", 5.9, false)).toBeNull();
    expect(h1TierFor("spread", 5.9, true)).toBeNull();
    expect(h1TierFor("total", 6, false)?.key).toBe("h1total6");
    expect(h1TierFor("total", 5, false)).toBeNull();
  });

  it("lists the slate's first-half plays and grades them on the first-half score", () => {
    const g = game({ total: 120 }); // the total sits well off v4, and so does the spread (not at a neutral site)
    const plays = cbbH1Plays([g], lean);
    expect(plays.map((p) => p.tier.key)).toEqual(["h1spread6", "h1total6"]);
    const p = plays.find((x) => x.tier.key === "h1total6")!;
    expect(p.side).toBe("over");
    expect(p.line).toBeCloseTo(56.2, 5);
    const rec = (h1Total: number, close: number | null) =>
      gradeH1Plays([{ game: g, close: { awaySpread: 9.5, total: close }, h1: { margin: 0, total: h1Total } }], lean).find((r) => r.key === "h1total6")!;
    expect(rec(60, 125)).toMatchObject({ posted: { w: 1, l: 0 }, close: { w: 1, l: 0 } }); // 60 > 56.2 and > 58.5
    expect(rec(57, 125)).toMatchObject({ posted: { w: 1, l: 0 }, close: { w: 0, l: 1 } });
    expect(rec(50, null)).toMatchObject({ posted: { w: 0, l: 1 }, close: { w: 0, l: 0 } });
  });

  it("gives the 1st-half board the same leans and plays as Best plays", () => {
    const g = game({ total: 120 });
    const e = h1Edges(g, lean);
    const plays = cbbH1Plays([g], lean);
    for (const h of [e.spread!, e.total!]) {
      const p = plays.find((x) => x.tier.kind === h.kind)!;
      expect(h.h1Tier?.key).toBe(p.tier.key);
      expect({ side: h.side, line: h.line, model: h.model, gap: h.gap }).toEqual({ side: p.side, line: p.line, model: p.model, gap: p.gap });
    }
    // Our number beats the proxy on the lean side: more points taken, or a total past the proxy.
    expect(e.total!.side).toBe("over");
    expect(e.total!.model).toBeGreaterThan(e.total!.line);
    // No line on offer: no lean.
    expect(h1Edges({ ...g, line: { awaySpread: null, total: null } }, lean)).toEqual({ spread: null, total: null });
  });
});
