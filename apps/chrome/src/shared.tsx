import { render } from "preact";
import { App, type AlertsControl, type AppProps, type FollowStore, type PrefsStore } from "@kickboard/ui";
import { KickboardClient, parseFollows, parsePrefs } from "@kickboard/core";
import { ALERTS_KEY, FOLLOWS_KEY, PREFS_KEY, alertsOn, loadFollows, loadPrefs } from "./storage";

// Set VITE_API_URL at build time to your deployed Worker (npm run set-api-url -- https://...).
export const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:8787";
const client = new KickboardClient(API_URL);

function watch<T>(key: string, parse: (v: unknown) => T) {
  return (cb: (v: T) => void) => {
    const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "sync" && changes[key]) cb(parse(changes[key].newValue));
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  };
}

const followStore: FollowStore = { load: loadFollows, save: (l) => chrome.storage.sync.set({ [FOLLOWS_KEY]: l }), onChange: watch(FOLLOWS_KEY, parseFollows) };
const prefsStore: PrefsStore = { load: loadPrefs, save: (p) => chrome.storage.sync.set({ [PREFS_KEY]: p }), onChange: watch(PREFS_KEY, parsePrefs) };

/** "notifications" is optional: asked for only when the user turns alerts on, so installing shows no warning. */
const alerts: AlertsControl = {
  get: alertsOn,
  async set(on) {
    if (on && !(await chrome.permissions.request({ permissions: ["notifications"] }))) return false;
    await chrome.storage.sync.set({ [ALERTS_KEY]: on });
    chrome.runtime.sendMessage({ type: "check-now" }).catch(() => {});
    return on;
  },
};

export function mount(variant: AppProps["variant"], headerExtra?: preact.ComponentChildren) {
  render(
    <App client={client} variant={variant} followStore={followStore} prefsStore={prefsStore} alerts={alerts} headerExtra={headerExtra} onOpenLink={(url) => chrome.tabs.create({ url })} />,
    document.getElementById("root")!,
  );
}
