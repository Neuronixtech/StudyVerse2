import {
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import * as oidc from "openid-client";
import type { Request } from "express";
import { Sessions } from "./session.service.js";
import { digest, isProof, lockUser, minute, normalizeEmail, randomProof } from "./security.js";
import type { GoogleDto } from "./auth.dto.js";
import { learnerReturnPath } from "./return-path.js";

/**
 * Why a Google sign-in ended without a session. Only these identifiers ever reach the
 * browser (as ?google=<code>); details stay in the server log.
 */
export const GOOGLE_FAILURES = [
  "cancelled",
  "account_exists",
  "expired",
  "invalid",
  "terms",
  "unavailable",
  "failed",
  "closed",
] as const;
export type GoogleFailureCode = (typeof GOOGLE_FAILURES)[number];

export class GoogleFailure extends Error {
  constructor(
    readonly code: GoogleFailureCode,
    /** The flow's intent once its transaction is known: decides where the browser returns. */
    readonly intent?: string,
  ) {
    super("Google sign-in failed: " + code);
    this.name = "GoogleFailure";
  }
}

// Google's authorization error codes (RFC 6749 §4.1.2.1) that mean "try again later".
const UPSTREAM_BUSY = new Set(["temporarily_unavailable", "server_error"]);

/** A network failure or a 5xx answer from Google, as opposed to a rejected request. */
function upstreamUnavailable(error: unknown) {
  if (error instanceof TypeError) return true;
  if (error instanceof oidc.ResponseBodyError)
    return error.status >= 500 || UPSTREAM_BUSY.has(error.error);
  const cause: unknown = error instanceof Error ? error.cause : undefined;
  return cause instanceof Response && cause.status >= 500;
}

@Injectable()
export class GoogleIdentity {
  private configuration?: oidc.Configuration;
  constructor(@Inject(Sessions) private readonly sessions: Sessions) {}
  private async provider() {
    const google = this.sessions.settings.google;
    if (!google) throw unavailable();
    if (!this.configuration) {
      this.configuration = await oidc.discovery(
        new URL("https://accounts.google.com"),
        google.clientId,
        google.secret,
      );
      oidc.enableNonRepudiationChecks(this.configuration);
    }
    return this.configuration;
  }
  private get callback() {
    return this.sessions.settings.origin + "/api/v1/auth/google/callback";
  }
  async begin(req: Request, input: GoogleDto) {
    const returnTo = input.returnTo === undefined ? null : learnerReturnPath(input.returnTo);
    if (input.returnTo !== undefined && !returnTo)
      throw new BadRequestException({
        message: "The page to return to is not valid.",
        code: "invalid_return_path",
      });
    const config = await this.provider().catch((error: unknown) => {
      throw error instanceof ServiceUnavailableException ? error : unavailable();
    });
    const state = randomProof(),
      browser = randomProof(),
      verifier = oidc.randomPKCECodeVerifier(),
      nonce = oidc.randomNonce();
    const link =
      input.intent !== "login"
        ? await this.sessions.current(
            this.sessions.db,
            req,
            input.intent === "link" ? "recent" : "session",
          )
        : null;
    if (input.termsVersion && input.termsVersion !== this.sessions.settings.termsVersion)
      throw new BadRequestException({
        message: "Our Terms of Use have changed. Reload the page and try again.",
        code: "terms_outdated",
      });
    await this.sessions.db.oidcTransaction.create({
      data: {
        stateHash: digest(state),
        browserHash: digest(browser),
        verifier,
        nonce,
        linkSessionId: link?.session.id,
        intent: input.intent,
        termsVersion: input.termsVersion,
        expiresAt: new Date(Date.now() + 10 * minute),
      },
    });
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: this.callback,
      response_type: "code",
      scope: "openid email profile",
      code_challenge_method: "S256",
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      state,
      nonce,
      ...(input.intent === "reauthenticate" ? { max_age: "0", prompt: "login" } : {}),
    });
    return { browser, authorizationUrl: url.href, returnTo };
  }
  /**
   * Completes the callback and issues a session, or throws GoogleFailure. No session or
   * account change happens on any failure path.
   */
  async finish(req: Request, browser: string) {
    const state = req.query.state;
    // The flow cookie lasts as long as the flow, so a missing cookie usually means it
    // took too long or started in another browser.
    if (!browser) throw new GoogleFailure("expired");
    if (typeof state !== "string" || !isProof(state)) throw new GoogleFailure("invalid");
    const db = this.sessions.db;
    // Single use: the flow is consumed even when it has expired or Google reports an error.
    const txn = await db.$transaction(async (tx) => {
      const where = { stateHash: digest(state), browserHash: digest(browser) };
      const saved = await tx.oidcTransaction.findFirst({ where });
      if (!saved || !(await tx.oidcTransaction.deleteMany({ where })).count) return null;
      return saved;
    });
    if (!txn) throw new GoogleFailure("invalid");
    if (txn.expiresAt <= new Date()) throw new GoogleFailure("expired", txn.intent);
    const reported = req.query.error;
    if (reported !== undefined)
      throw new GoogleFailure(
        reported === "access_denied"
          ? "cancelled"
          : typeof reported === "string" && UPSTREAM_BUSY.has(reported)
            ? "unavailable"
            : "failed",
        txn.intent,
      );
    const url = new URL(this.callback);
    url.search = new URL(req.originalUrl, "https://local.invalid").search;
    const config = await this.provider().catch(() => {
      throw new GoogleFailure("unavailable", txn.intent);
    });
    const tokens = await oidc
      .authorizationCodeGrant(config, url, {
        pkceCodeVerifier: txn.verifier,
        expectedNonce: txn.nonce,
        expectedState: state,
        idTokenExpected: true,
        ...(txn.intent === "reauthenticate" ? { maxAge: 60 } : {}),
      })
      .catch((error: unknown) => {
        throw new GoogleFailure(upstreamUnavailable(error) ? "unavailable" : "failed", txn.intent);
      });
    const refuse = (code: GoogleFailureCode = "failed") => new GoogleFailure(code, txn.intent);
    const claims = tokens.claims();
    if (
      !claims ||
      typeof claims.email !== "string" ||
      claims.email.length > 320 ||
      claims.email_verified !== true ||
      !claims.sub ||
      claims.sub.length > 255
    )
      throw refuse();
    const email = normalizeEmail(claims.email);
    const issued = db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${email}, 4321))`;
      const where = {
        provider_providerSubject: { provider: "GOOGLE" as const, providerSubject: claims.sub },
      };
      const account = await tx.oAuthAccount.findUnique({ where });
      let id = account?.userId;
      let admin = false;
      let bound: Date | undefined;
      let adminVerifiedAt: Date | undefined;
      if (txn.linkSessionId) {
        const principal = await this.sessions.current(
          tx,
          req,
          txn.intent === "link" ? "recent" : "session",
          true,
        );
        if (
          principal.session.id !== txn.linkSessionId ||
          (account && account.userId !== principal.user.id)
        )
          throw refuse();
        if (txn.intent === "reauthenticate" && !account) throw refuse();
        if (!account && principal.user.normalizedEmail !== email) throw refuse();
        id = principal.user.id;
        admin = principal.session.administrative;
        if (admin) {
          if (txn.intent === "reauthenticate") throw refuse();
          adminVerifiedAt = principal.session.authenticatedAt;
        }
        bound = principal.session.expiresAt;
      } else if (!account) {
        // A first Google sign-in registers a learner: refused while self-registration is
        // closed. Existing accounts already linked to Google still sign in above.
        if (!this.sessions.settings.learnerSignup) throw refuse("closed");
        if (!txn.termsVersion || txn.termsVersion !== this.sessions.settings.termsVersion)
          throw refuse("terms");
        // Never link an existing account by matching email: the owner links Google
        // explicitly from a signed-in session.
        if (await tx.user.findUnique({ where: { normalizedEmail: email } }))
          throw refuse("account_exists");
        const user = await tx.user.create({
          data: {
            email,
            normalizedEmail: email,
            displayName:
              typeof claims.name === "string" ? claims.name.slice(0, 160) : email.slice(0, 160),
            emailVerifiedAt: new Date(),
            termsAcceptedAt: new Date(),
            termsVersion: txn.termsVersion,
            roles: { create: { role: { connect: { key: "LEARNER" } } } },
          },
        });
        id = user.id;
        await tx.authEvent.create({
          data: { userId: id, type: "ACCOUNT_REGISTERED", method: "GOOGLE" },
        });
      }
      if (!id) throw refuse();
      await lockUser(tx, id);
      const user = await tx.user.findUniqueOrThrow({
        where: { id },
        include: { roles: { include: { role: true } } },
      });
      if (
        user.status !== "ACTIVE" ||
        !user.emailVerifiedAt ||
        (!admin && !user.roles.some((r) => r.role.key === "LEARNER"))
      )
        throw refuse();
      if (!account) {
        await tx.oAuthAccount.create({
          data: {
            userId: id,
            provider: "GOOGLE",
            providerSubject: claims.sub,
            providerEmail: email,
            emailVerified: true,
          },
        });
        await tx.authEvent.create({
          data: { userId: id, type: "OAUTH_ACCOUNT_LINKED", method: "GOOGLE" },
        });
      }
      await tx.authEvent.create({
        data: { userId: id, type: "LOGIN_SUCCEEDED", method: "GOOGLE" },
      });
      await tx.user.update({ where: { id }, data: { lastLoginAt: new Date() } });
      return this.sessions.issue(tx, id, admin, req, bound, adminVerifiedAt);
    });
    // Anything else (a signed-in session that changed under a link flow, a database
    // failure) is reported generically.
    return issued.catch((error: unknown) => {
      throw error instanceof GoogleFailure ? error : refuse();
    });
  }
}

const unavailable = () =>
  new ServiceUnavailableException({
    message:
      "Google sign-in is temporarily unavailable. Try again later or use your email and password.",
    code: "google_unavailable",
  });
