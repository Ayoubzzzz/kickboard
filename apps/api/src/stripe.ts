import { hmacHex, safeEqual } from "./auth";
import type { SubscriptionUpdate } from "./accounts";

/**
 * Stripe, over its REST API with fetch (no SDK, so the Worker stays small).
 * Checkout opens Stripe's hosted payment page; the Customer Portal lets subscribers cancel or change card;
 * webhooks keep our copy of each subscription's status current.
 */

const API = "https://api.stripe.com/v1";

export interface StripeEnv {
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  /** The recurring $2/month price (price_...). */
  STRIPE_PRICE_ID?: string;
}

export const stripeReady = (env: StripeEnv) => !!(env.STRIPE_SECRET_KEY && env.STRIPE_PRICE_ID && env.STRIPE_WEBHOOK_SECRET);

function form(params: Record<string, string | undefined>): string {
  const f = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) f.set(k, v);
  return f.toString();
}

async function call<T>(env: StripeEnv, fetcher: typeof fetch, method: "GET" | "POST", path: string, params?: Record<string, string | undefined>): Promise<T> {
  const res = await fetcher(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, ...(params ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
    body: params ? form(params) : undefined,
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok) throw new Error(`stripe ${path} ${res.status}: ${body.error?.message ?? "error"}`);
  return body;
}

/** Hosted checkout for the monthly subscription. Returns the page to open. */
export async function createCheckout(
  env: StripeEnv,
  o: { email: string; customerId?: string; origin: string },
  fetcher: typeof fetch = (...a) => fetch(...a),
): Promise<string> {
  const s = await call<{ url: string }>(env, fetcher, "POST", "/checkout/sessions", {
    mode: "subscription",
    "line_items[0][price]": env.STRIPE_PRICE_ID,
    "line_items[0][quantity]": "1",
    success_url: `${o.origin}/billing/done`,
    cancel_url: `${o.origin}/billing/cancelled`,
    client_reference_id: o.email,
    customer: o.customerId,
    customer_email: o.customerId ? undefined : o.email,
    "metadata[kickboard_email]": o.email,
    "subscription_data[metadata][kickboard_email]": o.email,
    allow_promotion_codes: "true",
  });
  return s.url;
}

/** Stripe's Customer Portal: cancel, change card, invoices. */
export async function createPortal(env: StripeEnv, o: { customerId: string; origin: string }, fetcher: typeof fetch = (...a) => fetch(...a)): Promise<string> {
  const s = await call<{ url: string }>(env, fetcher, "POST", "/billing_portal/sessions", { customer: o.customerId, return_url: `${o.origin}/billing/return` });
  return s.url;
}

export async function getSubscription(env: StripeEnv, id: string, fetcher: typeof fetch = (...a) => fetch(...a)): Promise<StripeSubscription> {
  return call<StripeSubscription>(env, fetcher, "GET", `/subscriptions/${encodeURIComponent(id)}`);
}

/** Webhooks older than this are refused (replay protection), as Stripe's libraries do. */
const TOLERANCE_S = 300;

/** Checks the Stripe-Signature header: HMAC-SHA256 of "<t>.<raw body>" with the endpoint's signing secret. */
export async function verifyWebhook(secret: string, header: string | null, body: string, now = Date.now()): Promise<boolean> {
  if (!header) return false;
  const parts = header.split(",").map((p) => p.split("=") as [string, string]);
  const t = parts.find(([k]) => k === "t")?.[1];
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!t || !sigs.length || Math.abs(now / 1000 - Number(t)) > TOLERANCE_S) return false;
  const expected = await hmacHex(secret, `${t}.${body}`);
  return sigs.some((s) => safeEqual(s, expected));
}

export interface StripeSubscription {
  id: string;
  customer: string | { id: string };
  status: string;
  cancel_at_period_end?: boolean;
  /** Older API versions put this on the subscription; newer ones (2025-03-31+) on each item. */
  current_period_end?: number;
  items?: { data?: { current_period_end?: number }[] };
  metadata?: Record<string, string>;
}

export interface StripeEvent {
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
}

const idOf = (v: unknown): string | undefined => (typeof v === "string" ? v : (v as { id?: string } | null)?.id);

export function toUpdate(sub: StripeSubscription, status = sub.status): SubscriptionUpdate {
  const end = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end;
  return {
    customerId: idOf(sub.customer)!,
    email: sub.metadata?.kickboard_email ?? null,
    subscriptionId: sub.id,
    status,
    periodEnd: end ? end * 1000 : undefined,
    cancelAtPeriodEnd: !!sub.cancel_at_period_end,
  };
}

/** What a webhook event asks us to do. */
export type WebhookAction =
  | { kind: "checkout"; email: string; customerId: string; subscriptionId?: string }
  | { kind: "subscription"; update: SubscriptionUpdate }
  | { kind: "ignore" };

export function readEvent(e: StripeEvent): WebhookAction {
  const o = e.data?.object ?? {};
  switch (e.type) {
    case "checkout.session.completed": {
      const email = (o.client_reference_id as string | null) ?? (o.metadata as Record<string, string> | null)?.kickboard_email;
      const customerId = idOf(o.customer);
      if (o.mode !== "subscription" || !email || !customerId) return { kind: "ignore" };
      return { kind: "checkout", email: email.toLowerCase(), customerId, subscriptionId: idOf(o.subscription) };
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.paused":
    case "customer.subscription.resumed":
      return { kind: "subscription", update: toUpdate(o as unknown as StripeSubscription) };
    case "customer.subscription.deleted":
      return { kind: "subscription", update: toUpdate(o as unknown as StripeSubscription, "canceled") };
    default:
      return { kind: "ignore" };
  }
}
