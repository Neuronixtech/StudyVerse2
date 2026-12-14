import { Controller, Get, Post, SetMetadata } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../app.module.js";
import { PrismaService } from "../database/prisma.service.js";
import { createTestApp, testConfig } from "../testing/create-test-app.js";
import { BrowserRoute, HealthRoute, RequirePermissions } from "./auth.guard.js";
import { DiscoveryService, MetadataScanner } from "@nestjs/core";
import {
  RoutePolicyValidator,
  browserAccess,
  isSessionPolicy,
  resolvePolicy,
} from "./access-policy.js";
import { randomProof } from "./security.js";

const read = { mode: "all", keys: ["question.read"] } as const;
const both = ["question.read", "question.write"];
const origin = "http://localhost:3100";
const cookie = "studyverse_session=" + randomProof();

const left = ["question.read", "question.write"];
const right = ["paper.read", "paper.generate"];

@Controller("all-policy")
@BrowserRoute("session")
@RequirePermissions({ mode: "all", keys: left })
class AllOperations {
  @Get("controller")
  controller() {
    return "ok";
  }

  @Get("all")
  @RequirePermissions({ mode: "all", keys: right })
  all() {
    return "ok";
  }

  @Get("any")
  @RequirePermissions({ mode: "any", keys: right })
  any() {
    return "ok";
  }
}

@Controller("any-policy")
@RequirePermissions({ mode: "any", keys: left })
class AnyOperations {
  @Get("all")
  @BrowserRoute("session")
  @RequirePermissions({ mode: "all", keys: right })
  all() {
    return "ok";
  }

  @Get("any")
  @BrowserRoute("session")
  @RequirePermissions({ mode: "any", keys: right })
  any() {
    return "ok";
  }
}

@Controller("owner-policy-test")
@BrowserRoute("owner")
class OwnerOperations {
  @Get("recent")
  @BrowserRoute("recent")
  @RequirePermissions(read)
  recent() {
    return "ok";
  }

  @Get("health")
  @HealthRoute()
  health() {
    return "unexpected";
  }

  @Get("weaker")
  @BrowserRoute("session")
  @RequirePermissions(read)
  weaker() {
    return "unexpected";
  }

  @Get("public")
  @BrowserRoute("public")
  public() {
    return "unexpected";
  }
}

@Controller("authorization-test")
class TestOperations {
  @Get("unsupported")
  @SetMetadata("studyverse:access", "learner")
  unsupported() {
    return "unexpected";
  }

  @Get("bad-mode")
  @BrowserRoute("session")
  @SetMetadata("studyverse:permissions", { requirement: { mode: "some", keys: both } })
  badMode() {
    return "unexpected";
  }

  @Get("malformed")
  @BrowserRoute("owner")
  @SetMetadata("studyverse:permissions", null)
  malformed() {
    return "unexpected";
  }

  @Get("bad-policy")
  @SetMetadata("studyverse:access", { policy: "owner" })
  badPolicy() {
    return "unexpected";
  }

  @Get("all")
  @BrowserRoute("session")
  @RequirePermissions({ mode: "all", keys: both })
  all() {
    return "ok";
  }

  @Get("any")
  @BrowserRoute("session")
  @RequirePermissions({ mode: "any", keys: both })
  any() {
    return "ok";
  }

  @Get("unknown")
  @BrowserRoute("session")
  @RequirePermissions({ mode: "any", keys: ["question.read", "typo"] })
  unknown() {
    return "unexpected";
  }

  @Get("empty")
  @BrowserRoute("session")
  @RequirePermissions({ mode: "all", keys: [] })
  empty() {
    return "unexpected";
  }

  @Get("duplicate")
  @BrowserRoute("session")
  @RequirePermissions({ mode: "all", keys: ["question.read", "question.read"] })
  duplicate() {
    return "unexpected";
  }

  @Get("invalid")
  @BrowserRoute("session")
  @RequirePermissions({ mode: "any", keys: ["question.read", " "] })
  invalid() {
    return "unexpected";
  }

  @Get("unmarked")
  unmarked() {
    return "unexpected";
  }

  @Get("missing-policy")
  @RequirePermissions(read)
  missingPolicy() {
    return "unexpected";
  }

  @Get("public")
  @BrowserRoute("public")
  @RequirePermissions(read)
  public() {
    return "unexpected";
  }

  @Get("health")
  @HealthRoute()
  @RequirePermissions(read)
  health() {
    return "unexpected";
  }

  @Get("owner")
  @BrowserRoute("owner")
  @RequirePermissions(read)
  owner() {
    return "ok";
  }

  @Post("change")
  @BrowserRoute("recent")
  @RequirePermissions(read)
  change() {
    return "ok";
  }

  // A raw write to the policy key after the decorator must not replace it.
  @Get("overwritten")
  @SetMetadata("studyverse:access", "session")
  @BrowserRoute("owner")
  @RequirePermissions(read)
  overwritten() {
    return "unexpected";
  }
}

@BrowserRoute("owner")
class OwnerBase {
  @Get("action")
  action() {
    return "unexpected";
  }
}

// A subclass must not replace the inherited Owner restriction.
@Controller("inherited-public")
@BrowserRoute("public")
class InheritedPublic extends OwnerBase {}

function declareAccess(policy: string) {
  if (policy === "health") return HealthRoute();
  if (policy === "public" || isSessionPolicy(policy)) return browserAccess(policy);
  throw new Error("Unexpected fixture policy.");
}
// A fresh controller class with one route method, each declared through the production
// decorators. Method declarations belong to the declaring prototype and property key.
function fixtureRoute(classPolicy?: string, methodPolicy?: string) {
  class Fixture {
    route() {}
  }
  if (classPolicy) declareAccess(classPolicy)(Fixture);
  const descriptor = Object.getOwnPropertyDescriptor(Fixture.prototype, "route")!;
  if (methodPolicy)
    (declareAccess(methodPolicy) as MethodDecorator)(Fixture.prototype, "route", descriptor);
  return { controller: Fixture, handler: routeOf(Fixture, "route") };
}
function routeOf(type: { prototype: object }, name: string): object {
  const handler: unknown = Reflect.get(type.prototype, name);
  if (typeof handler !== "function") throw new Error("Missing fixture route.");
  return handler;
}

function sessionFixture(role = "STAFF") {
  return {
    administrative: true,
    authenticatedAt: new Date(),
    revokedAt: null as Date | null,
    lastSeenAt: new Date(),
    expiresAt: new Date(Date.now() + 60000),
    user: {
      id: "actor",
      status: "ACTIVE",
      permissionRevision: 2,
      emailVerifiedAt: new Date() as Date | null,
      roles: [{ role: { key: role, permissions: [{ permission: { key: "question.read" } }] } }],
      permissionOverrides: [] as { effect: "ALLOW" | "DENY"; permission: { key: string } }[],
    },
  };
}

describe("permission declarations", () => {
  it.each([true, false])(
    "rejects duplicate controller declarations in both orders (%s)",
    (reverse) => {
      expect(() => {
        @BrowserRoute(reverse ? "public" : "owner")
        @BrowserRoute(reverse ? "owner" : "public")
        class Duplicate {}
        return Duplicate;
      }).toThrow(/single access policy/);
    },
  );

  it.each([true, false])(
    "rejects health and browser combinations in both orders (%s)",
    (reverse) => {
      @Controller("test")
      class Target {}
      const decorators = [HealthRoute(), BrowserRoute("session")];
      if (reverse) decorators.reverse();
      expect(() => {
        for (const decorate of decorators) decorate(Target);
      }).toThrow(/single access policy/);
    },
  );

  it("rejects unknown declarations and repeated same-target permissions", () => {
    for (const value of ["learner", "health", "admin"]) {
      // @ts-expect-error Exercise invalid declarations from untyped JavaScript.
      expect(() => BrowserRoute(value)).toThrow(/Unsupported/);
    }
    expect(() => {
      @RequirePermissions(read)
      @RequirePermissions(read)
      class Duplicate {}
      return Duplicate;
    }).toThrow(/single ALL or ANY/);
  });

  const policies = [undefined, "public", "health", "session", "recent", "owner", "recentOwner"];
  const expected = [
    "- public health session recent owner recentOwner",
    "public public - - - - -",
    "health - health - - - -",
    "session - - session recent owner recentOwner",
    "recent - - - recent recentOwner recentOwner",
    "owner - - - recentOwner owner recentOwner",
    "recentOwner - - - - - recentOwner",
  ];
  it.each(policies.map((parent, i) => ({ parent, row: expected[i] })))(
    "checks every method under $parent",
    ({ parent, row }) => {
      // Declare through the production decorators; raw metadata is rejected separately.
      const outcomes = row.split(" ");
      policies.forEach((method, i) => {
        const { controller, handler } = fixtureRoute(parent, method);
        const readPolicy = () => resolvePolicy(controller, handler).access;
        if (outcomes[i] === "-") expect(readPolicy).toThrow();
        else expect(readPolicy()).toBe(outcomes[i]);
      });
    },
  );

  it.each([true, false])("rejects stacked access policies in either order (%s)", (reverse) => {
    const first = reverse ? "owner" : "public";
    const second = reverse ? "public" : "owner";
    expect(() => {
      class Duplicate {
        @BrowserRoute(first)
        @BrowserRoute(second)
        action() {}
      }
      return Duplicate;
    }).toThrow();
  });
  it("rejects stacked requirements instead of overwriting one", () => {
    expect(() => {
      class Duplicate {
        @RequirePermissions(read)
        @RequirePermissions(read)
        action() {}
      }
      return Duplicate;
    }).toThrow("single ALL or ANY");
  });

  // The independent review reproduced session/owner overwrites in both orders.
  it.each([true, false])(
    "rejects session and owner stacked on one method in both orders (%s)",
    (reverse) => {
      expect(() => {
        class Duplicate {
          @BrowserRoute(reverse ? "owner" : "session")
          @BrowserRoute(reverse ? "session" : "owner")
          action() {}
        }
        return Duplicate;
      }).toThrow(/single access policy/);
    },
  );

  it.each([true, false])(
    "rejects session and owner stacked on one controller in both orders (%s)",
    (reverse) => {
      expect(() => {
        @BrowserRoute(reverse ? "owner" : "session")
        @BrowserRoute(reverse ? "session" : "owner")
        class Duplicate {}
        return Duplicate;
      }).toThrow(/single access policy/);
    },
  );
});

describe("metadata written outside the policy decorators", () => {
  it("rejects a raw access write in either order", () => {
    class Later {
      @SetMetadata("studyverse:access", "session")
      @BrowserRoute("owner")
      action() {}
    }
    expect(() => resolvePolicy(Later, routeOf(Later, "action"))).toThrow();
    expect(() => {
      class Earlier {
        @BrowserRoute("owner")
        @SetMetadata("studyverse:access", "session")
        action() {}
      }
      return Earlier;
    }).toThrow(/single access policy/);
  });

  it("rejects a raw permission write in either order", () => {
    const weaker = { requirement: { mode: "any", keys: ["paper.read"] } };
    class Later {
      @SetMetadata("studyverse:permissions", weaker)
      @BrowserRoute("session")
      @RequirePermissions({ mode: "all", keys: both })
      action() {}
    }
    expect(() => resolvePolicy(Later, routeOf(Later, "action"))).toThrow();
    expect(() => {
      class Earlier {
        @BrowserRoute("session")
        @RequirePermissions({ mode: "all", keys: both })
        @SetMetadata("studyverse:permissions", weaker)
        action() {}
      }
      return Earlier;
    }).toThrow(/single ALL or ANY/);
  });

  it("enforces the requirement as declared, not a later change to a shared object", () => {
    const shared: { mode: "all" | "any"; keys: string[] } = { mode: "all", keys: [...both] };
    class Route {
      @BrowserRoute("session")
      @RequirePermissions(shared)
      action() {}
    }
    shared.mode = "any";
    shared.keys.pop();
    expect(resolvePolicy(Route, routeOf(Route, "action")).groups).toEqual([
      { mode: "all", keys: both },
    ]);
  });
});

const policyOf = (target: { prototype: object }, name: string) =>
  resolvePolicy(target, routeOf(target, name));

describe("inherited controller declarations", () => {
  @BrowserRoute("owner")
  @RequirePermissions(read)
  class Base {
    inherited() {}
    @BrowserRoute("recent")
    guarded() {}
  }

  it.each(["public", "health", "session"] as const)(
    "rejects a %s subclass of an Owner controller",
    (policy) => {
      class Sub extends Base {}
      declareAccess(policy)(Sub);
      expect(() => policyOf(Sub, "inherited")).toThrow();
    },
  );

  it("inherits, strengthens and accumulates groups across the class chain", () => {
    class Plain extends Base {}
    expect(policyOf(Plain, "inherited")).toEqual({ access: "owner", groups: [read] });

    @BrowserRoute("recent")
    @RequirePermissions({ mode: "any", keys: right })
    class Stronger extends Base {}
    expect(policyOf(Stronger, "inherited")).toEqual({
      access: "recentOwner",
      groups: [read, { mode: "any", keys: right }],
    });
  });

  it("keeps the base method declaration when a subclass overrides the route", () => {
    class Override extends Base {
      override guarded() {}
    }
    expect(policyOf(Override, "guarded").access).toBe("recentOwner");
    class Weaker extends Base {
      @BrowserRoute("owner")
      override guarded() {}
    }
    expect(() => policyOf(Weaker, "guarded")).toThrow();
  });
});

describe("administrative permissions through the global HTTP guard", () => {
  let app: NestExpressApplication;
  let session = sessionFixture();
  let hits = 1;
  const get = (path: string) =>
    request(app.getHttpServer())
      .get("/api/v1/authorization-test/" + path)
      .set("Cookie", cookie);
  const post = () =>
    request(app.getHttpServer())
      .post("/api/v1/authorization-test/change")
      .set("Cookie", cookie)
      .set("Origin", origin)
      .set("X-StudyVerse-Request", "1");

  beforeAll(async () => {
    const config = testConfig({
      AUTH_PUBLIC_ORIGIN: origin,
      AUTH_AUDIT_KEY: "a".repeat(64),
      AUTH_SMTP_URL: "smtp://localhost:1",
      AUTH_MAIL_FROM: "fixture@example.test",
      AUTH_TERMS_VERSION: "test",
    });
    const db = {
      $queryRaw: async () => [{ hits, expires_at: new Date(Date.now() + 60_000) }],
      userSession: { findUnique: async () => session },
      permission: {
        count: async ({ where }: { where: { key: { in: string[] } } }) =>
          [...left, ...right].filter((key) => where.key.in.includes(key)).length,
      },
    };
    app = await createTestApp(
      {
        imports: [AppModule.forRoot(config)],
        controllers: [
          OwnerOperations,
          TestOperations,
          AllOperations,
          AnyOperations,
          InheritedPublic,
        ],
      },
      config,
      // Invalid declarations must also be denied at request time after startup.
      (builder) =>
        builder
          .overrideProvider(RoutePolicyValidator)
          .useValue({})
          .overrideProvider(PrismaService)
          .useValue(db),
    );
  });
  beforeEach(() => {
    hits = 1;
    session = sessionFixture();
  });
  afterAll(async () => {
    await app.close();
  });

  it.each(["weaker", "public", "health"])(
    "rejects %s method under Owner controller",
    async (path) => {
      await request(app.getHttpServer())
        .get("/api/v1/owner-policy-test/" + path)
        .set("Cookie", cookie)
        .expect(403);
    },
  );

  it("rejects invalid controller combinations at startup with route diagnostics", () => {
    const validator = new RoutePolicyValidator(app.get(DiscoveryService), app.get(MetadataScanner));
    expect(() => validator.onApplicationBootstrap()).toThrow(
      /Invalid authorization policy on OwnerOperations/,
    );
  });

  const composed = (path: string) =>
    request(app.getHttpServer())
      .get("/api/v1/" + path)
      .set("Cookie", cookie);
  const grant = (keys: string[]) => {
    session.user.roles[0].role.permissions = keys.map((key) => ({ permission: { key } }));
  };

  it.each([
    ["all-policy/controller", left],
    ["all-policy/all", [...left, ...right]],
    ["all-policy/any", [...left, right[1]]],
    ["any-policy/all", [left[0], ...right]],
    ["any-policy/any", [left[1], right[0]]],
  ] as const)("preserves all independent groups on %s", async (path, needed) => {
    grant([...needed]);
    await composed(path).expect(200);
    for (const key of needed) {
      grant(needed.filter((value) => value !== key));
      await composed(path).expect(403);
      grant([...needed]);
      session.user.permissionOverrides = [{ effect: "DENY", permission: { key } }];
      await composed(path).expect(403);
      session.user.permissionOverrides = [];
    }
    session.administrative = false;
    await composed(path).expect(403);
  });

  it("requires both recent authentication and Owner across levels", async () => {
    await composed("owner-policy-test/recent").expect(403);
    session = sessionFixture("OWNER");
    await composed("owner-policy-test/recent").expect(200);
    session.authenticatedAt = new Date(0);
    await composed("owner-policy-test/recent").expect(401);
    session = sessionFixture("OWNER");
    session.administrative = false;
    await composed("owner-policy-test/recent").expect(403);
  });

  it("keeps configuration diagnostics out of the error response", async () => {
    const res = await get("unsupported").expect(403);
    expect(res.text).not.toMatch(/unsupported access|configuration|learner|studyverse:access/i);
  });

  it("unions role grants before applying explicit overrides", async () => {
    session.user.roles.push({
      role: { key: "OTHER", permissions: [{ permission: { key: "question.write" } }] },
    });
    await get("all").expect(200);
    session.user.permissionOverrides.push({
      effect: "DENY",
      permission: { key: "question.write" },
    });
    await get("all").expect(403);
    await get("any").expect(200);
  });

  it("allows role-derived ANY and requires every ALL key", async () => {
    await get("any").expect(200);
    await get("all").expect(403);
    session.user.permissionOverrides.push({
      effect: "ALLOW",
      permission: { key: "question.write" },
    });
    await get("all").expect(200);
  });
  it("denies a role grant explicitly removed for this user", async () => {
    session.user.permissionOverrides.push({ effect: "DENY", permission: { key: "question.read" } });
    await get("any").expect(403);
  });
  it("does not expand legacy tests", async () => {
    session.user.roles[0].role.permissions = [{ permission: { key: "tests" } }];
    await get("any").expect(403);
  });
  it("allows Owner without Staff grants only in an administrative session", async () => {
    session = sessionFixture("OWNER");
    await get("all").expect(200);
    await get("owner").expect(200);
    session.administrative = false;
    await get("all").expect(403);
  });
  it("keeps Owner-only policies and existing Staff management restricted", async () => {
    await get("owner").expect(403);
    await request(app.getHttpServer()).get("/api/v1/admin/staff").set("Cookie", cookie).expect(403);
  });
  it.each([
    "unknown",
    "empty",
    "invalid",
    "duplicate",
    "unsupported",
    "bad-mode",
    "malformed",
    "bad-policy",
    "unmarked",
    "missing-policy",
    "public",
    "health",
    "overwritten",
  ])("fails closed on %s even for Owner", async (path) => {
    session = sessionFixture("OWNER");
    await get(path)
      .expect("Content-Type", /application\/problem\+json/)
      .expect(403);
  });
  it("rejects a public subclass of an Owner controller for Staff and Owner", async () => {
    for (const role of ["STAFF", "OWNER"]) {
      session = sessionFixture(role);
      await request(app.getHttpServer())
        .get("/api/v1/inherited-public/action")
        .set("Cookie", cookie)
        .expect(403);
    }
  });
  it("rejects unknown keys even if another ANY key is granted", async () => {
    await get("unknown").expect(403);
  });
  it("requires authentication", async () => {
    await request(app.getHttpServer()).get("/api/v1/authorization-test/all").expect(401);
  });

  it("retains the existing session write limit on permission routes", async () => {
    hits = 10;
    await post().send({}).expect(201);
    hits = 11;
    await post().send({}).expect("Retry-After", /^\d+$/).expect(429);
  });
  it("rejects learners, falsely administrative learners and ordinary Staff sessions", async () => {
    session = sessionFixture("LEARNER");
    await get("any").expect(401);
    session.administrative = false;
    await get("any").expect(403);
    session = sessionFixture();
    session.administrative = false;
    await get("any").expect(403);
  });
  it.each(["SUSPENDED", "DEACTIVATED"])("rejects %s accounts", async (status) => {
    session.user.status = status;
    await get("any").expect(401);
  });
  it("rejects revoked, expired and unverified sessions", async () => {
    session.revokedAt = new Date();
    await get("any").expect(401);
    session = sessionFixture();
    session.expiresAt = new Date(0);
    await get("any").expect(401);
    session = sessionFixture();
    session.user.emailVerifiedAt = null;
    await get("any").expect(401);
  });
  it("retains request integrity and recent authentication for Owner", async () => {
    session = sessionFixture("OWNER");
    await post().send({}).expect(201);
    await post().set("Origin", "https://wrong.example").send({}).expect(403);
    await post().unset("X-StudyVerse-Request").send({}).expect(403);
    await post().set("Sec-Fetch-Site", "cross-site").send({}).expect(403);
    await post().send("wrong").expect(415);
    session.authenticatedAt = new Date(0);
    await post().send({}).expect(401);
  });
});
