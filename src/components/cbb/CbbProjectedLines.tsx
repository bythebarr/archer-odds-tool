import type { CbbProjection } from "@/lib/cbb/projections";
import { toHalf } from "@/lib/cbb/projections";

const shortName = (n: string) => n.split(" ").slice(0, -1).join(" ") || n;
const f1 = (x: number | null) => (x === null || !Number.isFinite(x) ? "—" : `${toHalf(x)}`);

/** A projected away margin as a line: the favorite and its number ("Duke −6.5"). */
function asLine(awayMargin: number | null, away: string, home: string): string {
  if (awayMargin === null || !Number.isFinite(awayMargin)) return "—";
  const h = toHalf(awayMargin);
  if (h === 0) return "Pick";
  return h > 0 ? `${shortName(away)} −${h}` : `${shortName(home)} −${-h}`;
}

/**
 * ARCHR's lines for a game, full game and first half, beside the market's.
 * The free feed has no first-half prices: the 1H spread's market column is
 * the proxy it's graded against (half the full-game spread), the 1H total has none.
 */
export function CbbProjectedLines({ projection, away, home, market }: { projection: CbbProjection; away: string; home: string; market: { awaySpread: number | null; total: number | null } }) {
  const marketSide = (awaySpread: number | null) => (awaySpread === null ? "—" : asLine(-awaySpread, away, home));
  const rows: [string, string, string][] = [
    ["Spread", asLine(projection.game.awayMargin, away, home), marketSide(market.awaySpread)],
    ["Total", f1(projection.game.total), market.total === null ? "—" : `${market.total}`],
    ["1st-half spread", asLine(projection.h1.awayMargin, away, home), market.awaySpread === null ? "—" : `${marketSide(market.awaySpread / 2)} (½ game)`],
    ["1st-half total", f1(projection.h1.total), "no 1H price"],
  ];
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {rows.map(([label, proj, mkt]) => (
        <div key={label} className="rounded-lg bg-muted/50 px-2 py-1.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
          <p className="font-mono text-sm font-bold tabular-nums text-foreground">ARCHR {proj}</p>
          <p className="font-mono text-[11px] tabular-nums text-muted-foreground">market {mkt}</p>
        </div>
      ))}
    </div>
  );
}
