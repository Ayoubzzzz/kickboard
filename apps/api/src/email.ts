/**
 * Sends the sign-in email. Two senders, whichever is set up:
 * - Cloudflare Email Service (`EMAIL` send_email binding; sending to any address needs the Workers Paid plan);
 * - Resend (RESEND_API_KEY secret; free plan covers 3,000 emails a month).
 * With neither, the link is only written to the Worker log, which is enough for local development.
 */

export interface SendEmailBinding {
  send(m: { from: string | { email: string; name: string }; to: string; subject: string; html: string; text: string }): Promise<unknown>;
}

export interface EmailEnv {
  EMAIL?: SendEmailBinding;
  RESEND_API_KEY?: string;
  /** From address, on a domain verified with the sender. */
  EMAIL_FROM?: string;
}

export const emailReady = (env: EmailEnv) => !!((env.EMAIL || env.RESEND_API_KEY) && env.EMAIL_FROM);

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function signInEmail(link: string, minutes: number) {
  const subject = "Sign in to Kickboard";
  const text = `Open this link to sign in to Kickboard:\n\n${link}\n\nIt works once and expires in ${minutes} minutes. If you didn't ask to sign in, ignore this email.`;
  const html = `<div style="font:16px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#14211a">
<h1 style="font-size:22px;margin:0 0 12px">Sign in to Kickboard</h1>
<p>Tap the button to finish signing in. Kickboard will update by itself.</p>
<p style="margin:24px 0"><a href="${esc(link)}" style="background:#1fbf68;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:600;display:inline-block">Sign in</a></p>
<p style="color:#5c7366;font-size:14px">The link works once and expires in ${minutes} minutes. If you didn't ask to sign in, ignore this email.</p>
</div>`;
  return { subject, text, html };
}

export async function sendSignInEmail(env: EmailEnv, to: string, link: string, minutes: number, fetcher: typeof fetch = (...a) => fetch(...a)): Promise<"sent" | "logged"> {
  const m = signInEmail(link, minutes);
  const from = env.EMAIL_FROM ?? "";
  if (env.EMAIL && from) {
    await env.EMAIL.send({ from: { email: from, name: "Kickboard" }, to, ...m });
    return "sent";
  }
  if (env.RESEND_API_KEY && from) {
    const res = await fetcher("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: `Kickboard <${from}>`, to: [to], ...m }),
    });
    if (!res.ok) throw new Error(`resend ${res.status}: ${await res.text().catch(() => "")}`);
    return "sent";
  }
  // No sender configured (local development): the link goes to the console instead.
  console.log(`[dev] sign-in link for ${to}: ${link}`);
  return "logged";
}
