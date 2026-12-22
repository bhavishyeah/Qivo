/**
 * Email service abstraction.
 *
 * In development (no RESEND_API_KEY set), emails are logged to the console.
 * In production, set RESEND_API_KEY and EMAIL_FROM to send real emails via Resend.
 */

type EmailPayload = {
  to: string;
  subject: string;
  html: string;
  text: string;
};

// Read env at call time, not module load time
function getResendKey(): string | undefined {
  return process.env.RESEND_API_KEY;
}

function getEmailFrom(): string {
  return process.env.EMAIL_FROM || "Qivo Forms <onboarding@resend.dev>";
}

function getWebUrl(): string {
  return process.env.WEB_URL || "http://localhost:5173";
}

async function sendViaResend(payload: EmailPayload): Promise<void> {
  const apiKey = getResendKey();
  if (!apiKey) {
    throw new Error("RESEND_API_KEY is not configured");
  }

  const body = JSON.stringify({
    from: getEmailFrom(),
    to: [payload.to],
    subject: payload.subject,
    html: payload.html,
    text: payload.text,
  });

  console.log(`[email] Sending via Resend to ${payload.to}...`);

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body,
  });

  const responseText = await response.text();

  if (!response.ok) {
    console.error(`[email] Resend failed (${response.status}): ${responseText}`);
    throw new Error(`Email delivery failed (${response.status}): ${responseText}`);
  }

  console.log(`[email] Sent successfully: ${responseText}`);
}

function logToConsole(payload: EmailPayload): void {
  console.log("\n========== [DEV EMAIL] ==========");
  console.log(`To:      ${payload.to}`);
  console.log(`Subject: ${payload.subject}`);
  console.log(`Text:\n${payload.text}`);
  console.log("=================================\n");
}

/**
 * Send an email. Falls back to console logging when no provider is configured.
 * Never throws to the caller — email failures should not break the request flow.
 */
export async function sendEmail(payload: EmailPayload): Promise<void> {
  try {
    if (getResendKey()) {
      await sendViaResend(payload);
    } else {
      logToConsole(payload);
    }
  } catch (error) {
    // Log but don't propagate — a failed email should not crash the request
    console.error("[email] Failed to send:", error);
  }
}

// ---- Email templates ----

function layout(title: string, body: string): string {
  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f4f7fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <div style="max-width:560px;margin:40px auto;background:#ffffff;border-radius:16px;padding:40px;box-shadow:0 8px 40px rgba(30,64,175,0.08);">
      <p style="color:#2563eb;font-size:12px;font-weight:800;letter-spacing:0.16em;text-transform:uppercase;margin:0 0 16px;">Qivo Forms</p>
      <h1 style="color:#111827;font-size:26px;margin:0 0 16px;">${title}</h1>
      ${body}
      <hr style="border:none;border-top:1px solid #eef2f7;margin:32px 0;" />
      <p style="color:#94a3b8;font-size:13px;margin:0;">If you didn't request this, you can safely ignore this email.</p>
    </div>
  </body>
</html>`;
}

function button(url: string, label: string): string {
  return `<a href="${url}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:13px 24px;border-radius:10px;font-weight:700;margin:8px 0;">${label}</a>`;
}

export async function sendPasswordResetEmail(to: string, token: string) {
  const webUrl = getWebUrl();
  const resetUrl = `${webUrl}/reset-password?token=${token}`;

  await sendEmail({
    to,
    subject: "Reset your Qivo password",
    html: layout(
      "Reset your password",
      `<p style="color:#475569;font-size:15px;line-height:1.6;">We received a request to reset your password. Click the button below to choose a new one. This link expires in 1 hour.</p>
       ${button(resetUrl, "Reset password")}
       <p style="color:#94a3b8;font-size:13px;margin-top:16px;">Or copy this link: ${resetUrl}</p>`,
    ),
    text: `Reset your Qivo password by visiting: ${resetUrl}\n\nThis link expires in 1 hour.`,
  });
}

export async function sendVerificationEmail(to: string, token: string) {
  const webUrl = getWebUrl();
  const verifyUrl = `${webUrl}/verify-email?token=${token}`;

  await sendEmail({
    to,
    subject: "Verify your Qivo email",
    html: layout(
      "Verify your email",
      `<p style="color:#475569;font-size:15px;line-height:1.6;">Please confirm your email address to secure your account. This link expires in 24 hours.</p>
       ${button(verifyUrl, "Verify email")}
       <p style="color:#94a3b8;font-size:13px;margin-top:16px;">Or copy this link: ${verifyUrl}</p>`,
    ),
    text: `Verify your Qivo email by visiting: ${verifyUrl}\n\nThis link expires in 24 hours.`,
  });
}

export async function sendAccountDeletedEmail(to: string) {
  await sendEmail({
    to,
    subject: "Your Qivo account has been deleted",
    html: layout(
      "Your account has been deleted",
      `<p style="color:#475569;font-size:15px;line-height:1.6;">Your Qivo account and the workspaces you solely owned have been permanently deleted. If this was not you, please contact support right away.</p>`,
    ),
    text: "Your Qivo account and the workspaces you solely owned have been permanently deleted. If this was not you, please contact support right away.",
  });
}
export async function sendTeamInviteEmail(
  to: string,
  workspaceName: string,
  inviterName: string,
) {
  const webUrl = getWebUrl();
  await sendEmail({
    to,
    subject: `${inviterName} added you to ${workspaceName} on Qivo`,
    html: layout(
      "You've been added to a team",
      `<p style="color:#475569;font-size:15px;line-height:1.6;">${inviterName} added you to the <strong>${workspaceName}</strong> workspace on Qivo Forms.</p>
       ${button(`${webUrl}/login`, "Open Qivo")}`,
    ),
    text: `${inviterName} added you to ${workspaceName} on Qivo. Log in at ${webUrl}/login`,
  });
}

type FormShareRole = "RESPONDER" | "EDITOR" | "VIEWER";

// Keeps the invite copy consistent across the two form-share templates.
const roleLabel: Record<FormShareRole, string> = {
  EDITOR: "editor",
  VIEWER: "viewer",
  RESPONDER: "responder",
};
const roleVerb: Record<FormShareRole, string> = {
  EDITOR: "edit",
  VIEWER: "view responses for",
  RESPONDER: "respond to",
};

/**
 * Invite a NEW user (no account yet) to a shared form. Links to the signup page
 * carrying the invite token so the acceptance flow can resume post-signup.
 */
export async function sendFormShareInviteEmail(
  to: string,
  opts: {
    inviterName: string;
    formTitle: string;
    role: FormShareRole;
    token: string;
  },
): Promise<void> {
  const webUrl = getWebUrl();
  const signupUrl = `${webUrl}/signup?invite=${opts.token}`;

  await sendEmail({
    to,
    subject: `${opts.inviterName} invited you to ${roleVerb[opts.role]} the form "${opts.formTitle}" on Qivo`,
    html: layout(
      "You've been invited to a form",
      `<p style="color:#475569;font-size:15px;line-height:1.6;">${opts.inviterName} invited you to ${roleLabel[opts.role]} the form <strong>${opts.formTitle}</strong> on Qivo Forms. Create your account to accept:</p>
       ${button(signupUrl, "Accept invite")}
       <p style="color:#94a3b8;font-size:13px;margin-top:16px;">Or copy this link: ${signupUrl}</p>`,
    ),
    text: `${opts.inviterName} invited you to ${roleVerb[opts.role]} the form "${opts.formTitle}" on Qivo. Create your account to accept: ${signupUrl}`,
  });
}

/**
 * Notify an EXISTING user that a form was shared with them. Links straight to
 * the role-appropriate destination (edit / responses / public form).
 */
export async function sendFormShareExistingUserEmail(
  to: string,
  opts: {
    inviterName: string;
    formTitle: string;
    role: FormShareRole;
    slug: string;
    formId: string;
  },
): Promise<void> {
  const webUrl = getWebUrl();
  const link =
    opts.role === "EDITOR"
      ? `${webUrl}/forms/${opts.formId}/edit`
      : opts.role === "VIEWER"
        ? `${webUrl}/forms/${opts.formId}/responses`
        : `${webUrl}/f/${opts.slug}`;
  const buttonLabel =
    opts.role === "EDITOR"
      ? "Open form editor"
      : opts.role === "VIEWER"
        ? "View responses"
        : "Open form";

  await sendEmail({
    to,
    subject: `You've been given ${roleLabel[opts.role]} access to "${opts.formTitle}" on Qivo`,
    html: layout(
      "A form was shared with you",
      `<p style="color:#475569;font-size:15px;line-height:1.6;">${opts.inviterName} gave you ${roleLabel[opts.role]} access to the form <strong>${opts.formTitle}</strong> on Qivo Forms.</p>
       ${button(link, buttonLabel)}
       <p style="color:#94a3b8;font-size:13px;margin-top:16px;">Or copy this link: ${link}</p>`,
    ),
    text: `${opts.inviterName} gave you ${roleLabel[opts.role]} access to "${opts.formTitle}" on Qivo. Open it: ${link}`,
  });
}

/**
 * Notify a form OWNER immediately that a new response arrived. Fire-and-forget
 * from the submit path; links to the form's responses dashboard.
 */
export async function sendNewResponseNotificationEmail(
  to: string,
  opts: { formTitle: string; formId: string },
): Promise<void> {
  const webUrl = getWebUrl();
  const link = `${webUrl}/forms/${opts.formId}/responses`;

  await sendEmail({
    to,
    subject: `New response to "${opts.formTitle}"`,
    html: layout(
      "You have a new response",
      `<p style="color:#475569;font-size:15px;line-height:1.6;">Someone just submitted a response to your form <strong>${opts.formTitle}</strong> on Qivo Forms.</p>
       ${button(link, "View responses")}
       <p style="color:#94a3b8;font-size:13px;margin-top:16px;">Or copy this link: ${link}</p>`,
    ),
    text: `You have a new response to "${opts.formTitle}" on Qivo. View responses: ${link}`,
  });
}

/**
 * Daily digest to a form OWNER summarizing how many responses arrived in the
 * last 24 hours. Sent by the scheduled sweep (at most once per ~24h per form).
 */
export async function sendResponseDigestEmail(
  to: string,
  opts: { formTitle: string; formId: string; count: number },
): Promise<void> {
  const webUrl = getWebUrl();
  const link = `${webUrl}/forms/${opts.formId}/responses`;
  const plural = opts.count === 1 ? "response" : "responses";

  await sendEmail({
    to,
    subject: `${opts.count} new ${plural} to "${opts.formTitle}"`,
    html: layout(
      "Your daily response digest",
      `<p style="color:#475569;font-size:15px;line-height:1.6;">Your form <strong>${opts.formTitle}</strong> received <strong>${opts.count}</strong> new ${plural} in the last 24 hours.</p>
       ${button(link, "View responses")}
       <p style="color:#94a3b8;font-size:13px;margin-top:16px;">Or copy this link: ${link}</p>`,
    ),
    text: `Your form "${opts.formTitle}" received ${opts.count} new ${plural} in the last 24 hours. View responses: ${link}`,
  });
}

/**
 * Confirmation email to the RESPONDENT after they submit. The `answers` list
 * arrives pre-sanitized/pre-escaped (plain strings) from the submit path — this
 * function only lays them out.
 */
export async function sendResponseConfirmationEmail(
  to: string,
  opts: {
    formTitle: string;
    formId: string;
    slug: string;
    answers: Array<{ label: string; value: string }>;
  },
): Promise<void> {
  const webUrl = getWebUrl();
  const link = `${webUrl}/f/${opts.slug}`;

  const answersHtml =
    opts.answers.length > 0
      ? `<div style="margin:16px 0;border:1px solid #eef2f7;border-radius:12px;padding:16px;">${opts.answers
          .map(
            (a) =>
              `<p style="margin:0 0 10px;color:#475569;font-size:14px;line-height:1.5;"><strong style="color:#111827;">${a.label}:</strong> ${a.value}</p>`,
          )
          .join("")}</div>`
      : "";

  const answersText =
    opts.answers.length > 0
      ? `\n\nYour answers:\n${opts.answers
          .map((a) => `${a.label}: ${a.value}`)
          .join("\n")}`
      : "";

  await sendEmail({
    to,
    subject: `Thanks for your response to "${opts.formTitle}"`,
    html: layout(
      "Thanks for your response",
      `<p style="color:#475569;font-size:15px;line-height:1.6;">We received your response to <strong>${opts.formTitle}</strong>. Thank you!</p>
       ${answersHtml}
       ${button(link, "Open form")}`,
    ),
    text: `Thanks for your response to "${opts.formTitle}".${answersText}\n\nOpen form: ${link}`,
  });
}

/**
 * Resume-link email for the partial-save ("resume later") flow. Best-effort:
 * sendEmail never throws and console-logs when RESEND_API_KEY is unset, so this
 * no-ops gracefully. The resume link is ALWAYS also shown on-screen by the
 * public form — email is purely additive (Resend only delivers to the account
 * owner until a domain is verified).
 */
export async function sendResumeLinkEmail(
  to: string,
  opts: { formTitle: string; slug: string; token: string },
): Promise<void> {
  const webUrl = getWebUrl();
  const link = `${webUrl}/f/${opts.slug}?resume=${encodeURIComponent(opts.token)}`;

  await sendEmail({
    to,
    subject: `Resume your response to "${opts.formTitle}"`,
    html: layout(
      "Pick up where you left off",
      `<p style="color:#475569;font-size:15px;line-height:1.6;">You saved your progress on <strong>${opts.formTitle}</strong>. Use the link below to continue where you left off. It works for 30 days.</p>
       ${button(link, "Resume form")}
       <p style="color:#94a3b8;font-size:13px;line-height:1.5;">Or copy this link: ${link}</p>`,
    ),
    text: `Resume your response to "${opts.formTitle}": ${link}\n\nThis link works for 30 days.`,
  });
}


/**
 * Subscription receipt email sent to the org owner after a successful charge.
 * Wrap in try/catch — email failure must not cause the webhook to return non-200.
 */
export async function sendSubscriptionReceiptEmail(
  to: string,
  opts: { orgName: string; amount: number; nextBillingDate: Date },
): Promise<void> {
  const webUrl = getWebUrl();
  const nextDate = opts.nextBillingDate.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  await sendEmail({
    to,
    subject: "Payment received \u2013 Qivo for Institutions",
    html: layout(
      "Payment received",
      `<p style="color:#475569;font-size:15px;line-height:1.6;">
        Your institution plan payment of <strong>\u20B9${opts.amount}</strong> for
        <strong>${opts.orgName}</strong> was received successfully.
       </p>
       <p style="color:#475569;font-size:15px;line-height:1.6;">
        Your plan is active until <strong>${nextDate}</strong>.
       </p>
       <p style="color:#475569;font-size:15px;line-height:1.6;">
        This is a subscription charged by Razorpay. To cancel, contact support or
        visit your Razorpay account.
       </p>
       ${button(`${webUrl}/organisations/mine`, "View organisation")}`,
    ),
    text: `Payment received \u2013 Qivo for Institutions\n\nYour institution plan payment of \u20B9${opts.amount} for ${opts.orgName} was received. Your plan is active until ${nextDate}.\n\nThis is a subscription charged by Razorpay. To cancel, contact support.\n\nView organisation: ${webUrl}/organisations/mine`,
  });
}

/**
 * Pass activation email sent to the user after their one-time Qivo Pass purchase.
 * Wrap in try/catch — email failure must not cause the webhook to return non-200.
 */
export async function sendPassActivationEmail(
  to: string,
  opts: { activationDate: Date },
): Promise<void> {
  const webUrl = getWebUrl();
  const activatedOn = opts.activationDate.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  await sendEmail({
    to,
    subject: "Qivo Pass activated",
    html: layout(
      "Qivo Pass activated",
      `<p style="color:#475569;font-size:15px;line-height:1.6;">
        Your Qivo Pass was activated on <strong>${activatedOn}</strong>.
       </p>
       <p style="color:#475569;font-size:15px;line-height:1.6;">
        Your Qivo Pass is now active. You now have access to unlimited forms, responses,
        and all Pro features including payment collection and webhooks.
       </p>
       ${button(`${webUrl}/plans`, "See what\u2019s unlocked")}`,
    ),
    text: `Qivo Pass activated\n\nYour Qivo Pass was activated on ${activatedOn}. You now have access to unlimited forms, responses, and all Pro features.\n\nSee plans: ${webUrl}/plans`,
  });
}
/**
 * Billing notice for institution plan OWNER/ADMIN members. Honest about billing:
 * nothing here says online payment is available; the recipient contacts the
 * Qivo team. Reaches only verified addresses until the sending domain is set
 * up (the in-app notification is the reliable channel).
 */
export async function sendBillingNoticeEmail(
  to: string,
  opts: {
    kind: "DUE_SOON" | "GRACE" | "LAPSED";
    orgName: string;
    paidUntil: Date | null;
    graceEndsAt: Date | null;
  },
): Promise<void> {
  const d = (x: Date | null) =>
    x ? x.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";
  const webUrl = getWebUrl();
  const link = `${webUrl}/organisations/mine`;
  let subject: string;
  let body: string;
  switch (opts.kind) {
    case "DUE_SOON":
      subject = `Your institution plan for "${opts.orgName}" ends on ${d(opts.paidUntil)}`;
      body = `Your institution plan period for <strong>${opts.orgName}</strong> ends on <strong>${d(opts.paidUntil)}</strong>. Please contact the Qivo team to extend it. Billing opens soon.`;
      break;
    case "GRACE":
      subject = `Your institution plan for "${opts.orgName}" is past due`;
      body = `Your institution plan for <strong>${opts.orgName}</strong> is past due. Everything keeps working until <strong>${d(opts.graceEndsAt)}</strong>. Please contact the Qivo team to extend it.`;
      break;
    default:
      subject = `Your institution plan for "${opts.orgName}" has lapsed`;
      body = `Your institution plan for <strong>${opts.orgName}</strong> has lapsed. Creating new forms and enabling payments is paused. Your published forms are still live and your responses are safe. Please contact the Qivo team to renew.`;
      break;
  }
  await sendEmail({
    to,
    subject,
    html: layout(
      "Institution billing notice",
      `<p style="color:#475569;font-size:15px;line-height:1.6;">${body}</p>
       ${button(link, "View organisation status")}
       <p style="color:#94a3b8;font-size:13px;margin-top:16px;">Or copy this link: ${link}</p>`,
    ),
    text: `${body.replace(/<[^>]+>/g, "")}\n\nView status: ${link}`,
  });
}

/**
 * True only when a real provider is configured and the sender is not the shared
 * Resend test address (onboarding@resend.dev can only reach the account owner).
 * Used to make optional emails a silent no-op until the domain is verified.
 */
export function isEmailDomainVerified(): boolean {
  if (!getResendKey()) return false;
  const from = getEmailFrom().toLowerCase();
  return !from.includes("resend.dev");
}

/**
 * Weekly platform admin billing digest. Best-effort: a no-op until the email
 * domain is verified, and it never throws.
 */
export async function sendAdminBillingDigestEmail(
  to: string,
  c: {
    summary: {
      states: Record<"TRIAL" | "ACTIVE" | "GRACE" | "LAPSED" | "WAIVED", number>;
      estimatedMrrInr: number;
      newPassPurchases30d: number;
      passHolders: number;
    };
    renewals: number;
    lapsed: number;
  },
): Promise<void> {
  try {
    if (!isEmailDomainVerified()) return;
    const s = c.summary.states;
    const link = `${getWebUrl()}/admin?tab=billing`;
    const lines = [
      `Renewals due in the next 14 days: ${c.renewals}`,
      `In grace or lapsed: ${s.GRACE + s.LAPSED} (${s.GRACE} grace, ${s.LAPSED} lapsed)`,
      `Active institutions: ${s.ACTIVE} (estimated Rs ${c.summary.estimatedMrrInr} per month)`,
      `New Pass purchases in the last 30 days: ${c.summary.newPassPurchases30d}`,
    ];
    await sendEmail({
      to,
      subject: "Qivo weekly billing digest",
      html: layout(
        "Weekly billing digest",
        `<ul style="color:#475569;font-size:15px;line-height:1.7;padding-left:20px;">${lines.map((l) => `<li>${l}</li>`).join("")}</ul>
       ${button(link, "Open the Billing tab")}`,
      ),
      text: `Weekly billing digest\n\n${lines.join("\n")}\n\nOpen the Billing tab: ${link}`,
    });
  } catch (error) {
    console.error("[email] Admin digest failed:", error);
  }
}