import backfill from "@/lib/cbb/backfill.json";
import { CATEGORIES } from "@/lib/cbb/categories";
import type { CategoryRecord } from "@/lib/cbb/grade";

/**
 * The season-so-far backfill (scripts/cbb-backfill.ts, docs/cbb-backfill.md):
 * every category re-run over this season's slates with the stats as they
 * stood before each day, graded against the DraftKings close and the final.
 * Retrospective — kept apart from the forward record above it, which is the
 * one that counts. A static file built with the code: no work per view.
 */
const pct = (x: number | null) => (x === null ? "—" : `${Math.round(x * 100)}%`);
const signed = (x: number | null) => (x === null ? "—" : `${x > 0 ? "+" : ""}${(x * 100).toFixed(1)}%`);

interface Backfill {
  from: string;
  to: string;
  generatedAt: string;
  coverage: { days: number; games: number; mapped: number; withLine: number; skipped: number };
  reads: number;
  records: CategoryRecord[];
}

export function CbbBackfill() {
  const b = backfill as unknown as Backfill;
  if (!b.reads) return null; // results not built yet: show nothing rather than an empty table
  const rec = (key: string, surfaced: boolean) => b.records.find((r) => r.key === key && r.surfaced === surfaced);
  return (
    <section className="mt-5 rounded-xl border border-dashed border-border p-3">
      <h2 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
        This season, re-run ({b.from} to {b.to}) · retrospective
      </h2>
      <p className="mt-1 text-[11px] text-muted-foreground">
        Every category re-run over {b.coverage.withLine.toLocaleString()} games with the TeamRankings numbers as they stood the morning of each
        game (no later games in them), graded against DraftKings&apos; closing line and the final. Not the forward record above: the lean here is
        set against the closing line, and the thresholds were chosen with this season in view.
      </p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-xs">
          <thead className="text-[10px] uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="py-1 pr-2">Category</th>
              <th className="px-2 text-right">Called</th>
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
                  <td className="px-2 text-right font-mono">{s?.graded && s.ci ? `${pct(s.hitRate)} (${pct(s.ci[0])}–${pct(s.ci[1])})` : "—"}</td>
                  <td className="px-2 text-right font-mono">{signed(s?.roi ?? null)}</td>
                  <td className="px-2 text-right font-mono">{a?.graded ? `${pct(a.hitRate)} of ${a.graded}` : "—"}</td>
                  <td className="px-2 text-right font-mono">{a?.straightUp ? `${pct(a.straightUp.wins / a.straightUp.n)} of ${a.straightUp.n}` : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
