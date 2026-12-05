import Link from "next/link";
import { ArchrCell, Team, gridOf, signedLine } from "@/components/allSports/AllSportEventRow";
import { handicap, toHalf, type CbbLines } from "@/lib/cbb/projections";

function startLabel(iso: string): string {
  return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }).format(new Date(iso));
}

/**
 * One game's first-half lines, laid out like the full-game board row (away
 * over home: spread, total, money). No book in the free feed posts first-half
 * prices, so every cell is ARCHR's own line from the matchup composite —
 * dashed, like an unpriced full-game cell, so it never reads as a bettable price.
 */
export function CbbHalfRow({
  href,
  startsAt,
  away,
  home,
  awayLogo = "",
  homeLogo = "",
  lines,
  preview = false,
}: {
  href: string;
  startsAt: string;
  away: string;
  home: string;
  awayLogo?: string;
  homeLogo?: string;
  lines: CbbLines | null;
  /** From the latest numbers, before the game-day read is recorded. */
  preview?: boolean;
}) {
  const grid = gridOf(false, false, true);
  return (
    <div className="rounded-xl border border-border bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      <div className="flex items-center justify-between px-3 pb-1.5 pt-2.5 text-[11px]">
        <span className="font-medium text-muted-foreground">{startLabel(startsAt)} · 1st half{preview && lines ? " · preview" : ""}</span>
        <Link href={href} className="font-semibold text-primary hover:underline">
          Breakdown ›
        </Link>
      </div>
      <div className="space-y-1.5 px-3 pb-3">
        {(["away", "home"] as const).map((side) => (
          <div key={side} className={`${grid} items-center`}>
            <Team name={side === "away" ? away : home} logo={side === "away" ? awayLogo : homeLogo} href={href} score={null} />
            <ArchrCell href={href} value={lines?.awayMargin != null ? signedLine(handicap(lines.awayMargin, side)) : null} />
            <ArchrCell href={href} top={side === "away" ? "ARCHR O" : "ARCHR U"} value={lines?.total != null ? `${toHalf(lines.total)}` : null} />
            <ArchrCell href={href} value={null} />
          </div>
        ))}
      </div>
    </div>
  );
}
