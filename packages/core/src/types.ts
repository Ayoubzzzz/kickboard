/** Sports Kickboard supports. Keys are our own slugs; each has an API-Sports adapter in apps/api. */
export const SPORTS = {
  football: { name: "Football", short: "Football", icon: "⚽" },
  basketball: { name: "Basketball", short: "Basketball", icon: "🏀" },
} as const;

export type SportId = keyof typeof SPORTS;
export const SPORT_IDS = Object.keys(SPORTS) as SportId[];
export const isSport = (v: unknown): v is SportId => typeof v === "string" && (SPORT_IDS as string[]).includes(v);

/**
 * Sport-neutral match state. API-Sports has many status codes per sport; adapters map them here
 * and keep the original in `statusCode` for display ("HT", "Q3", "AET").
 */
export type MatchStatus = "upcoming" | "live" | "finished" | "postponed" | "cancelled";

export interface LeagueRef {
  id: number;
  name: string;
  country: string | null;
  /** Football: "Regular Season - 17"; basketball: stage or week. */
  round?: string | null;
}

export interface TeamRef {
  id: number;
  name: string;
  /** Null until the match starts. */
  score: number | null;
  /** True for the winner of a finished match, false for the loser, null otherwise (or a draw). */
  winner?: boolean | null;
}

/** Score per period: basketball quarters (and OT), football halves. Labels match the arrays. */
export interface Periods {
  labels: string[];
  home: (number | null)[];
  away: (number | null)[];
}

export interface Match {
  id: number;
  sport: SportId;
  status: MatchStatus;
  /** Provider status code, e.g. "NS", "1H", "HT", "FT", "Q3", "AOT". */
  statusCode: string;
  /** What to show while live or just after: "67'", "45+2'", "HT", "Q3 7'", "FT". Null before kick-off. */
  clock: string | null;
  startsAt: string;
  league: LeagueRef;
  home: TeamRef;
  away: TeamRef;
  periods?: Periods | null;
  /** Football penalty shoot-out score. */
  penalties?: { home: number | null; away: number | null } | null;
}

export type EventType = "goal" | "own-goal" | "penalty" | "missed-penalty" | "yellow" | "red";

/** One match event (MVP: goals and cards). */
export interface MatchEvent {
  minute: string;
  side: "home" | "away";
  type: EventType;
  player: string | null;
  assist: string | null;
}

export interface MatchDetail {
  match: Match;
  events: MatchEvent[];
}

export interface StandingRow {
  rank: number;
  team: { id: number; name: string };
  played: number;
  win: number;
  /** Football only. */
  draw: number | null;
  lose: number;
  /** Goals (football) or points (basketball) for and against. */
  for: number;
  against: number;
  /** Football league points; null in basketball, which ranks by win percentage. */
  points: number | null;
  /** Basketball win percentage, "0.712". */
  pct: string | null;
  /** Last results, newest last: "WWDLW". */
  form: string | null;
  /** Qualification note, e.g. "Promotion - Champions League (League phase)". */
  description: string | null;
}

export interface StandingsGroup {
  name: string | null;
  rows: StandingRow[];
}

export interface Standings {
  league: LeagueRef;
  /** "2026" for football, "2026-2027" for basketball. */
  season: string;
  /** Shown above the table, e.g. when the free plan forced an older season. */
  note: string | null;
  groups: StandingsGroup[];
}

export interface SearchTeam {
  id: number;
  name: string;
  country: string | null;
}

export interface SearchLeague {
  id: number;
  name: string;
  country: string | null;
  type: string | null;
}

export interface SearchResult {
  teams: SearchTeam[];
  leagues: SearchLeague[];
}

export type DayName = "yesterday" | "today" | "tomorrow";
export const DAYS: DayName[] = ["yesterday", "today", "tomorrow"];

export interface ApiEnvelope<T> {
  data: T;
  source: "api-sports" | "mock";
  fetchedAt: string;
  /** True when the API served an older copy because the provider failed or the daily budget is spent. */
  stale?: boolean;
  /** A plan limit or other provider message worth showing ("Free plan: showing the 2024 season"). */
  notice?: string;
  /** "realtime" for Kickboard Live subscribers. Free live data is renewed every 15 minutes. */
  tier?: "free" | "realtime";
}

/**
 * A followed team or league. Stored on the device (chrome.storage.sync), never sent to our server:
 * the extension downloads the same public lists everyone gets and filters them locally.
 */
export interface Follow {
  sport: SportId;
  kind: "team" | "league";
  id: number;
  name: string;
  country?: string | null;
}

/** Free plan: up to 3 followed teams (Pro, later, lifts this). Leagues are capped only to keep sync storage small. */
export const MAX_TEAMS = 3;
export const MAX_LEAGUES = 20;

/** API-Sports serves team and league images at fixed addresses, so the API doesn't need to send them. */
export const logoUrl = (sport: SportId, kind: "teams" | "leagues", id: number) => `https://media.api-sports.io/${sport}/${kind}/${id}.png`;

/* ---------- Kickboard Live (paid tier) ---------- */

/** Which sign-in options and billing the API has set up (GET /v1/account/config). */
export interface AccountConfig {
  signIn: boolean;
  /** Google OAuth client ID, or null when Sign in with Google isn't set up. */
  google: string | null;
  email: boolean;
  billing: boolean;
  price: string;
}

/** The signed-in user, as the API describes them. */
export interface AccountInfo {
  email: string;
  /** Has the real-time feed (active subscription). */
  pro: boolean;
  /** Stripe status: active, trialing, past_due, canceled... or null if never subscribed. */
  status: string | null;
  renewsAt: string | null;
  cancelAtPeriodEnd: boolean;
  /** Has a Stripe customer, so "Manage subscription" works. */
  canManage: boolean;
}

export interface SignedIn { token: string; account: AccountInfo }
export type EmailPoll = { state: "pending" | "expired" } | ({ state: "done" } & SignedIn);
