import { describe, expect, it } from "vitest";
import { toggleFollow, type Follow, type Match } from "@kickboard/core";
import { byLeague, forTab, inScope } from "../../../packages/ui/src/lists";

const now = Date.parse("2026-12-19T12:00:00Z");
let n = 0;
const m = (startsAt: string, status: Match["status"], league = 39, extra: Partial<Match> = {}): Match => ({
  id: ++n, sport: "football", status, statusCode: "", clock: null, startsAt,
  league: { id: league, name: `L${league}`, country: league === 39 ? "England" : "Scotland" },
  home: { id: 100 + n, name: `H${n}`, score: null }, away: { id: 200 + n, name: `A${n}`, score: null }, ...extra,
});

describe("list tabs by local day", () => {
  const all = [
    m("2026-12-18T20:00:00Z", "finished"),
    m("2026-12-19T09:00:00Z", "finished"),
    m("2026-12-19T11:00:00Z", "live"),
    m("2026-12-19T15:00:00Z", "upcoming"),
    m("2026-12-20T15:00:00Z", "upcoming"),
    m("2026-12-20T23:30:00Z", "upcoming"),
  ];
  it("splits the window into live, today, results and upcoming", () => {
    expect(forTab(all, "live", "UTC", now).map((x) => x.startsAt)).toEqual(["2026-12-19T11:00:00Z"]);
    expect(forTab(all, "today", "UTC", now)).toHaveLength(3);
    expect(forTab(all, "results", "UTC", now).map((x) => x.startsAt)).toEqual(["2026-12-19T09:00:00Z", "2026-12-18T20:00:00Z"]);
    expect(forTab(all, "upcoming", "UTC", now)).toHaveLength(3);
  });
  it("uses the viewer's time zone for day boundaries", () => {
    // 23:30 UTC on the 20th is the 21st in Paris: past "tomorrow".
    expect(forTab(all, "upcoming", "Europe/Paris", now)).toHaveLength(2);
    // 20:00 UTC on the 18th is still the 18th in Los Angeles, and the 19th 11:00 local is "today".
    expect(forTab(all, "results", "America/Los_Angeles", now)).toHaveLength(2);
  });
});

describe("league scope and grouping", () => {
  const follows: Follow[] = [{ sport: "football", kind: "team", id: 999, name: "Celtic" }, { sport: "football", kind: "league", id: 88, name: "Eredivisie" }];
  it("keeps top leagues, followed leagues and followed teams in the Top view", () => {
    expect(inScope(m("2026-12-19T15:00:00Z", "upcoming", 39), "top", follows)).toBe(true);
    expect(inScope(m("2026-12-19T15:00:00Z", "upcoming", 179), "top", follows)).toBe(false);
    expect(inScope(m("2026-12-19T15:00:00Z", "upcoming", 179, { home: { id: 999, name: "Celtic", score: null } }), "top", follows)).toBe(true);
    expect(inScope(m("2026-12-19T15:00:00Z", "upcoming", 179), "all", follows)).toBe(true);
  });
  it("orders groups: followed leagues, then featured order, then others", () => {
    const groups = byLeague([m("x", "upcoming", 179), m("x", "upcoming", 39), m("x", "upcoming", 2), m("x", "upcoming", 88)], follows);
    expect(groups.map((g) => g.league.id)).toEqual([88, 2, 39, 179]);
  });
});

describe("following limits", () => {
  it("allows 3 teams on the free plan and explains the limit", () => {
    let list: Follow[] = [];
    for (const id of [1, 2, 3]) list = toggleFollow(list, { sport: "football", kind: "team", id, name: `T${id}` }).list;
    const r = toggleFollow(list, { sport: "football", kind: "team", id: 4, name: "T4" });
    expect(r.list).toHaveLength(3);
    expect(r.error).toMatch(/up to 3 teams/);
    expect(toggleFollow(list, { sport: "football", kind: "league", id: 39, name: "PL" }).list).toHaveLength(4);
    expect(toggleFollow(list, { sport: "football", kind: "team", id: 2, name: "T2" }).list).toHaveLength(2);
  });
});
