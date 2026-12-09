import { describe, expect, it } from "vitest";
import { cbbPlays, gapLabel, gapPercent, gradePlays, pickLabel, PLAY_TIERS, playsForGame, roi110, winRate, type PlayGame } from "./plays";
import { slateOdds, parseCbbScoreboard } from "./espnSlate";
import type { FourFactorsRead } from "./fourFactors";

const read = (awayMargin: number, total: number) => ({ projection: { possessions: 68, awayPts: (total + awayMargin) / 2, homePts: (total - awayMargin) / 2, awayMargin, total } }) as unknown as FourFactorsRead;
const game = (o: Partial<PlayGame> & { awayMargin: number; total: number }): PlayGame => ({
  eventId: "espn:1",
  startsAt: "2026-12-08T23:30:00Z",
  away: "Alabama Crimson Tide",
  home: "Houston Cougars",
  neutral: false,
  line: { awaySpread: 10.5, total: 155.5 },
  open: null,
  read: read(o.awayMargin, o.total),
  ...o,
});

describe("slate odds", () => {
  it("reads DraftKings' opening and current lines from the scoreboard, current falling back to the open", () => {
    expect(
      slateOdds({
        pointSpread: { home: { open: { line: "-5.5" }, close: { line: "-4.5" } }, away: { open: { line: "+5.5" }, close: { line: "+4.5" } } },
        total: { over: { open: { line: "o149.5" }, close: { line: "o151" } }, under: { open: { line: "u149.5" } } },
      })
    ).toMatchObject({ open: { awaySpread: 5.5, total: 149.5 }, current: { awaySpread: 4.5, total: 151 }, check: { open: "unchecked", current: "unchecked" } });
    expect(slateOdds({ pointSpread: { home: { open: { line: "PK" } } } })).toMatchObject({ open: { awaySpread: 0, total: null }, current: { awaySpread: 0, total: null } });
    expect(slateOdds({})).toBeNull();
    expect(slateOdds(undefined)).toBeNull();
  });

  it("puts them on each game", () => {
    const [g] = parseCbbScoreboard({
      events: [
        {
          id: "9",
          date: "2026-12-08T23:30Z",
          competitions: [
            {
              status: { type: { state: "pre", completed: false } },
              odds: [{ pointSpread: { away: { open: { line: "-2.5" }, close: { line: "-3" } } } }],
              competitors: [
                { homeAway: "home", team: { id: "1", displayName: "Home U" } },
                { homeAway: "away", team: { id: "2", displayName: "Away U" } },
              ],
            },
          ],
        },
      ],
    });
    expect(g!.odds).toMatchObject({ open: { awaySpread: -2.5, total: null }, current: { awaySpread: -3, total: null } });
  });
});

describe("best plays", () => {
  it("takes the side v4 likes when it sits 4+ off the spread, in the first tier it fits", () => {
    // Line: away +10.5 (away margin −10.5). v4: away loses by 3 → 7.5 points toward the away side.
    const [p] = playsForGame(game({ awayMargin: -3, total: 155 }));
    expect(p).toMatchObject({ side: "away", line: 10.5, model: 3, tier: { key: "spread6" } });
    expect(p!.gap).toBeCloseTo(7.5);
    expect(playsForGame(game({ awayMargin: -3, total: 155, neutral: true }))[0]!.tier.key).toBe("neutral6");
    // 5 points toward home: home −10.5 against ours −15.5.
    expect(playsForGame(game({ awayMargin: -15.5, total: 155 }))[0]).toMatchObject({ side: "home", line: -10.5, model: -15.5, tier: { key: "spread4" } });
    // 2 points off: nothing.
    expect(playsForGame(game({ awayMargin: -12.5, total: 155 }))).toEqual([]);
  });

  it("calls totals 6+ off, over or under", () => {
    expect(playsForGame(game({ awayMargin: -10.5, total: 162 }))[0]).toMatchObject({ side: "over", line: 155.5, tier: { key: "total6" } });
    expect(playsForGame(game({ awayMargin: -10.5, total: 149 }))[0]).toMatchObject({ side: "under", tier: { key: "total6" } });
    expect(playsForGame(game({ awayMargin: -10.5, total: 160 }))).toEqual([]);
  });

  it("shows the open and how far the line has moved toward the play", () => {
    // Away opened +12.5, now +10.5: the market gives the away side fewer points, a move toward an away play.
    const p = playsForGame(game({ awayMargin: -3, total: 155, open: { awaySpread: 12.5, total: 150 } }))[0]!;
    expect(p).toMatchObject({ side: "away", open: 12.5, moved: 2 });
    // Away opened +8.5, now +10.5: toward the home side, against an away play, and toward a home play.
    expect(playsForGame(game({ awayMargin: -3, total: 155, open: { awaySpread: 8.5, total: 150 } }))[0]).toMatchObject({ side: "away", moved: -2 });
    expect(playsForGame(game({ awayMargin: -17, total: 155, open: { awaySpread: 8.5, total: 150 } }))[0]).toMatchObject({ side: "home", open: -8.5, line: -10.5, moved: 2 });
    // Over: total opened 150, now 155.5: toward it.
    expect(playsForGame(game({ awayMargin: -10.5, total: 163, open: { awaySpread: 10.5, total: 150 } }))[0]).toMatchObject({ side: "over", moved: 5.5 });
  });

  it("orders the slate best tier first, then the widest gap", () => {
    const plays = cbbPlays([
      game({ eventId: "a", awayMargin: -15, total: 155 }),
      game({ eventId: "b", awayMargin: -3, total: 155 }),
      game({ eventId: "c", awayMargin: -1, total: 155, neutral: true }),
      game({ eventId: "d", awayMargin: 0, total: 155 }),
    ]);
    expect(plays.map((p) => `${p.eventId}:${p.tier.key}`)).toEqual(["c:neutral6", "d:spread6", "b:spread6", "a:spread4"]);
  });

  it("labels picks", () => {
    expect(pickLabel({ side: "away", line: 10.5, away: "Alabama", home: "Houston" })).toBe("Alabama +10.5");
    expect(pickLabel({ side: "home", line: -3, away: "Alabama", home: "Houston" })).toBe("Houston −3");
    expect(pickLabel({ side: "home", line: 0, away: "Alabama", home: "Houston" })).toBe("Houston PK");
    expect(pickLabel({ side: "under", line: 141.5, away: "A", home: "H" })).toBe("Under 141.5");
  });

  it("grades frozen plays at the frozen line and at the close, and counts moves toward them", () => {
    const recs = gradePlays([
      // Away +10.5 play; lost by 8: covers. Close +9.5: moved toward it, still covers.
      { game: game({ awayMargin: -3, total: 155 }), close: { awaySpread: 9.5, total: 155.5 }, final: { margin: -8, total: 150 } },
      // Away +10.5 play; lost by 10: covers at 10.5, pushes at the close 10.
      { game: game({ awayMargin: -3, total: 155 }), close: { awaySpread: 10, total: 155.5 }, final: { margin: -10, total: 150 } },
      // Over 155.5 play; 150 scored: loses. Close 158: toward it.
      { game: game({ awayMargin: -10.5, total: 163 }), close: { awaySpread: 10.5, total: 158 }, final: { margin: -10, total: 150 } },
    ]);
    const s6 = recs.find((r) => r.key === "spread6")!;
    expect(s6.posted).toEqual({ w: 2, l: 0, p: 0 });
    expect(s6.close).toEqual({ w: 1, l: 0, p: 1 });
    expect(s6.moved).toEqual({ toward: 2, of: 2 });
    const t6 = recs.find((r) => r.key === "total6")!;
    expect(t6.posted).toEqual({ w: 0, l: 1, p: 0 });
    expect(t6.moved).toEqual({ toward: 1, of: 1 });
  });

  it("carries tier records that add up", () => {
    for (const t of PLAY_TIERS) {
      expect(t.seasons.reduce((a, s) => a + s.w, 0)).toBe(t.atOpen.w);
      expect(t.seasons.reduce((a, s) => a + s.l, 0)).toBe(t.atOpen.l);
      expect(t.moved.toward).toBeLessThanOrEqual(t.moved.of);
    }
    expect(winRate({ w: 3, l: 1 })).toBe(0.75);
    expect(roi110({ w: 11, l: 10 })).toBeCloseTo(0);
    expect(winRate({ w: 0, l: 0 })).toBeNull();
  });
});

describe("the gap as a share of the line", () => {
  it("divides the gap by the line's size, and skips a pick'em", () => {
    expect(gapPercent(9, -27)).toBe(33);
    expect(gapPercent(2, 4)).toBe(50);
    expect(gapPercent(9, 150)).toBe(6);
    expect(gapPercent(1.5, 0)).toBeNull();
    expect(gapLabel(9, 27)).toBe("9.0 pts · 33% of the line");
    expect(gapLabel(1.5, 0)).toBe("1.5 pts");
  });
});
