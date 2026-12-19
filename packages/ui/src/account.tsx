import { useEffect, useState } from "preact/hooks";
import type { AccountConfig, AccountInfo } from "@kickboard/core";

/** Everything the UI knows about sign-in and the subscription. */
export interface AccountState {
  /** null until loaded, or if the API can't be reached. */
  config: AccountConfig | null;
  account: AccountInfo | null;
  /** Email sign-in waiting for the link to be opened. */
  pendingEmail: string | null;
}

/**
 * Sign-in and billing, implemented by the extension (the work runs in the background worker, because the popup
 * closes as soon as a Google window or a new tab opens). Actions reject with a message safe to show.
 */
export interface AccountControl {
  get(): Promise<AccountState>;
  onChange(cb: (s: AccountState) => void): () => void;
  signInGoogle(): Promise<void>;
  signInEmail(email: string): Promise<void>;
  /** Asks once whether the emailed link was opened (the UI calls it every few seconds while open). */
  pollEmail(): Promise<void>;
  cancelEmail(): Promise<void>;
  signOut(): Promise<void>;
  upgrade(): Promise<void>;
  manage(): Promise<void>;
  /** Re-reads the subscription from the API. */
  refresh(): Promise<void>;
}

const EMPTY: AccountState = { config: null, account: null, pendingEmail: null };

export function useAccount(control?: AccountControl): AccountState {
  const [s, set] = useState<AccountState>(EMPTY);
  useEffect(() => {
    if (!control) return;
    let alive = true;
    control.get().then((v) => alive && set(v)).catch(() => {});
    const off = control.onChange((v) => alive && set(v));
    return () => { alive = false; off(); };
  }, [control]);
  return s;
}

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

function GoogleMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

/** ⚙ Settings → Kickboard Live: sign in (Google or email link), subscribe, manage. */
export function AccountPanel({ control, state }: { control: AccountControl; state: AccountState }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const { config, account, pendingEmail } = state;

  // While waiting for the email link, ask every 3 seconds (the background worker also checks every 30 s).
  useEffect(() => {
    if (!pendingEmail) return;
    const t = setInterval(() => control.pollEmail().catch(() => {}), 3000);
    return () => clearInterval(t);
  }, [pendingEmail, control]);

  const run = (name: string, fn: () => Promise<void>) => async () => {
    setBusy(name); setError("");
    try { await fn(); } catch (e) { setError(String((e as Error)?.message ?? e)); } finally { setBusy(null); }
  };

  const price = config?.price ?? "$2/month";
  let body: preact.ComponentChildren;
  if (!config) {
    body = <p class="kb-hint">Loading…</p>;
  } else if (!config.signIn) {
    body = <p class="kb-hint">Real-time live scores for {price} are coming soon.</p>;
  } else if (account?.pro) {
    const renew = account.renewsAt ? fmtDate(account.renewsAt) : null;
    body = <>
      <p class="kb-live-on">⚡ Real-time scores are on</p>
      <p class="kb-hint">
        {account.status === "past_due" ? "Your last payment didn't go through. Update your card to keep real-time scores." :
         account.cancelAtPeriodEnd && renew ? `Cancelled. Real-time scores stay on until ${renew}.` :
         renew ? `Renews ${renew} · ${price}` : price}
      </p>
      <p class="kb-muted">Signed in as {account.email}</p>
      <div class="kb-acct-btns">
        {account.canManage && <button class="kb-btn" disabled={!!busy} onClick={run("manage", control.manage)}>{busy === "manage" ? "Opening…" : "Manage subscription"}</button>}
        <button class="kb-link" disabled={!!busy} onClick={run("out", control.signOut)}>Sign out</button>
      </div>
    </>;
  } else if (account) {
    body = <>
      <p class="kb-hint">Live scores update every 15 seconds instead of every 15 minutes, for everything you open and your goal alerts.</p>
      <p class="kb-muted">Signed in as {account.email}</p>
      <div class="kb-acct-btns">
        {config.billing
          ? <button class="kb-btn kb-btn--primary" disabled={!!busy} onClick={run("upgrade", control.upgrade)}>{busy === "upgrade" ? "Opening checkout…" : `Get real-time scores · ${price}`}</button>
          : <span class="kb-hint">Subscriptions open soon.</span>}
        <button class="kb-link" disabled={!!busy} onClick={run("out", control.signOut)}>Sign out</button>
      </div>
      {account.status === "canceled" && <p class="kb-muted">Your subscription has ended. Subscribe again any time.</p>}
    </>;
  } else if (pendingEmail) {
    body = <>
      <p class="kb-hint">We sent a sign-in link to <b>{pendingEmail}</b>. Open it on any device and press Sign in. Kickboard signs you in by itself.</p>
      <button class="kb-link" onClick={run("cancel", control.cancelEmail)}>Use a different email</button>
    </>;
  } else {
    body = <>
      <p class="kb-hint">Live scores every 15 seconds instead of every 15 minutes, for {price}. Sign in to subscribe, or to turn on a subscription you already have.</p>
      {config.google && (
        <button class="kb-btn kb-btn--google" disabled={!!busy} onClick={run("google", control.signInGoogle)}>
          <GoogleMark />{busy === "google" ? "Signing in…" : "Sign in with Google"}
        </button>
      )}
      {config.google && config.email && <div class="kb-or"><span>or</span></div>}
      {config.email && (
        <form class="kb-email" onSubmit={(e) => { e.preventDefault(); if (email.trim()) run("email", () => control.signInEmail(email.trim()))(); }}>
          <input type="email" required value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} placeholder="you@example.com" aria-label="Email address" autoComplete="email" />
          <button class="kb-btn" type="submit" disabled={!!busy}>{busy === "email" ? "Sending…" : "Email me a link"}</button>
        </form>
      )}
    </>;
  }

  return (
    <section class="kb-panel kb-acct">
      <h3>⚡ Kickboard Live</h3>
      {body}
      {error && <p class="kb-err" role="alert">{error}</p>}
    </section>
  );
}
