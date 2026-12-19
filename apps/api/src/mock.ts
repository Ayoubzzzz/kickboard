import { FEATURED, type Match, type MatchDetail, type MatchEvent, type SearchResult, type SportId, type Standings } from "@kickboard/core";
import { footballStatus } from "./football";

/**
 * Built-in sample data, served when no API-Sports key is set (local dev, CI, store reviewers before launch).
 * Everything is computed from the clock, so games go live, score and finish while you watch, which makes
 * the live tab, goal notifications and the toolbar badge testable without a key.
 */

type Team = [id: number, name: string];
interface MockLeague { id: number; name: string; country: string; teams: Team[] }

const FOOTBALL: MockLeague[] = [
  { id: 39, name: "Premier League", country: "England", teams: [[42, "Arsenal"], [49, "Chelsea"], [40, "Liverpool"], [50, "Manchester City"], [33, "Manchester United"], [47, "Tottenham"], [34, "Newcastle"], [66, "Aston Villa"]] },
  { id: 140, name: "La Liga", country: "Spain", teams: [[541, "Real Madrid"], [529, "Barcelona"], [530, "Atletico Madrid"], [536, "Sevilla"], [548, "Real Sociedad"], [543, "Real Betis"]] },
  { id: 135, name: "Serie A", country: "Italy", teams: [[505, "Inter"], [489, "AC Milan"], [496, "Juventus"], [492, "Napoli"], [497, "AS Roma"], [487, "Lazio"]] },
  { id: 78, name: "Bundesliga", country: "Germany", teams: [[157, "Bayern München"], [165, "Borussia Dortmund"], [168, "Bayer Leverkusen"], [173, "RB Leipzig"], [169, "Eintracht Frankfurt"], [172, "VfB Stuttgart"]] },
  { id: 61, name: "Ligue 1", country: "France", teams: [[85, "Paris Saint Germain"], [81, "Marseille"], [80, "Lyon"], [91, "Monaco"], [79, "Lille"], [106, "Stade Brestois 29"]] },
  { id: 179, name: "Premiership", country: "Scotland", teams: [[247, "Celtic"], [257, "Rangers"], [252, "Aberdeen"], [254, "Hearts"]] },
];

const BASKETBALL: MockLeague[] = [
  { id: 12, name: "NBA", country: "USA", teams: [[145, "Los Angeles Lakers"], [133, "Boston Celtics"], [141, "Golden State Warriors"], [151, "Milwaukee Bucks"], [139, "Denver Nuggets"], [152, "New York Knicks"], [140, "Phoenix Suns"], [134, "Miami Heat"]] },
  { id: 120, name: "EuroLeague", country: "Europe", teams: [[1337, "Real Madrid"], [1338, "FC Barcelona"], [1339, "Olympiacos"], [1340, "Panathinaikos"], [1341, "Fenerbahce"], [1342, "Anadolu Efes"]] },
];

const LEAGUES: Record<SportId, MockLeague[]> = { football: FOOTBALL, basketball: BASKETBALL };

/** Small deterministic hash so the same match always gets the same goals and scores. */
function rand(seed: number, i: number): number {
  let x = (seed ^ (i * 0x9e3779b1)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

interface Slot { id: number; start: number; league: MockLeague; home: Team; away: Team }

const MIN = 60_000;
const DAY = 86_400_000;

/** Fixed daily kick-off times (UTC minutes) plus a few rolling slots around "now" so something is always live. */
const FOOTBALL_TIMES = [12 * 60 + 30, 15 * 60, 17 * 60 + 30, 20 * 60];
const BASKETBALL_TIMES = [0, 1 * 60 + 30, 3 * 60, 18 * 60, 19 * 60 + 45];

function slots(sport: SportId, now: number): Slot[] {
  const out: Slot[] = [];
  const leagues = LEAGUES[sport];
  const times = sport === "football" ? FOOTBALL_TIMES : BASKETBALL_TIMES;
  const midnight = Math.floor(now / DAY) * DAY;
  // A team plays at most once per UTC day.
  const used = new Map<string, Set<number>>();
  const add = (start: number, k: number) => {
    const league = leagues[k % leagues.length];
    const dayKey = `${league.id}:${Math.floor(start / DAY)}`;
    const busy = used.get(dayKey) ?? new Set<number>();
    const free = league.teams.filter(([id]) => !busy.has(id));
    if (free.length < 2) return;
    const a = Math.floor(rand(start, k) * free.length);
    const b = (a + 1 + Math.floor(rand(start, k + 7) * (free.length - 1))) % free.length;
    busy.add(free[a][0]).add(free[b][0]);
    used.set(dayKey, busy);
    const id = (sport === "football" ? 9_000_000 : 8_000_000) + (Math.floor(start / MIN) % 1_000_000) * 10 + (k % 10);
    out.push({ id, start, league, home: free[a], away: free[b] });
  };
  for (let d = -2; d <= 2; d++) {
    times.forEach((t, ti) => {
      const start = midnight + d * DAY + t * MIN;
      for (let k = 0; k < leagues.length; k++) if (rand(start, k) < (sport === "football" ? 0.7 : 0.8)) add(start, ti * 10 + k);
    });
  }
  // Rolling slots: kick-offs on the half hour around now, so live games and half-time are always on.
  const half = Math.floor(now / (30 * MIN)) * 30 * MIN;
  const rolling = sport === "football" ? [-30, -60, -90, 30] : [-30, -90, 60];
  rolling.forEach((off, i) => add(half + off * MIN, i));
  return out.sort((x, y) => x.start - y.start);
}

/* ---------- Football ---------- */

/** Goals as [minute, side] and cards, decided once per match. */
function footballScript(s: Slot): { goals: [number, "home" | "away"][]; cards: [number, "home" | "away", "yellow" | "red"][] } {
  const goals: [number, "home" | "away"][] = [];
  const n = Math.floor(rand(s.id, 1) * 5);
  for (let i = 0; i < n; i++) goals.push([1 + Math.floor(rand(s.id, 10 + i) * 90), rand(s.id, 20 + i) < 0.55 ? "home" : "away"]);
  const cards: [number, "home" | "away", "yellow" | "red"][] = [];
  const c = 1 + Math.floor(rand(s.id, 2) * 4);
  for (let i = 0; i < c; i++) cards.push([5 + Math.floor(rand(s.id, 30 + i) * 85), rand(s.id, 40 + i) < 0.5 ? "home" : "away", rand(s.id, 50 + i) < 0.1 ? "red" : "yellow"]);
  return { goals: goals.sort((a, b) => a[0] - b[0]), cards: cards.sort((a, b) => a[0] - b[0]) };
}

/** Match minute from real time: 45 + 15 break + 45 (+ a few minutes stoppage folded in). */
function footballPhase(elapsedMin: number): { code: string; minute: number } {
  if (elapsedMin < 0) return { code: "NS", minute: 0 };
  if (elapsedMin < 47) return { code: "1H", minute: Math.min(45, Math.floor(elapsedMin) + 1) };
  if (elapsedMin < 62) return { code: "HT", minute: 45 };
  if (elapsedMin < 110) return { code: "2H", minute: Math.min(90, 46 + Math.floor(elapsedMin - 62)) };
  return { code: "FT", minute: 90 };
}

const PLAYERS = ["Saka", "Palmer", "Salah", "Haaland", "Fernandes", "Son", "Isak", "Watkins", "Vinícius", "Yamal", "Griezmann", "Lautaro", "Leão", "Vlahović", "Kane", "Guirassy", "Wirtz", "Dembélé", "Greenwood", "Kyogo"];

function footballMatch(s: Slot, now: number): { match: Match; events: MatchEvent[] } {
  const { code, minute } = footballPhase((now - s.start) / MIN);
  const status = footballStatus(code);
  const started = status !== "upcoming";
  const script = footballScript(s);
  const goals = started ? script.goals.filter(([m]) => m <= minute) : [];
  const home = goals.filter(([, side]) => side === "home").length;
  const away = goals.length - home;
  const finished = status === "finished";
  const htGoals = script.goals.filter(([m]) => m <= 45);
  const events: MatchEvent[] = [
    ...goals.map(([m, side], i): MatchEvent => ({ minute: `${m}'`, side, type: rand(s.id, 60 + i) < 0.1 ? "penalty" : "goal", player: PLAYERS[Math.floor(rand(s.id, 70 + i) * PLAYERS.length)], assist: rand(s.id, 80 + i) < 0.6 ? PLAYERS[Math.floor(rand(s.id, 90 + i) * PLAYERS.length)] : null })),
    ...(started ? script.cards.filter(([m]) => m <= minute) : []).map(([m, side, type], i): MatchEvent => ({ minute: `${m}'`, side, type, player: PLAYERS[Math.floor(rand(s.id, 100 + i) * PLAYERS.length)], assist: null })),
  ].sort((a, b) => parseInt(a.minute) - parseInt(b.minute));
  return {
    match: {
      id: s.id, sport: "football", status, statusCode: code,
      clock: code === "1H" || code === "2H" ? `${minute}'` : code === "HT" ? "HT" : code === "FT" ? "FT" : null,
      startsAt: new Date(s.start).toISOString(),
      league: { id: s.league.id, name: s.league.name, country: s.league.country, round: "Regular Season - 17" },
      home: { id: s.home[0], name: s.home[1], score: started ? home : null, winner: finished && home !== away ? home > away : null },
      away: { id: s.away[0], name: s.away[1], score: started ? away : null, winner: finished && home !== away ? away > home : null },
      periods: code === "2H" || code === "FT" ? { labels: ["HT"], home: [htGoals.filter(([, x]) => x === "home").length], away: [htGoals.filter(([, x]) => x === "away").length] } : null,
      penalties: null,
    },
    events,
  };
}

/* ---------- Basketball ---------- */

/** Real minutes per phase: Q1, Q2, half, Q3, Q4 (about 2h15 in all). */
function basketballPhase(elapsedMin: number): { code: string; quarter: number; frac: number } {
  if (elapsedMin < 0) return { code: "NS", quarter: 0, frac: 0 };
  const q = [[0, 30, "Q1"], [30, 60, "Q2"], [60, 75, "HT"], [75, 105, "Q3"], [105, 135, "Q4"]] as const;
  for (const [a, b, code] of q) if (elapsedMin < b) {
    const quarter = code === "HT" ? 2 : Number(code[1]);
    return { code, quarter, frac: code === "HT" ? 1 : (elapsedMin - a) / (b - a) };
  }
  return { code: "FT", quarter: 4, frac: 1 };
}

function basketballMatch(s: Slot, now: number): Match {
  const { code, quarter, frac } = basketballPhase((now - s.start) / MIN);
  const status = code === "NS" ? "upcoming" : code === "FT" ? "finished" : "live";
  const per = (side: number) => [0, 1, 2, 3].map((i) => {
    const full = 18 + Math.floor(rand(s.id, side * 10 + i) * 17);
    if (i + 1 < quarter || code === "FT") return full;
    if (i + 1 === quarter) return Math.round(full * frac);
    return null;
  });
  const h = status === "upcoming" ? [null, null, null, null] : per(1);
  const a = status === "upcoming" ? [null, null, null, null] : per(2);
  const sum = (l: (number | null)[]) => l.reduce<number>((t, x) => t + (x ?? 0), 0);
  let hs: number | null = status === "upcoming" ? null : sum(h), as: number | null = status === "upcoming" ? null : sum(a);
  if (code === "FT" && hs === as) { h[3] = (h[3] ?? 0) + 2; hs = (hs ?? 0) + 2; }
  const timer = /^Q/.test(code) ? String(Math.min(12, Math.floor(frac * 12) + 1)) : null;
  const done = status === "finished";
  return {
    id: s.id, sport: "basketball", status, statusCode: code,
    clock: timer ? `${code} ${timer}'` : code === "HT" ? "Half" : code === "FT" ? "Final" : null,
    startsAt: new Date(s.start).toISOString(),
    league: { id: s.league.id, name: s.league.name, country: s.league.country, round: "Regular Season" },
    home: { id: s.home[0], name: s.home[1], score: hs, winner: done ? hs! > as! : null },
    away: { id: s.away[0], name: s.away[1], score: as, winner: done ? as! > hs! : null },
    periods: status === "upcoming" ? null : { labels: ["Q1", "Q2", "Q3", "Q4"], home: h, away: a },
  };
}

/* ---------- Routes ---------- */

const build = (sport: SportId, now: number): Match[] =>
  slots(sport, now).map((s) => (sport === "football" ? footballMatch(s, now).match : basketballMatch(s, now)));

export function mockDay(sport: SportId, date: string, now = Date.now()): Match[] {
  return build(sport, now).filter((m) => m.startsAt.slice(0, 10) === date);
}

export function mockLive(sport: SportId, now = Date.now()): Match[] {
  return build(sport, now).filter((m) => m.status === "live");
}

export function mockMatch(sport: SportId, id: number, now = Date.now()): MatchDetail | null {
  const s = slots(sport, now).find((x) => x.id === id);
  if (!s) return null;
  if (sport === "basketball") return { match: basketballMatch(s, now), events: [] };
  return footballMatch(s, now);
}

export function mockStandings(sport: SportId, league: number): Standings | null {
  const featured = FEATURED[sport].find((x) => x.id === league);
  // Leagues without their own sample teams (e.g. the Champions League) get a mix of sample clubs.
  const l = LEAGUES[sport].find((x) => x.id === league)
    ?? (featured && { id: featured.id, name: featured.name, country: featured.country, teams: LEAGUES[sport].flatMap((x) => x.teams.slice(0, 2)).slice(0, 12) });
  if (!l) return null;
  const rows = l.teams.map(([id, name], i) => {
    const played = sport === "football" ? 16 + (i % 2) : 26 + (i % 3);
    const win = Math.floor(rand(id, 1) * played * 0.8);
    const draw = sport === "football" ? Math.floor(rand(id, 2) * (played - win)) : null;
    const lose = played - win - (draw ?? 0);
    const gf = sport === "football" ? win * 2 + (draw ?? 0) + Math.floor(rand(id, 3) * 8) : played * 112 + win * 4;
    const ga = sport === "football" ? lose * 2 + (draw ?? 0) + Math.floor(rand(id, 4) * 8) : played * 112 + lose * 4;
    const form = Array.from({ length: 5 }, (_, k) => (rand(id, 10 + k) < 0.5 ? "W" : sport === "football" && rand(id, 20 + k) < 0.4 ? "D" : "L")).join("");
    return { rank: 0, team: { id, name }, played, win, draw, lose, for: gf, against: ga, points: sport === "football" ? win * 3 + (draw ?? 0) : null, pct: sport === "basketball" ? (win / played).toFixed(3) : null, form, description: null as string | null };
  });
  rows.sort((a, b) => (b.points ?? 0) - (a.points ?? 0) || b.win / b.played - a.win / a.played || (b.for - b.against) - (a.for - a.against));
  rows.forEach((r, i) => { r.rank = i + 1; });
  if (sport === "football") rows[0].description = "Promotion - Champions League (League phase)";
  return { league: { id: l.id, name: l.name, country: l.country }, season: sport === "football" ? "2026" : "2026-2027", note: null, groups: [{ name: null, rows }] };
}

export function mockSearch(sport: SportId, q: string): SearchResult {
  const s = q.toLowerCase();
  const leagues = LEAGUES[sport];
  return {
    teams: leagues.flatMap((l) => l.teams.filter(([, n]) => n.toLowerCase().includes(s)).map(([id, name]) => ({ id, name, country: l.country }))),
    leagues: leagues.filter((l) => l.name.toLowerCase().includes(s)).map((l) => ({ id: l.id, name: l.name, country: l.country, type: "League" })),
  };
}
