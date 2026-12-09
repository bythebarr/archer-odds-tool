import { describe, expect, it } from "vitest";
import { checkSpread, moneylineMargin, noVigAway, normInv, usableSpread } from "./lineIntegrity";
import { slateOdds } from "./espnSlate";
import { linesFromRows } from "./lines";

describe("line integrity: a spread against the moneyline quoted with it", () => {
  it("inverts the normal CDF", () => {
    expect(normInv(0.5)).toBeCloseTo(0, 9);
    expect(normInv(0.975)).toBeCloseTo(1.959964, 5);
    expect(normInv(0.01)).toBeCloseTo(-2.326348, 5);
    expect(normInv(0)).toBe(-Infinity);
  });

  it("reads the moneyline's margin from the no-vig chance", () => {
    expect(noVigAway(-110, -110)).toBeCloseTo(0.5);
    // Away −325 / home +260: away ~75% → favored by ~7-8.
    expect(moneylineMargin(-325, 260)).toBeGreaterThan(7);
    expect(moneylineMargin(-325, 260)).toBeLessThan(8.5);
  });

  it("passes a spread that agrees with its moneyline", () => {
    expect(checkSpread(-7.5, -325, 260)).toBe("ok"); // away favored on both
    expect(checkSpread(6.5, 240, -300)).toBe("ok");
  });

  it("flags a swapped spread (teams reversed) as contradicted", () => {
    // Moneyline: away a big favorite (~margin +8). Spread posted with the home side favored by 7.5.
    expect(checkSpread(7.5, -325, 260)).toBe("contradicted");
    expect(checkSpread(-9, 400, -550)).toBe("contradicted");
  });

  it("keeps a near-pick'em disagreement as a timing mismatch, not an error", () => {
    // Spread: away −1.5. Moneyline: home a slight favorite. Flipping fits no better by 2 points.
    expect(checkSpread(-1.5, 105, -125)).toBe("mismatch");
  });

  it("treats a pick'em on either side as consistent, and missing prices as unchecked", () => {
    expect(checkSpread(0, -150, 130)).toBe("ok");
    expect(checkSpread(-3, -110, -110)).toBe("ok");
    expect(checkSpread(-3, null, 120)).toBe("unchecked");
    expect(checkSpread(null, -150, 130)).toBe("unchecked");
    expect(checkSpread(-3, 50, 120)).toBe("unchecked"); // not an American price
  });

  it("never flips a contradicted spread: it becomes unavailable", () => {
    expect(usableSpread(7.5, "contradicted")).toBeNull();
    expect(usableSpread(-1.5, "mismatch")).toBe(-1.5);
    expect(usableSpread(-1.5, "ok")).toBe(-1.5);
  });
});

describe("ingestion check", () => {
  const ml = (away: string, home: string) => ({ away: { open: { odds: away } }, home: { open: { odds: home } } });

  it("nulls a contradicted opening spread on the scoreboard but keeps the posted number, the total and the close", () => {
    const o = slateOdds({
      moneyline: { away: { open: { odds: "-325" }, close: { odds: "-300" } }, home: { open: { odds: "+260" }, close: { odds: "+240" } } },
      pointSpread: { away: { open: { line: "+7.5" }, close: { line: "-7" } } },
      total: { over: { open: { line: "o140.5" } } },
    })!;
    expect(o.check).toEqual({ open: "contradicted", current: "ok" });
    expect(o.open).toEqual({ awaySpread: null, total: 140.5 });
    expect(o.posted).toEqual({ open: 7.5, current: -7 });
    expect(o.current).toEqual({ awaySpread: -7, total: 140.5 });
    expect(o.moneyline.open).toEqual({ away: -325, home: 260 });
  });

  it("checks the current spread against the open's moneyline when no close is posted", () => {
    const o = slateOdds({ moneyline: ml("-325", "+260"), pointSpread: { away: { open: { line: "+7.5" } } } })!;
    expect(o.check.current).toBe("contradicted");
    expect(o.current.awaySpread).toBeNull();
  });

  it("checks the poll's stored spread against the same book's moneyline", () => {
    const rows = [
      { bookKey: "draftkings", market: "spread", period: "game", side: "away", point: 7.5, priceAmerican: -110 },
      { bookKey: "draftkings", market: "spread", period: "game", side: "home", point: -7.5, priceAmerican: -110 },
      { bookKey: "draftkings", market: "ml", period: "game", side: "away", point: 0, priceAmerican: -325 },
      { bookKey: "draftkings", market: "ml", period: "game", side: "home", point: 0, priceAmerican: 260 },
    ];
    expect(linesFromRows(rows)).toMatchObject({ awaySpread: null, postedAwaySpread: 7.5, spreadCheck: "contradicted", awayMl: -325, homeMl: 260 });
    // Another book's moneyline is not the spread's own quote: unchecked.
    const other = rows.map((r) => (r.market === "ml" ? { ...r, bookKey: "fanduel" } : r));
    expect(linesFromRows(other)).toMatchObject({ awaySpread: 7.5, spreadCheck: "unchecked" });
  });
});

describe("rebuilt records (contradicted openers out, 2026-12-09)", async () => {
  const { PLAY_TIERS } = await import("./plays");
  const { CONFIDENCE } = await import("./leans");
  const { H1_PLAY_TIERS, H1_CONFIDENCE } = await import("./h1");
  const tier = (k: string) => PLAY_TIERS.find((t) => t.key === k)!;
  const bin = (bins: typeof CONFIDENCE, min: number, neutral: boolean | null) => bins.find((b) => b.kind === "spread" && b.min === min && b.neutral === neutral)!;

  it("carries the corrected tier records", () => {
    expect(tier("neutral6").atOpen).toEqual({ w: 18, l: 10 });
    expect(tier("spread6").atOpen).toEqual({ w: 84, l: 49 });
    expect(tier("spread4").atOpen).toEqual({ w: 268, l: 177 });
    expect(H1_PLAY_TIERS.find((t) => t.key === "h1neutral6")!.atOpen).toEqual({ w: 16, l: 12 });
  });

  it("keeps tiers, seasons and confidence bins consistent with each other", () => {
    for (const t of [...PLAY_TIERS, ...H1_PLAY_TIERS]) {
      const s = t.seasons.reduce((a, x) => ({ w: a.w + x.w, l: a.l + x.l }), { w: 0, l: 0 });
      expect(s).toEqual(t.atOpen);
    }
    // The 6+ tiers are the 6+ bins (one tier per game, same open, same grading).
    const pick = (b: { w: number; l: number }) => ({ w: b.w, l: b.l });
    expect(pick(bin(CONFIDENCE, 6, true))).toEqual(tier("neutral6").atOpen);
    expect(pick(bin(CONFIDENCE, 6, null))).toEqual(tier("spread6").atOpen);
    expect(pick(bin(H1_CONFIDENCE, 6, true))).toEqual(H1_PLAY_TIERS.find((t) => t.key === "h1neutral6")!.atOpen);
    expect(pick(bin(H1_CONFIDENCE, 6, null))).toEqual(H1_PLAY_TIERS.find((t) => t.key === "h1spread6")!.atOpen);
    // Spread 4–6 tier = both 4–6 bins (neutral and not).
    const n46 = bin(CONFIDENCE, 4, true);
    const o46 = bin(CONFIDENCE, 4, null);
    expect({ w: n46.w + o46.w, l: n46.l + o46.l }).toEqual(tier("spread4").atOpen);
  });
});
