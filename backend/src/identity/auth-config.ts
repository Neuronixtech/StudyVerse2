export interface AuthConfig {
  origin: string;
  auditKey: string;
  smtpUrl: string;
  from: string;
  termsVersion: string;
  google?: { clientId: string; secret: string };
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
  if (!termsVersion || !/^[\w.-]{1,64}$/.test(termsVersion))
    throw new Error("Invalid AUTH_TERMS_VERSION");
  const { AUTH_GOOGLE_CLIENT_ID: clientId, AUTH_GOOGLE_SECRET: secret } = env;
  if (!!clientId !== !!secret)
    throw new Error("Google authentication requires AUTH_GOOGLE_CLIENT_ID and AUTH_GOOGLE_SECRET");
  return {
    origin,
    auditKey,
    smtpUrl,
    from,
    termsVersion,
    google: clientId && secret ? { clientId, secret } : undefined,
  };
}
