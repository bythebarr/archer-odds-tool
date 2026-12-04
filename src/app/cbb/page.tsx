import type { Metadata } from "next";
import { todayEt, isValidEtDate } from "@/lib/dateEt";
import { getCbbBoard } from "@/lib/cbb/board";
import { CATEGORIES } from "@/lib/cbb/categories";
import type { CbbFrozenRead } from "@/lib/cbb/daily";
import { PageShell, PageHeader } from "@/components/PageShell";
import { DateNav } from "@/components/DateNav";
import { EmptyState } from "@/components/EmptyState";
import { CbbBackfill } from "@/components/cbb/CbbBackfill";

/**
 * College basketball: the TeamRankings matchup composite (docs/cbb-composite.md).
 * Every number is the daily job's frozen read; this page only reads stored rows.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export const metadata: Metadata = {
  title: "College basketball — matchup composite (experimental)",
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
        <span key={p.stat} className="block" title={`${p.stat}: season ${p.season} · ${p.venue} ${p.venueAvg} → composite ${p.composite}`}>
          {parts.length > 1 && <span className="text-muted-foreground">{i === 0 ? "for " : "alw "}</span>}
          {stat(p.season)}
          <span className="text-muted-foreground"> | {p.venue === "home" ? "H" : "A"} </span>
          {stat(p.venueAvg)}
          <span className="text-muted-foreground"> → </span>
          <span className="font-semibold text-foreground">{stat(p.composite, 2)}</span>
        </span>
      ))}
    </span>
  );
}

/** A projected away margin as a line: the favorite and its number ("Duke −6.5"). */
function asLine(awayMargin: number | null, away: string, home: string): string {
  if (awayMargin === null || !Number.isFinite(awayMargin)) return "—";
  if (Math.abs(awayMargin) < 0.05) return "Pick";
  return awayMargin > 0 ? `${shortName(away)} −${awayMargin.toFixed(1)}` : `${shortName(home)} −${(-awayMargin).toFixed(1)}`;
}

/**
 * The model's own lines for the game, full game and first half, beside the
 * market's. The free feed has no first-half prices, so the 1H spread's market
 * column is the proxy it's graded against (half the full-game spread).
 */
function ProjectedLines({ reads, away, home, lines }: { reads: CbbFrozenRead[]; away: string; home: string; lines: { awaySpread: number | null; total: number | null } }) {
  const m = (key: string) => {
    const r = reads.find((x) => x.category === key);
    return r && Number.isFinite(r.matchup) ? r.matchup : null;
  };
  const marketSide = (awaySpread: number | null) => (awaySpread === null ? "—" : asLine(-awaySpread, away, home));
  const rows: [string, string, string][] = [
    ["Spread", asLine(m("spread"), away, home), marketSide(lines.awaySpread)],
    ["Total", f1(m("total")), f1(lines.total)],
    ["1st-half spread", asLine(m("h1Spread"), away, home), lines.awaySpread === null ? "—" : `${marketSide(lines.awaySpread / 2)} (½ game)`],
    ["1st-half total", f1(m("h1Total")), "— (no 1H price)"],
  ];
  return (
    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
      {rows.map(([label, proj, market]) => (
        <div key={label} className="rounded-lg bg-muted/50 px-2 py-1.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
          <p className="font-mono text-sm font-bold tabular-nums text-foreground">{proj}</p>
          <p className="font-mono text-[11px] tabular-nums text-muted-foreground">market {market}</p>
        </div>
      ))}
    </div>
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

export default async function CbbPage({ searchParams }: { searchParams: Promise<{ date?: string; all?: string }> }) {
  const params = await searchParams;
  const date = params.date && isValidEtDate(params.date) ? params.date : todayEt();
  const showAll = params.all === "1";
  const board = await getCbbBoard(date);
  const surfacedCount = board.games.reduce((a, g) => a + g.reads.filter((r) => r.surfaced).length, 0);
  const rec = (key: string, surfaced: boolean) => board.records.find((r) => r.key === key && r.surfaced === surfaced);

  return (
    <PageShell width="3xl">
      <PageHeader
        title="College basketball · matchup composite"
        description={
          <>
            Every game gets the model&apos;s own lines — spread, total, first-half spread and first-half total — beside the market&apos;s. Each category compares the two teams&apos; <strong>composites</strong> — the mean of a team&apos;s season average and its home (or away)
            average from TeamRankings — away minus home, so a positive number favors the away team. Only leans past their category&apos;s threshold
            are called. Experimental: every lean is recorded before tip and graded against the closing line and the final.
          </>
        }
      />
      <DateNav basePath="/cbb" date={date} extraQuery={showAll ? "&all=1" : ""} />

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

      <CbbBackfill />

      <div className="mt-5 flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {board.games.length} games · {surfacedCount} called leans
          {board.snapshot ? ` · TeamRankings as of ${board.snapshot.asOf}` : ""}
        </p>
        <a href={`/cbb?date=${date}${showAll ? "" : "&all=1"}`} className="text-xs font-semibold text-muted-foreground hover:text-foreground">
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
                <ProjectedLines reads={g.reads} away={g.away} home={g.home} lines={g.lines} />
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
    </PageShell>
  );
}
