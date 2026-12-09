/**
 * The four-factors read for a game's breakdown page. The read the daily job
 * froze before tip when there is one; otherwise (a game on a later day, or one
 * the job didn't freeze) computed from ratings built on the stored box scores
 * (cached an hour per day) and the lines on file — a read of stored rows,
 * cached five minutes. Server-only.
 */
import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { todayEt } from "@/lib/dateEt";
import { CBB_4F_MODEL_KEY, cbbSeason, loadRatings, seasonStart, spreadTable, type Cbb4fFrozen } from "./fourFactorsDaily";
import { fourFactorsContext, withSpread } from "./priorRatings";
import { PLAY_VERSIONS, fourFactorsRead, leagueOf, type FourFactorsRead } from "./fourFactors";
import { MIN_GAMES, ratingByDisplayName } from "./ratings";
import { linesFromRows } from "./lines";
import { categoryRecords, type CategoryRecord, type Result } from "./grade";
import { etDayBoundsUtc } from "@/lib/dateEt";
import { fetchCbbDay } from "./espnSlate";
import { matchBoardGame } from "./projections";
import { gradePlays, type FrozenPlayInput, type LiveTierRecord, type PlayGame } from "./plays";
import { gradeH1Plays, type H1FrozenInput, type H1LiveRecord } from "./h1";
import { spreadLean, totalLean } from "./leans";
import type { BoxSide } from "./boxScores";

export interface Cbb4fView {
  read: FourFactorsRead;
  /** Frozen before tip by the daily job (graded), or computed for the page. */
  frozen: boolean;
  /** The last day of games the ratings include. */
  asOf: string;
}

/** The day's ratings, built once an hour at most rather than per page view. */
const cachedRatings = unstable_cache(async (day: string) => loadRatings(day), ["cbb-4f-ratings-v3"], { revalidate: 3600 });

export const getCbbFourFactors = unstable_cache(
  async (eventId: string, away: string, home: string, startsAtIso: string): Promise<Cbb4fView | null> => {
    const frozen = await prisma.modelPrediction.findFirst({
      where: { eventRef: eventId, marketKey: "cbb4f:spread", run: { modelKey: CBB_4F_MODEL_KEY } },
      select: { featureSnapshot: true, run: { select: { runMetadata: true } } },
      orderBy: { createdAt: "asc" },
    });
    if (frozen) {
      const f = frozen.featureSnapshot as unknown as Cbb4fFrozen;
      const meta = frozen.run.runMetadata as { ratingsThrough?: string } | null;
      return { read: f.read, frozen: true, asOf: meta?.ratingsThrough ?? "" };
    }
    const table = await cachedRatings(todayEt());
    if (!table) return null;
    // The game on ESPN's slate for its day: the site (a neutral-site game has no home court) and the team ids.
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(startsAtIso));
    const slate = matchBoardGame(await fetchCbbDay(day).catch(() => []), { id: eventId, away, home });
    const neutral = slate?.neutral ?? false;
    const byId = new Map(table.teams.map((t) => [t.id, t]));
    const resolve = ratingByDisplayName(table.teams);
    const a = (slate && byId.get(slate.awayId)) || resolve(away);
    const h = (slate && byId.get(slate.homeId)) || resolve(home);
    if (!a || !h || a.games < MIN_GAMES || h.games < MIN_GAMES) return null;
    const rows = await prisma.sportEventLine.findMany({ where: { eventId } });
    const lines = linesFromRows(rows);
    const ctx = withSpread(fourFactorsContext(cbbSeason(day), a.id, h.id, slate?.conference ?? null), spreadTable(table), a.id, h.id);
    return { read: fourFactorsRead({ away, home, neutral }, a, h, leagueOf(table.teams), { awaySpread: lines.awaySpread, total: lines.total }, ctx), frozen: false, asOf: table.through };
  },
  ["cbb-4f-event-v7"],
  { revalidate: 300 }
);

/** The four-factors model's graded record: spread by confidence tier, and total. */
export const getCbbFourFactorsRecords = unstable_cache(
  async (): Promise<CategoryRecord[]> => {
    const settled = await prisma.predictionSettlement.findMany({
      where: { prediction: { run: { modelKey: CBB_4F_MODEL_KEY } } },
      select: { result: true, actual: true, closingPrice: true, prediction: { select: { featureSnapshot: true } } },
    });
    return categoryRecords(
      settled.map((s) => {
        const f = s.prediction.featureSnapshot as unknown as Cbb4fFrozen;
        const key = f.category === "4f:spread" ? `4f:spread:${f.confidence ?? "none"}` : f.category;
        return { key, surfaced: f.surfaced, lean: f.lean ?? "", kind: f.kind, period: f.period, result: s.result as Result, actual: s.actual, closingPrice: s.closingPrice };
      })
    );
  },
  ["cbb-4f-records-v1"],
  { revalidate: 300 }
);

/** A day's four-factors read for each game: frozen before tip where the daily job ran, else computed from the latest ratings. */
export interface Cbb4fDayGame {
  eventId: string;
  away: string;
  home: string;
  read: FourFactorsRead;
  frozen: boolean;
}

/**
 * Every game on a day with a four-factors read (both teams rated, 3+ games):
 * the frozen read when there is one, else one computed from the latest
 * ratings (cached an hour) and the lines on file. Built at most every 15
 * minutes per day.
 */
export const getCbbFourFactorsDay = unstable_cache(
  async (date: string): Promise<Cbb4fDayGame[]> => {
    const { gte, lt } = etDayBoundsUtc(date);
    const frozen = await prisma.modelPrediction.findMany({
      where: { marketKey: "cbb4f:spread", run: { modelKey: CBB_4F_MODEL_KEY }, scheduledStartUtc: { gte, lt } },
      select: { eventRef: true, featureSnapshot: true },
    });
    const out: Cbb4fDayGame[] = frozen.map((p) => {
      const read = (p.featureSnapshot as unknown as Cbb4fFrozen).read;
      return { eventId: p.eventRef, away: read.away, home: read.home, read, frozen: true };
    });
    const have = new Set(out.map((g) => g.eventId));
    const games = (await fetchCbbDay(date)).filter((g) => g.state === "pre" && !have.has(g.eventId));
    if (!games.length) return out;
    const table = await cachedRatings(todayEt());
    if (!table) return out;
    const byId = new Map(table.teams.map((t) => [t.id, t]));
    const lg = leagueOf(table.teams);
    const spread = spreadTable(table);
    const lineRows = await prisma.sportEventLine.findMany({ where: { eventId: { in: games.map((g) => g.eventId) } } });
    for (const g of games) {
      const a = byId.get(g.awayId);
      const h = byId.get(g.homeId);
      if (!a || !h || a.games < MIN_GAMES || h.games < MIN_GAMES) continue;
      const lines = linesFromRows(lineRows.filter((l) => l.eventId === g.eventId));
      const ctx = withSpread(fourFactorsContext(cbbSeason(date), a.id, h.id, g.conference), spread, a.id, h.id);
      out.push({ eventId: g.eventId, away: g.away, home: g.home, read: fourFactorsRead({ away: g.away, home: g.home, neutral: g.neutral }, a, h, lg, { awaySpread: lines.awaySpread, total: lines.total }, ctx), frozen: false });
    }
    return out;
  },
  ["cbb-4f-day-v5"],
  { revalidate: 900 }
);

/** The four-factors projection as each side's expected points, for the all-sports pricer (allSports/model/price.ts withExpected). */
export const fourFactorsExpected = (read: Pick<FourFactorsRead, "projection">) => ({ home: read.projection.homePts, away: read.projection.awayPts });

const etDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);

/**
 * The four-factors read for each board event that has one, by event id: one
 * cached day read (getCbbFourFactorsDay) per ET date on the board, matched by
 * ESPN id or by the two teams. Events without a read (a team under 3 rated
 * games, a non-D1 opponent, a game already under way with no frozen read)
 * are left out, and the board prices them from the league rating as before.
 */
export async function getCbbFourFactorsFor(events: { id: string; away: string; home: string; startsAt: Date }[]): Promise<Map<string, FourFactorsRead>> {
  const out = new Map<string, FourFactorsRead>();
  const dates = [...new Set(events.map((e) => etDate(e.startsAt)))];
  const days = new Map(await Promise.all(dates.map(async (d) => [d, await getCbbFourFactorsDay(d).catch(() => [] as Cbb4fDayGame[])] as const)));
  for (const e of events) {
    const g = matchBoardGame(days.get(etDate(e.startsAt)) ?? [], e);
    if (g) out.set(e.id, g.read);
  }
  return out;
}

/**
 * The day's games for the best-plays tab (plays.ts, leans.ts,
 * docs/cbb-plays.md): each game not yet started with a v4 read, against
 * ESPN's current DraftKings line (else the lines on file) and its opening
 * line. Built at most every 15 minutes per day.
 */
export const getCbbPlayGames = unstable_cache(
  async (date: string): Promise<PlayGame[]> => {
    const [day, slate] = await Promise.all([getCbbFourFactorsDay(date), fetchCbbDay(date).catch(() => [])]);
    return day
      .flatMap((g): PlayGame[] => {
        if (!PLAY_VERSIONS.includes(g.read.version)) return [];
        const s = matchBoardGame(slate, { id: g.eventId, away: g.away, home: g.home });
        if (!s || s.state !== "pre") return [];
        const line = s.odds?.current ?? g.read.lines;
        // School names ("Alabama", not "Alabama Crimson Tide") for the pick.
        return [{ eventId: g.eventId, startsAt: s.startsAt, away: s.awayLocation, home: s.homeLocation, neutral: s.neutral, read: g.read, line, open: s.odds?.open ?? null }];
      })
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  },
  ["cbb-play-games-v4"],
  { revalidate: 900 }
);

/**
 * The plays' live record this season: every v4 read the daily job froze that
 * has since gone final, judged at the line when it was frozen and at the last
 * line the free poll stored before tip. Built at most once an hour.
 */
export const getCbbPlaysRecord = unstable_cache(
  async (): Promise<{ records: LiveTierRecord[]; h1: H1LiveRecord[]; games: number }> => {
    const from = new Date(`${seasonStart(cbbSeason(todayEt()))}T12:00:00Z`);
    const preds = await prisma.modelPrediction.findMany({
      where: { scheduledStartUtc: { gte: from }, settlement: { isNot: null }, marketKey: "cbb4f:spread", run: { modelKey: CBB_4F_MODEL_KEY } },
      select: { eventRef: true, scheduledStartUtc: true, featureSnapshot: true, marketSnapshot: true },
    });
    // v4 and v5 reads: v5 changed only the spread's early prior.
    const v4 = preds.filter((p) => PLAY_VERSIONS.includes((p.featureSnapshot as unknown as Cbb4fFrozen).read.version));
    const ids = v4.map((p) => p.eventRef);
    const boxes = new Map((await prisma.cbbGameBox.findMany({ where: { eventId: { in: ids } }, select: { eventId: true, home: true, away: true } })).map((b) => [b.eventId, b]));
    const lineRows = await prisma.sportEventLine.findMany({ where: { eventId: { in: ids } } });
    const inputs: FrozenPlayInput[] = [];
    const h1Inputs: H1FrozenInput[] = [];
    for (const p of v4) {
      const box = boxes.get(p.eventRef);
      if (!box) continue;
      const read = (p.featureSnapshot as unknown as Cbb4fFrozen).read;
      const posted = p.marketSnapshot as { awaySpread?: number | null; total?: number | null } | null;
      const home = box.home as unknown as BoxSide;
      const away = box.away as unknown as BoxSide;
      const close = linesFromRows(lineRows.filter((l) => l.eventId === p.eventRef && l.polledAt < p.scheduledStartUtc));
      inputs.push({
        game: { eventId: p.eventRef, startsAt: p.scheduledStartUtc.toISOString(), away: read.away, home: read.home, neutral: read.neutral, read, line: { awaySpread: posted?.awaySpread ?? null, total: posted?.total ?? null }, open: null },
        close: { awaySpread: close.awaySpread, total: close.total },
        final: { margin: away.pts - home.pts, total: away.pts + home.pts },
      });
      // First half: the box score's first-half points, where stored.
      if (away.h1 !== undefined && home.h1 !== undefined) h1Inputs.push({ game: inputs.at(-1)!.game, close: inputs.at(-1)!.close, h1: { margin: away.h1 - home.h1, total: away.h1 + home.h1 } });
    }
    return { records: gradePlays(inputs), h1: gradeH1Plays(h1Inputs, (g) => ({ spread: spreadLean(g), total: totalLean(g) })), games: inputs.length };
  },
  ["cbb-plays-record-v3"],
  { revalidate: 3600 }
);
