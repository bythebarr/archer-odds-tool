/**
 * The CBB composite page's data (/cbb): the reads the daily job froze for a
 * day's games, and each category's graded record. Stored rows only — the
 * TeamRankings pull and the matchup math ran once, in the daily job — cached
 * five minutes. Server-only.
 */
import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { etDayBoundsUtc } from "@/lib/dateEt";
import { CBB_MODEL_KEY, loadSnapshot, readsForGame, type CbbFrozenRead } from "./daily";
import { categoryRecords, type CategoryRecord, type Result } from "./grade";
import { cbbProjection, findCbbGame, type CbbProjection } from "./projections";
import { fetchCbbDay } from "./espnSlate";
import { linesFromRows } from "./lines";
import { trResolver } from "./teams";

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

/** A game the daily job hasn't frozen yet (a later day, or before the morning run), read from the latest snapshot. */
export interface CbbPreviewGame {
  eventId: string;
  startsAt: string;
  away: string;
  home: string;
  lines: { awaySpread: number | null; total: number | null };
  projection: CbbProjection;
  /** The TeamRankings snapshot it was read from. */
  asOf: string;
}

/**
 * Preview lines for a day's games that haven't started: the same composite
 * the daily job freezes, from the latest stored TeamRankings snapshot (stats
 * through the day before it) and the lines on file. Not recorded or graded:
 * the game-day freeze replaces it. Projections only (no per-category detail),
 * built at most every 15 minutes per day.
 */
export const getCbbPreview = unstable_cache(
  async (date: string): Promise<CbbPreviewGame[]> => {
    const latest = await prisma.cbbTeamStat.findFirst({ where: { asOf: { lte: date } }, orderBy: { asOf: "desc" }, select: { asOf: true } });
    if (!latest) return [];
    const snapshot = await loadSnapshot(latest.asOf);
    const resolve = trResolver(new Set([...snapshot.values()].flatMap((l) => l.map((r) => r.teamSlug))));
    const games = (await fetchCbbDay(date)).filter((g) => g.state === "pre");
    const lineRows = await prisma.sportEventLine.findMany({ where: { eventId: { in: games.map((g) => g.eventId) } } });
    return games.flatMap((g) => {
      const lines = linesFromRows(lineRows.filter((l) => l.eventId === g.eventId));
      const { reads } = readsForGame(g, latest.asOf, snapshot, resolve, lines);
      if (!reads.length) return [];
      return [{ eventId: g.eventId, startsAt: g.startsAt, away: g.away, home: g.home, lines: { awaySpread: lines.awaySpread, total: lines.total }, projection: cbbProjection(reads), asOf: latest.asOf }];
    });
  },
  ["cbb-preview-v1"],
  { revalidate: 900 }
);
