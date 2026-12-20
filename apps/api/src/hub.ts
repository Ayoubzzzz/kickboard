import { DAYS, SPORT_IDS, isSport, utcDate, type ApiEnvelope, type DayName, type Match, type SportId } from "@kickboard/core";
import { apiSports, PlanError, type Call, type Quota } from "./apisports";
import { football } from "./football";
import { basketball } from "./basketball";
import { mockDay, mockLive, mockMatch, mockSearch, mockStandings } from "./mock";

export interface Env {
  /** API-Sports key (one key covers every sport). Without it the API serves built-in sample data. */
  APISPORTS_KEY?: string;
  ALLOWED_ORIGINS?: string;
  /** Max API-Sports requests per UTC day, per sport. Free plan: 100/day per sport. Pro: 7,500. */
  FOOTBALL_DAILY_BUDGET?: string;
  BASKETBALL_DAILY_BUDGET?: string;
  /** Part of each sport's budget that tables and search may use, so they never starve live scores. */
  EXTRA_DAILY_BUDGET?: string;
  SUPPORT_EMAIL?: string;
  /** How often free users get fresh live scores, in seconds (default 900 = 15 minutes). Subscribers get the real-time feed. */
  FREE_REFRESH_SECONDS?: string;
  /** Durable Object namespace: one global cache in front of API-Sports (see Upstream in index.ts). */
  UPSTREAM?: DurableObjectNamespace;
}

const MIN = 60;
const HOUR = 3600;
/**
 * Freshness per route, in seconds. Live is the real-time part: 15 s matches API-Sports' own update rate.
 * The daily budget and pacer (below) decide how often that is actually honoured: on the free plan
 * (100/day) live data refreshes roughly every 15-20 minutes, on Pro (7,500/day) every 15 s.
 */
export const TTL = {
  live: 15,
  /** Basketball has no live endpoint: its live list is today's list, refreshed slowly while nothing is on. */
  liveIdle: 5 * MIN,
  today: 10 * MIN,
  yesterday: 6 * HOUR,
  /** Until 06:00 UTC yesterday's late games (Americas) may still be finishing. */
  yesterdayEarly: 30 * MIN,
  tomorrow: 3 * HOUR,
  matchLive: 30,
  matchDone: 24 * HOUR,
  matchUpcoming: 30 * MIN,
  standings: 6 * HOUR,
  search: 24 * HOUR,
  /** A plan refusal is remembered this long, so a refused route doesn't burn budget on every request. */
  refused: 6 * HOUR,
} as const;

/** Serve an expired copy for this long if upstream is failing or the budget is spent. */
const STALE_FOR = 24 * HOUR;
const MAX_ENTRIES = 600;

export type Result = { status: number; body: unknown; ttl: number };

/** "core" = day lists, live, match details. "extra" = tables and search, capped separately. */
type Pool = "core" | "extra";
type Output = { data: unknown; notice?: string };

export interface Plan {
  key: string;
  sport: SportId;
  pool: Pool;
  /** Freshness for this route, given the cached data (lets basketball live poll fast only when games are on). */
  ttl: number | ((data: unknown, now: number) => number);
  /** Value served when the provider refuses the request on our plan. */
  empty: unknown;
  run: (call: Call) => Promise<Output>;
  select?: (data: unknown) => unknown;
  /** Carries live scores: subscribers get it as fresh as the cache allows, free users a copy renewed every FREE_REFRESH_SECONDS. */
  realtime?: boolean;
  /**
   * Another cached entry carrying the same data (football live: today's fixture list, which has every
   * match's status and score). Served instead whenever it is newer, so a live list the budget couldn't
   * refresh never outlives a fresher day list.
   */
  fallback?: { key: string; select: (data: unknown) => unknown };
}

/** "realtime" = Kickboard Live subscribers; "free" = everyone else. */
export type Tier = "free" | "realtime";
export const freeRefresh = (env: Env) => Math.max(60, Number(env.FREE_REFRESH_SECONDS ?? 900) || 900);

type Planned = Plan | { error: string; status: number };

const DAY_OFFSET: Record<DayName, number> = { yesterday: -1, today: 0, tomorrow: 1 };
const anyLiveOrDue = (data: unknown, now: number) =>
  (data as Match[]).some((m) => m.status === "live" || (m.status === "upcoming" && Date.parse(m.startsAt) <= now + MIN * 1000));

/** Validates a request and describes the upstream work it needs, without doing it. */
export function plan(url: URL, env: Env, now = Date.now()): Planned {
  const sportParam = url.searchParams.get("sport");
  const sport = isSport(sportParam) ? sportParam : null;
  const mock = !env.APISPORTS_KEY;
  const out = (data: unknown): Output => ({ data });
  if (url.pathname !== "/v1/sports" && !sport) return { error: `sport (${SPORT_IDS.join("|")}) required`, status: 400 };
  const s = sport as SportId;

  switch (url.pathname) {
    case "/v1/sports":
      return { key: "sports", sport: "football", pool: "core", ttl: 24 * HOUR, empty: [], run: async () => out(SPORT_IDS) };

    case "/v1/day": {
      const day = url.searchParams.get("day") as DayName;
      if (!DAYS.includes(day)) return { error: "day (yesterday|today|tomorrow) required", status: 400 };
      const date = utcDate(DAY_OFFSET[day], now);
      const early = new Date(now).getUTCHours() < 6;
      const ttl = day === "today" ? TTL.today : day === "tomorrow" ? TTL.tomorrow : early ? TTL.yesterdayEarly : TTL.yesterday;
      return {
        key: `d:${s}:${date}`, sport: s, pool: "core", ttl, empty: [], realtime: day === "today",
        run: async (call) => out(mock ? mockDay(s, date, now) : s === "football" ? await football.day(call, date) : await basketball.day(call, date)),
      };
    }

    case "/v1/live": {
      if (s === "football") {
        return {
          key: "live:football", sport: s, pool: "core", ttl: TTL.live, empty: [], realtime: true,
          run: async (call) => out(mock ? mockLive(s, now) : await football.live(call)),
          fallback: { key: `d:football:${utcDate(0, now)}`, select: (data) => ((data as Match[]) ?? []).filter((m) => m.status === "live") },
        };
      }
      // API-Basketball has no live=all: refresh today's list (same cache entry as /v1/day today) and keep the live games.
      const date = utcDate(0, now);
      return {
        key: `d:basketball:${date}`, sport: s, pool: "core", empty: [], realtime: true,
        ttl: (data, t) => (anyLiveOrDue(data, t) ? TTL.live : TTL.liveIdle),
        run: async (call) => out(mock ? mockDay(s, date, now) : await basketball.day(call, date)),
        select: (data) => (data as Match[]).filter((m) => m.status === "live"),
      };
    }

    case "/v1/match": {
      const id = Number(url.searchParams.get("id"));
      if (!Number.isInteger(id) || id <= 0) return { error: "id required", status: 400 };
      if (s !== "football") return { error: "match details are available for football only", status: 400 };
      return {
        key: `m:${s}:${id}`, sport: s, pool: "core", empty: null, realtime: true,
        ttl: (data) => {
          const st = (data as { match?: Match } | null)?.match?.status;
          return st === "live" ? TTL.matchLive : st === "finished" || st === "cancelled" ? TTL.matchDone : TTL.matchUpcoming;
        },
        run: async (call) => out(mock ? mockMatch(s, id, now) : await football.match(call, id)),
      };
    }

    case "/v1/standings": {
      const league = Number(url.searchParams.get("league"));
      if (!Number.isInteger(league) || league <= 0) return { error: "league required", status: 400 };
      return {
        key: `st:${s}:${league}`, sport: s, pool: "extra", ttl: TTL.standings, empty: null,
        run: async (call) => (mock ? out(mockStandings(s, league)) : s === "football" ? football.standings(call, league) : basketball.standings(call, league, utcDate(0, now))),
      };
    }

    case "/v1/search": {
      const q = (url.searchParams.get("q") ?? "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 40);
      // API-Sports search needs 3+ characters, letters, digits and spaces only.
      if (q.length < 3 || !/^[\p{L}\p{N} ]+$/u.test(q)) return { error: "q (3+ letters or digits) required", status: 400 };
      return {
        key: `s:${s}:${q}`, sport: s, pool: "extra", ttl: TTL.search, empty: { teams: [], leagues: [] },
        run: async (call) => out(mock ? mockSearch(s, q) : s === "football" ? await football.search(call, q) : await basketball.search(call, q)),
      };
    }

    default:
      return { error: "not found", status: 404 };
  }
}

export interface Entry {
  data: unknown; fetchedAt: number; notice?: string; refused?: boolean;
  /** Set on a copy taken from a plan's fallback entry (never stored). */
  from?: string;
}

/** Durable storage for the hub (the Durable Object's SQLite). Absent in tests and plain local dev. */
export interface HubStore {
  saveEntry(key: string, e: Entry): Promise<void>;
  deleteEntry(key: string): Promise<void>;
  saveBudget(b: BudgetState): Promise<void>;
}

type PerSport<T> = Record<SportId, T>;
/**
 * Requests made today (UTC), per sport, and a pacing bucket per sport.
 * API-Sports quotas reset at 00:00 UTC, so the counters do too.
 */
export interface BudgetState {
  day: string;
  used: PerSport<number>;
  extra: PerSport<number>;
  tokens: PerSport<number>;
  refilledAt: number;
  /** Last x-ratelimit-requests-remaining API-Sports reported (daily quota left on the account). */
  remaining: PerSport<number | null>;
}

/** Calls allowed back to back (a cold start needs ~4 per sport). Beyond that, calls are spread over the day. */
export const BURST = 8;
const BUSY = new Error("budget");
const per = <T,>(v: T): PerSport<T> => ({ football: v, basketball: v });

/**
 * Cache + daily request budget in front of API-Sports. Runs inside one global Durable Object in production
 * (so every Cloudflare location shares it), or in-process in tests and local dev.
 *
 * Limits per sport:
 * - a hard cap: at most <SPORT>_DAILY_BUDGET requests per UTC day (and never past API-Sports' own remaining count);
 * - pacing: requests are spread evenly over the day at that rate, with a small burst allowance, so traffic
 *   in the morning can't spend the evening's budget;
 * - tables and search share EXTRA_DAILY_BUDGET of it.
 * Every response is stored, so users are served from our copy and only an expired copy costs a request.
 * When no request is allowed, the last copy is served (marked stale) instead.
 */
export class Hub {
  private cache = new Map<string, Entry>();
  private inflight = new Map<string, Promise<Entry>>();
  private budget: BudgetState;

  constructor(
    private now: () => number = Date.now,
    private db?: HubStore,
    private fetcher: typeof fetch = (...a) => fetch(...a),
  ) {
    this.budget = this.fresh(now());
  }

  private fresh(t: number): BudgetState {
    return { day: utcDate(0, t), used: per(0), extra: per(0), tokens: per(BURST), refilledAt: t, remaining: per(null) };
  }

  /** Load what a previous run of the Durable Object stored. */
  restore(entries: Iterable<[string, Entry]>, budget?: BudgetState) {
    for (const [k, e] of entries) this.cache.set(k, e);
    if (budget?.day) this.budget = budget;
    this.rollover();
  }

  /**
   * A new UTC day starts a new budget with a full burst: API-Sports' own quota resets at midnight UTC too.
   * (Carrying a nearly empty bucket over while restarting its refill clock used to lock the API out for good:
   * the object is evicted when idle and every restore rolled the stored budget over again, so the bucket
   * never got the ~16 minutes it needs to earn one call.)
   */
  private rollover() {
    const t = this.now();
    if (this.budget.day !== utcDate(0, t)) this.budget = this.fresh(t);
  }

  /** Requests used today, per sport, for /health. */
  usage() {
    this.rollover();
    const b = this.budget;
    return { day: b.day, used: { ...b.used }, extra: { ...b.extra }, remaining: { ...b.remaining } };
  }

  private limit(sport: SportId, env: Env): number {
    return Number((sport === "football" ? env.FOOTBALL_DAILY_BUDGET : env.BASKETBALL_DAILY_BUDGET) ?? 90);
  }

  /** Takes one request from the sport's budget, or returns false. */
  private take(sport: SportId, pool: Pool, env: Env): boolean {
    this.rollover();
    const b = this.budget;
    const limit = this.limit(sport, env);
    const extraLimit = Number(env.EXTRA_DAILY_BUDGET ?? 25);
    if (b.used[sport] >= limit) return false;
    if (b.remaining[sport] !== null && b.remaining[sport]! <= 0) return false;
    if (pool === "extra" && b.extra[sport] >= extraLimit) return false;
    // Refill all buckets by elapsed time at each sport's daily rate.
    const t = this.now();
    for (const sp of SPORT_IDS) b.tokens[sp] = Math.min(BURST, b.tokens[sp] + ((t - b.refilledAt) * this.limit(sp, env)) / 86_400_000);
    b.refilledAt = t;
    if (b.tokens[sport] < 1) return false;
    b.tokens[sport] -= 1;
    b.used[sport] += 1;
    if (pool === "extra") b.extra[sport] += 1;
    return true;
  }

  private call(p: Plan, env: Env): Call {
    const raw = apiSports(env.APISPORTS_KEY ?? "", p.sport, (q: Quota) => {
      if (q.remaining !== null) this.budget.remaining[p.sport] = q.remaining;
    }, this.fetcher);
    return async (path, params) => {
      if (!this.take(p.sport, p.pool, env)) throw BUSY;
      try {
        return await raw(path, params);
      } finally {
        await this.db?.saveBudget(structuredClone(this.budget));
      }
    };
  }

  /**
   * Free users' copies of live data, per cache key: taken from the shared entry and kept for FREE_REFRESH_SECONDS,
   * so free live scores move every 15 minutes while subscribers see every update. Memory only: after a restart
   * the next free request simply takes a new copy.
   */
  private snaps = new Map<string, { e: Entry; at: number }>();

  async handle(url: URL, env: Env, tier: Tier = "realtime"): Promise<Result> {
    const t = this.now();
    const p = plan(url, env, t);
    if ("error" in p) return { status: p.status, body: { error: p.error }, ttl: 0 };
    const source: ApiEnvelope<unknown>["source"] = env.APISPORTS_KEY ? "api-sports" : "mock";
    const ttlOf = (e: Entry) => (e.refused ? TTL.refused : typeof p.ttl === "number" ? p.ttl : p.ttl(e.data, t));
    const delayed = tier === "free" && !!p.realtime;
    const envelope = (e: Entry, stale = false, ttl?: number): Result => {
      const age = (t - e.fetchedAt) / 1000;
      const select = p.fallback && e.from === p.fallback.key ? p.fallback.select : p.select;
      const body: ApiEnvelope<unknown> = { data: select ? select(e.data) : e.data, source, fetchedAt: new Date(e.fetchedAt).toISOString(), tier };
      if (stale) body.stale = true;
      if (e.notice) body.notice = e.notice;
      return { status: 200, body, ttl: stale ? 30 : Math.max(5, Math.round(ttl ?? ttlOf(e) - age)) };
    };

    if (delayed) {
      const snap = this.snaps.get(p.key);
      const keep = freeRefresh(env);
      if (snap && t - snap.at < keep * 1000) return envelope(snap.e, false, keep - (t - snap.at) / 1000);
    }

    const r = this.newer(p, t, await this.resolve(p, env, t, ttlOf));
    if ("status" in r) return r;
    if (delayed && !r.stale) {
      this.snaps.set(p.key, { e: r.e, at: t });
      if (this.snaps.size > MAX_ENTRIES) this.snaps.delete(this.snaps.keys().next().value as string);
      return envelope(r.e, false, freeRefresh(env));
    }
    return envelope(r.e, r.stale);
  }

  /** Swaps in the plan's fallback entry when it is newer than what resolve found (or resolve found nothing). */
  private newer(p: Plan, t: number, r: { e: Entry; stale: boolean } | Result): { e: Entry; stale: boolean } | Result {
    const alt = p.fallback && this.cache.get(p.fallback.key);
    if (!alt || alt.refused || t - alt.fetchedAt > STALE_FOR * 1000) return r;
    if ("e" in r && (!r.stale || r.e.fetchedAt >= alt.fetchedAt)) return r;
    return { e: { ...alt, from: p.fallback!.key }, stale: t - alt.fetchedAt > TTL.today * 1000 };
  }

  /** The cached entry if fresh, else a new one from upstream, else the last copy (stale), else an error. */
  private async resolve(p: Plan, env: Env, t: number, ttlOf: (e: Entry) => number): Promise<{ e: Entry; stale: boolean } | Result> {
    const hit = this.cache.get(p.key);
    if (hit && t - hit.fetchedAt < ttlOf(hit) * 1000) return { e: hit, stale: false };
    const usable = hit && t - hit.fetchedAt < (ttlOf(hit) + STALE_FOR) * 1000 ? hit : undefined;

    try {
      let job = this.inflight.get(p.key);
      if (!job) {
        job = (async () => {
          let fresh: Entry;
          try {
            const r = await p.run(this.call(p, env));
            fresh = { data: r.data, fetchedAt: this.now(), ...(r.notice ? { notice: r.notice } : {}) };
          } catch (e) {
            // Refused by the plan (season or date out of range): remember the refusal and show its message.
            if (!(e instanceof PlanError)) throw e;
            fresh = { data: p.empty, fetchedAt: this.now(), notice: planNotice(e.message), refused: true };
          }
          await this.store(p.key, fresh);
          return fresh;
        })();
        this.inflight.set(p.key, job);
        job.finally(() => this.inflight.delete(p.key)).catch(() => {});
      }
      return { e: await job, stale: false };
    } catch (e) {
      if (usable) return { e: usable, stale: true };
      if (e === BUSY) return { status: 503, body: { error: "busy", detail: "Kickboard has used its data allowance for now. Scores come back shortly." }, ttl: 0 };
      console.error("upstream error", p.key, String(e));
      return { status: 502, body: { error: "upstream error", detail: "The data provider is not responding. Try again shortly." }, ttl: 0 };
    }
  }

  private async store(key: string, e: Entry) {
    this.cache.delete(key);
    this.cache.set(key, e);
    await this.db?.saveEntry(key, e);
    if (this.cache.size > MAX_ENTRIES) {
      const oldest = this.cache.keys().next().value as string;
      this.cache.delete(oldest);
      await this.db?.deleteEntry(oldest);
    }
  }
}

/** Plan refusals in words a viewer understands. */
export function planNotice(message: string): string {
  return `Not available on Kickboard's current data plan. (${message.replace(/\s+/g, " ").trim()})`;
}
