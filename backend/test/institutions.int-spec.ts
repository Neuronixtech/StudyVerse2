// Photon Exam Phase 4.1 institutional access over HTTP and PostgreSQL: Owner management,
// invitations through the mail outbox, institution sign-in, subscription periods at the
// exact expiry instant, category licences, suspension, isolation from learners and
// administrators, closed learner sign-up, database rules and writes racing revocation.
// Synthetic fixtures only; every name and address is unique to its test.
import { randomUUID } from "node:crypto";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Request } from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppModule } from "../src/app.module.js";
import { PrismaService } from "../src/database/prisma.service.js";
import { AuthMail } from "../src/identity/mail.service.js";
import { digest, Passwords, randomProof } from "../src/identity/security.js";
import { InstitutionAccess } from "../src/institutions/institution-access.service.js";
import { localDate } from "../src/institutions/institution.support.js";
import { createTestApp, testConfig } from "../src/testing/create-test-app.js";
import { connectAsApp, connectAsMigrator, expectRefused, scalar } from "./support/db.js";
import { TEST_DATABASE_URL } from "./setup/integration-env.js";

const origin = "http://localhost:3100";
const password = "a long astronomy passphrase 57";
type Method = "get" | "post" | "patch" | "put" | "delete";
type Body = Record<string, unknown>;
type Detail = {
  id: string;
  name: string;
  status: string;
  edit: number;
  account: { status: string } | null;
  invitation: { id: string; status: string } | null;
  subscription: { state: string; accessEndDate: string | null };
  periods: { id: string; state: string; startDate: string; endDate: string }[];
  categories: { id: string; name: string }[];
  categoryHistory: { id: string; revokedAt: string | null }[];
};

const tag = () => randomUUID().slice(0, 8);
const address = () => `institution-${randomUUID()}@example.test`;
// The assertions that follow check each response; the type only names what they read.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion, typescript/no-unnecessary-type-parameters
const body = <T = Body>(response: { body: unknown }) => response.body as T;
const today = () => localDate(new Date());
const shift = (date: string, days: number) =>
  new Date(Date.parse(date + "T00:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** The one part of a request the session lookup reads: its cookie header. */
const requestOf = (cookie: string) =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  ({ headers: { cookie } }) as unknown as Request;

describe("Institutional access", () => {
  let app: NestExpressApplication;
  let db: PrismaService;
  let mail: AuthMail;
  let ownerId: string;
  let owner: string;
  let neet: string;
  let jee: string;
  const inbox = new Map<string, { path: string; proof: string }>();

  function api(method: Method, path: string, cookie?: string, payload?: Body) {
    const agent = request(app.getHttpServer());
    let call = agent[method]("/api/v1/" + path);
    if (cookie) call = call.set("Cookie", cookie);
    if (method !== "get") call = call.set("Origin", origin).set("X-StudyVerse-Request", "1");
    return method === "get" ? call : call.send(payload ?? {});
  }
  const admin = (method: Method, path: string, payload?: Body, cookie = owner) =>
    api(method, "admin/institutions" + (path ? "/" + path : ""), cookie, payload);
  async function session(userId: string, administrative = true) {
    const proof = randomProof();
    await db.userSession.create({
      data: {
        userId,
        tokenHash: digest(proof),
        administrative,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    return "studyverse_session=" + proof;
  }
  async function user(role?: "OWNER" | "STAFF" | "LEARNER", email = address()) {
    const created = await db.user.create({
      data: {
        email,
        normalizedEmail: email,
        displayName: "Fixture",
        emailVerifiedAt: new Date(),
        ...(role ? { roles: { create: { role: { connect: { key: role } } } } } : {}),
      },
    });
    return created.id;
  }
  const taxonomy = (path: string, payload: Body) =>
    api("post", "admin/taxonomy/" + path, owner, payload);
  async function category(name: string) {
    const t = tag();
    const created = await taxonomy("categories", {
      name: `${name} ${t}`,
      slug: `${name.toLowerCase()}-${t}`,
    }).expect(201);
    return body<{ id: string }>(created).id;
  }
  /** A published (ACTIVE) syllabus edition with one subject and one chapter, built through the taxonomy API. */
  async function publishedSyllabus(categoryId: string, name: string) {
    const t = tag();
    const id = async (path: string, payload: Body) =>
      body<{ id: string }>(await taxonomy(path, payload).expect(201)).id;
    const subject = await id("subjects", { name: `Biology ${t}`, slug: `biology-${t}` });
    const programme = await id("programmes", { categoryId });
    const syllabus = await id("syllabi", { programmeId: programme, academicYear: "2026-27", name });
    const version = await id(`syllabi/${syllabus}/versions`, {});
    const offering = await id(`versions/${version}/offerings`, { subjectId: subject });
    await id(`offerings/${offering}/chapters`, { code: "ch-1", name: "Cell" });
    await taxonomy(`versions/${version}/activate`, { expectedEdit: 0 }).expect(200);
    return version;
  }
  async function create(name = "Institution " + tag(), email = address()) {
    const response = await admin("post", "", { name, contactEmail: email }).expect(201);
    return { ...body<Detail>(response), email };
  }
  /** Sends the invitation and returns the proof from the (intercepted) email. */
  async function invite(id: string, email: string) {
    await admin("post", `${id}/invitation`).expect(200);
    await mail.drain();
    const sent = inbox.get(email);
    expect(sent?.path).toBe("/institution/accept");
    return sent?.proof ?? "";
  }
  const accept = (token: string, newPassword = password) =>
    api("post", "auth/institution-invitations/accept", undefined, { token, newPassword });
  async function login(email: string, audience = "institution") {
    const response = await api("post", "auth/login", undefined, { email, password, audience });
    const cookie = response.headers["set-cookie"]?.[0]?.split(";")[0];
    return { status: response.status, cookie: cookie ?? "" };
  }
  /** A signed-in institution with an account, and optionally licences and a running period. */
  async function enrolled(options: { categories?: string[]; period?: boolean } = {}) {
    const created = await create();
    await accept(await invite(created.id, created.email)).expect(204);
    let edit = created.edit;
    if (options.categories) {
      const replaced = await admin("put", `${created.id}/categories`, {
        categoryIds: options.categories,
        expectedEdit: edit,
      }).expect(200);
      edit = body<Detail>(replaced).edit;
    }
    if (options.period)
      await admin("post", `${created.id}/periods`, {
        startDate: shift(today(), -1),
        endDate: shift(today(), 30),
      }).expect(201);
    const signedIn = await login(created.email);
    expect(signedIn.status).toBe(200);
    return { ...created, edit, cookie: signedIn.cookie };
  }
  const auditCount = (institutionId: string) =>
    db.auditLog.count({ where: { targetType: "Institution", targetId: institutionId } });

  beforeAll(async () => {
    const config = testConfig({
      DATABASE_URL: TEST_DATABASE_URL,
      AUTH_PUBLIC_ORIGIN: origin,
      AUTH_AUDIT_KEY: "c".repeat(64),
      AUTH_SMTP_URL: "smtp://localhost:1",
      AUTH_MAIL_FROM: "fixture@example.test",
      AUTH_TERMS_VERSION: "test",
    });
    app = await createTestApp({ imports: [AppModule.forRoot(config)] }, config);
    db = app.get(PrismaService);
    mail = app.get(AuthMail);
    ownerId = await user("OWNER");
    owner = await session(ownerId);
    neet = await category("NEET");
    jee = await category("JEE");
    await publishedSyllabus(neet, "NEET syllabus");
    await publishedSyllabus(jee, "JEE syllabus");
  });
  beforeEach(async () => {
    await db.$executeRaw`DELETE FROM auth_rate_buckets`;
    vi.spyOn(mail, "deliver").mockImplementation(async (to, path, proof) => {
      inbox.set(to, { path, proof });
    });
  });
  afterAll(async () => {
    // Other suites bootstrap the first Owner in this disposable database.
    if (ownerId) await db.userRole.deleteMany({ where: { userId: ownerId } });
    await app.close();
  });

  describe("Owner management", () => {
    it("is for the Owner only: anonymous, learners, Staff and institutions are refused", async () => {
      const institution = await enrolled();
      const staff = await user("STAFF");
      // Even Staff holding every registered permission is not the Owner.
      for (const permission of await db.permission.findMany())
        await db.userPermission.create({ data: { userId: staff, permissionId: permission.id } });
      await admin("get", "", undefined, "").expect(401);
      await admin("get", "", undefined, await session(await user("LEARNER"), false)).expect(403);
      await admin("get", "", undefined, await session(staff)).expect(403);
      await admin("get", "", undefined, institution.cookie).expect(403);
      const email = address();
      await admin(
        "post",
        "",
        { name: "Refused", contactEmail: email },
        await session(staff),
      ).expect(403);
      expect(await db.institution.count({ where: { normalizedContactEmail: email } })).toBe(0);
      await admin("get", "").expect(200);
    });

    it("creates an institution once per contact email and audits it", async () => {
      const email = address();
      const created = await create("Sunrise Academy", email.toUpperCase());
      expect(created).toMatchObject({
        name: "Sunrise Academy",
        status: "ACTIVE",
        account: null,
        invitation: null,
      });
      expect(created.subscription.state).toBe("none");
      expect(await auditCount(created.id)).toBe(1);
      // Repeated submits and case variants are the same address.
      const again = await admin("post", "", {
        name: "Sunrise Academy",
        contactEmail: email,
      }).expect(409);
      expect(body(again).code).toBe("duplicate");
      expect(await db.institution.count({ where: { normalizedContactEmail: email } })).toBe(1);
      const listed = body<{ items: { id: string }[]; total: number }>(
        await admin("get", "?q=" + encodeURIComponent(email)).expect(200),
      );
      expect(listed.items.map((i) => i.id)).toEqual([created.id]);
    });

    it("never converts an existing account or a pending Staff invitation", async () => {
      const learnerEmail = address();
      await user("LEARNER", learnerEmail);
      const learner = await admin("post", "", {
        name: "Collides",
        contactEmail: learnerEmail,
      }).expect(409);
      expect(body(learner).code).toBe("account_collision");
      const staffEmail = address();
      await api("post", "admin/staff/invitations", owner, {
        email: staffEmail,
        permissionKeys: [],
      }).expect(201);
      const staff = await admin("post", "", { name: "Collides", contactEmail: staffEmail }).expect(
        409,
      );
      expect(body(staff).code).toBe("account_collision");
      // And the reverse: a Staff invitation to an institution's contact email is refused.
      const institution = await create();
      await api("post", "admin/staff/invitations", owner, {
        email: institution.email,
        permissionKeys: [],
      }).expect(409);
    });
  });

  describe("invitation and account", () => {
    it("accepts a single-use invitation into a new account holding only the institution role", async () => {
      const created = await create();
      const token = await invite(created.id, created.email);
      expect(await auditCount(created.id)).toBe(2);
      await accept(token).expect(204);
      const account = await db.user.findUniqueOrThrow({
        where: { normalizedEmail: created.email },
        include: { roles: { include: { role: true } }, credential: true, institution: true },
      });
      expect(account.roles.map((r) => r.role.key)).toEqual(["INSTITUTION"]);
      expect(account.emailVerifiedAt).not.toBeNull();
      expect(account.credential).not.toBeNull();
      expect(account.institution?.id).toBe(created.id);
      // Replayed: the link worked once.
      await accept(token).expect(400);
      const detail = body<Detail>(await admin("get", created.id).expect(200));
      expect(detail.invitation?.status).toBe("ACCEPTED");
      expect(detail.account?.status).toBe("ACTIVE");
      // No new invitation once the account exists.
      expect(body(await admin("post", `${created.id}/invitation`).expect(409)).code).toBe(
        "account_exists",
      );
    });

    it("refuses invalid, superseded and expired links", async () => {
      await accept(randomProof()).expect(400);
      await accept("not-a-token").expect(400);
      const created = await create();
      const first = await invite(created.id, created.email);
      const second = await invite(created.id, created.email);
      expect(second).not.toBe(first);
      await accept(first).expect(400);
      await db.institutionInvitation.updateMany({
        where: { institutionId: created.id, status: "PENDING" },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await accept(second).expect(400);
      expect(await db.institution.findUniqueOrThrow({ where: { id: created.id } })).toMatchObject({
        userId: null,
      });
      // A weak password is refused before the link is used.
      const third = await invite(created.id, created.email);
      await accept(third, "short").expect(400);
      await accept(third).expect(204);
    });

    it("refuses to attach to an account created for the email after the invitation", async () => {
      const created = await create();
      const token = await invite(created.id, created.email);
      await user("LEARNER", created.email);
      expect(body(await accept(token).expect(409)).code).toBe("account_collision");
      const institution = await db.institution.findUniqueOrThrow({ where: { id: created.id } });
      expect(institution.userId).toBeNull();
      expect(
        (await db.institutionInvitation.findFirstOrThrow({ where: { institutionId: created.id } }))
          .status,
      ).toBe("PENDING");
    });

    it("signs in only as an institution, and never as a learner or an administrator", async () => {
      const institution = await enrolled();
      expect((await login(institution.email, "learner")).status).toBe(401);
      expect((await login(institution.email, "admin")).status).toBe(401);
      const principal = body<{ roles: string[]; permissions: string[]; administrative: boolean }>(
        await api("get", "auth/session", institution.cookie).expect(200),
      );
      expect(principal).toMatchObject({
        roles: ["INSTITUTION"],
        permissions: [],
        administrative: false,
      });
      // A learner account cannot use the institution audience.
      const learnerEmail = address();
      const learner = await user("LEARNER", learnerEmail);
      await db.userCredential.create({
        data: { userId: learner, passwordHash: await app.get(Passwords).hash(password) },
      });
      expect((await login(learnerEmail, "institution")).status).toBe(401);
    });

    it("keeps the institution's identity with the Owner, and recovery with the institution", async () => {
      const institution = await enrolled();
      const profile = await api("patch", "me/profile", institution.cookie, {
        displayName: "Renamed",
      }).expect(403);
      expect(body(profile).code).toBe("institution_managed");
      await api("post", "me/deactivate", institution.cookie, { confirm: true }).expect(403);
      // Password recovery is available.
      await api("post", "auth/forgot-password", undefined, { email: institution.email }).expect(
        202,
      );
      await mail.drain();
      expect(inbox.get(institution.email)?.path).toBe("/reset-password");
    });
  });

  describe("access", () => {
    it("shows an inactive subscription, then NEET only once the Owner activates NEET", async () => {
      const institution = await enrolled();
      const before = body<{ subscription: { state: string }; licensedCategories: unknown[] }>(
        await api("get", "institution/account", institution.cookie).expect(200),
      );
      expect(before).toMatchObject({ subscription: { state: "none" }, licensedCategories: [] });
      expect(
        body(await api("get", "institution/categories", institution.cookie).expect(403)).code,
      ).toBe("subscription_inactive");
      await admin("put", `${institution.id}/categories`, {
        categoryIds: [neet],
        expectedEdit: institution.edit,
      }).expect(200);
      // Licensed but no period yet: still no content.
      await api("get", "institution/categories", institution.cookie).expect(403);
      const start = today();
      const end = shift(start, 29);
      const period = body<Detail>(
        await admin("post", `${institution.id}/periods`, {
          startDate: start,
          endDate: end,
          note: "Invoice 42",
        }).expect(201),
      );
      expect(period.periods[0]).toMatchObject({ startDate: start, endDate: end, state: "active" });
      expect(period.subscription).toMatchObject({ state: "active", accessEndDate: end });

      // The same session sees the change at once.
      const listed = body<{ items: { id: string }[] }>(
        await api("get", "institution/categories", institution.cookie).expect(200),
      );
      expect(listed.items.map((c) => c.id)).toEqual([neet]);
      const detail = body<{
        category: { id: string };
        syllabi: { name: string; subjects: { chapterCount: number }[] }[];
      }>(await api("get", `institution/categories/${neet}`, institution.cookie).expect(200));
      expect(detail.syllabi.map((s) => s.name)).toEqual(["NEET syllabus"]);
      expect(detail.syllabi[0].subjects[0].chapterCount).toBe(1);
      // JEE exists, but is not licensed: indistinguishable from a missing category.
      await api("get", `institution/categories/${jee}`, institution.cookie).expect(404);
      await api("get", `institution/categories/${randomUUID()}`, institution.cookie).expect(404);
      await api("get", "institution/categories/not-a-uuid", institution.cookie).expect(400);
      const account = body<{ subscription: { state: string; accessEndDate: string } }>(
        await api("get", "institution/account", institution.cookie).expect(200),
      );
      expect(account.subscription).toMatchObject({ state: "active", accessEndDate: end });
    });

    it("keeps two institutions apart", async () => {
      const a = await enrolled({ categories: [neet], period: true });
      const b = await enrolled({ categories: [jee], period: true });
      const listed = async (cookie: string) =>
        body<{ items: { id: string }[] }>(
          await api("get", "institution/categories", cookie).expect(200),
        ).items.map((c) => c.id);
      expect(await listed(a.cookie)).toEqual([neet]);
      expect(await listed(b.cookie)).toEqual([jee]);
      await api("get", `institution/categories/${jee}`, a.cookie).expect(404);
      await api("get", `institution/categories/${neet}`, b.cookie).expect(404);
      const accountOf = async (cookie: string) =>
        body<{ institution: { id: string } }>(
          await api("get", "institution/account", cookie).expect(200),
        ).institution.id;
      expect(await accountOf(a.cookie)).toBe(a.id);
      expect(await accountOf(b.cookie)).toBe(b.id);
    });

    it("returns zero categories when every licence is removed, and grants back only what is licensed", async () => {
      const institution = await enrolled({ categories: [neet, jee], period: true });
      const removed = body<Detail>(
        await admin("put", `${institution.id}/categories`, {
          categoryIds: [],
          expectedEdit: institution.edit,
        }).expect(200),
      );
      expect(removed.categories).toEqual([]);
      expect(removed.categoryHistory).toHaveLength(2);
      expect(
        body<{ items: unknown[] }>(
          await api("get", "institution/categories", institution.cookie).expect(200),
        ).items,
      ).toEqual([]);
      await api("get", `institution/categories/${neet}`, institution.cookie).expect(404);
      // Stale edit counter: refused, nothing changes.
      const stale = await admin("put", `${institution.id}/categories`, {
        categoryIds: [neet],
        expectedEdit: institution.edit,
      }).expect(409);
      expect(body(stale).code).toBe("edit_conflict");
      const regranted = body<Detail>(
        await admin("put", `${institution.id}/categories`, {
          categoryIds: [neet],
          expectedEdit: removed.edit,
        }).expect(200),
      );
      expect(regranted.categories.map((c) => c.id)).toEqual([neet]);
      expect(regranted.categoryHistory).toHaveLength(2);
      // Archived or unknown categories cannot be newly assigned.
      const archived = await category("Archived");
      await db.examCategory.update({ where: { id: archived }, data: { isActive: false } });
      for (const id of [archived, randomUUID()]) {
        const refused = await admin("put", `${institution.id}/categories`, {
          categoryIds: [neet, id],
          expectedEdit: regranted.edit,
        }).expect(409);
        expect(body(refused).code).toBe("archived_reference");
      }
    });

    it("ends access at the exact expiry instant for a signed-in institution, and renewal restores it", async () => {
      const institution = await enrolled({ categories: [neet, jee] });
      // A period ending moments from now (whole days are the Owner's unit; the instant is what counts).
      const endsAt = new Date(Date.now() + 2500);
      await db.institutionSubscription.create({
        data: {
          institutionId: institution.id,
          startsAt: new Date(Date.now() - 3600_000),
          endsAt,
          createdById: ownerId,
        },
      });
      await api("get", "institution/categories", institution.cookie).expect(200);
      // Remove JEE while access runs: renewal must not bring it back.
      const current = body<Detail>(await admin("get", institution.id).expect(200));
      await admin("put", `${institution.id}/categories`, {
        categoryIds: [neet],
        expectedEdit: current.edit,
      }).expect(200);
      await sleep(Math.max(0, endsAt.getTime() - Date.now()) + 50);

      const expired = await api("get", "institution/categories", institution.cookie).expect(403);
      expect(body(expired).code).toBe("subscription_inactive");
      await api("get", `institution/categories/${neet}`, institution.cookie).expect(403);
      // Still signed in: subscription information and the ended period stay visible.
      const info = body<{ subscription: { state: string; last: { endsAt: string } } }>(
        await api("get", "institution/account", institution.cookie).expect(200),
      );
      expect(info.subscription.state).toBe("expired");
      expect(info.subscription.last.endsAt).toBe(endsAt.toISOString());
      await api("get", "auth/session", institution.cookie).expect(200);

      // Renewal after a gap, at the same second precision (the Owner's whole-day renewal
      // through the API is covered below; it would overlap this fixture's partial day).
      await db.institutionSubscription.create({
        data: {
          institutionId: institution.id,
          startsAt: new Date(),
          endsAt: new Date(Date.now() + 86_400_000),
          createdById: ownerId,
        },
      });
      const renewed = body<{ items: { id: string }[] }>(
        await api("get", "institution/categories", institution.cookie).expect(200),
      );
      expect(renewed.items.map((c) => c.id)).toEqual([neet]);
    });

    it("does not open access before a scheduled period starts, and closes it when a period is cancelled", async () => {
      const institution = await enrolled({ categories: [neet] });
      await admin("post", `${institution.id}/periods`, {
        startDate: shift(today(), 2),
        endDate: shift(today(), 10),
      }).expect(201);
      expect(
        body<{ subscription: { state: string } }>(
          await api("get", "institution/account", institution.cookie).expect(200),
        ).subscription.state,
      ).toBe("scheduled");
      await api("get", "institution/categories", institution.cookie).expect(403);
      const running = body<Detail>(
        await admin("post", `${institution.id}/periods`, {
          startDate: today(),
          endDate: shift(today(), 1),
        }).expect(201),
      );
      await api("get", "institution/categories", institution.cookie).expect(200);
      const overlap = await admin("post", `${institution.id}/periods`, {
        startDate: shift(today(), 1),
        endDate: shift(today(), 3),
      }).expect(409);
      expect(body(overlap).code).toBe("period_overlap");
      await admin("post", `${institution.id}/periods`, {
        startDate: "2027-02-30",
        endDate: "2027-03-01",
      }).expect(400);
      await admin("post", `${institution.id}/periods`, {
        startDate: today(),
        endDate: shift(today(), -1),
      }).expect(400);
      const active = running.periods.find((p) => p.state === "active");
      const cancelled = body<Detail>(
        await admin("post", `${institution.id}/periods/${active?.id}/cancel`, {
          reason: "Recorded by mistake",
        }).expect(200),
      );
      expect(cancelled.periods.find((p) => p.id === active?.id)?.state).toBe("cancelled");
      await api("get", "institution/categories", institution.cookie).expect(403);
      await admin("post", `${institution.id}/periods/${active?.id}/cancel`, {
        reason: "Again",
      }).expect(409);
      // A cancelled period is no obstacle: the Owner renews the same days and access returns.
      await admin("post", `${institution.id}/periods`, {
        startDate: today(),
        endDate: shift(today(), 1),
      }).expect(201);
      await api("get", "institution/categories", institution.cookie).expect(200);
      await admin("post", `${institution.id}/periods/${randomUUID()}/cancel`, {
        reason: "Unknown",
      }).expect(404);
    });

    it("suspension ends sessions and sign-in at once; reactivation restores sign-in", async () => {
      const institution = await enrolled({ categories: [neet], period: true });
      const audits = await auditCount(institution.id);
      await admin("post", `${institution.id}/suspend`, { reason: "Payment overdue" }).expect(200);
      expect(await auditCount(institution.id)).toBe(audits + 1);
      await api("get", "institution/account", institution.cookie).expect(401);
      await api("get", "institution/categories", institution.cookie).expect(401);
      expect((await login(institution.email)).status).toBe(401);
      inbox.delete(institution.email);
      await api("post", "auth/forgot-password", undefined, { email: institution.email }).expect(
        202,
      );
      await mail.drain();
      expect(inbox.has(institution.email)).toBe(false);
      // Repeated submit: the state already changed.
      await admin("post", `${institution.id}/suspend`, { reason: "Payment overdue" }).expect(409);

      await admin("post", `${institution.id}/reactivate`, { reason: "Paid" }).expect(200);
      const again = await login(institution.email);
      expect(again.status).toBe(200);
      await api("get", "institution/categories", again.cookie).expect(200);
    });

    it("keeps institution, learner and administrator access apart", async () => {
      const institution = await enrolled({ categories: [neet], period: true });
      const learner = await session(await user("LEARNER"), false);
      for (const cookie of [learner, owner, await session(await user("STAFF"))]) {
        const refused = await api("get", "institution/account", cookie).expect(403);
        expect(body(refused).code).toBe("institution_only");
        await api("get", "institution/categories", cookie).expect(403);
      }
      await api("get", "institution/account").expect(401);
      await api("get", "admin/taxonomy/categories", institution.cookie).expect(403);
      await api("get", "admin/staff", institution.cookie).expect(403);
      await api("get", "taxonomy/paths", institution.cookie).expect(403);
    });
  });

  describe("writes re-check access in their own transaction", () => {
    it("refuses a write after the subscription ended, and one that waited on a revocation", async () => {
      const access = app.get(InstitutionAccess);
      const institution = await enrolled({ categories: [neet], period: true });
      const done = await access.write(requestOf(institution.cookie), async (_tx, granted) =>
        granted.categories.map((c) => c.id),
      );
      expect(done).toEqual([neet]);

      // The Owner's change holds the institution row while it cancels the period; the
      // institution's write starts meanwhile and must wait, then see the cancellation.
      const revoker = await connectAsMigrator();
      const observer = await connectAsApp();
      try {
        await revoker.query("BEGIN");
        const revokerPid = await scalar<number>(revoker, "SELECT pg_backend_pid()");
        await revoker.query("SELECT id FROM institutions WHERE id = $1 FOR UPDATE", [
          institution.id,
        ]);
        await revoker.query(
          "UPDATE institution_subscriptions SET cancelled_at = now(), cancelled_by_id = $2, cancellation_reason = 'Race' WHERE institution_id = $1",
          [institution.id, ownerId],
        );
        let ran = false;
        const outcome = access
          .write(requestOf(institution.cookie), async () => {
            ran = true;
          })
          .then(
            () => "written",
            (error: unknown) => (error instanceof Error ? error.message : "refused"),
          );
        const deadline = Date.now() + 5000;
        while (
          (await scalar<number>(
            observer,
            "SELECT count(*)::int FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))",
            [revokerPid],
          )) === 0
        ) {
          if (Date.now() > deadline) throw new Error("the write never waited on the Owner's lock");
          await sleep(25);
        }
        await revoker.query("COMMIT");
        expect(await outcome).toMatch(/subscription is not active/);
        expect(ran).toBe(false);
      } finally {
        await revoker.query("ROLLBACK").catch(() => undefined);
        await revoker.end();
        await observer.end();
      }
      await expect(access.write(requestOf(institution.cookie), async () => "x")).rejects.toThrow(
        /subscription is not active/,
      );
    });
  });

  describe("learner self-registration in the institutional release", () => {
    it("is closed: registration, verification mail and verification are refused", async () => {
      const email = address();
      expect(
        body(
          await api("post", "auth/register", undefined, { email, displayName: "Learner" }).expect(
            403,
          ),
        ).code,
      ).toBe("signup_closed");
      expect(await db.user.count({ where: { normalizedEmail: email } })).toBe(0);
      await api("post", "auth/verification/resend", undefined, { email }).expect(403);
      await api("post", "auth/verify-email", undefined, {
        token: randomProof(),
        displayName: "Learner",
        newPassword: password,
        termsVersion: "test",
        acceptTerms: true,
      }).expect(403);
    });
  });

  describe("database rules", () => {
    it("keeps institution accounts and other roles apart", async () => {
      const institution = await enrolled();
      const account = await db.user.findUniqueOrThrow({
        where: { normalizedEmail: institution.email },
      });
      const learner = await user("LEARNER");
      const unbound = await create();
      const pg = await connectAsApp();
      try {
        await pg.query("BEGIN");
        await expectRefused(
          pg,
          "INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE key = 'LEARNER'",
          /cannot hold the LEARNER role/,
          [account.id],
        );
        await expectRefused(
          pg,
          "INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE key = 'INSTITUTION'",
          /already holds another role/,
          [learner],
        );
        await expectRefused(
          pg,
          "UPDATE institutions SET user_id = $1 WHERE id = $2",
          /must hold only the INSTITUTION role/,
          [learner, unbound.id],
        );
        await expectRefused(
          pg,
          "UPDATE institutions SET user_id = NULL WHERE id = $1",
          /already bound/,
          [institution.id],
        );
        await expectRefused(
          pg,
          "UPDATE institutions SET contact_email = 'x@example.test' WHERE id = $1",
          /cannot change/,
          [institution.id],
        );
      } finally {
        await pg.query("ROLLBACK");
        await pg.end();
      }
    });

    it("keeps periods, grants and invitations as records", async () => {
      const institution = await enrolled({ categories: [neet], period: true });
      const pg = await connectAsApp();
      try {
        await pg.query("BEGIN");
        await expectRefused(
          pg,
          "UPDATE institution_subscriptions SET ends_at = ends_at + interval '1 day' WHERE institution_id = $1",
          /can only be cancelled/,
          [institution.id],
        );
        await expectRefused(
          pg,
          "DELETE FROM institution_subscriptions WHERE institution_id = $1",
          /permission denied/,
          [institution.id],
        );
        await expectRefused(pg, "DELETE FROM institutions WHERE id = $1", /permission denied/, [
          institution.id,
        ]);
        await expectRefused(
          pg,
          "UPDATE institution_category_grants SET category_id = $2 WHERE institution_id = $1",
          /can only be revoked/,
          [institution.id, jee],
        );
        await expectRefused(
          pg,
          "INSERT INTO institution_category_grants (id, institution_id, category_id, granted_by_id) VALUES (gen_random_uuid(), $1, $2, $3)",
          /institution_category_grants_one_active/,
          [institution.id, neet, ownerId],
        );
        await expectRefused(
          pg,
          "INSERT INTO institution_subscriptions (id, institution_id, starts_at, ends_at, created_by_id) VALUES (gen_random_uuid(), $1, now(), now(), $2)",
          /institution_subscriptions_window_check/,
          [institution.id, ownerId],
        );
        await expectRefused(
          pg,
          "UPDATE institution_invitations SET status = 'PENDING', accepted_at = NULL WHERE institution_id = $1",
          /closed/,
          [institution.id],
        );
      } finally {
        await pg.query("ROLLBACK");
        await pg.end();
      }
    });
  });
});
