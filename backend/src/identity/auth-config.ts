export interface AuthConfig {
  origin: string;
  auditKey: string;
  smtpUrl: string;
  from: string;
  /** Display name shown with `from`, such as "Photon Educare". Optional. */
  fromName?: string;
  termsVersion: string;
  google?: { clientId: string; secret: string };
  /**
   * Learner self-registration (email sign-up and first-time Google sign-in). Closed by
   * default: the institutional release creates accounts only by invitation. The learner
   * edition and its regression tests set AUTH_LEARNER_SIGNUP=open.
   */
  learnerSignup: boolean;
}

export function readAuthConfig(env: NodeJS.ProcessEnv): AuthConfig | undefined {
  const keys = Object.keys(env).filter((k) => k.startsWith("AUTH_") && env[k]);
  if (!keys.length) return undefined;
  const {
    AUTH_PUBLIC_ORIGIN: origin,
    AUTH_AUDIT_KEY: auditKey,
    AUTH_SMTP_URL: smtpUrl,
    AUTH_MAIL_FROM: from,
    AUTH_TERMS_VERSION: termsVersion,
  } = env;
  const local = env.NODE_ENV !== "production";
  if (
    !origin ||
    !URL.canParse(origin) ||
    new URL(origin).origin !== origin ||
    !(
      origin.startsWith("https://") ||
      (local && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))
    )
  )
    throw new Error("Invalid AUTH_PUBLIC_ORIGIN");
  if (!auditKey || !/^[0-9a-f]{64}$/i.test(auditKey)) throw new Error("Invalid AUTH_AUDIT_KEY");
  if (
    !smtpUrl ||
    !URL.canParse(smtpUrl) ||
    !(local ? ["smtp:", "smtps:"] : ["smtps:"]).includes(new URL(smtpUrl).protocol)
  )
    throw new Error("Invalid AUTH_SMTP_URL");
  if (!from || !/^[^\s@<>]+@[^\s@<>]+$/.test(from)) throw new Error("Invalid AUTH_MAIL_FROM");
  // Optional display name. Control characters (including CR and LF) and angle brackets are
  // refused so the value can never alter the From header; Nodemailer does the quoting.
  const fromName = env.AUTH_MAIL_FROM_NAME?.trim() || undefined;
  if (fromName && (fromName.length > 100 || /[\p{Cc}<>]/u.test(fromName)))
    throw new Error("Invalid AUTH_MAIL_FROM_NAME");
  if (!termsVersion || !/^[\w.-]{1,64}$/.test(termsVersion))
    throw new Error("Invalid AUTH_TERMS_VERSION");
  const signup = env.AUTH_LEARNER_SIGNUP?.trim() || "closed";
  if (signup !== "open" && signup !== "closed") throw new Error("Invalid AUTH_LEARNER_SIGNUP");
  const { AUTH_GOOGLE_CLIENT_ID: clientId, AUTH_GOOGLE_SECRET: secret } = env;
  if (!!clientId !== !!secret)
    throw new Error("Google authentication requires AUTH_GOOGLE_CLIENT_ID and AUTH_GOOGLE_SECRET");
  return {
    origin,
    auditKey,
    smtpUrl,
    from,
    fromName,
    termsVersion,
    google: clientId && secret ? { clientId, secret } : undefined,
    learnerSignup: signup === "open",
  };
}
