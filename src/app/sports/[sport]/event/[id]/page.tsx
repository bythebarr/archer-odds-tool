import type { Metadata } from "next";
import { cache } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getEventPage } from "@/lib/queries/allSports";
import { EventBreakdown, EventFaceOff } from "@/components/allSports/EventBreakdown";
import { GameMarketBoard } from "@/components/game/GameMarketBoard";
import { SectionTitle } from "@/components/matchup/Matchup";
import { soccerPropsLink } from "@/lib/queries/soccerProps";
import { getCbbEventReads, getCbbPreview } from "@/lib/cbb/board";
import { cbbProjection, findCbbGame, withFourFactors, type CbbProjection } from "@/lib/cbb/projections";
import { CbbProjectedLines } from "@/components/cbb/CbbProjectedLines";
import { FourFactorsPanel } from "@/components/cbb/FourFactorsPanel";
import { getCbbFourFactors } from "@/lib/cbb/fourFactorsBoard";

export const dynamic = "force-dynamic";

const load = cache((id: string) => getEventPage(decodeURIComponent(id)));
type Params = Promise<{ sport: string; id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const view = await load(id);
  if (!view) return {};
  const title = `${view.home} vs ${view.away}`;
  return { title, description: `${title} — ${view.league.name} odds at every book and ARCHR's read on every market.` };
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((w) => /^[A-Za-z0-9]/.test(w))
    .slice(0, 3)
    .map((w) => w[0]!.toUpperCase())
    .join("");

function when(d: Date, status: string): string {
  if (status === "live") return "Live now";
  if (status === "final") return "Final";
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York", timeZoneName: "short" }).format(d);
}

/** Any game in any sport: the face-off and breakdown, then every market at every book. */
export default async function AllSportEventPage({ params }: { params: Params }) {
  const { sport, id } = await params;
  const view = await load(id);
  if (!view || view.sport.key !== sport) notFound();
  const propsHref = sport === "soccer" ? await soccerPropsLink(view.id) : sport === "tennis" && view.status === "scheduled" ? `/sports/tennis/props?match=${view.id}` : null;
  // College basketball: ARCHR's lines (full game and first half) from Four Factors where it reads the game, else the matchup composite.
  const ncaab = view.league.id === "basketball/ncaab";
  const [cbb, fourFactors] = ncaab
    ? await Promise.all([
        getCbbEventReads(view.id, view.away, view.home, view.startsAt.toISOString()).catch(() => null),
        getCbbFourFactors(view.id, view.away, view.home, view.startsAt.toISOString()).catch(() => null),
      ])
    : [null, null];
  // Not frozen yet (a later day, or before the morning run): preview lines from the latest snapshot.
  // Four Factors where there's a read: the full game, and the first half × the D1 first-half share (docs/cbb-board-audit.md).
  const withH1 = (p: CbbProjection): CbbProjection => withFourFactors(p, fourFactors?.read ?? null);
  const cbbPreview =
    ncaab && !cbb && view.status === "scheduled"
      ? findCbbGame(await getCbbPreview(new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(view.startsAt)).catch(() => []), { id: view.id, away: view.away, home: view.home })
      : null;
  const teams = {
    home: { name: view.home, abbreviation: initials(view.home), logoUrl: view.homeLogo },
    away: { name: view.away, abbreviation: initials(view.away), logoUrl: view.awayLogo },
  };

  return (
    <div className="mx-auto min-h-screen w-full min-w-0 max-w-2xl px-4 pb-10 pt-5 font-sans">
      <Link href={`/sports/${sport}/${view.league.slug}`} className="text-sm text-muted-foreground hover:text-foreground">
        ← {view.league.name}
      </Link>
      <EventFaceOff view={view} when={when(view.startsAt, view.status)} />
      {propsHref && (
        <Link href={propsHref} className="mt-4 flex items-center justify-between rounded-xl border border-brand/40 bg-brand/10 px-4 py-3 text-sm font-semibold text-foreground hover:bg-brand/15">
          <span>{sport === "tennis" ? "Player props · games, total games, aces, double faults" : "Player props · goalscorers, shots, saves, cards"}</span>
          <span aria-hidden>›</span>
        </Link>
      )}
      {fourFactors && (
        <section className="mt-6">
          <SectionTitle>Four Factors matchup</SectionTitle>
          <FourFactorsPanel read={fourFactors.read} frozen={fourFactors.frozen} asOf={fourFactors.asOf} />
        </section>
      )}
      {cbb && (
        <section className="mt-6">
          <SectionTitle aside={<Link href={`/cbb?date=${new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(view.startsAt)}&view=model`} className="text-[11px] font-semibold text-primary hover:underline">Every category ›</Link>}>
            ARCHR lines · full game &amp; 1st half
          </SectionTitle>
          <CbbProjectedLines projection={withH1(cbbProjection(cbb.reads))} away={cbb.away} home={cbb.home} market={cbb.lines} />
          <p className="mt-2 text-[11px] text-muted-foreground">
            {fourFactors
              ? "From the Four Factors projection: the full game as projected, the 1st half × the D1 first-half share (53.5% of the margin, 46.8% of the total). The matchup composite's category reads are under Every category."
              : "From the matchup composite (a team has under 3 rated games, so Four Factors doesn't read this one yet): each team's season and home/away averages blended."}{" "}
            The market column is DraftKings when the reads were taken; no first-half prices in the free feed.
          </p>
        </section>
      )}
      {!cbb && cbbPreview && (
        <section className="mt-6">
          <SectionTitle>ARCHR lines · full game &amp; 1st half · preview</SectionTitle>
          <CbbProjectedLines projection={withH1(cbbPreview.projection)} away={cbbPreview.away} home={cbbPreview.home} market={cbbPreview.lines} />
          <p className="mt-2 text-[11px] text-muted-foreground">
            A preview from the latest TeamRankings numbers (through {cbbPreview.asOf}). The graded read is recorded the morning of the game, when these
            update. No first-half prices in the free feed.
          </p>
        </section>
      )}
      <EventBreakdown view={view} />
      <section className="mt-6">
        <SectionTitle aside={view.lastOddsAt ? <span className="text-[10px] text-muted-foreground">Prices {new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }).format(view.lastOddsAt)} ET</span> : null}>
          Every market
        </SectionTitle>
        {view.offers.length > 0 ? (
          <GameMarketBoard offers={view.offers} teams={teams} sport="all" matchId={view.id} archr={view.archr ? { spread: view.archr.spread, total: view.archr.total } : null} />
        ) : (
          <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">No prices posted yet — books usually hang this a day or two out.</p>
        )}
      </section>
    </div>
  );
}
