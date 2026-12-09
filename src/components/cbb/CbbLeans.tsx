import { spreadLean, totalLean, type GameLean } from "@/lib/cbb/leans";
import { gapLabel, pickLabel, type PlayGame } from "@/lib/cbb/plays";
import { h1Lean, type H1Tier } from "@/lib/cbb/h1";
import { Info } from "./Info";

/**
 * Every game's lean on the best-plays tab (lib/cbb/leans.ts): the side the
 * four-factors line takes on the spread and the total, a confidence score
 * (how often that side covered the opening line at the same distance over the
 * last two seasons) and the parts of the projection behind it, for and
 * against. Highest confidence first.
 */
const time = (iso: string) =>
  new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
  }).format(new Date(iso));
const pts = (x: number) => `${x > 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}`;
const num = (l: GameLean, x: number) =>
  l.kind === "total"
    ? x.toFixed(1)
    : x === 0
      ? "PK"
      : `${x > 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}`;

const TONE: Record<string, string> = {
  Strong: "bg-emerald-600 text-white dark:bg-emerald-500",
  Solid:
    "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-200",
  Lean: "bg-muted text-foreground",
  "Coin flip": "bg-muted text-muted-foreground",
  "Small sample": "border border-dashed border-border text-muted-foreground",
};

type AnyLean = GameLean & { h1Tier?: H1Tier | null; proxy?: true };

function Why({ lean, game }: { lean: AnyLean; game: PlayGame }) {
  const c = lean.confidence;
  return (
    <div className="space-y-1">
      <p>
        Ours{" "}
        <span className="font-mono text-foreground">
          {num(lean, lean.model)}
        </span>
        {lean.proxy ? " vs the proxy line" : ""} ·{" "}
        {gapLabel(lean.gap, lean.line)} off
        {c && (
          <>
            {" "}
            · confidence {c.score}: covered {c.w}–{c.l}{" "}
            {lean.proxy ? "against the proxy from the open" : "at the open"} at
            this distance, 95% range {c.range[0]}–{c.range[1]}%
          </>
        )}
      </p>
      {lean.for.length > 0 && (
        <ul className="space-y-0.5">
          {lean.for.map((r, i) => (
            <li key={i} className="flex gap-2">
              <span className="w-10 shrink-0 text-right font-mono text-emerald-700 dark:text-emerald-400">
                {pts(r.points!)}
              </span>
              <span>{r.text}</span>
            </li>
          ))}
        </ul>
      )}
      {lean.against.length > 0 && (
        <>
          <p className="pt-1 text-[10px] font-bold uppercase tracking-wide">
            Against
          </p>
          <ul className="space-y-0.5">
            {lean.against.map((r, i) => (
              <li key={i} className="flex gap-2">
                <span className="w-10 shrink-0 text-right font-mono text-rose-700 dark:text-rose-400">
                  {pts(r.points!)}
                </span>
                <span>{r.text}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="pt-1">
        Net: {lean.gap.toFixed(1)} points toward{" "}
        {pickLabel({
          side: lean.side,
          line: lean.line,
          away: game.away,
          home: game.home,
        })}
        . {lean.notes.join(" ")}
      </p>
    </div>
  );
}

function LeanBlock({ lean, game }: { lean: AnyLean; game: PlayGame }) {
  const c = lean.confidence;
  return (
    <Info
      className="mt-1"
      label={`Why ${pickLabel({ side: lean.side, line: lean.line, away: game.away, home: game.home })}`}
      summary={
        <div className="flex items-baseline gap-2">
          <span className="w-12 shrink-0 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
            {lean.proxy ? "1H " : ""}
            {lean.kind}
          </span>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-sm font-bold text-foreground">
              {pickLabel({
                side: lean.side,
                line: lean.line,
                away: game.away,
                home: game.home,
              })}
            </span>
            <span className="text-[11px] text-muted-foreground">
              {gapLabel(lean.gap, lean.line)}
            </span>
            {c && (
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${TONE[c.label]}`}
              >
                {c.score} · {c.label}
              </span>
            )}
            {(lean.tier || lean.h1Tier) && (
              <span className="rounded-full border border-border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide">
                Best play
              </span>
            )}
          </div>
        </div>
      }
    >
      <Why lean={lean} game={game} />
    </Info>
  );
}

export function CbbLeans({ games }: { games: PlayGame[] }) {
  const rows = games
    .map((g) => ({ g, spread: spreadLean(g), total: totalLean(g) }))
    .filter((r) => r.spread || r.total)
    .sort(
      (a, b) =>
        Math.max(
          b.spread?.confidence?.score ?? 0,
          b.total?.confidence?.score ?? 0,
        ) -
          Math.max(
            a.spread?.confidence?.score ?? 0,
            a.total?.confidence?.score ?? 0,
          ) || a.g.startsAt.localeCompare(b.g.startsAt),
    );
  return (
    <section className="mt-5 rounded-xl border border-border bg-card p-3">
      <Info
        label="How to read this"
        summary={
          <h2 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
            Every game: the lean and how confident
          </h2>
        }
      >
        The side ARCHR&apos;s Four Factors line takes against the line on offer.{" "}
        <strong className="text-foreground">Confidence</strong> is how often
        that side covered the opening line at the same distance from it over the
        last two seasons (the record is beside it). The range in brackets is how
        exactly that record pins the rate down: 95% of the time the true rate
        sits inside it, and it narrows as games are added. 52.4% breaks even at
        −110, so a coin flip is a pass. Under 50 graded games a bin shows{" "}
        <strong className="text-foreground">Small sample</strong> instead of a
        grade, and Strong also needs the range&apos;s low end at 57 or more.
        Opening spreads that contradict their own moneyline (a feed error) are
        left out of every record.{" "}
        <strong className="text-foreground">Why</strong> lists the parts of the
        projection in points (efficiency, home court, each of the four factors,
        last season, the conference scale and the line itself); they add up to
        the gap. Winning more of the four-factor matchups did not add to the
        cover rate at the same distance, so it is shown but not scored.{" "}
        <strong className="text-foreground">1H</strong> rows are the same read ×
        the first-half share, against a proxy line (the full-game line × the
        same share: no free feed posts first-half lines), with their own
        confidence from the first-half score; first-half spreads away from
        neutral sites under 6 points off have been about a coin flip. Tap any
        row for its why; 1st-half rows sit under each game&apos;s 1H line.
      </Info>
      {rows.length === 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">
          No game on this day has both a read and a line yet. Lines post the
          evening before.
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {rows.map(({ g, spread, total }) => (
            <li key={g.eventId} className="py-2.5">
              <p className="text-xs font-semibold text-foreground">
                <a
                  href={`/sports/basketball/event/${encodeURIComponent(g.eventId)}`}
                  className="hover:underline"
                >
                  {g.away} {g.neutral ? "vs" : "@"} {g.home}
                </a>
                <span className="font-normal text-muted-foreground">
                  {" "}
                  · {time(g.startsAt)} ET{g.neutral ? " · neutral site" : ""}
                </span>
              </p>
              {spread && <LeanBlock lean={spread} game={g} />}
              {total && <LeanBlock lean={total} game={g} />}
              <H1Group
                game={g}
                leans={[
                  spread ? h1Lean(spread, g) : null,
                  total ? h1Lean(total, g) : null,
                ].flatMap((x): AnyLean[] => (x ? [x] : []))}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The game's first-half leans, folded into one line: the picks and scores at a glance, each row's why inside. */
function H1Group({ game, leans }: { game: PlayGame; leans: AnyLean[] }) {
  if (!leans.length) return null;
  return (
    <Info
      className="mt-1"
      label="First-half leans"
      summary={
        <div className="flex items-baseline gap-2 text-[11px] text-muted-foreground">
          <span className="w-12 shrink-0 text-[10px] font-bold uppercase tracking-wide">
            1H
          </span>
          <div className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5">
            {leans.map((l, i) => (
              <span key={i}>
                <span className="font-semibold text-foreground">
                  {pickLabel({
                    side: l.side,
                    line: l.line,
                    away: game.away,
                    home: game.home,
                  })}
                </span>
                {l.confidence ? ` ${l.confidence.score}` : ""}
                {l.h1Tier ? " · best play" : ""}
              </span>
            ))}
          </div>
        </div>
      }
    >
      <div className="border-l-2 border-border pl-2">
        {leans.map((l, i) => (
          <LeanBlock key={i} lean={l} game={game} />
        ))}
      </div>
    </Info>
  );
}
