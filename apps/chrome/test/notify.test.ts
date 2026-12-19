import { describe, expect, it } from "vitest";
import type { Follow, Match } from "@kickboard/core";
import { badgeFor, diffAlerts, pollMinutes } from "../src/notify";

const now = Date.parse("2026-12-19T16:00:00Z");
const follows: Follow[] = [{ sport: "football", kind: "team", id: 42, name: "Arsenal" }, { sport: "basketball", kind: "league", id: 12, name: "NBA" }];
const prefs = { notifyGoals: true, notifyFinal: true };
const m = (over: Partial<Match> = {}, h: number | null = 0, a: number | null = 0): Match => ({
  id: 1, sport: "football", status: "live", statusCode: "2H", clock: "67'", startsAt: "2026-12-19T15:00:00Z",
  league: { id: 39, name: "Premier League", country: "England" },
  home: { id: 42, name: "Arsenal", score: h }, away: { id: 49, name: "Chelsea", score: a }, ...over,
});

describe("goal and final alerts", () => {
  it("records a match silently the first time, then announces each goal once", () => {
    const first = diffAlerts([m({}, 1, 0)], follows, {}, prefs, now);
    expect(first.notes).toEqual([]);
    const goal = diffAlerts([m({}, 2, 0)], follows, first.next, prefs, now);
    expect(goal.notes).toHaveLength(1);
    expect(goal.notes[0]).toMatchObject({ title: "⚽ Goal for Arsenal", message: "Arsenal 2–0 Chelsea · 67'", context: "Premier League" });
    expect(diffAlerts([m({}, 2, 0)], follows, goal.next, prefs, now).notes).toEqual([]);
    expect(diffAlerts([m({}, 2, 1)], follows, goal.next, prefs, now).notes[0].title).toBe("⚽ Goal for Chelsea");
  });

  it("catches a goal scored between kick-off and the next check", () => {
    const pre = diffAlerts([m({ status: "upcoming", statusCode: "NS", clock: null }, null, null)], follows, {}, prefs, now);
    expect(diffAlerts([m({ clock: "4'" }, 1, 0)], follows, pre.next, prefs, now).notes).toHaveLength(1);
  });

  it("announces full time once, and basketball finals but not basketball points", () => {
    const live = diffAlerts([m({}, 2, 1)], follows, {}, prefs, now).next;
    const ft = diffAlerts([m({ status: "finished", statusCode: "FT", clock: "FT" }, 2, 1)], follows, live, prefs, now);
    expect(ft.notes.map((n) => [n.title, n.message])).toEqual([["Full time", "Arsenal 2–1 Chelsea"]]);
    expect(diffAlerts([m({ status: "finished" }, 2, 1)], follows, ft.next, prefs, now).notes).toEqual([]);

    const bb: Follow[] = [{ sport: "basketball", kind: "team", id: 145, name: "Lakers" }];
    const g = (over: Partial<Match>, h: number, a: number) => m({ sport: "basketball", id: 7, league: { id: 12, name: "NBA", country: "USA" }, home: { id: 145, name: "Lakers", score: h }, away: { id: 133, name: "Celtics", score: a }, ...over });
    const s1 = diffAlerts([g({}, 50, 48)], bb, {}, prefs, now).next;
    expect(diffAlerts([g({}, 60, 52)], bb, s1, prefs, now).notes).toEqual([]);
    expect(diffAlerts([g({ status: "finished" }, 110, 104)], bb, s1, prefs, now).notes[0]).toMatchObject({ title: "Final", message: "Lakers 110–104 Celtics" });
  });

  it("respects the settings and ignores unfollowed teams", () => {
    const s = diffAlerts([m({}, 0, 0)], follows, {}, prefs, now).next;
    expect(diffAlerts([m({}, 1, 0)], follows, s, { notifyGoals: false, notifyFinal: true }, now).notes).toEqual([]);
    const other = m({ id: 2, home: { id: 1, name: "A", score: 0 }, away: { id: 2, name: "B", score: 0 } });
    const s2 = diffAlerts([other], follows, {}, prefs, now).next;
    expect(s2["football:2"]).toBeUndefined();
  });

  it("forgets old matches after two days", () => {
    const { next } = diffAlerts([], follows, { "football:9": { h: 0, a: 0, s: "finished", t: now - 3 * 86_400_000 } }, prefs, now);
    expect(next).toEqual({});
  });
});

describe("toolbar badge and polling", () => {
  it("shows the followed team's score first, else the live count in followed leagues", () => {
    expect(badgeFor([m({ home: { id: 49, name: "Chelsea", score: 1 }, away: { id: 42, name: "Arsenal", score: 3 } })], follows)?.text).toBe("3-1");
    const nba = (id: number) => m({ id, sport: "basketball", league: { id: 12, name: "NBA", country: "USA" }, home: { id: 1, name: "A", score: 100 }, away: { id: 2, name: "B", score: 96 } });
    expect(badgeFor([nba(1), nba(2)], follows)).toMatchObject({ text: "2" });
    expect(badgeFor([m({ status: "finished" })], follows)).toBeNull();
  });

  it("shows a basketball lead when the score is too long", () => {
    const bb: Follow[] = [{ sport: "basketball", kind: "team", id: 145, name: "Lakers" }];
    const g = m({ sport: "basketball", home: { id: 133, name: "Celtics", score: 101 }, away: { id: 145, name: "Lakers", score: 105 } });
    expect(badgeFor([g], bb)?.text).toBe("+4");
  });

  it("polls every minute only around a followed match", () => {
    expect(pollMinutes([m()], follows, now)).toBe(1);
    expect(pollMinutes([m({ status: "upcoming", startsAt: "2026-12-19T16:20:00Z" })], follows, now)).toBe(1);
    expect(pollMinutes([m({ status: "upcoming", startsAt: "2026-12-19T19:00:00Z" })], follows, now)).toBe(5);
    expect(pollMinutes([m({ status: "finished" })], follows, now)).toBe(5);
  });
});
