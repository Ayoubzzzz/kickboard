# Deploying Kickboard

## 1. API-Sports key

1. Sign up at [dashboard.api-football.com](https://dashboard.api-football.com/register). The free plan gives 100 requests a day per sport; one key works for football and basketball.
2. Copy the key from the dashboard (Account → My Access).

## 2. Worker

```bash
cd apps/api
npx wrangler login
npx wrangler secret put APISPORTS_KEY      # paste the key
npx wrangler deploy
```

This creates `kickboard-api.<your-subdomain>.workers.dev` with the `Upstream` Durable Object (SQLite, works on the Workers Free plan).

Check it: open `/health`. `mode` should be `api-sports`, and `football.used` goes up as you browse.

Custom domain: uncomment the `routes` line in `wrangler.toml` once `quartierlabs.com` is on Cloudflare, and deploy again.

### Moving to a paid plan

In `wrangler.toml`, raise the daily budget for the sport you upgraded and deploy:

```toml
FOOTBALL_DAILY_BUDGET = "7000"   # Pro: 7,500/day
```

Live scores then refresh every 15 seconds. Basketball needs its own plan on the same account.

## 3. Extension

```bash
npm run set-api-url -- https://kickboard-api.<your-subdomain>.workers.dev
npm run package        # -> apps/chrome/kickboard-chrome.zip
```

Upload the zip in the Chrome Web Store developer dashboard. Privacy policy URL: `<worker>/privacy`; support URL: `<worker>/support`.

Permissions to justify in the listing: `storage` (followed teams and settings), `alarms` (checking scores for alerts and the badge), `sidePanel` (the side panel view), optional `notifications` (asked only when alerts are turned on).

## 4. Kickboard Live (paid tier)

Stripe, Google sign-in, the email sender and the API-Sports Pro plan: see [PAID-TIER.md](PAID-TIER.md).
