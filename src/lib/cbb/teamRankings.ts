/**
 * TeamRankings' NCAA basketball stat pages: one page per stat, every Division
 * I team with its season average, last 3, last 1, HOME and AWAY averages and
 * last season (exact values in each cell's data-sort). Public pages; their
 * robots.txt allows them with a 10-second crawl delay, which the daily pull
 * honours (CRAWL_DELAY_MS). Free: no key, no paid feed.
 *
 * `date` asks for the stats as of that day (TeamRankings' own date selector),
 * so a pull for a past day sees only games before it — no lookahead.
 */

export const TR_BASE = "https://www.teamrankings.com/ncaa-basketball/stat";
/** robots.txt: Crawl-delay: 10. A little more, to be a good citizen. */
export const CRAWL_DELAY_MS = 10_500;

export interface TrRow {
  /** TeamRankings' team slug (".../team/<slug>"): the stable id. */
  teamSlug: string;
  teamName: string;
  season: number | null;
  last3: number | null;
  last1: number | null;
  home: number | null;
  away: number | null;
  prevSeason: number | null;
}

export function statUrl(stat: string, date?: string): string {
  return `${TR_BASE}/${stat}${date ? `?date=${date}` : ""}`;
}

const decode = (s: string) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
const strip = (s: string) => decode(s.replace(/<[^>]+>/g, ""));
const num = (s: string | undefined): number | null => {
  if (s === undefined) return null;
  const t = s.replace(/%$/, "").trim();
  if (t === "" || t === "--") return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
};

/**
 * The stat table on a page. Throws when the columns aren't the expected
 * Rank, Team, <season>, Last 3, Last 1, Home, Away, <last season> — a changed
 * page must fail loudly, never be read into the wrong columns.
 */
export function parseStatPage(html: string): TrRow[] {
  const start = html.indexOf("<table");
  if (start < 0) throw new Error("TeamRankings: no stat table");
  const table = html.slice(start, html.indexOf("</table>", start) + 8);
  const heads = [...table.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => strip(m[1]!));
  const shape = heads.length === 8 && heads[0] === "Rank" && heads[1] === "Team" && /^\d{4}$/.test(heads[2]!) && heads[3] === "Last 3" && heads[4] === "Last 1" && heads[5] === "Home" && heads[6] === "Away" && /^\d{4}$/.test(heads[7]!);
  if (!shape) throw new Error(`TeamRankings: unexpected columns ${JSON.stringify(heads)}`);
  const out: TrRow[] = [];
  for (const m of table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const row = m[1]!;
    const slug = /\/ncaa-basketball\/team\/([a-z0-9-]+)/.exec(row)?.[1];
    if (!slug) continue;
    const cells = [...row.matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)].map((c) => ({ sort: /data-sort="([^"]*)"/.exec(c[1]!)?.[1], text: strip(c[2]!) }));
    if (cells.length < 8) continue;
    // data-sort carries the unrounded value; the text is the fallback. A split with no games shows "--"
    // but sorts as data-sort="0": the text decides, or a team with no road games would average 0.
    const v = (i: number) => (cells[i]!.text === "--" ? null : num(cells[i]!.sort ?? cells[i]!.text));
    out.push({ teamSlug: slug, teamName: cells[1]!.text, season: v(2), last3: v(3), last1: v(4), home: v(5), away: v(6), prevSeason: v(7) });
  }
  if (!out.length) throw new Error("TeamRankings: empty stat table");
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Every stat page, one at a time with the crawl delay between requests.
 * `fetcher` is injectable for tests. A page that fails is reported, not
 * guessed: the caller decides what a partial pull means.
 */
export async function pullStats(
  stats: string[],
  opts: { date?: string; delayMs?: number; fetcher?: (url: string) => Promise<string> } = {}
): Promise<{ rows: Map<string, TrRow[]>; failures: { stat: string; error: string }[] }> {
  const fetcher =
    opts.fetcher ??
    (async (url: string) => {
      const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; ArcherEdge daily stats pull; respects robots.txt crawl-delay)", Accept: "text/html" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.text();
    });
  const rows = new Map<string, TrRow[]>();
  const failures: { stat: string; error: string }[] = [];
  for (let i = 0; i < stats.length; i++) {
    if (i > 0) await sleep(opts.delayMs ?? CRAWL_DELAY_MS);
    const stat = stats[i]!;
    try {
      rows.set(stat, parseStatPage(await fetcher(statUrl(stat, opts.date))));
    } catch (error) {
      failures.push({ stat, error: error instanceof Error ? error.message.slice(0, 200) : String(error) });
    }
  }
  return { rows, failures };
}
