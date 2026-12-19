import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { mockDay, mockLive, mockMatch } from "../src/mock";

const get = async (path: string, env: Record<string, string> = {}) => {
  const res = await worker.fetch(new Request(`https://api.test${path}`), env as any);
  return { status: res.status, headers: res.headers, body: res.headers.get("Content-Type")?.includes("json") ? await res.json() as any : await res.text() };
};

describe("worker in mock mode (no key)", () => {
  it("serves sample day lists, live games and tables", async () => {
    const live = await get("/v1/live?sport=football");
    expect(live.status).toBe(200);
    expect(live.body.source).toBe("mock");
    expect(live.body.data.length).toBeGreaterThan(0);
    expect(live.body.data.every((m: any) => m.status === "live")).toBe(true);
    expect(live.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const day = await get("/v1/day?sport=basketball&day=today");
    expect(day.body.data.length).toBeGreaterThan(0);
    const table = await get("/v1/standings?sport=football&league=39");
    expect(table.body.data.groups[0].rows).toHaveLength(8);
    const search = await get("/v1/search?sport=football&q=arsenal");
    expect(search.body.data.teams[0]).toMatchObject({ id: 42, name: "Arsenal" });
  });

  it("serves health, privacy and support pages", async () => {
    const h = await get("/health");
    expect(h.body).toMatchObject({ ok: true, mode: "mock", football: { used: 0, limit: 90 } });
    expect((await get("/privacy")).body).toMatch(/Privacy policy/);
    expect((await get("/support")).body).toMatch(/Kickboard support/);
    expect((await get("/v1/day?sport=football&day=today", {})).headers.get("Cache-Control")).toMatch(/max-age=\d+/);
  });
});

describe("mock data", () => {
  const now = Date.parse("2026-12-19T15:10:00Z");
  it("always has live games and scores that only go up", () => {
    const a = mockLive("football", now), b = mockLive("football", now + 20 * 60_000);
    expect(a.length).toBeGreaterThan(0);
    for (const m of a) {
      const later = b.find((x) => x.id === m.id);
      if (later) expect((later.home.score ?? 0) + (later.away.score ?? 0)).toBeGreaterThanOrEqual((m.home.score ?? 0) + (m.away.score ?? 0));
    }
    expect(mockLive("basketball", now).length).toBeGreaterThan(0);
  });

  it("puts matches on the right UTC day and gives football events", () => {
    const today = mockDay("football", "2026-12-19", now);
    expect(today.every((m) => m.startsAt.startsWith("2026-12-19"))).toBe(true);
    const finished = mockDay("football", "2026-12-18", now);
    expect(finished.every((m) => m.status === "finished")).toBe(true);
    const d = mockMatch("football", finished[0].id, now)!;
    const goals = d.events.filter((e) => e.type === "goal" || e.type === "penalty").length;
    expect(goals).toBe((d.match.home.score ?? 0) + (d.match.away.score ?? 0));
  });
});
