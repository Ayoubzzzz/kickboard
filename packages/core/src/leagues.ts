import type { SportId } from "./types";

export interface FeaturedLeague {
  id: number;
  name: string;
  country: string;
}

/**
 * The "Top leagues" view and the Tables picker. IDs are API-Sports league ids.
 * Order = display order. Followed leagues are always shown on top of these.
 * (Open question for joe in the plan: which leagues matter most. Europe top 5 + UEFA + MLS + NBA for now.)
 */
export const FEATURED: Record<SportId, FeaturedLeague[]> = {
  football: [
    { id: 2, name: "UEFA Champions League", country: "World" },
    { id: 39, name: "Premier League", country: "England" },
    { id: 140, name: "La Liga", country: "Spain" },
    { id: 135, name: "Serie A", country: "Italy" },
    { id: 78, name: "Bundesliga", country: "Germany" },
    { id: 61, name: "Ligue 1", country: "France" },
    { id: 3, name: "UEFA Europa League", country: "World" },
    { id: 848, name: "UEFA Conference League", country: "World" },
    { id: 88, name: "Eredivisie", country: "Netherlands" },
    { id: 94, name: "Primeira Liga", country: "Portugal" },
    { id: 40, name: "Championship", country: "England" },
    { id: 253, name: "Major League Soccer", country: "USA" },
    { id: 45, name: "FA Cup", country: "England" },
    { id: 143, name: "Copa del Rey", country: "Spain" },
    { id: 137, name: "Coppa Italia", country: "Italy" },
    { id: 81, name: "DFB Pokal", country: "Germany" },
    { id: 66, name: "Coupe de France", country: "France" },
  ],
  basketball: [
    { id: 12, name: "NBA", country: "USA" },
    { id: 120, name: "EuroLeague", country: "Europe" },
  ],
};

/** League cups and competitions that have no table worth showing in the Tables picker. */
const CUPS = new Set([45, 143, 137, 81, 66]);
export const hasTable = (sport: SportId, id: number) => !(sport === "football" && CUPS.has(id));

export const featuredIds = (sport: SportId) => new Set(FEATURED[sport].map((l) => l.id));
/** Position in the featured list, for sorting league groups (unlisted leagues go after, by name). */
export function leagueRank(sport: SportId, id: number): number {
  const i = FEATURED[sport].findIndex((l) => l.id === id);
  return i === -1 ? 1000 : i;
}
