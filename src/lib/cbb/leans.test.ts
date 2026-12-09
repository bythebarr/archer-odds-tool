import { describe, expect, it } from "vitest";
import type { TeamRating } from "./ratings";
import { fourFactorsRead, type League } from "./fourFactors";
import { CONFIDENCE, MIN_CONFIDENCE_SAMPLE, confidenceFor, confidenceOf, spreadLean, totalLean } from "./leans";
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

describe("game leans", () => {
  it("takes the side v4 likes and lists parts that add up to the gap", () => {
    const g = game();
    const l = spreadLean(g)!;
    expect(l.side).toBe("home");
    expect(l.line).toBe(-9.5);
    expect(l.model).toBeCloseTo(g.read.projection.awayMargin);
    expect(l.gap).toBeCloseTo(Math.abs(g.read.projection.awayMargin + 9.5));
    // Parts under 0.05 points are dropped, so allow a little.
    expect(sum(l)).toBeCloseTo(l.gap, 0);
    const texts = [...l.for, ...l.against].map((r) => r.text);
    expect(texts.some((t) => t.startsWith("Efficiency: Home U"))).toBe(true);
    expect(texts.some((t) => t.startsWith("Home court: Home U gets 3"))).toBe(true);
    expect(texts.some((t) => t.startsWith("Last season:"))).toBe(true);
    expect(texts.some((t) => t.startsWith("Non-conference blowout: projected margins of 10+ run 18% bigger"))).toBe(true);
    expect(l.against.some((r) => r.text === "The line: Home U has to win by more than 9.5.")).toBe(true);
    expect(l.for.every((r) => r.points! > 0) && l.against.every((r) => r.points! < 0)).toBe(true);
    // Away opened +8.5, now +9.5: toward a home play.
    expect(l.notes.join(" ")).toMatch(/Opened −8.5, now −9.5: moved 1.0 our way/);
  });

  it("v6: lists 3-point luck, and the parts still add up to the gap", () => {
    const g = game();
    const spread = { away: team("A", { adjOe: 104, adjDe: 107, rank: 180, tp3: 39, tp3D: 34 }), home: team("H", { adjOe: 117, adjDe: 95, rank: 8, tp3: 33, tp3D: 35 }), lg: LG };
    const read = fourFactorsRead({ away: "Away U", home: "Home U", neutral: false }, team("A"), team("H"), LG, { awaySpread: 9.5, total: 140 }, { conference: false, spread });
    const l = spreadLean({ ...g, read })!;
    expect(read.adjustments.threeLuck!.edge).toBeCloseTo(39 + 35 - (33 + 34));
    expect(sum(l)).toBeCloseTo(l.gap, 1);
    const luck = [...l.for, ...l.against].find((r) => r.text.startsWith("3-point luck:"))!;
    expect(luck.text).toMatch(/better for Away U than for Home U.*toward Home U/);
    // It moves the line toward Home U, the side v6 takes here.
    expect(l.side).toBe("home");
    expect(luck.points).toBeGreaterThan(0);
  });

  it("v5: builds the spread's parts from the spread ratings and still adds up to the gap", () => {
    const g = game();
    const spread = { away: team("A", { adjOe: 104, adjDe: 107, tov: 20, orb: 27, rank: 180 }), home: team("H", { adjOe: 117, adjDe: 95, efg: 55, orb: 35, ftr: 38, rank: 8 }), lg: LG };
    const read = fourFactorsRead({ away: "Away U", home: "Home U", neutral: false }, team("A", { adjOe: 102, adjDe: 108, tov: 21, orb: 26, rank: 200 }), team("H", { adjOe: 115, adjDe: 96, efg: 54, orb: 34, ftr: 38, rank: 10 }), LG, { awaySpread: 9.5, total: 140 }, {
      prior: { away: team("A", { adjOe: 100, adjDe: 110 }), home: team("H", { adjOe: 118, adjDe: 95 }), lg: LG },
      conference: false,
      spread,
    });
    const l = spreadLean({ ...g, read })!;
    expect(sum(l)).toBeCloseTo(l.gap, 0);
    const texts = [...l.for, ...l.against].map((r) => r.text);
    expect(texts.some((t) => t.startsWith("Last season:"))).toBe(false);
    expect(texts.some((t) => t.includes("#8"))).toBe(true);
    expect(l.notes.join(" ")).toMatch(/Early season: each team's ratings start from its own last season/);
  });

  it("adds up at a neutral site too, with no home court", () => {
    const l = spreadLean(game({ neutral: true }))!;
    expect([...l.for, ...l.against].some((r) => r.text.startsWith("Home court"))).toBe(false);
    expect(sum(l)).toBeCloseTo(l.gap, 0);
  });

  it("leans on the total from efficiency and pace, adding up to the gap", () => {
    const g = game({ total: 120 });
    const l = totalLean(g)!;
    expect(l.side).toBe("over");
    expect(l.gap).toBeCloseTo(g.read.projection.total - 120);
    expect(sum(l)).toBeCloseTo(l.gap, 0);
    expect(totalLean(game({ total: 200 }))!.side).toBe("under");
  });

  it("scores confidence from the backtest bin at that distance, neutral sites apart from 4 points up", () => {
    // Neutral 6+: 18–10 once the contradicted openers are out, under the 50-game minimum: no grade.
    expect(confidenceFor("spread", 7, true)).toMatchObject({ score: 64, label: "Small sample", w: 18, l: 10 });
    // Neutral 4–6: 60–25 (71%), range low end 60: Strong holds.
    expect(confidenceFor("spread", 5, true)).toMatchObject({ score: 71, label: "Strong", w: 60, l: 25, range: [60, 79] });
    // A big bin pins the rate down tighter than a small one.
    const wide = (c: ReturnType<typeof confidenceFor>) => c!.range[1] - c!.range[0];
    expect(wide(confidenceFor("spread", 2.5, false))).toBeLessThan(wide(confidenceFor("spread", 7, true)));
    expect(confidenceFor("spread", 2.5, false)!.range).toEqual([53, 59]);
    expect(confidenceFor("spread", 7, false)).toMatchObject({ score: 63, label: "Solid", w: 84, l: 49 });
    expect(confidenceFor("spread", 2.5, true)).toMatchObject({ score: 56, label: "Lean" });
    expect(confidenceFor("spread", 0.4, false)!.label).toBe("Coin flip");
    expect(confidenceFor("total", 7, false)).toMatchObject({ score: 57, label: "Solid" });
    expect(confidenceFor("total", 1, false)!.label).toBe("Coin flip");
    // Every distance has a bin.
    for (const kind of ["spread", "total"] as const) for (const gap of [0, 0.5, 1, 2, 3, 4, 5, 6, 30]) expect(confidenceFor(kind, gap, false)).not.toBeNull();
    expect(CONFIDENCE.every((b) => b.w + b.l > 0)).toBe(true);
  });

  it("grades a record only on enough evidence", () => {
    // Under 50 decided games: Small sample, whatever the rate.
    expect(confidenceOf(40, 9)!.label).toBe("Small sample");
    expect(confidenceOf(40, 10)!.label).toBe("Strong"); // 80%, low end 67
    // 65%+ but the range's low end under 57: Solid, not Strong.
    expect(confidenceOf(33, 17)).toMatchObject({ score: 66, label: "Solid" });
    expect(confidenceOf(130, 70)).toMatchObject({ score: 65, label: "Strong" });
    expect(confidenceOf(0, 0)).toBeNull();
    expect(MIN_CONFIDENCE_SAMPLE).toBe(50);
  });

  it("flags a lean that is also a best play", () => {
    const g = game({ awaySpread: 2 });
    expect(spreadLean(g)!.gap).toBeGreaterThan(6);
    expect(spreadLean(g)!.tier?.key).toBe("spread6");
  });
});
