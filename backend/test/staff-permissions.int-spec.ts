// Phase 3B Staff permission management over HTTP and PostgreSQL: effect-aware
// replacement (AUTHZ-05), request limits, the permission catalogue and invitations.
import { randomUUID } from "node:crypto";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { PrismaService } from "../src/database/prisma.service.js";
import { digest, randomProof } from "../src/identity/security.js";
import { createTestApp, testConfig } from "../src/testing/create-test-app.js";
import { TEST_DATABASE_URL } from "./setup/integration-env.js";

const origin = "http://localhost:3100";
const PHOTON = [
  "taxonomy.manage",
  "question.read",
  "question.answers.read",
  "question.write",
  "question.import",
  "question.review",
  "question.publish",
  "blueprint.manage",
  "paper.read",
  "paper.generate",
  "expert.manage",
  "document.generate",
  "document.answers",
  "exam.publish",
  "exam.archive",
  "result.read",
  "result.release",
];
const LEGACY = [
  "courses",
  "tests",
  "learners",
  "subscriptions",
  "pricing",
  "books.edit",
  "books.photos",
  "inventory.adjust",
  "pricing.change",
  "payments.verify",
  "orders.process",
  "dispatch.manage",
  "cancellations.decide",
  "returns.review",
  "refunds.record",
  "reports.view",
];
const CATALOGUE = [...LEGACY, ...PHOTON];
const unknownKeys = (count: number) =>
  Array.from({ length: count }, (_, i) => "unregistered.key-" + String(i).padStart(3, "0"));
// Keys from a JSON array of { key } objects, checked rather than asserted.
function keysOf(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error("Expected an array.");
  return value.map((entry: unknown) => {
    const key: unknown = entry && typeof entry === "object" ? Reflect.get(entry, "key") : undefined;
    if (typeof key !== "string") throw new Error("Expected a permission key.");
    return key;
  });
}

describe("Staff permission management", () => {
  let app: NestExpressApplication;
  let db: PrismaService;
  let ownerId: string;

  async function session(userId: string) {
    const token = randomProof();
    await db.userSession.create({
      data: {
        userId,
        tokenHash: digest(token),
        administrative: true,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    return "studyverse_session=" + token;
  }
  async function user(role?: "OWNER" | "STAFF") {
    const email = randomUUID() + "@example.test";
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
  async function override(userId: string, key: string, effect: "ALLOW" | "DENY") {
    await db.userPermission.create({
      data: { user: { connect: { id: userId } }, permission: { connect: { key } }, effect },
    });
  }
  async function overrides(userId: string) {
    const rows = await db.userPermission.findMany({
      where: { userId },
      select: { effect: true, permission: { select: { key: true } } },
    });
    return rows.map((r) => r.effect + ":" + r.permission.key).toSorted();
  }
  const send = (method: "put" | "post", path: string, cookie: string, body: object) => {
    const agent = request(app.getHttpServer());
    const url = "/api/v1/admin/staff/" + path;
    return (method === "put" ? agent.put(url) : agent.post(url))
      .set("Cookie", cookie)
      .set("Origin", origin)
      .set("X-StudyVerse-Request", "1")
      .send(body);
  };
  const replace = (cookie: string, id: string, permissionKeys: string[], expectedRevision = 0) =>
    send("put", id + "/permissions", cookie, { permissionKeys, expectedRevision });
  const get = (path: string, cookie: string) =>
    request(app.getHttpServer())
      .get("/api/v1/admin/staff" + path)
      .set("Cookie", cookie);

  beforeAll(async () => {
    const config = testConfig({
      DATABASE_URL: TEST_DATABASE_URL,
      AUTH_PUBLIC_ORIGIN: origin,
      AUTH_AUDIT_KEY: "b".repeat(64),
      AUTH_SMTP_URL: "smtp://localhost:1",
      AUTH_MAIL_FROM: "fixture@example.test",
      AUTH_TERMS_VERSION: "test",
    });
    app = await createTestApp({ imports: [AppModule.forRoot(config)] }, config);
    db = app.get(PrismaService);
    ownerId = await user("OWNER");
  });
  beforeEach(async () => {
    // Each test starts with empty quotas; the shared database keeps rate buckets.
    await db.$executeRaw`DELETE FROM auth_rate_buckets`;
  });
  afterAll(async () => {
    // The identity suite bootstraps the first Owner in this disposable database.
    if (ownerId) await db.userRole.deleteMany({ where: { userId: ownerId } });
    await app.close();
  });

  describe("AUTHZ-05: replacement changes ALLOW grants only", () => {
    it("keeps an explicit DENY, even over a role grant, when replacing unrelated grants", async () => {
      const member = await user("STAFF");
      const role = await db.role.create({
        data: {
          key: "fixture-" + randomUUID(),
          name: "Fixture role",
          permissions: { create: { permission: { connect: { key: "pricing" } } } },
        },
      });
      await db.userRole.create({ data: { userId: member, roleId: role.id } });
      await override(member, "courses", "ALLOW");
      await override(member, "pricing", "DENY");
      const memberCookie = await session(member);
      const owner = await session(ownerId);

      // Before the correction, this request deleted the DENY and restored "pricing".
      const response = await replace(owner, member, ["learners", "question.read"]).expect(200);
      expect(response.body).toEqual({
        permissionKeys: ["learners", "question.read"],
        permissionRevision: 1,
      });
      expect(await overrides(member)).toEqual([
        "ALLOW:learners",
        "ALLOW:question.read",
        "DENY:pricing",
      ]);
      // Other suites can leave more than one page of Staff fixtures in this database.
      const previous = await db.user.findFirst({
        where: { id: { lt: member }, roles: { some: { role: { key: "STAFF" } } } },
        orderBy: { id: "desc" },
        select: { id: true },
      });
      const listed: unknown = (
        await get(previous ? "?after=" + previous.id : "", owner).expect(200)
      ).body;
      expect(listed).toContainEqual(
        expect.objectContaining({
          id: member,
          effectivePermissions: ["learners", "question.read"],
        }),
      );
      // Session invalidation is unchanged: the member must sign in again.
      await request(app.getHttpServer())
        .get("/api/v1/auth/session")
        .set("Cookie", memberCookie)
        .expect(401);
      const fresh = await session(member);
      const current = await request(app.getHttpServer())
        .get("/api/v1/auth/session")
        .set("Cookie", fresh)
        .expect(200);
      expect(current.body.permissions).toEqual(["learners", "question.read"]);
    });

    it("refuses to ALLOW a denied key with a documented conflict and changes nothing", async () => {
      const member = await user("STAFF");
      await override(member, "courses", "ALLOW");
      await override(member, "document.answers", "DENY");
      const memberCookie = await session(member);
      const owner = await session(ownerId);
      const response = await replace(owner, member, ["document.answers", "paper.read"]).expect(409);
      expect(response.body).toMatchObject({
        status: 409,
        code: "permission_denied_override",
        detail: "Explicitly denied permissions cannot be granted: document.answers.",
      });
      expect(await overrides(member)).toEqual(["ALLOW:courses", "DENY:document.answers"]);
      expect((await db.user.findUniqueOrThrow({ where: { id: member } })).permissionRevision).toBe(
        0,
      );
      expect(await db.auditLog.count({ where: { targetId: member } })).toBe(0);
      await request(app.getHttpServer())
        .get("/api/v1/auth/session")
        .set("Cookie", memberCookie)
        .expect(200);
    });

    it("writes an effect-aware audit record beside historical records", async () => {
      const member = await user("STAFF");
      await override(member, "courses", "ALLOW");
      await override(member, "tests", "ALLOW");
      await override(member, "pricing", "DENY");
      // A record in the original format: before listed every override, DENY included.
      const historical = await db.auditLog.create({
        data: {
          action: "staff.permissions.replace",
          actorUserId: ownerId,
          targetType: "User",
          targetId: member,
          metadata: { before: ["courses", "pricing"], after: ["courses", "tests"] },
        },
      });
      const owner = await session(ownerId);
      await replace(owner, member, ["tests", "question.read"]).expect(200);
      const audits = await db.auditLog.findMany({
        where: { targetId: member, action: "staff.permissions.replace" },
        orderBy: { createdAt: "asc" },
      });
      expect(audits).toHaveLength(2);
      expect(audits[0]).toEqual(historical);
      expect(audits[1]).toMatchObject({
        actorUserId: ownerId,
        metadata: {
          version: 2,
          before: ["courses", "tests"],
          after: ["question.read", "tests"],
          added: ["question.read"],
          removed: ["courses"],
          denied: ["pricing"],
          revision: 1,
        },
      });
    });

    it("serializes concurrent replacements: one wins, DENY survives, one audit", async () => {
      const member = await user("STAFF");
      await override(member, "pricing", "DENY");
      const [first, second] = [await session(ownerId), await session(ownerId)];
      const results = await Promise.all([
        replace(first, member, ["courses"]),
        replace(second, member, ["learners"]),
      ]);
      expect(results.map((r) => r.status).toSorted((a, b) => a - b)).toEqual([200, 409]);
      const loser = results.find((r) => r.status === 409);
      expect(loser?.body.code).toBe("permission_revision_conflict");
      const winner: unknown = results.find((r) => r.status === 200)?.body.permissionKeys;
      const final = await overrides(member);
      expect([
        ["ALLOW:courses", "DENY:pricing"],
        ["ALLOW:learners", "DENY:pricing"],
      ]).toContainEqual(final);
      expect(winner).toEqual([final[0].slice("ALLOW:".length)]);
      expect(
        await db.auditLog.count({
          where: { targetId: member, action: "staff.permissions.replace" },
        }),
      ).toBe(1);
    });

    it("reports a stale revision with its own code", async () => {
      const member = await user("STAFF");
      const owner = await session(ownerId);
      await replace(owner, member, ["courses"]).expect(200);
      const stale = await replace(owner, member, ["learners"], 0).expect(409);
      expect(stale.body.code).toBe("permission_revision_conflict");
      await replace(owner, member, ["learners"], 1).expect(200);
    });
  });

  describe("request limits and catalogue validation", () => {
    it("serves the registered catalogue and the shared limit to the Owner only", async () => {
      const owner = await session(ownerId);
      const catalogue = await get("/permissions", owner).expect(200);
      expect(catalogue.body.maxPermissionKeys).toBe(128);
      const keys = keysOf(catalogue.body.permissions);
      expect(keys).toEqual(expect.arrayContaining(CATALOGUE));
      expect(keys).toEqual(keys.toSorted());
      expect(catalogue.body.permissions).toContainEqual({
        key: "document.answers",
        description:
          "Restricted: generate and download answer keys, solutions and other answer-bearing documents.",
      });
      const staff = await session(await user("STAFF"));
      await get("/permissions", staff).expect(403);
    });

    it.each([
      [32, 200],
      [33, 200],
    ])("accepts %i registered keys in a replacement", async (count, status) => {
      const member = await user("STAFF");
      const owner = await session(ownerId);
      const keys = CATALOGUE.slice(0, count);
      const response = await replace(owner, member, keys).expect(status);
      expect(response.body.permissionKeys).toEqual(keys);
      expect(await overrides(member)).toHaveLength(count);
    });

    it("accepts all 33 registered keys and rejects 128 at catalogue validation, 129 at size validation", async () => {
      const member = await user("STAFF");
      const owner = await session(ownerId);
      // 128 keys pass the size limit and reach the catalogue check.
      const atLimit = await replace(owner, member, [...CATALOGUE, ...unknownKeys(95)]).expect(400);
      expect(atLimit.body).toMatchObject({ code: "unknown_permission" });
      // 129 keys fail request validation before any database work.
      const overLimit = await replace(owner, member, [...CATALOGUE, ...unknownKeys(96)]).expect(
        400,
      );
      expect(overLimit.body).toMatchObject({ code: "validation_failed" });
      expect(overLimit.body.errors).toEqual([
        {
          field: "permissionKeys",
          messages: ["permissionKeys must contain no more than 128 elements"],
        },
      ]);
      expect(await overrides(member)).toEqual([]);
      await replace(owner, member, CATALOGUE).expect(200);
      expect(await overrides(member)).toHaveLength(33);
    });

    it("rejects duplicate keys explicitly", async () => {
      const member = await user("STAFF");
      const owner = await session(ownerId);
      const response = await replace(owner, member, ["courses", "courses"]).expect(400);
      expect(response.body.code).toBe("validation_failed");
      expect(response.body.errors[0].field).toBe("permissionKeys");
    });

    it("applies the same boundaries to invitations", async () => {
      const owner = await session(ownerId);
      const invite = (permissionKeys: string[]) =>
        send("post", "invitations", owner, {
          email: randomUUID() + "@example.test",
          permissionKeys,
        });
      const all = await invite(CATALOGUE).expect(201);
      expect(all.body.permissions).toHaveLength(33);
      await invite(CATALOGUE.slice(0, 32)).expect(201);
      expect((await invite([...CATALOGUE, ...unknownKeys(95)]).expect(400)).body.code).toBe(
        "unknown_permission",
      );
      expect((await invite([...CATALOGUE, ...unknownKeys(96)]).expect(400)).body.code).toBe(
        "validation_failed",
      );
      expect((await invite(["courses", "courses"]).expect(400)).body.code).toBe(
        "validation_failed",
      );
    });
  });

  it("keeps an existing DENY override when an invitation for that key is accepted", async () => {
    const email = randomUUID() + "@example.test";
    const invited = await db.user.create({
      data: { email, normalizedEmail: email, displayName: "Invited" },
    });
    await override(invited.id, "courses", "DENY");
    const token = randomProof();
    await db.adminInvitation.create({
      data: {
        email,
        normalizedEmail: email,
        tokenHash: digest(token),
        invitedById: ownerId,
        expiresAt: new Date(Date.now() + 3600_000),
        permissions: {
          create: ["courses", "learners"].map((key) => ({ permission: { connect: { key } } })),
        },
      },
    });
    // Before the correction this acceptance failed with a 500 on the duplicate override.
    await request(app.getHttpServer())
      .post("/api/v1/auth/staff-invitations/accept")
      .set("Origin", origin)
      .set("X-StudyVerse-Request", "1")
      .send({ token, displayName: "Invited Staff", newPassword: "a long astronomy passphrase 57" })
      .expect(200);
    expect(await overrides(invited.id)).toEqual(["ALLOW:learners", "DENY:courses"]);
  });
});
