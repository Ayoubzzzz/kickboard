import { SPORT_IDS, type SportId } from "./types";

/** Viewer settings (⚙ in the header), kept in chrome.storage.sync. Every field has a default. */
export interface Prefs {
  /** Sport that opens first. */
  sport: SportId;
  startTab: "live" | "today" | "following";
  /** "top" = featured + followed leagues only; "all" = every league API-Sports lists that day. */
  scope: "top" | "all";
  /** IANA time zone, e.g. "Europe/Paris". Empty = the browser's. */
  timeZone: string;
  clock: "auto" | "12" | "24";
  /** Hide scores until tapped. */
  spoilerFree: boolean;
  theme: "dark" | "light";
  /** Club badges from API-Sports' image server; off = team-colour initials (logo rights fallback). */
  badges: boolean;
  /** Notifications for followed teams (when alerts are on). Basketball sends finals only. */
  notifyGoals: boolean;
  notifyFinal: boolean;
  /** Toolbar badge: a followed team's live score, else the number of followed live games. */
  badge: boolean;
}

export const DEFAULT_PREFS: Prefs = {
  sport: "football", startTab: "today", scope: "top", timeZone: "", clock: "auto", spoilerFree: false,
  theme: "dark", badges: true, notifyGoals: true, notifyFinal: true, badge: true,
};

/** Fills defaults and drops invalid values from whatever was saved. */
export function parsePrefs(raw: unknown): Prefs {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof Prefs, unknown>>;
  const pick = <T,>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);
  const d = DEFAULT_PREFS;
  let tz = typeof r.timeZone === "string" ? r.timeZone : "";
  if (tz) { try { new Intl.DateTimeFormat(undefined, { timeZone: tz }); } catch { tz = ""; } }
  return {
    sport: pick(r.sport, SPORT_IDS, d.sport),
    startTab: pick(r.startTab, ["live", "today", "following"] as const, d.startTab),
    scope: pick(r.scope, ["top", "all"] as const, d.scope),
    timeZone: tz,
    clock: pick(r.clock, ["auto", "12", "24"] as const, d.clock),
    spoilerFree: r.spoilerFree === true,
    theme: pick(r.theme, ["dark", "light"] as const, d.theme),
    badges: r.badges !== false,
    notifyGoals: r.notifyGoals !== false,
    notifyFinal: r.notifyFinal !== false,
    badge: r.badge !== false,
  };
}

/** Calendar day key ("2026-12-19") of a time in the chosen zone (browser zone when empty). */
export function dayKey(at: number, timeZone = ""): string {
  return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", ...(timeZone ? { timeZone } : {}) }).format(at);
}

/** UTC date ("2026-12-19") of today plus `offset` days: what API-Sports' date parameter takes. */
export function utcDate(offset: number, now = Date.now()): string {
  return new Date(now + offset * 86_400_000).toISOString().slice(0, 10);
}
