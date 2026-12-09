/**
 * The CBB composite's once-a-day job (docs/cbb-composite.md), run by
 * `npm run cbb:daily` from a scheduled GitHub Action, never on a page view:
 *
 *   1. pull   today's TeamRankings snapshot into CbbTeamStat (once per ET day;
 *             crawl-delayed, about 2.5 minutes)
 *   2. freeze every category's read for today's games that haven't started,
 *             with the line each saw, as an append-only PredictionRun
 *             (modelKey cbb:composite) — once per game
 *   2b. the four-factors model (fourFactorsDaily.ts): the ESPN box scores of
 *             games since the last run, the ratings built from them, and its
 *             frozen read per game, as its own run (modelKey cbb:fourfactors)
 *   3. grade  frozen leans of both models whose games are final, against the closing line
 *             and the final (first half from the scoreboard's half scores)
 *
 * Every step is safe to re-run. Free: TeamRankings' public pages, ESPN's
 * scoreboard and game summaries, and the lines the free ESPN odds poll already stores.
 */
import { prisma } from "@/lib/prisma";
import { todayEt, etDateOf } from "@/lib/dateEt";
import { createPredictionRunBulk, type PredictionInput } from "@/lib/predictions";
import { ALL_STATS, CATEGORIES } from "./categories";
import { indexStats, matchupReads, statSpread, type GameLines } from "./composite";
import { fetchCbbDay, type CbbGame } from "./espnSlate";
import { gradeLean } from "./grade";
import { pullStats, type TrRow } from "./teamRankings";
import { trResolver } from "./teams";
import { linesFromRows } from "./lines";
import { CBB_4F_MODEL_KEY, freezeFourFactors, pullBoxScores } from "./fourFactorsDaily";
import { settleDecisions } from "./decisionTrack";

export { linesFromRows };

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
  awayComposites: { stat: string; season: number; venueAvg: number; venue: string; composite: number; noSplit?: true }[];
  homeComposites: { stat: string; season: number; venueAvg: number; venue: string; composite: number; noSplit?: true }[];
  matchup: number;
  edge: number | null;
  lean: "away" | "home" | "over" | "under" | null;
  surfaced: boolean;
  threshold: number;
  linesAtFreeze: GameLines;
  missing?: string;
  /** Four-factors first-half leans only (Cbb4fFrozen): the share of the close they're graded against. */
  h1Share?: { margin: number; total: number };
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

/** Pure: the frozen reads for one game. */
export function readsForGame(game: CbbGame, asOf: string, snapshot: Map<string, TrRow[]>, resolve: (name: string) => string | null, lines: GameLines): { reads: CbbFrozenRead[]; skipped?: string } {
  const awaySlug = resolve(game.away);
  const homeSlug = resolve(game.home);
  if (!awaySlug || !homeSlug) return { reads: [], skipped: `no TeamRankings team for ${!awaySlug ? game.away : game.home}` };
  const stats = indexStats(snapshot);
  const spreads = new Map([...snapshot].map(([s, list]) => [s, statSpread(list)]));
  const reads = matchupReads({ awaySlug, homeSlug, neutral: game.neutral }, stats, spreads, lines);
  const parts = (c: (typeof CATEGORIES)[number], list: { season: number; venueAvg: number; venue: string; composite: number; noSplit?: true }[]) => list.map((p, i) => ({ stat: c.stats[i]!, ...p }));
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
    where: { settlement: null, run: { modelKey: { in: [CBB_MODEL_KEY, CBB_4F_MODEL_KEY] } }, scheduledStartUtc: { lt: new Date(now.getTime() - 3 * 3_600_000) } },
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
    const graded = gradeLean({ kind: f.kind, period: f.period, lean: f.lean, h1Share: f.h1Share }, { homeScore: g.homeScore, awayScore: g.awayScore, h1Home: g.h1Home, h1Away: g.h1Away }, closing);
    out.push({ predictionId: p.id, result: graded.result, actual: graded.actual, closingProb: graded.closingProb, closingPrice: graded.closingPrice });
  }
  if (out.length) await prisma.predictionSettlement.createMany({ data: out, skipDuplicates: true });
  return { considered: pending.length, graded: out.length, waiting };
}

/** All three steps, for the scheduled run. */
export async function runCbbDaily(now = new Date(), opts: { force?: boolean } = {}) {
  const asOf = todayEt();
  // Each model's steps fail on their own: a TeamRankings outage doesn't stop the four-factors read, nor the reverse.
  const settle = async <T>(f: () => Promise<T>): Promise<T | { error: string }> => {
    try {
      return await f();
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  };
  const pull = await settle(() => pullSnapshot(asOf, opts));
  const freeze = await settle(() => freezeSlate(asOf, now));
  const boxes = await settle(() => pullBoxScores(asOf));
  const fourFactors = await settle(() => freezeFourFactors(asOf, now, { when: "morning" }));
  const grade = await gradeFinals(now);
  const decisions = await settle(() => settleDecisions(now));
  return { asOf, pull, freeze, boxes, fourFactors, grade, decisions };
}

/** The ET day whose games the evening run freezes: tomorrow, read 6 hours ahead so a run that GitHub starts after midnight still picks the right day. */
export const eveningTarget = (now: Date) => etDateOf(new Date(now.getTime() + 6 * 3_600_000));

/**
 * The evening-before run (docs/cbb-plays.md): freeze tomorrow's four-factors
 * reads as soon as their lines post, nearer the opening line, where the plays'
 * edge is. Stores today's finished box scores first, so the ratings include
 * every game final by then. Games without a spread yet wait for the morning run.
 */
export async function runCbbEvening(now = new Date()) {
  const asOf = eveningTarget(now);
  const settle = async <T>(f: () => Promise<T>): Promise<T | { error: string }> => {
    try {
      return await f();
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  };
  const boxes = await settle(() => pullBoxScores(asOf));
  const fourFactors = await settle(() => freezeFourFactors(asOf, now, { requireLine: true, when: "evening" }));
  const decisions = await settle(() => settleDecisions(now));
  return { asOf, boxes, fourFactors, decisions };
}
