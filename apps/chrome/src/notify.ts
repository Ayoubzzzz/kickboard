import { followedSide, type Follow, type Match, type MatchStatus, type Prefs } from "@kickboard/core";

/** Last seen score and state of each followed team's match, kept in chrome.storage.local. Key: "football:1208021". */
export interface Seen { h: number; a: number; s: MatchStatus; t: number }
export type Snapshot = Record<string, Seen>;

export interface Note { id: string; title: string; message: string; context: string }

const KEEP_MS = 2 * 86_400_000;
const key = (m: Match) => `${m.sport}:${m.id}`;
const line = (m: Match) => `${m.home.name} ${m.home.score ?? 0}–${m.away.score ?? 0} ${m.away.name}`;

/**
 * Compares the latest lists with what we saw last time and returns the notifications to show:
 * a goal (football, score went up) or a final score, for matches of followed teams only.
 * A match seen for the first time already in play is recorded silently: no alert storm when the browser starts.
 * Pure, for tests.
 */
export function diffAlerts(matches: Match[], follows: Follow[], prev: Snapshot, prefs: Pick<Prefs, "notifyGoals" | "notifyFinal">, now = Date.now()): { notes: Note[]; next: Snapshot } {
  const next: Snapshot = Object.fromEntries(Object.entries(prev).filter(([, v]) => now - v.t < KEEP_MS));
  const notes: Note[] = [];
  const seen = new Set<string>();
  for (const m of matches) {
    const k = key(m);
    if (seen.has(k)) continue;
    seen.add(k);
    const side = followedSide(follows, m);
    if (!side || m.status === "postponed" || m.status === "cancelled") continue;
    const h = m.home.score ?? 0, a = m.away.score ?? 0;
    const before = next[k];
    next[k] = { h, a, s: m.status, t: now };
    if (!before) continue;
    const context = m.league.name;
    if (m.sport === "football" && prefs.notifyGoals && m.status !== "upcoming" && h + a > before.h + before.a) {
      const scorer = h > before.h && a <= before.a ? m.home.name : a > before.a && h <= before.h ? m.away.name : null;
      notes.push({ id: `kb:goal:${k}:${h}-${a}`, title: scorer ? `⚽ Goal for ${scorer}` : "⚽ Goal", message: `${line(m)}${m.clock && m.status === "live" ? ` · ${m.clock}` : ""}`, context });
    }
    if (prefs.notifyFinal && m.status === "finished" && before.s !== "finished") {
      notes.push({ id: `kb:final:${k}`, title: m.sport === "football" ? "Full time" : "Final", message: line(m), context });
    }
  }
  return { notes, next };
}

/**
 * Toolbar badge: a followed team's live score, its own score first ("2-1"; basketball shows the lead, "+4"),
 * else how many matches in followed leagues are live. Null when nothing of yours is on.
 */
export function badgeFor(matches: Match[], follows: Follow[]): { text: string; title: string } | null {
  const live = matches.filter((m) => m.status === "live");
  const mine = live.find((m) => followedSide(follows, m));
  if (mine) {
    const side = followedSide(follows, mine)!;
    const other = side === "home" ? "away" : "home";
    const s = mine[side].score ?? 0, o = mine[other].score ?? 0;
    const text = `${s}-${o}`.length <= 4 ? `${s}-${o}` : `${s - o >= 0 ? "+" : ""}${s - o}`;
    return { text, title: `${line(mine)} · ${mine.clock ?? "live"}` };
  }
  const n = live.filter((m) => follows.some((f) => f.kind === "league" && f.sport === m.sport && f.id === m.league.id)).length;
  return n ? { text: String(n), title: `${n} live in your leagues` } : null;
}

/** Poll every minute while a followed match is live or about to start, else every 5 minutes. */
export function pollMinutes(matches: Match[], follows: Follow[], now = Date.now()): 1 | 5 {
  const busy = matches.some((m) => followedSide(follows, m) && (m.status === "live" || (m.status === "upcoming" && Math.abs(Date.parse(m.startsAt) - now) < 30 * 60_000)));
  return busy ? 1 : 5;
}
