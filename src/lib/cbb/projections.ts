/**
 * ARCHR's own college basketball lines from the matchup composite: the
 * projected margin and total for the full game and the first half, read
 * straight off the frozen category reads (docs/cbb-composite.md). Pure.
 */
import type { CbbFrozenRead } from "./daily";
import type { FourFactorsRead } from "./fourFactors";
import { FIRST_HALF_MARGIN_SHARE, FIRST_HALF_TOTAL_SHARE } from "./audit";

export interface CbbLines {
  /** Projected away margin (positive: away wins by that much). */
  awayMargin: number | null;
  total: number | null;
}

export interface CbbProjection {
  game: CbbLines;
  h1: CbbLines;
}

const matchupOf = (reads: CbbFrozenRead[], key: string) => {
  const r = reads.find((x) => x.category === key);
  return r && Number.isFinite(r.matchup) ? r.matchup : null;
};

export function cbbProjection(reads: CbbFrozenRead[]): CbbProjection {
  return {
    game: { awayMargin: matchupOf(reads, "spread"), total: matchupOf(reads, "total") },
    h1: { awayMargin: matchupOf(reads, "h1Spread"), total: matchupOf(reads, "h1Total") },
  };
}

/**
 * The first-half line from the four-factors model: its opponent-adjusted
 * full-game projection × the share of the margin (53.5%) and total (46.8%)
 * Division I teams score in the first half. On 2026-27 it missed first halves
 * by 7.9 points on average where the composite's own first-half line missed
 * by far more (docs/cbb-audit.md), so the 1st-half tab uses it when a game has
 * a four-factors read.
 */
export function fourFactorsH1(read: Pick<FourFactorsRead, "projection">): CbbLines {
  return { awayMargin: read.projection.awayMargin * FIRST_HALF_MARGIN_SHARE, total: read.projection.total * FIRST_HALF_TOTAL_SHARE };
}

/** A projection with its first half from the four-factors read, when there is one. */
export function withFourFactorsH1(p: CbbProjection, read: Pick<FourFactorsRead, "projection"> | null): CbbProjection {
  return read ? { ...p, h1: fourFactorsH1(read) } : p;
}

/** To the half point, the way a book hangs a line. */
export const toHalf = (x: number) => Math.round(x * 2) / 2;

/** A side's handicap from the projected away margin: the away team gets −margin, the home team +margin. */
export function handicap(awayMargin: number, side: "away" | "home"): number {
  const h = toHalf(side === "away" ? -awayMargin : awayMargin);
  return h === 0 ? 0 : h; // no −0
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * The frozen game for a board event: the same event id (both are ESPN's), else
 * the same two teams (the feed's copy of a game carries its own id and names).
 */
export function findCbbGame<G extends { eventId: string; away: string; home: string }>(games: G[], event: { id: string; away: string; home: string }): G | null {
  const byId = games.find((g) => g.eventId === event.id);
  if (byId) return byId;
  const a = norm(event.away);
  const h = norm(event.home);
  return games.find((g) => norm(g.away) === a && norm(g.home) === h) ?? null;
}
