import Link from "next/link";
import { SPORT_METAS } from "@/lib/engine/sportsMeta";
import { activeAllSports } from "@/lib/queries/allSports";
import { Glyph, type GlyphKey } from "@/components/brand/Glyph";
import { ScrollRow } from "@/components/ScrollRow";

interface Tile {
  key: string;
  label: string;
  href: string;
  glyph: GlyphKey;
}

/**
 * The sportsbook sport switcher: the deep sports first (NBA, NFL, NHL, UFC,
 * MLB, soccer, tennis, F1), then every other sport with a league in season —
 * cricket, table tennis, darts, esports and the rest — then All Sports.
 * The generic hockey tile keeps its door to the non-NHL leagues (AHL, SHL,
 * Liiga…) but is labeled Intl. Hockey once the deep NHL tile exists, so the
 * row never shows two doors to the same league (the M1 duplicate-door trap).
 */
const GENERIC_LABEL_WHEN_DEEP: Record<string, { deep: string; label: string }> = {
  hockey: { deep: "nhl", label: "Intl. Hockey" },
};

export async function SportCarousel({ active }: { active?: string }) {
  // College basketball sits beside the NBA with its own page (/cbb: full game, 1st half, the matchup composite).
  const deep: Tile[] = SPORT_METAS.flatMap((s) => {
    const tile: Tile = { key: s.sport, label: s.label, href: s.href, glyph: s.sport };
    return s.sport === "nba" ? [tile, { key: "cbb", label: "NCAAB", href: "/cbb", glyph: "nba" }] : [tile];
  });
  const taken = new Set(deep.map((d) => d.key));
  const more: Tile[] = (await activeAllSports().catch(() => []))
    .filter((s) => !taken.has(s.key))
    .map((s) => {
      const rename = GENERIC_LABEL_WHEN_DEEP[s.key];
      const label = rename && taken.has(rename.deep) ? rename.label : s.label;
      return { key: s.key, label, href: `/sports/${s.key}`, glyph: s.glyph as GlyphKey };
    });
  const tiles = [...deep, ...more, { key: "all", label: "All", href: "/sports", glyph: "all" as GlyphKey }];
  return (
    <ScrollRow aria-label="Sports" className="-mx-4 px-4">
      <ul className="flex gap-4">
        {tiles.map((s) => {
          const isActive = s.key === active;
          return (
            <li key={s.key} className="shrink-0">
              <Link href={s.href} aria-current={isActive ? "page" : undefined} className="group flex w-14 flex-col items-center gap-1">
                <span
                  className={`flex size-12 items-center justify-center rounded-full ring-1 transition-all ${
                    isActive
                      ? "bg-foreground text-background ring-foreground dark:bg-brand dark:text-brand-foreground dark:ring-brand"
                      : "bg-card text-foreground ring-border group-hover:ring-foreground/40"
                  }`}
                  aria-hidden
                >
                  <Glyph name={s.glyph} className="size-6" />
                </span>
                <span className={`w-16 truncate text-center text-[11px] font-semibold ${isActive ? "text-foreground" : "text-muted-foreground"}`}>{s.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </ScrollRow>
  );
}
