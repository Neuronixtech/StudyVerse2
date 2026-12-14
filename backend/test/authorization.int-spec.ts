import { randomUUID } from "node:crypto";
import request from "supertest";
import { BrowserRoute, HealthRoute, RequirePermissions } from "../src/identity/auth.guard.js";
import {
  Controller,
  createParamDecorator,
  Get,
  Req,
  Post,
  ForbiddenException,
  UnauthorizedException,
  ConflictException,
  type ExecutionContext,
} from "@nestjs/common";
import { ExecutionContextHost } from "@nestjs/core/helpers/execution-context-host.js";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { request as requestPrototype, type Request } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppModule } from "../src/app.module.js";
import { PrismaService } from "../src/database/prisma.service.js";
import { Authorization } from "../src/identity/authorization.js";
import { digest, lockUser, randomProof } from "../src/identity/security.js";
import { Sessions } from "../src/identity/session.service.js";
import { Staff } from "../src/identity/staff.service.js";
import { createTestApp, testConfig } from "../src/testing/create-test-app.js";
import { TEST_DATABASE_URL } from "./setup/integration-env.js";

// RR-01 and RR-04: a wrapping decorator that installs an anonymous function and copies no metadata.
const wrapAnonymously: MethodDecorator = (_target, _key, descriptor: PropertyDescriptor) => {
  const original: unknown = descriptor.value;
  if (typeof original !== "function") throw new Error("Expected a method.");
  descriptor.value = function (this: unknown, ...args: unknown[]) {
    return Reflect.apply(original, this, args);
  };
};

// F-1: a class decorator that returns a transparent Proxy of the controller.
const proxyClass = (): ClassDecorator => (target) => new Proxy(target, {});

// RR-02: hands a route handler the real execution context Nest built for its request.
const RouteContext = createParamDecorator((_data: unknown, context: ExecutionContext) => context);

// The handler a context names, read from the prototype as Nest does.
function handlerOf(type: { prototype: object }, name: string) {
  const handler: unknown = Reflect.get(type.prototype, name);
  if (typeof handler !== "function") throw new Error("Missing fixture handler.");
  return handler;
}

// A health route outside any HTTP fixture app, for authorization context tests.
@HealthRoute()
class HealthFixture {
  probe() {
    return "ok";
  }
}

describe("transactional administrative authorization", () => {
  let app: NestExpressApplication;
  let db: PrismaService;
  let authorization: Authorization;
  let staff: Staff;
  let owner: Awaited<ReturnType<typeof actor>>;
  const key = "fixture." + randomUUID();
  const requirement = { mode: "all", keys: [key] } as const;

  const controllerKey = "fixture." + randomUUID();
  const methodKey = "fixture." + randomUUID();
  const alternative = "fixture." + randomUUID();
  let afterGuard: () => Promise<unknown>;

  async function guardedWrite(req: Request) {
    await afterGuard();
    // Deliberately supply a weaker service policy and a different permission.
    return authorization.mutate(
      req,
      requirement,
      async (tx, principal) => {
        await tx.user.update({
          where: { id: principal.userId },
          data: { displayName: "Changed" },
        });
      },
      { policy: "session" },
    );
  }

  // This controller is only registered in this disposable test application.
  @Controller("transaction-fixture")
  @BrowserRoute("recent")
  @RequirePermissions({ mode: "any", keys: [controllerKey, alternative] })
  class GuardedAction {
    @Post()
    @RequirePermissions({ mode: "any", keys: [methodKey, alternative] })
    async write(@Req() req: Request) {
      return guardedWrite(req);
    }
  }

  // F-1: the same class requirements beneath a Proxy that Nest routes instead of the class.
  @Controller("transaction-fixture-proxied")
  @proxyClass()
  @BrowserRoute("recent")
  @RequirePermissions({ mode: "any", keys: [controllerKey, alternative] })
  class ProxiedGuardedAction {
    @Post()
    @RequirePermissions({ mode: "any", keys: [methodKey, alternative] })
    async write(@Req() req: Request) {
      return guardedWrite(req);
    }
  }

  // The same route inherited by a subclass whose override is wrapped. The class and base
  // method requirements, recency included, must still apply at the guard and under lock.
  @Controller("transaction-fixture-inherited")
  class InheritedGuardedAction extends GuardedAction {
    @Post()
    @wrapAnonymously
    override async write(@Req() req: Request) {
      return super.write(req);
    }
  }

  // The trusted path: a real request through the global guard binds the context.
  const captured: { req?: Request } = {};
  const take = () => captured.req;
  @Controller("bind-fixture")
  @BrowserRoute("session")
  class BindFixture {
    @Get()
    bind(@Req() req: Request) {
      captured.req = req;
    }
  }

  @Controller("bind-owner-fixture")
  @BrowserRoute("owner")
  @RequirePermissions(requirement)
  class BindOwnerFixture {
    @Get()
    bind(@Req() req: Request) {
      captured.req = req;
    }
  }

  // RR-02: public routes try to manufacture an authenticated context.
  @Controller("public-fixture")
  @BrowserRoute("public")
  class PublicFixture {
    @Post("self-bind")
    async selfBind(@RouteContext() context: ExecutionContext, @Req() req: Request) {
      await authorization.authorize(context);
      return guardedWrite(req);
    }

    @Post("mutate")
    async write(@Req() req: Request) {
      return guardedWrite(req);
    }
  }

  async function bind(cookie: string, path = "bind-fixture") {
    delete captured.req;
    await request(app.getHttpServer())
      .get("/api/v1/" + path)
      .set("Cookie", cookie)
      .expect(200);
    const req = take();
    if (!req) throw new Error("The fixture route did not run.");
    return req;
  }

  function post(member: typeof owner, path = "transaction-fixture") {
    return request(app.getHttpServer())
      .post("/api/v1/" + path)
      .set("Cookie", member.req.headers.cookie!)
      .set("Origin", "http://localhost:3100")
      .set("X-StudyVerse-Request", "1")
      .send({ policy: "session", groups: [] });
  }

  async function actor(role: "OWNER" | "STAFF" = "STAFF") {
    const email = randomUUID() + "@example.test";
    const token = randomProof();
    const user = await db.user.create({
      data: {
        email,
        normalizedEmail: email,
        displayName: "Original",
        emailVerifiedAt: new Date(),
        roles: { create: { role: { connect: { key: role } } } },
        sessions: {
          create: {
            tokenHash: digest(token),
            administrative: true,
            expiresAt: new Date(Date.now() + 3600_000),
          },
        },
      },
    });
    // Bind the authenticated request context through the real HTTP guard.
    const req = await bind("studyverse_session=" + token);
    return { id: user.id, req, tokenHash: digest(token) };
  }

  async function grantedStaff() {
    const member = await actor();
    await db.userPermission.create({
      data: {
        user: { connect: { id: member.id } },
        permission: { connect: { key } },
        effect: "ALLOW",
      },
    });
    return member;
  }

  beforeAll(async () => {
    const config = testConfig({
      DATABASE_URL: TEST_DATABASE_URL,
      AUTH_PUBLIC_ORIGIN: "http://localhost:3100",
      AUTH_AUDIT_KEY: "a".repeat(64),
      AUTH_SMTP_URL: "smtp://localhost:1",
      AUTH_MAIL_FROM: "fixture@example.test",
      AUTH_TERMS_VERSION: "test",
    });
    app = await createTestApp(
      {
        imports: [AppModule.forRoot(config)],
        controllers: [
          GuardedAction,
          InheritedGuardedAction,
          ProxiedGuardedAction,
          BindFixture,
          BindOwnerFixture,
          PublicFixture,
        ],
      },
      config,
    );
    db = app.get(PrismaService);
    authorization = app.get(Authorization);
    staff = app.get(Staff);
    await db.permission.createMany({
      data: [key, controllerKey, methodKey, alternative].map((keyName) => ({ key: keyName })),
    });
    owner = await actor("OWNER");
  });
  beforeEach(async () => {
    // Fixture binding sends many requests; start each test with empty quotas.
    await db.$executeRaw`DELETE FROM auth_rate_buckets`;
  });
  afterAll(async () => {
    // The separate identity suite exercises first-Owner bootstrap in this disposable DB.
    if (owner) await db.userRole.deleteMany({ where: { userId: owner.id } });
    await app.close();
  });

  function change(member: typeof owner, targetId = member.id, expectedRevision = 0) {
    return authorization.mutate(
      member.req,
      requirement,
      async (tx, principal) => {
        if (principal.userId !== targetId) throw new ForbiddenException();
        await tx.user.update({ where: { id: targetId }, data: { displayName: "Changed" } });
        return principal.permissionRevision;
      },
      { expectedRevision },
    );
  }

  it("resolves role grants and DENY from current data, including after removing an override", async () => {
    const member = await actor();
    const role = await db.role.create({
      data: {
        key: randomUUID(),
        name: "Fixture",
        permissions: { create: { permission: { connect: { key } } } },
      },
    });
    await db.userRole.create({ data: { roleId: role.id, userId: member.id } });
    await expect(change(member)).resolves.toBe(0);
    const override = await db.userPermission.create({
      data: {
        user: { connect: { id: member.id } },
        permission: { connect: { key } },
        effect: "DENY",
      },
    });
    await expect(change(member)).rejects.toThrow(ForbiddenException);
    await db.userPermission.delete({
      where: { userId_permissionId: { userId: member.id, permissionId: override.permissionId } },
    });
    await expect(change(member)).resolves.toBe(0);
  });

  it("checks current revision, resource scope even for Owner, and transaction rollback", async () => {
    const member = await grantedStaff();
    await expect(change(member, member.id, 1)).rejects.toThrow(ConflictException);
    await expect(change(owner, member.id)).rejects.toThrow(ForbiddenException);
    await expect(change(member, owner.id)).rejects.toThrow(ForbiddenException);
    await expect(
      authorization.mutate(member.req, requirement, async (tx, principal) => {
        await tx.user.update({
          where: { id: principal.userId },
          data: { displayName: "Rolled back" },
        });
        throw new Error("Abort fixture");
      }),
    ).rejects.toThrow("Abort fixture");
    expect(await db.user.findUniqueOrThrow({ where: { id: member.id } })).toMatchObject({
      displayName: "Original",
    });
  });

  it("rechecks after a successful guard read and rejects stale grant replacement", async () => {
    const member = await grantedStaff();
    await expect(authorization.check(member.req, requirement)).resolves.toMatchObject({
      userId: member.id,
      owner: false,
    });
    await staff.grants(owner.req, member.id, { permissionKeys: [], expectedRevision: 0 });
    await expect(
      staff.grants(owner.req, member.id, { permissionKeys: [key], expectedRevision: 0 }),
    ).rejects.toThrow(ConflictException);
    await expect(change(member)).rejects.toThrow(UnauthorizedException);
    expect(await db.user.findUniqueOrThrow({ where: { id: member.id } })).toMatchObject({
      permissionRevision: 1,
      displayName: "Original",
    });
  });

  it.each(["controller", "method", "service", "recency", "replacement", "unchanged"])(
    "rechecks the real HTTP decision under lock after %s",
    async (scenario) => {
      const member = await grantedStaff();
      for (const granted of [controllerKey, methodKey]) {
        await db.userPermission.create({
          data: { user: { connect: { id: member.id } }, permission: { connect: { key: granted } } },
        });
      }
      let reached = false;
      afterGuard = async () => {
        reached = true;
        if (scenario === "unchanged") return;
        if (scenario === "recency") {
          await db.userSession.update({
            where: { tokenHash: member.tokenHash },
            data: { authenticatedAt: new Date(0) },
          });
        } else if (scenario === "replacement") {
          await staff.grants(owner.req, member.id, { expectedRevision: 0, permissionKeys: [key] });
        } else {
          const removed =
            scenario === "controller" ? controllerKey : scenario === "method" ? methodKey : key;
          await db.userPermission.updateMany({
            where: { userId: member.id, permission: { key: removed } },
            data: { effect: "DENY" },
          });
        }
      };
      await post(member).expect(
        scenario === "unchanged"
          ? 201
          : scenario === "recency" || scenario === "replacement"
            ? 401
            : 403,
      );
      expect(reached).toBe(true);
      expect((await db.user.findUniqueOrThrow({ where: { id: member.id } })).displayName).toBe(
        scenario === "unchanged" ? "Changed" : "Original",
      );
    },
  );

  it.each(["controller", "method", "service", "recency", "unchanged"])(
    "rechecks an inherited route with a wrapped override under lock after %s",
    async (scenario) => {
      const member = await grantedStaff();
      for (const granted of [controllerKey, methodKey]) {
        await db.userPermission.create({
          data: { user: { connect: { id: member.id } }, permission: { connect: { key: granted } } },
        });
      }
      let reached = false;
      afterGuard = async () => {
        reached = true;
        if (scenario === "unchanged") return;
        if (scenario === "recency") {
          await db.userSession.update({
            where: { tokenHash: member.tokenHash },
            data: { authenticatedAt: new Date(0) },
          });
          return;
        }
        const removed =
          scenario === "controller" ? controllerKey : scenario === "method" ? methodKey : key;
        await db.userPermission.updateMany({
          where: { userId: member.id, permission: { key: removed } },
          data: { effect: "DENY" },
        });
      };
      await post(member, "transaction-fixture-inherited").expect(
        scenario === "unchanged" ? 201 : scenario === "recency" ? 401 : 403,
      );
      expect(reached).toBe(true);
      expect((await db.user.findUniqueOrThrow({ where: { id: member.id } })).displayName).toBe(
        scenario === "unchanged" ? "Changed" : "Original",
      );
    },
  );

  it("refuses the inherited, wrapped route at the guard without the base method grant", async () => {
    const member = await grantedStaff();
    await db.userPermission.create({
      data: {
        user: { connect: { id: member.id } },
        permission: { connect: { key: controllerKey } },
      },
    });
    let reached = false;
    afterGuard = async () => {
      reached = true;
    };
    await post(member, "transaction-fixture-inherited").expect(403);
    expect(reached).toBe(false);
  });

  it.each(["controller", "method", "service", "recency", "unchanged"])(
    "rechecks a proxied controller's class requirements under lock after %s",
    async (scenario) => {
      const member = await grantedStaff();
      for (const granted of [controllerKey, methodKey]) {
        await db.userPermission.create({
          data: { user: { connect: { id: member.id } }, permission: { connect: { key: granted } } },
        });
      }
      let reached = false;
      afterGuard = async () => {
        reached = true;
        if (scenario === "unchanged") return;
        if (scenario === "recency") {
          await db.userSession.update({
            where: { tokenHash: member.tokenHash },
            data: { authenticatedAt: new Date(0) },
          });
          return;
        }
        const removed =
          scenario === "controller" ? controllerKey : scenario === "method" ? methodKey : key;
        await db.userPermission.updateMany({
          where: { userId: member.id, permission: { key: removed } },
          data: { effect: "DENY" },
        });
      };
      await post(member, "transaction-fixture-proxied").expect(
        scenario === "unchanged" ? 201 : scenario === "recency" ? 401 : 403,
      );
      expect(reached).toBe(true);
      expect((await db.user.findUniqueOrThrow({ where: { id: member.id } })).displayName).toBe(
        scenario === "unchanged" ? "Changed" : "Original",
      );
    },
  );

  it("refuses the proxied route at the guard without the controller grant", async () => {
    const member = await grantedStaff();
    await db.userPermission.create({
      data: { user: { connect: { id: member.id } }, permission: { connect: { key: methodKey } } },
    });
    let reached = false;
    afterGuard = async () => {
      reached = true;
    };
    await post(member, "transaction-fixture-proxied").expect(403);
    expect(reached).toBe(false);
    expect((await db.user.findUniqueOrThrow({ where: { id: member.id } })).displayName).toBe(
      "Original",
    );
  });

  describe("RR-02: authenticated context comes only from the guard", () => {
    it("refuses a public route that binds its own context, before any write", async () => {
      const member = await grantedStaff();
      let reached = false;
      afterGuard = async () => {
        reached = true;
      };
      const publicPost = (path: string) =>
        request(app.getHttpServer())
          .post("/api/v1/public-fixture/" + path)
          .set("Cookie", member.req.headers.cookie!)
          .set("Origin", "http://localhost:3100")
          .set("X-StudyVerse-Request", "1")
          .send({});
      // Self-binding is refused at authorize, before the service is reached.
      await publicPost("self-bind").expect(403);
      expect(reached).toBe(false);
      // Calling the service directly reaches it, but there is no bound context.
      await publicPost("mutate").expect(403);
      expect(reached).toBe(true);
      expect((await db.user.findUniqueOrThrow({ where: { id: member.id } })).displayName).toBe(
        "Original",
      );
    });

    it("refuses health, non-HTTP and synthetic contexts", async () => {
      const member = await grantedStaff();
      const synthetic: Request = Object.create(requestPrototype);
      synthetic.headers = { ...member.req.headers };
      const health = new ExecutionContextHost(
        [synthetic, {}],
        HealthFixture,
        handlerOf(HealthFixture, "probe"),
      );
      await expect(authorization.authorize(health)).rejects.toThrow(ForbiddenException);
      const rpc = new ExecutionContextHost(
        [synthetic, {}],
        BindFixture,
        handlerOf(BindFixture, "bind"),
      );
      rpc.setType("rpc");
      await expect(authorization.authorize(rpc)).rejects.toThrow(ForbiddenException);
      // Neither attempt bound the synthetic request.
      await expect(authorization.check(synthetic, requirement)).rejects.toThrow(ForbiddenException);
      await expect(authorization.mutate(synthetic, requirement, async () => true)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it("checks reads against current data and the bound route, never a caller principal", async () => {
      const member = await grantedStaff();
      await expect(authorization.check(member.req, requirement)).resolves.toMatchObject({
        userId: member.id,
      });
      await db.userPermission.updateMany({
        where: { userId: member.id, permission: { key } },
        data: { effect: "DENY" },
      });
      await expect(authorization.check(member.req, requirement)).rejects.toThrow(
        ForbiddenException,
      );
      // A route policy of Owner is kept for the read check too.
      const ownerReq = await bind(owner.req.headers.cookie!, "bind-owner-fixture");
      await expect(authorization.check(ownerReq, requirement)).resolves.toMatchObject({
        owner: true,
      });
      // Switching the cookie on a bound request is refused.
      member.req.headers.cookie = owner.req.headers.cookie;
      await expect(authorization.check(member.req, requirement)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  it("refuses copied requests, re-binding and switching the authenticated session", async () => {
    const member = await grantedStaff();
    const copy: Request = Object.create(requestPrototype);
    copy.headers = { ...member.req.headers };
    await expect(authorization.mutate(copy, requirement, async () => true)).rejects.toThrow(
      ForbiddenException,
    );
    const rebind = new ExecutionContextHost(
      [member.req, {}],
      BindFixture,
      handlerOf(BindFixture, "bind"),
    );
    await expect(authorization.authorize(rebind)).rejects.toThrow(ForbiddenException);
    member.req.headers.cookie = owner.req.headers.cookie;
    await expect(change(member, owner.id)).rejects.toThrow(ForbiddenException);
  });

  it("retains Owner at mutation even if the same actor now holds only Staff grants", async () => {
    const member = await grantedStaff();
    const role = await db.userRole.create({
      data: { user: { connect: { id: member.id } }, role: { connect: { key: "OWNER" } } },
    });
    let req: Request;
    try {
      req = await bind(member.req.headers.cookie!, "bind-owner-fixture");
    } finally {
      await db.userRole.delete({
        where: { userId_roleId: { userId: member.id, roleId: role.roleId } },
      });
    }
    await expect(
      authorization.mutate(req, requirement, async () => true, { policy: "session" }),
    ).rejects.toThrow(ForbiddenException);
  });

  // Observe the actual database wait graph before releasing a lock. No timing sleeps.
  async function waitForBlocker(pid: number) {
    return vi.waitFor(
      async () => {
        const rows = await db.$queryRaw<{ pid: number }[]>`
        SELECT pid FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`;
        expect(rows).toHaveLength(1);
        return rows[0].pid;
      },
      { interval: 10, timeout: 2000 },
    );
  }

  for (const action of ["revocation", "suspension"] as const) {
    const restrict = (id: string) =>
      action === "revocation"
        ? staff.grants(owner.req, id, { permissionKeys: [], expectedRevision: 0 })
        : staff.status(owner.req, id, true, "Fixture suspension");

    it("commits an authorized mutation before competing " + action, async () => {
      const member = await grantedStaff();
      const unrelated = await grantedStaff();
      let pending: ReturnType<typeof restrict> | undefined;
      await authorization.mutate(member.req, requirement, async (tx, principal) => {
        const [connection] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
        pending = restrict(member.id);
        await waitForBlocker(connection.pid);
        await expect(change(unrelated)).resolves.toBe(0);
        await tx.user.update({ where: { id: principal.userId }, data: { displayName: "Changed" } });
      });
      await pending;
      await expect(change(member)).rejects.toThrow(UnauthorizedException);
      expect(await db.user.findUniqueOrThrow({ where: { id: member.id } })).toMatchObject({
        displayName: "Changed",
      });
    });

    it("rejects a queued mutation when " + action + " wins the user lock", async () => {
      const member = await grantedStaff();
      let restriction: ReturnType<typeof restrict> | undefined;
      let mutation: Promise<void> | undefined;
      await db.$transaction(async (tx) => {
        await lockUser(tx, member.id);
        const [connection] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
        restriction = restrict(member.id);
        const waiting = await waitForBlocker(connection.pid);
        mutation = expect(change(member)).rejects.toThrow(UnauthorizedException);
        await waitForBlocker(waiting);
      });
      await Promise.all([restriction, mutation]);
      expect(await db.user.findUniqueOrThrow({ where: { id: member.id } })).toMatchObject({
        displayName: "Original",
      });
    });
  }

  it("serializes with session-only rotation even without an actor lock", async () => {
    const member = await grantedStaff();
    let rotation: Promise<unknown> | undefined;
    await authorization.mutate(member.req, requirement, async (tx) => {
      const [connection] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      rotation = db.userSession
        .update({ where: { tokenHash: member.tokenHash }, data: { revokedAt: new Date() } })
        .then((row) => row.id);
      await waitForBlocker(connection.pid);
    });
    await rotation;
    await expect(change(member)).rejects.toThrow(UnauthorizedException);
  });

  it("refuses a mutation queued behind independent session revocation", async () => {
    const member = await grantedStaff();
    let pending: Promise<void> | undefined;
    await db.$transaction(async (tx) => {
      await tx.userSession.update({
        where: { tokenHash: member.tokenHash },
        data: { revokedAt: new Date() },
      });
      const [connection] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      pending = expect(change(member)).rejects.toThrow(UnauthorizedException);
      await waitForBlocker(connection.pid);
    });
    await pending;
    expect((await db.user.findUniqueOrThrow({ where: { id: member.id } })).displayName).toBe(
      "Original",
    );
  });

  it("serializes two Staff replacements at the same revision and audits only the winner", async () => {
    const member = await grantedStaff();
    let first: ReturnType<typeof staff.grants> | undefined;
    let second: Promise<void> | undefined;
    await db.$transaction(async (tx) => {
      await lockUser(tx, member.id);
      const [connection] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      first = staff.grants(owner.req, member.id, {
        permissionKeys: [methodKey],
        expectedRevision: 0,
      });
      const waiting = await waitForBlocker(connection.pid);
      second = expect(
        staff.grants(owner.req, member.id, {
          permissionKeys: [controllerKey],
          expectedRevision: 0,
        }),
      ).rejects.toThrow(ConflictException);
      await waitForBlocker(waiting);
    });
    await expect(first).resolves.toEqual({ permissionKeys: [methodKey], permissionRevision: 1 });
    await second;
    await expect(change(member)).rejects.toThrow(UnauthorizedException);
    const fresh = await freshSession(member.id);
    const current = await app.get(Sessions).current(db, fresh.req);
    expect(current.user.permissionRevision).toBe(1);
    expect(current.rights.permissions).toEqual([methodKey]);
    const audits = await db.auditLog.findMany({
      where: { targetId: member.id, action: "staff.permissions.replace" },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorUserId: owner.id,
      metadata: { before: [key], after: [methodKey] },
    });
  });

  async function freshSession(userId: string) {
    const token = randomProof();
    const tokenHash = digest(token);
    await db.userSession.create({
      data: { userId, tokenHash, administrative: true, expiresAt: new Date(Date.now() + 3600_000) },
    });
    const req: Request = Object.create(requestPrototype);
    req.headers = { cookie: "studyverse_session=" + token };
    return { req, tokenHash };
  }

  it.each(["replacement", "suspension"])(
    "revalidates Owner after a target wait before %s",
    async (action) => {
      const member = await grantedStaff();
      const acting = await freshSession(owner.id);
      let pending: Promise<void> | undefined;
      await db.$transaction(async (tx) => {
        await lockUser(tx, member.id);
        const [connection] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
        const operation =
          action === "replacement"
            ? staff.grants(acting.req, member.id, { permissionKeys: [], expectedRevision: 0 })
            : staff.status(acting.req, member.id, true, "Fixture suspension");
        pending = expect(operation).rejects.toThrow(UnauthorizedException);
        await waitForBlocker(connection.pid);
        // A sign-in holding the Staff row rotates the browser's previous Owner session.
        await tx.userSession.update({
          where: { tokenHash: acting.tokenHash },
          data: { revokedAt: new Date() },
        });
      });
      await pending;
      expect(await db.user.findUniqueOrThrow({ where: { id: member.id } })).toMatchObject({
        status: "ACTIVE",
        permissionRevision: 0,
      });
      expect(await db.auditLog.count({ where: { targetId: member.id } })).toBe(0);
      await expect(change(member)).resolves.toBe(0);
    },
  );

  it("holds the Owner session through a grant write before rotation can commit", async () => {
    const member = await grantedStaff();
    const acting = await freshSession(owner.id);
    let replacement: ReturnType<typeof staff.grants> | undefined;
    let rotation: Promise<unknown> | undefined;
    await db.$transaction(async (tx) => {
      // Block the replacement at its final revocation of the target's sessions.
      await tx.$queryRaw`SELECT id FROM user_sessions WHERE token_hash = ${member.tokenHash} FOR UPDATE`;
      const [connection] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      replacement = staff.grants(acting.req, member.id, {
        permissionKeys: [],
        expectedRevision: 0,
      });
      const waiting = await waitForBlocker(connection.pid);
      rotation = db.userSession
        .update({ where: { tokenHash: acting.tokenHash }, data: { revokedAt: new Date() } })
        .then((row) => row.id);
      await waitForBlocker(waiting);
    });
    await expect(replacement).resolves.toMatchObject({ permissionRevision: 1 });
    await rotation;
    await expect(
      staff.grants(acting.req, member.id, { permissionKeys: [key], expectedRevision: 1 }),
    ).rejects.toThrow(UnauthorizedException);
    expect(
      await db.auditLog.count({
        where: { targetId: member.id, action: "staff.permissions.replace" },
      }),
    ).toBe(1);
  });
});
