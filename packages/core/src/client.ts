import type { AccountConfig, AccountInfo, ApiEnvelope, DayName, EmailPoll, Match, MatchDetail, SearchResult, SignedIn, SportId, Standings } from "./types";

/** An API error with its HTTP status (401 = signed out). The message is safe to show. */
export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

/**
 * Thin client for the Kickboard API, used by the popup, side panel and background worker.
 * With a session token (Kickboard Live subscribers) the API serves the real-time feed.
 */
export class KickboardClient {
  constructor(private baseUrl: string, private token?: () => Promise<string | null | undefined>) {}

  private async request<T>(method: "GET" | "POST", path: string, params: Record<string, string | undefined> = {}, body?: unknown): Promise<T> {
    const url = new URL(path, this.baseUrl);
    for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
    const headers: Record<string, string> = {};
    const token = await this.token?.().catch(() => null);
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let res: Response;
    try {
      // Signed in: skip the browser's copy, which may be a free (15-minute) response cached before subscribing.
      res = await fetch(url.toString(), { method, headers, body: body === undefined ? undefined : JSON.stringify(body), ...(token ? { cache: "no-cache" as const } : {}) });
    } catch {
      throw new ApiError("Can't reach Kickboard. Check your connection and try again.", 0);
    }
    if (!res.ok) {
      // The API returns { error, detail } with a human-readable detail; never show raw JSON to users.
      const b = (await res.json().catch(() => null)) as { detail?: string } | null;
      throw new ApiError(b?.detail ?? `Something went wrong (${res.status}). Try again shortly.`, res.status);
    }
    return res.json() as Promise<T>;
  }

  private get<T>(path: string, params: Record<string, string | undefined>): Promise<ApiEnvelope<T>> {
    return this.request<ApiEnvelope<T>>("GET", path, params);
  }

  /* ---- Account (Kickboard Live) ---- */
  accountConfig() {
    return this.request<AccountConfig>("GET", "/v1/account/config");
  }
  signInGoogle(idToken: string, nonce: string) {
    return this.request<SignedIn>("POST", "/v1/auth/google", {}, { idToken, nonce });
  }
  /** Emails a sign-in link. `rid` is a random id the extension then polls with. */
  emailLink(email: string, rid: string) {
    return this.request<{ sent: true; minutes: number }>("POST", "/v1/auth/email", {}, { email, rid });
  }
  pollEmail(rid: string) {
    return this.request<EmailPoll>("POST", "/v1/auth/email/poll", {}, { rid });
  }
  me() {
    return this.request<{ account: AccountInfo }>("GET", "/v1/me");
  }
  /** Stripe Checkout page for the $2/month subscription. */
  checkout() {
    return this.request<{ url: string }>("POST", "/v1/billing/checkout", {}, {});
  }
  /** Stripe Customer Portal: cancel, change card, invoices. */
  portal() {
    return this.request<{ url: string }>("POST", "/v1/billing/portal", {}, {});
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
  async window(sport: SportId): Promise<{ matches: Match[]; stale: boolean; notice?: string; fetchedAt?: string; realtime: boolean }> {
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
      realtime: live.status === "fulfilled" && live.value.tier === "realtime",
    };
  }
}
