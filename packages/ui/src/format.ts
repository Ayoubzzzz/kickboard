import { dayKey, type Prefs } from "@kickboard/core";

/** Time zone and clock from the viewer's settings; undefined = the browser's. Set by App on every render. */
let zone: string | undefined;
let hour12: boolean | undefined;
export function setFormat(p: Pick<Prefs, "timeZone" | "clock">) {
  zone = p.timeZone || undefined;
  hour12 = p.clock === "auto" ? undefined : p.clock === "12";
}
const base = (): Intl.DateTimeFormatOptions => ({ ...(zone ? { timeZone: zone } : {}), ...(hour12 === undefined ? {} : { hour12 }) });

export const currentZone = () => zone ?? "";
export const tzName = () => zone ?? (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return ""; } })();

/** "18:30" (or "6:30 PM") in the viewer's zone. */
export const fmtClock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { ...base(), hour: "2-digit", minute: "2-digit" });

/** Local calendar day of a match ("2026-12-19"). */
export const localDay = (iso: string) => dayKey(Date.parse(iso), zone);
export const today = (now = Date.now()) => dayKey(now, zone);
export const dayOffset = (offset: number, now = Date.now()) => dayKey(now + offset * 86_400_000, zone);

/** "Today", "Yesterday", "Tomorrow" in the browser language, else "Sat 20 Dec". */
export function dayLabel(iso: string, now = Date.now()): string {
  const diff = Math.round((Date.parse(localDay(iso)) - Date.parse(today(now))) / 86_400_000);
  if (diff >= -1 && diff <= 1) {
    const w = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(diff, "day");
    return w.charAt(0).toLocaleUpperCase() + w.slice(1);
  }
  return new Date(iso).toLocaleDateString(undefined, { ...base(), weekday: "short", day: "numeric", month: "short" });
}

/** "in 2h 14m", "in 12m", "5h ago". */
export function relTime(iso: string, now = Date.now()): string {
  const diff = Date.parse(iso) - now;
  const m = Math.round(Math.abs(diff) / 60000);
  const txt = m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.round(m / 1440)}d`;
  return diff >= 0 ? `in ${txt}` : `${txt} ago`;
}

/** "Updated 12:04" for the footer. */
export const updatedAt = (iso?: string) => (iso ? `Updated ${fmtClock(iso)}` : "");
