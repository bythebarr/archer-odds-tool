/**
 * The four-factors model's share of the daily CBB job (docs/cbb-four-factors.md):
 *
 *   1. pull    today's two T-Rank files into CbbTeamStat (stat "torvik:<field>",
 *              teamSlug = the T-Rank name), once per ET day
 *   2. freeze  every game today that hasn't started: the full read (projection,
 *              eight battles, lean, confidence) with the line it saw, as an
 *              append-only PredictionRun (modelKey cbb:fourfactors) — a spread
 *              read and a total read per game, once each
 *
 * Grading is the shared step in daily.ts (gradeFinals reads both model keys).
 */
import { prisma } from "@/lib/prisma";
import { createPredictionRunBulk, type PredictionInput } from "@/lib/predictions";
import { fetchCbbDay } from "./espnSlate";
import { FOUR_FACTORS_VERSION, fourFactorsRead, leagueOf, type FourFactorsRead } from "./fourFactors";
import { fetchTorvik, torvikResolver, torvikSeason, type TorvikTeam } from "./torvik";
import { linesFromRows } from "./lines";

export const CBB_4F_MODEL_KEY = "cbb:fourfactors";

const FIELDS = ["rank", "adjOe", "adjDe", "adjT", "barthag", "efg", "efgD", "tov", "tovD", "orb", "drb", "ftr", "ftrD"] as const;
type Field = (typeof FIELDS)[number];
const statOf = (f: Field) => `torvik:${f}`;

/** What each frozen four-factors prediction carries (ModelPrediction.featureSnapshot). */
export interface Cbb4fFrozen {
  category: "4f:spread" | "4f:total";
  kind: "margin" | "total";
  period: "game";
  lean: "away" | "home" | "over" | "under" | null;
  edge: number | null;
  surfaced: boolean;
  confidence: FourFactorsRead["spread"]["confidence"];
  read: FourFactorsRead;
}

/** Step 1: today's T-Rank pull, once. */
export async function pullTorvik(asOf: string, opts: { force?: boolean; fetcher?: typeof fetch } = {}): Promise<{ stored: number; skipped: boolean; teams: number }> {
  const have = await prisma.cbbTeamStat.count({ where: { asOf, stat: statOf("adjOe") } });
  if (have && !opts.force) return { stored: 0, skipped: true, teams: have };
  const teams = await fetchTorvik(torvikSeason(asOf), { fetcher: opts.fetcher });
  if (teams.length < 300) throw new Error(`T-Rank returned ${teams.length} teams; expected all of Division I`);
  const data = teams.flatMap((t) => FIELDS.map((f) => ({ asOf, stat: statOf(f), teamSlug: t.team, teamName: t.team, season: t[f] })));
  const res = await prisma.cbbTeamStat.createMany({ data, skipDuplicates: true });
  return { stored: res.count, skipped: false, teams: teams.length };
}

/** A day's stored T-Rank table, or the latest before it when that day has none. */
export async function loadTorvik(asOf: string): Promise<{ asOf: string; teams: TorvikTeam[] } | null> {
  const latest = await prisma.cbbTeamStat.findFirst({ where: { stat: statOf("adjOe"), asOf: { lte: asOf } }, orderBy: { asOf: "desc" }, select: { asOf: true } });
  if (!latest) return null;
  const rows = await prisma.cbbTeamStat.findMany({ where: { asOf: latest.asOf, stat: { startsWith: "torvik:" } }, select: { stat: true, teamSlug: true, season: true } });
  const byTeam = new Map<string, Partial<TorvikTeam>>();
  for (const r of rows) {
    const t = byTeam.get(r.teamSlug) ?? byTeam.set(r.teamSlug, { team: r.teamSlug }).get(r.teamSlug)!;
    (t as Record<string, unknown>)[r.stat.slice("torvik:".length)] = r.season;
  }
  const teams = [...byTeam.values()].filter((t): t is TorvikTeam => FIELDS.every((f) => typeof t[f] === "number"));
  return { asOf: latest.asOf, teams };
}

/** Pure: the frozen predictions for one read. */
export function fourFactorsPredictions(eventRef: string, startsAt: string, read: FourFactorsRead): { feature: Cbb4fFrozen; marketKey: string }[] {
  return [
    { marketKey: "cbb4f:spread", feature: { category: "4f:spread", kind: "margin", period: "game", lean: read.spread.lean, edge: read.spread.edge, surfaced: read.spread.surfaced, confidence: read.spread.confidence, read } },
    { marketKey: "cbb4f:total", feature: { category: "4f:total", kind: "total", period: "game", lean: read.total.lean, edge: read.total.edge, surfaced: read.total.surfaced, confidence: read.spread.confidence, read } },
  ];
}

/** Step 2: freeze today's not-yet-started games, once each. */
export async function freezeFourFactors(asOf: string, now = new Date()): Promise<{ games: number; frozen: number; surfaced: number; skipped: string[] }> {
  const table = await loadTorvik(asOf);
  if (!table || table.asOf !== asOf) return { games: 0, frozen: 0, surfaced: 0, skipped: ["no T-Rank pull for today"] };
  const byName = new Map(table.teams.map((t) => [t.team, t]));
  const resolve = torvikResolver(byName.keys());
  const lg = leagueOf(table.teams);
  const games = (await fetchCbbDay(asOf)).filter((g) => g.state === "pre" && new Date(g.startsAt) > now);
  const done = new Set(
    (await prisma.modelPrediction.findMany({ where: { eventRef: { in: games.map((g) => g.eventId) }, run: { modelKey: CBB_4F_MODEL_KEY } }, select: { eventRef: true }, distinct: ["eventRef"] })).map((d) => d.eventRef)
  );
  const lineRows = await prisma.sportEventLine.findMany({ where: { eventId: { in: games.map((g) => g.eventId) } } });
  const skipped: string[] = [];
  const preds: PredictionInput[] = [];
  let surfaced = 0;
  for (const g of games) {
    if (done.has(g.eventId)) continue;
    const a = resolve(g.awayLocation);
    const h = resolve(g.homeLocation);
    if (!a || !h) {
      skipped.push(`${g.away} @ ${g.home}: no T-Rank team for ${!a ? g.away : g.home}`);
      continue;
    }
    const lines = linesFromRows(lineRows.filter((l) => l.eventId === g.eventId));
    const read = fourFactorsRead(g, byName.get(a)!, byName.get(h)!, lg, { awaySpread: lines.awaySpread, total: lines.total });
    for (const { feature, marketKey } of fourFactorsPredictions(g.eventId, g.startsAt, read)) {
      if (feature.surfaced) surfaced++;
      preds.push({
        eventRef: g.eventId,
        scheduledStartUtc: new Date(g.startsAt),
        marketKey,
        selectionKey: feature.lean ?? "none",
        probability: null,
        projection: { margin: read.projection.awayMargin, total: read.projection.total, edge: feature.edge },
        featureSnapshot: JSON.parse(JSON.stringify(feature)),
        marketSnapshot: JSON.parse(JSON.stringify(lines)),
      });
    }
  }
  if (preds.length)
    await createPredictionRunBulk({
      sportKey: "ncaab",
      modelKey: CBB_4F_MODEL_KEY,
      modelVersion: `${FOUR_FACTORS_VERSION}@${process.env.GITHUB_SHA?.slice(0, 7) ?? "local"}`,
      lifecycle: "experimental",
      generatedAt: now,
      dataAsOfUtc: now,
      featureSchemaVersion: FOUR_FACTORS_VERSION,
      runMetadata: { asOf, torvikAsOf: table.asOf, games: new Set(preds.map((p) => p.eventRef)).size },
      predictions: preds,
    });
  return { games: games.length, frozen: new Set(preds.map((p) => p.eventRef)).size, surfaced, skipped };
}
