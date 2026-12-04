/**
 * ESPN team names → TeamRankings team slugs, for Division I men's basketball.
 * Exact and rule-based, never fuzzy: a fuzzy match is how branch campuses got
 * folded into D1 teams in the all-sports records. Measured 2026-12-04 against
 * ESPN's 365 Division I teams and TeamRankings' 365: 282 slugs match exactly,
 * 43 more after normalising "state"/"st" and dropping "university"/"u"/"of",
 * and the last 40 are the aliases below. A name none of these reach maps to
 * nothing, and its game is skipped (reported, never guessed). Pure.
 */

/** ESPN display name → URL-style slug, the way TeamRankings writes theirs. */
export function slugify(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, "")
    .replace(/['.]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** "state" → "st", and the filler words one side writes and the other doesn't, dropped. */
export function normalizeSlug(slug: string): string {
  return slug
    .split("-")
    .filter((w) => w && w !== "university" && w !== "u" && w !== "of")
    .map((w) => (w === "state" ? "st" : w))
    .join("-");
}

/** ESPN slug → TeamRankings slug, where no rule reaches. */
export const TR_ALIASES: Record<string, string> = {
  "app-state-mountaineers": "appalachian-st-mountaineers",
  "byu-cougars": "brigham-young-cougars",
  "cal-poly-mustangs": "cal-poly-slo-mustangs",
  "cal-state-bakersfield-roadrunners": "csu-bakersfield-roadrunners",
  "cal-state-fullerton-titans": "csu-fullerton-titans",
  "cal-state-northridge-matadors": "csu-northridge-matadors",
  "central-connecticut-blue-devils": "central-conn-st-blue-devils",
  "grambling-tigers": "grambling-state-tigers",
  "iu-indianapolis-jaguars": "iu-indy-jaguars",
  "lsu-new-orleans-privateers": "new-orleans-privateers",
  "lsu-tigers": "louisiana-state-tigers",
  "long-island-university-sharks": "liu-sharks",
  "louisiana-ragin-cajuns": "ul-lafayette-ragin-cajuns",
  "loyola-maryland-greyhounds": "loyola-md-greyhounds",
  "mcneese-cowboys": "mcneese-st-cowboys",
  "middle-tennessee-blue-raiders": "middle-tennessee-st-blue-raiders",
  "monmouth-hawks": "monmouth-nj-hawks",
  "nicholls-colonels": "nicholls-state-colonels",
  "ole-miss-rebels": "mississippi-rebels",
  "omaha-mavericks": "nebraska-omaha-mavericks",
  "queens-university-royals": "queens-university-of-charlotte-royals",
  "se-louisiana-lions": "southeastern-louisiana-lions",
  "smu-mustangs": "southern-methodist-mustangs",
  "sam-houston-bearkats": "sam-houston-st-bearkats",
  "southeast-missouri-state-redhawks": "se-missouri-st-redhawks",
  "st-thomas-tommies": "st-thomas-mn-tommies",
  "tcu-horned-frogs": "texas-christian-horned-frogs",
  "texas-am-corpus-christi-islanders": "texas-am-cc-islanders",
  "ualbany-great-danes": "albany-great-danes",
  "ucf-knights": "central-florida-knights",
  "uconn-huskies": "connecticut-huskies",
  "uic-flames": "illinois-chicago-flames",
  "umass-lowell-river-hawks": "massachusetts-lowell-river-hawks",
  "usc-trojans": "southern-california-trojans",
  "ut-arlington-mavericks": "texas-arlington-mavericks",
  "ut-martin-skyhawks": "tenn-martin-skyhawks",
  "ut-rio-grande-valley-vaqueros": "texas-rio-grande-valley-vaqueros",
  "utep-miners": "texas-el-paso-miners",
  "utsa-roadrunners": "texas-san-antonio-roadrunners",
  "william-mary-tribe": "william--mary-tribe",
};

/**
 * A resolver over the TeamRankings slugs a pull returned: exact slug, then
 * the normalised slug (only when exactly one TeamRankings team normalises to
 * it), then the alias table. Null when none applies.
 */
export function trResolver(trSlugs: Iterable<string>): (espnName: string) => string | null {
  const all = new Set(trSlugs);
  const byNorm = new Map<string, string[]>();
  for (const s of all) byNorm.set(normalizeSlug(s), [...(byNorm.get(normalizeSlug(s)) ?? []), s]);
  return (espnName) => {
    const s = slugify(espnName);
    if (all.has(s)) return s;
    const n = byNorm.get(normalizeSlug(s));
    if (n?.length === 1) return n[0]!;
    const a = TR_ALIASES[s];
    return a && all.has(a) ? a : null;
  };
}
