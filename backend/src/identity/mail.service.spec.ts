import nodemailer from "nodemailer";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../config/app-config.js";
import { PrismaService } from "../database/prisma.service.js";
import { readAuthConfig } from "./auth-config.js";
import { AuthMail } from "./mail.service.js";
import { escapeHtml, formatLifetime, renderIdentityMail, type MailKind } from "./mail-templates.js";
import { Sessions } from "./session.service.js";

// Identity emails rendered to real MIME by Nodemailer's in-memory stream transport:
// nothing connects to an SMTP server.

const env = {
  NODE_ENV: "development",
  AUTH_PUBLIC_ORIGIN: "http://localhost:8080",
  AUTH_AUDIT_KEY: "a".repeat(64),
  AUTH_SMTP_URL: "smtps://no-reply%40photoneducare.com:not-a-real-password@smtp.example.test:465",
  AUTH_MAIL_FROM: "no-reply@photoneducare.com",
  AUTH_TERMS_VERSION: "v1",
};
const proof = "A".repeat(43);
/** Undoes quoted-printable body encoding (ASCII), which wraps long lines with "=". */
const decoded = (message: string) =>
  message
    .replace(/=\n/g, "")
    .replace(/=([0-9A-F]{2})/g, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)));
const hour = 3_600_000;

describe("sender configuration", () => {
  it("keeps working without a display name", () => {
    expect(readAuthConfig(env)).toMatchObject({
      from: "no-reply@photoneducare.com",
      fromName: undefined,
    });
    expect(readAuthConfig({ ...env, AUTH_MAIL_FROM_NAME: "  " })?.fromName).toBeUndefined();
  });

  it("accepts and trims a display name", () => {
    expect(readAuthConfig({ ...env, AUTH_MAIL_FROM_NAME: " Photon Educare " })?.fromName).toBe(
      "Photon Educare",
    );
  });

  it.each([
    "Photon\r\nBcc: victim@example.test",
    "Photon\nEducare",
    "Photon <evil@example.test>",
    "Tab\there",
    "x".repeat(101),
  ])("refuses the display name %j", (name) => {
    expect(() => readAuthConfig({ ...env, AUTH_MAIL_FROM_NAME: name })).toThrow(
      "Invalid AUTH_MAIL_FROM_NAME",
    );
  });

  it("closes learner self-registration unless AUTH_LEARNER_SIGNUP=open", () => {
    expect(readAuthConfig(env)?.learnerSignup).toBe(false);
    expect(readAuthConfig({ ...env, AUTH_LEARNER_SIGNUP: "closed" })?.learnerSignup).toBe(false);
    expect(readAuthConfig({ ...env, AUTH_LEARNER_SIGNUP: "open" })?.learnerSignup).toBe(true);
    expect(() => readAuthConfig({ ...env, AUTH_LEARNER_SIGNUP: "yes" })).toThrow(
      "Invalid AUTH_LEARNER_SIGNUP",
    );
  });

  it.each([
    "Photon Educare <no-reply@photoneducare.com>",
    "no-reply",
    "no reply@photoneducare.com",
    "no-reply@photoneducare.com\r\nBcc: victim@example.test",
    "",
  ])("still requires a bare sender address, refusing %j", (from) => {
    expect(() => readAuthConfig({ ...env, AUTH_MAIL_FROM: from })).toThrow(
      "Invalid AUTH_MAIL_FROM",
    );
  });
});

describe("identity email templates", () => {
  const link = "http://localhost:8080/verify-email#token=" + proof;
  const render = (kind: MailKind, expiresInMs = 24 * hour) =>
    renderIdentityMail(kind, { link, recipient: "learner@example.test", expiresInMs });

  it.each([
    [
      "EMAIL_VERIFICATION",
      "Verify your Photon Educare account",
      "Verify email address",
      "24 hours",
    ],
    ["PASSWORD_RESET", "Reset your Photon Educare password", "Reset password", "30 minutes"],
    ["STAFF_INVITATION", "You're invited to join Photon Educare", "Accept invitation", "24 hours"],
    [
      "INSTITUTION_INVITATION",
      "Set up your institution's Photon Educare account",
      "Set your password",
      "24 hours",
    ],
  ] as const)(
    "renders %s with its subject, button and expiry",
    (kind, subject, action, lifetime) => {
      const mail = render(kind, kind === "PASSWORD_RESET" ? 30 * 60_000 : 24 * hour);
      expect(mail.subject).toBe(subject);
      expect(mail.text).toContain(`${action}:\n${link}\n`);
      expect(mail.text).toContain(`expires in ${lifetime} and can be used once.`);
      expect(mail.text).toContain("This is an automated message from Photon Educare.");
      expect(mail.html).toContain(`>${action}</a>`);
      expect(mail.html).toContain(`expires in ${lifetime} and can be used once.`);
      // The call to action and the copyable fallback both carry the same link.
      expect(mail.html.split(`href="${link}"`)).toHaveLength(3);
      expect(mail.html).toContain(`>${link}</a>`);
      expect(`${mail.subject}\n${mail.text}\n${mail.html}`).not.toMatch(/studyverse/i);
    },
  );

  it("loads nothing remote and carries no tracking", () => {
    const { html } = render("PASSWORD_RESET");
    expect(html).not.toMatch(/<img|<link|<script|url\(|@import|src=/i);
    expect([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual([link, link]);
  });

  it("is responsive: viewport, fluid width and a capped content column", () => {
    const { html } = render("EMAIL_VERIFICATION");
    expect(html).toContain('<meta name="viewport" content="width=device-width,initial-scale=1">');
    expect(html).toContain('width="100%"');
    expect(html).toContain("max-width:560px");
  });

  it("escapes dynamic values in the HTML", () => {
    const mail = renderIdentityMail("EMAIL_VERIFICATION", {
      link: 'http://localhost:8080/verify-email#token="><script>alert(1)</script>',
      recipient: "o'brien+<b>@example.test",
      expiresInMs: hour,
    });
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).not.toContain("<b>");
    expect(mail.html).toContain("o&#39;brien+&lt;b&gt;@example.test");
    expect(mail.html).toContain("#token=&quot;&gt;&lt;script&gt;");
    expect(escapeHtml(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&#39;");
  });

  it.each([
    [30 * 60_000, "30 minutes"],
    [29.6 * 60_000, "30 minutes"],
    [60_000, "1 minute"],
    [0, "1 minute"],
    [hour, "1 hour"],
    [24 * hour - 90_000, "24 hours"],
    [7 * hour + 10 * 60_000, "7 hours"],
  ])("states a lifetime of %d ms as %s", (ms, text) => {
    expect(formatLifetime(ms)).toBe(text);
  });
});

/** A real AuthMail over real configuration. The database client never connects here. */
function mailer(extra: Record<string, string> = {}) {
  const config = loadConfig({
    ...env,
    ...extra,
    DATABASE_URL: "postgresql://unused:unused@127.0.0.1:1/unused",
  });
  return new AuthMail(new Sessions(new PrismaService(config), config));
}

describe("AuthMail.deliver", () => {
  let sent: string[];
  beforeEach(() => {
    sent = [];
    const real = nodemailer.createTransport.bind(nodemailer);
    vi.spyOn(nodemailer, "createTransport").mockImplementation(() => {
      const transport = real({ streamTransport: true, buffer: true, newline: "unix" });
      const send = transport.sendMail.bind(transport);
      return Object.assign(transport, {
        sendMail: async (options: Parameters<typeof send>[0]) => {
          const info = await send(options);
          sent.push(Buffer.isBuffer(info.message) ? info.message.toString("utf8") : "");
          return info;
        },
      });
    });
  });
  it("sends a multipart text and HTML email from the named sender", async () => {
    await mailer({ AUTH_MAIL_FROM_NAME: "Photon Educare" }).deliver(
      "learner@example.test",
      "/reset-password",
      proof,
      {
        kind: "PASSWORD_RESET",
        expiresAt: new Date(Date.now() + 30 * 60_000),
      },
    );
    expect(sent).toHaveLength(1);
    const message = sent[0];
    expect(message).toMatch(/^From: Photon Educare <no-reply@photoneducare\.com>$/m);
    expect(message).toMatch(/^To: learner@example\.test$/m);
    expect(message).toMatch(/^Subject: Reset your Photon Educare password$/m);
    expect(message).toContain("Content-Type: multipart/alternative");
    expect(message).toContain("Content-Type: text/plain");
    expect(message).toContain("Content-Type: text/html");
    // The token travels only in the link's fragment.
    expect(decoded(message)).toContain("http://localhost:8080/reset-password#token=" + proof);
    expect(message).toContain("30 minutes");
    expect(message).not.toContain("not-a-real-password");
  });

  it("keeps a bare From address when no display name is configured", async () => {
    await mailer().deliver("staff@example.test", "/admin/invite", proof, {
      kind: "STAFF_INVITATION",
      expiresAt: new Date(Date.now() + 24 * hour),
    });
    expect(sent[0]).toMatch(/^From: no-reply@photoneducare\.com$/m);
    expect(sent[0]).toMatch(/^Subject: You're invited to join Photon Educare$/m);
    expect(decoded(sent[0])).toContain("http://localhost:8080/admin/invite#token=" + proof);
  });

  it("encodes a display name that needs quoting instead of splicing it into the header", async () => {
    await mailer({ AUTH_MAIL_FROM_NAME: 'Photon "Educare", Pune' }).deliver(
      "learner@example.test",
      "/verify-email",
      proof,
      {
        kind: "EMAIL_VERIFICATION",
        expiresAt: new Date(Date.now() + 24 * hour),
      },
    );
    const from = /^From: (.+)$/m.exec(sent[0])?.[1];
    expect(from).toBe('"Photon \\"Educare\\", Pune" <no-reply@photoneducare.com>');
  });
});
