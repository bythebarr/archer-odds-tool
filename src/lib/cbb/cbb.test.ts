import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

const { parseStatPage, pullStats, statUrl } = await import("./teamRankings");
const { slugify, normalizeSlug, trResolver, TR_ALIASES } = await import("./teams");
const { compositeOf, matchupReads, statSpread, indexStats } = await import("./composite");
const { gradeLean, wilson, categoryRecords } = await import("./grade");
const { parseCbbScoreboard } = await import("./espnSlate");
const { linesFromRows, readsForGame, eveningTarget } = await import("./daily");
const { CATEGORIES, ALL_STATS } = await import("./categories");

const row = (slug: string, name: string, cells: (number | string)[]) =>
  `<tr><td data-sort="1">1</td><td data-sort="${name}"><a href="https://www.teamrankings.com/ncaa-basketball/team/${slug}">${name}</a></td>${cells.map((c) => `<td data-sort="${c}">${c}</td>`).join("")}</tr>`;
const page = (rows: string[], heads = ["Rank", "Team", "2026", "Last 3", "Last 1", "Home", "Away", "2025"]) =>
  `<html><table><thead><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></html>`;

describe("TeamRankings stat pages", () => {
  it("reads every team's season, last 3, last 1, home, away and last season from data-sort", () => {
    const rows = parseStatPage(page([row("illinois-fighting-illini", "Illinois", [110, 121, 116, 117.167, 88.5, 83.2162]), row("texas-am-aggies", "Texas A&amp;M", [70.25, "--", 68, 72, 66.5, 71])]));
    expect(rows).toEqual([
      { teamSlug: "illinois-fighting-illini", teamName: "Illinois", season: 110, last3: 121, last1: 116, home: 117.167, away: 88.5, prevSeason: 83.2162 },
      { teamSlug: "texas-am-aggies", teamName: "Texas A&M", season: 70.25, last3: null, last1: 68, home: 72, away: 66.5, prevSeason: 71 },
    ]);
  });

  it("reads a split with no games (\"--\", sorted as 0) as no number, not 0", () => {
    // TeamRankings marks an empty split as data-sort="0" with the text "--".
    const html = page([row("coppin-st-eagles", "Coppin St", [28.25, 30.7, 28, "--", 28.25, 28.9])]).replace('data-sort="--"', 'data-sort="0"');
    expect(parseStatPage(html)[0]).toMatchObject({ season: 28.25, home: null, away: 28.25 });
  });

  it("fails loudly on a changed page rather than reading the wrong columns", () => {
    expect(() => parseStatPage(page([row("a", "A", [1, 2, 3, 4, 5, 6])], ["Rank", "Team", "2026", "Last 3", "Last 1", "Away", "Home", "2025"]))).toThrow(/unexpected columns/);
    expect(() => parseStatPage("<html>no table</html>")).toThrow(/no stat table/);
  });

  it("pulls page by page with the crawl delay, reports failures instead of guessing", async () => {
    const seen: string[] = [];
    const fetcher = async (url: string) => {
      seen.push(url);
      if (url.includes("bad")) throw new Error("HTTP 503");
      return page([row("a-team", "A", [1, 2, 3, 4, 5, 6])]);
    };
    const { rows, failures } = await pullStats(["good", "bad"], { fetcher, delayMs: 0, date: "2026-12-01" });
    expect(seen).toEqual([statUrl("good", "2026-12-01"), statUrl("bad", "2026-12-01")]);
    expect(rows.get("good")).toHaveLength(1);
    expect(failures).toEqual([{ stat: "bad", error: "HTTP 503" }]);
  });

  it("every category's stats are pulled", () => {
    for (const c of CATEGORIES) for (const s of c.stats) expect(ALL_STATS).toContain(s);
    expect(CATEGORIES.map((c) => c.key)).toEqual(["spread", "total", "h1Spread", "h1Total", "offEff", "defEff", "efg", "defEfg", "tov", "defTov", "reb", "ft"]);
  });
});

describe("ESPN → TeamRankings teams", () => {
  const tr = ["illinois-fighting-illini", "ohio-st-buckeyes", "connecticut-huskies", "mississippi-rebels", "william--mary-tribe", "miami-hurricanes", "miami-oh-redhawks", "penn-st-nittany-lions"];
  const resolve = trResolver(tr);

  it("exact, then state/st and filler words, then the alias table", () => {
    expect(slugify("Hawai'i Rainbow Warriors")).toBe("hawaii-rainbow-warriors");
    expect(normalizeSlug("ohio-state-buckeyes")).toBe("ohio-st-buckeyes");
    expect(resolve("Illinois Fighting Illini")).toBe("illinois-fighting-illini");
    expect(resolve("Ohio State Buckeyes")).toBe("ohio-st-buckeyes");
    expect(resolve("UConn Huskies")).toBe("connecticut-huskies");
    expect(resolve("Ole Miss Rebels")).toBe("mississippi-rebels");
    expect(resolve("William & Mary Tribe")).toBe("william--mary-tribe");
  });

  it("never guesses: a branch campus or an unknown school maps to nothing, and Miami (OH) isn't Miami", () => {
    expect(resolve("Penn State Schuylkill Nittany Lions")).toBeNull();
    expect(resolve("Siena Heights Saints")).toBeNull();
    expect(resolve("Miami (OH) RedHawks")).toBe("miami-oh-redhawks");
    expect(resolve("Miami Hurricanes")).toBe("miami-hurricanes");
  });

  it("the alias table is one-to-one", () => {
    const targets = Object.values(TR_ALIASES);
    expect(new Set(targets).size).toBe(targets.length);
  });
});

const tr = (season: number, home: number, away: number) => ({ teamSlug: "", teamName: "", season, last3: null, last1: null, home, away, prevSeason: null });

describe("the composite", () => {
  it("is the mean of the season average and the venue average", () => {
    expect(compositeOf(tr(80, 86, 72), "home")).toEqual({ season: 80, venueAvg: 86, venue: "home", composite: 83 });
    expect(compositeOf(tr(80, 86, 72), "away")).toEqual({ season: 80, venueAvg: 72, venue: "away", composite: 76 });
    // At a neutral site neither team is home: the home team reads its road split too.
    expect(compositeOf(tr(80, 86, 72), "neutral-away")!.composite).toBe(76);
    expect(compositeOf({ season: null, home: 1, away: 1 }, "home")).toBeNull();
    // No home games yet: the season average stands alone, never a split of 0.
    expect(compositeOf({ season: 28, home: null, away: 30 }, "home")).toEqual({ season: 28, venueAvg: 28, venue: "home", composite: 28, noSplit: true });
  });

  const stats = new Map<string, Map<string, ReturnType<typeof tr>>>([
    ["average-scoring-margin", new Map([["aw", tr(6, 10, 2)], ["hm", tr(4, 9, -3)]])],
    ["points-per-game", new Map([["aw", tr(78, 82, 74)], ["hm", tr(75, 80, 70)]])],
    ["opponent-points-per-game", new Map([["aw", tr(70, 68, 72)], ["hm", tr(71, 67, 75)]])],
    ["defensive-efficiency", new Map([["aw", tr(98, 96, 100)], ["hm", tr(102, 99, 105)]])],
  ]);
  const cats = CATEGORIES.filter((c) => ["spread", "total", "defEff", "h1Spread"].includes(c.key));
  const reads = (lines: { awaySpread: number | null; total: number | null }, neutral = false) =>
    Object.fromEntries(matchupReads({ awaySlug: "aw", homeSlug: "hm", neutral }, stats, new Map([["defensive-efficiency", 4]]), lines, cats).map((r) => [r.key, r]));

  it("spread: away composite − home composite is the projected away margin, set against the away line", () => {
    const r = reads({ awaySpread: 4.5, total: 150 });
    // Away: (6 + 2)/2 = 4. Home at home: (4 + 9)/2 = 6.5. Projected away margin −2.5; with +4.5 the edge is +2.0 to the away side.
    expect(r.spread!.matchup).toBeCloseTo(-2.5, 9);
    expect(r.spread!.edge).toBeCloseTo(2, 9);
    expect(r.spread!.lean).toBe("away");
    expect(r.spread!.surfaced).toBe(false); // under the 12-point threshold
    expect(r.spread!.away[0]).toMatchObject({ season: 6, venueAvg: 2, composite: 4 });
    expect(r.spread!.home[0]).toMatchObject({ season: 4, venueAvg: 9, composite: 6.5 });
  });

  it("total: each side's scoring against the other's allowing, set against the posted total", () => {
    const r = reads({ awaySpread: 4.5, total: 150 });
    // Away scores (76 + 69)/2 = 72.5 (its away PPG composite vs the home team's home allowed composite); home scores (77.5 + 71)/2 = 74.25.
    expect(r.total!.matchup).toBeCloseTo(146.75, 9);
    expect(r.total!.edge).toBeCloseTo(-3.25, 9);
    expect(r.total!.lean).toBe("under");
    expect(r.total!.surfaced).toBe(false);
  });

  it("a lower-is-better stat flips, so a positive number still favors the away team; side categories scale by a two-team difference's D1 spread", () => {
    const r = reads({ awaySpread: 4.5, total: 150 });
    // Defensive efficiency: away (98+100)/2 = 99 allowed, home (102+99)/2 = 100.5. Away defends better: +1.5; the
    // spread of a two-team difference is √2 × 4 → z = 1.5 / 5.657 = 0.265.
    expect(r.defEff!.matchup).toBeCloseTo(1.5, 9);
    expect(r.defEff!.edge).toBeCloseTo(1.5 / (Math.SQRT2 * 4), 9);
    expect(r.defEff!.lean).toBe("away");
    expect(r.defEff!.surfaced).toBe(false);
  });

  it("no line: the spread has no edge (and says so); a neutral site reads both teams' road splits", () => {
    expect(reads({ awaySpread: null, total: null }).spread).toMatchObject({ edge: null, missing: "no spread posted" });
    expect(reads({ awaySpread: null, total: null }).total).toMatchObject({ lean: null, surfaced: false, missing: "no total posted" });
    // Neutral: home's margin composite becomes (4 + −3)/2 = 0.5 → projected away margin +3.5.
    expect(reads({ awaySpread: 0, total: 150 }, true).spread!.matchup).toBeCloseTo(3.5, 9);
  });

  it("the first-half margin is set against half the full-game spread, and has no lean without one", () => {
    const h1 = new Map([["average-1st-half-margin", new Map([["aw", tr(3, 5, 1)], ["hm", tr(2, 6, -1)]])]]);
    const cat = CATEGORIES.filter((c) => c.key === "h1Spread");
    // Away (3+1)/2 = 2, home (2+6)/2 = 4: projected 1H away margin −2. Against +9 full game → +4.5 proxy: edge +2.5.
    const [r] = matchupReads({ awaySlug: "aw", homeSlug: "hm", neutral: false }, h1, new Map(), { awaySpread: 9, total: null }, cat);
    expect(r).toMatchObject({ matchup: -2, edge: 2.5, lean: "away", surfaced: false });
    const [none] = matchupReads({ awaySlug: "aw", homeSlug: "hm", neutral: false }, h1, new Map(), { awaySpread: null, total: null }, cat);
    expect(none).toMatchObject({ lean: null, surfaced: false, missing: "no spread posted" });
  });

  it("a team missing a stat reads as missing, not as zero", () => {
    const r = matchupReads({ awaySlug: "aw", homeSlug: "nobody", neutral: false }, stats, new Map(), { awaySpread: 1, total: 140 }, cats);
    expect(r.every((x) => x.missing && x.lean === null && !x.surfaced)).toBe(true);
  });

  it("the D1 spread needs enough teams", () => {
    expect(statSpread([{ season: 1 }, { season: 2 }])).toBeNull();
    expect(statSpread(Array.from({ length: 30 }, (_, i) => ({ season: i })))).toBeGreaterThan(8);
    expect(indexStats(new Map([["s", [tr(1, 1, 1)]]])).get("s")!.get("")).toBeDefined();
  });
});

describe("grading", () => {
  const close = { awaySpread: 4.5, awaySpreadPrice: -110, homeSpreadPrice: -110, total: 150.5, overPrice: -105, underPrice: -115 };
  const fin = { homeScore: 80, awayScore: 77, h1Home: 40, h1Away: 41 };

  it("a four-factors first-half lean is judged against the close × the D1 share", () => {
    const h1Share = { margin: 0.535, total: 0.468 };
    // Away won the half by 1; the proxy gives away +4.5 × 0.535 = +2.41: away covers, home doesn't.
    expect(gradeLean({ kind: "margin", period: "1h", lean: "away", h1Share }, fin, close)).toMatchObject({ result: "hit", actual: 1 });
    expect(gradeLean({ kind: "margin", period: "1h", lean: "home", h1Share }, fin, close).result).toBe("miss");
    // 81 first-half points against 150.5 × 0.468 = 70.4: the over hits. Without a share the half total stays ungraded.
    expect(gradeLean({ kind: "total", period: "1h", lean: "over", h1Share }, fin, close)).toMatchObject({ result: "hit", actual: 81 });
    expect(gradeLean({ kind: "total", period: "1h", lean: "over" }, fin, close).result).toBe("void");
  });

  it("a side or spread lean is judged against the closing spread", () => {
    // Away lost by 3 with +4.5: the away side covers.
    expect(gradeLean({ kind: "side", period: "game", lean: "away" }, fin, close)).toMatchObject({ result: "hit", actual: -3, line: 4.5, closingPrice: -110 });
    expect(gradeLean({ kind: "margin", period: "game", lean: "home" }, fin, close)).toMatchObject({ result: "miss", line: -4.5 });
    expect(gradeLean({ kind: "side", period: "game", lean: "away" }, fin, { ...close, awaySpread: 3 }).result).toBe("push");
    expect(gradeLean({ kind: "side", period: "game", lean: "away" }, fin, { ...close, awaySpread: null })).toMatchObject({ result: "void", actual: -3 });
  });

  it("a total lean against the closing total, with the side's no-vig chance at close", () => {
    const g = gradeLean({ kind: "total", period: "game", lean: "under" }, fin, close);
    expect(g).toMatchObject({ result: "miss", actual: 157, line: 150.5, closingPrice: -115 });
    expect(g.closingProb!).toBeGreaterThan(0.5);
  });

  it("first half: the margin against half the closing spread (a proxy line) on the half score; the total ungraded", () => {
    // Away won the half by 1; with +4.5 closing the proxy is +2.25: the away side covers it, the home side doesn't.
    expect(gradeLean({ kind: "margin", period: "1h", lean: "away" }, fin, close)).toMatchObject({ result: "hit", actual: 1, line: 2.25 });
    expect(gradeLean({ kind: "margin", period: "1h", lean: "home" }, fin, close)).toMatchObject({ result: "miss", line: -2.25 });
    expect(gradeLean({ kind: "margin", period: "1h", lean: "away" }, fin, { ...close, awaySpread: null })).toMatchObject({ result: "void", actual: 1 });
    expect(gradeLean({ kind: "total", period: "1h", lean: "over" }, fin, close)).toMatchObject({ result: "void", actual: 81 });
    expect(gradeLean({ kind: "margin", period: "1h", lean: "away" }, { ...fin, h1Home: null, h1Away: null }, close).result).toBe("void");
  });

  it("records each category's hit rate with an interval, ROI at the closing price and straight-up wins", () => {
    const r = categoryRecords([
      { key: "efg", surfaced: true, lean: "away", kind: "side", period: "game", result: "hit", actual: 5, closingPrice: -110 },
      { key: "efg", surfaced: false, lean: "home", kind: "side", period: "game", result: "miss", actual: 2, closingPrice: null },
      { key: "efg", surfaced: true, lean: "away", kind: "side", period: "game", result: "push", actual: -4, closingPrice: -110 },
    ]);
    const all = r.find((x) => x.key === "efg" && !x.surfaced)!;
    expect(all).toMatchObject({ graded: 2, hits: 1, pushes: 1, hitRate: 0.5 });
    expect(all.roi!).toBeCloseTo((100 / 110 - 1) / 2, 9);
    expect(all.straightUp).toEqual({ n: 3, wins: 1 }); // away +5 won; home lean on +2 lost; away −4 lost
    expect(r.find((x) => x.key === "efg" && x.surfaced)).toMatchObject({ graded: 1, hits: 1, pushes: 1 });
    expect(wilson(0, 0)).toBeNull();
    const [lo, hi] = wilson(50, 100)!;
    expect(lo).toBeLessThan(0.5);
    expect(hi).toBeGreaterThan(0.5);
  });
});

describe("ESPN slate and lines", () => {
  it("reads home, away, neutral site, conference game, finals and the first-half score", () => {
    const g = parseCbbScoreboard({
      events: [
        {
          id: "401",
          date: "2026-12-05T00:00Z",
          competitions: [
            {
              neutralSite: true,
              conferenceCompetition: true,
              status: { type: { state: "post", completed: true } },
              competitors: [
                { homeAway: "home", score: "80", linescores: [{ value: 40 }, { value: 40 }], team: { displayName: "Duke Blue Devils" } },
                { homeAway: "away", score: "77", linescores: [{ value: 41 }, { value: 36 }], team: { displayName: "Kansas Jayhawks" } },
              ],
            },
          ],
        },
      ],
    });
    expect(g).toEqual([{ eventId: "espn:401", startsAt: "2026-12-05T00:00:00.000Z", home: "Duke Blue Devils", away: "Kansas Jayhawks", homeLocation: "Duke Blue Devils", awayLocation: "Kansas Jayhawks", homeId: "", awayId: "", neutral: true, conference: true, state: "post", completed: true, homeScore: 80, awayScore: 77, h1Home: 40, h1Away: 41, odds: null }]);
  });

  it("freezes the next ET day in the evening run, even when it starts after midnight", () => {
    expect(eveningTarget(new Date("2026-12-08T04:37:00Z"))).toBe("2026-12-08"); // 11:37 pm ET Dec 7
    expect(eveningTarget(new Date("2026-12-08T06:10:00Z"))).toBe("2026-12-08"); // 1:10 am ET Dec 8, a late start
    expect(eveningTarget(new Date("2026-12-08T01:37:00Z"))).toBe("2026-12-08"); // 8:37 pm ET Dec 7
  });

  it("reads the stored lines as one book's away spread and total, DraftKings first", () => {
    const l = linesFromRows([
      { bookKey: "fanduel", market: "spread", period: "game", side: "away", point: 5, priceAmerican: -110 },
      { bookKey: "draftkings", market: "spread", period: "game", side: "home", point: -4.5, priceAmerican: -108 },
      { bookKey: "draftkings", market: "spread", period: "game", side: "away", point: 4.5, priceAmerican: -112 },
      { bookKey: "draftkings", market: "total", period: "game", side: "over", point: 150.5, priceAmerican: -110 },
      { bookKey: "draftkings", market: "total", period: "game", side: "under", point: 150.5, priceAmerican: -110 },
      { bookKey: "draftkings", market: "spread", period: "1h", side: "away", point: 2.5, priceAmerican: -110 },
    ]);
    expect(l).toEqual({ awaySpread: 4.5, postedAwaySpread: 4.5, awayMl: null, homeMl: null, spreadCheck: "unchecked", awaySpreadPrice: -112, homeSpreadPrice: -108, total: 150.5, overPrice: -110, underPrice: -110 });
    expect(linesFromRows([])).toMatchObject({ awaySpread: null, total: null });
  });

  it("freezes every category for a mapped game and skips a game it can't map, saying why", () => {
    const snap = new Map(ALL_STATS.map((s) => [s, [{ ...tr(70, 72, 68), teamSlug: "duke-blue-devils" }, { ...tr(65, 70, 60), teamSlug: "kansas-jayhawks" }]]));
    const game = { eventId: "espn:1", startsAt: "2026-12-05T00:00:00Z", home: "Duke Blue Devils", away: "Kansas Jayhawks", homeLocation: "Duke", awayLocation: "Kansas", homeId: "150", awayId: "2305", neutral: false, conference: null, state: "pre" as const, completed: false, homeScore: null, awayScore: null, h1Home: null, h1Away: null, odds: null };
    const resolve = trResolver(["duke-blue-devils", "kansas-jayhawks"]);
    const { reads } = readsForGame(game, "2026-12-04", snap, resolve, { awaySpread: 6.5, total: 140 });
    expect(reads).toHaveLength(CATEGORIES.length);
    expect(reads[0]).toMatchObject({ category: "spread", awaySlug: "kansas-jayhawks", homeSlug: "duke-blue-devils", linesAtFreeze: { awaySpread: 6.5, total: 140 } });
    expect(reads[0]!.awayComposites[0]).toMatchObject({ stat: "average-scoring-margin", season: 65, venueAvg: 60, composite: 62.5 });
    expect(readsForGame({ ...game, away: "Siena Heights Saints" }, "2026-12-04", snap, resolve, { awaySpread: null, total: null }).skipped).toMatch(/Siena Heights/);
  });
});
