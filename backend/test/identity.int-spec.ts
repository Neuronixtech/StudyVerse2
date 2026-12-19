import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppModule } from "../src/app.module.js";
import { PrismaService } from "../src/database/prisma.service.js";
import { randomProof, digest } from "../src/identity/security.js";
import { AuthMail } from "../src/identity/mail.service.js";
import { provisionOwner } from "../src/identity/bootstrap-owner.js";
import { createTestApp, testConfig } from "../src/testing/create-test-app.js";
import { TEST_DATABASE_URL } from "./setup/integration-env.js";

const origin = "http://127.0.0.1:3100";
const password = "a long astronomy passphrase 57";
const replacement = "another long science passphrase 82";
const cookieOf = (response: request.Response) => response.headers["set-cookie"][0].split(";")[0];
const address = () => randomUUID() + "@example.test";
const encodeJwtPart = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
describe("browser identity over HTTP and PostgreSQL", () => {
  let app: NestExpressApplication, db: PrismaService, mail: AuthMail;
  const inbox = new Map<string, string>();
  const deliveries: Parameters<AuthMail["deliver"]>[] = [];
  const headers = { Origin: origin, "X-StudyVerse-Request": "1" };
  const post = (route: string, body: object = {}, cookie = "") =>
    request(app.getHttpServer())
      .post("/api/v1/" + route)
      .set(headers)
      .set("Cookie", cookie)
      .send(body);
  const get = (route: string, cookie: string) =>
    request(app.getHttpServer())
      .get("/api/v1/" + route)
      .set("Cookie", cookie);
  const login = (email: string, pass = password, audience = "learner") =>
    post("auth/login", { email, password: pass, audience });
  // These policy tests start from an already verified MFA session. Chromium
  // exercises the real WebAuthn registration and assertion ceremonies.
  async function verifiedAdminCookie(userId: string) {
    const raw = randomProof();
    await db.userSession.create({
      data: {
        userId,
        tokenHash: digest(raw),
        administrative: true,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    return "studyverse_session=" + raw;
  }
  async function enroll(email: string) {
    await post("auth/register", { displayName: "Learner", email }).expect(202);
    await mail.drain();
    const token = inbox.get(email);
    expect(token).toBeTruthy();
    await post("auth/verify-email", {
      token,
      displayName: "Learner",
      newPassword: password,
      termsVersion: "v1",
      acceptTerms: true,
    }).expect(204);
  }
  beforeAll(async () => {
    const config = testConfig({
      DATABASE_URL: TEST_DATABASE_URL,
      AUTH_PUBLIC_ORIGIN: origin,
      AUTH_AUDIT_KEY: randomBytes(32).toString("hex"),
      AUTH_SMTP_URL: "smtp://127.0.0.1:1",
      AUTH_MAIL_FROM: "identity@example.test",
      AUTH_TERMS_VERSION: "v1",
      AUTH_GOOGLE_CLIENT_ID: "test-client",
      AUTH_GOOGLE_SECRET: "test-only",
      // These suites cover learner self-registration, which the institutional release closes.
      AUTH_LEARNER_SIGNUP: "open",
    });
    app = await createTestApp({ imports: [AppModule.forRoot(config)] }, config);
    db = app.get(PrismaService);
    mail = app.get(AuthMail);
  });
  beforeEach(() => {
    vi.spyOn(mail, "deliver").mockImplementation(async (to, path, proof, details) => {
      inbox.set(to, proof);
      deliveries.push([to, path, proof, details]);
    });
  });
  afterAll(async () => {
    await app.close();
  });
  it("rejects bad origins, unknown DTO fields and unauthenticated permissions", async () => {
    const body = { email: address(), displayName: "Learner" };
    await request(app.getHttpServer()).post("/api/v1/auth/register").send(body).expect(403);
    await post("auth/register", body).set("Origin", "https://external.example").expect(403);
    await post("auth/register", { ...body, role: "OWNER" }).expect(400);
    await get("admin/staff", "").expect(401);
  });
  it("signs a learner in with a verified OIDC subject bound to the browser, nonce and PKCE challenge", async () => {
    const issuer = "https://accounts.google.com";
    const email = address();
    const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwk = { ...keys.publicKey.export({ format: "jwk" }), kid: "fixture", alg: "RS256" };
    let params = new URLSearchParams();
    const outgoing = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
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
      const body = init?.body;
      if (!(typeof body === "string" || body instanceof URLSearchParams))
        throw new Error("Expected form data");
      const verifier = new URLSearchParams(body).get("code_verifier")!;
      expect(createHash("sha256").update(verifier).digest("base64url")).toBe(
        params.get("code_challenge"),
      );
      const now = Math.floor(Date.now() / 1000);
      const payload =
        encodeJwtPart({ alg: "RS256", kid: "fixture" }) +
        "." +
        encodeJwtPart({
          iss: issuer,
          aud: "test-client",
          sub: "fixture-subject",
          email,
          email_verified: true,
          nonce: params.get("nonce"),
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
    try {
      const start = await post("auth/google", { intent: "login", termsVersion: "v1" }).expect(200);
      params = new URL(start.body.authorizationUrl).searchParams;
      const callback = "auth/google/callback?code=fixture&state=" + params.get("state");
      // Failures redirect to a friendly page and never set a session cookie.
      const noFlow = await get(callback, "").expect(303);
      expect(noFlow.headers.location).toBe("/login?google=expired");
      expect(JSON.stringify(noFlow.headers["set-cookie"] ?? [])).not.toMatch(
        /studyverse_session=[^;]/,
      );
      const completed = await get(callback, cookieOf(start)).expect(303);
      expect(completed.headers.location).toBe("/dashboard");
      const replay = await get(callback, cookieOf(start)).expect(303);
      expect(replay.headers.location).toBe("/login?google=invalid");
      expect(JSON.stringify(replay.headers["set-cookie"] ?? [])).not.toMatch(
        /studyverse_session=[^;]/,
      );
      const cookies: unknown = completed.headers["set-cookie"];
      if (!Array.isArray(cookies)) throw new Error("Expected session cookies");
      const cookie: unknown = cookies.find(
        (entry: unknown) => typeof entry === "string" && entry.startsWith("studyverse_session="),
      );
      if (typeof cookie !== "string") throw new Error("Missing session cookie");
      const session = cookie.split(";")[0];
      const current = await get("auth/session", session).expect(200);
      expect(current.body).toMatchObject({
        email,
        googleLinked: true,
        hasPassword: false,
        administrative: false,
      });
    } finally {
      outgoing.mockRestore();
    }
  });
  it("tells each email its purpose and the stored token's real expiry", async () => {
    const email = address();
    await enroll(email);
    await post("auth/forgot-password", { email }).expect(202);
    await mail.drain();
    const sent = deliveries.filter(([to]) => to === email);
    expect(sent.map(([, path, , details]) => [path, details.kind])).toEqual([
      ["/verify-email", "EMAIL_VERIFICATION"],
      ["/reset-password", "PASSWORD_RESET"],
    ]);
    for (const [, , proof, details] of sent) {
      const token = await db.authToken.findUniqueOrThrow({ where: { tokenHash: digest(proof) } });
      expect(details.expiresAt).toEqual(token.expiresAt);
      const lifetime = token.expiresAt.getTime() - Date.now();
      if (details.kind === "PASSWORD_RESET") expect(lifetime).toBeLessThanOrEqual(30 * 60_000);
      else expect(lifetime).toBeGreaterThan(23 * 3600_000);
    }
  });
  it("enrolls once without storing the cookie, and revokes both devices on reset", async () => {
    const email = address();
    await enroll(email);
    const first = await login(email).expect(200),
      second = await login(email).expect(200);
    const cookie = cookieOf(first);
    expect(first.headers["set-cookie"][0]).toContain("HttpOnly");
    expect(first.body.roles).toEqual(["LEARNER"]);
    await get("auth/session", cookie).expect(200);
    await get("admin/staff", cookie).expect(403);
    const rows = await db.userSession.findMany({ where: { userId: first.body.id } });
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(cookie).not.toContain(row.tokenHash);
    }
    await post("auth/forgot-password", { email }).expect(202);
    await mail.drain();
    const change = { token: inbox.get(email), newPassword: replacement };
    const concurrent = await Promise.all([
      post("auth/reset-password", change),
      post("auth/reset-password", change),
    ]);
    expect(concurrent.map((r) => r.status).toSorted((a, b) => a - b)).toEqual([204, 400]);
    await get("auth/session", cookie).expect(401);
    await get("auth/session", cookieOf(second)).expect(401);
    await login(email).expect(401);
    await login(email, replacement).expect(200);
  });
  it("rotates on password change, logs out idempotently and closes an account without deleting history", async () => {
    const email = address();
    await enroll(email);
    const first = cookieOf(await login(email).expect(200));
    const rotated = cookieOf(
      await post(
        "auth/change-password",
        { currentPassword: password, newPassword: replacement },
        first,
      ).expect(204),
    );
    await get("auth/session", first).expect(401);
    await post("auth/logout", {}, rotated).expect(204);
    await post("auth/logout", {}, rotated).expect(204);
    const current = cookieOf(await login(email, replacement).expect(200));
    await post("me/deactivate", { confirm: true }, current).expect(204);
    await get("auth/session", current).expect(401);
    await login(email, replacement).expect(401);
    expect((await db.user.findUniqueOrThrow({ where: { normalizedEmail: email } })).status).toBe(
      "DEACTIVATED",
    );
  });
  it("refreshes a recently used session and refuses idle and absolute expiry", async () => {
    const email = address();
    await enroll(email);
    const first = await login(email).expect(200);
    const cookie = cookieOf(first);
    const where = { userId: first.body.id };
    const lastSeenAt = new Date(Date.now() - 5 * 60_000);
    await db.userSession.updateMany({ where, data: { lastSeenAt } });
    await get("auth/session", cookie).expect(200);
    expect((await db.userSession.findFirstOrThrow({ where })).lastSeenAt.getTime()).toBeGreaterThan(
      lastSeenAt.getTime(),
    );
    await db.userSession.updateMany({
      where,
      data: { lastSeenAt: new Date(Date.now() - 86_400_001) },
    });
    await get("auth/session", cookie).expect(401);
    await db.userSession.updateMany({
      where,
      data: { expiresAt: new Date(), lastSeenAt: new Date() },
    });
    await get("auth/session", cookie).expect(401);
  });
  it("serializes bootstrap, accepts a Staff invitation once and immediately invalidates revoked grants", async () => {
    const ownerEmail = address(),
      email = address();
    const bootstrap = await Promise.allSettled([
      provisionOwner(db, ownerEmail, "Owner", password),
      provisionOwner(db, address(), "Owner", password),
    ]);
    expect(bootstrap.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const owner = await db.user.findFirstOrThrow({
      where: { roles: { some: { role: { key: "OWNER" } } } },
    });
    const winner = bootstrap.find((r) => r.status === "fulfilled");
    const challenge = await post("auth/login", {
      email: owner.email,
      password,
      audience: "admin",
      recoveryCode: winner?.value,
    }).expect(200);
    expect(challenge.body.step).toBe("register");
    await get("admin/staff", cookieOf(challenge)).expect(401);
    const ownerCookie = await verifiedAdminCookie(owner.id);
    await post("me/deactivate", { confirm: true }, ownerCookie).expect(409);
    await post(
      "admin/staff/invitations",
      { email, permissionKeys: ["courses"] },
      ownerCookie,
    ).expect(201);
    await mail.drain();
    const accept = { token: inbox.get(email), displayName: "Staff", newPassword: password };
    const acceptance = await post("auth/staff-invitations/accept", accept).expect(200);
    expect(acceptance.body.setupCode).toHaveLength(43);
    await post("auth/staff-invitations/accept", accept).expect(400);
    const member = await db.user.findUniqueOrThrow({ where: { normalizedEmail: email } });
    const staffCookie = await verifiedAdminCookie(member.id);
    const staff = await get("auth/session", staffCookie).expect(200);
    expect(staff.body.permissions).toEqual(["courses"]);
    await get("admin/staff", staffCookie).expect(403);
    await request(app.getHttpServer())
      .put("/api/v1/admin/staff/" + staff.body.id + "/permissions")
      .set(headers)
      .set("Cookie", ownerCookie)
      .send({ permissionKeys: [], expectedRevision: 0 })
      .expect(200);
    await get("auth/session", staffCookie).expect(401);
    await post(
      "admin/staff/" + staff.body.id + "/suspend",
      { reason: "Account review" },
      ownerCookie,
    ).expect(204);
    await login(email, password, "admin").expect(401);
  });
});
