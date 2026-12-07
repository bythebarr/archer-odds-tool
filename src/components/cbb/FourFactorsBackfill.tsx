import data from "@/lib/cbb/fourFactorsBackfill.json";
import { wilson, type CategoryRecord } from "@/lib/cbb/grade";

/**
 * The four-factors model replayed over this season (scripts/cbb-4f-backfill.ts,
 * docs/cbb-four-factors.md): ratings from the box scores before each day only,
 * each game read against DraftKings' close and graded on the final.
 * Retrospective, kept apart from the forward record. A static file built with
 * the code: no work per view.
 */
interface Backfill {
  from: string;
  to: string;
  minGames: number;
  coverage: { d1Games: number; rated: number; withLine: number; thin: number };
  accuracy: { games: number; marginMae: { model: number; close: number }; totalMae: { model: number; close: number } };
  records: CategoryRecord[];
  favoriteLosesFactors: { n: number; covers: number; pushes: number; ctrlN: number; ctrlCovers: number; ctrlPushes: number };
}

const pct = (x: number | null | undefined) => (x == null ? "—" : `${Math.round(x * 100)}%`);
const roi = (x: number | null | undefined) => (x == null ? "—" : `${x > 0 ? "+" : ""}${(x * 100).toFixed(1)}%`);
const range = (r: CategoryRecord | undefined) => (r?.graded && r.ci ? `${pct(r.hitRate)} (${pct(r.ci[0])}–${pct(r.ci[1])})` : "—");

export function FourFactorsBackfill() {
  const b = data as unknown as Backfill;
  if (!b.coverage?.withLine) return null;
  const rec = (key: string, surfaced: boolean) => b.records.find((r) => r.key === key && r.surfaced === surfaced);
  const f = b.favoriteLosesFactors;
  const fadeN = f.n - f.pushes;
  const fadeHits = fadeN - f.covers;
  const fadeCi = wilson(fadeHits, fadeN);
  const ctrlRate = f.ctrlCovers / Math.max(1, f.ctrlN - f.ctrlPushes);
  return (
    <section className="mt-5 rounded-xl border border-dashed border-border p-3">
      <h2 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
        Four Factors, re-run ({b.from} to {b.to}) · retrospective
      </h2>
      <p className="mt-1 text-[11px] text-muted-foreground">
        {b.coverage.withLine.toLocaleString()} Division I games where both teams had {b.minGames}+ rated games, each read with ratings from the games
        before that day only, against DraftKings&apos; closing line. {b.coverage.thin.toLocaleString()} early-season games were too soon to read.
      </p>
      <p className="mt-2 text-xs">
        <span className="font-semibold">Accuracy:</span> the projected margin missed the final by{" "}
        <span className="font-mono">{b.accuracy.marginMae.model.toFixed(1)}</span> pts on average; the closing spread by{" "}
        <span className="font-mono">{b.accuracy.marginMae.close.toFixed(1)}</span>. Totals: <span className="font-mono">{b.accuracy.totalMae.model.toFixed(1)}</span> vs{" "}
        <span className="font-mono">{b.accuracy.totalMae.close.toFixed(1)}</span>. The close is still the sharper number.
      </p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[480px] text-left text-xs">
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
              ["4f:spread", "Spread · all tiers"],
              ["4f:spread:high", "Spread · high confidence"],
              ["4f:spread:medium", "Spread · medium confidence"],
              ["4f:spread:low", "Spread · low confidence"],
              ["4f:total", "Total"],
              ["4f:h1Spread", "1st-half spread"],
              ["4f:h1Total", "1st-half total"],
              ["4f:flag", "Against favorites that lose the factors"],
            ].map(([key, label]) => {
              const s = rec(key!, true);
              const a = rec(key!, false);
              return (
                <tr key={key}>
                  <td className="py-1.5 pr-2 font-semibold text-foreground">{label}</td>
                  <td className="px-2 text-right font-mono">{s?.graded ?? 0}</td>
                  <td className="px-2 text-right font-mono">{range(s)}</td>
                  <td className="px-2 text-right font-mono">{roi(s?.roi)}</td>
                  <td className="px-2 text-right font-mono">{a?.graded ? `${range(a)} of ${a.graded}` : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs">
        <span className="font-semibold">Favorites that lose the factors</span> ({f.n} games): covered {pct(f.covers / Math.max(1, fadeN))}; going against them hit{" "}
        {pct(fadeHits / Math.max(1, fadeN))}
        {fadeCi ? ` (${pct(fadeCi[0])}–${pct(fadeCi[1])})` : ""}. Other favorites covered {pct(ctrlRate)} of {f.ctrlN - f.ctrlPushes}.
      </p>
      <p className="mt-1 text-[11px] text-muted-foreground">
        A −110 bet needs 52.4% to break even. The confidence tiers don&apos;t separate, and the called totals&apos; run here didn&apos;t hold over all of last
        season (50.5% of 297). Going against flagged favorites is the one read that held in both seasons (55.4% of 742 last season): now tracked
        forward. Context, not picks; the forward record above is the one that counts.
      </p>
    </section>
  );
}
