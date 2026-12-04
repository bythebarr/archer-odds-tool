import { describe, expect, it } from "vitest";
import { canonicalNames, mergeResults } from "./history";
import { formTracker, rateLeague, type Result } from "./ratings";

describe("ESPN → feed names are one-to-one", () => {
  const feed = ["Penn State Nittany Lions", "Siena Saints", "Arkansas St Red Wolves", "Fort Wayne Mastodons"];

  it("keeps an exact name, maps a spelling variant, and never folds a second school into a taken team", () => {
    const m = canonicalNames(
      ["Penn State Nittany Lions", "Penn State Schuylkill Nittany Lions", "Penn State York Nittany Lions", "Siena Saints", "Siena Heights Saints", "Arkansas State Red Wolves", "Purdue Fort Wayne Mastodons"],
      feed
    );
    expect(m.get("Penn State Nittany Lions")).toBe("Penn State Nittany Lions");
    expect(m.get("Penn State Schuylkill Nittany Lions")).toBe("Penn State Schuylkill Nittany Lions");
    expect(m.get("Penn State York Nittany Lions")).toBe("Penn State York Nittany Lions");
    expect(m.get("Siena Heights Saints")).toBe("Siena Heights Saints");
    expect(m.get("Arkansas State Red Wolves")).toBe("Arkansas St Red Wolves");
    expect(m.get("Purdue Fort Wayne Mastodons")).toBe("Fort Wayne Mastodons");
  });

  it("when two ESPN names want one feed team, the closer match gets it", () => {
    const m = canonicalNames(["Arkansas State Red Wolves", "Arkansas-State Red Wolf"], ["Arkansas St Red Wolves"]);
    const winners = [...m].filter(([, v]) => v === "Arkansas St Red Wolves");
    expect(winners).toHaveLength(1);
  });

  it("a branch campus's game no longer lands on the D1 team", () => {
    const d = new Date("2026-11-20T00:00:00Z");
    const merged = mergeResults(
      [],
      [
        { date: d, home: "Penn State Nittany Lions", away: "Penn State Schuylkill Nittany Lions", homeScore: 90, awayScore: 50 },
        { date: new Date("2026-11-22T00:00:00Z"), home: "Penn State Nittany Lions", away: "Siena Saints", homeScore: 70, awayScore: 72 },
      ],
      feed
    );
    expect(merged.map((r) => r.away)).toEqual(["Penn State Schuylkill Nittany Lions", "Siena Saints"]);
  });
});

describe("records are this season's", () => {
  it("counts wins and losses in the league's latest season only, while every game still rates", () => {
    const f = formTracker();
    // Last season (2025-26): 3-0. This season (2026-27): 1-1.
    for (const d of ["2026-01-10", "2026-02-10", "2026-03-10"]) f.add("A", 80, 70, new Date(`${d}T00:00:00Z`));
    f.add("A", 80, 70, new Date("2026-11-10T00:00:00Z"));
    f.add("A", 60, 70, new Date("2026-11-20T00:00:00Z"));
    const form = f.form("A");
    expect(form).toMatchObject({ games: 5, season: 2026, seasonGames: 2, wins: 1, losses: 1 });
    expect(form.last5).toEqual(["L", "W", "W", "W", "W"]);
  });

  it("flows through the league ratings", () => {
    const results: Result[] = [
      { date: new Date("2026-02-01T00:00:00Z"), home: "A", away: "B", homeScore: 80, awayScore: 70 },
      { date: new Date("2026-11-15T00:00:00Z"), home: "B", away: "A", homeScore: 75, awayScore: 70 },
    ];
    const r = rateLeague("points", "basketball", results);
    expect(r.form("A")).toMatchObject({ games: 2, seasonGames: 1, wins: 0, losses: 1 });
  });
});
