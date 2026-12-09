import { describe, expect, it } from "vitest";
import type { TeamRating } from "./ratings";
import { fourFactorsRead, HOME_COURT, leagueOf, MARGIN_ADJ, TOTAL_OPP3_ADJ, type League } from "./fourFactors";
import { fourFactorsPredictions } from "./fourFactorsDaily";

const team = (team: string, o: Partial<TeamRating> = {}): TeamRating => ({
  id: team, location: team, team, games: 8, rank: 100, adjOe: 105, adjDe: 105, adjT: 68,
  efg: 50, efgD: 50, tov: 18, tovD: 18, orb: 30, drb: 30, ftr: 35, ftrD: 35, opp3: 0.33, ...o,
});
const LG: League = { eff: 105, tempo: 68, opp3: 0.33, mean: { efg: 50, tov: 18, orb: 30, ftr: 35 }, sd: { efg: 3, tov: 2, orb: 4, ftr: 6 } };
const g = (neutral = true) => ({ away: "Away U", home: "Home U", neutral });
const none = { awaySpread: null, total: null };

describe("four-factors read", () => {
  it("projects two average teams to an even game at the average pace, home court aside", () => {
    const r = fourFactorsRead(g(), team("A"), team("H"), LG, none);
    expect(r.projection.possessions).toBeCloseTo(68);
    expect(r.projection.awayMargin).toBeCloseTo(0);
    expect(r.projection.total).toBeCloseTo(2 * 105 * 0.68);
    expect(fourFactorsRead(g(false), team("A"), team("H"), LG, none).projection.awayMargin).toBeCloseTo(-HOME_COURT);
  });

  it("scores from adjusted offense against adjusted defense, at the two teams' combined tempo", () => {
    const r = fourFactorsRead(g(), team("A", { adjOe: 115, adjT: 72 }), team("H", { adjDe: 95, adjT: 64 }), LG, none);
    expect(r.projection.possessions).toBeCloseTo((72 * 64) / 68);
    expect(r.projection.awayPts).toBeCloseTo(((115 * 95) / 105) * (r.projection.possessions / 100));
  });

  it("fights each factor at both ends; fewer turnovers wins the turnover battle", () => {
    // Away shoots well and protects the ball; home's defense forces turnovers but allows shots.
    const r = fourFactorsRead(g(), team("A", { efg: 55, tov: 15 }), team("H", { efgD: 52, tovD: 22 }), LG, none);
    const at = (factor: string) => r.battles.find((b) => b.end === "awayOffense" && b.factor === factor)!;
    expect(at("efg")).toMatchObject({ expected: 57, winner: "away" });
    expect(at("efg").z).toBeCloseTo(7 / 3);
    expect(at("tov")).toMatchObject({ expected: 19, winner: "home" });
    expect(r.battles).toHaveLength(8);
    expect(r.wins.away + r.wins.home).toBe(8);
  });

  it("is confident in a lean the factors back, and says so when they don't", () => {
    const strong = team("A", { adjOe: 118, adjDe: 95, efg: 56, efgD: 46, tov: 15, tovD: 21, orb: 35, drb: 25, ftr: 40, ftrD: 30 });
    const r = fourFactorsRead(g(), strong, team("H"), LG, { awaySpread: -5, total: 140 });
    expect(r.spread.lean).toBe("away");
    expect(r.spread.confidence).toBe("high");
    expect(r.wins.away).toBe(8);
    expect(r.spread.surfaced).toBe(r.spread.edge! >= 4);

    // Efficient on paper, but loses the factors: the lean holds, the confidence doesn't, and a note says why.
    const hollow = team("A", { adjOe: 116, efg: 47, tov: 21, orb: 26, ftr: 30 });
    const h = fourFactorsRead(g(), hollow, team("H"), LG, { awaySpread: -2, total: 140 });
    expect(h.spread.lean).toBe("away");
    expect(h.spread.confidence).toBe("low");
    expect(h.spread.surfaced).toBe(false);
    expect(h.favorite).toMatchObject({ side: "away", by: "market", losesFactors: true });
    expect(h.notes.join(" ")).toMatch(/market favorite but wins only/);
  });

  it("leans the total from the projected total", () => {
    const r = fourFactorsRead(g(), team("A"), team("H"), LG, { awaySpread: null, total: 130 });
    expect(r.total.lean).toBe("over");
    expect(r.total.surfaced).toBe(true);
    expect(r.spread.lean).toBeNull();
  });

  it("freezes a spread and a total prediction per game, and the same leans for the first half", () => {
    const r = fourFactorsRead(g(), team("A", { adjOe: 112 }), team("H"), LG, { awaySpread: 1, total: 150 });
    const p = fourFactorsPredictions("espn:1", "2026-12-05T00:00:00Z", r);
    expect(p.map((x) => [x.marketKey, x.feature.kind, x.feature.period, x.feature.lean])).toEqual([
      ["cbb4f:spread", "margin", "game", "away"],
      ["cbb4f:total", "total", "game", "under"],
      ["cbb4f:h1Spread", "margin", "1h", "away"],
      ["cbb4f:h1Total", "total", "1h", "under"],
    ]);
    // First-half edges are the full game's scaled by the D1 share, graded against the close × the same share.
    const h1 = p.find((x) => x.marketKey === "cbb4f:h1Spread")!.feature;
    expect(h1.edge).toBeCloseTo(r.spread.edge! * 0.535);
    expect(h1.h1Share).toEqual({ margin: 0.535, total: 0.468 });
    expect(h1.surfaced).toBe(r.spread.surfaced);

    // A market favorite that loses the factors adds a third call: its opponent.
    const hollow = fourFactorsRead(g(), team("A", { adjOe: 116, efg: 47, tov: 21, orb: 26, ftr: 30 }), team("H"), LG, { awaySpread: -2, total: 140 });
    const q = fourFactorsPredictions("espn:2", "2026-12-05T00:00:00Z", hollow);
    expect(q.map((x) => [x.marketKey, x.feature.lean, x.feature.surfaced])).toContainEqual(["cbb4f:flag", "home", true]);
  });

  it("takes league averages and spreads from the whole table", () => {
    const lg = leagueOf([team("A", { adjOe: 100, efg: 48 }), team("B", { adjOe: 110, efg: 52 })]);
    expect(lg.eff).toBe(105);
    expect(lg.mean.efg).toBe(50);
    expect(lg.sd.efg).toBeCloseTo(Math.SQRT2 * 2);
  });

  it("adds the fitted factor correction to the margin: an offensive rebounding edge is worth more than efficiency shows", () => {
    // Away rebounds 4 points above average (one D1 spread): the orb battle's z is +1 at the away end.
    const r = fourFactorsRead(g(), team("A", { orb: 34 }), team("H"), LG, none);
    expect(r.adjustments.margin.orb).toBeCloseTo(MARGIN_ADJ.orb);
    expect(r.projection.awayMargin).toBeCloseTo(r.adjustments.base.awayMargin + MARGIN_ADJ.orb);
    expect(r.projection.total).toBeCloseTo(r.adjustments.base.total);
  });

  it("raises the total when both defenses' opponents have shot cold from three (luck that won't last)", () => {
    const r = fourFactorsRead(g(), team("A", { opp3: 0.3 }), team("H", { opp3: 0.31 }), LG, none);
    expect(r.adjustments.totalOpp3).toBeCloseTo(TOTAL_OPP3_ADJ * (0.61 - 0.66));
    expect(r.adjustments.totalOpp3).toBeGreaterThan(0);
    expect(r.projection.total).toBeCloseTo(r.adjustments.base.total + r.adjustments.totalOpp3);
    expect(r.projection.awayMargin).toBeCloseTo(r.adjustments.base.awayMargin);
  });
});

describe("Four Factors on the board", () => {
  it("matches the feed's copy of a game by fuzzy names, only when both teams pick the same game", async () => {
    const { matchBoardGame } = await import("./projections");
    const day = [
      { eventId: "espn:1", away: "Troy Trojans", home: "Arkansas State Red Wolves" },
      { eventId: "espn:2", away: "Kansas Jayhawks", home: "Duke Blue Devils" },
    ];
    expect(matchBoardGame(day, { id: "espn:2", away: "x", home: "y" })?.eventId).toBe("espn:2");
    expect(matchBoardGame(day, { id: "toa:a", away: "Troy Trojans", home: "Arkansas St Red Wolves" })?.eventId).toBe("espn:1");
    expect(matchBoardGame(day, { id: "toa:b", away: "Troy Trojans", home: "Duke Blue Devils" })).toBeNull(); // the two names point at different games
    expect(matchBoardGame(day, { id: "toa:c", away: "Gonzaga Bulldogs", home: "Duke Blue Devils" })).toBeNull();
  });

  it("takes both the full game and the first half from the four-factors projection when there is one", async () => {
    const { withFourFactors } = await import("./projections");
    const composite = { game: { awayMargin: 12, total: 150 }, h1: { awayMargin: 6, total: 70 } };
    const p = withFourFactors(composite, { projection: { possessions: 68, awayPts: 70, homePts: 76, awayMargin: -6, total: 146 } });
    expect(p.game).toEqual({ awayMargin: -6, total: 146 });
    expect(p.h1.awayMargin).toBeCloseTo(-6 * 0.535);
    expect(p.h1.total).toBeCloseTo(146 * 0.468);
    expect(withFourFactors(composite, null)).toBe(composite);
  });
});

describe("v4: last season's prior and the conference scale", () => {
  it("without context reads exactly as v3, and keeps v3's projection on every read", () => {
    const a = team("A", { adjOe: 112 });
    const r = fourFactorsRead(g(false), a, team("H"), LG, none);
    expect(r.v3!.awayMargin).toBeCloseTo(r.projection.awayMargin);
    expect(r.adjustments.prior).toBeNull();
    expect(r.adjustments.scale).toBe(1);
  });

  it("pulls the projection toward last season's read by K/(K+n), the total by a share of that", async () => {
    const { PRIOR_K, PRIOR_TOTAL_SHARE } = await import("./fourFactors");
    const now = fourFactorsRead(g(), team("A", { games: 4 }), team("H", { games: 6 }), LG, none);
    const last = { away: team("A", { adjOe: 115, adjT: 72 }), home: team("H"), lg: LG };
    const lastRead = fourFactorsRead(g(), last.away, last.home, LG, none).projection;
    const r = fourFactorsRead(g(), team("A", { games: 4 }), team("H", { games: 6 }), LG, none, { prior: last });
    const w = PRIOR_K.margin / (PRIOR_K.margin + 4); // the fewer games either team has played
    expect(r.projection.awayMargin).toBeCloseTo(now.projection.awayMargin + w * (lastRead.awayMargin - now.projection.awayMargin));
    expect(r.projection.total).toBeCloseTo(now.projection.total + (PRIOR_K.total / (PRIOR_K.total + 4)) * PRIOR_TOTAL_SHARE * (lastRead.total - now.projection.total));
    expect(r.projection.awayPts - r.projection.homePts).toBeCloseTo(r.projection.awayMargin);
    expect(r.adjustments.prior).toMatchObject({ games: 4 });
    // It fades: at 30 games the prior barely counts.
    const late = fourFactorsRead(g(), team("A", { games: 30 }), team("H", { games: 30 }), LG, none, { prior: last });
    expect(Math.abs(late.adjustments.prior!.awayMargin)).toBeLessThan(Math.abs(r.adjustments.prior!.awayMargin) / 4);
  });

  it("v5: takes the margin, battles and factor corrections from the spread ratings, with no second blend of last season; the total is unchanged", () => {
    const now = { a: team("A", { games: 4 }), h: team("H", { games: 6 }) };
    const last = { away: team("A", { adjOe: 115, adjT: 72 }), home: team("H"), lg: LG };
    const spread = { away: team("A", { games: 4, adjOe: 110, orb: 36 }), home: team("H", { games: 6 }), lg: LG };
    const v4 = fourFactorsRead(g(false), now.a, now.h, LG, none, { prior: last, conference: true });
    const v5 = fourFactorsRead(g(false), now.a, now.h, LG, none, { prior: last, conference: true, spread });
    const sp = fourFactorsRead(g(false), spread.away, spread.home, LG, none);
    expect(v5.projection.awayMargin).toBeCloseTo(sp.projection.awayMargin * 0.91);
    expect(v5.projection.total).toBeCloseTo(v4.projection.total);
    expect(v5.adjustments.prior!.awayMargin).toBe(0);
    expect(v5.adjustments.prior!.total).toBeCloseTo(v4.adjustments.prior!.total);
    expect(v5.adjustments.margin).toEqual(sp.adjustments.margin);
    expect(v5.battles).toEqual(sp.battles);
    expect(v5.adjustments.base.awayMargin).toBeCloseTo(sp.adjustments.base.awayMargin);
    expect(v5.adjustments.spread?.efficiency.away.adjOe).toBe(110);
    expect(v5.version).toBe("cbb-4f-v6");
    // No 3P% on the fixture: no 3-point luck.
    expect(v5.adjustments.threeLuck).toBeNull();
  });

  it("v6: fades 3-point luck on the spread only, after the scale", async () => {
    const { THREE_LUCK } = await import("./fourFactors");
    const base = { away: team("A", { tp3: 34, tp3D: 34 }), home: team("H", { tp3: 34, tp3D: 34 }), lg: LG };
    // Away has shot 4 points hot from three, and home's opponents 2 points hot: away's threes in this matchup
    // read 6 points above even, which won't last.
    const hot = { away: team("A", { tp3: 38, tp3D: 34 }), home: team("H", { tp3: 34, tp3D: 36 }), lg: LG };
    const even = fourFactorsRead(g(false), base.away, base.home, LG, none, { conference: true, spread: base });
    const r = fourFactorsRead(g(false), base.away, base.home, LG, none, { conference: true, spread: hot });
    expect(r.adjustments.threeLuck).toEqual({ awayMargin: THREE_LUCK * 6, edge: 6 });
    expect(r.projection.awayMargin).toBeCloseTo(even.projection.awayMargin + THREE_LUCK * 6);
    expect(r.projection.awayMargin).toBeLessThan(even.projection.awayMargin);
    expect(r.projection.total).toBeCloseTo(even.projection.total);
    // Without spread ratings (the total's read), none.
    expect(fourFactorsRead(g(false), hot.away, hot.home, LG, none).adjustments.threeLuck).toBeUndefined();
  });

  it("scales conference margins down and non-conference blowouts up, and leans off the scaled projection", async () => {
    const { MARGIN_SCALE, NON_CONFERENCE_MIN } = await import("./fourFactors");
    // A close non-conference game isn't scaled up (v5): the ×1.18 was fit on buy games.
    const close = fourFactorsRead(g(), team("A", { adjOe: 115 }), team("H"), LG, none);
    expect(Math.abs(close.projection.awayMargin)).toBeLessThan(NON_CONFERENCE_MIN);
    expect(fourFactorsRead(g(), team("A", { adjOe: 115 }), team("H"), LG, none, { conference: false }).projection.awayMargin).toBeCloseTo(close.projection.awayMargin);
    const a = team("A", { adjOe: 125 });
    const v3 = fourFactorsRead(g(), a, team("H"), LG, none).projection.awayMargin;
    expect(fourFactorsRead(g(), a, team("H"), LG, none, { conference: true }).projection.awayMargin).toBeCloseTo(v3 * MARGIN_SCALE.conference);
    const non = fourFactorsRead(g(), a, team("H"), LG, { awaySpread: -v3, total: null }, { conference: false });
    expect(non.projection.awayMargin).toBeCloseTo(v3 * MARGIN_SCALE.nonConference);
    expect(non.spread.edge).toBeCloseTo(v3 * MARGIN_SCALE.nonConference - v3);
    expect(non.v3!.awayMargin).toBeCloseTo(v3);
  });

  it("records returning minutes, keeps last season in full, and gives a prior only for the season the table is for", async () => {
    const { contextFrom, returningShares, shrinkRating, ratingMeans } = await import("./prior");
    const shares = returningShares(
      new Map([["A", new Map([["p1", 600], ["p2", 400]])], ["B", new Map([["p3", 100]])]]),
      new Map([["A", new Set(["p1", "p9"])], ["B", new Set<string>()]])
    );
    expect(shares.get("A")).toBeCloseTo(0.6);
    expect(shares.get("B")).toBe(0);
    const teams = [team("A", { adjOe: 115 }), team("B", { adjOe: 95 })];
    expect(shrinkRating(teams[0]!, 0.5, ratingMeans(teams)).adjOe).toBeCloseTo(110);
    const table = { forSeason: 2027, returningThrough: "2026-12-06", lg: LG, teams: teams.map((t) => ({ ...t, returning: 0.5 })) };
    expect(contextFrom(table, 2027, "A", "B", true).prior?.away.adjOe).toBe(115);
    expect(contextFrom(table, 2028, "A", "B", true)).toEqual({ prior: null, conference: true });
    expect(contextFrom(table, 2027, "A", "Z", null).prior).toBeNull();
  });
});
