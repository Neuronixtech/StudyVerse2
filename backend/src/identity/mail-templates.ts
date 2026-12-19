// Transactional identity emails: subject, plain text and a self-contained HTML version.
// No remote images, fonts or tracking: the HTML carries inline styles only, so opening a
// message reveals nothing to a third party. Every dynamic value is escaped before use.

export type MailKind =
  "EMAIL_VERIFICATION" | "PASSWORD_RESET" | "STAFF_INVITATION" | "INSTITUTION_INVITATION";

export interface IdentityMail {
  subject: string;
  text: string;
  html: string;
}

const BRAND = "Photon Educare";
const TAGLINE = "Conceive + Believe = Achieve";
const SUPPORT = "support@photoneducare.com";
// The site's own palette (frontend/src/app/globals.css): brand-600, brand-50, fg, line.
const COLOR = {
  brand: "#097f72",
  brandTint: "#eefbf8",
  text: "#0d1b2a",
  muted: "#4a5565",
  line: "#e5e3f1",
  page: "#f5f6f8",
};

const COPY: Record<
  MailKind,
  { subject: string; heading: string; intro: string; action: string; ignore: string }
> = {
  EMAIL_VERIFICATION: {
    subject: `Verify your ${BRAND} account`,
    heading: "Verify your email address",
    intro: `Thanks for signing up with ${BRAND}. Confirm your email address to finish creating your account and choose your password.`,
    action: "Verify email address",
    ignore: "If you did not sign up, you can ignore this email and no account will be created.",
  },
  PASSWORD_RESET: {
    subject: `Reset your ${BRAND} password`,
    heading: "Reset your password",
    intro: `We received a request to reset the password for your ${BRAND} account.`,
    action: "Reset password",
    ignore:
      "If you did not ask to reset your password, you can ignore this email. Your password will not change.",
  },
  STAFF_INVITATION: {
    subject: `You're invited to join ${BRAND}`,
    heading: `Join the ${BRAND} team`,
    intro: `You have been invited to join the ${BRAND} admin console as a staff member. Accept the invitation to set up your sign-in.`,
    action: "Accept invitation",
    ignore: "If you were not expecting this invitation, you can ignore this email.",
  },
  INSTITUTION_INVITATION: {
    subject: `Set up your institution's ${BRAND} account`,
    heading: "Set up your institution's sign-in",
    intro: `${BRAND} has created an institution account for this email address. Choose a password to finish setting up your sign-in.`,
    action: "Set your password",
    ignore:
      "If you were not expecting this invitation, you can ignore this email and no account will be created.",
  },
};

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Escapes text for HTML element content and quoted attribute values. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/** "24 hours", "30 minutes", "1 hour": the remaining lifetime, to the nearest unit. */
export function formatLifetime(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.round(minutes / 60);
  return `${hours} hour${hours === 1 ? "" : "s"}`;
}

export function renderIdentityMail(
  kind: MailKind,
  input: { link: string; recipient: string; expiresInMs: number },
): IdentityMail {
  const copy = COPY[kind];
  const lifetime = formatLifetime(input.expiresInMs);
  const expiry =
    kind === "STAFF_INVITATION" || kind === "INSTITUTION_INVITATION"
      ? `This invitation expires in ${lifetime} and can be used once.`
      : `This link expires in ${lifetime} and can be used once.`;
  const sentTo = `This email was sent to ${input.recipient}.`;
  const automated = `This is an automated message from ${BRAND}. Replies to this address are not monitored. For help, contact ${SUPPORT}.`;

  // The link is the last line of its paragraph so plain-text readers can copy it whole.
  const text = [
    BRAND,
    "",
    copy.heading,
    "",
    copy.intro,
    "",
    `${copy.action}:`,
    input.link,
    "",
    expiry,
    copy.ignore,
    "",
    "--",
    sentTo,
    automated,
    "",
  ].join("\n");

  const e = escapeHtml;
  const link = e(input.link);
  const font =
    "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${e(copy.subject)}</title>
</head>
<body style="margin:0;padding:0;background:${COLOR.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${e(copy.intro)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:${COLOR.page};">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background:#ffffff;border:1px solid ${COLOR.line};border-radius:12px;">
<tr><td style="padding:24px 32px;border-bottom:4px solid ${COLOR.brand};${font};">
<div style="font-size:20px;font-weight:800;color:${COLOR.brand};">${e(BRAND)}</div>
<div style="font-size:12px;color:${COLOR.muted};padding-top:2px;">${e(TAGLINE)}</div>
</td></tr>
<tr><td style="padding:32px;${font};color:${COLOR.text};font-size:16px;line-height:24px;">
<h1 style="margin:0 0 16px;font-size:22px;line-height:30px;color:${COLOR.text};">${e(copy.heading)}</h1>
<p style="margin:0 0 24px;">${e(copy.intro)}</p>
<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>
<td align="center" bgcolor="${COLOR.brand}" style="border-radius:8px;">
<a href="${link}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 28px;font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px;">${e(copy.action)}</a>
</td></tr></table>
<p style="margin:24px 0 8px;font-size:14px;color:${COLOR.muted};">Button not working? Copy and paste this link into your browser:</p>
<p style="margin:0 0 24px;padding:12px;background:${COLOR.brandTint};border-radius:8px;font-size:13px;line-height:20px;word-break:break-all;"><a href="${link}" target="_blank" rel="noopener" style="color:${COLOR.brand};">${link}</a></p>
<p style="margin:0 0 8px;font-size:14px;"><strong>${e(expiry)}</strong></p>
<p style="margin:0;font-size:14px;color:${COLOR.muted};">${e(copy.ignore)}</p>
</td></tr>
<tr><td style="padding:20px 32px;border-top:1px solid ${COLOR.line};${font};font-size:12px;line-height:18px;color:${COLOR.muted};">
<p style="margin:0 0 4px;">${e(sentTo)}</p>
<p style="margin:0;">${e(automated)}</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
`;
  return { subject: copy.subject, text, html };
}
