/** Static pages the stores require: privacy policy and support. Served by the Worker at /privacy and /support. */

export const POLICY_UPDATED = "2026-12-20";

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function layout(title: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Kickboard</title>
<style>
:root{color-scheme:dark}body{margin:0;background:#0a110d;color:#dfeee5;font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:720px;margin:0 auto;padding:48px 20px 80px}h1{font-size:28px;margin:0 0 4px}h2{font-size:19px;margin:32px 0 8px}
a{color:#5be38f}.muted{color:#8aa596;font-size:14px}ul{padding-left:20px}nav{margin-bottom:28px;font-size:14px}nav a{margin-right:16px}
</style></head><body><main><nav><a href="/support">Support</a><a href="/privacy">Privacy</a></nav>${body}</main></body></html>`;
}

function contact(email?: string): string {
  return email ? `<a href="mailto:${esc(email)}">${esc(email)}</a>` : "the contact address on the store listing";
}

export function privacyPage(email?: string): string {
  return layout(
    "Privacy policy",
    `<h1>Privacy policy</h1><p class="muted">Last updated ${POLICY_UPDATED}</p>
<p>Kickboard is a free browser extension by Quartier Labs that shows live scores, fixtures and tables for football and basketball. It is built to work without knowing who you are. Signing in is optional and only needed for Kickboard Live, the paid real-time feed.</p>

<h2>What we collect</h2>
<p>If you don't sign in: nothing that identifies you. Kickboard has no analytics, no advertising and no tracking cookies.</p>
<p>If you sign in for Kickboard Live, we keep:</p>
<ul>
<li><strong>Your email address</strong>, from Google (if you use Sign in with Google, we ask Google only for your email address) or the address you type for an email sign-in link.</li>
<li><strong>Your subscription status</strong> from Stripe: whether it is active, when it renews, and Stripe's customer and subscription IDs.</li>
</ul>
<p>We use these only to sign you in, give subscribers the real-time feed and handle billing questions. We do not sell, share or transfer user data to anyone, except the services below that make sign-in and payment work.</p>

<h2>Payments</h2>
<p>Payments are handled by <a href="https://stripe.com/privacy">Stripe</a>. Your card details go straight to Stripe and never reach Kickboard. You can cancel, change your card or see invoices at any time from ⚙ Settings → Manage subscription.</p>

<h2>Services we use for accounts</h2>
<ul>
<li><a href="https://policies.google.com/privacy">Google</a>, if you choose Sign in with Google.</li>
<li>An email delivery service, to send sign-in links: <a href="https://resend.com/legal/privacy-policy">Resend</a> or <a href="https://www.cloudflare.com/privacypolicy/">Cloudflare</a>.</li>
<li><a href="https://stripe.com/privacy">Stripe</a>, for payments.</li>
</ul>

<h2>What stays on your device</h2>
<ul>
<li><strong>Followed teams and leagues, and settings</strong> (sport, time zone, theme, spoiler-free mode, alert options) are saved in your browser's sync storage, so they follow you to your other computers if you use browser sync. They are never sent to our server: the extension downloads the same public score lists everyone sees and picks out your teams on your device.</li>
<li><strong>Notifications:</strong> goal and final-score alerts are worked out on your device from those same lists, and shown only if you turn alerts on and allow notifications. The last scores seen are kept in local storage so each goal is announced once.</li>
<li><strong>Your sign-in</strong> (if you sign in) is kept in this browser's local storage and sent with each request so our server knows you subscribe. Signing out removes it.</li>
<li>Uninstalling the extension removes all of this.</li>
</ul>

<h2>What our server sees</h2>
<p>To show scores, the extension asks the Kickboard API (hosted on Cloudflare) for public sports data, for example "today's football matches" or a team name you search for. These requests contain no personal information, apart from the sign-in of Kickboard Live subscribers, which our server checks and does not log. Like any website, Cloudflare processes your IP address to deliver the response and protect the service from abuse, under <a href="https://www.cloudflare.com/privacypolicy/">Cloudflare's privacy policy</a>. We do not keep logs of what individual people look at. When someone asks for a sign-in email, we keep the IP address for one hour to stop abuse.</p>

<h2>Deleting your account</h2>
<p>Email us from the address you signed in with and we will delete your account. If you subscribe, cancel first; Stripe keeps payment records as the law requires.</p>

<h2>Where the data comes from</h2>
<p>Scores, fixtures and tables come from <a href="https://api-sports.io">API-Sports</a>. Our server fetches the data on your behalf. Team and league badges load directly from API-Sports' image server, which sees your IP address like any image host; you can turn badges off in settings.</p>

<h2>Children</h2>
<p>Kickboard is not directed at children under 13, and we do not knowingly collect personal information from children.</p>

<h2>Changes</h2>
<p>If we change how Kickboard handles personal data, we will update this page before the change ships and change the date above.</p>

<h2>Contact</h2>
<p>Questions about privacy: ${contact(email)}.</p>`,
  );
}

export function supportPage(email?: string): string {
  return layout(
    "Support",
    `<h1>Kickboard support</h1><p class="muted">Live scores, fixtures and tables for football and basketball, in your browser's toolbar and side panel.</p>

<h2>Contact</h2>
<p>Found a bug, a wrong score, or want a league added? Email ${contact(email)}. Include the sport, the match or league, and your browser.</p>

<h2>Common questions</h2>
<p><strong>A score looks late.</strong> Live scores come from API-Sports and are refreshed by our server for everyone at once. A match only appears once API-Sports lists it.</p>
<p><strong>I can't find a league.</strong> Lists show the top leagues by default. Turn on "All leagues" in settings (⚙), or follow the league from Search so it always shows.</p>
<p><strong>A table says it's from an older season.</strong> Our current data plan doesn't include every season yet; the note above the table says which season you are seeing.</p>
<p><strong>I don't get goal alerts.</strong> Follow the team (★), open the Following tab and turn alerts on, then allow notifications when your browser asks.</p>
<p><strong>What is Kickboard Live?</strong> Live scores every 15 seconds instead of every 15 minutes, for $2 a month, in the popup, the side panel and your goal alerts. Subscribe from ⚙ Settings. Sign in with Google, or with a link we email you, on each browser where you want it.</p>
<p><strong>Cancel or change your card.</strong> ⚙ Settings → Manage subscription. If you cancel, real-time scores stay on until the end of the month you paid for.</p>
<p><strong>The sign-in email didn't arrive.</strong> Check spam, wait a minute, then try again. Links work once, for 15 minutes.</p>
<p><strong>Open Kickboard beside the page.</strong> Click the Kickboard icon in the toolbar, then "Pin" to open it in the side panel.</p>

<h2>Privacy</h2>
<p>Without signing in, Kickboard collects no personal data. Read the <a href="/privacy">privacy policy</a>.</p>`,
  );
}
