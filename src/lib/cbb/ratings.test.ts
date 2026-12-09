import { describe, expect, it } from "vitest";
import { parseBoxScore, type BoxLine, type CbbBox, type RawSummary } from "./boxScores";
import { computeRatings, ratingByDisplayName, type TeamRating } from "./ratings";

const stats = (l: { fg: string; three: string; ft: string; orb: number; drb: number; tov: number }) => [
  { name: "fieldGoalsMade-fieldGoalsAttempted", displayValue: l.fg },
  { name: "threePointFieldGoalsMade-threePointFieldGoalsAttempted", displayValue: l.three },
  { name: "freeThrowsMade-freeThrowsAttempted", displayValue: l.ft },
  { name: "offensiveRebounds", displayValue: String(l.orb) },
  { name: "defensiveRebounds", displayValue: String(l.drb) },
  { name: "turnovers", displayValue: String(l.tov - 1) },
  { name: "totalTurnovers", displayValue: String(l.tov) },
];

// Western Illinois at Indiana, 2026-12-03 (ESPN 401916292), trimmed to what the parser reads.
const SUMMARY: RawSummary = {
  boxscore: {
    teams: [
      { homeAway: "away", team: { id: "2710", location: "Western Illinois", displayName: "Western Illinois Leathernecks" }, statistics: stats({ fg: "19-52", three: "5-16", ft: "14-16", orb: 8, drb: 15, tov: 13 }) },
      { homeAway: "home", team: { id: "84", location: "Indiana", displayName: "Indiana Hoosiers" }, statistics: stats({ fg: "32-57", three: "9-21", ft: "15-20", orb: 12, drb: 25, tov: 9 }) },
    ],
  },
  header: {
    competitions: [
      {
        date: "2026-12-03T23:00Z",
        neutralSite: false,
        status: { type: { completed: true } },
        competitors: [
          { homeAway: "home", score: "88", linescores: [{}, {}], team: { id: "84" } },
          { homeAway: "away", score: "57", linescores: [{}, {}], team: { id: "2710" } },
        ],
      },
    ],
  },
};

describe("ESPN box scores", () => {
  it("reads each side's line, the ET day, overtime and the site", () => {
    const b = parseBoxScore("401916292", SUMMARY)!;
    expect(b).toMatchObject({ eventId: "espn:401916292", day: "2026-12-03", neutral: false, periods: 2 });
    expect(b.home).toEqual({ id: "84", location: "Indiana", name: "Indiana Hoosiers", pts: 88, fgm: 32, fga: 57, tpm: 9, tpa: 21, fta: 20, orb: 12, drb: 25, tov: 9 });
    expect(b.away.tov).toBe(13); // total turnovers, team turnovers included
    const halves = structuredClone(SUMMARY);
    halves.header!.competitions![0]!.competitors![0]!.linescores = [{ displayValue: "41" }, { displayValue: "47" }];
    expect(parseBoxScore("401916292", halves)!.home.h1).toBe(41);
  });

  it("skips a game that isn't final or is missing a figure", () => {
    const live = structuredClone(SUMMARY);
    live.header!.competitions![0]!.status = { type: { completed: false } };
    expect(parseBoxScore("1", live)).toBeNull();
    const gap = structuredClone(SUMMARY);
    gap.boxscore!.teams![0]!.statistics = gap.boxscore!.teams![0]!.statistics.filter((s) => s.name !== "offensiveRebounds");
    expect(parseBoxScore("1", gap)).toBeNull();
  });
});

// Every game has the same shape: 60 FGA, 0 OR, 10 TO, 20 FTA → 79.5 possessions.
const line = (pts: number, o: Partial<BoxLine> = {}): BoxLine => ({ pts, fgm: 25, fga: 60, tpm: 6, tpa: 20, fta: 20, orb: 0, drb: 30, tov: 10, ...o });
let n = 0;
const game = (home: string, hp: number, away: string, ap: number, o: { neutral?: boolean; periods?: number; h?: Partial<BoxLine>; a?: Partial<BoxLine> } = {}): CbbBox => ({
  eventId: `espn:${++n}`,
  day: "2026-12-01",
  neutral: o.neutral ?? true,
  periods: o.periods ?? 2,
  home: { id: home, location: home, name: `${home} Mascots`, ...line(hp, o.h) },
  away: { id: away, location: away, name: `${away} Mascots`, ...line(ap, o.a) },
});
const by = (rs: TeamRating[]) => new Map(rs.map((r) => [r.id, r]));

describe("ratings from box scores", () => {
  it("measures possessions and efficiency from the box, and ranks by margin", () => {
    const r = by(computeRatings([game("A", 90, "B", 70), game("B", 80, "C", 80), game("C", 75, "A", 70)], { priorGames: 0 }));
    expect(r.get("A")!.adjT).toBeCloseTo(79.5);
    const em = (id: string) => r.get(id)!.adjOe - r.get(id)!.adjDe;
    expect(em("A")).toBeGreaterThan(em("B"));
    expect(r.get("A")!.rank).toBe(1);
    // Averages stay the league's.
    expect([...r.values()].reduce((a, t) => a + t.adjOe, 0) / 3).toBeCloseTo((100 * 465) / (6 * 79.5));
  });

  it("credits the schedule: the same score against a better opponent rates higher", () => {
    // A and C both beat D by 10; A also beat B (good), C also beat E (bad).
    const rs = by(
      computeRatings(
        [game("B", 85, "E", 60), game("B", 80, "D", 65), game("A", 75, "B", 70), game("C", 75, "E", 70), game("A", 80, "D", 70), game("C", 80, "D", 70)],
        { priorGames: 0 }
      )
    );
    expect(rs.get("A")!.adjOe - rs.get("A")!.adjDe).toBeGreaterThan(rs.get("C")!.adjOe - rs.get("C")!.adjDe);
  });

  it("takes home court out: a road win rates above the same home win", () => {
    const rest = [game("B", 70, "C", 70), game("C", 70, "A", 70), game("B", 70, "A", 70)];
    const home = by(computeRatings([game("A", 75, "B", 70, { neutral: false }), ...rest], { priorGames: 0 }));
    const road = by(computeRatings([game("B", 70, "A", 75, { neutral: false }), ...rest], { priorGames: 0 }));
    const em = (m: Map<string, TeamRating>) => m.get("A")!.adjOe - m.get("A")!.adjDe;
    expect(em(road)).toBeGreaterThan(em(home));
  });

  it("counts overtime possessions at 40 minutes", () => {
    const r = by(computeRatings([game("A", 90, "B", 85, { periods: 3 })], { priorGames: 0 }));
    expect(r.get("A")!.adjT).toBeCloseTo((79.5 * 40) / 45);
  });

  it("computes the four factors on both ends", () => {
    // One pass from a league-average start: the raw factors, before any opponent adjustment.
    const r = by(computeRatings([game("A", 80, "B", 70, { h: { orb: 10, drb: 30 }, a: { orb: 5, drb: 20, fta: 30 } })], { priorGames: 0, iterations: 1 })).get("A")!;
    expect(r.efg).toBeCloseTo((100 * (25 + 3)) / 60);
    expect(r.orb).toBeCloseTo((100 * 10) / (10 + 20));
    expect(r.drb).toBeCloseTo((100 * 5) / (5 + 30));
    expect(r.ftrD).toBeCloseTo(50);
    expect(r.opp3).toBeCloseTo(6 / 20); // B's threes against A
    expect(r.tov).toBeCloseTo((100 * 10) / ((60 - 10 + 10 + 0.475 * 20 + 60 - 5 + 10 + 0.475 * 30) / 2));
  });

  it("v6: 3P% on both ends, adjusted for the opponents' other end", () => {
    // A makes 10 of 20 threes in both games; everyone else 6 of 20.
    const hot = { tpm: 10, tpa: 20 };
    const r = by(computeRatings([game("A", 80, "B", 70, { h: hot }), game("A", 80, "C", 70, { h: hot }), game("B", 70, "C", 70)]));
    const lg = (50 + 50 + 30 * 4) / 6;
    expect(r.get("A")!.tp3).toBeCloseTo(50 - (40 - lg)); // B and C allowed 40 on average
    expect(r.get("B")!.tp3).toBeCloseTo(30 - ((30 + 40) / 2 - lg));
    expect(r.get("A")!.tp3D).toBeCloseTo(30 - (30 - lg));
    // No attempts recorded (box scores stored before 3PA was kept): no 3P% to read.
    const old = by(computeRatings([game("A", 80, "B", 70, { h: { tpa: 0 }, a: { tpa: 0 } })]));
    expect(old.get("A")!.tp3).toBeUndefined();
  });

  it("pulls a team with few games toward the average", () => {
    const league = [game("A", 100, "B", 60), game("B", 70, "C", 70), game("C", 70, "A", 70), game("B", 70, "C", 70), game("C", 70, "B", 70)];
    const raw = by(computeRatings(league, { priorGames: 0 })).get("A")!;
    const shrunk = by(computeRatings(league, { priorGames: 3 })).get("A")!;
    expect(shrunk.adjOe - shrunk.adjDe).toBeLessThan(raw.adjOe - raw.adjDe);
    expect(shrunk.adjOe - shrunk.adjDe).toBeGreaterThan(0);
  });
  it("v5's spread ratings pull each team toward its own last season instead, fading as games come in", () => {
    const league = [game("A", 70, "B", 70), game("B", 70, "C", 70), game("C", 70, "A", 70)];
    const plain = by(computeRatings(league));
    const lastA = { ...plain.get("A")!, adjOe: plain.get("A")!.adjOe + 10 };
    const last = new Map([...plain].map(([id, t]) => [id, id === "A" ? lastA : t]));
    const pulled = by(computeRatings(league, { teamPrior: { ratings: last, games: 3, keep: 1 } }));
    expect(pulled.get("A")!.adjOe).toBeGreaterThan(plain.get("A")!.adjOe + 1);
    // More games, less pull.
    const more = [...league, ...league, ...league, ...league];
    const gap = (ls: typeof league) => by(computeRatings(ls, { teamPrior: { ratings: last, games: 3, keep: 1 } })).get("A")!.adjOe - by(computeRatings(ls)).get("A")!.adjOe;
    expect(gap(more)).toBeLessThan(gap(league));
    // A team with no last season is pulled toward the average as before.
    const noA = new Map([...last].filter(([id]) => id !== "A"));
    expect(by(computeRatings(league, { teamPrior: { ratings: noA, games: 3, keep: 1 } })).get("A")!.adjOe).toBeCloseTo(plain.get("A")!.adjOe, 0);
  });
});

describe("board names → rated teams", () => {
  const t = (location: string, team: string) => ({ id: location, location, team }) as TeamRating;
  const find = ratingByDisplayName([t("Kansas", "Kansas Jayhawks"), t("Kansas State", "Kansas State Wildcats"), t("Miami", "Miami Hurricanes"), t("Miami (OH)", "Miami (OH) RedHawks"), t("Texas A&M", "Texas A&M Aggies"), t("Texas", "Texas Longhorns")]);
  it("matches the display name, St/State aside, else the longest school name", () => {
    expect(find("Kansas St Wildcats")?.location).toBe("Kansas State");
    expect(find("Kansas Jayhawks")?.location).toBe("Kansas");
    expect(find("Miami (OH) RedHawks")?.location).toBe("Miami (OH)");
    expect(find("Miami Hurricanes")?.location).toBe("Miami");
    expect(find("Texas A&M Aggies")?.location).toBe("Texas A&M");
    expect(find("Texas Longhorns")?.location).toBe("Texas");
    expect(find("Jarvis Christian Bulldogs")).toBeNull();
  });
});
