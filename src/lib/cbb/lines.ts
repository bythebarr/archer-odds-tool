/**
 * One book's lines for an event, from the rows the free ESPN odds poll stores
 * (DraftKings first). Shared by both CBB models' freeze and grade steps. Pure.
 */
import type { GameLines } from "./composite";
import type { Closing } from "./grade";
import { checkSpread, usableSpread, type LineCheck } from "./lineIntegrity";

/** The stored lines plus the moneylines polled with them and the spread's consistency check (lineIntegrity.ts). */
export interface StoredLines extends GameLines, Closing {
  /** The away spread as the poll stored it, before the check. */
  postedAwaySpread: number | null;
  awayMl: number | null;
  homeMl: number | null;
  spreadCheck: LineCheck;
}

/**
 * The lines the free ESPN odds poll stored on an event, read as one book's away
 * spread and total (DraftKings first). The spread is checked against that
 * book's moneyline from the same poll: one the check calls a feed error comes
 * back null (the stored rows are left as they are).
 */
export function linesFromRows(rows: { bookKey: string; market: string; period: string; side: string; point: number; priceAmerican: number }[]): StoredLines {
  const game = rows.filter((r) => r.period === "game");
  const books = [...new Set(game.map((r) => r.bookKey))].sort((a, b) => (a === "draftkings" ? -1 : b === "draftkings" ? 1 : a.localeCompare(b)));
  const pick = (market: string, side: string) => {
    for (const b of books) {
      const r = game.find((x) => x.bookKey === b && x.market === market && x.side === side);
      if (r) return r;
    }
    return null;
  };
  const away = pick("spread", "away");
  const home = pick("spread", "home");
  const over = pick("total", "over");
  const under = pick("total", "under");
  const posted = away?.point ?? (home ? -home.point : null);
  // The moneyline from the same book as the spread, so both come from one poll of one book.
  const spreadBook = (away ?? home)?.bookKey;
  const ml = (side: string) => game.find((x) => x.bookKey === spreadBook && x.market === "ml" && x.side === side)?.priceAmerican ?? null;
  const awayMl = spreadBook ? ml("away") : null;
  const homeMl = spreadBook ? ml("home") : null;
  const spreadCheck = checkSpread(posted, awayMl, homeMl);
  return {
    awaySpread: usableSpread(posted, spreadCheck),
    postedAwaySpread: posted,
    awayMl,
    homeMl,
    spreadCheck,
    awaySpreadPrice: away?.priceAmerican ?? null,
    homeSpreadPrice: home?.priceAmerican ?? null,
    total: over?.point ?? under?.point ?? null,
    overPrice: over?.priceAmerican ?? null,
    underPrice: under?.priceAmerican ?? null,
  };
}

