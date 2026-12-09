import { H1_PLAY_TIERS, type H1LiveRecord, type H1Play } from "@/lib/cbb/h1";
import { gapLabel, pickLabel, roi110, winRate, type PlayRecord } from "@/lib/cbb/plays";
import { wilson } from "@/lib/cbb/grade";

/**
 * The day's first-half plays (lib/cbb/h1.ts): the tiers that held in both
 * seasons against a proxy line (the full-game line × the first-half share),
 * since no free feed posts first-half lines. Reads cached rows only.
 */
const pct = (x: number | null | undefined) => (x == null ? "—" : `${Math.round(x * 100)}%`);
const time = (iso: string) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }).format(new Date(iso));
const rec = (r: PlayRecord) => `${r.w}–${r.l}`;
const ci = (r: PlayRecord) => {
  const c = wilson(r.w, r.w + r.l);
  return c ? `${pct(c[0])}–${pct(c[1])}` : "—";
};
const num = (p: H1Play, x: number) => (p.side === "over" || p.side === "under" ? x.toFixed(1) : x === 0 ? "PK" : `${x > 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}`);

export function CbbH1Plays({ plays, live }: { plays: H1Play[]; live: H1LiveRecord[] | null }) {
  return (
    <section className="mt-5 rounded-xl border border-border bg-card p-3">
      <h2 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Best 1st-half plays · proxy line</h2>
      <p className="mt-1 text-[11px] text-muted-foreground">
        No free feed posts first-half lines for college basketball, so these are judged against a{" "}
        <strong className="text-foreground">proxy</strong>: the full-game line × the share Division I teams score in the first half (53.5% of the
        margin, 46.8% of the total). Our first-half number is the Four Factors line × the same share. Three groups held in both seasons: spreads
        6+ off at neutral sites and elsewhere (the second since v6&apos;s 3-point luck), and totals 6+ off. Books set real first-half lines on their own, so
        check the actual number before betting: these rates can run lower against it.
      </p>

      {plays.length === 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">No first-half plays on this day yet.</p>
      ) : (
        <ul className="mt-3 divide-y divide-border">
          {plays.map((p) => (
            <li key={`${p.eventId}:${p.tier.key}`} className="py-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <a href={`/sports/basketball/event/${encodeURIComponent(p.eventId)}`} className="text-sm font-bold text-foreground hover:underline">
                  1H {pickLabel(p)}
                </a>
                <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {p.tier.label} · {pct(winRate(p.tier.atOpen))} of {p.tier.atOpen.w + p.tier.atOpen.l}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {p.away} {p.neutral ? "vs" : "@"} {p.home} · {time(p.startsAt)} ET · ours <span className="font-mono text-foreground">{num(p, p.model)}</span> vs proxy{" "}
                <span className="font-mono text-foreground">{num(p, p.line)}</span> ({gapLabel(p.gap, p.line)}). The why is under this game in Every game below.
              </p>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[520px] text-left text-xs">
          <thead className="text-[10px] uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="py-1 pr-2">Tier</th>
              <th className="px-2 text-right">Proxy from the open (95% range)</th>
              <th className="px-2 text-right">ROI at −110</th>
              <th className="px-2 text-right">Proxy from the close</th>
              <th className="px-2 text-right">Live: frozen / close</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {H1_PLAY_TIERS.map((t) => {
              const l = live?.find((r) => r.key === t.key);
              const r = roi110(t.atOpen);
              return (
                <tr key={t.key}>
                  <td className="py-1.5 pr-2 font-semibold text-foreground">
                    {t.label}
                    <span className="block text-[10px] font-normal text-muted-foreground">{t.seasons.map((s) => `${s.season} ${s.w}–${s.l}`).join(" · ")}</span>
                  </td>
                  <td className="px-2 text-right font-mono">
                    {rec(t.atOpen)} · {pct(winRate(t.atOpen))} ({ci(t.atOpen)})
                  </td>
                  <td className="px-2 text-right font-mono">{r === null ? "—" : `${r > 0 ? "+" : "−"}${Math.abs(r * 100).toFixed(1)}%`}</td>
                  <td className="px-2 text-right font-mono">
                    {rec(t.atClose)} · {pct(winRate(t.atClose))}
                  </td>
                  <td className="px-2 text-right font-mono">{l && l.posted.w + l.posted.l ? `${rec(l.posted)} / ${rec(l.close)}` : "none yet"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">
        Re-run over 2025-26 and 2026-27 through Dec 7 with v6 (totals unchanged since v4), graded on the first-half score (scripts/cbb-plays-backtest.py). The first-half total
        tier was stronger last season (62%) than this one so far (53%). Live: each frozen read&apos;s first-half play, graded on the first-half score
        against the proxy from the frozen line and from the close. Experimental: not betting advice.
      </p>
    </section>
  );
}
