import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import * as oidc from "openid-client";
import type { Request } from "express";
import { Sessions } from "./session.service.js";
import {
  denied,
  digest,
  isProof,
  lockUser,
  minute,
  normalizeEmail,
  randomProof,
} from "./security.js";
import type { GoogleDto } from "./auth.dto.js";

@Injectable()
export class GoogleIdentity {
  private configuration?: oidc.Configuration;
  constructor(@Inject(Sessions) private readonly sessions: Sessions) {}
  private async provider() {
    const google = this.sessions.settings.google;
    if (!google) throw new ServiceUnavailableException("Google sign-in is unavailable.");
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
    const config = await this.provider();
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
      throw new BadRequestException("Review current terms.");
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
    return { browser, authorizationUrl: url.href };
  }
  async finish(req: Request, browser: string) {
    const state = req.query.state;
    if (typeof state !== "string" || !isProof(state) || !browser) throw denied();
    const db = this.sessions.db;
    const txn = await db.$transaction(async (tx) => {
      const where = {
        stateHash: digest(state),
        browserHash: digest(browser),
        expiresAt: { gt: new Date() },
      };
      const saved = await tx.oidcTransaction.findFirst({ where });
      if (!saved || !(await tx.oidcTransaction.deleteMany({ where })).count) throw denied();
      return saved;
    });
    const url = new URL(this.callback);
    url.search = new URL(req.originalUrl, "https://local.invalid").search;
    const config = await this.provider();
    const tokens = await oidc
      .authorizationCodeGrant(config, url, {
        pkceCodeVerifier: txn.verifier,
        expectedNonce: txn.nonce,
        expectedState: state,
        idTokenExpected: true,
        ...(txn.intent === "reauthenticate" ? { maxAge: 60 } : {}),
      })
      .catch(() => {
        throw denied();
      });
    const claims = tokens.claims();
    if (
      !claims ||
      typeof claims.email !== "string" ||
      claims.email.length > 320 ||
      claims.email_verified !== true ||
      !claims.sub ||
      claims.sub.length > 255
    )
      throw denied();
    const email = normalizeEmail(claims.email);
    return db.$transaction(async (tx) => {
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
          throw denied();
        if (txn.intent === "reauthenticate" && !account) throw denied();
        if (!account && principal.user.normalizedEmail !== email) throw denied();
        id = principal.user.id;
        admin = principal.session.administrative;
        if (admin) {
          if (txn.intent === "reauthenticate") throw denied();
          adminVerifiedAt = principal.session.authenticatedAt;
        }
        bound = principal.session.expiresAt;
      } else if (!account) {
        if (!txn.termsVersion || txn.termsVersion !== this.sessions.settings.termsVersion)
          throw new BadRequestException("Review the current terms before joining.");
        if (await tx.user.findUnique({ where: { normalizedEmail: email } }))
          throw new ConflictException("Sign in with your existing method and link Google.");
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
      if (!id) throw denied();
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
        throw denied();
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
  }
}
