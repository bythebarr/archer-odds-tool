/**
 * The CBB composite page's data (/cbb): the reads the daily job froze for a
 * day's games, and each category's graded record. Stored rows only — the
 * TeamRankings pull and the matchup math ran once, in the daily job — cached
 * five minutes. Server-only.
 */
import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { etDayBoundsUtc } from "@/lib/dateEt";
import { CBB_MODEL_KEY, type CbbFrozenRead } from "./daily";
import { categoryRecords, type CategoryRecord, type Result } from "./grade";
import { findCbbGame } from "./projections";

export interface CbbBoardGame {
  eventId: string;
  startsAt: string;
  away: string;
  home: string;
  neutral: boolean;
  lines: CbbFrozenRead["linesAtFreeze"];
  frozenAt: string;
  reads: CbbFrozenRead[];
}

export interface CbbBoard {
  date: string;
  games: CbbBoardGame[];
  records: CategoryRecord[];
  /** When the latest TeamRankings snapshot was pulled, and for which day. */
  snapshot: { asOf: string; pulledAt: string } | null;
}

export const getCbbBoard = unstable_cache(
  async (date: string): Promise<CbbBoard> => {
    const { gte, lt } = etDayBoundsUtc(date);
    const preds = await prisma.modelPrediction.findMany({
      where: { run: { modelKey: CBB_MODEL_KEY }, scheduledStartUtc: { gte, lt } },
      select: { eventRef: true, scheduledStartUtc: true, featureSnapshot: true, createdAt: true },
      orderBy: { scheduledStartUtc: "asc" },
    });
    const byGame = new Map<string, CbbBoardGame>();
    for (const p of preds) {
      const f = p.featureSnapshot as unknown as CbbFrozenRead;
      const g =
        byGame.get(p.eventRef) ??
        byGame
          .set(p.eventRef, { eventId: p.eventRef, startsAt: p.scheduledStartUtc.toISOString(), away: f.away, home: f.home, neutral: f.neutral, lines: f.linesAtFreeze, frozenAt: p.createdAt.toISOString(), reads: [] })
          .get(p.eventRef)!;
      g.reads.push(f);
    }
    const settled = await prisma.predictionSettlement.findMany({
      where: { prediction: { run: { modelKey: CBB_MODEL_KEY } } },
      select: { result: true, actual: true, closingPrice: true, prediction: { select: { featureSnapshot: true } } },
    });
    const records = categoryRecords(
      settled.map((s) => {
        const f = s.prediction.featureSnapshot as unknown as CbbFrozenRead;
        return { key: f.category, surfaced: f.surfaced, lean: f.lean ?? "", kind: f.kind, period: f.period, result: s.result as Result, actual: s.actual, closingPrice: s.closingPrice };
      })
    );
    const latest = await prisma.cbbTeamStat.findFirst({ orderBy: { pulledAt: "desc" }, select: { asOf: true, pulledAt: true } });
    return { date, games: [...byGame.values()], records, snapshot: latest ? { asOf: latest.asOf, pulledAt: latest.pulledAt.toISOString() } : null };
  },
  ["cbb-board-v1"],
  { revalidate: 300 }
);

/**
 * One game's frozen reads, for its breakdown page: by the event's id, else by
 * the two teams on that ET day (the feed's copy of a game has its own id).
 */
export const getCbbEventReads = unstable_cache(
  async (eventId: string, away: string, home: string, startsAtIso: string): Promise<CbbBoardGame | null> => {
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(startsAtIso));
    const { gte, lt } = etDayBoundsUtc(day);
    const preds = await prisma.modelPrediction.findMany({
      where: { run: { modelKey: CBB_MODEL_KEY }, scheduledStartUtc: { gte, lt } },
      select: { eventRef: true, scheduledStartUtc: true, featureSnapshot: true, createdAt: true },
    });
    const games = new Map<string, CbbBoardGame>();
    for (const p of preds) {
      const f = p.featureSnapshot as unknown as CbbFrozenRead;
      const g =
        games.get(p.eventRef) ??
        games
          .set(p.eventRef, { eventId: p.eventRef, startsAt: p.scheduledStartUtc.toISOString(), away: f.away, home: f.home, neutral: f.neutral, lines: f.linesAtFreeze, frozenAt: p.createdAt.toISOString(), reads: [] })
          .get(p.eventRef)!;
      g.reads.push(f);
    }
    return findCbbGame([...games.values()], { id: eventId, away, home });
  },
  ["cbb-event-reads-v1"],
  { revalidate: 300 }
);
