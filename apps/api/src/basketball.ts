import type { Match, MatchStatus, SearchResult, Standings, StandingRow } from "@kickboard/core";
import { allowedSeason, PlanError, type Call } from "./apisports";

/** API-Basketball v1 adapter. Docs: api-sports.io/documentation/basketball/v1 */

const LIVE = new Set(["Q1", "Q2", "Q3", "Q4", "OT", "BT", "HT"]);
const FINISHED = new Set(["FT", "AOT", "AWD"]);
const CANCELLED = new Set(["CANC", "ABD", "SUSP"]);

export function basketballStatus(code: string): MatchStatus {
  if (LIVE.has(code)) return "live";
  if (FINISHED.has(code)) return "finished";
  if (code === "POST") return "postponed";
  if (CANCELLED.has(code)) return "cancelled";
  return "upcoming"; // NS
}

function clock(code: string, timer: string | null): string | null {
  if (/^Q[1-4]$/.test(code)) return timer ? `${code} ${timer}'` : code;
  switch (code) {
    case "OT": return timer ? `OT ${timer}'` : "OT";
    case "HT": return "Half";
    case "BT": return "Break";
    case "FT": return "Final";
    case "AOT": return "Final/OT";
    case "POST": return "Postp.";
    case "CANC": return "Canc.";
    case "SUSP": return "Susp.";
    case "ABD": return "Aband.";
    case "AWD": return "Awarded";
    default: return null;
  }
}

const QUARTERS = ["quarter_1", "quarter_2", "quarter_3", "quarter_4"] as const;

/* eslint-disable @typescript-eslint/no-explicit-any */
export function mapGame(g: any): Match {
  const code: string = g.status?.short ?? "NS";
  const status = basketballStatus(code);
  const started = status === "live" || status === "finished";
  const h = g.scores?.home ?? {}, a = g.scores?.away ?? {};
  const ot = h.over_time != null || a.over_time != null;
  const labels = ["Q1", "Q2", "Q3", "Q4", ...(ot ? ["OT"] : [])];
  const per = (s: any) => [...QUARTERS.map((q) => s[q] ?? null), ...(ot ? [s.over_time ?? null] : [])];
  const hs = started ? h.total ?? 0 : null, as = started ? a.total ?? 0 : null;
  const done = status === "finished" && hs !== null && as !== null && hs !== as;
  return {
    id: g.id,
    sport: "basketball",
    status,
    statusCode: code,
    clock: clock(code, g.status?.timer ?? null),
    startsAt: new Date(g.timestamp ? g.timestamp * 1000 : Date.parse(g.date)).toISOString(),
    league: { id: g.league.id, name: g.league.name, country: g.country?.name ?? null, round: g.stage ?? g.week ?? null },
    home: { id: g.teams.home.id, name: g.teams.home.name, score: hs, winner: done ? hs! > as! : null },
    away: { id: g.teams.away.id, name: g.teams.away.name, score: as, winner: done ? as! > hs! : null },
    periods: started ? { labels, home: per(h), away: per(a) } : null,
  };
}

export function mapStandingRow(r: any): StandingRow {
  return {
    rank: r.position,
    team: { id: r.team.id, name: r.team.name },
    played: r.games?.played ?? 0,
    win: r.games?.win?.total ?? 0,
    draw: null,
    lose: r.games?.lose?.total ?? 0,
    for: r.points?.for ?? 0,
    against: r.points?.against ?? 0,
    points: null,
    pct: r.games?.win?.percentage ?? null,
    form: r.form ?? null,
    description: r.description ?? null,
  };
}

/** The season running today ("2026-2027"), else the latest one listed. */
export function currentSeason(seasons: { season: string | number; start?: string; end?: string }[], today: string): string | null {
  if (!seasons.length) return null;
  const now = seasons.find((s) => s.start && s.end && s.start <= today && today <= s.end);
  return String((now ?? seasons[seasons.length - 1]).season);
}

/** Season label shifted back to an allowed start year: ("2026-2027", 2024) -> "2024-2025"; (2026, 2024) -> "2024". */
export function seasonFor(label: string, year: number): string {
  return label.includes("-") ? `${year}-${year + 1}` : String(year);
}

export const basketball = {
  async day(call: Call, date: string): Promise<Match[]> {
    return (await call("/games", { date, timezone: "UTC" })).map(mapGame);
  },
  async standings(call: Call, league: number, today: string): Promise<{ data: Standings | null; notice?: string }> {
    const [info] = await call("/leagues", { id: league });
    const season = info ? currentSeason(info.seasons ?? [], today) : null;
    if (!info || !season) return { data: null };
    const ref = { id: info.id, name: info.name, country: info.country?.name ?? null };
    const table = async (s: string, note: string | null): Promise<Standings | null> => {
      const groups = (await call("/standings", { league, season: s })) as any[][];
      if (!groups.length) return null;
      return {
        league: ref, season: s, note,
        groups: groups.map((rows) => ({ name: rows[0]?.group?.name ?? null, rows: rows.map(mapStandingRow) })),
      };
    };
    try {
      return { data: await table(season, null) };
    } catch (e) {
      const allowed = e instanceof PlanError ? allowedSeason(e.message) : null;
      const older = allowed === null ? null : seasonFor(season, allowed);
      if (!older || older >= season) throw e;
      const note = `The free API plan doesn't include the ${season} season, so this is the ${older} table.`;
      return { data: await table(older, note), notice: note };
    }
  },
  async search(call: Call, q: string): Promise<SearchResult> {
    const [teams, leagues] = await Promise.all([call("/teams", { search: q }), call("/leagues", { search: q })]);
    return {
      teams: teams.slice(0, 20).map((t: any) => ({ id: t.id, name: t.name, country: t.country?.name ?? null })),
      leagues: leagues.slice(0, 10).map((l: any) => ({ id: l.id, name: l.name, country: l.country?.name ?? null, type: l.type ?? null })),
    };
  },
};
