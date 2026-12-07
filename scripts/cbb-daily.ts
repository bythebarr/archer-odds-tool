import "dotenv/config";

/**
 * The CBB daily job (src/lib/cbb/daily.ts): pull today's TeamRankings
 * snapshot and the new ESPN box scores, freeze both models' reads before tip,
 * grade finished games.
 * Run once a day by .github/workflows/cbb-daily.yml.
 *
 *   npm run cbb:daily           the scheduled run (writes CbbTeamStat, CbbGameBox, PredictionRuns, settlements)
 *   npm run cbb:daily -- --force   re-pull today's snapshot even if stored
 *   npm run cbb:daily -- --evening the evening-before run: store today's finished
 *                                  box scores, then freeze tomorrow's four-factors
 *                                  reads that have a line (docs/cbb-plays.md)
 *   npm run cbb:daily -- --dry     no database: pull TeamRankings live, read
 *                                  today's ESPN slate and its free odds, print
 *                                  every game's reads (the pipeline end to end,
 *                                  nothing written)
 */
const args = new Set(process.argv.slice(2));

async function dry() {
  const { todayEt } = await import("@/lib/dateEt");
  const { ALL_STATS } = await import("@/lib/cbb/categories");
  const { pullStats } = await import("@/lib/cbb/teamRankings");
  const { trResolver } = await import("@/lib/cbb/teams");
  const { parseCbbScoreboard, ESPN_CBB } = await import("@/lib/cbb/espnSlate");
  const { readsForGame, linesFromRows } = await import("@/lib/cbb/daily");
  const { scoreboardOddsToBookmaker } = await import("@/lib/odds/espnOdds");
  const { toaEventLines } = await import("@/lib/allSports/feeds/toa");
  const asOf = process.env.CBB_DATE ?? todayEt();
  console.log(`dry run for ${asOf}: pulling ${ALL_STATS.length} TeamRankings pages (10.5 s apart)…`);
  const { rows, failures } = await pullStats(ALL_STATS);
  console.log(`pulled ${rows.size} pages${failures.length ? `, failed: ${JSON.stringify(failures)}` : ""}`);
  const raw = await (await fetch(`${ESPN_CBB}?dates=${asOf.replace(/-/g, "")}&limit=500&groups=50`)).json();
  const games = parseCbbScoreboard(raw);
  const resolve = trResolver(new Set([...rows.values()].flatMap((l) => l.map((r) => r.teamSlug))));
  const oddsOf = new Map<string, unknown>(raw.events.map((e: { id: string; competitions: { odds?: unknown[] }[] }) => [`espn:${e.id}`, e.competitions[0]?.odds?.[0] ?? null]));
  let surfaced = 0;
  const unmapped: string[] = [];
  const out: unknown[] = [];
  for (const g of games) {
    const bm = scoreboardOddsToBookmaker(oddsOf.get(g.eventId) as never, g.home, g.away);
    const lineRows = bm ? toaEventLines({ id: g.eventId, sport_key: "", commence_time: "", home_team: g.home, away_team: g.away, bookmakers: [bm] }, false) : [];
    const lines = linesFromRows(lineRows.map((l) => ({ ...l, period: l.period })));
    const { reads, skipped } = readsForGame(g, asOf, rows, resolve, lines);
    if (skipped) {
      unmapped.push(`${g.away} @ ${g.home}: ${skipped}`);
      continue;
    }
    surfaced += reads.filter((r) => r.surfaced).length;
    out.push({
      game: `${g.away} @ ${g.home}${g.neutral ? " (neutral)" : ""}`,
      lines: { awaySpread: lines.awaySpread, total: lines.total },
      reads: reads.map((r) => ({
        c: r.category,
        away: r.awayComposites.map((p) => `${p.season.toFixed(2)}|${p.venueAvg.toFixed(2)}→${p.composite.toFixed(2)}`).join(" / "),
        home: r.homeComposites.map((p) => `${p.season.toFixed(2)}|${p.venueAvg.toFixed(2)}→${p.composite.toFixed(2)}`).join(" / "),
        matchup: Number.isFinite(r.matchup) ? Number(r.matchup.toFixed(2)) : null,
        edge: r.edge === null ? null : Number(r.edge.toFixed(2)),
        lean: r.lean,
        surfaced: r.surfaced,
        ...(r.missing ? { missing: r.missing } : {}),
      })),
    });
  }
  console.log(`@@DRY@@${JSON.stringify({ asOf, games: games.length, mapped: out.length, unmapped, surfacedReads: surfaced })}`);
  for (const g of out) console.log(`@@GAME@@${JSON.stringify(g)}`);
}

async function evening() {
  const { runCbbEvening } = await import("@/lib/cbb/daily");
  const { recordPollLog } = await import("@/lib/pollingPolicy");
  try {
    const out = await runCbbEvening(new Date());
    console.log(`@@CBB-EVENING@@${JSON.stringify(out)}`);
    const errors = [out.boxes, out.fourFactors].flatMap((x) => ("error" in x ? [String(x.error)] : []));
    await recordPollLog(
      "cbb-evening",
      `${errors.length ? "error" : "ok"}: ${JSON.stringify({
        asOf: out.asOf,
        errors,
        boxScoresStored: "stored" in out.boxes ? out.boxes.stored : null,
        fourFactorsFrozen: "frozen" in out.fourFactors ? out.fourFactors.frozen : null,
        waiting: "skipped" in out.fourFactors ? out.fourFactors.skipped.filter((s) => s.includes("no spread posted")).length : null,
      })}`
    );
    if (errors.length) process.exitCode = 1;
  } catch (error) {
    await recordPollLog("cbb-evening", `error: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`).catch(() => undefined);
    throw error;
  }
}

async function main() {
  if (args.has("--dry")) return dry();
  if (args.has("--evening")) return evening();
  const { runCbbDaily } = await import("@/lib/cbb/daily");
  const { recordPollLog } = await import("@/lib/pollingPolicy");
  try {
    const out = await runCbbDaily(new Date(), { force: args.has("--force") });
    console.log(`@@CBB@@${JSON.stringify(out)}`);
    const err = (x: object) => ("error" in x ? String(x.error) : null);
    const pullFailures = "failures" in out.pull ? out.pull.failures.map((f) => f.stat) : [];
    const errors = [err(out.pull), err(out.freeze), err(out.boxes), err(out.fourFactors)].filter(Boolean);
    const failed = pullFailures.length > 0 || errors.length > 0;
    await recordPollLog(
      "cbb-daily",
      `${failed ? "error" : "ok"}: ${JSON.stringify({
        asOf: out.asOf,
        failures: pullFailures,
        errors,
        frozen: "frozen" in out.freeze ? out.freeze.frozen : null,
        boxScoresStored: "stored" in out.boxes ? out.boxes.stored : null,
        fourFactorsFrozen: "frozen" in out.fourFactors ? out.fourFactors.frozen : null,
        graded: out.grade.graded,
      })}`
    );
    if (failed) process.exitCode = 1;
  } catch (error) {
    await recordPollLog("cbb-daily", `error: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`).catch(() => undefined);
    throw error;
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (!args.has("--dry")) {
      const { prisma } = await import("@/lib/prisma");
      await prisma.$disconnect();
    }
    process.exit();
  });
