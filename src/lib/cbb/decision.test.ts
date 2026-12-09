import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
const { decisionSelections, gradeDecision, clv, quoteStatus, unitProfit, noVig, normCdf, STALE_AFTER_MINUTES, MARGIN_SIGMA } = await import("./decision");
const { decisionQuote, decisionPredictions, closingQuoteOf, slateQuote } = await import("./decisionTrack");
const { COHORTS_V1, closeMember, inSet } = await import("./cohorts");
const { evaluate, classify, lookAlpha, spent, CHECKPOINTS, maxDrawdown, concentration, clusteredRoiCi, betOf, closeBetOf } = await import("./decisionEval");
const { slateOdds } = await import("./espnSlate");
import type { DecisionQuote, DecisionSelection, Quote } from "./decision";
import type { Bet, LedgerRow } from "./decisionEval";
import type { FourFactorsRead } from "./fourFactors";

const NOW = new Date("2026-12-10T15:37:00Z");
const read = (awayMargin: number, total: number) => ({ projection: { possessions: 68, awayPts: (total + awayMargin) / 2, homePts: (total - awayMargin) / 2, awayMargin, total }, version: "cbb-4f-v6" }) as unknown as FourFactorsRead;
const game = (o: Partial<{ neutral: boolean; eventId: string; startsAt: string }> = {}) => ({ eventId: "espn:1", startsAt: "2026-12-11T00:00:00Z", season: "2026-27", neutral: false, away: "Away U", home: "Home U", ...o });
const quote = (o: Partial<DecisionQuote> = {}): DecisionQuote => ({
  source: "poll",
  provider: "ESPN/DraftKings",
  book: "draftkings",
  quotedAt: "2026-12-10T15:00:00.000Z",
  fetchedAt: NOW.toISOString(),
  ageMinutes: 37,
  awaySpread: 7.5, // home favored by 7.5
  awaySpreadPrice: -110,
  homeSpreadPrice: -110,
  total: 145.5,
  overPrice: -105,
  underPrice: -115,
  awayMl: 280,
  homeMl: -350,
  spreadCheck: "ok",
  postedAwaySpread: 7.5,
  ...o,
});
const meta = { modelVersion: "cbb-4f-v6@abc1234", generatedAt: NOW, publishedAt: NOW, h1Share: { margin: 0.535, total: 0.468 } };
const sel = (q = quote(), m = -2, t = 150, g = game(), open: Quote | null = null) => decisionSelections(g, read(m, t), q, open, meta);
const by = (xs: DecisionSelection[], market: string) => xs.find((x) => x.market === market)!;

describe("decision records", () => {
  it("logs every eligible selection with the quote on offer, priced", () => {
    const xs = sel();
    expect(xs.map((x) => x.market)).toEqual(["spread", "total", "moneyline", "h1spread", "h1total"]);
    const s = by(xs, "spread");
    // Model: away loses by 2; line: away +7.5 → 5.5 points toward the away side.
    expect(s).toMatchObject({ side: "away", line: 7.5, modelLine: 2, american: -110, quoteStatus: "fresh", role: "underdog", location: "away", bookFavMargin: 7.5, modelFavMargin: 2, tier: "spread4" });
    expect(s.gap).toBeCloseTo(5.5);
    expect(s.decimal).toBeCloseTo(1.909, 3);
    expect(s.noVig).toBeCloseTo(0.5);
    expect(s.modelProb).toBeCloseTo(normCdf(5.5 / MARGIN_SIGMA));
    expect(s.confidence).toMatchObject({ label: "Solid", n: 360 });
    expect(s.schema).toBe("cbb-decision-v1");
    expect(s.slate).toBe("2026-12-10"); // 7 pm ET Dec 10
    const t = by(xs, "total");
    expect(t).toMatchObject({ side: "over", line: 145.5, american: -105, role: null });
    expect(t.noVig!).toBeLessThan(0.5); // −105 vs −115: the over is the cheaper side
  });

  it("classifies favorite and underdog by the market, and venue by the site", () => {
    // Model loves the home favorite: home by 14 vs the line's 7.5.
    const s = by(sel(quote(), -14), "spread");
    expect(s).toMatchObject({ side: "home", line: -7.5, role: "favorite", location: "home" });
    expect(by(sel(quote(), -14, 150, game({ neutral: true })), "spread").location).toBe("neutral");
    expect(by(sel(quote({ awaySpread: 0, postedAwaySpread: 0 }), 3), "spread").role).toBe("pickem");
    // No spread: the moneyline decides the favorite.
    expect(by(sel(quote({ awaySpread: null, postedAwaySpread: null })), "moneyline").role).toBe("underdog");
  });

  it("takes the moneyline side whose model chance beats the no-vig chance", () => {
    const ml = by(sel(quote(), -2), "moneyline");
    // Away +280: no-vig ~22%; the model (away loses by 2) has ~43%.
    expect(ml).toMatchObject({ side: "away", american: 280, role: "underdog" });
    expect(ml.modelProb!).toBeGreaterThan(ml.noVig!);
    expect(by(sel(quote(), -20), "moneyline").side).toBe("home");
  });

  it("marks quotes fresh, stale, missing and unavailable", () => {
    expect(quoteStatus(true, 10)).toBe("fresh");
    expect(quoteStatus(true, STALE_AFTER_MINUTES + 1)).toBe("stale");
    expect(quoteStatus(true, null)).toBe("fresh"); // the scoreboard's current quote at fetch
    expect(quoteStatus(false, 10)).toBe("missing");
    expect(by(sel(quote({ ageMinutes: 600 })), "spread").quoteStatus).toBe("stale");
    // No spread posted (or a contradicted one): logged, no side, "missing".
    const none = by(sel(quote({ awaySpread: null })), "spread");
    expect(none).toMatchObject({ side: null, quoteStatus: "missing", american: null });
    expect(by(sel(quote({ awayMl: null })), "moneyline").quoteStatus).toBe("missing");
    // First halves: never a real quote.
    for (const m of ["h1spread", "h1total"]) expect(by(sel(), m)).toMatchObject({ quoteStatus: "unavailable", american: null, line: null });
  });

  it("reads the open for the same side", () => {
    const open: Quote = { ...quote(), awaySpread: 9, awaySpreadPrice: -112, homeSpreadPrice: -108 };
    expect(by(sel(quote(), -2, 150, game(), open), "spread").open).toEqual({ line: 9, american: -112, check: "ok" });
  });
});

describe("decision quotes", () => {
  const rows = (polledAt: Date) => [
    { eventId: "espn:1", bookKey: "draftkings", market: "spread", period: "game", side: "away", point: 7.5, priceAmerican: -108, polledAt },
    { eventId: "espn:1", bookKey: "draftkings", market: "spread", period: "game", side: "home", point: -7.5, priceAmerican: -112, polledAt },
    { eventId: "espn:1", bookKey: "draftkings", market: "ml", period: "game", side: "away", point: 0, priceAmerican: 280, polledAt },
    { eventId: "espn:1", bookKey: "draftkings", market: "ml", period: "game", side: "home", point: 0, priceAmerican: -350, polledAt },
  ];

  it("takes the poll's rows with their age, else the scoreboard with no time of its own", () => {
    const q = decisionQuote(rows(new Date(NOW.getTime() - 4 * 3_600_000)), null, NOW);
    expect(q).toMatchObject({ source: "poll", book: "draftkings", awaySpread: 7.5, awaySpreadPrice: -108, awayMl: 280, spreadCheck: "ok" });
    expect(q.ageMinutes).toBeCloseTo(240);
    const o = slateOdds({ pointSpread: { away: { open: { line: "+8", odds: "-110" }, close: { line: "+7.5", odds: "-105" } }, home: { close: { line: "-7.5", odds: "-115" } } } });
    const s = decisionQuote([], o, NOW);
    expect(s).toMatchObject({ source: "slate", quotedAt: null, ageMinutes: null, awaySpread: 7.5, awaySpreadPrice: -105, homeSpreadPrice: -115 });
    expect(slateQuote(o, "open")).toMatchObject({ awaySpread: 8, awaySpreadPrice: -110 });
    expect(decisionQuote([], null, NOW)).toMatchObject({ source: null, awaySpread: null });
  });

  it("builds one ledger row per selection, keyed so a selection can't repeat within a run", () => {
    const g = { eventId: "espn:1", startsAt: "2026-12-11T00:00:00Z", home: "H", away: "A", neutral: false, odds: null } as never;
    const { inputs } = decisionPredictions([{ game: g, read: read(-2, 150), season: "2026-27" }], rows(NOW), { modelVersion: "cbb-4f-v6@x", now: NOW });
    const keys = inputs.map((p) => `${p.marketKey}|${p.selectionKey}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual(["cbbdec:spread|away", "cbbdec:total|none", "cbbdec:moneyline|away", "cbbdec:h1spread|away", "cbbdec:h1total|none"]);
    expect(inputs[0]!.marketSnapshot).toMatchObject({ quoteSource: "poll", american: -108 });
  });

  it("finds the close in the last poll before tip, else the finished game's scoreboard", () => {
    const start = new Date("2026-12-11T00:00:00Z");
    const c = closingQuoteOf(rows(new Date("2026-12-10T23:00:00Z")), start, undefined)!;
    expect(c).toMatchObject({ source: "poll", awaySpread: 7.5 });
    expect(closingQuoteOf(rows(new Date("2026-12-11T01:00:00Z")), start, undefined)).toBeNull(); // after tip: not a close
  });
});

describe("settlement", () => {
  const s = () => by(sel(), "spread"); // away +7.5 at −110
  const close = (o: Partial<Quote> = {}) => ({ ...quote(), awaySpread: 6, awaySpreadPrice: -110, homeSpreadPrice: -110, quotedAt: new Date("2026-12-10T23:50:00Z"), ...o });

  it("grades at the decision's number: win, loss and push", () => {
    expect(gradeDecision(s(), { awayScore: 70, homeScore: 75 }, null).result).toBe("hit"); // lost by 5 < 7.5
    expect(gradeDecision(s(), { awayScore: 60, homeScore: 75 }, null).result).toBe("miss");
    const push = by(sel(quote({ awaySpread: 7, postedAwaySpread: 7 })), "spread");
    expect(gradeDecision(push, { awayScore: 68, homeScore: 75 }, null).result).toBe("push");
    expect(unitProfit("push", -110)).toBe(0);
  });

  it("voids an unfinished game and any unpriced selection", () => {
    expect(gradeDecision(s(), null, null).result).toBe("void");
    expect(gradeDecision(by(sel(), "h1spread"), { awayScore: 70, homeScore: 75 }, null).result).toBe("void");
    expect(gradeDecision(by(sel(quote({ awaySpread: null })), "spread"), { awayScore: 70, homeScore: 75 }, null).result).toBe("void");
  });

  it("records the side's closing number and price, and closing-line value", () => {
    const g = gradeDecision(s(), { awayScore: 70, homeScore: 75 }, close());
    expect(g).toMatchObject({ closingLine: 6, closingPrice: -110, closingProb: 0.5 });
    expect(g.closingQuote).toMatchObject({ awaySpread: 6 });
    // Took +7.5, closed +6: 1.5 points of CLV; at +7.5 the close's market has the side over 50%.
    const c = clv(s(), g);
    expect(c.points).toBeCloseTo(1.5);
    expect(c.prob!).toBeCloseTo(normCdf(1.5 / MARGIN_SIGMA) - 0.5, 6);
    // A move away from the side is negative.
    expect(clv(s(), gradeDecision(s(), { awayScore: 70, homeScore: 75 }, close({ awaySpread: 9 }))).points).toBeCloseTo(-1.5);
    // Totals: an over at 145.5 that closed 147 gained 1.5.
    const t = by(sel(), "total");
    expect(clv(t, gradeDecision(t, { awayScore: 75, homeScore: 75 }, close({ total: 147 }))).points).toBeCloseTo(1.5);
  });

  it("does the money math at the real price", () => {
    expect(unitProfit("hit", -110)).toBeCloseTo(0.90909, 4);
    expect(unitProfit("hit", 280)).toBeCloseTo(2.8);
    expect(unitProfit("miss", 280)).toBe(-1);
    expect(noVig(-110, -110)).toBeCloseTo(0.5);
    expect(noVig(280, -350)!).toBeCloseTo((100 / 380) / (100 / 380 + 350 / 450), 6);
  });
});

describe("cohorts", () => {
  const C = (k: string) => COHORTS_V1.cohorts.find((c) => c.key === k)!;

  it("are frozen with an activation time and a model version", () => {
    expect(COHORTS_V1).toMatchObject({ version: "cbb-cohorts-v1", modelVersion: "cbb-4f-v6", activatedAt: "2026-12-10T05:00:00.000Z" });
    expect(COHORTS_V1.cohorts.filter((c) => c.primary).map((c) => c.key)).toEqual(["A", "B", "C", "D", "E", "F", "G"]);
    const s = by(sel(), "spread");
    expect(inSet(COHORTS_V1, s)).toBe(true);
    // Before activation, or from another model version: not in the set.
    expect(inSet(COHORTS_V1, { ...s, publishedAt: "2026-12-09T23:00:00.000Z" })).toBe(false);
    expect(inSet(COHORTS_V1, { ...s, modelVersion: "cbb-4f-v7@abc" })).toBe(false);
  });

  it("sorts selections by the decision-time gap and the book's favorite", () => {
    const s = by(sel(), "spread"); // underdog, gap 5.5, book fav margin 7.5, ARCHR 2 for the same team
    expect(["A", "B", "C", "D", "E", "F"].filter((k) => C(k).member(s))).toEqual(["A", "B", "D", "E"]);
    const neutral = by(sel(quote(), -2, 150, game({ neutral: true })), "spread");
    expect(C("F").member(neutral)).toBe(true);
    expect(C("F").member(by(sel(quote({ spreadCheck: "mismatch" }), -2, 150, game({ neutral: true })), "spread"))).toBe(false);
    const wide = by(sel(quote(), 0), "spread"); // gap 7.5, ARCHR has the underdog winning: D but not E
    expect(["A", "B", "C", "D", "E"].filter((k) => C(k).member(wide))).toEqual(["A", "C", "D"]);
    const small = by(sel(quote(), -5), "spread"); // gap 2.5
    expect(C("A").member(small)).toBe(false);
    expect(C("ctl-spread-lt4").member(small)).toBe(true);
    expect(C("ctl-h1").member(by(sel(), "h1spread"))).toBe(false); // no real quote, never priced
  });

  it("keeps the close out of decision-time membership (G alone uses it)", () => {
    const s = by(sel(), "spread");
    const before = COHORTS_V1.cohorts.filter((c) => c.timing === "decision").map((c) => c.member(s));
    // Membership is a function of the frozen selection only: the close can't change it.
    const after = COHORTS_V1.cohorts.filter((c) => c.timing === "decision").map((c) => c.member(JSON.parse(JSON.stringify(s))));
    expect(after).toEqual(before);
    // G: model away −2 against a close of +7 → 5 points toward the away side.
    expect(closeMember(s, 7)).toEqual({ side: "away", line: 7, gap: 5 });
    expect(closeMember(s, 10.5)).toBeNull(); // 8.5 off
    expect(closeMember(s, 3)).toBeNull(); // 1 off
  });
});

describe("evaluation", () => {
  const bet = (i: number, result: Bet["result"], slate = `2026-12-${String(10 + (i % 15)).padStart(2, "0")}`, american = -110): Bet => ({
    id: `b${i}`,
    slate,
    season: "2026-27",
    version: "cbb-4f-v6",
    publishedAt: `2026-12-10T15:${String(i % 60).padStart(2, "0")}:00.000Z#${String(i).padStart(4, "0")}`,
    result,
    american,
    profit: unitProfit(result, american),
    implied: 110 / 210,
    noVig: 0.5,
    modelProb: 0.55,
    clvPoints: 0.5,
    clvProb: 0.01,
    atOpen: null,
    atClose: null,
    openToDecision: null,
  });

  it("spends the error rate across the looks (O'Brien–Fleming type), summing to 5%", () => {
    const total = CHECKPOINTS.reduce((a, c) => a + lookAlpha(c), 0);
    expect(total).toBeCloseTo(0.05, 6);
    expect(spent(1)).toBeCloseTo(0.05, 6);
    // Early looks get almost nothing.
    expect(lookAlpha(50)).toBeLessThan(1e-6);
    expect(lookAlpha(500)).toBeGreaterThan(lookAlpha(300));
  });

  it("classifies at the latest checkpoint from that many bets only", () => {
    expect(classify(Array.from({ length: 49 }, (_, i) => bet(i, "hit")), { primaries: 7, seed: "x" }).status).toBe("Collecting data");
    // 60% at −110 over 200 bets across 15 slates: promising, not validated at this look.
    const mixed = Array.from({ length: 200 }, (_, i) => bet(i, i % 5 < 3 ? "hit" : "miss"));
    const c = classify(mixed, { primaries: 7, seed: "x" });
    expect(c.checkpoint).toBe(200);
    expect(["Promising but unvalidated", "Inconclusive"]).toContain(c.status);
    expect(c.status).not.toBe("Validated");
    // Losing clearly: rejected once 100 bets are in.
    const losing = Array.from({ length: 120 }, (_, i) => bet(i, i % 10 < 3 ? "hit" : "miss"));
    expect(classify(losing, { primaries: 7, seed: "x" })).toMatchObject({ checkpoint: 100, status: "Rejected" });
  });

  it("validates only with a strong, spread-out record", () => {
    const strong = Array.from({ length: 500 }, (_, i) => bet(i, i % 10 < 7 ? "hit" : "miss", `s${Math.floor(i / 12)}`));
    expect(classify(strong, { primaries: 7, seed: "x" }).status).toBe("Validated");
    // The same profit piled on one slate fails the concentration rule.
    const piled = Array.from({ length: 500 }, (_, i) => (i < 150 ? bet(i, "hit", "big", 900) : bet(i, i % 2 ? "hit" : "miss", `s${i % 40}`, -110)));
    expect(concentration(piled).topSlateShare!).toBeGreaterThan(0.25);
    expect(classify(piled, { primaries: 7, seed: "x" }).status).not.toBe("Validated");
  });

  it("measures drawdown and a reproducible slate-clustered interval", () => {
    const xs = [bet(0, "hit"), bet(1, "miss"), bet(2, "miss"), bet(3, "hit")];
    expect(maxDrawdown(xs)).toBeCloseTo(2);
    const many = Array.from({ length: 100 }, (_, i) => bet(i, i % 2 ? "hit" : "miss"));
    expect(clusteredRoiCi(many, "k")).toEqual(clusteredRoiCi(many, "k"));
  });

  it("scores a ledger end to end: cohorts, voids, open/decision/close, G at the close, overlap", () => {
    const rows: LedgerRow[] = [];
    for (let i = 0; i < 6; i++) {
      const s = { ...by(sel(quote(), -2, 150, game({ eventId: `espn:${i}`, startsAt: `2026-12-1${i}T00:00:00Z` })), "spread"), open: { line: 9, american: -110, check: "ok" as const } };
      const final = i % 3 === 0 ? { awayScore: 60, homeScore: 75 } : { awayScore: 70, homeScore: 75 };
      rows.push({ id: `p${i}`, selection: s, grade: gradeDecision(s, final, { ...quote(), awaySpread: 7, quotedAt: null }) });
    }
    const voidRow = by(sel(quote(), -2, 150, game({ eventId: "espn:v" })), "spread");
    rows.push({ id: "pv", selection: voidRow, grade: gradeDecision(voidRow, null, null) });
    const rep = evaluate(COHORTS_V1, rows);
    const A = rep.cohorts.find((c) => c.key === "A")!;
    expect(A).toMatchObject({ n: 6, w: 4, l: 2, p: 0, voids: 1, status: "Collecting data" });
    expect(A.atOpen).toMatchObject({ w: 4, l: 2 }); // +9 at the open: same results here
    expect(A.atClose).toMatchObject({ n: 6, w: 4, l: 2 }); // +7 at the close: lost by 5 still covers
    expect(A.roi).toBeCloseTo((4 * (100 / 110) - 2) / 6, 6);
    expect(A.avgOpenToDecision).toBeCloseTo(1.5); // opened +9, taken at +7.5
    const G = rep.cohorts.find((c) => c.key === "G")!;
    expect(G).toMatchObject({ n: 6, w: 4, l: 2 }); // model −2 vs close +7: 5 off, graded at +7
    expect(rep.overlap.find((o) => o.a === "A" && o.b === "B")!.shared).toBe(6);
    expect(rep.coverage.spread).toMatchObject({ fresh: 7 });
    expect(betOf(rows[6]!)).toBeNull();
    expect(closeBetOf(rows[0]!)).toMatchObject({ american: -110 });
  });
});

describe("ledger writes", () => {
  it("never logs a game twice: one already in the ledger is skipped without writing", async () => {
    const { prisma } = await import("@/lib/prisma");
    const created: unknown[] = [];
    Object.assign(prisma, {
      modelPrediction: { findMany: async () => [{ eventRef: "espn:1" }] },
      sportEventLine: { findMany: async () => [] },
      predictionRun: { create: async (x: unknown) => created.push(x) },
      $transaction: async () => created.push("tx"),
    });
    const { recordDecisions } = await import("./decisionTrack");
    const g = { eventId: "espn:1", startsAt: "2026-12-11T00:00:00Z", home: "H", away: "A", neutral: false, odds: null } as never;
    const r = await recordDecisions([{ game: g, read: read(-2, 150), season: "2026-27" }], { asOf: "2026-12-10", when: "morning", modelVersion: "cbb-4f-v6@x", now: NOW });
    expect(r).toEqual({ games: 0, selections: 0, skipped: 1 });
    expect(created).toEqual([]);
    // A game already started is never logged either (no decision after tip).
    Object.assign(prisma, { modelPrediction: { findMany: async () => [] } });
    const late = { ...(g as object), startsAt: "2026-12-10T15:00:00Z" } as never;
    expect(await recordDecisions([{ game: late, read: read(-2, 150), season: "2026-27" }], { asOf: "2026-12-10", when: "morning", modelVersion: "cbb-4f-v6@x", now: NOW })).toEqual({ games: 0, selections: 0, skipped: 1 });
  });
});
