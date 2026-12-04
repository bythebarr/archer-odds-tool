/**
 * Barttorvik (T-Rank) team data for the four-factors model
 * (docs/cbb-four-factors.md). Two public CSV files a day, both allowed by
 * barttorvik.com/robots.txt (which disallows its .json files, the time
 * machines and the matchup pages: none of which this reads):
 *
 *   {season}_team_results.csv — opponent-adjusted offensive and defensive
 *                               efficiency (points per 100 possessions),
 *                               adjusted tempo, Barthag
 *   {season}_fffinal.csv      — the four factors on both ends: eFG%, turnover
 *                               rate, offensive rebound rate, free-throw rate
 *                               (season figures, not opponent-adjusted)
 *
 * Team names are ESPN "locations" (Houston, McNeese) against T-Rank's
 * (Houston, McNeese St.): matched exactly after normalising, then by the
 * alias table below. Never fuzzy. Measured 2026-12-04: 337 of ESPN's 365
 * Division I teams match by rule, the other 28 by alias. Pure but for fetch.
 */

export interface TorvikTeam {
  team: string;
  /** Adjusted offensive / defensive efficiency, points per 100 possessions. */
  adjOe: number;
  adjDe: number;
  /** Adjusted tempo, possessions per 40 minutes. */
  adjT: number;
  barthag: number;
  rank: number;
  /** The four factors, percentages (52.1 = 52.1%). Offense, then what the defense allows. */
  efg: number;
  efgD: number;
  tov: number;
  tovD: number;
  orb: number;
  /** T-Rank's defensive "DR%": the offensive rebound rate it allows opponents (lower is better). */
  drb: number;
  ftr: number;
  ftrD: number;
}

export const TORVIK_BASE = "https://barttorvik.com";
/** T-Rank names a season by the year it ends: 2026-27 is 2027. */
export const torvikSeason = (etDate: string) => {
  const [y, m] = etDate.split("-").map(Number) as [number, number];
  return m >= 7 ? y + 1 : y;
};

/** A minimal CSV reader: comma-separated, double quotes around a field that holds a comma. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const out: string[] = [];
    let cur = "";
    let q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      if (ch === '"') q = !q;
      else if (ch === "," && !q) {
        out.push(cur);
        cur = "";
      } else cur += ch;
    }
    out.push(cur);
    rows.push(out);
  }
  return rows;
}

/** Column index by header name (the first column of that name: T-Rank repeats "Rk"). */
function columns(header: string[], names: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const n of names) {
    const i = header.indexOf(n);
    if (i < 0) throw new Error(`T-Rank CSV: no "${n}" column (has: ${header.slice(0, 12).join(", ")}…)`);
    out[n] = i;
  }
  return out;
}

const num = (s: string | undefined) => {
  const v = Number(s);
  if (s === undefined || s === "" || !Number.isFinite(v)) throw new Error(`T-Rank CSV: not a number: "${s}"`);
  return v;
};

/** Pure: the two files → one row per team. Throws on a changed layout rather than reading the wrong column. */
export function parseTorvik(resultsCsv: string, factorsCsv: string): TorvikTeam[] {
  const [rh, ...rr] = parseCsv(resultsCsv);
  const [fh, ...fr] = parseCsv(factorsCsv);
  if (!rh || !fh) throw new Error("T-Rank CSV: empty file");
  const r = columns(rh, ["rank", "team", "adjoe", "adjde", "barthag", "adjt"]);
  const f = columns(fh, ["TeamName", "eFG%", "eFG% Def", "FTR", "FTR Def", "OR%", "DR%", "TO%", "TO% Def."]);
  const factors = new Map(fr.map((row) => [row[f.TeamName!]!.trim(), row]));
  return rr.flatMap((row) => {
    const team = row[r.team!]!.trim();
    const ff = factors.get(team);
    if (!ff) return [];
    return [
      {
        team,
        rank: num(row[r.rank!]),
        adjOe: num(row[r.adjoe!]),
        adjDe: num(row[r.adjde!]),
        adjT: num(row[r.adjt!]),
        barthag: num(row[r.barthag!]),
        efg: num(ff[f["eFG%"]!]),
        efgD: num(ff[f["eFG% Def"]!]),
        tov: num(ff[f["TO%"]!]),
        tovD: num(ff[f["TO% Def."]!]),
        orb: num(ff[f["OR%"]!]),
        drb: num(ff[f["DR%"]!]),
        ftr: num(ff[f["FTR"]!]),
        ftrD: num(ff[f["FTR Def"]!]),
      },
    ];
  });
}

/** Today's T-Rank files. Two requests; a polite pause between them (robots.txt asks for 10 s). */
export async function fetchTorvik(season: number, opts: { fetcher?: typeof fetch; delayMs?: number } = {}): Promise<TorvikTeam[]> {
  const get = async (path: string) => {
    const res = await (opts.fetcher ?? fetch)(`${TORVIK_BASE}/${path}`, { headers: { Accept: "text/csv" } });
    if (!res.ok) throw new Error(`T-Rank ${path}: HTTP ${res.status}`);
    const body = await res.text();
    if (body.trimStart().startsWith("<")) throw new Error(`T-Rank ${path}: got a web page, not a CSV`);
    return body;
  };
  const results = await get(`${season}_team_results.csv`);
  await new Promise((r) => setTimeout(r, opts.delayMs ?? 10_500));
  const factors = await get(`${season}_fffinal.csv`);
  return parseTorvik(results, factors);
}

const norm = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[&'.]/g, "")
    .replace(/\bstate\b/g, "st")
    .replace(/\bsaint\b/g, "st")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** ESPN location → T-Rank name, where no rule reaches (all 28, checked one by one). */
export const TORVIK_ALIASES: Record<string, string> = {
  "American University": "American",
  "App State": "Appalachian St.",
  "California Baptist": "Cal Baptist",
  "Florida International": "FIU",
  Grambling: "Grambling St.",
  "IU Indianapolis": "IU Indy",
  "Kansas City": "UMKC",
  "LSU New Orleans": "New Orleans",
  "Long Island University": "LIU",
  "Loyola Maryland": "Loyola MD",
  McNeese: "McNeese St.",
  Miami: "Miami FL",
  Nicholls: "Nicholls St.",
  "Ole Miss": "Mississippi",
  Omaha: "Nebraska Omaha",
  Pennsylvania: "Penn",
  "Queens University": "Queens",
  "SE Louisiana": "Southeastern Louisiana",
  "Sam Houston": "Sam Houston St.",
  "San José State": "San Jose St.",
  "Seattle U": "Seattle",
  "South Carolina Upstate": "USC Upstate",
  "Texas A&M-Corpus Christi": "Texas A&M Corpus Chris",
  UAlbany: "Albany",
  UConn: "Connecticut",
  UIC: "Illinois Chicago",
  "UL Monroe": "Louisiana Monroe",
  "UT Martin": "Tennessee Martin",
};

/** A resolver over the T-Rank names a pull returned: exact (normalised, unique) first, then the alias table. */
export function torvikResolver(names: Iterable<string>): (espnLocation: string) => string | null {
  const all = new Set(names);
  const byNorm = new Map<string, string[]>();
  for (const n of all) byNorm.set(norm(n), [...(byNorm.get(norm(n)) ?? []), n]);
  return (loc) => {
    if (all.has(loc)) return loc;
    const hit = byNorm.get(norm(loc));
    if (hit?.length === 1) return hit[0]!;
    const a = TORVIK_ALIASES[loc];
    return a && all.has(a) ? a : null;
  };
}

/**
 * ESPN display name ("Miami (OH) RedHawks") → T-Rank name, for pages that have
 * only the display name: the longest T-Rank name (or alias location) the
 * display name starts with, followed by the mascot. Null when none does.
 */
export function torvikByDisplayName(names: Iterable<string>): (display: string) => string | null {
  const all = [...names];
  const keyed: [string, string][] = [...all.map((n) => [norm(n), n] as [string, string]), ...Object.entries(TORVIK_ALIASES).map(([loc, n]) => [norm(loc), n] as [string, string])];
  keyed.sort((a, b) => b[0].length - a[0].length);
  const set = new Set(all);
  return (display) => {
    const d = norm(display);
    const hit = keyed.find(([k]) => d === k || d.startsWith(`${k} `));
    return hit && set.has(hit[1]) ? hit[1] : null;
  };
}
