// AUTHZ-08: bounded authorization transactions on PostgreSQL. This app uses small limits
// so each failure is reached quickly and deterministically. These are functional
// measurements on a disposable database, not production capacity figures.
import { randomUUID } from "node:crypto";
import { Controller, Get, Req } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Request } from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppModule } from "../src/app.module.js";
import { testConfig as appConfig } from "../src/testing/create-test-app.js";
import {
  boundedTransaction,
  TransientDatabaseException,
} from "../src/database/bounded-transaction.js";
import { PrismaService } from "../src/database/prisma.service.js";
import type { Prisma } from "../src/generated/prisma/client.js";
import { BrowserRoute } from "../src/identity/auth.guard.js";
import { Authorization } from "../src/identity/authorization.js";
import { digest, lockUser, randomProof } from "../src/identity/security.js";
import { createTestApp } from "../src/testing/create-test-app.js";
import { TEST_DATABASE_URL } from "./setup/integration-env.js";

const origin = "http://localhost:3100";
const limits = {
  AUTHZ_TX_MAX_WAIT_MS: "300",
  AUTHZ_TX_TIMEOUT_MS: "1500",
  AUTHZ_LOCK_TIMEOUT_MS: "200",
  AUTHZ_STATEMENT_TIMEOUT_MS: "400",
  AUTHZ_IDLE_TIMEOUT_MS: "300",
};

const noop = () => {};

// A deferred that a test releases, to hold a lock or a connection deterministically.
function gate() {
  let open: () => void = noop;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

describe("bounded authorization transactions", () => {
  let app: NestExpressApplication;
  let db: PrismaService;
  let authorization: Authorization;
  let ownerId: string;
  const captured: { req?: Request } = {};
  const take = () => captured.req;
  const key = "fixture." + randomUUID();
  const requirement = { mode: "all", keys: [key] } as const;

  @Controller("limits-bind")
  @BrowserRoute("session")
  class BindFixture {
    @Get()
    bind(@Req() req: Request) {
      captured.req = req;
    }
  }

  async function user(role: "OWNER" | "STAFF") {
    const email = randomUUID() + "@example.test";
    const token = randomProof();
    const created = await db.user.create({
      data: {
        email,
        normalizedEmail: email,
        displayName: "Original",
        emailVerifiedAt: new Date(),
        roles: { create: { role: { connect: { key: role } } } },
        permissionOverrides: { create: { permission: { connect: { key } } } },
        sessions: {
          create: {
            tokenHash: digest(token),
            administrative: true,
            expiresAt: new Date(Date.now() + 3600_000),
          },
        },
      },
    });
    return { id: created.id, cookie: "studyverse_session=" + token };
  }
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
  async function bound(cookie: string) {
    delete captured.req;
    await request(app.getHttpServer()).get("/api/v1/limits-bind").set("Cookie", cookie).expect(200);
    const req = take();
    if (!req) throw new Error("The fixture route did not run.");
    return req;
  }
  const rename = (
    req: Request,
    userId: string,
    during: (tx: Prisma.TransactionClient) => Promise<unknown>,
  ) =>
    authorization.mutate(req, requirement, async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { displayName: "Changed" } });
      await during(tx);
      return "committed";
    });
  const nameOf = async (id: string) =>
    (await db.user.findUniqueOrThrow({ where: { id } })).displayName;
  const replace = (cookie: string, id: string) =>
    request(app.getHttpServer())
      .put("/api/v1/admin/staff/" + id + "/permissions")
      .set("Cookie", cookie)
      .set("Origin", origin)
      .set("X-StudyVerse-Request", "1")
      .send({ permissionKeys: ["courses"], expectedRevision: 0 });

  // Holds a row lock on the user in a separate transaction until released.
  async function holdUserLock(id: string) {
    const held = gate();
    const locked = gate();
    const holder = db.$transaction(
      async (tx) => {
        await lockUser(tx, id);
        locked.open();
        await held.opened;
      },
      { timeout: 10_000 },
    );
    await locked.opened;
    return {
      release: async () => {
        held.open();
        await holder;
      },
    };
  }

  beforeAll(async () => {
    const config = appConfig({
      DATABASE_URL: TEST_DATABASE_URL,
      DATABASE_POOL_MAX: "4",
      DATABASE_CONNECT_TIMEOUT_MS: "500",
      AUTH_PUBLIC_ORIGIN: origin,
      AUTH_AUDIT_KEY: "c".repeat(64),
      AUTH_SMTP_URL: "smtp://localhost:1",
      AUTH_MAIL_FROM: "fixture@example.test",
      AUTH_TERMS_VERSION: "test",
      ...limits,
    });
    app = await createTestApp(
      { imports: [AppModule.forRoot(config)], controllers: [BindFixture] },
      config,
    );
    db = app.get(PrismaService);
    authorization = app.get(Authorization);
    await db.permission.create({ data: { key } });
    ownerId = (await user("OWNER")).id;
  });
  beforeEach(async () => {
    await db.$executeRaw`DELETE FROM auth_rate_buckets`;
  });
  afterAll(async () => {
    if (ownerId) await db.userRole.deleteMany({ where: { userId: ownerId } });
    await app.close();
  });

  it("sets the limits for the transaction only, never for the pooled connection", async () => {
    const member = await user("STAFF");
    const req = await bound(member.cookie);
    const settings = await authorization.mutate(
      req,
      requirement,
      (tx) =>
        tx.$queryRaw<{ lock: string; statement: string; idle: string }[]>`SELECT
        current_setting('lock_timeout') AS lock,
        current_setting('statement_timeout') AS statement,
        current_setting('idle_in_transaction_session_timeout') AS idle`,
    );
    expect(settings).toEqual([{ lock: "200ms", statement: "400ms", idle: "300ms" }]);
    // Every pooled connection is back at the server defaults afterwards.
    const after = await Promise.all(
      Array.from(
        { length: 4 },
        () => db.$queryRaw<{ lock: string }[]>`SELECT current_setting('lock_timeout') AS lock`,
      ),
    );
    expect(after.flat()).toEqual(Array.from({ length: 4 }, () => ({ lock: "0" })));
  });

  it.each(["replacement", "suspension"])(
    "answers 503 when %s cannot lock the Staff member in time, and changes nothing",
    async (action) => {
      const member = await user("STAFF");
      const cookie = await session(ownerId);
      const lock = await holdUserLock(member.id);
      const started = Date.now();
      const response =
        action === "replacement"
          ? await replace(cookie, member.id)
          : await request(app.getHttpServer())
              .post("/api/v1/admin/staff/" + member.id + "/suspend")
              .set("Cookie", cookie)
              .set("Origin", origin)
              .set("X-StudyVerse-Request", "1")
              .send({ reason: "Fixture suspension" });
      const waited = Date.now() - started;
      await lock.release();
      expect(response.status).toBe(503);
      expect(response.headers["retry-after"]).toBe("2");
      expect(response.body).toMatchObject({ code: "database_busy" });
      expect(waited).toBeLessThan(1500);
      expect(await db.user.findUniqueOrThrow({ where: { id: member.id } })).toMatchObject({
        status: "ACTIVE",
        permissionRevision: 0,
      });
      expect(await db.auditLog.count({ where: { targetId: member.id } })).toBe(0);
      expect(await db.userSession.count({ where: { userId: member.id, revokedAt: null } })).toBe(1);
      // Recovery: the same operation succeeds once the lock is free.
      if (action === "replacement") await replace(cookie, member.id).expect(200);
    },
  );

  it("rolls back on a statement timeout", async () => {
    const member = await user("STAFF");
    const req = await bound(member.cookie);
    await expect(
      rename(req, member.id, (tx) => tx.$queryRaw`SELECT 1 AS slept FROM pg_sleep(1)`),
    ).rejects.toBeInstanceOf(TransientDatabaseException);
    expect(await nameOf(member.id)).toBe("Original");
  });

  it("rolls back when the transaction exceeds its total time", async () => {
    const member = await user("STAFF");
    const req = await bound(member.cookie);
    // Busy statements below the statement and idle limits, past the 1.5 s total.
    await expect(
      rename(req, member.id, async (tx) => {
        for (let i = 0; i < 6; i++) await tx.$queryRaw`SELECT 1 AS slept FROM pg_sleep(0.3)`;
      }),
    ).rejects.toBeInstanceOf(TransientDatabaseException);
    expect(await nameOf(member.id)).toBe("Original");
  });

  it("rolls back when the transaction sits idle, and the pool recovers", async () => {
    const member = await user("STAFF");
    const req = await bound(member.cookie);
    await expect(
      rename(req, member.id, async (tx) => {
        await new Promise((resolve) => setTimeout(resolve, 700));
        await tx.$queryRaw`SELECT 1`;
      }),
    ).rejects.toBeInstanceOf(TransientDatabaseException);
    expect(await nameOf(member.id)).toBe("Original");
    await expect(rename(req, member.id, async () => {})).resolves.toBe("committed");
    expect(await nameOf(member.id)).toBe("Changed");
  });

  it("refuses quickly when the pool is saturated, then recovers", async () => {
    const member = await user("STAFF");
    const req = await bound(member.cookie);
    const held = gate();
    const holders: Promise<void>[] = [];
    let busy = 0;
    const allBusy = gate();
    for (let i = 0; i < 4; i++) {
      holders.push(
        db.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT 1`;
            if (++busy === 4) allBusy.open();
            await held.opened;
          },
          { timeout: 10_000, maxWait: 5_000 },
        ),
      );
    }
    await allBusy.opened;
    const started = Date.now();
    await expect(rename(req, member.id, async () => {})).rejects.toBeInstanceOf(
      TransientDatabaseException,
    );
    expect(Date.now() - started).toBeLessThan(1000);
    // A request needing a connection outside any transaction gets 503, not 500.
    const response = await request(app.getHttpServer())
      .get("/api/v1/limits-bind")
      .set("Cookie", member.cookie);
    expect(response.status).toBe(503);
    expect(response.headers["retry-after"]).toBe("2");
    held.open();
    await Promise.all(holders);
    await expect(rename(req, member.id, async () => {})).resolves.toBe("committed");
  });

  it("classifies an unreachable database as transient", async () => {
    const unreachable = new PrismaService(
      appConfig({
        DATABASE_URL: "postgresql://nobody:none@127.0.0.1:1/unreachable_test",
        DATABASE_CONNECT_TIMEOUT_MS: "200",
      }),
    );
    try {
      await expect(
        boundedTransaction(
          unreachable,
          {
            maxWaitMs: 300,
            timeoutMs: 1000,
            lockTimeoutMs: 100,
            statementTimeoutMs: 100,
            idleTimeoutMs: 100,
          },
          async () => "unexpected",
        ),
      ).rejects.toBeInstanceOf(TransientDatabaseException);
    } finally {
      await unreachable.$disconnect();
    }
  });

  it("leaves no connection idle in a transaction", async () => {
    await vi.waitFor(
      async () => {
        const [row] = await db.$queryRaw<{ stuck: bigint }[]>`
          SELECT count(*) AS stuck FROM pg_stat_activity
          WHERE datname = current_database() AND state LIKE 'idle in transaction%'`;
        expect(Number(row.stuck)).toBe(0);
      },
      { timeout: 2000, interval: 50 },
    );
  });
});
