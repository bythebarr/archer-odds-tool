import { describe, expect, it } from "vitest";
import { cbbProjection, findCbbGame, handicap, toHalf } from "./projections";
import type { CbbFrozenRead } from "./daily";

const read = (category: string, matchup: number) => ({ category, matchup }) as unknown as CbbFrozenRead;

describe("cbb projections", () => {
  it("reads the full-game and first-half lines off the frozen categories", () => {
    const p = cbbProjection([read("spread", 4.2), read("total", 141.3), read("h1Spread", 2.1), read("h1Total", 66.8), read("efg", 0.02)]);
    expect(p).toEqual({ game: { awayMargin: 4.2, total: 141.3 }, h1: { awayMargin: 2.1, total: 66.8 } });
  });

  it("leaves a missing or unreadable category null", () => {
    const p = cbbProjection([read("spread", NaN)]);
    expect(p.game.awayMargin).toBeNull();
    expect(p.h1.total).toBeNull();
  });

  it("turns a projected away margin into each side's handicap, to the half point", () => {
    expect(handicap(4.2, "away")).toBe(-4);
    expect(handicap(4.3, "home")).toBe(4.5);
    expect(handicap(-2.6, "away")).toBe(2.5);
    expect(Object.is(handicap(0.1, "away"), 0)).toBe(true);
    expect(toHalf(66.8)).toBe(67);
  });

  it("finds the frozen game by id, else by the two teams", () => {
    const games = [
      { eventId: "espn:1", away: "Duke Blue Devils", home: "UNC Tar Heels" },
      { eventId: "espn:2", away: "Kansas Jayhawks", home: "Baylor Bears" },
    ];
    expect(findCbbGame(games, { id: "espn:2", away: "x", home: "y" })?.eventId).toBe("espn:2");
    expect(findCbbGame(games, { id: "feed-9", away: "duke blue devils", home: "UNC Tar-Heels" })?.eventId).toBe("espn:1");
    expect(findCbbGame(games, { id: "feed-9", away: "Duke", home: "UNC" })).toBeNull();
  });
});
