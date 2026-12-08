import { PLAY_TIERS, gapLabel, pickLabel, roi110, winRate, type CbbPlay, type LiveTierRecord, type PlayRecord } from "@/lib/cbb/plays";
import { wilson } from "@/lib/cbb/grade";

/**
 * The day's best plays (lib/cbb/plays.ts, docs/cbb-plays.md): games where the
 * four-factors line sits 4+ points off the book's spread or 6+ off its total,
 * each with its tier's record over the last two seasons and its live record.
 * Reads cached rows only.
 */
const pct = (x: number | null | undefined) => (x == null ? "—" : `${Math.round(x * 100)}%`);
const signed = (x: number | null | undefined, d = 1) => (x == null ? "—" : `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(d)}`);
const time = (iso: string) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }).format(new Date(iso));
const rec = (r: PlayRecord) => `${r.w}–${r.l}`;
const ci = (r: PlayRecord) => {
  const c = wilson(r.w, r.w + r.l);
  return c ? `${pct(c[0])}–${pct(c[1])}` : "—";
};
/** A spread side's number as a line ("+3.5", "−2"), a total as is. */
const num = (p: CbbPlay, x: number) => (p.side === "over" || p.side === "under" ? x.toFixed(1) : x === 0 ? "PK" : signed(x));
const eventHref = (id: string) => `/sports/basketball/event/${encodeURIComponent(id)}`;

export function CbbPlays({ plays, live, date }: { plays: CbbPlay[]; live: { records: LiveTierRecord[]; games: number } | null; date: string }) {
  return (
    <section className="mt-5 rounded-xl border border-border bg-card p-3">
      <h2 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Best plays · {date}</h2>
      <p className="mt-1 text-[11px] text-muted-foreground">
        Games where ARCHR&apos;s Four Factors line sits far from DraftKings&apos; line. Over the last two seasons the line then moved toward ours in
        about 8 of 10 of these games, and our side won 57–81% at the opening number depending on the tier, but about half at the close. So{" "}
        <strong className="text-foreground">the edge is in getting the number early</strong>: each play shows the line now, the open, and how far it
        has already moved our way. Lines post the evening before; this list refreshes every 15 minutes.
      </p>

      {plays.length === 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">No plays on this day yet: no game not yet started sits 4+ points off its spread or 6+ off its total.</p>
      ) : (
        <ul className="mt-3 divide-y divide-border">
          {plays.map((p) => {
            const back = winRate(p.tier.atOpen);
            return (
              <li key={`${p.eventId}:${p.tier.kind}`} className="py-2">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <a href={eventHref(p.eventId)} className="text-sm font-bold text-foreground hover:underline">
                    {pickLabel(p)}
                  </a>
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {p.tier.label} · {pct(back)} of {p.tier.atOpen.w + p.tier.atOpen.l}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {p.away} {p.neutral ? "vs" : "@"} {p.home} · {time(p.startsAt)} ET · ours <span className="font-mono text-foreground">{num(p, p.model)}</span> vs{" "}
                  <span className="font-mono text-foreground">{num(p, p.line)}</span> now ({gapLabel(p.gap, p.line)})
                  {p.open !== null && (
                    <>
                      {" "}
                      · opened <span className="font-mono">{num(p, p.open)}</span>
                      {p.moved ? (
                        <span className={p.moved > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}>
                          {" "}
                          ({p.moved > 0 ? "moved our way" : "moved against"} {Math.abs(p.moved).toFixed(1)})
                        </span>
                      ) : (
                        " (no move yet)"
                      )}
                    </>
                  )}
                </p>
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-xs">
          <thead className="text-[10px] uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="py-1 pr-2">Tier</th>
              <th className="px-2 text-right">At the open (95% range)</th>
              <th className="px-2 text-right">ROI at −110</th>
              <th className="px-2 text-right">At the close</th>
              <th className="px-2 text-right">Line moved our way</th>
              <th className="px-2 text-right">Live: frozen line / close</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {PLAY_TIERS.map((t) => {
              const l = live?.records.find((r) => r.key === t.key);
              return (
                <tr key={t.key}>
                  <td className="py-1.5 pr-2 font-semibold text-foreground">
                    {t.label}
                    <span className="block text-[10px] font-normal text-muted-foreground">{t.seasons.map((s) => `${s.season} ${s.w}–${s.l}`).join(" · ")}</span>
                  </td>
                  <td className="px-2 text-right font-mono">
                    {rec(t.atOpen)} · {pct(winRate(t.atOpen))} ({ci(t.atOpen)})
                  </td>
                  <td className="px-2 text-right font-mono">{signed((roi110(t.atOpen) ?? 0) * 100)}%</td>
                  <td className="px-2 text-right font-mono">
                    {rec(t.atClose)} · {pct(winRate(t.atClose))}
                  </td>
                  <td className="px-2 text-right font-mono">
                    {t.moved.toward}/{t.moved.of} · {pct(t.moved.toward / t.moved.of)}
                  </td>
                  <td className="px-2 text-right font-mono">{l && l.posted.w + l.posted.l ? `${rec(l.posted)} / ${rec(l.close)}` : "none yet"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">
        Records re-run over 2025-26 and 2026-27 through Dec 6 with the current model (v4), each game read from the games before its day only, graded on
        the final against DraftKings&apos; opening and closing lines (scripts/cbb-plays-backtest.py). A −110 bet needs 52.4%. The neutral-site tier is
        the smallest (59 games) and was found by sorting the games into groups, so expect it to settle lower; the other tiers held in both seasons on their
        own. Live: each play judged at the line when it was frozen (the evening before at 11:37 pm ET once its line is posted, else 10:37 am ET) and at the close; it starts with v4&apos;s first freeze
        {live?.games ? ` (${live.games} graded games so far)` : ""}. Experimental: not betting advice.
      </p>
    </section>
  );
}
