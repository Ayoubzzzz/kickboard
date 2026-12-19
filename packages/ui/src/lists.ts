import { featuredIds, followsLeague, followsTeam, isFollowedMatch, leagueRank, type Follow, type LeagueRef, type Match, type Prefs, type SportId } from "@kickboard/core";
import { dayKey } from "@kickboard/core";

export type ListTab = "live" | "today" | "results" | "upcoming";

/** Top-leagues view: featured leagues, followed leagues, and any match with a followed team. "all" keeps everything. */
export function inScope(m: Match, scope: Prefs["scope"], follows: Follow[]): boolean {
  if (scope === "all") return true;
  return featuredIds(m.sport).has(m.league.id) || followsLeague(follows, m) || followsTeam(follows, m);
}

const day = (iso: string, tz: string) => dayKey(Date.parse(iso), tz);

/**
 * Matches for one list tab, from the merged yesterday-today-tomorrow window, by the viewer's local day:
 * Live = in play; Today = everything today; Results = finished today or yesterday (newest first);
 * Upcoming = not started, today or tomorrow.
 */
export function forTab(all: Match[], tab: ListTab, tz: string, now = Date.now()): Match[] {
  const today = dayKey(now, tz), yesterday = dayKey(now - 86_400_000, tz), tomorrow = dayKey(now + 86_400_000, tz);
  switch (tab) {
    case "live":
      return all.filter((m) => m.status === "live");
    case "today":
      return all.filter((m) => day(m.startsAt, tz) === today);
    case "results":
      return all
        .filter((m) => (m.status === "finished" || m.status === "cancelled") && [today, yesterday].includes(day(m.startsAt, tz)))
        .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt));
    case "upcoming":
      return all.filter((m) => (m.status === "upcoming" || m.status === "postponed") && [today, tomorrow].includes(day(m.startsAt, tz)) && Date.parse(m.startsAt) > now - 15 * 60_000);
  }
}

export interface LeagueGroup { league: LeagueRef; sport: SportId; matches: Match[] }

/** Groups by league: followed leagues first, then featured order, then country and name. Keeps match order inside. */
export function byLeague(matches: Match[], follows: Follow[]): LeagueGroup[] {
  const map = new Map<string, LeagueGroup>();
  for (const m of matches) {
    const k = `${m.sport}:${m.league.id}`;
    if (!map.has(k)) map.set(k, { league: m.league, sport: m.sport, matches: [] });
    map.get(k)!.matches.push(m);
  }
  const followed = (g: LeagueGroup) => follows.some((f) => f.kind === "league" && f.sport === g.sport && f.id === g.league.id);
  return [...map.values()].sort((a, b) =>
    Number(followed(b)) - Number(followed(a))
    || leagueRank(a.sport, a.league.id) - leagueRank(b.sport, b.league.id)
    || (a.league.country ?? "").localeCompare(b.league.country ?? "")
    || a.league.name.localeCompare(b.league.name));
}

/** Matches with a followed team, pulled out above the league groups. */
export const teamMatches = (matches: Match[], follows: Follow[]) => matches.filter((m) => followsTeam(follows, m));

/** Following tab: every followed team's or league's match in the window, split by state. */
export function followingSections(all: Match[], follows: Follow[], tz: string, now = Date.now()) {
  const mine = all.filter((m) => isFollowedMatch(follows, m));
  return {
    live: forTab(mine, "live", tz, now),
    results: forTab(mine, "results", tz, now),
    upcoming: forTab(mine, "upcoming", tz, now),
  };
}
