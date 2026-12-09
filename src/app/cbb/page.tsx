import type { Metadata } from "next";
import { todayEt, isValidEtDate } from "@/lib/dateEt";
import { getCbbBoard, getCbbPreview } from "@/lib/cbb/board";
import { CATEGORIES } from "@/lib/cbb/categories";
import type { CbbFrozenRead } from "@/lib/cbb/daily";
import { PageShell } from "@/components/PageShell";
import { DateNav } from "@/components/DateNav";
import { EmptyState } from "@/components/EmptyState";
import { CbbBackfill } from "@/components/cbb/CbbBackfill";
import { FourFactorsBackfill } from "@/components/cbb/FourFactorsBackfill";
import { CbbProjectedLines } from "@/components/cbb/CbbProjectedLines";
import { CbbHalfRow } from "@/components/cbb/CbbHalfRow";
import { SportCarousel } from "@/components/book/SportCarousel";
import { AllSportEventRow, AllSportListHeader } from "@/components/allSports/AllSportEventRow";
import { getSportBoard, type BoardEvent } from "@/lib/queries/allSports";
import { cbbProjection, findCbbGame, matchBoardGame } from "@/lib/cbb/projections";
import { getCbbFourFactorsDay, getCbbFourFactorsRecords, getCbbPlayGames, getCbbPlaysRecord } from "@/lib/cbb/fourFactorsBoard";
import { CbbPlays } from "@/components/cbb/CbbPlays";
import { CbbLeans } from "@/components/cbb/CbbLeans";
import { CbbH1Plays } from "@/components/cbb/CbbH1Plays";
import { cbbH1Plays, h1Edges } from "@/lib/cbb/h1";
import { spreadLean, totalLean } from "@/lib/cbb/leans";
import { cbbPlays } from "@/lib/cbb/plays";
import { getCbbAudit } from "@/lib/cbb/auditBoard";
import { fourFactorsH1, withFourFactors } from "@/lib/cbb/projections";
import type { CategoryRecord } from "@/lib/cbb/grade";
import { CbbAudit } from "@/components/cbb/CbbAudit";
import auditBackfill from "@/lib/cbb/auditBackfill.json";
import ffBackfill from "@/lib/cbb/fourFactorsBackfill.json";
import type { Audit } from "@/lib/cbb/audit";

/**
 * College basketball: the TeamRankings matchup composite (docs/cbb-composite.md).
 * Every number is the daily job's frozen read; this page only reads stored rows.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export const metadata: Metadata = {
  title: "College basketball — lines, 1st half and matchup composite",
  description: "Each NCAAB matchup, category by category: both teams' season and home/away composites, the matchup number, and the leans that clear a threshold, with every category's graded record.",
};

const f1 = (x: number | null | undefined, d = 1) => (x === null || x === undefined || !Number.isFinite(x) ? "—" : x.toFixed(d));
/** Rates and per-possession stats arrive as fractions (0.512): they need more places than points do. */
const stat = (x: number, d = 1) => (Math.abs(x) < 2 ? x.toFixed(d + 2) : x.toFixed(d));
const signed = (x: number | null | undefined, d = 1) => (x === null || x === undefined || !Number.isFinite(x) ? "—" : `${x > 0 ? "+" : ""}${x.toFixed(d)}`);
const pct = (x: number | null) => (x === null ? "—" : `${Math.round(x * 100)}%`);
const time = (iso: string) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }).format(new Date(iso));
const shortName = (n: string) => n.split(" ").slice(0, -1).join(" ") || n;

/** "season | home → composite" for each stat behind a number. */
function Composites({ parts }: { parts: CbbFrozenRead["awayComposites"] }) {
  return (
    <span className="font-mono text-[11px] tabular-nums">
      {parts.map((p, i) => (
        <span key={p.stat} className="block" title={p.noSplit ? `${p.stat}: season ${p.season}; no ${p.venue} games yet, so the season average stands alone` : `${p.stat}: season ${p.season} · ${p.venue} ${p.venueAvg} → composite ${p.composite}`}>
          {parts.length > 1 && <span className="text-muted-foreground">{i === 0 ? "for " : "alw "}</span>}
          {stat(p.season)}
          <span className="text-muted-foreground"> | {p.venue === "home" ? "H" : "A"} </span>
          {p.noSplit ? <span className="text-muted-foreground">none yet</span> : stat(p.venueAvg)}
          <span className="text-muted-foreground"> → </span>
          <span className="font-semibold text-foreground">{stat(p.composite, 2)}</span>
        </span>
      ))}
    </span>
  );
}


function leanText(r: CbbFrozenRead, away: string, home: string): string {
  if (!r.lean) return "—";
  if (r.lean === "over" || r.lean === "under") return r.lean === "over" ? "Over" : "Under";
  return shortName(r.lean === "away" ? away : home);
}

function edgeText(r: CbbFrozenRead): string {
  if (r.edge === null) return r.missing ?? "—";
  return r.kind === "side" ? `${signed(r.edge, 2)} z` : `${signed(r.edge)} pts`;
}

type View = "game" | "plays" | "1h" | "model";
const ffReplay = ffBackfill as unknown as { from: string; to: string; records: CategoryRecord[] };

/** The tracked Four Factors first-half leans' graded record, for the 1st-half tab. */
function HalfRecord({ records }: { records: CategoryRecord[] }) {
  const rows = [
    ["4f:h1Spread", "1st-half spread"],
    ["4f:h1Total", "1st-half total"],
  ] as const;
  const replay = ffReplay.records.find((r) => r.key === "4f:h1Spread" && r.surfaced);
  const cell = (r: CategoryRecord | undefined) => (r?.graded && r.ci ? `${r.hits}–${r.graded - r.hits} · ${pct(r.hitRate)} (${pct(r.ci[0])}–${pct(r.ci[1])})` : "none graded yet");
  return (
    <div className="mb-3 rounded-xl border border-border bg-card p-3 text-xs">
      <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Tracked: Four Factors first-half leans</p>
      {rows.map(([key, label]) => (
        <p key={key} className="mt-1">
          <span className="font-semibold">{label}</span> · called {cell(records.find((r) => r.key === key && r.surfaced))} · every read{" "}
          {cell(records.find((r) => r.key === key && !r.surfaced))}
        </p>
      ))}
      <p className="mt-1 text-[11px] text-muted-foreground">
        Recorded before tip, graded on the first-half score against the close × the same share (no book posts first-half prices in our free feed). The
        side is the full-game lean&apos;s; the half is its own result. Re-run with the current model (v4) over last season, called 1st-half spreads hit 50.9% of 167
        {replay?.graded ? `; this season (${ffReplay.from} to ${ffReplay.to}), ${pct(replay.hitRate)} of ${replay.graded}` : ""}. A −110 bet needs 52.4%.
      </p>
    </div>
  );
}

const VIEWS: { key: View; label: string }[] = [
  { key: "game", label: "Full game" },
  { key: "plays", label: "Best plays" },
  { key: "1h", label: "1st half" },
  { key: "model", label: "Matchup composite" },
];
const etDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);
const eventHref = (id: string) => `/sports/basketball/event/${encodeURIComponent(id)}`;

/**
 * College basketball's own page. Full game: the board's lines, book vs ARCHR,
 * the same rows as every league board. 1st half: the same layout with ARCHR's
 * first-half lines from the matchup composite (no book in the free feed posts
 * first-half prices). Matchup composite: every category behind the numbers.
 */
export default async function CbbPage({ searchParams }: { searchParams: Promise<{ date?: string; all?: string; view?: string }> }) {
  const params = await searchParams;
  const date = params.date && isValidEtDate(params.date) ? params.date : todayEt();
  const showAll = params.all === "1";
  const view: View = params.view === "1h" || params.view === "model" || params.view === "plays" ? params.view : "game";
  const board = await getCbbBoard(date);
  const ffRecords = view === "1h" || view === "model" ? await getCbbFourFactorsRecords().catch(() => []) : [];
  const liveAudit = view === "model" ? await getCbbAudit().catch(() => null) : null;
  // Best plays tab (lib/cbb/plays.ts, leans.ts): the day's games cached 15 minutes per day; the live record once an hour.
  const [playGames, playsRecord] =
    view === "plays" || view === "1h" ? await Promise.all([getCbbPlayGames(date).catch(() => []), view === "plays" ? getCbbPlaysRecord().catch(() => null) : null]) : [[], null];
  const leanOf = (g: (typeof playGames)[number]) => ({ spread: spreadLean(g), total: totalLean(g) });
  // 1st half: the proxy-line leans for a game not yet started with a line on offer, the same reads Best plays ranks.
  const halfEdges = (e: { id: string; away: string; home: string }) => {
    const g = matchBoardGame(playGames, e);
    return g ? { ...h1Edges(g, leanOf), away: g.away, home: g.home } : null;
  };
  const surfacedCount = board.games.reduce((a, g) => a + g.reads.filter((r) => r.surfaced).length, 0);
  const rec = (key: string, surfaced: boolean) => board.records.find((r) => r.key === key && r.surfaced === surfaced);
  const events: BoardEvent[] =
    view === "model" || view === "plays" ? [] : ((await getSportBoard("basketball", "ncaab").catch(() => null))?.boards[0]?.events ?? []).filter((e) => etDay(e.startsAt) === date);
  // 1st half: every board game with its frozen read, then any frozen game the board no longer lists (started, or a past day).
  const halfRows = events.map((e) => ({ event: e, game: findCbbGame(board.games, e) }));
  // Games not frozen yet (a later day, or before the morning run): preview lines from the latest snapshot.
  const preview = view === "1h" && halfRows.some((r) => !r.game) ? await getCbbPreview(date).catch(() => []) : [];
  // The 1st-half line: the four-factors projection × the D1 first-half share where a game has a four-factors read (docs/cbb-audit.md);
  // else the composite's own first-half line.
  const ffDay = view === "1h" || view === "model" ? await getCbbFourFactorsDay(date).catch(() => []) : [];
  const halfLines = (e: { id: string; away: string; home: string }, game: (typeof board.games)[number] | null) => {
    const ff = findCbbGame(ffDay, e);
    if (ff) return { lines: fourFactorsH1(ff.read), preview: !ff.frozen };
    return { lines: game ? cbbProjection(game.reads).h1 : (findCbbGame(preview, e)?.projection.h1 ?? null), preview: !game };
  };
  const matched = new Set(halfRows.map((r) => r.game?.eventId).filter(Boolean));
  const halfExtra = board.games.filter((g) => !matched.has(g.eventId));
  const query = (v: View) => `/cbb?date=${date}${v === "game" ? "" : `&view=${v}`}`;

  return (
    <PageShell width="3xl">
      <SportCarousel active="cbb" />
      <h1 className="mt-5 font-display text-2xl font-extrabold uppercase italic leading-tight tracking-tight text-foreground">College Basketball</h1>
      <nav className="mt-3 flex gap-1 rounded-full bg-muted p-1 text-xs font-semibold" aria-label="Lines">
        {VIEWS.map((v) => (
          <a
            key={v.key}
            href={query(v.key)}
            aria-current={v.key === view ? "page" : undefined}
            className={`flex-1 rounded-full px-3 py-1.5 text-center ${v.key === view ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
          >
            {v.label}
          </a>
        ))}
      </nav>
      <DateNav basePath="/cbb" date={date} extraQuery={`${view === "game" ? "" : `&view=${view}`}${showAll ? "&all=1" : ""}`} />

      {view === "plays" && (
        <>
          <CbbPlays plays={cbbPlays(playGames)} live={playsRecord} date={date} />
          <CbbH1Plays plays={cbbH1Plays(playGames, leanOf)} live={playsRecord?.h1 ?? null} />
          <CbbLeans games={playGames} />
        </>
      )}

      {view === "game" && (
        <section className="mt-5">
          {events.length === 0 ? (
            <EmptyState title="No full-game lines for this day">The board lists today&apos;s and upcoming games; past days&apos; reads are under 1st half and Matchup composite.</EmptyState>
          ) : (
            <>
              <AllSportListHeader threeWay={false} vs />
              <div className="space-y-2">
                {events.map((e) => (
                  <AllSportEventRow key={e.id} event={e} sport="basketball" threeWay={false} vs />
                ))}
              </div>
            </>
          )}
        </section>
      )}

      {view === "1h" && (
        <section className="mt-5">
          <p className="mb-3 text-[11px] text-muted-foreground">
            No book in our free feed posts first-half lines, so each game is read against a <strong className="text-foreground">proxy line</strong>: the
            current full-game line × the share Division I teams score in the first half (53.5% of the margin, 46.8% of the total), shown as{" "}
            <span className="font-mono">1H +3.7</span> the way a book&apos;s line would be. ARCHR&apos;s number under it is the Four Factors projection × the
            same share. Green is the side our line takes, red the other; <strong className="text-foreground">PLAY</strong> marks a side in a first-half
            tier that held in both seasons (the same as Best plays). Confidence is how often that side covered the proxy at the same distance in the
            backtest. Books set real first-half lines on their own, so check the actual number before betting. Games already under way, or without a
            line, show ARCHR&apos;s own lines alone; no first-half moneyline yet.
          </p>
          <HalfRecord records={ffRecords} />
          {halfRows.length + halfExtra.length === 0 ? (
            <EmptyState title="No first-half lines for this day">They post each morning when the daily job reads the slate.</EmptyState>
          ) : (
            <>
              <AllSportListHeader threeWay={false} vs />
              <div className="space-y-2">
                {halfRows.map(({ event: e, game }) => (
                  <CbbHalfRow key={e.id} href={eventHref(e.id)} startsAt={e.startsAt.toISOString()} away={e.away} home={e.home} awayLogo={e.awayLogo} homeLogo={e.homeLogo} {...halfLines(e, game)} edges={halfEdges(e)} />
                ))}
                {halfExtra.map((g) => (
                  <CbbHalfRow key={g.eventId} href={eventHref(g.eventId)} startsAt={g.startsAt} away={g.away} home={g.home} lines={halfLines({ id: g.eventId, away: g.away, home: g.home }, g).lines} edges={halfEdges({ id: g.eventId, away: g.away, home: g.home })} />
                ))}
              </div>
            </>
          )}
        </section>
      )}

      {view === "model" && (<>
      <p className="mt-4 text-xs text-muted-foreground">
        Each category compares the two teams&apos; <strong>composites</strong> — the mean of a team&apos;s season average and its home (or away) average
        from TeamRankings — away minus home, so a positive number favors the away team. Only leans past their category&apos;s threshold are called.
        Experimental: every lean is recorded before tip and graded against the closing line and the final.
      </p>

      <section className="mt-5 rounded-xl border border-border bg-card p-3">
        <h2 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">What each category has done (graded against the closing line)</h2>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-xs">
            <thead className="text-[10px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="py-1 pr-2">Category</th>
                <th className="px-2 text-right">Called leans</th>
                <th className="px-2 text-right">Hit (95% range)</th>
                <th className="px-2 text-right">ROI</th>
                <th className="px-2 text-right">Every read</th>
                <th className="px-2 text-right">Straight up</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {CATEGORIES.map((c) => {
                const s = rec(c.key, true);
                const a = rec(c.key, false);
                return (
                  <tr key={c.key}>
                    <td className="py-1.5 pr-2 font-semibold text-foreground">{c.label}</td>
                    <td className="px-2 text-right font-mono">{s?.graded ?? 0}</td>
                    <td className="px-2 text-right font-mono">{s?.graded ? `${pct(s.hitRate)} (${pct(s.ci![0])}–${pct(s.ci![1])})` : "—"}</td>
                    <td className="px-2 text-right font-mono">{s?.roi === null || s?.roi === undefined ? "—" : signed(s.roi * 100)}{s?.roi !== null && s?.roi !== undefined ? "%" : ""}</td>
                    <td className="px-2 text-right font-mono">{a?.graded ? `${pct(a.hitRate)} of ${a.graded}` : "—"}</td>
                    <td className="px-2 text-right font-mono">{a?.straightUp ? `${pct(a.straightUp.wins / a.straightUp.n)} of ${a.straightUp.n}` : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          Spread and side categories are graded on whether the side they favor covers the closing spread; totals against the closing total. The
          first-half margin is graded on the half score against a proxy line, half the closing spread (the free feed carries no first-half
          prices); the first-half total is shown but not graded. Records start with the first frozen slate; a small sample says little.
        </p>
      </section>

      <section className="mt-5 rounded-xl border border-border bg-card p-3">
        <h2 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Four Factors model (adjusted efficiency + Oliver&apos;s four factors)</h2>
        <p className="mt-1 text-[11px] text-muted-foreground">
          Possession-based projection from our own opponent-adjusted efficiency and tempo, built from every Division I box score this season; confidence from how many of the eight four-factor battles the
          lean side wins. Each game&apos;s read is in its breakdown. Graded against the closing line; the record starts with the first frozen slate.
        </p>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[420px] text-left text-xs">
            <thead className="text-[10px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="py-1 pr-2">Read</th>
                <th className="px-2 text-right">Called</th>
                <th className="px-2 text-right">Hit (95% range)</th>
                <th className="px-2 text-right">ROI</th>
                <th className="px-2 text-right">Every read</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {[
                ["4f:spread:high", "Spread · high confidence"],
                ["4f:spread:medium", "Spread · medium confidence"],
                ["4f:spread:low", "Spread · low confidence"],
                ["4f:total", "Total"],
                ["4f:h1Spread", "1st-half spread"],
                ["4f:h1Total", "1st-half total"],
                ["4f:flag", "Against favorites that lose the factors"],
              ].map(([key, label]) => {
                const s = ffRecords.find((r) => r.key === key && r.surfaced);
                const a = ffRecords.find((r) => r.key === key && !r.surfaced);
                return (
                  <tr key={key}>
                    <td className="py-1.5 pr-2 font-semibold text-foreground">{label}</td>
                    <td className="px-2 text-right font-mono">{s?.graded ?? 0}</td>
                    <td className="px-2 text-right font-mono">{s?.graded && s.ci ? `${pct(s.hitRate)} (${pct(s.ci[0])}–${pct(s.ci[1])})` : "—"}</td>
                    <td className="px-2 text-right font-mono">{s?.roi == null ? "—" : `${signed(s.roi * 100)}%`}</td>
                    <td className="px-2 text-right font-mono">{a?.graded ? `${pct(a.hitRate)} of ${a.graded}` : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {liveAudit && <CbbAudit audit={liveAudit} games={liveAudit.games} title="Model audit · this season, live" note="Games both models read before tip; rebuilt hourly from stored rows." />}
      {(auditBackfill as unknown as { seasons: { label: string; from: string; to: string; games: number; compositeGames: number; audit: Audit }[] }).seasons
        .slice()
        .reverse()
        .map((s) => (
          <CbbAudit
            key={s.label}
            audit={s.audit}
            games={Math.max(s.games, s.compositeGames)}
            title={`Model audit · ${s.label} re-run (${s.from} to ${s.to}) · retrospective`}
            note="Ratings and stats from the games before each day only."
          />
        ))}

      <FourFactorsBackfill />

      <CbbBackfill />

      <div className="mt-5 flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {board.games.length} games · {surfacedCount} called leans
          {board.snapshot ? ` · TeamRankings as of ${board.snapshot.asOf}` : ""}
        </p>
        <a href={`/cbb?date=${date}&view=model${showAll ? "" : "&all=1"}`} className="text-xs font-semibold text-muted-foreground hover:text-foreground">
          {showAll ? "Called leans only" : "Show every category"}
        </a>
      </div>

      {board.games.length === 0 ? (
        <div className="mt-4">
          <EmptyState title="No frozen reads for this day">The daily job freezes each game&apos;s reads before tip; days before it ran have none.</EmptyState>
        </div>
      ) : (
        <ul className="mt-3 flex flex-col gap-4">
          {board.games.map((g) => {
            const reads = CATEGORIES.map((c) => g.reads.find((r) => r.category === c.key)).filter((r): r is CbbFrozenRead => !!r && (showAll || r.surfaced));
            return (
              <li key={g.eventId} className="rounded-xl border border-border bg-card p-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {time(g.startsAt)} ET{g.neutral ? " · neutral site" : ""} · line {g.lines.awaySpread === null ? "—" : `${shortName(g.away)} ${signed(g.lines.awaySpread)}`} · total {f1(g.lines.total)}
                </p>
                <p className="text-base font-bold text-foreground">
                  {g.away} <span className="text-muted-foreground">@</span> {g.home}
                </p>
                <div className="mt-2"><CbbProjectedLines projection={withFourFactors(cbbProjection(g.reads), findCbbGame(ffDay, { id: g.eventId, away: g.away, home: g.home })?.read ?? null)} away={g.away} home={g.home} market={g.lines} /></div>
                {reads.length === 0 ? (
                  <p className="mt-1 text-xs text-muted-foreground">No category clears its threshold.</p>
                ) : (
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full min-w-[620px] text-left text-xs">
                      <thead className="text-[10px] uppercase tracking-wide text-muted-foreground">
                        <tr>
                          <th className="py-1 pr-2">Category</th>
                          <th className="px-2">{shortName(g.away)} (away)</th>
                          <th className="px-2">{shortName(g.home)} ({g.neutral ? "neutral" : "home"})</th>
                          <th className="px-2 text-right">Matchup</th>
                          <th className="px-2 text-right">Edge</th>
                          <th className="px-2 text-right">Lean</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {reads.map((r) => (
                          <tr key={r.category} className={r.surfaced ? "" : "text-muted-foreground"}>
                            <td className="py-1.5 pr-2 font-semibold">{r.label}</td>
                            <td className="px-2"><Composites parts={r.awayComposites} /></td>
                            <td className="px-2"><Composites parts={r.homeComposites} /></td>
                            <td className="px-2 text-right font-mono">{r.kind === "total" ? f1(r.matchup) : Math.abs(r.matchup) < 2 ? signed(r.matchup, 3) : signed(r.matchup, 2)}</td>
                            <td className="px-2 text-right font-mono">{edgeText(r)}</td>
                            <td className="px-2 text-right">
                              {r.surfaced ? (
                                <span className="rounded-full bg-foreground px-2 py-0.5 text-[11px] font-bold text-background">{leanText(r, g.away, g.home)}</span>
                              ) : (
                                <span className="text-[11px]">{r.lean ? `${leanText(r, g.away, g.home)} (under threshold)` : "—"}</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <p className="mt-6 text-[11px] leading-relaxed text-muted-foreground">
        Composite = (season average + home average) ÷ 2 for the home team, (season average + away average) ÷ 2 for the away team; at a neutral
        site both use their away average. Matchup = away composite − home composite, oriented so positive favors the away team (lower-is-better
        stats such as defensive efficiency are flipped). Spread: the matchup is the projected away margin, edge = that margin + the away line,
        called at 12+ points. Total: each team&apos;s scoring composite against the other&apos;s allowed composite, edge against the posted total,
        called at 7+. First-half spread: against half the full-game spread (a proxy line), called at 9+. Other categories: the matchup in units
        of how widely a two-team difference in the stat varies across Division I (z), called at 1.5+. Thresholds were set before any result
        and are revisited only with graded results. The line
        shown is the one the free DraftKings feed carried when the reads were frozen. Research only; not a recommendation.
      </p>
      </>)}
    </PageShell>
  );
}
