import { createContext } from "preact";
import { useContext, useEffect, useMemo, useState } from "preact/hooks";
import {
  DEFAULT_PREFS, FEATURED, SPORTS, SPORT_IDS, followedSide, hasTable, logoUrl, sameFollow, sportsOf, toggleFollow,
  type Follow, type KickboardClient, type Match, type MatchEvent, type Prefs, type SportId, type StandingRow,
} from "@kickboard/core";
import { useAsync, useTick } from "./useAsync";
import { dayLabel, fmtClock, relTime, setFormat, tzName, updatedAt } from "./format";
import { byLeague, followingSections, forTab, inScope, teamMatches, type ListTab } from "./lists";
import { Settings } from "./settings";
import { AccountPanel, useAccount, type AccountControl } from "./account";

/** How often open views reload. Free live data changes every 15 minutes, so most reloads only hit the edge cache. */
export const REFRESH_MS = 30_000;
/** Kickboard Live subscribers: the API's real-time feed updates every 15 s. */
export const LIVE_REFRESH_MS = 15_000;

type Tab = ListTab | "tables" | "following" | "search";
const TABS: [Tab, string][] = [["live", "Live"], ["today", "Today"], ["results", "Results"], ["upcoming", "Upcoming"], ["tables", "Tables"]];

/** Where followed teams and leagues live (chrome.storage.sync in the extension). */
export interface FollowStore {
  load(): Promise<Follow[]>;
  save(list: Follow[]): Promise<void>;
  onChange?(cb: (list: Follow[]) => void): () => void;
}
export interface PrefsStore {
  load(): Promise<Prefs>;
  save(p: Prefs): Promise<void>;
  onChange?(cb: (p: Prefs) => void): () => void;
}
/** Goal and final-score notifications switch. set() resolves to the new state (stays off if permission is refused). */
export interface AlertsControl {
  get(): Promise<boolean>;
  set(on: boolean): Promise<boolean>;
}

export interface AppProps {
  client: KickboardClient;
  variant?: "popup" | "sidepanel" | "page";
  followStore?: FollowStore;
  prefsStore?: PrefsStore;
  alerts?: AlertsControl;
  /** Sign-in and the Kickboard Live subscription. */
  account?: AccountControl;
  /** Extra header controls (the popup's "Pin to side panel"). */
  headerExtra?: preact.ComponentChildren;
  onOpenLink?: (url: string) => void;
}

interface Ctx {
  prefs: Prefs;
  follows: Follow[];
  toggle: (f: Follow) => void;
  isFollowed: (f: Pick<Follow, "sport" | "kind" | "id">) => boolean;
  client: KickboardClient;
  /** Reload interval for live views: faster for subscribers. */
  refreshMs: number;
}
const AppCtx = createContext<Ctx>(null as unknown as Ctx);
const useApp = () => useContext(AppCtx);

function useFollows(store?: FollowStore) {
  const [list, setList] = useState<Follow[]>([]);
  useEffect(() => {
    if (!store) return;
    let alive = true;
    store.load().then((l) => alive && setList(l)).catch(() => {});
    const off = store.onChange?.((l) => alive && setList(l));
    return () => { alive = false; off?.(); };
  }, [store]);
  return [list, (next: Follow[]) => { setList(next); store?.save(next).catch(() => {}); }] as const;
}

export function App({ client, variant = "popup", followStore, prefsStore, alerts, account, headerExtra }: AppProps) {
  const [prefs, setPrefs] = useState<Prefs | null>(prefsStore ? null : DEFAULT_PREFS);
  const [follows, saveFollows] = useFollows(followStore);
  const [sportState, setSport] = useState<SportId | null>(null);
  const [tabState, setTab] = useState<Tab | null>(null);
  const [settings, setSettings] = useState(false);
  const [toast, setToast] = useState("");
  const [tableLeague, setTableLeague] = useState<number | null>(null);
  useTick(30_000); // "in 12m" countdowns follow the clock
  useEffect(() => {
    if (!prefsStore) return;
    prefsStore.load().then(setPrefs).catch(() => setPrefs(DEFAULT_PREFS));
    return prefsStore.onChange?.(setPrefs);
  }, [prefsStore]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(""), 2800); return () => clearTimeout(t); }, [toast]);

  const p = prefs ?? DEFAULT_PREFS;
  setFormat(p);
  const sport = sportState ?? p.sport;
  const tab: Tab = tabState ?? (p.startTab === "following" && !followStore ? "today" : p.startTab);
  const acct = useAccount(account);
  const pro = !!acct.account?.pro;
  const refreshMs = pro ? LIVE_REFRESH_MS : REFRESH_MS;
  // Opening Kickboard re-reads the subscription, so an upgrade or cancellation shows straight away.
  useEffect(() => { account?.refresh().catch(() => {}); }, [account]);
  const win = useAsync(() => client.window(sport), [sport], refreshMs);

  const ctx = useMemo<Ctx>(() => ({
    prefs: p, follows, client, refreshMs,
    isFollowed: (f) => follows.some((x) => sameFollow(x, f)),
    toggle: (f) => {
      const r = toggleFollow(follows, f);
      if (r.error) setToast(r.error);
      else { saveFollows(r.list); setToast(r.list.length > follows.length ? `Following ${f.name}` : `Unfollowed ${f.name}`); }
    },
  }), [p, follows, client, refreshMs]);

  if (!prefs) return <div class={`kb kb--${variant}`} />;
  const savePrefs = (next: Prefs) => { setPrefs(next); prefsStore?.save(next).catch(() => {}); };
  const liveCount = (win.data?.matches ?? []).filter((m) => m.status === "live" && inScope(m, p.scope, follows)).length;
  const go = (t: Tab) => { setTab(t); setSettings(false); };

  return (
    <AppCtx.Provider value={ctx}>
      <div class={`kb kb--${variant} kb--${p.theme}`} data-sport={sport}>
        <header class="kb-head">
          <span class="kb-logo"><Logo /><span>Kick<b>board</b></span></span>
          {headerExtra}
          <button class={`kb-icon-btn ${tab === "search" && !settings ? "on" : ""}`} onClick={() => go("search")} title="Search teams and leagues" aria-label="Search"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5 L21 21" /></svg></button>
          {prefsStore && (
            <button class={`kb-icon-btn ${settings ? "on" : ""}`} onClick={() => setSettings(!settings)} title="Settings" aria-label="Settings" aria-pressed={settings}>⚙</button>
          )}
        </header>
        {settings ? (
          <main class="kb-body"><Settings prefs={p} save={savePrefs} done={() => setSettings(false)} top={account && <AccountPanel control={account} state={acct} />} /></main>
        ) : <>
          <nav class="kb-sports" aria-label="Sport">
            {SPORT_IDS.map((s) => (
              <button key={s} class={s === sport ? "on" : ""} aria-pressed={s === sport} onClick={() => { setSport(s); setTableLeague(null); }}>
                <span aria-hidden="true">{SPORTS[s].icon}</span>{SPORTS[s].name}
              </button>
            ))}
          </nav>
          <nav class="kb-tabs" aria-label="View">
            {followStore && (
              <button class={`kb-star-tab ${tab === "following" ? "on" : ""}`} onClick={() => go("following")} title="Teams and leagues you follow" aria-label="Following">★</button>
            )}
            {TABS.map(([t, label]) => (
              <button key={t} class={t === tab ? "on" : ""} onClick={() => go(t)}>
                {t === "live" && liveCount > 0 && <i class="kb-dot" />}{label}{t === "live" && liveCount > 0 && <span class="kb-count">{liveCount}</span>}
              </button>
            ))}
          </nav>
          <main class="kb-body" key={`${sport}-${tab}`}>
            {tab === "tables" ? <Tables sport={sport} league={tableLeague} pick={setTableLeague} /> :
             tab === "search" ? <Search sport={sport} openTable={(id) => { setTableLeague(id); go("tables"); }} /> :
             tab === "following" ? <Following alerts={alerts} goSearch={() => go("search")} /> :
             <MatchList tab={tab} state={win} upsell={account && acct.config?.signIn ? () => setSettings(true) : undefined} />}
          </main>
          <footer class="kb-foot">
            <span>{win.data?.realtime && <b class="kb-rt" title="Kickboard Live: real-time scores">⚡ Real-time · </b>}{updatedAt(win.data?.fetchedAt)}{win.data?.stale ? <span class="kb-warn"> · showing last saved scores</span> : null}</span>
            <span title={tzName()}>{tzName()}</span>
          </footer>
        </>}
        {toast && <div class="kb-toast" role="status">{toast}</div>}
      </div>
    </AppCtx.Provider>
  );
}

function Logo() {
  return (
    <svg viewBox="0 0 128 128" aria-hidden="true">
      <defs><linearGradient id="kb-logo-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2ee87a" /><stop offset="1" stop-color="#0aa5a0" /></linearGradient></defs>
      <rect width="128" height="128" rx="30" fill="url(#kb-logo-g)" />
      <circle cx="64" cy="64" r="36" fill="none" stroke="#fff" stroke-width="10" />
      <path d="M64 44 L83 58 L76 80 H52 L45 58 Z" fill="#fff" />
    </svg>
  );
}

/* ---------- Shared bits ---------- */

/** Deterministic hue per team so badge-less teams still get a distinct colour. */
const hue = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

function Badge({ sport, id, name, kind = "teams" }: { sport: SportId; id: number; name: string; kind?: "teams" | "leagues" }) {
  const { prefs } = useApp();
  const [broken, setBroken] = useState(false);
  if (prefs.badges && !broken) return <img class="kb-badge" src={logoUrl(sport, kind, id)} alt="" loading="lazy" onError={() => setBroken(true)} />;
  return <span class="kb-badge kb-badge--txt" style={{ "--h": hue(name) }}>{name.replace(/[^\p{L}\p{N} ]/gu, "").split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase()}</span>;
}

function Status({ loading, error, empty, emptyText }: { loading: boolean; error?: string; empty?: boolean; emptyText: string }) {
  if (loading) return <>{[0, 1, 2].map((i) => <div key={i} class="kb-skel" />)}</>;
  if (error) return <p class="kb-err">Couldn't load scores. {error}</p>;
  if (empty) return <p class="kb-empty">{emptyText}</p>;
  return null;
}

/* ---------- Match lists ---------- */

type WindowState = ReturnType<typeof useAsync<Awaited<ReturnType<KickboardClient["window"]>>>>;

const EMPTY: Record<ListTab, string> = {
  live: "Nothing live right now in these leagues.",
  today: "No matches today in these leagues.",
  results: "No results from today or yesterday in these leagues.",
  upcoming: "Nothing scheduled for today or tomorrow in these leagues.",
};

function MatchList({ tab, state, upsell }: { tab: ListTab; state: WindowState; upsell?: () => void }) {
  const { prefs, follows } = useApp();
  const all = state.data?.matches ?? [];
  const list = forTab(all.filter((m) => inScope(m, prefs.scope, follows)), tab, prefs.timeZone);
  const mine = teamMatches(list, follows);
  const groups = byLeague(list.filter((m) => !mine.includes(m)), follows);
  const hiddenByScope = prefs.scope === "top" && forTab(all, tab, prefs.timeZone).length > list.length;
  return (
    <>
      {state.data?.notice && <p class="kb-notice">{state.data.notice}</p>}
      {tab === "live" && !state.data?.realtime && (upsell
        ? <p class="kb-hint kb-upsell">Live scores refresh every 15 minutes. <button class="kb-link" onClick={upsell}>⚡ Get them every 15 seconds for $2/month</button></p>
        : <p class="kb-hint">Live scores refresh about every 15 minutes. A real-time feed for $2/month is coming soon.</p>)}
      <Status loading={state.loading} error={state.error} empty={!state.loading && !list.length}
        emptyText={EMPTY[tab] + (hiddenByScope ? " Turn on “All leagues” in ⚙ Settings to see more." : "")} />
      {!!mine.length && (
        <section class="kb-group" style={{ "--i": 0 }}>
          <div class="kb-ghead"><span class="kb-gtitle">★ Your teams</span></div>
          {mine.map((m) => <MatchRow key={m.id} m={m} showLeague />)}
        </section>
      )}
      {groups.map((g, i) => <LeagueGroupView key={`${g.sport}:${g.league.id}`} g={g} i={i + 1} />)}
      {!!list.length && hiddenByScope && <p class="kb-hint">Showing top and followed leagues. More in ⚙ Settings → All leagues.</p>}
    </>
  );
}

function LeagueGroupView({ g, i }: { g: ReturnType<typeof byLeague>[number]; i: number }) {
  const { isFollowed, toggle } = useApp();
  const f: Follow = { sport: g.sport, kind: "league", id: g.league.id, name: g.league.name, country: g.league.country };
  const on = isFollowed(f);
  return (
    <section class="kb-group" style={{ "--i": Math.min(i, 8) }}>
      <div class="kb-ghead">
        <Badge sport={g.sport} id={g.league.id} name={g.league.name} kind="leagues" />
        <span class="kb-gtitle">{g.league.name}{g.league.country ? <em> · {g.league.country}</em> : null}</span>
        <button class={`kb-gstar ${on ? "on" : ""}`} onClick={() => toggle(f)} aria-pressed={on} title={on ? `Unfollow ${g.league.name}` : `Follow ${g.league.name}`}>{on ? "★" : "☆"}</button>
      </div>
      {g.matches.map((m) => <MatchRow key={m.id} m={m} />)}
    </section>
  );
}

function MatchRow({ m, showLeague }: { m: Match; showLeague?: boolean }) {
  const { prefs, follows } = useApp();
  const [open, setOpen] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const started = m.status === "live" || m.status === "finished";
  const hidden = prefs.spoilerFree && started && !revealed;
  const fav = followedSide(follows, m);
  const time = m.status === "live"
    ? <span class="kb-time live">{m.clock ?? "Live"}</span>
    : m.status === "upcoming"
      ? <span class="kb-time" title={`${dayLabel(m.startsAt)} ${fmtClock(m.startsAt)} · ${relTime(m.startsAt)}`}>{fmtClock(m.startsAt)}{dayLabel(m.startsAt) !== dayLabel(new Date().toISOString()) && <small>{dayLabel(m.startsAt)}</small>}</span>
      : <span class="kb-time">{m.clock ?? m.statusCode}{m.status === "finished" && dayLabel(m.startsAt) !== dayLabel(new Date().toISOString()) && <small>{dayLabel(m.startsAt)}</small>}</span>;
  const team = (side: "home" | "away") => {
    const t = m[side];
    return (
      <div class={`kb-team ${!hidden && t.winner === false ? "lose" : ""} ${fav === side ? "fav" : ""}`}>
        <Badge sport={m.sport} id={t.id} name={t.name} /><span>{t.name}</span>
      </div>
    );
  };
  const score = (side: "home" | "away") => {
    const t = m[side];
    if (!started) return <span>&nbsp;</span>;
    return <span class={!hidden && t.winner ? "win" : ""}>{hidden ? "•" : t.score ?? "-"}</span>;
  };
  return (
    <div class={`kb-match is-${m.status} ${fav ? "is-fav" : ""}`}>
      <button class="kb-mrow" onClick={() => setOpen(!open)} aria-expanded={open}
        aria-label={`${m.home.name} ${hidden || !started ? "" : m.home.score} vs ${m.away.name} ${hidden || !started ? "" : m.away.score}, ${m.clock ?? fmtClock(m.startsAt)}`}>
        {time}
        <div class="kb-teams">{team("home")}{team("away")}</div>
        <div class="kb-scores">{score("home")}{score("away")}</div>
      </button>
      {open && <Details m={m} hidden={hidden} reveal={() => setRevealed(true)} showLeague={showLeague} />}
    </div>
  );
}

function Details({ m, hidden, reveal, showLeague }: { m: Match; hidden: boolean; reveal: () => void; showLeague?: boolean }) {
  const { isFollowed, toggle } = useApp();
  const followBtn = (id: number, name: string) => {
    const f: Follow = { sport: m.sport, kind: "team", id, name };
    const on = isFollowed(f);
    return <button key={id} class={`kb-follow ${on ? "on" : ""}`} aria-pressed={on} onClick={() => toggle(f)}>{on ? "★ Following" : "☆ Follow"} {name}</button>;
  };
  return (
    <div class="kb-details">
      {showLeague && <span class="kb-muted">{m.league.name}{m.league.round ? ` · ${m.league.round}` : ""}</span>}
      {!showLeague && m.league.round && <span class="kb-muted">{m.league.round}</span>}
      {hidden ? <button class="kb-reveal" onClick={reveal}>Score hidden (spoiler-free) · reveal</button> : <>
        {m.penalties && <span class="kb-pens">Penalties {m.penalties.home}–{m.penalties.away}</span>}
        {m.sport === "football" ? <FootballEvents m={m} /> : <BoxScore m={m} />}
      </>}
      {m.status === "upcoming" && <span class="kb-muted">{dayLabel(m.startsAt)} {fmtClock(m.startsAt)} · {relTime(m.startsAt)}</span>}
      <div class="kb-follows">{followBtn(m.home.id, m.home.name)}{followBtn(m.away.id, m.away.name)}</div>
    </div>
  );
}

const EVENT_ICON: Record<MatchEvent["type"], preact.ComponentChildren> = {
  goal: "⚽", penalty: "⚽", "own-goal": "⚽", "missed-penalty": "✕",
  yellow: <i class="kb-card-y" />, red: <i class="kb-card-r" />,
};
const EVENT_NOTE: Partial<Record<MatchEvent["type"], string>> = { penalty: " (pen)", "own-goal": " (og)", "missed-penalty": " (missed pen)" };

/** Goals and cards: one cached API call per match, only when the row is opened. */
function FootballEvents({ m }: { m: Match }) {
  const { client, refreshMs } = useApp();
  const s = useAsync(() => (m.status === "upcoming" ? Promise.resolve(null) : client.match("football", m.id)), [m.id, m.status], m.status === "live" ? refreshMs : undefined);
  if (m.status === "upcoming") return null;
  const ht = m.periods?.labels[0] === "HT" ? `HT ${m.periods.home[0]}–${m.periods.away[0]}` : null;
  if (s.loading) return <span class="kb-muted">Loading goals and cards…</span>;
  if (s.error) return <span class="kb-muted">Match details unavailable right now.</span>;
  const events = s.data?.data?.events ?? [];
  return (
    <>
      {ht && <span class="kb-muted">{ht}</span>}
      {events.length ? (
        <ul class="kb-events">
          {events.map((e, i) => (
            <li key={i} class={e.side}>
              <span class="kb-min">{e.minute}</span><span aria-hidden="true">{EVENT_ICON[e.type]}</span>
              <span class="kb-who">{e.player ?? "?"}{EVENT_NOTE[e.type] ?? ""} <small>{e.side === "home" ? m.home.name : m.away.name}{e.assist ? ` · assist ${e.assist}` : ""}</small></span>
            </li>
          ))}
        </ul>
      ) : <span class="kb-muted">No goals or cards yet.</span>}
      {s.data?.notice && <span class="kb-notice">{s.data.notice}</span>}
    </>
  );
}

/** Basketball quarters, straight from the list data (no extra request). */
function BoxScore({ m }: { m: Match }) {
  const p = m.periods;
  if (!p) return null;
  return (
    <table class="kb-box">
      <thead><tr><th /> {p.labels.map((l) => <th key={l}>{l}</th>)}<th>T</th></tr></thead>
      <tbody>
        {(["home", "away"] as const).map((side) => (
          <tr key={side}><td>{m[side].name}</td>{p[side].map((v, i) => <td key={i}>{v ?? "–"}</td>)}<td class="tot">{m[side].score ?? "–"}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

/* ---------- Tables ---------- */

function Tables({ sport, league, pick }: { sport: SportId; league: number | null; pick: (id: number) => void }) {
  const { client, follows } = useApp();
  const followed = follows.filter((f) => f.sport === sport && f.kind === "league" && !FEATURED[sport].some((l) => l.id === f.id));
  const options = [...followed.map((f) => ({ id: f.id, name: f.name })), ...FEATURED[sport].filter((l) => hasTable(sport, l.id))];
  const id = league ?? options[0]?.id;
  const s = useAsync(() => (id ? client.standings(sport, id) : Promise.resolve(null)), [sport, id]);
  const extra = id && !options.some((o) => o.id === id) ? [{ id, name: s.data?.data?.league.name ?? "League" }] : [];
  const t = s.data?.data;
  return (
    <>
      <div class="kb-chips" role="tablist">
        {[...extra, ...options].map((o) => (
          <button key={o.id} role="tab" aria-selected={o.id === id} class={`kb-chip ${o.id === id ? "on" : ""}`} onClick={() => pick(o.id)}>
            <Badge sport={sport} id={o.id} name={o.name} kind="leagues" />{o.name}
          </button>
        ))}
      </div>
      {t?.note && <p class="kb-notice">{t.note}</p>}
      {!t?.note && s.data?.notice && <p class="kb-notice">{s.data.notice}</p>}
      <Status loading={s.loading} error={s.error} empty={!s.loading && !s.error && !t} emptyText="No table for this league right now." />
      {t && t.groups.map((g, i) => (
        <section key={i} class="kb-group" style={{ "--i": i }}>
          {(g.name || i === 0) && <div class="kb-gname">{g.name ?? `${t.league.name} · ${t.season}`}</div>}
          <div class="kb-tablewrap"><StandingsTable sport={sport} rows={g.rows} /></div>
        </section>
      ))}
    </>
  );
}

function StandingsTable({ sport, rows }: { sport: SportId; rows: StandingRow[] }) {
  const { isFollowed } = useApp();
  const fb = sport === "football";
  return (
    <table class="kb-table">
      <thead><tr><th>#</th><th>Team</th><th title="Played">P</th><th title="Won">W</th>{fb && <th title="Drawn">D</th>}<th title="Lost">L</th>
        {fb ? <><th title="Goal difference">GD</th><th title="Points">Pts</th></> : <th title="Win percentage">Pct</th>}</tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.team.id} class={`${isFollowed({ sport, kind: "team", id: r.team.id }) ? "fav" : ""} ${r.description ? "q" : ""}`} title={r.description ?? undefined}>
            <td>{r.rank}</td>
            <td><div><Badge sport={sport} id={r.team.id} name={r.team.name} /><span>{r.team.name}</span></div></td>
            <td>{r.played}</td><td>{r.win}</td>{fb && <td>{r.draw}</td>}<td>{r.lose}</td>
            {fb ? <><td>{r.for - r.against > 0 ? "+" : ""}{r.for - r.against}</td><td class="pts">{r.points}</td></> : <td class="pts">{r.pct ? r.pct.replace(/^0/, "") : "–"}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/* ---------- Search ---------- */

function Search({ sport, openTable }: { sport: SportId; openTable: (id: number) => void }) {
  const { client, isFollowed, toggle } = useApp();
  const [q, setQ] = useState("");
  const [submitted, setSubmitted] = useState("");
  const s = useAsync(() => (submitted.length >= 3 ? client.search(sport, submitted) : Promise.resolve(null)), [sport, submitted]);
  const r = s.data?.data;
  const follow = (f: Follow) => {
    const on = isFollowed(f);
    return <button class={`kb-follow ${on ? "on" : ""}`} aria-pressed={on} onClick={() => toggle(f)}>{on ? "★ Following" : "☆ Follow"}</button>;
  };
  return (
    <>
      <form class="kb-search" onSubmit={(e) => { e.preventDefault(); setSubmitted(q.trim()); }}>
        <input value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} placeholder={sport === "football" ? "Team or league, e.g. Arsenal" : "Team or league, e.g. Lakers"} aria-label="Search teams and leagues" autoFocus />
      </form>
      {submitted.length > 0 && submitted.length < 3 && <p class="kb-hint">Type at least 3 letters.</p>}
      {submitted.length >= 3 && <Status loading={s.loading} error={s.error} empty={!!r && !r.teams.length && !r.leagues.length} emptyText={`Nothing found for “${submitted}”.`} />}
      {!submitted && <p class="kb-hint">Find a team or league to follow. Followed teams get goal and final-score alerts, and always show in your lists.</p>}
      {!!r?.teams.length && <>
        <h4 class="kb-section">Teams</h4>
        <section class="kb-group"><ul class="kb-rows">
          {r.teams.map((t) => (
            <li key={t.id}><Badge sport={sport} id={t.id} name={t.name} /><div><b>{t.name}</b>{t.country && <span class="kb-muted">{t.country}</span>}</div>
              {follow({ sport, kind: "team", id: t.id, name: t.name, country: t.country })}</li>
          ))}
        </ul></section>
      </>}
      {!!r?.leagues.length && <>
        <h4 class="kb-section">Leagues</h4>
        <section class="kb-group"><ul class="kb-rows">
          {r.leagues.map((l) => (
            <li key={l.id}><Badge sport={sport} id={l.id} name={l.name} kind="leagues" /><div><b>{l.name}</b><span class="kb-muted">{[l.country, l.type].filter(Boolean).join(" · ")}</span></div>
              {(l.type ?? "League").toLowerCase() === "league" && <button class="kb-link" onClick={() => openTable(l.id)}>Table</button>}
              {follow({ sport, kind: "league", id: l.id, name: l.name, country: l.country })}</li>
          ))}
        </ul></section>
      </>}
    </>
  );
}

/* ---------- Following ---------- */

function Following({ alerts, goSearch }: { alerts?: AlertsControl; goSearch: () => void }) {
  const { client, follows, toggle, prefs, refreshMs } = useApp();
  const sports = sportsOf(follows);
  const s = useAsync(async () => {
    const r = await Promise.allSettled(sports.map((sp) => client.window(sp)));
    return r.flatMap((x) => (x.status === "fulfilled" ? x.value.matches : []));
  }, [sports.join()], refreshMs);
  const [alertsOn, setAlertsOn] = useState<boolean | null>(null);
  useEffect(() => { alerts?.get().then(setAlertsOn).catch(() => setAlertsOn(false)); }, [alerts]);
  const sec = followingSections(s.data ?? [], follows, prefs.timeZone);
  const list = (title: string, ms: Match[]) => !!ms.length && (
    <><h4 class="kb-section">{title}</h4><section class="kb-group">{ms.map((m) => <MatchRow key={`${m.sport}:${m.id}`} m={m} showLeague />)}</section></>
  );
  if (!follows.length) {
    return (
      <div class="kb-empty">
        <p>Follow teams and leagues to see them here first, with goal and final-score alerts.</p>
        <button class="kb-link" onClick={goSearch}>Search teams and leagues</button>
        <p class="kb-muted">Or open any match and tap ☆ Follow.</p>
      </div>
    );
  }
  return (
    <>
      <div class="kb-fchips">
        {follows.map((f) => (
          <span key={`${f.sport}:${f.kind}:${f.id}`} class="kb-fchip" title={`${SPORTS[f.sport].name} ${f.kind}`}>
            <Badge sport={f.sport} id={f.id} name={f.name} kind={f.kind === "team" ? "teams" : "leagues"} />{f.name}
            <button onClick={() => toggle(f)} aria-label={`Unfollow ${f.name}`} title="Unfollow">×</button>
          </span>
        ))}
      </div>
      {alerts && alertsOn !== null && (
        <label class="kb-toggle kb-panel">
          <input type="checkbox" checked={alertsOn} onChange={async (e) => setAlertsOn(await alerts.set((e.target as HTMLInputElement).checked))} />
          <span>Goal and final-score alerts<small>For your followed teams. Basketball sends final scores only. Choose which in ⚙ Settings.</small></span>
        </label>
      )}
      <Status loading={s.loading} error={s.error} empty={!s.loading && !sec.live.length && !sec.results.length && !sec.upcoming.length}
        emptyText="None of your teams or leagues play between yesterday and tomorrow." />
      {list("Live now", sec.live)}
      {list("Coming up", sec.upcoming)}
      {list("Results", sec.results)}
    </>
  );
}
