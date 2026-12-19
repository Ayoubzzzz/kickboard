import { render } from "preact";
import { App, type AccountControl, type AccountState, type AlertsControl, type AppProps, type FollowStore, type PrefsStore } from "@kickboard/ui";
import { parseFollows, parsePrefs, type AccountConfig } from "@kickboard/core";
import { ALERTS_KEY, FOLLOWS_KEY, PREFS_KEY, alertsOn, loadFollows, loadPrefs } from "./storage";
import { PENDING_KEY, SESSION_KEY, loadPending, loadSession, makeClient, type AccountAction, type AccountMessage, type AccountReply } from "./account";

// Set VITE_API_URL at build time to your deployed Worker (npm run set-api-url -- https://...).
export const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:8787";
const client = makeClient(API_URL);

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

/** Kickboard Live: state comes from chrome.storage.local, actions run in the background worker. */
let config: Promise<AccountConfig | null> | null = null;
const loadConfig = () => (config ??= client.accountConfig().catch(() => { config = null; return null; }));
async function accountState(): Promise<AccountState> {
  const [cfg, session, pending] = await Promise.all([loadConfig(), loadSession(), loadPending()]);
  return { config: cfg, account: session?.account ?? null, pendingEmail: pending?.email ?? null };
}
const ask = (action: AccountAction, email?: string) => async () => {
  const r = (await chrome.runtime.sendMessage({ type: "kb-account", action, email } satisfies AccountMessage)) as AccountReply | undefined;
  if (r && !r.ok) throw new Error(r.error);
};
const account: AccountControl = {
  get: accountState,
  onChange(cb) {
    const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "local" && (changes[SESSION_KEY] || changes[PENDING_KEY])) accountState().then(cb).catch(() => {});
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  },
  signInGoogle: ask("google"),
  signInEmail: (email) => ask("email", email)(),
  pollEmail: ask("poll"),
  cancelEmail: ask("cancel"),
  signOut: ask("signOut"),
  upgrade: ask("upgrade"),
  manage: ask("manage"),
  refresh: ask("refresh"),
};

export function mount(variant: AppProps["variant"], headerExtra?: preact.ComponentChildren) {
  render(
    <App client={client} variant={variant} followStore={followStore} prefsStore={prefsStore} alerts={alerts} account={account} headerExtra={headerExtra} onOpenLink={(url) => chrome.tabs.create({ url })} />,
    document.getElementById("root")!,
  );
}
