import type { SportId } from "@kickboard/core";

/** API-Sports base URL per sport. Both use the same key and header. */
export const BASE: Record<SportId, string> = {
  football: "https://v3.football.api-sports.io",
  basketball: "https://v1.basketball.api-sports.io",
};

/**
 * API-Sports answers 200 even for refused requests and puts the reason in `errors`
 * (an empty array when fine, an object otherwise), e.g.
 * { plan: "Free plans do not have access to this season, try from 2022 to 2024." }.
 */
export class PlanError extends Error {
  constructor(message: string) { super(message); this.name = "PlanError"; }
}
export class UpstreamError extends Error {
  constructor(message: string) { super(message); this.name = "UpstreamError"; }
}

export type Params = Record<string, string | number | undefined>;
/** One upstream request. The hub wraps this so every call is counted against the daily budget. */
export type Call = (path: string, params?: Params) => Promise<any[]>;

export interface Quota { remaining: number | null; limit: number | null }

/** Raw fetcher: one HTTP request, parsed, with plan errors and rate-limit headers surfaced. */
export function apiSports(key: string, sport: SportId, onQuota?: (q: Quota) => void, fetcher: typeof fetch = fetch): Call {
  return async (path, params = {}) => {
    const url = new URL(path, BASE[sport]);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
    const res = await fetcher(url.toString(), { headers: { "x-apisports-key": key } });
    const num = (h: string) => { const v = res.headers.get(h); return v === null || v === "" ? null : Number(v); };
    onQuota?.({ remaining: num("x-ratelimit-requests-remaining"), limit: num("x-ratelimit-requests-limit") });
    if (!res.ok) throw new UpstreamError(`API-Sports ${res.status}`);
    const body = (await res.json()) as { errors?: unknown; response?: unknown };
    const errors = body.errors && typeof body.errors === "object" && !Array.isArray(body.errors) ? (body.errors as Record<string, string>) : null;
    if (errors && Object.keys(errors).length) {
      if (errors.plan) throw new PlanError(errors.plan);
      throw new UpstreamError(Object.entries(errors).map(([k, v]) => `${k}: ${v}`).join("; "));
    }
    return Array.isArray(body.response) ? body.response : [];
  };
}

/** "try from 2022 to 2024" in a plan error: the newest season the plan allows, or null. */
export function allowedSeason(message: string): number | null {
  const m = /from\s+(\d{4})\s+to\s+(\d{4})/i.exec(message);
  return m ? Number(m[2]) : null;
}
