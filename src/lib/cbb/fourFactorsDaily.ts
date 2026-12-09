/**
 * The four-factors model's share of the daily CBB job (docs/cbb-four-factors.md):
 *
 *   1. boxes   every final Division I game's ESPN box score into CbbGameBox,
 *              once per game: the whole season on the first run, then the
 *              days since the last stored game (the last three days are
 *              rechecked for late finals)
 *   2. freeze  every game today that hasn't started: the full read (projection,
 *              eight battles, lean, confidence) from ratings built on the box
 *              scores before today (ratings.ts), with the line it saw, as an
 *              append-only PredictionRun (modelKey cbb:fourfactors) — a spread
 *              read and a total read per game, once each
 *
 * Grading is the shared step in daily.ts (gradeFinals reads both model keys).
 */
import { fourFactorsContext, priorRatingsFor, withSpread } from "./priorRatings";
import { prisma } from "@/lib/prisma";
import { createPredictionRunBulk, type PredictionInput } from "@/lib/predictions";
import { fetchCbbDay } from "./espnSlate";
import { fetchBoxScore, fetchD1Teams, type BoxSide, type CbbBox } from "./boxScores";
import { FOUR_FACTORS_VERSION, fourFactorsRead, leagueOf, type FourFactorsRead } from "./fourFactors";
import { computeRatings, MIN_GAMES, SPREAD_TEAM_PRIOR, type TeamRating } from "./ratings";
import { linesFromRows } from "./lines";
import { FIRST_HALF_MARGIN_SHARE, FIRST_HALF_TOTAL_SHARE } from "./audit";
import { recordDecisions, type DecisionGameInput } from "./decisionTrack";

export const CBB_4F_MODEL_KEY = "cbb:fourfactors";

/** The year a season ends: 2026-27 is 2027. */
export const cbbSeason = (etDate: string) => {
  const [y, m] = etDate.split("-").map(Number) as [number, number];
  return m >= 7 ? y + 1 : y;
};
/** Division I seasons open in early November. */
export const seasonStart = (season: number) => `${season - 1}-11-01`;

export const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** What each frozen four-factors prediction carries (ModelPrediction.featureSnapshot). */
export interface Cbb4fFrozen {
  /** 4f:flag: against a market favorite that loses the four-factor matchup (docs/cbb-factor-study.md). */
  category: "4f:spread" | "4f:total" | "4f:flag" | "4f:h1Spread" | "4f:h1Total";
  kind: "margin" | "total";
  period: "game" | "1h";
  /** First-half leans: the share of the close they're graded against (grade.ts). */
  h1Share?: { margin: number; total: number };
  lean: "away" | "home" | "over" | "under" | null;
  edge: number | null;
  surfaced: boolean;
  confidence: FourFactorsRead["spread"]["confidence"];
  read: FourFactorsRead;
}

/** Run `fn` over `items`, `limit` at a time. */
async function pool<T>(items: T[], limit: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]!);
  }));
}

/** Step 1: store the box score of every final game not yet stored, from the season's start (or the last stored day − 3) through yesterday. */
export async function pullBoxScores(
  asOf: string,
  opts: { maxGames?: number; maxRepair?: number; concurrency?: number; fetcher?: typeof fetch } = {}
): Promise<{ days: number; found: number; stored: number; repaired: number; failures: string[] }> {
  const season = cbbSeason(asOf);
  const last = await prisma.cbbGameBox.findFirst({ where: { season }, orderBy: { day: "desc" }, select: { day: true } });
  let day = last ? addDays(last.day, -3) : seasonStart(season);
  if (day < seasonStart(season)) day = seasonStart(season);
  const d1 = await fetchD1Teams(opts.fetcher);
  const failures: string[] = [];
  const finals: string[] = [];
  const halves = new Map<string, { home: number; away: number }>();
  let days = 0;
  for (; day < asOf; day = addDays(day, 1), days++) {
    try {
      for (const g of await fetchCbbDay(day))
        if (g.completed) {
          finals.push(g.eventId);
          if (g.h1Home !== null && g.h1Away !== null) halves.set(g.eventId, { home: g.h1Home, away: g.h1Away });
        }
    } catch (e) {
      failures.push(`${day}: ${(e as Error).message}`);
    }
  }
  const stored = await prisma.cbbGameBox.findMany({ where: { eventId: { in: finals } }, select: { eventId: true, home: true, away: true } });
  const have = new Set(stored.map((b) => b.eventId));
  // Box scores stored before first-half points were kept: add them from the scoreboard (the audit's first-half check).
  for (const b of stored) {
    const h = halves.get(b.eventId);
    const home = b.home as unknown as BoxSide;
    const away = b.away as unknown as BoxSide;
    if (!h || home.h1 !== undefined) continue;
    await prisma.cbbGameBox.update({ where: { eventId: b.eventId }, data: { home: { ...home, h1: h.home }, away: { ...away, h1: h.away } } });
  }
  const todo = [...new Set(finals)].filter((id) => !have.has(id)).slice(0, opts.maxGames ?? 4000);
  const boxes: CbbBox[] = [];
  await pool(todo, opts.concurrency ?? 4, async (eventId) => {
    try {
      const { box } = await fetchBoxScore(eventId.replace(/^espn:/, ""), opts.fetcher);
      if (box) boxes.push(box);
      else failures.push(`${eventId}: no complete box score`);
    } catch (e) {
      failures.push(`${eventId}: ${(e as Error).message}`);
    }
  });
  const res = await prisma.cbbGameBox.createMany({
    data: boxes.map((b) => ({
      eventId: b.eventId,
      day: b.day,
      season: cbbSeason(b.day),
      neutral: b.neutral,
      periods: b.periods,
      homeId: b.home.id,
      awayId: b.away.id,
      homeD1: d1.has(b.home.id),
      awayD1: d1.has(b.away.id),
      home: JSON.parse(JSON.stringify(b.home)),
      away: JSON.parse(JSON.stringify(b.away)),
    })),
    skipDuplicates: true,
  });
  // Box scores stored before 3-point attempts were kept (2026-12-04): fetch them again, so v6's 3-point luck
  // (ratings.ts tp3) reads every game. Keeps any first-half points already added.
  const season0 = await prisma.cbbGameBox.findMany({ where: { season }, select: { eventId: true, home: true, away: true } });
  const missing = season0.filter((b) => (b.home as unknown as BoxSide).tpa === undefined).slice(0, opts.maxRepair ?? 3000);
  let repaired = 0;
  await pool(missing, opts.concurrency ?? 4, async (row) => {
    try {
      const { box } = await fetchBoxScore(row.eventId.replace(/^espn:/, ""), opts.fetcher);
      if (!box) return;
      const home = row.home as unknown as BoxSide;
      const away = row.away as unknown as BoxSide;
      if (box.home.id !== home.id || box.away.id !== away.id) return;
      await prisma.cbbGameBox.update({
        where: { eventId: row.eventId },
        data: { home: JSON.parse(JSON.stringify({ ...box.home, h1: box.home.h1 ?? home.h1 })), away: JSON.parse(JSON.stringify({ ...box.away, h1: box.away.h1 ?? away.h1 })) },
      });
      repaired++;
    } catch (e) {
      failures.push(`${row.eventId} (3PA repair): ${(e as Error).message}`);
    }
  });
  return { days, found: todo.length, stored: res.count, repaired, failures: failures.slice(0, 20) };
}

/** Ratings from the season's stored Division I box scores before `asOf` (no lookahead), and v5's spread ratings when last season's table is for this season. */
export async function loadRatings(asOf: string): Promise<{ through: string; games: number; teams: TeamRating[]; spreadTeams: TeamRating[] | null } | null> {
  const rows = await prisma.cbbGameBox.findMany({
    where: { season: cbbSeason(asOf), day: { lt: asOf }, homeD1: true, awayD1: true },
    select: { eventId: true, day: true, neutral: true, periods: true, home: true, away: true },
  });
  if (!rows.length) return null;
  const boxes: CbbBox[] = rows.map((r) => ({ eventId: r.eventId, day: r.day, neutral: r.neutral, periods: r.periods, home: r.home as unknown as BoxSide, away: r.away as unknown as BoxSide }));
  const last = priorRatingsFor(cbbSeason(asOf));
  return {
    through: rows.reduce((a, r) => (r.day > a ? r.day : a), ""),
    games: rows.length,
    teams: computeRatings(boxes),
    spreadTeams: last ? computeRatings(boxes, { teamPrior: { ratings: last, ...SPREAD_TEAM_PRIOR } }) : null,
  };
}

/** v5's spread ratings by team id and their league, for withSpread. */
export function spreadTable(table: { spreadTeams: TeamRating[] | null }): { byId: Map<string, TeamRating>; lg: ReturnType<typeof leagueOf> } | null {
  return table.spreadTeams ? { byId: new Map(table.spreadTeams.map((t) => [t.id, t])), lg: leagueOf(table.spreadTeams) } : null;
}

const H1_SHARE = { margin: FIRST_HALF_MARGIN_SHARE, total: FIRST_HALF_TOTAL_SHARE };

/** Pure: the frozen predictions for one read. */
export function fourFactorsPredictions(eventRef: string, startsAt: string, read: FourFactorsRead): { feature: Cbb4fFrozen; marketKey: string }[] {
  return [
    { marketKey: "cbb4f:spread", feature: { category: "4f:spread", kind: "margin", period: "game", lean: read.spread.lean, edge: read.spread.edge, surfaced: read.spread.surfaced, confidence: read.spread.confidence, read } },
    { marketKey: "cbb4f:total", feature: { category: "4f:total", kind: "total", period: "game", lean: read.total.lean, edge: read.total.edge, surfaced: read.total.surfaced, confidence: read.spread.confidence, read } },
    // The first half: the full-game projection × the D1 first-half share (projections.ts fourFactorsH1), against the
    // close × the same share. The side is the full-game lean's; the half is graded on its own result.
    { marketKey: "cbb4f:h1Spread", feature: { category: "4f:h1Spread", kind: "margin", period: "1h", h1Share: H1_SHARE, lean: read.spread.lean, edge: read.spread.edge === null ? null : read.spread.edge * H1_SHARE.margin, surfaced: read.spread.surfaced, confidence: read.spread.confidence, read } },
    { marketKey: "cbb4f:h1Total", feature: { category: "4f:h1Total", kind: "total", period: "1h", h1Share: H1_SHARE, lean: read.total.lean, edge: read.total.edge === null ? null : read.total.edge * H1_SHARE.total, surfaced: read.total.surfaced, confidence: read.spread.confidence, read } },
    // The flag as a call of its own: the underdog, when the market's favorite loses the factors.
    ...(read.favorite?.by === "market" && read.favorite.losesFactors
      ? [{ marketKey: "cbb4f:flag", feature: { category: "4f:flag" as const, kind: "margin" as const, period: "game" as const, lean: read.favorite.side === "away" ? ("home" as const) : ("away" as const), edge: read.spread.edge, surfaced: true, confidence: read.spread.confidence, read } }]
      : []),
  ];
}

/** Step 2: freeze today's not-yet-started games, once each. */
/**
 * Freeze the four-factors read of each of `asOf`'s games not yet frozen or started.
 * `requireLine` (the evening-before run): freeze only games with a spread posted, so
 * a game frozen early always carries the line it was read against; the rest wait for
 * the morning run. `when` is recorded on the run.
 */
export async function freezeFourFactors(
  asOf: string,
  now = new Date(),
  opts: { requireLine?: boolean; when?: "evening" | "morning" } = {}
): Promise<{ games: number; frozen: number; surfaced: number; skipped: string[]; decisions?: Awaited<ReturnType<typeof recordDecisions>> | { error: string } }> {
  const table = await loadRatings(asOf);
  if (!table) return { games: 0, frozen: 0, surfaced: 0, skipped: ["no box scores stored for this season yet"] };
  const byId = new Map(table.teams.map((t) => [t.id, t]));
  const lg = leagueOf(table.teams);
  const spread = spreadTable(table);
  const games = (await fetchCbbDay(asOf)).filter((g) => g.state === "pre" && new Date(g.startsAt) > now);
  const done = new Set(
    (await prisma.modelPrediction.findMany({ where: { eventRef: { in: games.map((g) => g.eventId) }, run: { modelKey: CBB_4F_MODEL_KEY } }, select: { eventRef: true }, distinct: ["eventRef"] })).map((d) => d.eventRef)
  );
  const lineRows = await prisma.sportEventLine.findMany({ where: { eventId: { in: games.map((g) => g.eventId) } } });
  const skipped: string[] = [];
  const preds: PredictionInput[] = [];
  const decided: DecisionGameInput[] = [];
  const season = (() => {
    const y = cbbSeason(asOf);
    return `${y - 1}-${String(y).slice(2)}`;
  })();
  let surfaced = 0;
  for (const g of games) {
    if (done.has(g.eventId)) continue;
    const a = byId.get(g.awayId);
    const h = byId.get(g.homeId);
    const thin = [a, h].find((t) => t && t.games < MIN_GAMES);
    if (!a || !h || thin) {
      const who = !a ? g.away : !h ? g.home : thin!.team;
      skipped.push(`${g.away} @ ${g.home}: ${!a || !h ? `no Division I games rated for ${who}` : `${who} has ${thin!.games} rated games (needs ${MIN_GAMES})`}`);
      continue;
    }
    // The poll's stored lines, else the slate's current DraftKings line (the same free ESPN source).
    const stored = linesFromRows(lineRows.filter((l) => l.eventId === g.eventId));
    // Each spread is checked against its own source's moneyline (lineIntegrity.ts); a contradicted one is null, never flipped.
    const fromPoll = stored.postedAwaySpread !== null;
    const lines = {
      ...stored,
      awaySpread: fromPoll ? stored.awaySpread : (g.odds?.current.awaySpread ?? null),
      total: stored.total ?? g.odds?.current.total ?? null,
      spreadSource: fromPoll ? "poll" : g.odds?.posted.current != null ? "slate" : null,
      spreadCheck: fromPoll ? stored.spreadCheck : (g.odds?.check.current ?? "unchecked"),
    };
    if (opts.requireLine && lines.awaySpread === null) {
      skipped.push(`${g.away} @ ${g.home}: ${lines.spreadCheck === "contradicted" ? "spread contradicts its moneyline (feed error)" : "no spread posted yet"} (left for the morning run)`);
      continue;
    }
    const read = fourFactorsRead(g, a, h, lg, { awaySpread: lines.awaySpread, total: lines.total }, withSpread(fourFactorsContext(cbbSeason(asOf), a.id, h.id, g.conference), spread, a.id, h.id));
    decided.push({ game: g, read, season });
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
        // The opening line too (ESPN's scoreboard), for the plays' record (plays.ts).
        marketSnapshot: JSON.parse(JSON.stringify({ ...lines, open: g.odds?.open ?? null, openCheck: g.odds?.check.open ?? null, postedOpenAwaySpread: g.odds?.posted.open ?? null })),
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
      runMetadata: { asOf, when: opts.when ?? "morning", ratingsThrough: table.through, ratedGames: table.games, games: new Set(preds.map((p) => p.eventRef)).size },
      predictions: preds,
    });
  // The decision ledger (decisionTrack.ts, paper only): the same games, the same moment, with the quote on offer.
  // Its own run under its own model key; a failure here never undoes or blocks the freeze above.
  let decisions: Awaited<ReturnType<typeof recordDecisions>> | { error: string } | undefined;
  if (decided.length)
    decisions = await recordDecisions(decided, { asOf, when: opts.when ?? "morning", modelVersion: `${FOUR_FACTORS_VERSION}@${process.env.GITHUB_SHA?.slice(0, 7) ?? "local"}`, now }).catch((err: unknown) => ({
      error: err instanceof Error ? err.message : String(err),
    }));
  return { games: games.length, frozen: new Set(preds.map((p) => p.eventRef)).size, surfaced, skipped, ...(decisions ? { decisions } : {}) };
}
