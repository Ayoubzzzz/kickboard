import { MAX_LEAGUES, MAX_TEAMS, type Follow, type Match, type SportId } from "./types";

export const sameFollow = (a: Pick<Follow, "sport" | "kind" | "id">, b: Pick<Follow, "sport" | "kind" | "id">) =>
  a.sport === b.sport && a.kind === b.kind && a.id === b.id;

/** The followed team playing in this match (home first), if any. */
export function followedSide(list: Follow[], m: Match): "home" | "away" | null {
  const has = (id: number) => list.some((f) => f.kind === "team" && f.sport === m.sport && f.id === id);
  return has(m.home.id) ? "home" : has(m.away.id) ? "away" : null;
}

export const followsTeam = (list: Follow[], m: Match) => followedSide(list, m) !== null;
export const followsLeague = (list: Follow[], m: Match) => list.some((f) => f.kind === "league" && f.sport === m.sport && f.id === m.league.id);
export const isFollowedMatch = (list: Follow[], m: Match) => followsTeam(list, m) || followsLeague(list, m);

export type ToggleResult = { list: Follow[]; error?: string };

/** Adds or removes a follow. Refuses a 4th team (free plan) rather than dropping the oldest. */
export function toggleFollow(list: Follow[], f: Follow): ToggleResult {
  if (list.some((x) => sameFollow(x, f))) return { list: list.filter((x) => !sameFollow(x, f)) };
  const count = (kind: Follow["kind"]) => list.filter((x) => x.kind === kind).length;
  if (f.kind === "team" && count("team") >= MAX_TEAMS) return { list, error: `You can follow up to ${MAX_TEAMS} teams. Unfollow one first.` };
  if (f.kind === "league" && count("league") >= MAX_LEAGUES) return { list, error: `You can follow up to ${MAX_LEAGUES} leagues.` };
  return { list: [...list, f] };
}

export function parseFollows(raw: unknown): Follow[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((f): f is Follow =>
    !!f && typeof f === "object" && (f.sport === "football" || f.sport === "basketball") && (f.kind === "team" || f.kind === "league")
    && Number.isInteger(f.id) && typeof f.name === "string");
}

export const sportsOf = (list: Follow[]): SportId[] => [...new Set(list.map((f) => f.sport))];
