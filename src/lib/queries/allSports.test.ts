import { describe, expect, it } from "vitest";
import { dropEspnTwins } from "./allSports";

describe("dropEspnTwins", () => {
  it("keeps the feed's copy of a game ESPN also lists, and ESPN's games the feed doesn't", () => {
    const t = new Date("2026-10-31T15:00:00Z");
    const events = [
      { id: "espn:1", leagueId: "soccer/epl", startsAt: t, home: "AFC Bournemouth", away: "Leeds United" },
      { id: "toa:x", leagueId: "soccer/epl", startsAt: new Date(t.getTime() + 3_600_000), home: "Bournemouth", away: "Leeds United" },
      { id: "espn:2", leagueId: "soccer/epl", startsAt: t, home: "Arsenal", away: "Chelsea" },
    ];
    expect(dropEspnTwins(events).map((e) => e.id)).toEqual(["toa:x", "espn:2"]);
  });

  it("keeps ESPN's copy instead when only it carries prices (a feed that lists fixtures but isn't priced)", () => {
    const t = new Date("2026-12-04T23:00:00Z");
    const line = [{}];
    const events = [
      { id: "toa:a", leagueId: "basketball/ncaab", startsAt: t, home: "Arkansas St Red Wolves", away: "Troy Trojans", lines: [] },
      { id: "espn:a", leagueId: "basketball/ncaab", startsAt: t, home: "Arkansas State Red Wolves", away: "Troy Trojans", lines: line },
      // Both priced: the feed keeps it, as before.
      { id: "toa:b", leagueId: "basketball/ncaab", startsAt: t, home: "Duke Blue Devils", away: "Kansas Jayhawks", lines: line },
      { id: "espn:b", leagueId: "basketball/ncaab", startsAt: t, home: "Duke Blue Devils", away: "Kansas Jayhawks", lines: line },
      // Neither priced: the feed keeps it, as before.
      { id: "toa:c", leagueId: "basketball/ncaab", startsAt: t, home: "UCLA Bruins", away: "USC Trojans", lines: [] },
      { id: "espn:c", leagueId: "basketball/ncaab", startsAt: t, home: "UCLA Bruins", away: "USC Trojans", lines: [] },
    ];
    expect(dropEspnTwins(events).map((e) => e.id)).toEqual(["espn:a", "toa:b", "toa:c"]);
  });

  it("matches the twin when the feed and ESPN list home and away the other way round", () => {
    const t = new Date("2026-12-04T23:00:00Z");
    const events = [
      { id: "toa:g", leagueId: "basketball/ncaab", startsAt: t, home: "Grambling St Tigers", away: "Tennessee St Tigers", lines: [] },
      { id: "espn:g", leagueId: "basketball/ncaab", startsAt: t, home: "Tennessee State Tigers", away: "Grambling Tigers", lines: [{}] },
    ];
    expect(dropEspnTwins(events).map((e) => e.id)).toEqual(["espn:g"]);
  });
});
