/**
 * The decision ledger's reads and writes (decision.ts, docs/cbb-decision-tracking.md).
 *
 *   recordDecisions  at each four-factors freeze: every eligible selection for
 *                    the games frozen in that run, with the quote on offer then,
 *                    as one append-only PredictionRun under DECISION_MODEL_KEY.
 *                    A game is logged once: never again, never updated.
 *   settleDecisions  after the games: result, the last quote before tip, and
 *                    the closing number and price, as PredictionSettlement rows
 *                    (one per selection; a second run skips what's settled).
 *   loadLedger       every logged selection with its settlement, for the report.
 *
 * Paper only: nothing here changes what the app shows or posts.
 */
import { prisma } from "@/lib/prisma";
import { createPredictionRunBulk, type PredictionInput } from "@/lib/predictions";
import { etDateOf } from "@/lib/dateEt";
import { fetchCbbDay, type CbbGame, type SlateOdds } from "./espnSlate";
import type { FourFactorsRead } from "./fourFactors";
import { linesFromRows } from "./lines";
import { FIRST_HALF_MARGIN_SHARE, FIRST_HALF_TOTAL_SHARE } from "./audit";
import {
  DECISION_MODEL_KEY,
  DECISION_PROVIDER,
  DECISION_SCHEMA,
  UNAVAILABLE_MARKETS,
  decisionSelections,
  gradeDecision,
  marketKeyOf,
  selectionKeyOf,
  type DecisionQuote,
  type DecisionSelection,
  type Quote,
} from "./decision";
import type { LedgerRow } from "./decisionEval";

type LineRow = { eventId: string; bookKey: string; market: string; period: string; side: string; point: number; priceAmerican: number; polledAt: Date };

/** The slate's quote at one moment as a Quote. */
export function slateQuote(o: SlateOdds | null, when: "open" | "current"): Quote | null {
  if (!o) return null;
  return {
    awaySpread: o[when].awaySpread,
    awaySpreadPrice: o.prices[when].awaySpread,
    homeSpreadPrice: o.prices[when].homeSpread,
    total: o[when].total,
    overPrice: o.prices[when].over,
    underPrice: o.prices[when].under,
    awayMl: o.moneyline[when].away,
    homeMl: o.moneyline[when].home,
    spreadCheck: o.check[when],
    postedAwaySpread: o.posted[when],
  };
}

/**
 * The quote a decision is made against, from one source: the free poll's
 * stored rows when it has the game (DraftKings first, the rows' poll time),
 * else ESPN's scoreboard current quote (no time of its own: fetched now).
 */
export function decisionQuote(rows: LineRow[], slate: SlateOdds | null, now: Date): DecisionQuote {
  const game = rows.filter((r) => r.period === "game");
  const base = { provider: DECISION_PROVIDER, fetchedAt: now.toISOString() };
  if (game.length) {
    const l = linesFromRows(game);
    const book = [...new Set(game.map((r) => r.bookKey))].sort((a, b) => (a === "draftkings" ? -1 : b === "draftkings" ? 1 : a.localeCompare(b)))[0];
    const polled = game.filter((r) => r.bookKey === book).reduce((a, r) => (r.polledAt > a ? r.polledAt : a), new Date(0));
    return {
      ...base,
      source: "poll",
      book,
      quotedAt: polled.toISOString(),
      ageMinutes: Math.max(0, (now.getTime() - polled.getTime()) / 60_000),
      awaySpread: l.awaySpread,
      awaySpreadPrice: l.awaySpreadPrice,
      homeSpreadPrice: l.homeSpreadPrice,
      total: l.total,
      overPrice: l.overPrice,
      underPrice: l.underPrice,
      awayMl: l.awayMl,
      homeMl: l.homeMl,
      spreadCheck: l.spreadCheck,
      postedAwaySpread: l.postedAwaySpread,
    };
  }
  const q = slateQuote(slate, "current");
  if (q) return { ...base, ...q, source: "slate", book: "draftkings", quotedAt: null, ageMinutes: null };
  return {
    ...base,
    source: null,
    book: null,
    quotedAt: null,
    ageMinutes: null,
    awaySpread: null,
    awaySpreadPrice: null,
    homeSpreadPrice: null,
    total: null,
    overPrice: null,
    underPrice: null,
    awayMl: null,
    homeMl: null,
    spreadCheck: "unchecked",
    postedAwaySpread: null,
  };
}

export interface DecisionGameInput {
  game: CbbGame;
  read: FourFactorsRead;
  season: string;
}

/** The ledger's predictions for a set of frozen games (pure; recordDecisions stores them). */
export function decisionPredictions(inputs: DecisionGameInput[], lineRows: LineRow[], meta: { modelVersion: string; now: Date }): { inputs: PredictionInput[]; selections: DecisionSelection[] } {
  const out: PredictionInput[] = [];
  const sels: DecisionSelection[] = [];
  for (const { game: g, read, season } of inputs) {
    const quote = decisionQuote(
      lineRows.filter((r) => r.eventId === g.eventId),
      g.odds,
      meta.now
    );
    const list = decisionSelections(
      { eventId: g.eventId, startsAt: g.startsAt, season, neutral: g.neutral, away: g.away, home: g.home },
      read,
      quote,
      slateQuote(g.odds, "open"),
      { modelVersion: meta.modelVersion, generatedAt: meta.now, publishedAt: meta.now, h1Share: { margin: FIRST_HALF_MARGIN_SHARE, total: FIRST_HALF_TOTAL_SHARE } }
    );
    for (const s of list) {
      sels.push(s);
      out.push({
        eventRef: g.eventId,
        scheduledStartUtc: new Date(g.startsAt),
        marketKey: marketKeyOf(s),
        selectionKey: selectionKeyOf(s),
        probability: s.modelProb,
        projection: { awayMargin: read.projection.awayMargin, total: read.projection.total, gap: s.gap },
        featureSnapshot: JSON.parse(JSON.stringify({ readVersion: read.version, confidence: s.confidence, tier: s.tier })),
        missingInputs: s.quoteStatus === "fresh" ? undefined : { quoteStatus: s.quoteStatus },
        marketSnapshot: JSON.parse(JSON.stringify(s)),
      });
    }
  }
  return { inputs: out, selections: sels };
}

/**
 * Log the games a four-factors freeze just froze (same moment, same reads), once
 * each: a game already in the ledger is skipped, so a retry or a second run can't
 * log it twice. One run per call.
 */
export async function recordDecisions(inputs: DecisionGameInput[], meta: { asOf: string; when: string; modelVersion: string; now: Date }): Promise<{ games: number; selections: number; skipped: number }> {
  if (!inputs.length) return { games: 0, selections: 0, skipped: 0 };
  const ids = inputs.map((i) => i.game.eventId);
  const done = new Set(
    (await prisma.modelPrediction.findMany({ where: { eventRef: { in: ids }, run: { modelKey: DECISION_MODEL_KEY } }, select: { eventRef: true }, distinct: ["eventRef"] })).map((d) => d.eventRef)
  );
  const todo = inputs.filter((i) => !done.has(i.game.eventId) && new Date(i.game.startsAt) > meta.now);
  if (!todo.length) return { games: 0, selections: 0, skipped: inputs.length };
  const lineRows = await prisma.sportEventLine.findMany({ where: { eventId: { in: todo.map((t) => t.game.eventId) } } });
  const { inputs: preds } = decisionPredictions(todo, lineRows, meta);
  await createPredictionRunBulk({
    sportKey: "ncaab",
    modelKey: DECISION_MODEL_KEY,
    modelVersion: meta.modelVersion,
    lifecycle: "experimental",
    generatedAt: meta.now,
    dataAsOfUtc: meta.now,
    featureSchemaVersion: DECISION_SCHEMA,
    runMetadata: { asOf: meta.asOf, when: meta.when, games: todo.length, provider: DECISION_PROVIDER, unavailable: [...UNAVAILABLE_MARKETS] },
    predictions: preds,
  });
  return { games: todo.length, selections: preds.length, skipped: inputs.length - todo.length };
}

/** The close from the poll's last stored rows before tip, else the finished game's scoreboard quote. */
export function closingQuoteOf(rows: LineRow[], start: Date, g: CbbGame | undefined): (Quote & { quotedAt: Date | null; source: "poll" | "slate" }) | null {
  const pre = rows.filter((r) => r.period === "game" && r.polledAt < start);
  if (pre.length) {
    const l = linesFromRows(pre);
    const at = pre.reduce((a, r) => (r.polledAt > a ? r.polledAt : a), new Date(0));
    return {
      awaySpread: l.awaySpread,
      awaySpreadPrice: l.awaySpreadPrice,
      homeSpreadPrice: l.homeSpreadPrice,
      total: l.total,
      overPrice: l.overPrice,
      underPrice: l.underPrice,
      awayMl: l.awayMl,
      homeMl: l.homeMl,
      spreadCheck: l.spreadCheck,
      postedAwaySpread: l.postedAwaySpread,
      quotedAt: at,
      source: "poll",
    };
  }
  const q = slateQuote(g?.odds ?? null, "current");
  return q ? { ...q, quotedAt: null, source: "slate" } : null;
}

/** Settle the ledger's selections whose games have finished (3 hours after the start; void after 3 days without a final). */
export async function settleDecisions(now = new Date()): Promise<{ considered: number; settled: number; waiting: number }> {
  const pending = await prisma.modelPrediction.findMany({
    where: { settlement: null, run: { modelKey: DECISION_MODEL_KEY }, scheduledStartUtc: { lt: new Date(now.getTime() - 3 * 3_600_000) } },
    select: { id: true, eventRef: true, scheduledStartUtc: true, marketSnapshot: true },
    take: 5000,
  });
  if (!pending.length) return { considered: 0, settled: 0, waiting: 0 };
  const finals = new Map<string, CbbGame>();
  for (const d of [...new Set(pending.map((p) => etDateOf(p.scheduledStartUtc)))]) for (const g of await fetchCbbDay(d)) finals.set(g.eventId, g);
  const lineRows = await prisma.sportEventLine.findMany({ where: { eventId: { in: [...new Set(pending.map((p) => p.eventRef))] } } });
  const data = [];
  let waiting = 0;
  for (const p of pending) {
    const s = p.marketSnapshot as unknown as DecisionSelection;
    const g = finals.get(p.eventRef);
    const done = g?.completed && g.homeScore !== null && g.awayScore !== null;
    if (!done && now.getTime() - p.scheduledStartUtc.getTime() <= 3 * 86_400_000) {
      waiting++;
      continue;
    }
    const close = closingQuoteOf(
      lineRows.filter((r) => r.eventId === p.eventRef),
      p.scheduledStartUtc,
      g
    );
    const grade = gradeDecision(s, done ? { homeScore: g!.homeScore!, awayScore: g!.awayScore! } : null, close);
    data.push({
      predictionId: p.id,
      result: grade.result,
      actual: grade.actual,
      closingProb: grade.closingProb,
      closingPrice: grade.closingPrice,
      closingLine: grade.closingLine,
      closingQuotedAt: grade.closingQuotedAt,
      closingQuote: close ? JSON.parse(JSON.stringify(close)) : undefined,
    });
  }
  if (data.length) await prisma.predictionSettlement.createMany({ data, skipDuplicates: true });
  return { considered: pending.length, settled: data.length, waiting };
}

/** Every logged selection with its settlement, oldest first. */
export async function loadLedger(): Promise<LedgerRow[]> {
  const preds = await prisma.modelPrediction.findMany({
    where: { run: { modelKey: DECISION_MODEL_KEY } },
    select: { id: true, marketSnapshot: true, settlement: true },
    orderBy: { scheduledStartUtc: "asc" },
  });
  return preds.map((p) => {
    const st = p.settlement;
    const cq = st?.closingQuote as (Quote & { quotedAt?: string | null }) | null | undefined;
    return {
      id: p.id,
      selection: p.marketSnapshot as unknown as DecisionSelection,
      grade: st
        ? {
            result: st.result as "hit" | "miss" | "push" | "void",
            actual: st.actual,
            closingLine: st.closingLine,
            closingPrice: st.closingPrice,
            closingProb: st.closingProb,
            closingQuotedAt: st.closingQuotedAt,
            closingQuote: cq ?? null,
          }
        : null,
    };
  });
}
