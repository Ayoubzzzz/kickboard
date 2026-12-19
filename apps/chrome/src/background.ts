import { sportsOf, type Follow, type Match } from "@kickboard/core";
import { badgeFor, diffAlerts, pollMinutes, type Snapshot } from "./notify";
import { FOLLOWS_KEY, PREFS_KEY, SEEN_KEY, alertsOn, loadFollows, loadPrefs } from "./storage";
import { ACCOUNT_ALARM, SESSION_KEY, accountActions, makeClient, scheduleAccountAlarm, type AccountMessage } from "./account";

/**
 * Background work, reading the same cached public lists the popup shows and sending nothing about the user:
 * - goal and final-score notifications for followed teams (if alerts are on);
 * - the toolbar badge with a followed team's live score or the live count in followed leagues.
 * Polls every minute while a followed match is live or close to kick-off, else every 5 minutes.
 * Also runs Kickboard Live sign-in and checkout (see account.ts). Subscribers' requests carry their session,
 * so their alerts and badge use the real-time feed too.
 */
const client = makeClient(import.meta.env.VITE_API_URL ?? "http://localhost:8787");
const account = accountActions(client);
const ALARM = "kb-check";

async function schedule(minutes: number) {
  const a = await chrome.alarms.get(ALARM);
  if (!a || a.periodInMinutes !== minutes) await chrome.alarms.create(ALARM, { periodInMinutes: minutes, delayInMinutes: minutes });
}

chrome.runtime.onInstalled.addListener(() => { schedule(5); check().catch(() => {}); scheduleAccountAlarm().catch(() => {}); });
chrome.runtime.onStartup.addListener(() => { schedule(5); check().catch(() => {}); scheduleAccountAlarm().catch(() => {}); });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === ALARM) check().catch((e) => console.warn("check failed", e));
  if (a.name === ACCOUNT_ALARM) account.tick().catch(() => {});
});
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === "check-now") check().catch(() => {});
  if ((msg as AccountMessage)?.type === "kb-account") {
    account.run(msg as AccountMessage).then(reply);
    return true; // reply comes later
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  // Signing in or out changes which feed the alerts use.
  if (area === "local" && changes[SESSION_KEY]) check().catch(() => {});
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && (changes[FOLLOWS_KEY] || changes[PREFS_KEY])) check().catch(() => {});
});

async function matchesFor(follows: Follow[]): Promise<Match[]> {
  const r = await Promise.allSettled(sportsOf(follows).map((s) => client.window(s)));
  return r.flatMap((x) => (x.status === "fulfilled" ? x.value.matches : []));
}

async function check() {
  const [follows, prefs] = await Promise.all([loadFollows(), loadPrefs()]);
  if (!follows.length) { await setBadge(null); await schedule(5); return; }
  const matches = await matchesFor(follows);
  await setBadge(prefs.badge ? badgeFor(matches, follows) : null);
  await schedule(pollMinutes(matches, follows));

  // Always keep the snapshot current, so turning alerts on later doesn't announce old goals.
  const prev = ((await chrome.storage.local.get(SEEN_KEY))[SEEN_KEY] as Snapshot | undefined) ?? {};
  const { notes, next } = diffAlerts(matches, follows, prev, prefs);
  await chrome.storage.local.set({ [SEEN_KEY]: next });
  if (!notes.length || !(await alertsOn())) return;
  for (const n of notes) {
    chrome.notifications.create(n.id, { type: "basic", iconUrl: chrome.runtime.getURL("icon128.png"), title: n.title, message: n.message, contextMessage: n.context, priority: 1 });
  }
}

async function setBadge(b: { text: string; title: string } | null) {
  await chrome.action.setBadgeText({ text: b?.text ?? "" });
  await chrome.action.setTitle({ title: b ? `Kickboard · ${b.title}` : "Kickboard" });
  if (b) await chrome.action.setBadgeBackgroundColor({ color: "#ff3b5c" });
}

// chrome.notifications only exists once the optional permission is granted. Clicking opens the side panel's view.
chrome.notifications?.onClicked.addListener(async (id) => {
  chrome.notifications.clear(id);
  const win = await chrome.windows.getLastFocused();
  if (win.id !== undefined) chrome.sidePanel.open({ windowId: win.id }).catch(() => {});
});
