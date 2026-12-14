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

/** Verification email for people who signed up in Transit TV (app or gettransittv.com). */
export function transitVerificationEmail(displayName: string, verifyUrl: string) {
  return {
    subject: "Confirm your Transit TV email",
    html: `
<div style="background:#0B1020;color:#F4F4F4;font-family:Inter,Arial,sans-serif;padding:32px">
  <h1 style="font-family:Arial,sans-serif;color:#FFB020;letter-spacing:1px;margin:0 0 16px">Transit TV</h1>
  <h2 style="font-weight:600">Confirm your email, ${displayName}</h2>
  <p>Tap the button to confirm your address. Then head back to Transit TV.</p>
  <p style="margin:24px 0"><a href="${verifyUrl}" style="background:#FFB020;color:#0B1020;padding:12px 22px;border-radius:999px;font-weight:700;text-decoration:none">Confirm my email</a></p>
  <p style="color:rgba(255,255,255,0.52);font-size:13px">Or open this link: <a href="${verifyUrl}" style="color:#FFB020">${verifyUrl}</a><br/>It stays good for 24 hours.</p>
  <p style="color:rgba(255,255,255,0.28);font-size:12px;margin-top:32px">Transit TV, from Influence TV Network</p>
</div>`,
    text: `Confirm your Transit TV email: ${verifyUrl} (good for 24 hours)`,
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

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const button = (url: string, label: string) =>
  `<p><a href="${url}" style="display:inline-block;background:#FF2D2D;color:#fff;padding:10px 18px;text-decoration:none;font-weight:600">${label}</a></p>`;

const SUSPENSION_REASON: Record<string, string> = {
  non_payment: "the channel's plan hasn't been paid",
  content: "content on the channel breaks our content rules",
  terms: "the channel partner agreement was broken",
  other: "a problem the network team needs to sort out with you",
};

export function channelSuspendedEmail(channelName: string, reason: string, note: string | null, studioUrl: string) {
  const why = SUSPENSION_REASON[reason] ?? SUSPENSION_REASON.other;
  return {
    subject: `${channelName} is suspended on Influence TV`,
    html: wrap(
      `${esc(channelName)} is off the air`,
      `<p>Your channel has been suspended because ${why}.</p>
       ${note ? `<p style="color:rgba(255,255,255,0.72)">Note from the network: ${esc(note)}</p>` : ""}
       <p>While it's suspended, the channel is hidden from viewers, ads stop airing on it, payouts are held, and your studio is read-only.</p>
       ${reason === "non_payment" ? "<p>Pay your plan from the Plan tab and the channel comes back on its own.</p>" : "<p>Reply to this email if you'd like to talk it through or appeal.</p>"}
       ${button(studioUrl, "Open your studio")}`
    ),
    text: `${channelName} has been suspended on Influence TV because ${why}.${note ? ` Note: ${note}` : ""} Open your studio: ${studioUrl}`,
  };
}

export function channelRestoredEmail(channelName: string, studioUrl: string) {
  return {
    subject: `${channelName} is back on Influence TV`,
    html: wrap(`${esc(channelName)} is back on the air`, `<p>The suspension has been lifted. Your channel, ads and payouts are running again.</p>${button(studioUrl, "Open your studio")}`),
    text: `${channelName} is back on Influence TV. Open your studio: ${studioUrl}`,
  };
}

export function channelPaymentFailedEmail(channelName: string, days: number, action: string, studioUrl: string) {
  const then = action === "suspend" ? "the channel will be suspended" : "the channel will move to the free Partner plan";
  return {
    subject: `Payment failed for ${channelName}`,
    html: wrap(
      `We couldn't take your payment`,
      `<p>The payment for ${esc(channelName)}'s plan didn't go through. Please update your card within ${days} days, or ${then}.</p>${button(studioUrl, "Update your card")}`
    ),
    text: `The payment for ${channelName}'s plan failed. Update your card within ${days} days, or ${then}: ${studioUrl}`,
  };
}

export function channelApprovedEmail(channelName: string, channelUrl: string) {
  return {
    subject: `${channelName} is live on Influence TV`,
    html: wrap(`${esc(channelName)} is approved`, `<p>Your channel passed review and viewers can now find it on the website and TV apps.</p>${button(channelUrl, "See your channel")}`),
    text: `${channelName} is approved and live on Influence TV: ${channelUrl}`,
  };
}

export function channelChangesRequestedEmail(channelName: string, note: string, studioUrl: string) {
  return {
    subject: `Changes needed for ${channelName}`,
    html: wrap(`A few changes before ${esc(channelName)} goes live`, `<p>${esc(note)}</p><p>Make the changes, then submit again from your studio.</p>${button(studioUrl, "Open your studio")}`),
    text: `Changes needed for ${channelName}: ${note} Open your studio: ${studioUrl}`,
  };
}

export function applicationDeclinedEmail(name: string, note: string | null) {
  return {
    subject: "Your Influence TV channel application",
    html: wrap(
      `Thanks for applying, ${esc(name)}`,
      `<p>We're not able to offer you a channel on Influence TV right now.</p>${note ? `<p>${esc(note)}</p>` : ""}<p>You're welcome to apply again later.</p>`
    ),
    text: `Thanks for applying to Influence TV. We're not able to offer you a channel right now.${note ? ` ${note}` : ""}`,
  };
}

export function channelSubmittedAdminEmail(channelName: string, adminUrl: string) {
  return {
    subject: `${channelName} is ready for review`,
    html: wrap(`${esc(channelName)} is ready for review`, `<p>The channel finished setup and is waiting for your approval.</p>${button(adminUrl, "Review it")}`),
    text: `${channelName} is ready for review: ${adminUrl}`,
  };
}

export function channelStartedEmail(channelName: string, setupUrl: string) {
  return {
    subject: `Welcome to Influence TV: let's set up ${channelName}`,
    html: wrap(
      `${esc(channelName)} is started`,
      `<p>Thanks for bringing your channel to Influence TV. Setup takes about 15 minutes: your profile and art, your first video, a plan, and the partner agreement.</p><p>When you're done, send it in and our team reviews it before it goes public.</p>${button(setupUrl, "Continue setup")}`
    ),
    text: `${channelName} is started on Influence TV. Continue setup: ${setupUrl}`,
  };
}

export function setupReminderEmail(channelName: string, nextStep: string, done: number, total: number, setupUrl: string) {
  return {
    subject: `${channelName}: ${done} of ${total} setup steps done`,
    html: wrap(
      `Pick up where you left off`,
      `<p>${esc(channelName)} is ${done} of ${total} steps done. Next: <strong>${esc(nextStep)}</strong>.</p><p>Once setup is finished, our team reviews your channel and it goes live on the website and TV apps.</p>${button(setupUrl, "Continue setup")}`
    ),
    text: `${channelName} is ${done} of ${total} setup steps done. Next: ${nextStep}. Continue: ${setupUrl}`,
  };
}

const APP_STATUS_TEXT: Record<string, string> = {
  awaiting_payment: "is waiting for payment",
  paid: "is paid. Our team will start building it",
  building: "is being built",
  in_review: "is with the app stores for review",
  live: "is live in the app stores",
  canceled: "has been cancelled",
};

const APP_STATUS_SHORT: Record<string, string> = {
  awaiting_payment: "waiting for payment",
  paid: "order received",
  building: "now being built",
  in_review: "with the app stores for review",
  live: "your apps are live",
  canceled: "order cancelled",
};

export function whitelabelAppStatusEmail(appName: string, status: string, note: string | null, studioUrl: string) {
  const what = APP_STATUS_TEXT[status] ?? `is now ${status}`;
  return {
    subject: `${appName}: ${APP_STATUS_SHORT[status] ?? status}`,
    html: wrap(`${esc(appName)} ${esc(what)}`, `${note ? `<p>${esc(note)}</p>` : ""}${button(studioUrl, "See the details")}`),
    text: `${appName} ${what}.${note ? ` ${note}` : ""} Details: ${studioUrl}`,
  };
}
