import type { EventType, Match, MatchDetail, MatchEvent, MatchStatus, SearchResult, Standings, StandingRow } from "@kickboard/core";
import { allowedSeason, PlanError, type Call } from "./apisports";

/** API-Football v3 adapter: maps its JSON to Kickboard's sport-neutral types. Docs: api-football.com/documentation-v3 */

const LIVE = new Set(["1H", "HT", "2H", "ET", "BT", "P", "SUSP", "INT", "LIVE"]);
const FINISHED = new Set(["FT", "AET", "PEN", "AWD", "WO"]);
const CANCELLED = new Set(["CANC", "ABD"]);

export function footballStatus(code: string): MatchStatus {
  if (LIVE.has(code)) return "live";
  if (FINISHED.has(code)) return "finished";
  if (code === "PST") return "postponed";
  if (CANCELLED.has(code)) return "cancelled";
  return "upcoming"; // NS, TBD
}

function clock(code: string, elapsed: number | null, extra: number | null): string | null {
  switch (code) {
    case "1H": case "2H": case "ET": case "LIVE":
      return elapsed == null ? "Live" : `${elapsed}${extra ? `+${extra}` : ""}'`;
    case "HT": return "HT";
    case "BT": return "Break";
    case "P": return "Pens";
    case "SUSP": return "Susp.";
    case "INT": return "Int.";
    case "FT": return "FT";
    case "AET": return "AET";
    case "PEN": return "Pens";
    case "PST": return "Postp.";
    case "CANC": return "Canc.";
    case "ABD": return "Aband.";
    case "AWD": case "WO": return "Awarded";
    default: return null;
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function mapFixture(f: any): Match {
  const code: string = f.fixture?.status?.short ?? "NS";
  const status = footballStatus(code);
  const started = status === "live" || status === "finished";
  const ht = f.score?.halftime;
  const pen = f.score?.penalty;
  return {
    id: f.fixture.id,
    sport: "football",
    status,
    statusCode: code,
    clock: clock(code, f.fixture?.status?.elapsed ?? null, f.fixture?.status?.extra ?? null),
    startsAt: new Date((f.fixture.timestamp ?? Date.parse(f.fixture.date) / 1000) * 1000).toISOString(),
    league: { id: f.league.id, name: f.league.name, country: f.league.country ?? null, round: f.league.round ?? null },
    home: { id: f.teams.home.id, name: f.teams.home.name, score: started ? f.goals?.home ?? 0 : null, winner: f.teams.home.winner ?? null },
    away: { id: f.teams.away.id, name: f.teams.away.name, score: started ? f.goals?.away ?? 0 : null, winner: f.teams.away.winner ?? null },
    periods: ht && ht.home != null ? { labels: ["HT"], home: [ht.home], away: [ht.away] } : null,
    penalties: pen && pen.home != null ? { home: pen.home, away: pen.away } : null,
  };
}

function eventType(type: string, detail: string): EventType | null {
  const t = type.toLowerCase(), d = detail.toLowerCase();
  if (t === "goal") return d.includes("own") ? "own-goal" : d.includes("missed") ? "missed-penalty" : d.includes("penalty") ? "penalty" : "goal";
  if (t === "card") return d.includes("red") || d.includes("second yellow") ? "red" : "yellow";
  return null; // substitutions and VAR are left out of the MVP
}

export function mapEvents(f: any): MatchEvent[] {
  const homeId = f.teams.home.id;
  const out: MatchEvent[] = [];
  for (const e of f.events ?? []) {
    const type = eventType(e.type ?? "", e.detail ?? "");
    if (!type) continue;
    // Penalty shoot-out kicks come as goals at minute 120 with comments "Penalty Shootout": leave them to the score line.
    if (e.comments === "Penalty Shootout") continue;
    out.push({
      minute: `${e.time?.elapsed ?? ""}${e.time?.extra ? `+${e.time.extra}` : ""}'`,
      side: e.team?.id === homeId ? "home" : "away",
      type,
      player: e.player?.name ?? null,
      assist: type === "goal" ? e.assist?.name ?? null : null,
    });
  }
  return out;
}

export function mapStandingRow(r: any): StandingRow {
  return {
    rank: r.rank,
    team: { id: r.team.id, name: r.team.name },
    played: r.all?.played ?? 0,
    win: r.all?.win ?? 0,
    draw: r.all?.draw ?? 0,
    lose: r.all?.lose ?? 0,
    for: r.all?.goals?.for ?? 0,
    against: r.all?.goals?.against ?? 0,
    points: r.points ?? 0,
    pct: null,
    form: r.form ?? null,
    description: r.description ?? null,
  };
}

export const football = {
  /** Every fixture on one UTC date, all leagues: one request. */
  async day(call: Call, date: string): Promise<Match[]> {
    return (await call("/fixtures", { date, timezone: "UTC" })).map(mapFixture);
  },
  /** Every live fixture worldwide: one request (`live=all`). */
  async live(call: Call): Promise<Match[]> {
    return (await call("/fixtures", { live: "all" })).map(mapFixture);
  },
  /** One fixture with its events (goals, cards). */
  async match(call: Call, id: number): Promise<MatchDetail | null> {
    const [f] = await call("/fixtures", { id });
    return f ? { match: mapFixture(f), events: mapEvents(f) } : null;
  },
  /**
   * Table for a league's current season. The free plan refuses recent seasons and names the range it allows;
   * then we show the newest allowed season with a note, so the UI can be built and tested on the free key.
   */
  async standings(call: Call, league: number): Promise<{ data: Standings | null; notice?: string }> {
    const [info] = await call("/leagues", { id: league, current: "true" });
    const season: number | undefined = info?.seasons?.[0]?.year;
    if (!info || season === undefined) return { data: null };
    const ref = { id: info.league.id, name: info.league.name, country: info.country?.name ?? null };
    const table = async (s: number, note: string | null): Promise<Standings | null> => {
      const [r] = await call("/standings", { league, season: s });
      const groups = (r?.league?.standings ?? []) as any[][];
      if (!groups.length) return null;
      return {
        league: ref, season: String(s), note,
        groups: groups.map((rows) => ({ name: groups.length > 1 ? rows[0]?.group ?? null : null, rows: rows.map(mapStandingRow) })),
      };
    };
    try {
      return { data: await table(season, null) };
    } catch (e) {
      const allowed = e instanceof PlanError ? allowedSeason(e.message) : null;
      if (allowed === null || allowed >= season) throw e;
      const note = `The free API plan doesn't include the ${season} season, so this is the ${allowed} table.`;
      return { data: await table(allowed, note), notice: note };
    }
  },
  async search(call: Call, q: string): Promise<SearchResult> {
    // API-Football search needs at least 3 characters.
    const [teams, leagues] = await Promise.all([call("/teams", { search: q }), call("/leagues", { search: q })]);
    return {
      teams: teams.slice(0, 20).map((t: any) => ({ id: t.team.id, name: t.team.name, country: t.team.country ?? null })),
      leagues: leagues.slice(0, 10).map((l: any) => ({ id: l.league.id, name: l.league.name, country: l.country?.name ?? null, type: l.league.type ?? null })),
    };
  },
};
