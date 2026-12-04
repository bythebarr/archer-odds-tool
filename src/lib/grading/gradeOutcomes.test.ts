import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

const { closingConsensus } = await import("./gradeOutcomes");

const at = (min: number) => new Date(Date.parse("2026-12-04T23:00:00Z") + min * 60_000);

describe("closingConsensus", () => {
  it("takes the modal point and averages the price at it", () => {
    const c = closingConsensus([
      { point: 220.5, priceAmerican: -110, polledAt: at(0) },
      { point: 220.5, priceAmerican: -114, polledAt: at(1) },
      { point: 221.5, priceAmerican: -105, polledAt: at(2) },
    ]);
    expect(c).toEqual({ point: 220.5, priceAmerican: -112, capturedAt: at(2) });
  });

  it("breaks a tie by the most recently polled book, whatever order the rows arrive in (DISTINCT ON returns them by book)", () => {
    // Two books at each number; the freshest quote is at 221.5. Rows in book order, as the query returns them.
    const byBook = [
      { point: 220.5, priceAmerican: -110, polledAt: at(0) }, // "betmgm"
      { point: 221.5, priceAmerican: -108, polledAt: at(5) }, // "draftkings": newest
      { point: 220.5, priceAmerican: -112, polledAt: at(1) }, // "fanduel"
      { point: 221.5, priceAmerican: -110, polledAt: at(2) }, // "pointsbet"
    ];
    expect(closingConsensus(byBook).point).toBe(221.5);
    expect(closingConsensus([...byBook].reverse()).point).toBe(221.5);
    expect(closingConsensus(byBook).capturedAt).toEqual(at(5));
  });

  it("ignores books with no number (moneyline), and doesn't reorder the caller's rows", () => {
    const rows = [
      { point: null, priceAmerican: 150, polledAt: at(0) },
      { point: null, priceAmerican: 140, polledAt: at(3) },
    ];
    const c = closingConsensus(rows);
    expect(c.point).toBeNull();
    expect(c.capturedAt).toEqual(at(3));
    expect(rows[0].polledAt).toEqual(at(0));
  });
});
