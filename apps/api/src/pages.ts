/** Static pages the stores require: privacy policy and support. Served by the Worker at /privacy and /support. */

export const POLICY_UPDATED = "2026-12-19";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function layout(title: string, body: string): string {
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
<p>Kickboard is a free browser extension by Quartier Labs that shows live scores, fixtures and tables for football and basketball. It is built to work without knowing who you are.</p>

<h2>What we collect</h2>
<p>Nothing that identifies you. Kickboard has no accounts, no sign-in, no analytics, no advertising and no tracking cookies. We do not sell, share or transfer user data to anyone.</p>

<h2>What stays on your device</h2>
<ul>
<li><strong>Followed teams and leagues, and settings</strong> (sport, time zone, theme, spoiler-free mode, alert options) are saved in your browser's sync storage, so they follow you to your other computers if you use browser sync. They are never sent to our server: the extension downloads the same public score lists everyone sees and picks out your teams on your device.</li>
<li><strong>Notifications:</strong> goal and final-score alerts are worked out on your device from those same lists, and shown only if you turn alerts on and allow notifications. The last scores seen are kept in local storage so each goal is announced once.</li>
<li>Uninstalling the extension removes all of this.</li>
</ul>

<h2>What our server sees</h2>
<p>To show scores, the extension asks the Kickboard API (hosted on Cloudflare) for public sports data, for example "today's football matches" or a team name you search for. These requests contain no personal information. Like any website, Cloudflare processes your IP address to deliver the response and protect the service from abuse, under <a href="https://www.cloudflare.com/privacypolicy/">Cloudflare's privacy policy</a>. We do not store IP addresses or keep logs of what individual people look at.</p>

<h2>Where the data comes from</h2>
<p>Scores, fixtures and tables come from <a href="https://api-sports.io">API-Sports</a>. Our server fetches the data on your behalf. Team and league badges load directly from API-Sports' image server, which sees your IP address like any image host; you can turn badges off in settings.</p>

<h2>Children</h2>
<p>Kickboard is not directed at children under 13 and collects no personal information from anyone.</p>

<h2>Changes</h2>
<p>If we ever add features that handle personal data, such as a paid plan, we will update this page before they ship and change the date above.</p>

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
<p><strong>Open Kickboard beside the page.</strong> Click the Kickboard icon in the toolbar, then "Pin" to open it in the side panel.</p>

<h2>Privacy</h2>
<p>Kickboard collects no personal data. Read the <a href="/privacy">privacy policy</a>.</p>`,
  );
}
