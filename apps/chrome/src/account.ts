import { ApiError, KickboardClient, type AccountInfo, type SignedIn } from "@kickboard/core";

/**
 * Kickboard Live sign-in and subscription, on the extension side.
 * The session token lives in chrome.storage.local (this browser only) and is sent with every API request,
 * which is how the API knows to serve the real-time feed. The actions run in the background worker:
 * the popup closes as soon as a Google sign-in window or a checkout tab opens.
 */

export const SESSION_KEY = "kb.session";
export const PENDING_KEY = "kb.pendingLogin";
/** After opening checkout or the portal: re-read the subscription every 30 s until this time. */
export const AWAIT_KEY = "kb.awaitAccount";
export const ACCOUNT_ALARM = "kb-account";

export interface StoredSession { token: string; account: AccountInfo; checkedAt: number }
export interface PendingLogin { rid: string; email: string; exp: number }

export type AccountAction = "google" | "email" | "poll" | "cancel" | "signOut" | "upgrade" | "manage" | "refresh";
export interface AccountMessage { type: "kb-account"; action: AccountAction; email?: string }
export type AccountReply = { ok: true } | { ok: false; error: string };

export async function loadSession(): Promise<StoredSession | null> {
  return ((await chrome.storage.local.get(SESSION_KEY))[SESSION_KEY] as StoredSession | undefined) ?? null;
}
export async function loadPending(): Promise<PendingLogin | null> {
  const p = (await chrome.storage.local.get(PENDING_KEY))[PENDING_KEY] as PendingLogin | undefined;
  return p && p.exp > Date.now() ? p : null;
}

export const getToken = async () => (await loadSession())?.token ?? null;

export function makeClient(apiUrl: string) {
  return new KickboardClient(apiUrl, getToken);
}

const randomId = (bytes = 24) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function save(s: SignedIn) {
  await chrome.storage.local.set({ [SESSION_KEY]: { token: s.token, account: s.account, checkedAt: Date.now() } satisfies StoredSession });
  await chrome.storage.local.remove(PENDING_KEY);
}

/** Every 30 s while waiting for an email link or a checkout; hourly otherwise (keeps the shown status current). */
export async function scheduleAccountAlarm() {
  const pending = await loadPending();
  const until = ((await chrome.storage.local.get(AWAIT_KEY))[AWAIT_KEY] as number | undefined) ?? 0;
  const fast = !!pending || until > Date.now();
  const session = await loadSession();
  if (!fast && !session) { await chrome.alarms.clear(ACCOUNT_ALARM); return; }
  const minutes = fast ? 0.5 : 60;
  const a = await chrome.alarms.get(ACCOUNT_ALARM);
  if (!a || a.periodInMinutes !== minutes) await chrome.alarms.create(ACCOUNT_ALARM, { periodInMinutes: minutes, delayInMinutes: minutes });
}

/** The work behind each account button. Runs in the background worker. */
export function accountActions(client: KickboardClient) {
  async function refresh() {
    const s = await loadSession();
    if (!s) return;
    try {
      const { account } = await client.me();
      await chrome.storage.local.set({ [SESSION_KEY]: { ...s, account, checkedAt: Date.now() } satisfies StoredSession });
      const until = ((await chrome.storage.local.get(AWAIT_KEY))[AWAIT_KEY] as number | undefined) ?? 0;
      // Stop the fast checks once a new subscription shows up.
      if (until && account.pro && !s.account.pro) await chrome.storage.local.remove(AWAIT_KEY);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) await chrome.storage.local.remove(SESSION_KEY);
      else throw e;
    }
  }

  const actions: Record<AccountAction, (email?: string) => Promise<void>> = {
    /** Sign in with Google: OpenID Connect in a Google window; the API checks the ID token. */
    async google() {
      const config = await client.accountConfig();
      if (!config.google) throw new Error("Sign in with Google isn't available yet.");
      const nonce = randomId();
      const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      auth.search = new URLSearchParams({
        client_id: config.google,
        response_type: "id_token",
        redirect_uri: chrome.identity.getRedirectURL(),
        scope: "openid email",
        nonce,
        prompt: "select_account",
      }).toString();
      let back: string | undefined;
      try {
        back = await chrome.identity.launchWebAuthFlow({ url: auth.toString(), interactive: true });
      } catch {
        throw new Error("Google sign-in was closed before it finished.");
      }
      const idToken = new URLSearchParams(new URL(back ?? "about:blank").hash.slice(1)).get("id_token");
      if (!idToken) throw new Error("Google sign-in didn't finish. Try again.");
      await save(await client.signInGoogle(idToken, nonce));
    },

    /** Email link: the API emails a link; we poll with a random id until it's opened. */
    async email(email) {
      if (!email) throw new Error("Enter your email address.");
      const rid = randomId();
      const r = await client.emailLink(email, rid);
      await chrome.storage.local.set({ [PENDING_KEY]: { rid, email: email.trim().toLowerCase(), exp: Date.now() + r.minutes * 60_000 } satisfies PendingLogin });
      await scheduleAccountAlarm();
    },

    async poll() {
      const p = await loadPending();
      if (!p) { await chrome.storage.local.remove(PENDING_KEY); return; }
      const r = await client.pollEmail(p.rid);
      if (r.state === "done") await save(r);
      else if (r.state === "expired") await chrome.storage.local.remove(PENDING_KEY);
    },

    async cancel() {
      await chrome.storage.local.remove(PENDING_KEY);
    },

    async signOut() {
      await chrome.storage.local.remove([SESSION_KEY, PENDING_KEY, AWAIT_KEY]);
    },

    /** Stripe Checkout in a new tab. The webhook turns real-time on; we re-check every 30 s for 20 minutes. */
    async upgrade() {
      if (!(await loadSession())) throw new Error("Sign in first.");
      const { url } = await client.checkout();
      await chrome.storage.local.set({ [AWAIT_KEY]: Date.now() + 20 * 60_000 });
      await chrome.tabs.create({ url });
    },

    async manage() {
      const { url } = await client.portal();
      await chrome.storage.local.set({ [AWAIT_KEY]: Date.now() + 10 * 60_000 });
      await chrome.tabs.create({ url });
    },

    refresh,
  };

  return {
    async run(msg: AccountMessage): Promise<AccountReply> {
      try {
        await actions[msg.action](msg.email);
        return { ok: true };
      } catch (e) {
        return { ok: false, error: String((e as Error)?.message ?? e) };
      } finally {
        await scheduleAccountAlarm().catch(() => {});
      }
    },
    /** Alarm tick: poll a pending email sign-in, then refresh the subscription. */
    async tick() {
      if (await loadPending()) await actions.poll().catch(() => {});
      const until = ((await chrome.storage.local.get(AWAIT_KEY))[AWAIT_KEY] as number | undefined) ?? 0;
      if (until && until < Date.now()) await chrome.storage.local.remove(AWAIT_KEY);
      await refresh().catch(() => {});
      await scheduleAccountAlarm();
    },
  };
}
