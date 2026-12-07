/**
 * Men's college basketball from ESPN's free scoreboard (Division I, groups=50):
 * the day's games with home, away and whether the site is neutral, and, once
 * final, the score and the first-half score. The ESPN id is the all-sports
 * engine's event id ("espn:<id>"), so lines polled onto that event (the free
 * ESPN odds) line up with the game. No key, no credits.
 */

export const ESPN_CBB = "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard";

export interface CbbGame {
  eventId: string;
  startsAt: string;
  home: string;
  away: string;
  /** ESPN's school name without the mascot ("McNeese"). */
  homeLocation: string;
  awayLocation: string;
  /** ESPN team ids, the keys of the four-factors ratings. */
  homeId: string;
  awayId: string;
  neutral: boolean;
  /** ESPN's conference-game flag; null when the payload doesn't say. */
  conference: boolean | null;
  state: "pre" | "in" | "post";
  completed: boolean;
  homeScore: number | null;
  awayScore: number | null;
  h1Home: number | null;
  h1Away: number | null;
  /** DraftKings' opening and current lines from ESPN's scoreboard (free); null before any are posted. */
  odds: { open: SlateLine; current: SlateLine } | null;
}

/** One moment's lines: the away spread (−3.5 = away favored) and the total. */
export interface SlateLine {
  awaySpread: number | null;
  total: number | null;
}

type RawQuote = { open?: { line?: string }; close?: { line?: string } };
interface RawOdds {
  pointSpread?: { home?: RawQuote; away?: RawQuote };
  total?: { over?: RawQuote; under?: RawQuote };
}

/** "+2.5", "-3", "o150.5", "u150.5", "PK" → a number. */
const lineNum = (s: string | undefined): number | null => {
  if (s === undefined) return null;
  const t = s.trim().replace(/^[ou]/i, "");
  if (/^(pk|even)$/i.test(t)) return 0;
  const v = Number(t);
  return t === "" || !Number.isFinite(v) ? null : v;
};

/** Pure: the scoreboard's odds object → opening and current lines (current falls back to the open). */
export function slateOdds(o: RawOdds | null | undefined): { open: SlateLine; current: SlateLine } | null {
  if (!o) return null;
  const at = (when: "open" | "close"): SlateLine => {
    const away = lineNum(o.pointSpread?.away?.[when]?.line);
    const home = lineNum(o.pointSpread?.home?.[when]?.line);
    return { awaySpread: away ?? (home === null ? null : home === 0 ? 0 : -home), total: lineNum(o.total?.over?.[when]?.line) ?? lineNum(o.total?.under?.[when]?.line) };
  };
  const open = at("open");
  const close = at("close");
  const current = { awaySpread: close.awaySpread ?? open.awaySpread, total: close.total ?? open.total };
  if (open.awaySpread === null && open.total === null && current.awaySpread === null && current.total === null) return null;
  return { open, current };
}

interface Raw {
  events?: {
    id: string;
    date: string;
    competitions: {
      neutralSite?: boolean;
      conferenceCompetition?: boolean;
      odds?: RawOdds[];
      status: { type: { state: string; completed: boolean } };
      competitors: { homeAway: "home" | "away"; score?: string; linescores?: { value?: number }[]; team: { id?: string; displayName: string; location?: string } }[];
    }[];
  }[];
}

const n = (s: string | number | undefined) => {
  const v = Number(s);
  return s === undefined || s === "" || !Number.isFinite(v) ? null : v;
};

/** Pure: a scoreboard payload → games. */
export function parseCbbScoreboard(data: Raw | null): CbbGame[] {
  return (data?.events ?? []).flatMap((e) => {
    const c = e.competitions[0];
    const home = c?.competitors.find((x) => x.homeAway === "home");
    const away = c?.competitors.find((x) => x.homeAway === "away");
    if (!c || !home || !away) return [];
    const state = c.status.type.state === "in" ? "in" : c.status.type.state === "post" ? "post" : "pre";
    return [
      {
        eventId: `espn:${e.id}`,
        startsAt: new Date(e.date).toISOString(),
        home: home.team.displayName,
        away: away.team.displayName,
        homeLocation: home.team.location ?? home.team.displayName,
        awayLocation: away.team.location ?? away.team.displayName,
        homeId: home.team.id ?? "",
        awayId: away.team.id ?? "",
        neutral: c.neutralSite === true,
        conference: typeof c.conferenceCompetition === "boolean" ? c.conferenceCompetition : null,
        state,
        completed: c.status.type.completed,
        homeScore: n(home.score),
        awayScore: n(away.score),
        h1Home: n(home.linescores?.[0]?.value),
        h1Away: n(away.linescores?.[0]?.value),
        odds: slateOdds(c.odds?.[0]),
      },
    ];
  });
}

/** One ET day (YYYY-MM-DD) of Division I games. */
export async function fetchCbbDay(day: string): Promise<CbbGame[]> {
  const res = await fetch(`${ESPN_CBB}?dates=${day.replace(/-/g, "")}&limit=500&groups=50`, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`ESPN scoreboard HTTP ${res.status}`);
  return parseCbbScoreboard((await res.json()) as Raw);
}
