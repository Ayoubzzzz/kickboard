import { parseFollows, parsePrefs, type Follow, type Prefs } from "@kickboard/core";

/** chrome.storage keys. Follows, prefs and the alerts switch sync across the user's browsers. */
export const FOLLOWS_KEY = "kb.follows";
export const PREFS_KEY = "kb.prefs";
export const ALERTS_KEY = "kb.alerts";
/** chrome.storage.local: last seen scores of followed matches, so each goal is announced once. */
export const SEEN_KEY = "kb.seen";

export async function loadFollows(): Promise<Follow[]> {
  return parseFollows((await chrome.storage.sync.get(FOLLOWS_KEY))[FOLLOWS_KEY]);
}

export async function loadPrefs(): Promise<Prefs> {
  return parsePrefs((await chrome.storage.sync.get(PREFS_KEY))[PREFS_KEY]);
}

export async function alertsOn(): Promise<boolean> {
  const r = await chrome.storage.sync.get(ALERTS_KEY);
  if (!r[ALERTS_KEY]) return false;
  // The user can revoke the notifications permission at any time.
  return chrome.permissions.contains({ permissions: ["notifications"] });
}
