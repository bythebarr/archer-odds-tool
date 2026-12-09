import Link from "next/link";
import { ArchrCell, Team, gridOf, signedLine } from "@/components/allSports/AllSportEventRow";
import { handicap, toHalf, type CbbLines } from "@/lib/cbb/projections";
import type { H1Lean } from "@/lib/cbb/h1";
import { gapLabel } from "@/lib/cbb/plays";

function startLabel(iso: string): string {
  return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }).format(new Date(iso));
}

const spreadNum = (x: number) => (x === 0 ? "PK" : `${x > 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}`);
const r1 = (x: number) => Math.round(x * 10) / 10;

/** Confidence chip colors, as on the Best plays tab (CbbLeans). */
const CONF_TONE: Record<string, string> = {
  Strong: "bg-emerald-600 text-white dark:bg-emerald-500",
  Solid: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-200",
  Lean: "bg-muted text-foreground",
  "Coin flip": "bg-muted text-muted-foreground",
  "Small sample": "border border-dashed border-border text-muted-foreground",
};

/**
 * One cell: the proxy line read like a book's ("1H +3.7"), green on the side
 * our line takes and red on the other, with ARCHR's number under it. A side
 * in a first-half play tier gets a ring.
 */
function ProxyCell({ href, proxy, archr, tone, play }: { href: string; proxy: string; archr: string; tone: "value" | "worse" | "even"; play: boolean }) {
  const color = tone === "value" ? "text-emerald-600 dark:text-emerald-400" : tone === "worse" ? "text-red-600 dark:text-red-400" : "text-foreground";
  return (
    <Link
      href={href}
      className={`relative flex min-h-12 flex-col items-center justify-center rounded-lg bg-muted px-1 py-1 text-center hover:bg-muted-foreground/15 ${play ? "ring-1 ring-inset ring-emerald-600 dark:ring-emerald-400" : ""}`}
    >
      {play && (
        <span className="absolute -top-1.5 left-1/2 -translate-x-1/2 rounded bg-emerald-600 px-1 text-[9px] font-bold leading-[14px] text-white dark:bg-emerald-500">PLAY</span>
      )}
      <span className={`whitespace-nowrap font-mono text-[11.5px] font-semibold leading-tight ${color}`}>1H {proxy}</span>
      <span className="whitespace-nowrap font-mono text-[10.5px] leading-tight text-muted-foreground">ARCHR {archr}</span>
    </Link>
  );
}

/** The edge strip under a row: each lean, its gap, confidence and tier. */
function EdgeLine({ label, lean, away, home }: { label: string; lean: H1Lean; away: string; home: string }) {
  const c = lean.confidence;
  const pick =
    lean.side === "over" || lean.side === "under"
      ? `${lean.side === "over" ? "Over" : "Under"} ${lean.line.toFixed(1)}`
      : `${lean.side === "away" ? away : home} ${spreadNum(lean.line)}`;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <span className="w-12 shrink-0 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{label}</span>
      <span className="text-xs font-bold text-foreground">{pick}</span>
      <span className="text-[11px] text-muted-foreground">
        ours {lean.kind === "total" ? lean.model.toFixed(1) : spreadNum(lean.model)} · {gapLabel(lean.gap, lean.line)}
      </span>
      {c && <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${CONF_TONE[c.label]}`}>{c.score} · {c.label}</span>}
      {lean.h1Tier && (
        <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white dark:bg-emerald-500">1H play</span>
      )}
    </div>
  );
}

/**
 * One game's first-half lines, laid out like the full-game board row (away
 * over home: spread, total, money). No feed we read for free posts
 * first-half lines, so where a game has a line on offer the cells read the
 * proxy (the full-game line × the first-half share, lib/cbb/h1.ts) as if it
 * were the book's, against ARCHR's first-half number, with the edge,
 * confidence and play tier underneath, the same reads Best plays ranks.
 * Without one, ARCHR's own lines alone, dashed.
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
  edges = null,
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
  /** The proxy-line leans (h1Edges), for a game not yet started with a line on offer. */
  edges?: { spread: H1Lean | null; total: H1Lean | null; away: string; home: string } | null;
}) {
  const grid = gridOf(false, false, true);
  const sp = edges?.spread ?? null;
  const tot = edges?.total ?? null;

  const spreadCell = (side: "away" | "home") => {
    if (!sp) return <ArchrCell href={href} value={lines?.awayMargin != null ? signedLine(handicap(lines.awayMargin, side)) : null} />;
    const mine = sp.side === side;
    const proxy = mine ? sp.line : r1(-sp.line);
    const archr = mine ? sp.model : r1(-sp.model);
    return <ProxyCell href={href} proxy={spreadNum(proxy)} archr={spreadNum(archr)} tone={sp.gap === 0 ? "even" : mine ? "value" : "worse"} play={mine && !!sp.h1Tier} />;
  };
  const totalCell = (side: "away" | "home") => {
    const ou = side === "away" ? "over" : "under";
    if (!tot) return <ArchrCell href={href} top={side === "away" ? "ARCHR O" : "ARCHR U"} value={lines?.total != null ? `${toHalf(lines.total)}` : null} />;
    const mine = tot.side === ou;
    return (
      <ProxyCell href={href} proxy={`${ou === "over" ? "O" : "U"} ${tot.line.toFixed(1)}`} archr={tot.model.toFixed(1)} tone={tot.gap === 0 ? "even" : mine ? "value" : "worse"} play={mine && !!tot.h1Tier} />
    );
  };

  return (
    <div className="rounded-xl border border-border bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      <div className="flex items-center justify-between px-3 pb-1.5 pt-2.5 text-[11px]">
        <span className="font-medium text-muted-foreground">
          {startLabel(startsAt)} · 1st half{edges ? " · proxy line" : ""}
          {preview && lines ? " · preview" : ""}
        </span>
        <Link href={href} className="font-semibold text-primary hover:underline">
          Breakdown ›
        </Link>
      </div>
      <div className="space-y-1.5 px-3 pb-3">
        {(["away", "home"] as const).map((side) => (
          <div key={side} className={`${grid} items-center`}>
            <Team name={side === "away" ? away : home} logo={side === "away" ? awayLogo : homeLogo} href={href} score={null} />
            {spreadCell(side)}
            {totalCell(side)}
            <ArchrCell href={href} value={null} />
          </div>
        ))}
      </div>
      {edges && (sp || tot) && (
        <div className="space-y-1 border-t border-border px-3 py-2">
          {sp && <EdgeLine label="Spread" lean={sp} away={edges.away} home={edges.home} />}
          {tot && <EdgeLine label="Total" lean={tot} away={edges.away} home={edges.home} />}
        </div>
      )}
    </div>
  );
}
