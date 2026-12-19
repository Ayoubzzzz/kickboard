import { AccountsCore, LINK_MINUTES, MemoryKV, isPro, type AccountsApi, type User } from "./accounts";
import { AuthError, normalizeEmail, signSession, verifyGoogleIdToken, verifySession } from "./auth";
import { emailReady, sendSignInEmail, type EmailEnv } from "./email";
import { createCheckout, createPortal, getSubscription, readEvent, stripeReady, toUpdate, verifyWebhook, type StripeEnv, type StripeEvent } from "./stripe";
import { esc, layout } from "./pages";

/**
 * Sign-in and billing routes for the paid tier ("Kickboard Live": real-time scores for $2/month).
 *
 *   GET  /v1/account/config     which sign-in options and billing are set up
 *   POST /v1/auth/google        { idToken, nonce }  -> { token, account }
 *   POST /v1/auth/email         { email, rid }      -> emails a sign-in link
 *   POST /v1/auth/email/poll    { rid }             -> { state, token?, account? }
 *   GET  /v1/me                 (Bearer token)      -> account
 *   POST /v1/billing/checkout   (Bearer token)      -> { url } of Stripe Checkout
 *   POST /v1/billing/portal     (Bearer token)      -> { url } of Stripe's Customer Portal
 *   POST /stripe/webhook        Stripe events: grant and revoke access
 *   GET|POST /auth/verify       the emailed link (GET shows a button, POST signs in, so mail scanners can't use the link)
 *   GET  /billing/done|cancelled|return   pages Stripe sends people back to
 */

export interface AccountEnv extends StripeEnv, EmailEnv {
  /** Signs session tokens. Without it, sign-in is switched off. */
  SESSION_SECRET?: string;
  /** OAuth client ID (Web application) used by the extension's "Sign in with Google". */
  GOOGLE_CLIENT_ID?: string;
  /** Public address of this Worker, for links in emails and Stripe return pages. Defaults to the request's origin. */
  PUBLIC_URL?: string;
  ACCOUNTS?: DurableObjectNamespace;
  /** "1" in local development only: with no email sender, write sign-in links to the log instead. */
  DEV_EMAIL_LOG?: string;
}

const emailOn = (env: AccountEnv) => emailReady(env) || env.DEV_EMAIL_LOG === "1";

export type Tier = "free" | "realtime";

/** Fallback when no Durable Object is bound (tests, plain local dev). */
let localAccounts = new AccountsCore(new MemoryKV());
export function resetLocalAccounts(now?: () => number) {
  localAccounts = new AccountsCore(new MemoryKV(), now);
  entitlement.clear();
}

export function accounts(env: AccountEnv): AccountsApi {
  if (!env.ACCOUNTS) return localAccounts;
  return env.ACCOUNTS.get(env.ACCOUNTS.idFromName("global")) as unknown as AccountsApi;
}

/** Public view of an account, for the extension. */
export function accountView(u: User) {
  return {
    email: u.email,
    pro: isPro(u),
    status: u.status ?? null,
    renewsAt: u.periodEnd ? new Date(u.periodEnd).toISOString() : null,
    cancelAtPeriodEnd: !!u.cancelAtPeriodEnd,
    canManage: !!u.customerId,
  };
}
export type AccountView = ReturnType<typeof accountView>;

const bearer = (req: Request) => /^Bearer (.+)$/.exec(req.headers.get("Authorization") ?? "")?.[1] ?? null;

/** Subscription checks are remembered per Worker instance for a minute, so data requests rarely wait on the Accounts object. */
const entitlement = new Map<string, { pro: boolean; at: number }>();
const ENTITLEMENT_MS = 60_000;

/** "realtime" for a signed-in subscriber, else "free". Never throws: a problem here just means free data. */
export async function tierFor(req: Request, env: AccountEnv, now = Date.now()): Promise<Tier> {
  const token = bearer(req);
  if (!token || !env.SESSION_SECRET) return "free";
  const s = await verifySession(env.SESSION_SECRET, token, now);
  if (!s) return "free";
  const hit = entitlement.get(s.email);
  if (hit && now - hit.at < ENTITLEMENT_MS) return hit.pro ? "realtime" : "free";
  try {
    const pro = isPro(await accounts(env).user(s.email));
    if (entitlement.size > 5000) entitlement.clear();
    entitlement.set(s.email, { pro, at: now });
    return pro ? "realtime" : "free";
  } catch (e) {
    console.error("entitlement check failed", String(e));
    return "free";
  }
}

type Json = (body: unknown, status?: number) => Response;

async function body<T>(req: Request): Promise<Partial<T>> {
  if (Number(req.headers.get("Content-Length") ?? 0) > 16_384) return {};
  return ((await req.json().catch(() => ({}))) ?? {}) as Partial<T>;
}

const origin = (url: URL, env: AccountEnv) => (env.PUBLIC_URL ?? url.origin).replace(/\/$/, "");

function page(title: string, html: string, status = 200): Response {
  return new Response(layout(title, html), { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}

const BTN = "background:#1fbf68;color:#fff;border:0;border-radius:10px;padding:12px 22px;font:600 16px system-ui,sans-serif;cursor:pointer";

/** Handles account routes; returns null for any other path. */
export async function handleAccount(req: Request, env: AccountEnv, json: Json, fetcher: typeof fetch = (...a) => fetch(...a)): Promise<Response | null> {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;

  if (path === "/v1/account/config" && method === "GET") {
    const on = !!env.SESSION_SECRET;
    return json({
      signIn: on,
      google: on && env.GOOGLE_CLIENT_ID ? env.GOOGLE_CLIENT_ID : null,
      email: on && emailOn(env),
      billing: on && stripeReady(env),
      price: "$2/month",
    });
  }

  if (path === "/stripe/webhook" && method === "POST") return webhook(req, env, fetcher);
  if (path === "/auth/verify") return verifyLink(req, env, url);
  if (path === "/billing/done") return page("You're subscribed", `<h1>You're on Kickboard Live</h1><p>Thanks for subscribing. Open Kickboard: live scores now update every 15 seconds. It can take a few seconds to switch over.</p><p class="muted">You can close this tab.</p>`);
  if (path === "/billing/cancelled") return page("Checkout cancelled", `<h1>No charge made</h1><p>Checkout was cancelled. You can upgrade any time from Kickboard's settings (⚙).</p><p class="muted">You can close this tab.</p>`);
  if (path === "/billing/return") return page("Subscription", `<h1>All set</h1><p>Any changes to your subscription show in Kickboard within a minute.</p><p class="muted">You can close this tab.</p>`);

  if (!path.startsWith("/v1/auth/") && path !== "/v1/me" && !path.startsWith("/v1/billing/")) return null;
  if (!env.SESSION_SECRET) return json({ error: "unavailable", detail: "Sign-in isn't available yet." }, 503);
  const secret = env.SESSION_SECRET;
  const signedIn = async (email: string) => {
    const u = await accounts(env).ensureUser(email);
    return json({ token: await signSession(secret, email), account: accountView(u) });
  };

  if (path === "/v1/auth/google" && method === "POST") {
    if (!env.GOOGLE_CLIENT_ID) return json({ error: "unavailable", detail: "Sign in with Google isn't set up yet." }, 503);
    const b = await body<{ idToken: string; nonce: string }>(req);
    if (typeof b.idToken !== "string" || typeof b.nonce !== "string" || b.nonce.length < 16) return json({ error: "bad request", detail: "Sign-in failed. Try again." }, 400);
    try {
      const email = await verifyGoogleIdToken(b.idToken, { clientId: env.GOOGLE_CLIENT_ID, nonce: b.nonce, fetcher });
      return signedIn(email);
    } catch (e) {
      if (e instanceof AuthError) return json({ error: "unauthorized", detail: "Google sign-in couldn't be confirmed. Try again." }, 401);
      throw e;
    }
  }

  if (path === "/v1/auth/email" && method === "POST") {
    const b = await body<{ email: string; rid: string }>(req);
    const email = normalizeEmail(b.email);
    if (!email) return json({ error: "bad request", detail: "Enter a valid email address." }, 400);
    if (!emailOn(env)) return json({ error: "unavailable", detail: "Email sign-in isn't set up yet." }, 503);
    const r = await accounts(env).startEmailLogin(email, String(b.rid ?? ""), req.headers.get("CF-Connecting-IP") ?? undefined);
    if (!r.ok) {
      return r.error === "rate_limited"
        ? json({ error: "rate limited", detail: "Too many sign-in emails. Wait a while and try again." }, 429)
        : json({ error: "bad request", detail: "Sign-in failed. Try again." }, 400);
    }
    await sendSignInEmail(env, email, `${origin(url, env)}/auth/verify?t=${r.token}`, LINK_MINUTES, fetcher);
    return json({ sent: true, minutes: LINK_MINUTES });
  }

  if (path === "/v1/auth/email/poll" && method === "POST") {
    const b = await body<{ rid: string }>(req);
    const r = await accounts(env).pollEmailLogin(String(b.rid ?? ""));
    if (r.state !== "done") return json({ state: r.state });
    const u = await accounts(env).ensureUser(r.email);
    return json({ state: "done", token: await signSession(secret, r.email), account: accountView(u) });
  }

  // Everything below needs a signed-in user.
  const s = await verifySession(secret, bearer(req));
  if (!s) return json({ error: "unauthorized", detail: "Your sign-in has expired. Sign in again." }, 401);
  const user = await accounts(env).ensureUser(s.email);

  if (path === "/v1/me" && method === "GET") {
    entitlement.set(s.email, { pro: isPro(user), at: Date.now() });
    return json({ account: accountView(user) });
  }

  if (path === "/v1/billing/checkout" && method === "POST") {
    if (!stripeReady(env)) return json({ error: "unavailable", detail: "Subscriptions aren't open yet." }, 503);
    if (isPro(user)) return json({ error: "conflict", detail: "You already have Kickboard Live." }, 409);
    return json({ url: await createCheckout(env, { email: s.email, customerId: user.customerId, origin: origin(url, env) }, fetcher) });
  }

  if (path === "/v1/billing/portal" && method === "POST") {
    if (!stripeReady(env)) return json({ error: "unavailable", detail: "Subscriptions aren't open yet." }, 503);
    if (!user.customerId) return json({ error: "not found", detail: "No subscription on this account." }, 404);
    return json({ url: await createPortal(env, { customerId: user.customerId, origin: origin(url, env) }, fetcher) });
  }

  return json({ error: "not found" }, 404);
}

async function webhook(req: Request, env: AccountEnv, fetcher: typeof fetch): Promise<Response> {
  if (!env.STRIPE_WEBHOOK_SECRET) return new Response("not configured", { status: 503 });
  const raw = await req.text();
  if (!(await verifyWebhook(env.STRIPE_WEBHOOK_SECRET, req.headers.get("Stripe-Signature"), raw))) return new Response("bad signature", { status: 400 });
  const event = JSON.parse(raw) as StripeEvent;
  const a = readEvent(event);
  const acc = accounts(env);
  if (a.kind === "checkout") {
    await acc.linkCustomer(a.email, a.customerId);
    // The subscription events may have arrived first; read the subscription now so access starts right away.
    if (a.subscriptionId && env.STRIPE_SECRET_KEY) await acc.applySubscription(toUpdate(await getSubscription(env, a.subscriptionId, fetcher)));
    entitlement.delete(a.email);
  } else if (a.kind === "subscription") {
    const email = await acc.applySubscription(a.update);
    if (email) entitlement.delete(email);
    else console.warn("subscription for unknown customer", a.update.customerId, event.id);
  }
  return new Response("ok");
}

async function verifyLink(req: Request, env: AccountEnv, url: URL): Promise<Response> {
  const token = url.searchParams.get("t") ?? "";
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token) || !env.SESSION_SECRET) {
    return page("Sign-in link", `<h1>This link doesn't work</h1><p>Ask for a new sign-in email from Kickboard.</p>`, 400);
  }
  if (req.method === "GET") {
    // A button, not an automatic sign-in: email security scanners open links, but don't press buttons.
    return page("Sign in to Kickboard", `<h1>Sign in to Kickboard</h1><p>Confirm to finish signing in on the browser where you asked for this email.</p>
<form method="post" action="/auth/verify?t=${esc(token)}"><button type="submit" style="${BTN}">Sign in</button></form>`);
  }
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  const email = await accounts(env).confirmEmailLogin(token);
  if (!email) return page("Sign-in link", `<h1>This link has expired</h1><p>Sign-in links work once, for ${LINK_MINUTES} minutes. Ask for a new one from Kickboard.</p>`, 410);
  return page("Signed in", `<h1>You're signed in</h1><p>Signed in as <strong>${esc(email)}</strong>. Go back to Kickboard: it updates by itself in a few seconds.</p><p class="muted">You can close this tab.</p>`);
}
