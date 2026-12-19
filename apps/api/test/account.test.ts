import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { AccountsCore, MemoryKV } from "../src/accounts";
import { resetLocalAccounts } from "../src/account";
import { b64url, hmacHex, resetGoogleKeys, signSession, verifyGoogleIdToken, verifySession } from "../src/auth";
import { readEvent, verifyWebhook } from "../src/stripe";

const SECRET = "test-secret";
const env: Record<string, string> = {
  SESSION_SECRET: SECRET,
  DEV_EMAIL_LOG: "1",
  STRIPE_SECRET_KEY: "sk_test_x",
  STRIPE_PRICE_ID: "price_123",
  STRIPE_WEBHOOK_SECRET: "whsec_test",
  GOOGLE_CLIENT_ID: "client-1.apps.googleusercontent.com",
};

const call = async (path: string, init: RequestInit & { token?: string } = {}, e = env) => {
  const headers = new Headers(init.headers);
  if (init.token) headers.set("Authorization", `Bearer ${init.token}`);
  if (init.body) headers.set("Content-Type", "application/json");
  const res = await worker.fetch(new Request(`https://api.test${path}`, { ...init, headers }), e as any);
  const type = res.headers.get("Content-Type") ?? "";
  return { status: res.status, headers: res.headers, body: type.includes("json") ? ((await res.json()) as any) : await res.text() };
};
const post = (path: string, body: unknown, token?: string, e = env) => call(path, { method: "POST", body: JSON.stringify(body), token }, e);

async function stripeEvent(type: string, object: Record<string, unknown>, secret = env.STRIPE_WEBHOOK_SECRET) {
  const raw = JSON.stringify({ id: `evt_${Math.random()}`, type, data: { object } });
  const t = Math.floor(Date.now() / 1000);
  const sig = await hmacHex(secret, `${t}.${raw}`);
  const res = await worker.fetch(new Request("https://api.test/stripe/webhook", { method: "POST", body: raw, headers: { "Stripe-Signature": `t=${t},v1=${sig}` } }), env as any);
  return res.status;
}

const RID = "r".repeat(32);

/** Signs in through the emailed link and returns the session token. */
async function emailSignIn(email: string, rid = RID) {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const sent = await post("/v1/auth/email", { email, rid });
  expect(sent.status).toBe(200);
  const link = String(log.mock.calls.at(-1)?.[0]).match(/https:\/\/\S+/)![0];
  log.mockRestore();
  expect((await post("/v1/auth/email/poll", { rid })).body.state).toBe("pending");
  const page = await call(new URL(link).pathname + new URL(link).search);
  expect(page.body).toMatch(/<form method="post"/); // opening the link alone doesn't sign in
  expect((await post("/v1/auth/email/poll", { rid })).body.state).toBe("pending");
  const done = await call(new URL(link).pathname + new URL(link).search, { method: "POST" });
  expect(done.body).toMatch(/signed in/);
  const r = await post("/v1/auth/email/poll", { rid });
  expect(r.body.state).toBe("done");
  return r.body.token as string;
}

beforeEach(() => resetLocalAccounts());
afterEach(() => vi.unstubAllGlobals());

describe("sessions", () => {
  it("round-trips and rejects tampering, other secrets and expiry", async () => {
    const t = await signSession(SECRET, "a@b.co", 1_000_000);
    expect((await verifySession(SECRET, t, 1_000_000))?.email).toBe("a@b.co");
    expect(await verifySession("other", t, 1_000_000)).toBeNull();
    const [body, sig] = t.split(".");
    const forged = b64url(new TextEncoder().encode(JSON.stringify({ email: "x@y.co", iat: 1, exp: 9e9 })));
    expect(await verifySession(SECRET, `${forged}.${sig}`, 1_000_000)).toBeNull();
    expect(await verifySession(SECRET, `${body}.${sig}x`, 1_000_000)).toBeNull();
    expect(await verifySession(SECRET, t, 1_000_000 + 181 * 86400_000)).toBeNull();
  });
});

describe("email sign-in", () => {
  it("signs in with a confirmed link, once", async () => {
    const token = await emailSignIn("Fan@Example.com ");
    const me = await call("/v1/me", { token });
    expect(me.body.account).toMatchObject({ email: "fan@example.com", pro: false });
    expect((await post("/v1/auth/email/poll", { rid: RID })).body.state).toBe("expired");
  });

  it("rejects bad addresses and rate-limits sign-in emails", async () => {
    expect((await post("/v1/auth/email", { email: "nope", rid: RID })).status).toBe(400);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    for (let i = 0; i < 5; i++) expect((await post("/v1/auth/email", { email: "a@b.co", rid: RID + i })).status).toBe(200);
    expect((await post("/v1/auth/email", { email: "a@b.co", rid: RID + "x" })).status).toBe(429);
    log.mockRestore();
  });

  it("expires links after 15 minutes", async () => {
    let now = Date.parse("2026-12-19T12:00:00Z");
    const core = new AccountsCore(new MemoryKV(), () => now);
    const r = await core.startEmailLogin("a@b.co", RID);
    if (!r.ok) throw new Error("start failed");
    now += 16 * 60_000;
    expect(await core.confirmEmailLogin(r.token)).toBeNull();
  });

  it("is off without a session secret or an email sender", async () => {
    const { SESSION_SECRET, ...noSecret } = env;
    expect((await post("/v1/auth/email", { email: "a@b.co", rid: RID }, undefined, noSecret)).status).toBe(503);
    const { DEV_EMAIL_LOG, ...noSender } = env;
    expect((await post("/v1/auth/email", { email: "a@b.co", rid: RID }, undefined, noSender)).status).toBe(503);
    const cfg = await call("/v1/account/config", {}, noSender);
    expect(cfg.body).toMatchObject({ signIn: true, email: false, billing: true, google: env.GOOGLE_CLIENT_ID });
  });
});

describe("Sign in with Google", () => {
  const kid = "key-1";
  let keys: CryptoKeyPair;
  let jwk: JsonWebKey;
  const fetcher = (async () => new Response(JSON.stringify({ keys: [{ ...jwk, kid, alg: "RS256", use: "sig" }] }), { headers: { "Cache-Control": "max-age=3600" } })) as typeof fetch;

  beforeEach(async () => {
    resetGoogleKeys();
    keys = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
  });

  async function idToken(claims: Record<string, unknown>, key = keys.privateKey) {
    const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));
    const head = enc({ alg: "RS256", kid, typ: "JWT" });
    const body = enc({ iss: "https://accounts.google.com", aud: env.GOOGLE_CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 3600, email: "Fan@Gmail.com", email_verified: true, nonce: "n".repeat(16), ...claims });
    const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${head}.${body}`));
    return `${head}.${body}.${b64url(sig)}`;
  }
  const check = async (tok: string) => verifyGoogleIdToken(tok, { clientId: env.GOOGLE_CLIENT_ID, nonce: "n".repeat(16), fetcher });

  it("accepts a valid token and returns the email", async () => {
    expect(await check(await idToken({}))).toBe("fan@gmail.com");
  });

  it("rejects wrong audience, issuer, nonce, expired, unverified email and bad signatures", async () => {
    await expect(check(await idToken({ aud: "someone-else" }))).rejects.toThrow(/audience/);
    await expect(check(await idToken({ iss: "evil.com" }))).rejects.toThrow(/issuer/);
    await expect(check(await idToken({ nonce: "other" }))).rejects.toThrow(/nonce/);
    await expect(check(await idToken({ exp: 1000 }))).rejects.toThrow(/expired/);
    await expect(check(await idToken({ email_verified: false }))).rejects.toThrow(/verified/);
    const other = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    await expect(check(await idToken({}, other.privateKey))).rejects.toThrow(/signature/);
  });

  it("signs in through the Worker", async () => {
    vi.stubGlobal("fetch", fetcher);
    const r = await post("/v1/auth/google", { idToken: await idToken({}), nonce: "n".repeat(16) });
    expect(r.status).toBe(200);
    expect(r.body.account.email).toBe("fan@gmail.com");
    expect((await verifySession(SECRET, r.body.token))?.email).toBe("fan@gmail.com");
    expect((await post("/v1/auth/google", { idToken: await idToken({ aud: "x" }), nonce: "n".repeat(16) })).status).toBe(401);
  });
});

describe("billing and the real-time feed", () => {
  const sub = (status: string, over: Record<string, unknown> = {}) => ({
    id: "sub_1", object: "subscription", customer: "cus_1", status, cancel_at_period_end: false,
    items: { data: [{ current_period_end: 1_800_000_000 }] }, metadata: { kickboard_email: "fan@example.com" }, ...over,
  });

  it("opens Stripe Checkout for the signed-in user", async () => {
    const token = await emailSignIn("fan@example.com");
    const seen: { url: string; body: string }[] = [];
    vi.stubGlobal("fetch", (async (url: string, init: RequestInit) => {
      seen.push({ url, body: String(init.body) });
      return Response.json({ url: "https://checkout.stripe.com/c/pay/cs_test_1" });
    }) as typeof fetch);
    const r = await post("/v1/billing/checkout", {}, token);
    expect(r.body.url).toBe("https://checkout.stripe.com/c/pay/cs_test_1");
    const p = new URLSearchParams(seen[0].body);
    expect(seen[0].url).toBe("https://api.stripe.com/v1/checkout/sessions");
    expect(p.get("mode")).toBe("subscription");
    expect(p.get("line_items[0][price]")).toBe("price_123");
    expect(p.get("client_reference_id")).toBe("fan@example.com");
    expect(p.get("subscription_data[metadata][kickboard_email]")).toBe("fan@example.com");
    expect(p.get("success_url")).toBe("https://api.test/billing/done");
    expect((await post("/v1/billing/checkout", {})).status).toBe(401);
  });

  it("grants real-time data on payment and takes it away on cancellation", async () => {
    const token = await emailSignIn("fan@example.com");
    const live = () => call("/v1/live?sport=football", { token });
    expect((await live()).body.tier).toBe("free");

    vi.stubGlobal("fetch", (async () => Response.json(sub("active"))) as typeof fetch);
    expect(await stripeEvent("checkout.session.completed", { mode: "subscription", client_reference_id: "fan@example.com", customer: "cus_1", subscription: "sub_1" })).toBe(200);
    const me = await call("/v1/me", { token });
    expect(me.body.account).toMatchObject({ pro: true, status: "active", canManage: true, renewsAt: new Date(1_800_000_000_000).toISOString() });
    const r = await live();
    expect(r.body.tier).toBe("realtime");
    expect(r.headers.get("Cache-Control")).toMatch(/^private/);
    // Free users on the same URL still get the free copy.
    expect((await call("/v1/live?sport=football")).body.tier).toBe("free");

    expect(await stripeEvent("customer.subscription.deleted", sub("active"))).toBe(200);
    expect((await call("/v1/me", { token })).body.account.pro).toBe(false);
    expect((await live()).body.tier).toBe("free");
  });

  it("applies subscription events that arrive before checkout completes, by metadata", async () => {
    expect(await stripeEvent("customer.subscription.created", sub("active"))).toBe(200);
    const token = await emailSignIn("fan@example.com");
    expect((await call("/v1/me", { token })).body.account.pro).toBe(true);
    expect(await stripeEvent("customer.subscription.updated", sub("past_due"))).toBe(200);
    expect((await call("/v1/me", { token })).body.account.pro).toBe(true); // card retry grace
    expect(await stripeEvent("customer.subscription.updated", sub("unpaid"))).toBe(200);
    expect((await call("/v1/me", { token })).body.account.pro).toBe(false);
  });

  it("refuses unsigned or forged webhooks", async () => {
    expect(await stripeEvent("customer.subscription.created", sub("active"), "whsec_wrong")).toBe(400);
    const raw = "{}";
    expect(await verifyWebhook("s", `t=${Math.floor(Date.now() / 1000) - 3600},v1=${await hmacHex("s", `x.${raw}`)}`, raw)).toBe(false);
  });

  it("reads subscription period ends from old and new Stripe API shapes", () => {
    const a = readEvent({ id: "e", type: "customer.subscription.updated", data: { object: { ...sub("active"), items: undefined, current_period_end: 1_700_000_000 } } });
    expect(a.kind === "subscription" && a.update.periodEnd).toBe(1_700_000_000_000);
  });

  it("answers CORS preflight for sign-in calls", async () => {
    const r = await worker.fetch(new Request("https://api.test/v1/auth/email", { method: "OPTIONS" }), env as any);
    expect(r.headers.get("Access-Control-Allow-Headers")).toMatch(/Authorization/);
    expect(r.headers.get("Access-Control-Allow-Methods")).toMatch(/POST/);
  });
});
