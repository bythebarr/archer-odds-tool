import type { Audit, AuditModel } from "@/lib/cbb/audit";

/**
 * The models' self-audit (docs/cbb-audit.md): how far each ARCHR line missed
 * next to DraftKings' close, what happened when ARCHR sat far from the close,
 * which inputs look mis-weighted, and the latest day's biggest misses with
 * the part of the projection behind each. Renders stored or static data only.
 */
const MODEL: Record<AuditModel, string> = { "4f": "Four Factors", "4f-v3": "Four Factors v3 (before last season and the conference scale)", composite: "TeamRankings composite" };
const what = (kind: "margin" | "total", period: "game" | "1h") => `${period === "1h" ? "1st-half " : ""}${kind === "margin" ? "spread" : "total"}`;
const pts = (x: number | null | undefined, d = 1) => (x == null ? "—" : x.toFixed(d));
const signed = (x: number, d = 1) => `${x > 0 ? "+" : ""}${x.toFixed(d)}`;
const pct = (x: number | null | undefined) => (x == null ? "—" : `${Math.round(x * 100)}%`);
const RANK: Record<AuditModel, number> = { "4f": 0, "4f-v3": 4, composite: 8 };
const order = (a: { model: AuditModel; period: string; kind: string }) => RANK[a.model] + (a.period === "game" ? 0 : 2) + (a.kind === "margin" ? 0 : 1);

const INPUT: Record<string, string> = {
  "efg battle": "Shooting (eFG%) battle",
  "tov battle": "Turnover battle",
  "orb battle": "Offensive rebounding battle",
  "ftr battle": "Free-throw rate battle",
  "home court": "Home court",
  "rank gap": "Rank gap",
  "opponents' 3P% luck": "Opponents' 3P% luck",
  "shooting battles": "Combined shooting battles",
  tempo: "Tempo (possessions)",
};

export function CbbAudit({ audit, title, note, games }: { audit: Audit; title: string; note?: string; games: number }) {
  const accuracy = [...audit.accuracy].sort((a, b) => order(a) - order(b));
  const gaps = audit.gaps.filter((g) => g.kind === "margin" && g.model !== "4f-v3").sort((a, b) => order(a) - order(b) || a.lo - b.lo);
  const flagged = audit.drift.filter((d) => d.flagged).sort((a, b) => Math.abs(b.r) - Math.abs(a.r));
  return (
    <section className="mt-5 rounded-xl border border-border bg-card p-3">
      <h2 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{title}</h2>
      <p className="mt-1 text-[11px] text-muted-foreground">
        {games.toLocaleString()} graded games. Each ARCHR line set against the final next to DraftKings&apos; close (the first half against the close ×
        the D1 first-half share: 53.5% of the margin, 46.8% of the total). {note}
      </p>

      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[520px] text-left text-xs">
          <thead className="text-[10px] uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="py-1 pr-2">Line</th>
              <th className="px-2 text-right">Games</th>
              <th className="px-2 text-right">ARCHR missed by</th>
              <th className="px-2 text-right">Close missed by</th>
              <th className="px-2 text-right">ARCHR closer</th>
              <th className="px-2 text-right" title="Mean of actual − ARCHR: + means results ran above the line (away side, or over)">Bias</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {accuracy.map((a) => (
              <tr key={`${a.model}${a.kind}${a.period}`}>
                <td className="py-1.5 pr-2 font-semibold text-foreground">
                  {MODEL[a.model]} · {what(a.kind, a.period)}
                </td>
                <td className="px-2 text-right font-mono">{a.games}</td>
                <td className="px-2 text-right font-mono">{pts(a.archrMiss)}</td>
                <td className="px-2 text-right font-mono">{pts(a.marketMiss)}</td>
                <td className="px-2 text-right font-mono">{pct(a.closer)}</td>
                <td className="px-2 text-right font-mono">{signed(a.bias)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="mt-4 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">When ARCHR&apos;s spread sits far from the close</h3>
      <div className="mt-1 overflow-x-auto">
        <table className="w-full min-w-[520px] text-left text-xs">
          <thead className="text-[10px] uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="py-1 pr-2">Line · gap from close</th>
              <th className="px-2 text-right">Games</th>
              <th className="px-2 text-right">ARCHR missed by</th>
              <th className="px-2 text-right">Close missed by</th>
              <th className="px-2 text-right">ARCHR&apos;s side won</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {gaps.map((g) => (
              <tr key={`${g.model}${g.period}${g.lo}`}>
                <td className="py-1.5 pr-2">
                  {MODEL[g.model]} · {what(g.kind, g.period)} · {g.hi == null || !Number.isFinite(g.hi) ? `${g.lo}+` : `${g.lo}–${g.hi}`} pts
                </td>
                <td className="px-2 text-right font-mono">{g.games}</td>
                <td className="px-2 text-right font-mono">{pts(g.archrMiss)}</td>
                <td className="px-2 text-right font-mono">{pts(g.marketMiss)}</td>
                <td className="px-2 text-right font-mono">{g.sideGames ? `${pct(g.sideHits / g.sideGames)} of ${g.sideGames}` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="mt-4 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Inputs that look mis-weighted</h3>
      {flagged.length ? (
        <ul className="mt-1 space-y-1 text-xs">
          {flagged.map((d) => (
            <li key={`${d.model}${d.kind}${d.period}${d.input}`}>
              <span className="font-semibold">{INPUT[d.input] ?? d.input}</span> ({MODEL[d.model]} {what(d.kind, d.period)}): the misses move{" "}
              <span className="font-mono">{signed(d.slope, 2)}</span> pts per unit {d.slope > 0 ? "with" : "against"} it, beyond the current weighting (r{" "}
              {d.r.toFixed(2)}, {d.games} games).
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-xs text-muted-foreground">None: no input&apos;s link to the misses clears the bar (2.5 standard errors on 200+ games).</p>
      )}

      {audit.misses.some((m) => m.model !== "4f-v3") && (
        <>
          <h3 className="mt-4 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Biggest misses, {audit.latestDay}</h3>
          <div className="mt-1 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead className="text-[10px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="py-1 pr-2">Game · line</th>
                  <th className="px-2 text-right">ARCHR</th>
                  <th className="px-2 text-right">Close</th>
                  <th className="px-2 text-right">Result</th>
                  <th className="px-2">What pushed it off</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {audit.misses.filter((m) => m.model !== "4f-v3").map((m) => (
                  <tr key={`${m.model}${m.kind}${m.period}${m.game}`}>
                    <td className="py-1.5 pr-2">
                      {m.game} · {MODEL[m.model]} {what(m.kind, m.period)}
                    </td>
                    <td className="px-2 text-right font-mono">{m.kind === "margin" ? signed(m.projected) : pts(m.projected)}</td>
                    <td className="px-2 text-right font-mono">{m.market == null ? "—" : m.kind === "margin" ? signed(m.market) : pts(m.market)}</td>
                    <td className="px-2 text-right font-mono">{m.kind === "margin" ? signed(m.actual, 0) : m.actual}</td>
                    <td className="px-2">{m.culprit ? `${m.culprit.part} (${signed(m.culprit.points)})` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="mt-2 text-[11px] text-muted-foreground">
        Spreads are the away team&apos;s projected margin. A flagged input is a prompt to refit and confirm on another season, not an automatic change:
        early-season misses lean one way and later ones the other, so a November flag often fades. The early-season flags of 2026-27 (offensive
        rebounding, free throws, tempo) didn&apos;t survive that test (docs/cbb-audit.md).
      </p>
    </section>
  );
}
