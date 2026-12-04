import "dotenv/config";
import { prisma } from "@/lib/prisma";
import { leagueRatings, mergeResults } from "@/lib/allSports/model/history";
import { seasonOf } from "@/lib/allSports/model/ratings";

/**
 * Read-only: how men's college basketball is wired in the all-sports engine
 * today — the league row(s), where its events and results come from, whether
 * lines land on upcoming games, and how the team records the event pages show
 * are built (the ratings' "form"), set against each team's current-season
 * record counted straight from ESPN's finals. Writes nothing.
 *
 * Run: `npm run diagnose:cbb`.
 */
const emit = (tag: string, o: unknown) => console.log(`@@${tag}@@${JSON.stringify(o)}`);

async function main() {
  const now = new Date();
  const leagues = await prisma.league.findMany({
    where: { OR: [{ id: { contains: "ncaab" } }, { espnPath: { contains: "mens-college-basketball" } }, { name: { contains: "NCAA" } }, { name: { contains: "College Basketball" } }] },
    select: { id: true, sport: true, name: true, provider: true, providerKey: true, espnPath: true, active: true, upcomingCount: true, nextEventAt: true, lastPolledAt: true, outright: true },
  });
  emit("LEAGUES", leagues);
  const league = leagues.find((l) => l.espnPath === "basketball/mens-college-basketball") ?? leagues.find((l) => l.id === "basketball/ncaab");
  if (!league) return;

  const events = await prisma.sportEvent.findMany({ where: { leagueId: league.id }, select: { id: true, status: true, startsAt: true, home: true, away: true, homeScore: true, awayScore: true, lastOddsAt: true } });
  const by = (f: (e: (typeof events)[number]) => string) => events.reduce<Record<string, number>>((a, e) => ((a[f(e)] = (a[f(e)] ?? 0) + 1), a), {});
  const season = seasonOf(now);
  emit("EVENTS", {
    total: events.length,
    bySourceStatus: by((e) => `${e.id.startsWith("espn:") ? "espn" : "feed"}|${e.status}`),
    bySeason: by((e) => String(seasonOf(e.startsAt))),
    first: events.reduce((a, e) => (a < e.startsAt ? a : e.startsAt), now),
    currentSeason: season,
  });

  // Lines on games in the next three days.
  const soon = events.filter((e) => e.status === "scheduled" && e.startsAt > now && e.startsAt.getTime() < now.getTime() + 3 * 86_400_000);
  const lines = await prisma.sportEventLine.groupBy({ by: ["bookKey", "market", "period"], where: { eventId: { in: soon.map((e) => e.id) } }, _count: { _all: true } });
  const priced = new Set((await prisma.sportEventLine.findMany({ where: { eventId: { in: soon.map((e) => e.id) } }, select: { eventId: true }, distinct: ["eventId"] })).map((l) => l.eventId));
  emit("LINES", { upcoming3d: soon.length, priced: priced.size, bySource: { espn: soon.filter((e) => e.id.startsWith("espn:")).length, feed: soon.filter((e) => !e.id.startsWith("espn:")).length }, groups: lines.map((l) => ({ ...l, n: l._count._all })) });
  const logs = await prisma.pollLog.findMany({ where: { jobName: { in: ["espn-odds", "espn-fixtures", "poll-all-sports", "tennis-fixtures"] } } });
  emit("POLLLOGS", logs.map((l) => ({ job: l.jobName, at: l.lastPolledAt, status: l.lastStatus.slice(0, 400), credits: l.creditsUsed, remaining: l.creditsRemaining })));

  // Records: what the ratings' form says vs this season's finals counted straight from ESPN.
  const finals = events.filter((e) => e.status === "final" && e.homeScore !== null && e.awayScore !== null);
  const espnThisSeason = new Map<string, { w: number; l: number }>();
  for (const e of finals.filter((f) => f.id.startsWith("espn:") && seasonOf(f.startsAt) === season)) {
    const hw = e.homeScore! > e.awayScore!;
    for (const [team, won] of [
      [e.home, hw],
      [e.away, !hw],
    ] as const) {
      const r = espnThisSeason.get(team) ?? { w: 0, l: 0 };
      if (won) r.w++;
      else r.l++;
      espnThisSeason.set(team, r);
    }
  }
  const ratings = await leagueRatings(league.id, league.sport, now);
  const feedNames = [...new Set(events.filter((e) => !e.id.startsWith("espn:")).flatMap((e) => [e.home, e.away]))];
  // Which ESPN names the merge maps onto a different feed name, and which feed names absorb several ESPN names.
  const toResult = (e: (typeof finals)[number]) => ({ date: e.startsAt, home: e.home, away: e.away, homeScore: e.homeScore!, awayScore: e.awayScore! });
  const espnNames = [...new Set(finals.filter((e) => e.id.startsWith("espn:")).flatMap((e) => [e.home, e.away]))];
  const mapped = new Map<string, string>();
  for (const n of espnNames) {
    const r = mergeResults([], [{ date: now, home: n, away: "__none__", homeScore: 1, awayScore: 0 }], feedNames)[0];
    if (r && r.home !== n) mapped.set(n, r.home);
  }
  const absorbed = new Map<string, string[]>();
  for (const [from, to] of mapped) absorbed.set(to, [...(absorbed.get(to) ?? []), from]);
  emit("NAMEMAP", {
    espnNames: espnNames.length,
    feedNames: feedNames.length,
    remapped: mapped.size,
    collisions: [...absorbed].filter(([to, from]) => from.length > 1 || espnNames.includes(to)).map(([to, from]) => ({ to, from })).slice(0, 60),
    sample: [...mapped].slice(0, 40),
  });
  void toResult;

  const teams = [...espnThisSeason.keys()];
  const diffs = teams
    .map((t) => {
      const f = ratings.form(mapped.get(t) ?? t);
      const e = espnThisSeason.get(t)!;
      return { team: t, shown: `${f.wins}-${f.losses}`, shownGames: f.games, espnThisSeason: `${e.w}-${e.l}` };
    })
    .filter((d) => d.shown !== d.espnThisSeason);
  emit("RECORDS", { teams: teams.length, differ: diffs.length, sample: diffs.slice(0, 40) });
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect().finally(() => process.exit()));
