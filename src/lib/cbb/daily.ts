/**
 * The CBB composite's once-a-day job (docs/cbb-composite.md), run by
 * `npm run cbb:daily` from a scheduled GitHub Action, never on a page view:
 *
 *   1. pull   today's TeamRankings snapshot into CbbTeamStat (once per ET day;
 *             crawl-delayed, about 2.5 minutes)
 *   2. freeze every category's read for today's games that haven't started,
 *             with the line each saw, as an append-only PredictionRun
 *             (modelKey cbb:composite) — once per game
 *   3. grade  frozen leans whose games are final, against the closing line
 *             and the final (first half from the scoreboard's half scores)
 *
 * Every step is safe to re-run. Free: TeamRankings' public pages, ESPN's
 * scoreboard, and the lines the free ESPN odds poll already stores.
 */
import { prisma } from "@/lib/prisma";
import { todayEt, etDateOf } from "@/lib/dateEt";
import { createPredictionRunBulk, type PredictionInput } from "@/lib/predictions";
import { ALL_STATS, CATEGORIES } from "./categories";
import { indexStats, matchupReads, statSpread, type GameLines } from "./composite";
import { fetchCbbDay, type CbbGame } from "./espnSlate";
import { gradeLean, type Closing } from "./grade";
import { pullStats, type TrRow } from "./teamRankings";
import { trResolver } from "./teams";

export const CBB_MODEL_KEY = "cbb:composite";
export const CBB_VERSION = "cbb-composite-v1";
export const CBB_FEATURE_SCHEMA = "cbb-composite-v1";

/** What each frozen read carries (ModelPrediction.featureSnapshot). */
export interface CbbFrozenRead {
  version: string;
  asOf: string;
  category: string;
  label: string;
  kind: "side" | "margin" | "total";
  period: "game" | "1h";
  away: string;
  home: string;
  awaySlug: string;
  homeSlug: string;
  neutral: boolean;
  awayComposites: { stat: string; season: number; venueAvg: number; venue: string; composite: number }[];
  homeComposites: { stat: string; season: number; venueAvg: number; venue: string; composite: number }[];
  matchup: number;
  edge: number | null;
  lean: "away" | "home" | "over" | "under" | null;
  surfaced: boolean;
  threshold: number;
  linesAtFreeze: GameLines;
  missing?: string;
}

/** The stored snapshot for a day, by stat. */
export async function loadSnapshot(asOf: string): Promise<Map<string, TrRow[]>> {
  const rows = await prisma.cbbTeamStat.findMany({ where: { asOf } });
  const out = new Map<string, TrRow[]>();
  for (const r of rows) (out.get(r.stat) ?? out.set(r.stat, []).get(r.stat)!).push(r);
  return out;
}

/** Step 1: today's TeamRankings pull, once. */
export async function pullSnapshot(asOf: string, opts: { force?: boolean } = {}): Promise<{ stored: number; skipped: boolean; failures: { stat: string; error: string }[] }> {
  const have = await prisma.cbbTeamStat.findMany({ where: { asOf }, select: { stat: true }, distinct: ["stat"] });
  const missing = opts.force ? ALL_STATS : ALL_STATS.filter((s) => !have.some((h) => h.stat === s));
  if (!missing.length) return { stored: 0, skipped: true, failures: [] };
  const { rows, failures } = await pullStats(missing);
  let stored = 0;
  for (const [stat, list] of rows) {
    const res = await prisma.cbbTeamStat.createMany({ data: list.map((r) => ({ asOf, stat, ...r })), skipDuplicates: true });
    stored += res.count;
  }
  return { stored, skipped: false, failures };
}

/** The lines the free ESPN odds poll stored on an event, read as one book's away spread and total (DraftKings first). */
export function linesFromRows(rows: { bookKey: string; market: string; period: string; side: string; point: number; priceAmerican: number }[]): GameLines & Closing {
  const game = rows.filter((r) => r.period === "game");
  const books = [...new Set(game.map((r) => r.bookKey))].sort((a, b) => (a === "draftkings" ? -1 : b === "draftkings" ? 1 : a.localeCompare(b)));
  const pick = (market: string, side: string) => {
    for (const b of books) {
      const r = game.find((x) => x.bookKey === b && x.market === market && x.side === side);
      if (r) return r;
    }
    return null;
  };
  const away = pick("spread", "away");
  const home = pick("spread", "home");
  const over = pick("total", "over");
  const under = pick("total", "under");
  return {
    awaySpread: away?.point ?? (home ? -home.point : null),
    awaySpreadPrice: away?.priceAmerican ?? null,
    homeSpreadPrice: home?.priceAmerican ?? null,
    total: over?.point ?? under?.point ?? null,
    overPrice: over?.priceAmerican ?? null,
    underPrice: under?.priceAmerican ?? null,
  };
}

/** Pure: the frozen reads for one game. */
export function readsForGame(game: CbbGame, asOf: string, snapshot: Map<string, TrRow[]>, resolve: (name: string) => string | null, lines: GameLines): { reads: CbbFrozenRead[]; skipped?: string } {
  const awaySlug = resolve(game.away);
  const homeSlug = resolve(game.home);
  if (!awaySlug || !homeSlug) return { reads: [], skipped: `no TeamRankings team for ${!awaySlug ? game.away : game.home}` };
  const stats = indexStats(snapshot);
  const spreads = new Map([...snapshot].map(([s, list]) => [s, statSpread(list)]));
  const reads = matchupReads({ awaySlug, homeSlug, neutral: game.neutral }, stats, spreads, lines);
  const parts = (c: (typeof CATEGORIES)[number], list: { season: number; venueAvg: number; venue: string; composite: number }[]) => list.map((p, i) => ({ stat: c.stats[i]!, ...p }));
  return {
    reads: reads.map((r, i) => ({
      version: CBB_VERSION,
      asOf,
      category: r.key,
      label: r.label,
      kind: r.kind,
      period: r.period,
      away: game.away,
      home: game.home,
      awaySlug,
      homeSlug,
      neutral: game.neutral,
      awayComposites: parts(CATEGORIES[i]!, r.away),
      homeComposites: parts(CATEGORIES[i]!, r.home),
      matchup: Number.isFinite(r.matchup) ? r.matchup : NaN,
      edge: r.edge,
      lean: r.lean,
      surfaced: r.surfaced,
      threshold: r.threshold,
      linesAtFreeze: { awaySpread: lines.awaySpread, total: lines.total },
      ...(r.missing ? { missing: r.missing } : {}),
    })),
  };
}

/** Step 2: freeze today's not-yet-started games, once each. */
export async function freezeSlate(asOf: string, now = new Date()): Promise<{ games: number; frozen: number; reads: number; surfaced: number; skipped: string[] }> {
  const snapshot = await loadSnapshot(asOf);
  if (!snapshot.size) return { games: 0, frozen: 0, reads: 0, surfaced: 0, skipped: ["no TeamRankings snapshot for today"] };
  const resolve = trResolver(new Set([...snapshot.values()].flatMap((l) => l.map((r) => r.teamSlug))));
  const games = (await fetchCbbDay(asOf)).filter((g) => g.state === "pre" && new Date(g.startsAt) > now);
  const done = new Set(
    (await prisma.modelPrediction.findMany({ where: { eventRef: { in: games.map((g) => g.eventId) }, run: { modelKey: CBB_MODEL_KEY } }, select: { eventRef: true }, distinct: ["eventRef"] })).map((d) => d.eventRef)
  );
  const lineRows = await prisma.sportEventLine.findMany({ where: { eventId: { in: games.map((g) => g.eventId) } } });
  const skipped: string[] = [];
  const preds: PredictionInput[] = [];
  let surfaced = 0;
  for (const g of games) {
    if (done.has(g.eventId)) continue;
    const lines = linesFromRows(lineRows.filter((l) => l.eventId === g.eventId));
    const { reads, skipped: why } = readsForGame(g, asOf, snapshot, resolve, lines);
    if (why) {
      skipped.push(`${g.away} @ ${g.home}: ${why}`);
      continue;
    }
    for (const r of reads) {
      if (r.surfaced) surfaced++;
      preds.push({
        eventRef: g.eventId,
        scheduledStartUtc: new Date(g.startsAt),
        marketKey: `cbb:${r.category}`,
        selectionKey: `${r.lean ?? "none"}`,
        probability: null,
        projection: { matchup: Number.isFinite(r.matchup) ? r.matchup : null, edge: r.edge },
        featureSnapshot: JSON.parse(JSON.stringify({ ...r, matchup: Number.isFinite(r.matchup) ? r.matchup : null })),
        marketSnapshot: JSON.parse(JSON.stringify(lines)),
      });
    }
  }
  if (preds.length)
    await createPredictionRunBulk({
      sportKey: "ncaab",
      modelKey: CBB_MODEL_KEY,
      modelVersion: `${CBB_VERSION}@${process.env.GITHUB_SHA?.slice(0, 7) ?? "local"}`,
      lifecycle: "experimental",
      generatedAt: now,
      dataAsOfUtc: now,
      featureSchemaVersion: CBB_FEATURE_SCHEMA,
      runMetadata: { asOf, games: new Set(preds.map((p) => p.eventRef)).size },
      predictions: preds,
    });
  return { games: games.length, frozen: new Set(preds.map((p) => p.eventRef)).size, reads: preds.length, surfaced, skipped };
}

/** Step 3: grade frozen leans whose games are final. */
export async function gradeFinals(now = new Date()): Promise<{ considered: number; graded: number; waiting: number }> {
  const pending = await prisma.modelPrediction.findMany({
    where: { settlement: null, run: { modelKey: CBB_MODEL_KEY }, scheduledStartUtc: { lt: new Date(now.getTime() - 3 * 3_600_000) } },
    select: { id: true, eventRef: true, scheduledStartUtc: true, featureSnapshot: true },
    take: 5000,
  });
  if (!pending.length) return { considered: 0, graded: 0, waiting: 0 };
  const days = [...new Set(pending.map((p) => etDateOf(p.scheduledStartUtc)))];
  const finals = new Map<string, CbbGame>();
  for (const d of days) for (const g of await fetchCbbDay(d)) finals.set(g.eventId, g);
  const lineRows = await prisma.sportEventLine.findMany({ where: { eventId: { in: [...new Set(pending.map((p) => p.eventRef))] } } });
  const out: { predictionId: string; result: string; actual: number | null; closingProb: number | null; closingPrice: number | null }[] = [];
  let waiting = 0;
  for (const p of pending) {
    const f = p.featureSnapshot as unknown as CbbFrozenRead;
    const g = finals.get(p.eventRef);
    const stale = now.getTime() - p.scheduledStartUtc.getTime() > 3 * 86_400_000;
    if (!g?.completed || g.homeScore === null || g.awayScore === null) {
      if (stale) out.push({ predictionId: p.id, result: "void", actual: null, closingProb: null, closingPrice: null });
      else waiting++;
      continue;
    }
    if (!f.lean) {
      out.push({ predictionId: p.id, result: "void", actual: null, closingProb: null, closingPrice: null });
      continue;
    }
    // The closing line: the last the free poll stored before tip (it stops once a game starts).
    const closing = linesFromRows(lineRows.filter((l) => l.eventId === p.eventRef && l.polledAt < p.scheduledStartUtc));
    const graded = gradeLean({ kind: f.kind, period: f.period, lean: f.lean }, { homeScore: g.homeScore, awayScore: g.awayScore, h1Home: g.h1Home, h1Away: g.h1Away }, closing);
    out.push({ predictionId: p.id, result: graded.result, actual: graded.actual, closingProb: graded.closingProb, closingPrice: graded.closingPrice });
  }
  if (out.length) await prisma.predictionSettlement.createMany({ data: out, skipDuplicates: true });
  return { considered: pending.length, graded: out.length, waiting };
}

/** All three steps, for the scheduled run. */
export async function runCbbDaily(now = new Date(), opts: { force?: boolean } = {}) {
  const asOf = todayEt();
  const pull = await pullSnapshot(asOf, opts);
  const freeze = await freezeSlate(asOf, now);
  const grade = await gradeFinals(now);
  return { asOf, pull, freeze, grade };
}
