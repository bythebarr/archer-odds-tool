import { describe, expect, it } from "vitest";
import { parseTorvik, torvikByDisplayName, torvikResolver, torvikSeason, type TorvikTeam } from "./torvik";
import { fourFactorsRead, HOME_COURT, leagueOf, type League } from "./fourFactors";
import { fourFactorsPredictions } from "./fourFactorsDaily";

const RESULTS = `rank,team,conf,record,adjoe,oe Rank,adjde,de Rank,barthag,rank,adjt
1,Houston,B12,9-0,125.7,2,91.9,1,0.97,1,66.5
2,McNeese St.,SB,5-2,110.0,50,100.0,80,0.75,2,70.1`;
const FACTORS = `TeamName,eFG%,Rk,eFG% Def,Rk,FTR,Rk,FTR Def,Rk,OR%,Rk,DR%,Rk,TO%,Rk,TO% Def.,Rk
Houston,55.1,10,44.0,1,35.0,100,28.0,20,38.0,10,25.0,30,15.0,20,22.0,5
McNeese St.,51.9,153,50.0,151,31.9,259,56.2,357,39.2,34,46.0,364,18.8,240,22.9,34`;

describe("T-Rank files", () => {
  it("reads both files by column name into one row per team", () => {
    const t = parseTorvik(RESULTS, FACTORS);
    expect(t).toHaveLength(2);
    expect(t[1]).toEqual({ team: "McNeese St.", rank: 2, adjOe: 110, adjDe: 100, adjT: 70.1, barthag: 0.75, efg: 51.9, efgD: 50, tov: 18.8, tovD: 22.9, orb: 39.2, drb: 46, ftr: 31.9, ftrD: 56.2 });
  });

  it("refuses a file whose layout changed rather than read the wrong column", () => {
    expect(() => parseTorvik(RESULTS.replace("adjde", "adj_de"), FACTORS)).toThrow(/adjde/);
  });

  it("names the season by the year it ends", () => {
    expect(torvikSeason("2026-12-04")).toBe(2027);
    expect(torvikSeason("2027-03-15")).toBe(2027);
  });

  it("matches ESPN schools exactly, after St./State, or by alias, and never guesses", () => {
    const r = torvikResolver(["Houston", "McNeese St.", "Mississippi St.", "Miami FL", "Miami OH", "Connecticut"]);
    expect(r("Houston")).toBe("Houston");
    expect(r("Mississippi State")).toBe("Mississippi St.");
    expect(r("McNeese")).toBe("McNeese St.");
    expect(r("Miami")).toBe("Miami FL");
    expect(r("UConn")).toBe("Connecticut");
    expect(r("Wartburg")).toBeNull();
  });

  it("finds the team from an ESPN display name, the longest school name first", () => {
    const r = torvikByDisplayName(["Texas", "Texas A&M", "Miami FL", "Miami OH", "Connecticut"]);
    expect(r("Texas A&M Aggies")).toBe("Texas A&M");
    expect(r("Texas Longhorns")).toBe("Texas");
    expect(r("Miami (OH) RedHawks")).toBe("Miami OH");
    expect(r("Miami Hurricanes")).toBe("Miami FL");
    expect(r("UConn Huskies")).toBe("Connecticut");
    expect(r("Jarvis Christian Bulldogs")).toBeNull();
  });
});

const team = (team: string, o: Partial<TorvikTeam> = {}): TorvikTeam => ({
  team, rank: 100, adjOe: 105, adjDe: 105, adjT: 68, barthag: 0.5,
  efg: 50, efgD: 50, tov: 18, tovD: 18, orb: 30, drb: 30, ftr: 35, ftrD: 35, ...o,
});
const LG: League = { eff: 105, tempo: 68, mean: { efg: 50, tov: 18, orb: 30, ftr: 35 }, sd: { efg: 3, tov: 2, orb: 4, ftr: 6 } };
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

  it("freezes a spread and a total prediction per game, each gradeable as a margin or total lean", () => {
    const r = fourFactorsRead(g(), team("A", { adjOe: 112 }), team("H"), LG, { awaySpread: 1, total: 150 });
    const p = fourFactorsPredictions("espn:1", "2026-12-05T00:00:00Z", r);
    expect(p.map((x) => [x.marketKey, x.feature.kind, x.feature.lean])).toEqual([
      ["cbb4f:spread", "margin", "away"],
      ["cbb4f:total", "total", "under"],
    ]);
  });

  it("takes league averages and spreads from the whole table", () => {
    const lg = leagueOf([team("A", { adjOe: 100, efg: 48 }), team("B", { adjOe: 110, efg: 52 })]);
    expect(lg.eff).toBe(105);
    expect(lg.mean.efg).toBe(50);
    expect(lg.sd.efg).toBeCloseTo(Math.SQRT2 * 2);
  });
});
