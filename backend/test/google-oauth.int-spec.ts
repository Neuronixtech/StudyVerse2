import { generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppModule } from "../src/app.module.js";
import { PrismaService } from "../src/database/prisma.service.js";
import { AuthMail } from "../src/identity/mail.service.js";
import { digest, randomProof } from "../src/identity/security.js";
import { Sessions } from "../src/identity/session.service.js";
import { createTestApp, testConfig } from "../src/testing/create-test-app.js";
import { TEST_DATABASE_URL } from "./setup/integration-env.js";

// Google sign-in end to end over HTTP and PostgreSQL, with Google itself replaced by a
// local fake that signs real ID tokens. Covers registration, returning sign-in, explicit
// linking, refusals and the friendly callback redirects.
const origin = "http://127.0.0.1:3100";
const issuer = "https://accounts.google.com";
const password = "a long astronomy passphrase 57";
const headers = { Origin: origin, "X-StudyVerse-Request": "1" };
const address = () => randomUUID() + "@example.test";
const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const setCookies = (response: request.Response): string[] => {
  const value: unknown = response.headers["set-cookie"];
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
};
// Cookies the browser would keep: name=value pairs with a value.
const kept = (response: request.Response) =>
  setCookies(response)
    .map((entry) => entry.split(";")[0])
    .filter((pair) => !pair.endsWith("="));
const sessionOf = (response: request.Response) =>
  kept(response).find((pair) => pair.startsWith("studyverse_session=")) ?? "";

type Identity = { sub: string; email: string; verified?: boolean };
type Principal = { id: string; email: string; googleLinked: boolean; administrative: boolean };
const isPrincipal = (value: unknown): value is Principal =>
  typeof value === "object" &&
  value !== null &&
  "id" in value &&
  typeof value.id === "string" &&
  "email" in value &&
  typeof value.email === "string";
const googleUser = () => ({ sub: "g-" + randomUUID(), email: address() });
/** A failed callback lands on a friendly page and never leaves a session behind. */
function refused(response: request.Response, location: string) {
  expect(response.headers.location).toBe(location);
  expect(sessionOf(response)).toBe("");
}

function base(config: Record<string, string>) {
  return testConfig({
    DATABASE_URL: TEST_DATABASE_URL,
    AUTH_PUBLIC_ORIGIN: origin,
    AUTH_AUDIT_KEY: randomBytes(32).toString("hex"),
    AUTH_SMTP_URL: "smtp://127.0.0.1:1",
    AUTH_MAIL_FROM: "identity@example.test",
    AUTH_TERMS_VERSION: "v1",
    // Covers learner self-registration, which the institutional release closes by default.
    AUTH_LEARNER_SIGNUP: "open",
    ...config,
  });
}

describe("Google sign-in", () => {
  let app: NestExpressApplication, db: PrismaService, mail: AuthMail;
  const inbox = new Map<string, string>();
  const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...keys.publicKey.export({ format: "jwk" }), kid: "fixture", alg: "RS256" };
  // What the fake Google answers for the next code exchange.
  let identity: Identity;
  let tokenStatus = 200;
  let nonce = "";

  const post = (route: string, body: object = {}, cookie = "") =>
    request(app.getHttpServer())
      .post("/api/v1/" + route)
      .set(headers)
      .set("Cookie", cookie)
      .send(body);
  const get = (route: string, cookie = "") =>
    request(app.getHttpServer())
      .get("/api/v1/" + route)
      .set("Cookie", cookie);

  /** Starts a flow and returns the state plus the cookies the browser now holds. */
  async function begin(body: object, session = "") {
    const started = await post("auth/google", body, session).expect(200);
    const authorization = new URL(started.body.authorizationUrl);
    nonce = authorization.searchParams.get("nonce") ?? "";
    expect(authorization.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorization.searchParams.get("redirect_uri")).toBe(
      origin + "/api/v1/auth/google/callback",
    );
    const state = authorization.searchParams.get("state") ?? "";
    return { state, cookies: [...kept(started), session].filter(Boolean).join("; ") };
  }
  const callback = (state: string, cookies: string, extra = "code=fixture") =>
    get(`auth/google/callback?${extra}&state=${state}`, cookies).expect(303);
  async function flow(body: object, who: Identity, session = "") {
    identity = who;
    const { state, cookies } = await begin(body, session);
    return callback(state, cookies);
  }
  async function enroll(email: string) {
    await post("auth/register", { displayName: "Learner", email }).expect(202);
    await mail.drain();
    await post("auth/verify-email", {
      token: inbox.get(email),
      displayName: "Learner",
      newPassword: password,
      termsVersion: "v1",
      acceptTerms: true,
    }).expect(204);
  }
  const login = (email: string) => post("auth/login", { email, password, audience: "learner" });
  async function principal(session: string) {
    const body: unknown = (await get("auth/session", session).expect(200)).body;
    if (!isPrincipal(body)) throw new Error("Expected the signed-in principal");
    return body;
  }

  beforeAll(async () => {
    const config = base({ AUTH_GOOGLE_CLIENT_ID: "test-client", AUTH_GOOGLE_SECRET: "test-only" });
    app = await createTestApp({ imports: [AppModule.forRoot(config)] }, config);
    db = app.get(PrismaService);
    mail = app.get(AuthMail);
  });
  // The integration config restores spies after every test, so install them per test.
  beforeEach(() => {
    tokenStatus = 200;
    vi.spyOn(mail, "deliver").mockImplementation(async (to, _path, proof) => {
      inbox.set(to, proof);
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const path = new URL(input instanceof Request ? input.url : input).pathname;
      if (path === "/.well-known/openid-configuration")
        return Response.json({
          issuer,
          authorization_endpoint: issuer + "/authorize",
          token_endpoint: issuer + "/token",
          jwks_uri: issuer + "/jwks",
          id_token_signing_alg_values_supported: ["RS256"],
        });
      if (path === "/jwks") return Response.json({ keys: [jwk] });
      if (path !== "/token") throw new Error("Unexpected OIDC endpoint");
      if (tokenStatus !== 200) return new Response("busy", { status: tokenStatus });
      const now = Math.floor(Date.now() / 1000);
      const payload =
        part({ alg: "RS256", kid: "fixture" }) +
        "." +
        part({
          iss: issuer,
          aud: "test-client",
          sub: identity.sub,
          email: identity.email,
          email_verified: identity.verified ?? true,
          name: "Google Learner",
          nonce,
          iat: now,
          exp: now + 300,
        });
      const signature = sign("sha256", Buffer.from(payload), keys.privateKey).toString("base64url");
      return Response.json({
        token_type: "Bearer",
        access_token: "fixture",
        id_token: payload + "." + signature,
      });
    });
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await app.close();
  });

  describe("registration and returning sign-in", () => {
    it("registers a first-time learner from either page, records the terms and returns to the requested page", async () => {
      const who = { sub: "g-" + randomUUID(), email: address() };
      const response = await flow(
        { intent: "login", termsVersion: "v1", returnTo: "/courses?level=jee" },
        who,
      );
      expect(response.headers.location).toBe("/courses?level=jee");
      const me = await principal(sessionOf(response));
      expect(me).toMatchObject({ email: who.email, googleLinked: true, administrative: false });
      const user = await db.user.findUniqueOrThrow({
        where: { id: me.id },
        include: { roles: { include: { role: true } }, oauthAccounts: true },
      });
      expect(user.termsVersion).toBe("v1");
      expect(user.termsAcceptedAt).toBeInstanceOf(Date);
      expect(user.emailVerifiedAt).toBeInstanceOf(Date);
      expect(user.roles.map((r) => r.role.key)).toEqual(["LEARNER"]);
      expect(user.oauthAccounts.map((a) => a.providerSubject)).toEqual([who.sub]);
    });

    it("signs a returning learner in with the same Google account, without asking for terms again", async () => {
      const who = { sub: "g-" + randomUUID(), email: address() };
      const first = await flow({ intent: "login", termsVersion: "v1" }, who);
      const { id } = await principal(sessionOf(first));
      const accepted = (await db.user.findUniqueOrThrow({ where: { id } })).termsAcceptedAt;
      const again = await flow({ intent: "login" }, who);
      expect(again.headers.location).toBe("/dashboard");
      expect((await principal(sessionOf(again))).id).toBe(id);
      expect(await db.user.count({ where: { normalizedEmail: who.email } })).toBe(1);
      expect((await db.user.findUniqueOrThrow({ where: { id } })).termsAcceptedAt).toEqual(
        accepted,
      );
    });

    it("creates no account when a first-time user has not accepted the current terms", async () => {
      const who = { sub: "g-" + randomUUID(), email: address() };
      refused(await flow({ intent: "login" }, who), "/login?google=terms");
      expect(await db.user.count({ where: { normalizedEmail: who.email } })).toBe(0);
    });

    it("refuses outdated terms before leaving for Google", async () => {
      const response = await post("auth/google", { intent: "login", termsVersion: "v0" }).expect(
        400,
      );
      expect(response.body.code).toBe("terms_outdated");
    });

    it("creates no account while learner sign-up is closed, but a linked account still signs in", async () => {
      const linked = { sub: "g-" + randomUUID(), email: address() };
      await flow({ intent: "login", termsVersion: "v1" }, linked);
      const sessions = app.get(Sessions);
      const settings = sessions.settings;
      vi.spyOn(sessions, "settings", "get").mockReturnValue({ ...settings, learnerSignup: false });
      const who = { sub: "g-" + randomUUID(), email: address() };
      refused(await flow({ intent: "login", termsVersion: "v1" }, who), "/login?google=closed");
      expect(await db.user.count({ where: { normalizedEmail: who.email } })).toBe(0);
      const returning = await flow({ intent: "login", termsVersion: "v1" }, linked);
      expect((await principal(sessionOf(returning))).email).toBe(linked.email);
    });

    it("creates no account for an unverified Google email", async () => {
      const who = { sub: "g-" + randomUUID(), email: address(), verified: false };
      refused(await flow({ intent: "login", termsVersion: "v1" }, who), "/login?google=failed");
      expect(await db.user.count({ where: { normalizedEmail: who.email } })).toBe(0);
    });
  });

  describe("existing accounts and explicit linking", () => {
    it("never links an existing password account by matching email, and password sign-in still works", async () => {
      const email = address();
      await enroll(email);
      const who = { sub: "g-" + randomUUID(), email };
      refused(
        await flow({ intent: "login", termsVersion: "v1", returnTo: "/courses" }, who),
        "/login?google=account_exists&next=%2Fcourses",
      );
      expect(await db.oAuthAccount.count({ where: { providerSubject: who.sub } })).toBe(0);
      await login(email).expect(200);
    });

    it("links Google only from a signed-in learner, then accepts it for sign-in", async () => {
      const email = address();
      await enroll(email);
      const session = sessionOf(await login(email).expect(200));
      const who = { sub: "g-" + randomUUID(), email };
      const linked = await flow({ intent: "link", returnTo: "/dashboard/profile" }, who, session);
      expect(linked.headers.location).toBe("/dashboard/profile");
      expect(await db.oAuthAccount.count({ where: { providerSubject: who.sub } })).toBe(1);
      const signedIn = await flow({ intent: "login" }, who);
      expect(signedIn.headers.location).toBe("/dashboard");
      expect((await principal(sessionOf(signedIn))).email).toBe(email);
    });

    it("refuses to link a Google account with a different email and returns to the account page", async () => {
      const email = address();
      await enroll(email);
      const session = sessionOf(await login(email).expect(200));
      const who = { sub: "g-" + randomUUID(), email: address() };
      const response = await flow({ intent: "link", returnTo: "/dashboard/profile" }, who, session);
      expect(response.headers.location).toBe("/dashboard/profile?google=failed");
      expect(await db.oAuthAccount.count({ where: { providerSubject: who.sub } })).toBe(0);
    });

    it("refuses linking without a signed-in session", async () => {
      await post("auth/google", { intent: "link" }).expect(401);
    });

    it.each(["STAFF", "OWNER"])("refuses Google sign-in for a %s account", async (role) => {
      const who = { sub: "g-" + randomUUID(), email: address() };
      await db.user.create({
        data: {
          email: who.email,
          normalizedEmail: who.email,
          displayName: "Administrator",
          emailVerifiedAt: new Date(),
          roles: { create: { role: { connect: { key: role } } } },
          oauthAccounts: {
            create: {
              provider: "GOOGLE",
              providerSubject: who.sub,
              providerEmail: who.email,
              emailVerified: true,
            },
          },
        },
      });
      try {
        refused(await flow({ intent: "login", termsVersion: "v1" }, who), "/login?google=failed");
      } finally {
        // Later files bootstrap the one Owner, so leave no administrator role behind.
        await db.userRole.deleteMany({ where: { user: { normalizedEmail: who.email } } });
      }
    });
  });

  describe("friendly callback failures", () => {
    it("reports a cancellation at Google and consumes the flow", async () => {
      identity = googleUser();
      const { state, cookies } = await begin({ intent: "login", termsVersion: "v1" });
      refused(await callback(state, cookies, "error=access_denied"), "/login?google=cancelled");
      refused(await callback(state, cookies), "/login?google=invalid");
    });

    it("reports Google being unavailable", async () => {
      identity = googleUser();
      const busy = await begin({ intent: "login", termsVersion: "v1" });
      refused(
        await callback(busy.state, busy.cookies, "error=temporarily_unavailable"),
        "/login?google=unavailable",
      );
      tokenStatus = 503;
      const failing = await begin({ intent: "login", termsVersion: "v1", returnTo: "/tests" });
      refused(
        await callback(failing.state, failing.cookies),
        "/login?google=unavailable&next=%2Ftests",
      );
      expect(await db.user.count({ where: { normalizedEmail: identity.email } })).toBe(0);
    });

    it("reports an expired flow, whether the cookie or the record has expired", async () => {
      identity = googleUser();
      const { state, cookies } = await begin({ intent: "login", termsVersion: "v1" });
      refused(await callback(state, ""), "/login?google=expired");
      await db.oidcTransaction.updateMany({
        where: { stateHash: digest(state) },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      refused(await callback(state, cookies), "/login?google=expired");
      expect(await db.oidcTransaction.count({ where: { stateHash: digest(state) } })).toBe(0);
    });

    it("reports an invalid state: forged, malformed or from another browser", async () => {
      identity = googleUser();
      const mine = await begin({ intent: "login", termsVersion: "v1" });
      const theirs = await begin({ intent: "login", termsVersion: "v1" });
      refused(await callback(randomProof(), mine.cookies), "/login?google=invalid");
      refused(await callback("not-a-state", mine.cookies), "/login?google=invalid");
      refused(await callback(theirs.state, mine.cookies), "/login?google=invalid");
      expect(await db.user.count({ where: { normalizedEmail: identity.email } })).toBe(0);
    });

    it("puts only an allowlisted code and a validated page in failure URLs", async () => {
      identity = googleUser();
      const { state, cookies } = await begin({ intent: "login", termsVersion: "v1" });
      const response = await callback(
        state,
        cookies,
        "error=invalid_request&error_description=secret%20detail&code=leak",
      );
      refused(response, "/login?google=failed");
    });
  });

  describe("return destinations", () => {
    it.each([
      "//evil.example",
      "/..//evil.example",
      "https://evil.example/",
      "/\\evil.example",
      "/api/v1/admin/staff",
      "/admin/staff",
      "/login",
    ])("refuses %s before leaving for Google", async (returnTo) => {
      const response = await post("auth/google", {
        intent: "login",
        termsVersion: "v1",
        returnTo,
      }).expect(400);
      expect(response.body.code).toBe("invalid_return_path");
    });

    it("ignores a tampered return cookie and falls back to the dashboard", async () => {
      identity = { sub: "g-" + randomUUID(), email: address() };
      const { state, cookies } = await begin({ intent: "login", termsVersion: "v1" });
      const tampered = cookies + "; studyverse_oidc_return=" + encodeURIComponent("//evil.example");
      const response = await callback(state, tampered);
      expect(response.headers.location).toBe("/dashboard");
      expect(sessionOf(response)).not.toBe("");
    });
  });
});

describe("Google sign-in when it is not configured", () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    const config = base({});
    app = await createTestApp({ imports: [AppModule.forRoot(config)] }, config);
  });
  afterAll(async () => {
    await app.close();
  });

  it("reports Google as disabled and refuses to start a flow", async () => {
    const options = await request(app.getHttpServer()).get("/api/v1/auth/options").expect(200);
    expect(options.body).toEqual({ termsVersion: "v1", google: false });
    const started = await request(app.getHttpServer())
      .post("/api/v1/auth/google")
      .set(headers)
      .send({ intent: "login", termsVersion: "v1" })
      .expect(503);
    expect(started.body.code).toBe("google_unavailable");
  });
});
