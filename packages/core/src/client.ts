import type { ApiEnvelope, DayName, Match, MatchDetail, SearchResult, SportId, Standings } from "./types";

/** Thin client for the Kickboard API, used by the popup, side panel and background worker. */
export class KickboardClient {
  constructor(private baseUrl: string) {}

  private async get<T>(path: string, params: Record<string, string | undefined>): Promise<ApiEnvelope<T>> {
    const url = new URL(path, this.baseUrl);
    for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
    let res: Response;
    try {
      res = await fetch(url.toString());
    } catch {
      throw new Error("Can't reach Kickboard. Check your connection and try again.");
    }
    if (!res.ok) {
      // The API returns { error, detail } with a human-readable detail; never show raw JSON to users.
      const body = (await res.json().catch(() => null)) as { detail?: string } | null;
      throw new Error(body?.detail ?? `Something went wrong (${res.status}). Try again shortly.`);
    }
    return res.json() as Promise<ApiEnvelope<T>>;
  }

  /** Every match of one UTC day, all leagues (the UI filters by league and local day). */
  day(sport: SportId, day: DayName) {
    return this.get<Match[]>("/v1/day", { sport, day });
  }
  /** Matches in play right now. Refreshed upstream far more often than the day lists. */
  live(sport: SportId) {
    return this.get<Match[]>("/v1/live", { sport });
  }
  /** Goals and cards (football). */
  match(sport: SportId, id: number) {
    return this.get<MatchDetail>("/v1/match", { sport, id: String(id) });
  }
  standings(sport: SportId, league: number) {
    return this.get<Standings>("/v1/standings", { sport, league: String(league) });
  }
  search(sport: SportId, q: string) {
    return this.get<SearchResult>("/v1/search", { sport, q });
  }

  /**
   * Yesterday, today and tomorrow (UTC) plus live, merged: live data replaces the day lists' copy of a match.
   * Three UTC days cover the viewer's local yesterday-to-tomorrow window in any time zone.
   */
  async window(sport: SportId): Promise<{ matches: Match[]; stale: boolean; notice?: string; fetchedAt?: string }> {
    const [live, ...days] = await Promise.allSettled([this.live(sport), this.day(sport, "yesterday"), this.day(sport, "today"), this.day(sport, "tomorrow")]);
    const ok = [live, ...days].filter((r): r is PromiseFulfilledResult<ApiEnvelope<Match[]>> => r.status === "fulfilled");
    if (!ok.length) throw (days[1] as PromiseRejectedResult).reason ?? new Error("Couldn't load matches.");
    const byId = new Map<number, Match>();
    for (const r of days) if (r.status === "fulfilled") for (const m of r.value.data) byId.set(m.id, m);
    // The live list is fresher than the day lists, so its copy of a match wins.
    if (live.status === "fulfilled") for (const m of live.value.data) byId.set(m.id, m);
    const matches = [...byId.values()].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
    return {
      matches,
      stale: ok.some((r) => r.value.stale),
      notice: ok.map((r) => r.value.notice).find(Boolean),
      fetchedAt: live.status === "fulfilled" ? live.value.fetchedAt : ok[0].value.fetchedAt,
    };
  }
}
