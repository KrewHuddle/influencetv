import nodemailer from "nodemailer";
import { env } from "./env";

// SMTP transport (Resend / SendGrid / any SMTP provider — replaces AWS SES).
// Timeouts keep a blocked mail port from hanging the request that sends.
const transporter = nodemailer.createTransport({
  host: env.SMTP_HOST,
  port: env.SMTP_PORT,
  secure: env.SMTP_PORT === 465,
  connectionTimeout: 10_000,
  greetingTimeout: 10_000,
  socketTimeout: 15_000,
  auth:
    env.SMTP_USER && env.SMTP_PASS
      ? { user: env.SMTP_USER, pass: env.SMTP_PASS }
      : undefined,
});

// Resend is reached over HTTPS when it is the configured provider. DigitalOcean
// blocks outbound SMTP ports on new accounts, so the web API is the reliable path.
// The Resend SMTP password is the same API key, so no new setting is needed.
const useResendApi = /(^|\.)resend\.com$/i.test(env.SMTP_HOST ?? "") && !!env.SMTP_PASS;

async function sendViaResendApi(to: string, subject: string, html: string, text: string) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.SMTP_PASS}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from: env.SMTP_FROM, to: [to], subject, html, text }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`Resend API ${res.status}: ${detail}`);
  }
}

/**
 * Send an email via SMTP. In local dev (no SMTP creds) this fails softly:
 * it logs and resolves so signup/reset flows don't crash.
 */
export async function sendEmail(
  to: string,
  subject: string,
  htmlBody: string,
  textBody: string
): Promise<void> {
  if (!env.SMTP_HOST) {
    // eslint-disable-next-line no-console
    console.warn(`[email] SMTP not configured — skipped "${subject}" → ${to}`);
    return;
  }
  try {
    if (useResendApi) {
      await sendViaResendApi(to, subject, htmlBody, textBody);
      return;
    }
    await transporter.sendMail({
      from: env.SMTP_FROM,
      to,
      subject,
      html: htmlBody,
      text: textBody,
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(
      `[email] send failed (${subject} → ${to}):`,
      (err as Error).message
    );
  }
}

const wrap = (title: string, inner: string) => `
<div style="background:#080808;color:#F4F4F4;font-family:Inter,Arial,sans-serif;padding:32px">
  <h1 style="font-family:Syne,Arial,sans-serif;text-transform:uppercase;color:#FF2D2D;letter-spacing:2px">INFLUENCE TV</h1>
  <h2 style="font-weight:600">${title}</h2>
  ${inner}
  <p style="color:rgba(255,255,255,0.28);font-size:12px;margin-top:32px">Influence TV Network</p>
</div>`;

export function welcomeEmail(displayName: string) {
  return {
    subject: "Welcome to Influence TV",
    html: wrap(
      `Welcome, ${displayName}`,
      `<p>Your account is live. Start watching live channels, VOD, and more.</p>`
    ),
    text: `Welcome to Influence TV, ${displayName}. Your account is live.`,
  };
}

export function verificationEmail(displayName: string, verifyUrl: string) {
  return {
    subject: "Verify your Influence TV email",
    html: wrap(
      `Confirm your email, ${displayName}`,
      `<p>Click to verify your account:</p>
       <p><a href="${verifyUrl}" style="color:#FF2D2D">${verifyUrl}</a></p>
       <p style="color:rgba(255,255,255,0.52)">Link expires in 24 hours.</p>`
    ),
    text: `Verify your Influence TV email: ${verifyUrl} (expires in 24h)`,
  };
}

export function passwordResetEmail(displayName: string, resetUrl: string) {
  return {
    subject: "Reset your Influence TV password",
    html: wrap(
      `Password reset`,
      `<p>Hi ${displayName}, reset your password:</p>
       <p><a href="${resetUrl}" style="color:#FF2D2D">${resetUrl}</a></p>
       <p style="color:rgba(255,255,255,0.52)">Link expires in 1 hour. Ignore if you didn't request it.</p>`
    ),
    text: `Reset your Influence TV password: ${resetUrl} (expires in 1h)`,
  };
}

export function payoutConfirmedEmail(displayName: string, amount: string) {
  return {
    subject: "Your Influence TV payout is on the way",
    html: wrap(
      `Payout confirmed`,
      `<p>Hi ${displayName}, your payout of <strong>${amount}</strong> has been initiated.</p>`
    ),
    text: `Influence TV payout of ${amount} initiated for ${displayName}.`,
  };
}

export function channelInviteEmail(channelName: string, role: "owner" | "manager", signupUrl: string) {
  // channelName is admin/owner-entered text going into HTML.
  const safeName = channelName.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
  return {
    subject: `You've been invited to run ${channelName} on Influence TV`,
    html: wrap(
      `You're invited to ${safeName}`,
      `<p>You've been added as ${role === "owner" ? "an owner" : "a manager"} of <strong>${safeName}</strong> on Influence TV.</p>
       <p>Create your account with this email address to get started:</p>
       <p><a href="${signupUrl}" style="color:#FF2D2D">${signupUrl}</a></p>
       <p style="color:rgba(255,255,255,0.52)">Once you verify your email, the channel appears under Creator Studio → My Channels.</p>`
    ),
    text: `You've been invited to run ${channelName} on Influence TV as ${role}. Create your account with this email address: ${signupUrl}`,
  };
}
