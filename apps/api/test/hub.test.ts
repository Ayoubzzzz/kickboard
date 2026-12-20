import { describe, expect, it } from "vitest";
import { BURST, Hub, TTL, type BudgetState, type Entry, type HubStore } from "../src/hub";
import { basketballGame, fakeApi, footballFixture } from "./fixtures";

const T0 = Date.parse("2026-12-19T12:00:00Z");
const env = { APISPORTS_KEY: "k", FOOTBALL_DAILY_BUDGET: "90", BASKETBALL_DAILY_BUDGET: "90", EXTRA_DAILY_BUDGET: "25" };
const u = (path: string) => new URL(`https://x${path}`);

function setup(routes: Parameters<typeof fakeApi>[0] = {}, remaining = 99) {
  let now = T0;
  const api = fakeApi(routes, remaining);
  const saved = new Map<string, Entry>();
  let budget: BudgetState | undefined;
  const store: HubStore = { saveEntry: async (k, e) => { saved.set(k, e); }, deleteEntry: async (k) => { saved.delete(k); }, saveBudget: async (b) => { budget = b; } };
  const hub = new Hub(() => now, store, api.fetcher);
  return { hub, api, saved, getBudget: () => budget, advance: (ms: number) => { now += ms; }, at: () => now };
}

describe("hub cache", () => {
  it("serves one upstream call to everyone until the copy expires", async () => {
    const s = setup({ "/fixtures?live=all": [footballFixture()] });
    const a = await s.hub.handle(u("/v1/live?sport=football"), env);
    const b = await s.hub.handle(u("/v1/live?sport=football"), env);
    expect(a.status).toBe(200);
    expect((b.body as any).data[0].home.name).toBe("Arsenal");
    expect(s.api.calls).toHaveLength(1);
    s.advance(TTL.live * 1000 + 1);
    await s.hub.handle(u("/v1/live?sport=football"), env);
    expect(s.api.calls).toHaveLength(2);
  });

  it("joins concurrent requests for the same data", async () => {
    const s = setup({ "/fixtures?date": [footballFixture()] });
    await Promise.all([1, 2, 3].map(() => s.hub.handle(u("/v1/day?sport=football&day=today"), env)));
    expect(s.api.calls).toEqual(["/fixtures?date=2026-12-19&timezone=UTC"]);
  });

  it("asks for yesterday, today and tomorrow by UTC date", async () => {
    const s = setup();
    for (const day of ["yesterday", "today", "tomorrow"]) await s.hub.handle(u(`/v1/day?sport=football&day=${day}`), env);
    expect(s.api.calls.map((c) => c.slice(15, 25))).toEqual(["2026-12-18", "2026-12-19", "2026-12-20"]);
  });

  it("stores entries and the budget, and restores them after eviction", async () => {
    const s = setup({ "/fixtures?live=all": [footballFixture()] });
    await s.hub.handle(u("/v1/live?sport=football"), env);
    expect(s.saved.has("live:football")).toBe(true);
    expect(s.getBudget()?.used.football).toBe(1);
    const again = new Hub(() => s.at(), undefined, s.api.fetcher);
    again.restore(s.saved, s.getBudget());
    await again.handle(u("/v1/live?sport=football"), env);
    expect(s.api.calls).toHaveLength(1);
    expect(again.usage().used.football).toBe(1);
  });
});

describe("daily budget", () => {
  it("allows a burst, then paces calls over the day and serves the last copy meanwhile", async () => {
    const s = setup({ "/fixtures": [footballFixture()] });
    for (let i = 0; i < BURST; i++) {
      expect((await s.hub.handle(u(`/v1/match?sport=football&id=${i + 1}`), env)).status).toBe(200);
    }
    // Bucket empty: a new key with no copy gets "busy"...
    expect((await s.hub.handle(u("/v1/match?sport=football&id=999"), env)).status).toBe(503);
    // ...and an expired key gets its stale copy.
    s.advance(TTL.matchLive * 1000 + 1);
    const stale = await s.hub.handle(u("/v1/match?sport=football&id=1"), env);
    expect((stale.body as any).stale).toBe(true);
    // 90/day = one call every 16 minutes.
    s.advance(16 * 60_000);
    expect((await s.hub.handle(u("/v1/match?sport=football&id=999"), env)).status).toBe(200);
  });

  it("keeps sports separate", async () => {
    const s = setup({ "/fixtures": [], "/games": [] });
    for (let i = 0; i < BURST; i++) await s.hub.handle(u(`/v1/match?sport=football&id=${i + 1}`), env);
    expect((await s.hub.handle(u("/v1/day?sport=basketball&day=today"), env)).status).toBe(200);
  });

  it("caps tables and search inside the daily budget", async () => {
    const s = setup({ "/teams": [], "/leagues": [] });
    const small = { ...env, EXTRA_DAILY_BUDGET: "2" };
    expect((await s.hub.handle(u("/v1/search?sport=football&q=ars"), small)).status).toBe(200); // 2 calls
    expect((await s.hub.handle(u("/v1/search?sport=football&q=che"), small)).status).toBe(503);
    expect((await s.hub.handle(u("/v1/live?sport=football"), small)).status).toBe(200);
  });

  it("stops when API-Sports says the account has nothing left, and resets at midnight UTC", async () => {
    const s = setup({ "/fixtures": [] }, 0);
    expect((await s.hub.handle(u("/v1/live?sport=football"), env)).status).toBe(200);
    s.advance(TTL.live * 1000 + 1);
    expect((await s.hub.handle(u("/v1/day?sport=football&day=today"), env)).status).toBe(503);
    s.advance(12 * 3600_000);
    expect(s.hub.usage().day).toBe("2026-12-20");
    expect((await s.hub.handle(u("/v1/day?sport=football&day=today"), env)).status).toBe(200);
  });
  it("starts each UTC day with a full burst, even when the object is evicted between requests", async () => {
    const s = setup({ "/fixtures": [footballFixture()] });
    for (let i = 0; i < BURST; i++) await s.hub.handle(u(`/v1/match?sport=football&id=${i + 1}`), env);
    // Next day, after midnight UTC: the object restarts from storage before every request.
    s.advance(14 * 3600_000);
    for (let i = 0; i < 3; i++) {
      const hub = new Hub(() => s.at(), undefined, s.api.fetcher);
      hub.restore(s.saved, s.getBudget());
      const r = await hub.handle(u("/v1/day?sport=football&day=today"), env);
      expect(r.status).toBe(200);
      expect((r.body as any).stale).toBeUndefined();
      s.advance(TTL.today * 1000 + 1);
    }
  });
});

describe("football live", () => {
  it("serves today's list instead of a live copy the budget couldn't refresh", async () => {
    const s = setup({
      "/fixtures?live=all": [footballFixture()],
      "/fixtures?date": [footballFixture({ fixture: { status: { long: "Match Finished", short: "FT", elapsed: 90, extra: null } }, goals: { home: 3, away: 1 } })],
    });
    expect((await s.hub.handle(u("/v1/live?sport=football"), env)).status).toBe(200);
    // Spend the rest of the burst, then let the live copy expire and today's list be refreshed later.
    for (let i = 1; i < BURST; i++) await s.hub.handle(u(`/v1/match?sport=football&id=${i}`), env);
    s.advance(20 * 60_000);
    expect(((await s.hub.handle(u("/v1/day?sport=football&day=today"), env)).body as any).stale).toBeUndefined();
    const live = (await s.hub.handle(u("/v1/live?sport=football"), env)).body as any;
    expect(live.stale).toBeUndefined();
    expect(live.data).toEqual([]); // the match finished: it is no longer live
    expect(Date.parse(live.fetchedAt)).toBe(s.at());
  });

  it("keeps the live copy while it is the newer one", async () => {
    const s = setup({ "/fixtures?live=all": [footballFixture()], "/fixtures?date": [footballFixture()] });
    await s.hub.handle(u("/v1/day?sport=football&day=today"), env);
    s.advance(1000);
    const live = (await s.hub.handle(u("/v1/live?sport=football"), env)).body as any;
    expect(live.data[0].clock).toBe("67'");
    expect(s.api.calls).toContain("/fixtures?live=all");
  });
});

describe("plan limits and failures", () => {
  it("remembers a plan refusal instead of retrying, and explains it", async () => {
    const s = setup({ "/fixtures?date=2026-12-20": { errors: { plan: "Free plans do not have access to this date, try from 2026-12-18 to 2026-12-19." } } });
    const r = await s.hub.handle(u("/v1/day?sport=football&day=tomorrow"), env);
    expect(r.status).toBe(200);
    expect((r.body as any).data).toEqual([]);
    expect((r.body as any).notice).toMatch(/data plan.*2026-12-18/);
    s.advance(TTL.tomorrow * 1000 + 1); // still inside the refusal window
    await s.hub.handle(u("/v1/day?sport=football&day=tomorrow"), env);
    expect(s.api.calls).toHaveLength(1);
  });

  it("serves the last copy when the provider fails, and a friendly error with none", async () => {
    let fail = false;
    const ok = fakeApi({ "/fixtures": [footballFixture()] });
    const fetcher = (async (i: any, init: any) => (fail ? new Response("down", { status: 500 }) : ok.fetcher(i, init))) as typeof fetch;
    let now = T0;
    const hub = new Hub(() => now, undefined, fetcher);
    await hub.handle(u("/v1/live?sport=football"), env);
    fail = true;
    now += 60_000;
    expect(((await hub.handle(u("/v1/live?sport=football"), env)).body as any).stale).toBe(true);
    const none = await hub.handle(u("/v1/day?sport=football&day=today"), env);
    expect(none.status).toBe(502);
    expect((none.body as any).detail).toMatch(/not responding/);
  });

  it("basketball live polls fast only while a game is on or about to start", async () => {
    const s = setup({ "/games": [basketballGame({ status: { short: "FT", timer: null } })] });
    const r = await s.hub.handle(u("/v1/live?sport=basketball"), env);
    expect((r.body as any).data).toEqual([]);
    s.advance(60_000);
    await s.hub.handle(u("/v1/live?sport=basketball"), env);
    expect(s.api.calls).toHaveLength(1); // nothing on: 5-minute freshness
    s.advance(TTL.liveIdle * 1000);
    await s.hub.handle(u("/v1/live?sport=basketball"), env);
    expect(s.api.calls).toHaveLength(2);
  });

  it("validates requests", async () => {
    const s = setup();
    expect((await s.hub.handle(u("/v1/day?sport=tennis&day=today"), env)).status).toBe(400);
    expect((await s.hub.handle(u("/v1/day?sport=football&day=monday"), env)).status).toBe(400);
    expect((await s.hub.handle(u("/v1/search?sport=football&q=ar"), env)).status).toBe(400);
    expect((await s.hub.handle(u("/v1/match?sport=basketball&id=1"), env)).status).toBe(400);
    expect((await s.hub.handle(u("/v1/nope?sport=football"), env)).status).toBe(404);
    expect(s.api.calls).toHaveLength(0);
  });
});

describe("free and real-time tiers", () => {
  const live = u("/v1/live?sport=football");

  it("gives free users a copy renewed every 15 minutes, while subscribers get every update", async () => {
    const s = setup({ "/fixtures?live=all": [footballFixture()] });
    const free1 = await s.hub.handle(live, env, "free");
    expect((free1.body as any).tier).toBe("free");
    expect(free1.ttl).toBe(900);
    s.advance(60_000);
    const pro = await s.hub.handle(live, env, "realtime");
    expect((pro.body as any).tier).toBe("realtime");
    expect(s.api.calls).toHaveLength(2); // the subscriber's request refreshed the shared copy
    const free2 = await s.hub.handle(live, env, "free");
    expect((free2.body as any).fetchedAt).toBe((free1.body as any).fetchedAt); // free still sees the 15-minute copy
    expect(free2.ttl).toBe(840);
    s.advance(15 * 60_000);
    const free3 = await s.hub.handle(live, env, "free");
    expect(Date.parse((free3.body as any).fetchedAt)).toBe(s.at());
  });

  it("costs at most one upstream call per 15 minutes when only free users ask", async () => {
    const s = setup({ "/fixtures?live=all": [footballFixture()] });
    for (let i = 0; i < 30; i++) { await s.hub.handle(live, env, "free"); s.advance(30_000); }
    expect(s.api.calls).toHaveLength(1);
    s.advance(60_000);
    await s.hub.handle(live, env, "free");
    expect(s.api.calls).toHaveLength(2);
  });

  it("doesn't hold back data that isn't live (tables, tomorrow)", async () => {
    const s = setup({ "/fixtures?date": [footballFixture()] });
    const r = await s.hub.handle(u("/v1/day?sport=football&day=tomorrow"), env, "free");
    expect(r.ttl).toBe(TTL.tomorrow);
  });

  it("honours FREE_REFRESH_SECONDS", async () => {
    const s = setup({ "/fixtures?live=all": [footballFixture()] });
    expect((await s.hub.handle(live, { ...env, FREE_REFRESH_SECONDS: "300" }, "free")).ttl).toBe(300);
  });
});
