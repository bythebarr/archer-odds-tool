import { FACTORS, FACTOR_WEIGHTS, SPREAD_CALL, TOTAL_CALL, type Battle, type FourFactorsRead } from "@/lib/cbb/fourFactors";
import { toHalf } from "@/lib/cbb/projections";

const f1 = (x: number) => x.toFixed(1);
const signed = (x: number, d = 1) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(d)}`;
const line = (x: number) => (x === 0 ? "PK" : x > 0 ? `+${x}` : `−${Math.abs(x)}`);

const CONFIDENCE: Record<string, { label: string; cls: string; why: string }> = {
  high: { label: "High confidence", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400", why: "wins 6+ of the 8 battles and the weighted factor edge clearly agrees" },
  medium: { label: "Medium confidence", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-400", why: "wins at least half the battles and the weighted factor edge leans its way" },
  low: { label: "Low confidence", cls: "bg-red-500/15 text-red-700 dark:text-red-400", why: "doesn't win the matchup on the four factors, so they don't back the projection" },
};

function BattleRow({ b, offense, defense }: { b: Battle; offense: string; defense: string }) {
  const winner = b.winner === (b.end === "awayOffense" ? "away" : "home") ? offense : defense;
  const strong = Math.abs(b.z) >= 0.5;
  return (
    <div className="flex items-center justify-between gap-2 py-0.5">
      <span className="min-w-0 text-[11px] text-muted-foreground">
        <span className="font-semibold text-foreground">{offense}</span> off vs <span className="font-semibold text-foreground">{defense}</span> def{" "}
        <span className="whitespace-nowrap font-mono tabular-nums">
          {f1(b.offense)} vs {f1(b.defenseAllows)} → <span className="font-semibold text-foreground">{f1(b.expected)}</span>
        </span>
      </span>
      <span className={`shrink-0 rounded-full px-1.5 py-px text-[10px] font-bold ${strong ? "bg-foreground text-background" : "bg-muted text-foreground"}`}>
        {winner} {signed(Math.abs(b.z), 2)}
      </span>
    </div>
  );
}

/** Efficiency alone, then each fitted correction (docs/cbb-factor-study.md), then v4's prior and scale (docs/cbb-edge-study.md), then v6's 3-point luck on the spread (docs/cbb-sos-metrics-study.md), in points. */
function Adjustments({ read, A, H }: { read: FourFactorsRead; A: string; H: string }) {
  const a = read.adjustments;
  const side = (x: number) => (x > 0 ? A : H);
  const big = FACTORS.map((f) => ({ ...f, pts: a.margin[f.key] })).filter((f) => Math.abs(f.pts) >= 0.05);
  // The factor matchup is v3's correction; v4's prior and scale are listed after it.
  const dMargin = (read.v3 ?? read.projection).awayMargin - a.base.awayMargin;
  const pr = a.prior;
  const scale = a.scale ?? 1;
  const team = (m: number) => (Math.abs(m) < 0.05 ? "even" : `${side(m)} by ${f1(Math.abs(m))}`);
  return (
    <div className="mt-2 rounded-lg bg-muted/40 p-2 text-[11px] text-muted-foreground">
      <p>
        <span className="font-semibold text-foreground">Efficiency alone:</span> {team(a.base.awayMargin)}, total {f1(a.base.total)}.
      </p>
      <p>
        <span className="font-semibold text-foreground">Factor matchup:</span>{" "}
        {Math.abs(dMargin) < 0.05 ? "no change" : `${signed(Math.abs(dMargin))} toward ${side(dMargin)}`}
        {big.length > 0 && ` (${big.map((f) => `${f.label.split(" (")[0]!.toLowerCase()} ${signed(Math.abs(f.pts))} ${side(f.pts)}`).join(", ")})`}.
      </p>
      <p>
        <span className="font-semibold text-foreground">3-point luck:</span>{" "}
        {Math.abs(a.totalOpp3) < 0.05
          ? "both defenses' opponents have shot about average from three"
          : a.totalOpp3 > 0
            ? `opponents have shot cold from three against these defenses, which mostly doesn't last: ${signed(a.totalOpp3)} to the total`
            : `opponents have shot hot from three against these defenses, which mostly doesn't last: ${signed(a.totalOpp3)} to the total`}
        ; shooting already counted in efficiency {signed(a.totalShooting)}.
      </p>
      {pr && (
        <p>
          <span className="font-semibold text-foreground">Last season:</span> read on last season&apos;s final ratings, {team(pr.read.awayMargin)}. With{" "}
          {pr.games} games played it counts {Math.round(pr.weight * 100)}%: {Math.abs(pr.awayMargin) < 0.05 ? "no change" : `${signed(Math.abs(pr.awayMargin))} toward ${side(pr.awayMargin)}`}, {signed(pr.total)} to the total.
        </p>
      )}
      {scale !== 1 && (
        <p>
          <span className="font-semibold text-foreground">{read.conference ? "Conference game" : "Non-conference game"}:</span> margin ×{scale.toFixed(2)}
          {read.conference ? " (conference margins run smaller than the ratings say)" : " (non-conference margins run bigger: mismatched schedules)"}.
        </p>
      )}
      {a.threeLuck && (
        <p>
          <span className="font-semibold text-foreground">3-point luck (spread):</span>{" "}
          {Math.abs(a.threeLuck.awayMargin) < 0.05
            ? "both matchups' threes have gone about even"
            : `threes have gone ${f1(Math.abs(a.threeLuck.edge))} points of 3P% better for ${side(a.threeLuck.edge)} (its 3P% and what the other defense allows), which mostly doesn't last: ${signed(Math.abs(a.threeLuck.awayMargin))} toward ${side(a.threeLuck.awayMargin)}`}
          .
        </p>
      )}
    </div>
  );
}

/**
 * The possession-based four-factors read for one game (docs/cbb-four-factors.md):
 * the projected score from adjusted efficiency and tempo, the eight battles
 * (four factors at both ends), the lean against the line and how confident
 * the factors make it, and the flag when the favorite doesn't win the matchup.
 */
export function FourFactorsPanel({ read, frozen, asOf }: { read: FourFactorsRead; frozen: boolean; asOf: string }) {
  const A = read.awayTeam;
  const H = read.homeTeam;
  const p = read.projection;
  const name = (s: "away" | "home") => (s === "away" ? A : H);
  const modelSpread = toHalf(-p.awayMargin);
  const leanLine = (side: "away" | "home") => (read.lines.awaySpread === null ? "" : ` ${line(side === "away" ? read.lines.awaySpread : -read.lines.awaySpread)}`);
  const conf = read.spread.confidence ? CONFIDENCE[read.spread.confidence] : null;
  const leader = read.wins.away === read.wins.home ? null : read.wins.away > read.wins.home ? "away" : "home";
  const edgeSide = Math.abs(read.factorEdge) < 0.005 ? null : read.factorEdge > 0 ? "away" : "home";

  return (
    <div className="min-w-0 rounded-xl border border-border bg-card p-3">
      {/* The lean, and how much to trust it. */}
      <div className="flex flex-wrap items-center gap-2">
        {read.spread.lean ? (
          <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${read.spread.surfaced ? "bg-foreground text-background" : "bg-muted text-foreground"}`}>
            {read.spread.surfaced ? "Lean" : "Slight lean"}: {name(read.spread.lean)}
            {leanLine(read.spread.lean)}
          </span>
        ) : (
          <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">No spread posted: no side lean</span>
        )}
        {conf && <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${conf.cls}`}>{conf.label}</span>}
        {read.total.lean && (
          <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${read.total.surfaced ? "bg-foreground text-background" : "bg-muted text-foreground"}`}>
            {read.total.surfaced ? "" : "Slight "}
            {read.total.lean === "over" ? "Over" : "Under"} {read.lines.total}
          </span>
        )}
      </div>
      {read.spread.edge !== null && conf && read.spread.lean && (
        <p className="mt-1.5 text-xs text-muted-foreground">
          The projection is {signed(Math.abs(read.spread.edge))} pts better for {name(read.spread.lean)} than the line
          {Math.abs(read.spread.edge) < SPREAD_CALL ? ` (a lean is called at ${SPREAD_CALL}+)` : ""}; {name(read.spread.lean)} {conf.why}.
        </p>
      )}

      {/* Projected score. */}
      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-lg bg-muted/50 px-2 py-1.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Projected score</p>
          <p className="font-mono text-sm font-bold tabular-nums">
            {Math.round(p.awayPts)}–{Math.round(p.homePts)}
          </p>
          <p className="truncate text-[10px] text-muted-foreground">
            {A} – {H}
          </p>
        </div>
        <div className="rounded-lg bg-muted/50 px-2 py-1.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">ARCHR spread</p>
          <p className="font-mono text-sm font-bold tabular-nums">{modelSpread === 0 ? "PK" : `${modelSpread < 0 ? A : H} −${Math.abs(modelSpread)}`}</p>
          <p className="font-mono text-[10px] text-muted-foreground">mkt {read.lines.awaySpread === null ? "—" : `${A} ${line(read.lines.awaySpread)}`}</p>
        </div>
        <div className="rounded-lg bg-muted/50 px-2 py-1.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">ARCHR total</p>
          <p className="font-mono text-sm font-bold tabular-nums">{toHalf(p.total)}</p>
          <p className="font-mono text-[10px] text-muted-foreground">mkt {read.lines.total ?? "—"}</p>
        </div>
      </div>

      {/* Efficiency and tempo behind the score. */}
      <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-[340px] text-left text-xs">
        <thead className="text-[10px] uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="py-1 pr-2" />
            <th className="px-2 text-right">Rank</th>
            <th className="px-2 text-right">Adj. off</th>
            <th className="px-2 text-right">Adj. def</th>
            <th className="px-2 text-right">Tempo</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border font-mono tabular-nums">
          {(["away", "home"] as const).map((s) => (
            <tr key={s}>
              <td className="py-1 pr-2 font-sans font-semibold">{name(s)}</td>
              <td className="px-2 text-right">#{read.ranks[s]}</td>
              <td className="px-2 text-right">{f1(read.efficiency[s].adjOe)}</td>
              <td className="px-2 text-right">{f1(read.efficiency[s].adjDe)}</td>
              <td className="px-2 text-right">{f1(read.efficiency[s].adjT)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      <p className="mt-1 text-[11px] text-muted-foreground">
        {f1(p.possessions)} possessions projected; points per 100 possessions, adjusted for opponents (lower defense is better).
        {read.neutral ? " Neutral site: no home court." : ` Home court worth 3 pts to ${H}.`}
      </p>

      {/* What the fitted corrections changed (v3 and v4 reads; older frozen reads have none), then v4's prior and scale. */}
      {read.adjustments && <Adjustments read={read} A={A} H={H} />}

      {/* The eight battles. */}
      <div className="mt-3 flex items-center justify-between gap-2">
        <p className="text-sm font-bold text-foreground">
          {leader ? `${name(leader)} wins ${read.wins[leader]} of 8 battles` : "The battles split 4–4"}
        </p>
        <div className="flex gap-0.5" aria-hidden>
          {read.battles.map((b, i) => (
            <span key={i} className={`h-3 w-3 rounded-sm ${b.winner === "away" ? "bg-foreground" : "bg-brand"}`} />
          ))}
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground">
        <span className="mr-1 inline-block h-2 w-2 rounded-sm bg-foreground" />
        {A} <span className="ml-2 mr-1 inline-block h-2 w-2 rounded-sm bg-brand" />
        {H} · weighted factor edge {edgeSide ? `${signed(Math.abs(read.factorEdge), 2)} ${name(edgeSide)}` : "even"}{" "}(Oliver&apos;s weights)
      </p>
      <div className="mt-2 divide-y divide-border">
        {FACTORS.map((f) => (
          <div key={f.key} className="py-1.5">
            <p className="text-xs font-semibold">
              {f.label} <span className="font-normal text-muted-foreground">· {Math.round(FACTOR_WEIGHTS[f.key] * 100)}% weight</span>
            </p>
            <BattleRow b={read.battles.find((b) => b.end === "awayOffense" && b.factor === f.key)!} offense={A} defense={H} />
            <BattleRow b={read.battles.find((b) => b.end === "homeOffense" && b.factor === f.key)!} offense={H} defense={A} />
          </div>
        ))}
      </div>
      <p className="mt-1 text-[11px] text-muted-foreground">
        Each line: the offense&apos;s rate vs what the defense allows its opponents → the expected rate in this game, and who wins that battle by how many Division I
        standard deviations (dark: a clear win, 0.5+). Turnovers: lower is better for the offense.
      </p>

      {read.notes.length > 0 && (
        <ul className="mt-3 space-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-foreground">
          {read.notes.map((n) => (
            <li key={n}>⚠ {n}</li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-[10px] text-muted-foreground">
        Ratings from Division I box scores through {asOf || "yesterday"}, adjusted for opponents and home court. {frozen ? "Recorded before tip and graded against the closing line." : "Computed from the latest numbers; the graded read is the one recorded before tip."} A
        side lean is called at {SPREAD_CALL}+ pts off the spread unless the factors don&apos;t back it; a total at {TOTAL_CALL}+. Experimental and
        ungraded so far.
      </p>
    </div>
  );
}
