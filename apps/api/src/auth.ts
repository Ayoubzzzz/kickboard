/**
 * Sign-in building blocks: session tokens, Google ID token checks, random tokens and hashing.
 * Everything uses WebCrypto, so it runs the same in the Worker and under Node (tests).
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function unb64url(s: string): Uint8Array<ArrayBuffer> {
  const pad = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(pad);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 32 random bytes, URL-safe. Used for magic-link tokens. */
export function randomToken(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256(s: string): Promise<string> {
  return b64url(await crypto.subtle.digest("SHA-256", enc.encode(s)));
}

async function hmacKey(secret: string, usage: KeyUsage[]) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, usage);
}

export async function hmacHex(secret: string, data: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret, ["sign"]), enc.encode(data));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Lower-cased, trimmed email, or null if it doesn't look like one. */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const e = raw.trim().toLowerCase();
  if (e.length > 254 || !/^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[a-z0-9-]{2,}$/.test(e)) return null;
  return e;
}

/* ---------- Session tokens ---------- */

/** Sessions last 180 days. A cancelled subscription stops real-time data at once: the token only says who you are. */
export const SESSION_DAYS = 180;

export interface Session { email: string; iat: number; exp: number }

/** "<payload>.<signature>", both base64url. Stateless: the Worker checks the signature, then looks up the subscription. */
export async function signSession(secret: string, email: string, now = Date.now()): Promise<string> {
  const payload: Session = { email, iat: Math.floor(now / 1000), exp: Math.floor(now / 1000) + SESSION_DAYS * 86400 };
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret, ["sign"]), enc.encode(body));
  return `${body}.${b64url(sig)}`;
}

export async function verifySession(secret: string, token: string | null | undefined, now = Date.now()): Promise<Session | null> {
  if (!token || token.length > 1024) return null;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret, ["verify"]), unb64url(sig), enc.encode(body));
    if (!ok) return null;
    const s = JSON.parse(dec.decode(unb64url(body))) as Session;
    if (typeof s.email !== "string" || typeof s.exp !== "number" || s.exp * 1000 <= now) return null;
    return s;
  } catch {
    return null;
  }
}

/* ---------- Sign in with Google ---------- */

const GOOGLE_CERTS = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS = ["accounts.google.com", "https://accounts.google.com"];
type Jwk = JsonWebKey & { kid: string };
let certCache: { keys: Jwk[]; until: number } | null = null;

async function googleKeys(fetcher: typeof fetch, now: number, refresh = false): Promise<Jwk[]> {
  if (!refresh && certCache && certCache.until > now) return certCache.keys;
  const res = await fetcher(GOOGLE_CERTS);
  if (!res.ok) throw new Error(`google certs ${res.status}`);
  const { keys } = (await res.json()) as { keys: Jwk[] };
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get("Cache-Control") ?? "")?.[1] ?? 3600);
  certCache = { keys, until: now + Math.min(maxAge, 6 * 3600) * 1000 };
  return keys;
}

/** For tests: forget cached Google keys. */
export function resetGoogleKeys() {
  certCache = null;
}

export class AuthError extends Error {}

/**
 * Checks an OpenID Connect ID token from Google (from chrome.identity.launchWebAuthFlow with response_type=id_token):
 * RS256 signature against Google's published keys, issuer, audience (our client ID), expiry, nonce and a verified email.
 * Returns the email.
 */
export async function verifyGoogleIdToken(
  idToken: string,
  opts: { clientId: string; nonce?: string; now?: number; fetcher?: typeof fetch },
): Promise<string> {
  const now = opts.now ?? Date.now();
  const fetcher = opts.fetcher ?? ((...a) => fetch(...a));
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new AuthError("malformed token");
  let header: { alg?: string; kid?: string };
  let claims: { iss?: string; aud?: string | string[]; exp?: number; email?: string; email_verified?: boolean | string; nonce?: string };
  try {
    header = JSON.parse(dec.decode(unb64url(parts[0])));
    claims = JSON.parse(dec.decode(unb64url(parts[1])));
  } catch {
    throw new AuthError("malformed token");
  }
  if (header.alg !== "RS256" || !header.kid) throw new AuthError("unexpected algorithm");

  let jwk = (await googleKeys(fetcher, now)).find((k) => k.kid === header.kid);
  // Google rotates keys; a new kid means our copy is old.
  if (!jwk) jwk = (await googleKeys(fetcher, now, true)).find((k) => k.kid === header.kid);
  if (!jwk) throw new AuthError("unknown signing key");
  const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, unb64url(parts[2]), enc.encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw new AuthError("bad signature");

  if (!claims.iss || !GOOGLE_ISSUERS.includes(claims.iss)) throw new AuthError("wrong issuer");
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(opts.clientId)) throw new AuthError("wrong audience");
  if (typeof claims.exp !== "number" || claims.exp * 1000 < now - 60_000) throw new AuthError("expired");
  if (opts.nonce && claims.nonce !== opts.nonce) throw new AuthError("nonce mismatch");
  if (claims.email_verified !== true && claims.email_verified !== "true") throw new AuthError("email not verified");
  const email = normalizeEmail(claims.email);
  if (!email) throw new AuthError("no email");
  return email;
}
