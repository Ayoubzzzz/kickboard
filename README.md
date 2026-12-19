# Kickboard

Live scores, fixtures and tables for **football and basketball** in a Chrome popup and side panel, with goal and final-score alerts for the teams you follow. A Quartier Labs product, built on Clutchboard's stack.

<p>
<img src="docs/screenshots/football-today.png" width="260" alt="Today's football matches by league">
<img src="docs/screenshots/football-live-details.png" width="260" alt="A live match with goals and cards">
<img src="docs/screenshots/basketball-box-score.png" width="260" alt="NBA scores with a quarter-by-quarter box score">
</p>

## What's in the MVP

| Feature | Where |
|---|---|
| Live scores with minute / quarter clock, auto-refresh | Live tab, live count on the tab |
| Today, Results (today + yesterday), Upcoming (today + tomorrow), grouped by league | List tabs |
| League tables (football points, basketball win %; conferences as groups) | Tables tab |
| Match details: goals, assists and cards (football), box score by quarter (basketball) | Tap a match |
| Follow teams (3 on the free plan) and leagues; Following tab | ☆ on a match, league header or search result |
| Goal and final-score notifications for followed teams | Following tab switch, choices in ⚙ |
| Toolbar badge with your team's live score, or the live count in your leagues | Background worker |
| Search teams and leagues | Magnifier in the header |
| Spoiler-free mode, local time zone and clock, light/dark, top leagues or all leagues, badges on/off | ⚙ Settings |
| Privacy policy and support pages | Worker `/privacy`, `/support` |
| **Kickboard Live** ($2/month): real-time scores every 15 s, Sign in with Google or an email link, Stripe Checkout and Customer Portal | ⚙ Settings → Kickboard Live, Live tab. See [docs/PAID-TIER.md](docs/PAID-TIER.md) |

## Layout

```
apps/api        Cloudflare Worker + global Durable Objects (Upstream: cache + daily API-Sports budget; Accounts: sign-in and
                subscriptions), mock mode, store pages, Stripe webhooks
apps/chrome     MV3 popup + side panel + background service worker (alerts, badge)
packages/core   Sport-neutral types (Match, Standings, Follow...), featured leagues, prefs, API client
packages/ui     Preact UI in the Glass style, green accent for football, orange for basketball
```

## Data: API-Sports

One API-Sports key covers both sports (API-Football v3 and API-Basketball v1). The key stays in a Worker secret; the extension only ever talks to our Worker.

The extension asks for **yesterday, today and tomorrow (UTC)** and the live list, then sorts matches into the viewer's local days on the device. That covers every time zone and fits the free plan, which only serves dates near today.

**Request budget, per sport per UTC day** (`FOOTBALL_DAILY_BUDGET`, `BASKETBALL_DAILY_BUDGET`, default 90):

- Every response is cached in the Durable Object for all users. Live data is fresh for 15 s, today's list 10 min, tomorrow 3 h, yesterday 6 h, tables 6 h, search 24 h.
- Calls are paced evenly over the day (burst of 8), so a busy morning can't spend the evening's budget. When no call is allowed, the last copy is served and the footer says so.
- Tables and search share `EXTRA_DAILY_BUDGET` (default 25), so they never starve live scores.
- The Worker also reads API-Sports' own `x-ratelimit-requests-remaining` and stops at zero.

What that means in practice:

| Plan | Budget setting | Live scores refresh |
|---|---|---|
| Free (100/day per sport) | 90 | about every 15–20 minutes |
| Pro ($16/mo, 7,500/day) | ~7000 | every 15 seconds |

**Free plan limits.** API-Sports' free plan doesn't include the current season. When a table request is refused, the Worker reads the allowed range from the error ("try from 2022 to 2024") and shows the newest allowed season with a note. Any other plan refusal is remembered for 6 hours (so it doesn't burn budget) and its message is shown above the list.

`GET /health` shows today's usage per sport.

## Run it

```bash
npm install
npm run dev:api        # Worker on http://localhost:8787 (sample data without a key)
npm run dev:chrome     # builds apps/chrome/dist and rebuilds on change
```

Load `apps/chrome/dist` in `chrome://extensions` (Developer mode → Load unpacked).

Without `APISPORTS_KEY` the API serves **built-in sample data** that follows the clock: games kick off, score and finish while you watch, so live scores, goal alerts and the badge can be tested without a key. To use real data locally, put the key in `apps/api/.dev.vars` (see `.dev.vars.example`).

```bash
npm run ci             # typecheck + tests + build
```

## Deploy

See [docs/DEPLOY.md](docs/DEPLOY.md).

## Not in the MVP yet

Firefox and Edge builds (phase 2), more sports, line-ups and full stats, per-event alert choices, brackets, head-to-head. See the Kickboard plan.
