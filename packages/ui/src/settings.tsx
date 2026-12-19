import { SPORTS, SPORT_IDS, type Prefs } from "@kickboard/core";

const ZONES = (() => {
  try { return (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? []; } catch { return []; }
})();

/** ⚙ Settings: saved in browser sync storage, applied to every open view. */
export function Settings({ prefs, save, done, top }: { prefs: Prefs; save: (p: Prefs) => void; done: () => void; top?: preact.ComponentChildren }) {
  const set = <K extends keyof Prefs>(k: K, v: Prefs[K]) => save({ ...prefs, [k]: v });
  const seg = <K extends keyof Prefs>(k: K, opts: [Prefs[K], string][]) => (
    <div class="kb-seg">{opts.map(([v, label]) => <button key={String(v)} class={prefs[k] === v ? "on" : ""} aria-pressed={prefs[k] === v} onClick={() => set(k, v)}>{label}</button>)}</div>
  );
  const toggle = (k: "spoilerFree" | "badges" | "notifyGoals" | "notifyFinal" | "badge", label: string, hint: string) => (
    <label class="kb-toggle"><input type="checkbox" checked={prefs[k]} onChange={(e) => set(k, (e.target as HTMLInputElement).checked)} /><span>{label}<small>{hint}</small></span></label>
  );
  return (
    <div>
      <button class="kb-link" onClick={done}>‹ Back to scores</button>
      <div style={{ marginTop: "10px" }} />
      {top}
      <section class="kb-panel">
        <h3>Leagues</h3>
        {seg("scope", [["top", "Top leagues"], ["all", "All leagues"]])}
        <p class="kb-hint" style={{ margin: "6px 0 0" }}>Top = Europe's big five, UEFA, MLS, NBA and EuroLeague, plus anything you follow.</p>
      </section>
      <section class="kb-panel">
        <h3>Opening view</h3>
        <div class="kb-setrow">Sport
          <select value={prefs.sport} onChange={(e) => set("sport", (e.target as HTMLSelectElement).value as Prefs["sport"])}>
            {SPORT_IDS.map((s) => <option key={s} value={s}>{SPORTS[s].name}</option>)}
          </select>
        </div>
        <div class="kb-setrow">Tab
          <select value={prefs.startTab} onChange={(e) => set("startTab", (e.target as HTMLSelectElement).value as Prefs["startTab"])}>
            <option value="today">Today</option><option value="live">Live</option><option value="following">★ Following</option>
          </select>
        </div>
      </section>
      <section class="kb-panel">
        <h3>Display</h3>
        {seg("theme", [["dark", "Dark"], ["light", "Light"]])}
        {toggle("spoilerFree", "Spoiler-free mode", "Hide scores until you tap to reveal them.")}
        {toggle("badges", "Club badges", "Off shows coloured initials instead.")}
        <div class="kb-setrow">Time zone
          <select value={prefs.timeZone} onChange={(e) => set("timeZone", (e.target as HTMLSelectElement).value)}>
            <option value="">Browser default</option>
            {ZONES.map((z) => <option key={z} value={z}>{z.replace(/_/g, " ")}</option>)}
          </select>
        </div>
        <div class="kb-setrow">Clock
          <select value={prefs.clock} onChange={(e) => set("clock", (e.target as HTMLSelectElement).value as Prefs["clock"])}>
            <option value="auto">Automatic</option><option value="24">24-hour</option><option value="12">12-hour</option>
          </select>
        </div>
      </section>
      <section class="kb-panel">
        <h3>Alerts and toolbar</h3>
        <p class="kb-hint" style={{ margin: "0 0 4px" }}>Turn alerts on in the ★ tab. They cover the teams you follow.</p>
        {toggle("notifyGoals", "Goals", "Football: every goal for or against your team.")}
        {toggle("notifyFinal", "Final scores", "When your team's match ends.")}
        {toggle("badge", "Score on the toolbar icon", "Your team's live score, or how many of your games are live.")}
      </section>
      <p class="kb-hint" style={{ textAlign: "center" }}>Data from API-Sports · Kickboard by Quartier Labs</p>
    </div>
  );
}
