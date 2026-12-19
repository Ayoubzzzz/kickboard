# Kickboard Live: the $2/month real-time tier

Kickboard Live gives subscribers live scores every 15 seconds. Everyone else keeps the free feed, renewed every 15 minutes.

## How it works

| Part | What it does | Where |
|---|---|---|
| Sign in with Google | The extension opens Google's sign-in window (`chrome.identity.launchWebAuthFlow`, OpenID Connect, email scope only). The Worker checks the Google ID token's signature, audience, expiry, nonce and verified email. Works in any Chrome profile, signed in to Chrome or not. | `apps/chrome/src/account.ts`, `apps/api/src/auth.ts` |
| Email link (fallback) | The Worker emails a one-time link (15 minutes). Opening it shows a **Sign in** button: email scanners open links but don't press buttons. The extension polls with a random id that only it knows, so the link can be opened on any device, even a phone. | `apps/api/src/account.ts`, `apps/api/src/accounts.ts` |
| Session | A signed token (HMAC, 180 days) kept in `chrome.storage.local` and sent as `Authorization: Bearer` on every API request. It only says who you are. Whether you pay is checked on the server, so a cancellation takes effect within a minute. | `apps/api/src/auth.ts` |
| Checkout | ⚙ Settings → Kickboard Live → **Get real-time scores** opens Stripe Checkout in a new tab. The extension then checks the subscription every 30 s for 20 minutes. | `apps/api/src/stripe.ts` |
| Grant and revoke | Stripe webhooks (`/stripe/webhook`, signature checked) update the subscription status in the `Accounts` Durable Object. `active`, `trialing` and `past_due` (while Stripe retries the card) get real-time data. Anything else, including cancelled at period end, gets free data. | `apps/api/src/account.ts` |
| Manage | **Manage subscription** opens Stripe's Customer Portal: cancel, change card, invoices. | |
| Real-time vs free | Live data (live list, today's lists, match details) is cached once for everyone. Subscribers read the shared copy, refreshed every 15 s. Free users get their own copy that is renewed every `FREE_REFRESH_SECONDS` (900). Free-only traffic costs at most one API-Sports call per 15 minutes per list. | `apps/api/src/hub.ts` |

Accounts live in a SQLite-backed Durable Object, so there is no database to create. The Worker is backward compatible: version 1.0.0 of the extension sends no session and keeps getting the free feed.

## Setup (needs joe's accounts)

Do these in order. Test everything in Stripe **test mode** before switching to live keys.

### 1. API-Sports Pro plan

Real-time only works if the data plan allows a call every 15 seconds.

1. In the [API-Sports dashboard](https://dashboard.api-football.com), upgrade football and basketball to Pro (about $29/month for both; check the current price there).
2. In `apps/api/wrangler.toml`, raise the budgets:
   ```toml
   FOOTBALL_DAILY_BUDGET = "7000"
   BASKETBALL_DAILY_BUDGET = "7000"
   ```

### 2. Session secret

```bash
cd apps/api
openssl rand -base64 32 | npx wrangler secret put SESSION_SECRET
```

This switches sign-in on. If you change it later, everyone is signed out.

### 3. Stripe

1. Create or open the Stripe account. In **Product catalog**, add a product "Kickboard Live" with a **recurring** price of **$2.00 / month**. Copy the price ID (`price_...`) into `STRIPE_PRICE_ID` in `wrangler.toml`.
2. **Developers → API keys:** copy the secret key, then run `npx wrangler secret put STRIPE_SECRET_KEY`.
3. **Developers → Webhooks → Add endpoint:**
   - URL: `https://kickboard-api.quartierlabs.com/stripe/webhook`
   - Events: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`
   - Copy the signing secret (`whsec_...`), then run `npx wrangler secret put STRIPE_WEBHOOK_SECRET`.
4. **Settings → Billing → Customer portal:** turn it on. Allow customers to cancel subscriptions (at the end of the period) and update payment methods.
5. Optional: under **Settings → Payments → Tax**, decide on Stripe Tax, and set the statement descriptor to `KICKBOARD`.

Test and live mode have separate keys, prices and webhooks. Repeat steps 1 to 4 in live mode when you launch.

### 4. Google sign-in

1. Go to [Google Cloud console](https://console.cloud.google.com/) and create a project called "Kickboard".
2. **Google Auth Platform → Branding:** app name Kickboard, support email `kickboard@quartierlabs.com`, logo, home page `https://kickboard-api.quartierlabs.com/support`, privacy policy `https://kickboard-api.quartierlabs.com/privacy`. **Audience:** External, then **Publish app**. Only the `openid` and `email` scopes are used, which don't need Google's verification review.
3. **Clients → Create client → Web application.** Under *Authorized redirect URIs*, add `https://<extension-id>.chromiumapp.org/`, using the ID from the Chrome Web Store dashboard. For local testing, also add the ID of your unpacked build from `chrome://extensions`.
4. Copy the client ID into `GOOGLE_CLIENT_ID` in `wrangler.toml`. It isn't secret.

### 5. Email sender (for the email link)

Resend is the easiest option, and its free plan covers 3,000 emails a month.

1. Sign up at [resend.com](https://resend.com), then **Domains → Add domain** `quartierlabs.com`. Add the DNS records it lists in Cloudflare DNS. They sit on `send.` and `resend._domainkey.`, so the existing email forwarding on the root domain keeps working.
2. Create an API key (sending access only), then run `npx wrangler secret put RESEND_API_KEY`.
3. `EMAIL_FROM` in `wrangler.toml` is `kickboard@quartierlabs.com`, which also receives replies through the existing forwarding rule.

Alternative: Cloudflare Email Service. Onboard the domain under **Compute → Email Service**, then uncomment the `[[send_email]]` block in `wrangler.toml`. It needs the Workers Paid plan ($5/month) to send to any address.

### 6. Deploy the Worker

Deploy after the Chrome Web Store has approved 1.0.0. The Worker works with 1.0.0 either way.

```bash
cd apps/api && npx wrangler deploy
```

Check:
- `https://kickboard-api.quartierlabs.com/v1/account/config` should show `signIn`, `email` and `billing` as true, and `google` as your client ID.
- In test mode: sign in, subscribe with card `4242 4242 4242 4242`, and check that the footer shows **⚡ Real-time**. Then cancel the subscription immediately from the Stripe dashboard, and check that Kickboard goes back to the free feed within a minute.

### 7. Extension 1.1.0 and store listing

```bash
npm run package        # apps/chrome/kickboard-chrome.zip, version 1.1.0
```

In the Chrome Web Store dashboard:
- **Privacy practices:**
  - Under data usage, tick **Personally identifiable information** (email address) and **Authentication information** (the sign-in session).
  - Permission justification for `identity`: "Sign in with Google for the optional Kickboard Live subscription. Only the email address is requested."
  - The privacy policy URL is unchanged. The page itself is updated by the Worker deploy.
- **Description:** replace "coming soon" with a line about Kickboard Live, for example "Kickboard Live: real-time scores every 15 seconds for $2/month (optional)."

The new `identity` permission has no install warning, so existing users update without a prompt.

## Local development

```bash
cp apps/api/.dev.vars.example apps/api/.dev.vars    # SESSION_SECRET and DEV_EMAIL_LOG=1 are set
npm run dev:api
```

- Email sign-in links go to the wrangler log instead of an inbox.
- Stripe: put test keys in `.dev.vars`, then run `stripe listen --forward-to localhost:8787/stripe/webhook` and copy the `whsec_...` it prints.
- Google sign-in needs a client ID with your unpacked extension's redirect URI (step 4).
