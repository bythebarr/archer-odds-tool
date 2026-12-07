/**
 * Team box scores from ESPN's free game summaries: the raw material for the
 * four-factors model's own efficiency ratings (ratings.ts,
 * docs/cbb-four-factors.md). One summary per final game: points, field goals,
 * threes (made and attempted), free-throw attempts, offensive and defensive rebounds, turnovers,
 * the number of periods (for overtime), and whether the site was neutral.
 * No key, no credits. Pure but for fetch.
 */
import { ESPN_CBB } from "./espnSlate";
import type { Closing } from "./grade";

export const ESPN_CBB_SUMMARY = ESPN_CBB.replace("/scoreboard", "/summary");
export const ESPN_CBB_TEAMS = ESPN_CBB.replace("/scoreboard", "/teams");

/** One team's line in one game. */
export interface BoxLine {
  pts: number;
  fgm: number;
  fga: number;
  tpm: number;
  /** Three-point attempts (the opponents' 3P% luck adjustment needs them). */
  tpa: number;
  fta: number;
  orb: number;
  drb: number;
  /** Total turnovers, team turnovers included. */
  tov: number;
}

export interface BoxSide extends BoxLine {
  /** ESPN team id. */
  id: string;
  location: string;
  name: string;
  /** First-half points (the audit's first-half check); absent on box scores stored before it was kept. */
  h1?: number;
}

export interface CbbBox {
  /** "espn:<id>", the all-sports event id. */
  eventId: string;
  /** The ET day the game was played (YYYY-MM-DD). */
  day: string;
  neutral: boolean;
  /** 2, or more with overtime. */
  periods: number;
  home: BoxSide;
  away: BoxSide;
}

interface RawTeam {
  homeAway: "home" | "away";
  team: { id: string; location?: string; displayName: string };
  statistics: { name: string; displayValue: string }[];
}
interface Pick {
  spread?: number;
  overUnder?: number;
  overOdds?: number;
  underOdds?: number;
  awayTeamOdds?: { spreadOdds?: number };
  homeTeamOdds?: { spreadOdds?: number };
}
export interface RawSummary {
  pickcenter?: Pick[];
  boxscore?: { teams?: RawTeam[] };
  header?: {
    id?: string;
    competitions?: {
      date?: string;
      neutralSite?: boolean;
      status?: { type?: { completed?: boolean } };
      competitors?: { homeAway: "home" | "away"; score?: string; linescores?: { displayValue?: string; value?: number }[]; team?: { id: string } }[];
    }[];
  };
}

const etDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(iso));

function line(t: RawTeam, pts: number): BoxLine | null {
  const s = new Map(t.statistics.map((x) => [x.name, x.displayValue]));
  const pair = (k: string) => (s.get(k) ?? "").split("-").map(Number);
  const one = (k: string) => Number(s.get(k));
  const [fgm, fga] = pair("fieldGoalsMade-fieldGoalsAttempted");
  const [tpm, tpa] = pair("threePointFieldGoalsMade-threePointFieldGoalsAttempted");
  const [, fta] = pair("freeThrowsMade-freeThrowsAttempted");
  const tov = s.has("totalTurnovers") ? one("totalTurnovers") : one("turnovers");
  const out = { pts, fgm, fga, tpm, tpa, fta, orb: one("offensiveRebounds"), drb: one("defensiveRebounds"), tov } as Record<keyof BoxLine, number | undefined>;
  return Object.values(out).every((v) => typeof v === "number" && Number.isFinite(v)) && out.fga! > 0 ? (out as BoxLine) : null;
}

/** Pure: a final game's summary → its box score; null when the game isn't final or a figure is missing. */
export function parseBoxScore(eventId: string, summary: RawSummary | null): CbbBox | null {
  const comp = summary?.header?.competitions?.[0];
  if (!comp?.status?.type?.completed || !comp.date) return null;
  const sides = {} as Record<"home" | "away", BoxSide>;
  for (const ha of ["home", "away"] as const) {
    const t = summary?.boxscore?.teams?.find((x) => x.homeAway === ha);
    const c = comp.competitors?.find((x) => x.homeAway === ha);
    const pts = Number(c?.score);
    if (!t || !c || !Number.isFinite(pts)) return null;
    const l = line(t, pts);
    if (!l) return null;
    const h1 = Number(c.linescores?.[0]?.value ?? c.linescores?.[0]?.displayValue);
    sides[ha] = { id: t.team.id, location: t.team.location ?? t.team.displayName, name: t.team.displayName, ...l, ...(c.linescores?.[0] && Number.isFinite(h1) ? { h1 } : {}) };
  }
  const periods = Math.max(2, ...(comp.competitors ?? []).map((c) => c.linescores?.length ?? 0));
  return { eventId: eventId.startsWith("espn:") ? eventId : `espn:${eventId}`, day: etDay(comp.date), neutral: comp.neutralSite === true, periods, home: sides.home, away: sides.away };
}

export async function fetchBoxScore(espnId: string, fetcher: typeof fetch = fetch): Promise<{ box: CbbBox | null; summary: RawSummary }> {
  const res = await fetcher(`${ESPN_CBB_SUMMARY}?event=${espnId}`, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`ESPN summary ${espnId}: HTTP ${res.status}`);
  const summary = (await res.json()) as RawSummary;
  return { box: parseBoxScore(espnId, summary), summary };
}

/** ESPN's Division I men's teams (groups=50): id → location and display name. */
export async function fetchD1Teams(fetcher: typeof fetch = fetch): Promise<Map<string, { location: string; name: string }>> {
  const res = await fetcher(`${ESPN_CBB_TEAMS}?groups=50&limit=500`, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`ESPN teams HTTP ${res.status}`);
  const data = (await res.json()) as { sports?: { leagues?: { teams?: { team: { id: string; location: string; displayName: string } }[] }[] }[] };
  const teams = data.sports?.[0]?.leagues?.[0]?.teams ?? [];
  if (teams.length < 300) throw new Error(`ESPN teams returned ${teams.length}; expected all of Division I`);
  return new Map(teams.map(({ team }) => [team.id, { location: team.location, name: team.displayName }]));
}

/** The game's DraftKings close from the same summary (pickcenter `spread` is the home team's number). Used by the backfills. */
export function closingOf(summary: RawSummary | null): Closing | null {
  const p = summary?.pickcenter?.[0];
  if (!p) return null;
  const spread = typeof p.spread === "number" ? p.spread : null;
  const total = typeof p.overUnder === "number" ? p.overUnder : null;
  if (spread === null && total === null) return null;
  return {
    awaySpread: spread === null ? null : -spread,
    awaySpreadPrice: p.awayTeamOdds?.spreadOdds ?? null,
    homeSpreadPrice: p.homeTeamOdds?.spreadOdds ?? null,
    total,
    overPrice: p.overOdds ?? null,
    underPrice: p.underOdds ?? null,
  };
}
