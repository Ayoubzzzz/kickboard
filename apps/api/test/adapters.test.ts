import { describe, expect, it } from "vitest";
import { mapEvents, mapFixture, football } from "../src/football";
import { mapGame, basketball, currentSeason, seasonFor } from "../src/basketball";
import { apiSports, allowedSeason, PlanError } from "../src/apisports";
import { basketballGame, basketballLeague, basketballStandings, fakeApi, footballEvents, footballFixture, footballLeague, footballStandings } from "./fixtures";

describe("football adapter", () => {
  it("maps a live fixture with minute, score and half-time", () => {
    const m = mapFixture(footballFixture());
    expect(m).toMatchObject({ id: 1208021, sport: "football", status: "live", statusCode: "2H", clock: "67'", league: { id: 39, name: "Premier League", country: "England" } });
    expect(m.home).toEqual({ id: 42, name: "Arsenal", score: 2, winner: null });
    expect(m.away.score).toBe(1);
    expect(m.periods).toEqual({ labels: ["HT"], home: [1], away: [1] });
    expect(m.startsAt).toBe("2026-12-19T15:00:00.000Z");
  });

  it("shows stoppage time, half-time and full-time, and no score before kick-off", () => {
    expect(mapFixture(footballFixture({ fixture: { status: { short: "1H", elapsed: 45, extra: 3 } } })).clock).toBe("45+3'");
    expect(mapFixture(footballFixture({ fixture: { status: { short: "HT", elapsed: 45 } } })).clock).toBe("HT");
    const ns = mapFixture(footballFixture({ fixture: { status: { short: "NS", elapsed: null } }, goals: { home: null, away: null } }));
    expect(ns).toMatchObject({ status: "upcoming", clock: null, home: { score: null }, away: { score: null } });
    const ft = mapFixture(footballFixture({ fixture: { status: { short: "FT", elapsed: 90 } }, teams: { home: { id: 42, name: "Arsenal", winner: true }, away: { id: 49, name: "Chelsea", winner: false } } }));
    expect(ft).toMatchObject({ status: "finished", clock: "FT", home: { winner: true }, away: { winner: false } });
    expect(mapFixture(footballFixture({ fixture: { status: { short: "PST" } } })).status).toBe("postponed");
    expect(mapFixture(footballFixture({ fixture: { status: { short: "PEN" } }, score: { penalty: { home: 4, away: 3 } } })).penalties).toEqual({ home: 4, away: 3 });
  });

  it("keeps goals and cards, drops substitutions", () => {
    const ev = mapEvents(footballFixture({ events: footballEvents }));
    expect(ev.map((e) => [e.minute, e.side, e.type, e.player])).toEqual([
      ["12'", "home", "goal", "B. Saka"],
      ["30'", "away", "penalty", "C. Palmer"],
      ["41'", "away", "yellow", "M. Caicedo"],
      ["58'", "away", "own-goal", "L. Colwill"],
      ["66'", "away", "red", "M. Caicedo"],
    ]);
    expect(ev[0].assist).toBe("M. Ødegaard");
  });

  it("asks for one UTC date in one call", async () => {
    const api = fakeApi({ "/fixtures?date=2026-12-19": [footballFixture()] });
    const list = await football.day(apiSports("k", "football", undefined, api.fetcher), "2026-12-19");
    expect(list).toHaveLength(1);
    expect(api.calls).toEqual(["/fixtures?date=2026-12-19&timezone=UTC"]);
  });

  it("falls back to the newest season the free plan allows, with a note", async () => {
    const api = fakeApi({
      "/leagues?id=39": [footballLeague],
      "/standings?league=39&season=2026": { errors: { plan: "Free plans do not have access to this season, try from 2022 to 2024." } },
      "/standings?league=39&season=2024": footballStandings,
    });
    const r = await football.standings(apiSports("k", "football", undefined, api.fetcher), 39);
    expect(r.data?.season).toBe("2024");
    expect(r.notice).toMatch(/2026 season.*2024 table/);
    expect(r.data?.groups[0].rows[0]).toMatchObject({ rank: 1, team: { name: "Liverpool" }, played: 38, win: 25, draw: 9, lose: 4, for: 86, against: 41, points: 84 });
  });
});

describe("basketball adapter", () => {
  it("maps a live game with quarter clock and box score", () => {
    const m = mapGame(basketballGame());
    expect(m).toMatchObject({ id: 431001, sport: "basketball", status: "live", clock: "Q3 7'", home: { score: 67 }, away: { score: 62 } });
    expect(m.periods).toEqual({ labels: ["Q1", "Q2", "Q3", "Q4"], home: [28, 25, 14, null], away: [30, 22, 10, null] });
  });

  it("marks the winner of a finished game and adds overtime", () => {
    const m = mapGame(basketballGame({ status: { short: "AOT", timer: null }, scores: {
      home: { quarter_1: 25, quarter_2: 25, quarter_3: 25, quarter_4: 25, over_time: 12, total: 112 },
      away: { quarter_1: 25, quarter_2: 25, quarter_3: 25, quarter_4: 25, over_time: 8, total: 108 } } }));
    expect(m).toMatchObject({ status: "finished", clock: "Final/OT", home: { winner: true }, away: { winner: false } });
    expect(m.periods?.labels).toEqual(["Q1", "Q2", "Q3", "Q4", "OT"]);
  });

  it("picks the running season and maps conference tables", async () => {
    expect(currentSeason(basketballLeague.seasons, "2026-12-19")).toBe("2026-2027");
    expect(currentSeason(basketballLeague.seasons, "2026-08-01")).toBe("2026-2027");
    expect(seasonFor("2026-2027", 2024)).toBe("2024-2025");
    const api = fakeApi({ "/leagues?id=12": [basketballLeague], "/standings?league=12": basketballStandings });
    const r = await basketball.standings(apiSports("k", "basketball", undefined, api.fetcher), 12, "2026-12-19");
    expect(r.data?.groups.map((g) => g.name)).toEqual(["Eastern Conference", "Western Conference"]);
    expect(r.data?.groups[0].rows[0]).toMatchObject({ team: { name: "Boston Celtics" }, win: 22, lose: 8, pct: "0.733", draw: null, points: null });
  });
});

describe("API-Sports client", () => {
  it("sends the key header, reports the daily quota and raises plan errors", async () => {
    let seen: Headers | undefined;
    const fetcher = (async (_: unknown, init?: RequestInit) => {
      seen = new Headers(init?.headers);
      return new Response(JSON.stringify({ errors: { plan: "Free plans do not have access to this date, try from 2026-12-18 to 2026-12-20." }, response: [] }), { headers: { "x-ratelimit-requests-remaining": "42" } });
    }) as typeof fetch;
    let remaining: number | null = null;
    const call = apiSports("secret", "football", (q) => { remaining = q.remaining; }, fetcher);
    await expect(call("/fixtures", { date: "2026-12-25" })).rejects.toBeInstanceOf(PlanError);
    expect(seen?.get("x-apisports-key")).toBe("secret");
    expect(remaining).toBe(42);
  });

  it("reads the allowed range from plan errors", () => {
    expect(allowedSeason("Free plans do not have access to this season, try from 2022 to 2024.")).toBe(2024);
    expect(allowedSeason("no range here")).toBeNull();
  });
});
