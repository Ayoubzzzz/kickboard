import { DurableObject } from "cloudflare:workers";
import { Hub, type BudgetState, type Entry, type Env as HubEnv, type Result, type Tier } from "./hub";
import { privacyPage, supportPage } from "./pages";
import { handleAccount, tierFor, type AccountEnv } from "./account";

export { Accounts } from "./accounts";
export type Env = HubEnv & AccountEnv;

function cors(origin: string | null, env: Env): Record<string, string> {
  const allowed = (env.ALLOWED_ORIGINS ?? "*").split(",").map((s) => s.trim());
  const allow = allowed.includes("*") ? "*" : origin && allowed.includes(origin) ? origin : "";
  return allow ? {
        "Access-Control-Allow-Origin": allow,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Max-Age": "86400",
        Vary: "Origin",
      } : {};
}

function json(body: unknown, status: number, headers: Record<string, string>, ttl = 0, scope: "public" | "private" = "public"): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": ttl ? `${scope}, max-age=${ttl}` : "no-store", ...headers },
  });
}

function html(body: string): Response {
  return new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}

const ENTRY_PREFIX = "c:";
/** Tells the Upstream object which tier a request is for (set by the Worker after checking the session). */
const TIER_HEADER = "x-kb-tier";
const BUDGET_KEY = "budget";

/**
 * One global instance (idFromName("global")) holds the cache and the daily API-Sports budget,
 * so the limits hold no matter how many Cloudflare locations serve traffic.
 */
export class Upstream extends DurableObject<Env> {
  private hub: Hub;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const storage = ctx.storage;
    this.hub = new Hub(Date.now, {
      saveEntry: (k, e) => storage.put(ENTRY_PREFIX + k, e),
      deleteEntry: (k) => storage.delete(ENTRY_PREFIX + k).then(() => undefined),
      saveBudget: (b) => storage.put(BUDGET_KEY, b),
    });
    // The object is evicted when idle: reload stored data and today's budget before serving anything.
    ctx.blockConcurrencyWhile(async () => {
      const entries = await storage.list<Entry>({ prefix: ENTRY_PREFIX });
      const restored = [...entries].map(([k, e]) => [k.slice(ENTRY_PREFIX.length), e] as [string, Entry]);
      this.hub.restore(restored, await storage.get<BudgetState>(BUDGET_KEY));
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/budget") return Response.json(this.hub.usage());
    const tier: Tier = request.headers.get(TIER_HEADER) === "realtime" ? "realtime" : "free";
    return Response.json(await this.hub.handle(url, this.env, tier));
  }
}

/** Fallback when no Durable Object is bound (tests, `wrangler dev` without DO). */
const localHub = new Hub();

async function data(url: URL, env: Env, tier: Tier): Promise<Result> {
  if (!env.UPSTREAM) return localHub.handle(url, env, tier);
  const stub = env.UPSTREAM.get(env.UPSTREAM.idFromName("global"));
  const res = await stub.fetch(`https://upstream${url.pathname}${url.search}`, { headers: { [TIER_HEADER]: tier } });
  return res.json<Result>();
}

async function health(env: Env, headers: Record<string, string>): Promise<Response> {
  let usage: ReturnType<Hub["usage"]>;
  try {
    if (env.UPSTREAM) {
      const stub = env.UPSTREAM.get(env.UPSTREAM.idFromName("global"));
      usage = await (await stub.fetch("https://upstream/budget")).json<typeof usage>();
    } else usage = localHub.usage();
  } catch (e) {
    return json({ ok: false, error: String(e) }, 503, headers);
  }
  return json(
    {
      ok: true,
      mode: env.APISPORTS_KEY ? "api-sports" : "mock",
      day: usage.day,
      football: { used: usage.used.football, limit: Number(env.FOOTBALL_DAILY_BUDGET ?? 90), extra: usage.extra.football, accountRemaining: usage.remaining.football },
      basketball: { used: usage.used.basketball, limit: Number(env.BASKETBALL_DAILY_BUDGET ?? 90), extra: usage.extra.basketball, accountRemaining: usage.remaining.basketball },
      extraLimit: Number(env.EXTRA_DAILY_BUDGET ?? 25),
    },
    200,
    headers,
  );
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const origin = request.headers.get("Origin");
    const headers = cors(origin, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });

    // Sign-in, account and billing routes (some are POST).
    try {
      const acc = await handleAccount(request, env, (body, status = 200) => json(body, status, headers));
      if (acc) return acc;
    } catch (e) {
      console.error("account error", String(e));
      return json({ error: "unavailable", detail: "Something went wrong. Try again shortly." }, 503, headers);
    }
    if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "method not allowed" }, 405, headers);

    const url = new URL(request.url);
    if (url.pathname === "/" || url.pathname === "/support") return html(supportPage(env.SUPPORT_EMAIL));
    if (url.pathname === "/privacy") return html(privacyPage(env.SUPPORT_EMAIL));
    if (url.pathname === "/health") return health(env, headers);

    // Subscribers (valid session + active subscription) get the real-time feed, straight from the Upstream object.
    const tier = await tierFor(request, env);
    if (tier === "realtime") {
      try {
        const r = await data(url, env, tier);
        return json(r.body, r.status, headers, r.status === 200 ? Math.min(r.ttl, 15) : 0, "private");
      } catch (e) {
        console.error("handler error", String(e));
        return json({ error: "unavailable", detail: "Kickboard is having trouble right now. Try again shortly." }, 503, headers);
      }
    }

    // Free: per-location edge cache first; on a miss, ask the global Upstream object.
    const cache = typeof caches !== "undefined" ? (caches as unknown as { default?: Cache }).default : undefined;
    const cacheKey = new Request(url.toString());
    const hit = await cache?.match(cacheKey);
    if (hit) {
      const res = new Response(hit.body, hit);
      for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
      return res;
    }

    try {
      const r = await data(url, env, "free");
      const res = json(r.body, r.status, headers, r.status === 200 ? r.ttl : 0);
      if (r.status === 200 && cache && ctx) ctx.waitUntil(cache.put(cacheKey, res.clone()));
      return res;
    } catch (e) {
      console.error("handler error", String(e));
      return json({ error: "unavailable", detail: "Kickboard is having trouble right now. Try again shortly." }, 503, headers);
    }
  },
};
