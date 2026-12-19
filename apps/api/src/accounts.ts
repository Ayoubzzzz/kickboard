import { DurableObject } from "cloudflare:workers";
import { randomToken, sha256 } from "./auth";

/**
 * Accounts: who has signed in and who pays. Kept in one global SQLite-backed Durable Object ("Accounts"),
 * so it needs no database setup. Stripe is the source of truth for billing; we keep a copy of each
 * subscription's status, updated by Stripe webhooks.
 *
 * Stored keys:
 *   u:<email>     User
 *   cus:<id>      Stripe customer id -> email
 *   ml:<hash>     magic-link token (hashed) -> pending email sign-in
 *   lr:<rid>      email sign-in request started by the extension, which polls it
 *   rl:<key>      rate-limit window for sign-in emails
 */

export interface User {
  email: string;
  createdAt: number;
  customerId?: string;
  subscriptionId?: string;
  /** Stripe subscription status: active, trialing, past_due, canceled, unpaid, incomplete... */
  status?: string;
  /** End of the paid period (ms). */
  periodEnd?: number;
  cancelAtPeriodEnd?: boolean;
}

/** Statuses that get the real-time feed. past_due keeps it while Stripe retries the card. */
export const ENTITLED = ["active", "trialing", "past_due"];
export const isPro = (u: User | null | undefined) => !!u?.status && ENTITLED.includes(u.status);

export interface KV {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<unknown>;
  list<T>(opts: { prefix: string; limit?: number }): Promise<Map<string, T>>;
}

export class MemoryKV implements KV {
  map = new Map<string, unknown>();
  async get<T>(k: string) { return structuredClone(this.map.get(k)) as T | undefined; }
  async put(k: string, v: unknown) { this.map.set(k, structuredClone(v)); }
  async delete(k: string) { return this.map.delete(k); }
  async list<T>({ prefix, limit = Infinity }: { prefix: string; limit?: number }) {
    const out = new Map<string, T>();
    for (const [k, v] of [...this.map].sort(([a], [b]) => a.localeCompare(b))) {
      if (out.size >= limit) break;
      if (k.startsWith(prefix)) out.set(k, structuredClone(v) as T);
    }
    return out;
  }
}

/** A sign-in link is good for 15 minutes; the extension polls for that long. */
export const LINK_MINUTES = 15;
/** Sign-in emails: per address and per IP address, per hour. */
export const EMAILS_PER_HOUR = 5;
export const EMAILS_PER_IP_HOUR = 20;

interface MagicLink { email: string; rid: string; exp: number }
interface LoginRequest { email: string; exp: number; done: boolean }
interface Window { start: number; count: number }

export type StartResult = { ok: true; token: string } | { ok: false; error: "rate_limited" | "bad_request" };
export type PollResult = { state: "pending" } | { state: "expired" } | { state: "done"; email: string };

export interface SubscriptionUpdate {
  customerId: string;
  /** From the subscription's metadata, set at checkout. Used when the customer isn't linked yet. */
  email?: string | null;
  subscriptionId: string;
  status: string;
  periodEnd?: number;
  cancelAtPeriodEnd?: boolean;
}

/** The account logic, on top of any key-value store (the Durable Object's storage, or memory in tests). */
export class AccountsCore {
  constructor(private kv: KV, private now: () => number = Date.now) {}

  async user(email: string): Promise<User | null> {
    return (await this.kv.get<User>(`u:${email}`)) ?? null;
  }

  async ensureUser(email: string): Promise<User> {
    const u = await this.user(email);
    if (u) return u;
    const fresh: User = { email, createdAt: this.now() };
    await this.kv.put(`u:${email}`, fresh);
    return fresh;
  }

  private async hit(key: string, max: number): Promise<boolean> {
    const t = this.now();
    const w = (await this.kv.get<Window>(`rl:${key}`)) ?? { start: t, count: 0 };
    const cur = t - w.start > 3600_000 ? { start: t, count: 0 } : w;
    if (cur.count >= max) return false;
    await this.kv.put(`rl:${key}`, { start: cur.start, count: cur.count + 1 });
    return true;
  }

  /**
   * Starts an email sign-in. `rid` is a random id only the extension knows; it polls with it.
   * Returns the token to put in the emailed link (only its hash is stored).
   */
  async startEmailLogin(email: string, rid: string, ip?: string): Promise<StartResult> {
    if (!/^[A-Za-z0-9_-]{20,100}$/.test(rid)) return { ok: false, error: "bad_request" };
    if (ip && !(await this.hit(`ip:${ip}`, EMAILS_PER_IP_HOUR))) return { ok: false, error: "rate_limited" };
    if (!(await this.hit(`e:${email}`, EMAILS_PER_HOUR))) return { ok: false, error: "rate_limited" };
    await this.sweep();
    const token = randomToken();
    const exp = this.now() + LINK_MINUTES * 60_000;
    await this.kv.put(`ml:${await sha256(token)}`, { email, rid, exp } satisfies MagicLink);
    await this.kv.put(`lr:${rid}`, { email, exp, done: false } satisfies LoginRequest);
    return { ok: true, token };
  }

  /** The link was opened and confirmed: marks the extension's request as signed in. Returns the email. */
  async confirmEmailLogin(token: string): Promise<string | null> {
    const key = `ml:${await sha256(token)}`;
    const ml = await this.kv.get<MagicLink>(key);
    if (!ml) return null;
    await this.kv.delete(key);
    if (ml.exp < this.now()) return null;
    const lr = await this.kv.get<LoginRequest>(`lr:${ml.rid}`);
    if (!lr || lr.email !== ml.email) return null;
    await this.kv.put(`lr:${ml.rid}`, { ...lr, done: true });
    await this.ensureUser(ml.email);
    return ml.email;
  }

  /** The extension asks whether its sign-in link was confirmed. "done" is returned once. */
  async pollEmailLogin(rid: string): Promise<PollResult> {
    if (!/^[A-Za-z0-9_-]{20,100}$/.test(rid)) return { state: "expired" };
    const lr = await this.kv.get<LoginRequest>(`lr:${rid}`);
    if (!lr || lr.exp < this.now() - 60_000) return { state: "expired" };
    if (!lr.done) return { state: "pending" };
    await this.kv.delete(`lr:${rid}`);
    return { state: "done", email: lr.email };
  }

  /** Drops expired sign-in records (a few at a time). */
  private async sweep() {
    const t = this.now();
    for (const prefix of ["ml:", "lr:"]) {
      const rows = await this.kv.list<{ exp: number }>({ prefix, limit: 50 });
      for (const [k, v] of rows) if (v.exp < t - 3600_000) await this.kv.delete(k);
    }
  }

  async linkCustomer(email: string, customerId: string): Promise<void> {
    const u = await this.ensureUser(email);
    if (u.customerId !== customerId) await this.kv.put(`u:${email}`, { ...u, customerId });
    await this.kv.put(`cus:${customerId}`, email);
  }

  /** Stripe told us about a subscription. Returns the email it was applied to, or null if we can't tell whose it is. */
  async applySubscription(s: SubscriptionUpdate): Promise<string | null> {
    const email = (await this.kv.get<string>(`cus:${s.customerId}`)) ?? s.email ?? null;
    if (!email) return null;
    const u = await this.ensureUser(email);
    // A customer with an older, cancelled subscription and a new active one: don't let the old one's events win.
    if (u.subscriptionId && u.subscriptionId !== s.subscriptionId && isPro(u) && !ENTITLED.includes(s.status)) return email;
    await this.kv.put(`u:${email}`, {
      ...u,
      customerId: s.customerId,
      subscriptionId: s.subscriptionId,
      status: s.status,
      periodEnd: s.periodEnd,
      cancelAtPeriodEnd: s.cancelAtPeriodEnd ?? false,
    } satisfies User);
    await this.kv.put(`cus:${s.customerId}`, email);
    return email;
  }
}

/** What the Worker calls, on the Durable Object (RPC) or on a local AccountsCore. */
export type AccountsApi = Pick<AccountsCore, "user" | "ensureUser" | "startEmailLogin" | "confirmEmailLogin" | "pollEmailLogin" | "linkCustomer" | "applySubscription">;

/** One global instance (idFromName("global")). Methods are called over Durable Object RPC. */
export class Accounts extends DurableObject {
  private core: AccountsCore;

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    const s = ctx.storage;
    const kv: KV = {
      get: (k) => s.get(k),
      put: (k, v) => s.put(k, v),
      delete: (k) => s.delete(k),
      list: (o) => s.list(o),
    };
    this.core = new AccountsCore(kv);
  }

  user(email: string) { return this.core.user(email); }
  ensureUser(email: string) { return this.core.ensureUser(email); }
  startEmailLogin(email: string, rid: string, ip?: string) { return this.core.startEmailLogin(email, rid, ip); }
  confirmEmailLogin(token: string) { return this.core.confirmEmailLogin(token); }
  pollEmailLogin(rid: string) { return this.core.pollEmailLogin(rid); }
  linkCustomer(email: string, customerId: string) { return this.core.linkCustomer(email, customerId); }
  applySubscription(s: SubscriptionUpdate) { return this.core.applySubscription(s); }
}
