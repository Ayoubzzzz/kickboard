/** Trimmed API-Sports responses in their documented shapes (api-football v3, api-basketball v1). */

export const footballFixture = (over: Record<string, any> = {}) => ({
  fixture: { id: 1208021, date: "2026-12-19T15:00:00+00:00", timestamp: 1797692400, status: { long: "Second Half", short: "2H", elapsed: 67, extra: null }, ...over.fixture },
  league: { id: 39, name: "Premier League", country: "England", logo: "x", flag: "y", season: 2026, round: "Regular Season - 17" },
  teams: { home: { id: 42, name: "Arsenal", logo: "a", winner: null }, away: { id: 49, name: "Chelsea", logo: "b", winner: null }, ...over.teams },
  goals: { home: 2, away: 1, ...over.goals },
  score: { halftime: { home: 1, away: 1 }, fulltime: { home: null, away: null }, extratime: { home: null, away: null }, penalty: { home: null, away: null }, ...over.score },
  events: over.events,
});

export const footballEvents = [
  { time: { elapsed: 12, extra: null }, team: { id: 42 }, player: { id: 1, name: "B. Saka" }, assist: { id: 2, name: "M. Ødegaard" }, type: "Goal", detail: "Normal Goal", comments: null },
  { time: { elapsed: 30, extra: null }, team: { id: 49 }, player: { id: 3, name: "C. Palmer" }, assist: { id: null, name: null }, type: "Goal", detail: "Penalty", comments: null },
  { time: { elapsed: 41, extra: null }, team: { id: 49 }, player: { id: 4, name: "M. Caicedo" }, assist: { id: null, name: null }, type: "Card", detail: "Yellow Card", comments: "Foul" },
  { time: { elapsed: 45, extra: 2 }, team: { id: 42 }, player: { id: 5, name: "W. Saliba" }, assist: { id: null, name: null }, type: "subst", detail: "Substitution 1", comments: null },
  { time: { elapsed: 58, extra: null }, team: { id: 49 }, player: { id: 6, name: "L. Colwill" }, assist: { id: null, name: null }, type: "Goal", detail: "Own Goal", comments: null },
  { time: { elapsed: 66, extra: null }, team: { id: 49 }, player: { id: 4, name: "M. Caicedo" }, assist: { id: null, name: null }, type: "Card", detail: "Second Yellow card", comments: null },
];

export const footballStandings = [{
  league: {
    id: 39, name: "Premier League", country: "England", season: 2024,
    standings: [[
      { rank: 1, team: { id: 40, name: "Liverpool" }, points: 84, goalsDiff: 45, group: "Premier League", form: "WDLDW", status: "same", description: "Promotion - Champions League (League phase)", all: { played: 38, win: 25, draw: 9, lose: 4, goals: { for: 86, against: 41 } } },
      { rank: 2, team: { id: 42, name: "Arsenal" }, points: 74, goalsDiff: 35, group: "Premier League", form: "WDWDW", status: "same", description: null, all: { played: 38, win: 20, draw: 14, lose: 4, goals: { for: 69, against: 34 } } },
    ]],
  },
}];

export const footballLeague = { league: { id: 39, name: "Premier League", type: "League" }, country: { name: "England" }, seasons: [{ year: 2026, current: true }] };

export const basketballGame = (over: Record<string, any> = {}) => ({
  id: 431001, date: "2026-12-19T01:00:00+00:00", time: "01:00", timestamp: 1797642000, timezone: "UTC", stage: null, week: null,
  status: { long: "Quarter 3", short: "Q3", timer: "7", ...over.status },
  league: { id: 12, name: "NBA", type: "League", season: "2026-2027", logo: "x" },
  country: { id: 5, name: "USA", code: "US", flag: "y" },
  teams: { home: { id: 145, name: "Los Angeles Lakers", logo: "a" }, away: { id: 133, name: "Boston Celtics", logo: "b" } },
  scores: {
    home: { quarter_1: 28, quarter_2: 25, quarter_3: 14, quarter_4: null, over_time: null, total: 67 },
    away: { quarter_1: 30, quarter_2: 22, quarter_3: 10, quarter_4: null, over_time: null, total: 62 },
    ...over.scores,
  },
});

export const basketballStandings = [[
  { position: 1, stage: "NBA - Regular Season", group: { name: "Eastern Conference", points: null }, team: { id: 133, name: "Boston Celtics" }, games: { played: 30, win: { total: 22, percentage: "0.733" }, lose: { total: 8, percentage: "0.267" } }, points: { for: 3500, against: 3300 }, form: "WWLWW", description: null },
], [
  { position: 1, stage: "NBA - Regular Season", group: { name: "Western Conference", points: null }, team: { id: 145, name: "Los Angeles Lakers" }, games: { played: 29, win: { total: 19, percentage: "0.655" }, lose: { total: 10, percentage: "0.345" } }, points: { for: 3400, against: 3350 }, form: "LWWWL", description: null },
]];

export const basketballLeague = { id: 12, name: "NBA", type: "League", country: { name: "USA" }, seasons: [{ season: "2025-2026", start: "2025-10-21", end: "2026-06-20" }, { season: "2026-2027", start: "2026-10-20", end: "2027-06-20" }] };

/** A fetch stand-in answering like API-Sports: `routes` maps "path?query" prefixes to response arrays or errors. */
export function fakeApi(routes: Record<string, unknown[] | { errors: Record<string, string> }>, remaining = 99) {
  const calls: string[] = [];
  const fetcher = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const key = url.pathname + url.search;
    calls.push(key);
    const match = Object.keys(routes).filter((k) => key.startsWith(k)).sort((a, b) => b.length - a.length)[0];
    const r = match ? routes[match] : [];
    const body = Array.isArray(r) ? { errors: [], results: r.length, response: r } : { errors: r.errors, results: 0, response: [] };
    return new Response(JSON.stringify(body), { headers: { "x-ratelimit-requests-remaining": String(remaining), "x-ratelimit-requests-limit": "100" } });
  }) as typeof fetch;
  return { fetcher, calls };
}
