// RR-01 and RR-04 regressions: route policy follows the controller method's property key,
// not the handler function's name or the function object a wrapping decorator installs.
// F-1 regressions: controller declarations survive a class decorator that returns a Proxy.
import {
  Controller,
  ForbiddenException,
  Get,
  Logger,
  Post,
  Req,
  SetMetadata,
} from "@nestjs/common";
import { DiscoveryService, MetadataScanner } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Request } from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppModule } from "../app.module.js";
import { PrismaService } from "../database/prisma.service.js";
import { createTestApp, testConfig } from "../testing/create-test-app.js";
import { BrowserRoute, HealthRoute, RequirePermissions } from "./auth.guard.js";
import {
  browserAccess,
  isSessionPolicy,
  RoutePolicyValidator,
  resolvePolicy,
} from "./access-policy.js";
import { Authorization } from "./authorization.js";
import { randomProof } from "./security.js";

const origin = "http://localhost:3100";
const cookie = "studyverse_session=" + randomProof();
const publish = { mode: "all", keys: ["question.publish"] } as const;
const write = { mode: "all", keys: ["question.write"] } as const;
const catalogue = ["question.publish", "question.read", "question.write"];

// Wrapping method decorators of the kind tracing, retry and transaction libraries provide.
function wrapping(name: string | undefined, copyMetadata: boolean): MethodDecorator {
  return (_target, _key, descriptor: PropertyDescriptor) => {
    const original: unknown = descriptor.value;
    if (typeof original !== "function") throw new Error("Expected a method.");
    const call = function (this: unknown, ...args: unknown[]) {
      return Reflect.apply(original, this, args);
    };
    // Decorators commonly leave the wrapper anonymous, or give it their own name.
    Object.defineProperty(call, "name", { value: name ?? "" });
    if (copyMetadata) {
      for (const key of Reflect.getOwnMetadataKeys(original))
        Reflect.defineMetadata(key, Reflect.getOwnMetadata(key, original), call);
    }
    descriptor.value = call;
  };
}
const Anonymous = () => wrapping(undefined, false);
const Named = () => wrapping("audited", false);
// The wrapper's name matches an unrelated, weaker base method.
const Colliding = () => wrapping("unrelated", false);
const Discarding = () => wrapping(undefined, false);
const Copying = () => wrapping("copied", true);

// Any browser session at class level. The publish routes add recency and question.publish.
@BrowserRoute("session")
class PublishBase {
  @Get("publish")
  @BrowserRoute("recent")
  @RequirePermissions(publish)
  publish() {
    return "published";
  }

  @Get("inherited")
  @BrowserRoute("recent")
  @RequirePermissions(publish)
  inherited() {
    return "inherited";
  }

  @Get("unrelated")
  unrelated() {
    return "unrelated";
  }
}

@Controller("rr01-plain")
class PlainOverride extends PublishBase {
  @Get("publish")
  override publish() {
    return "published";
  }
}

@Controller("rr01-anonymous")
class AnonymousOverride extends PublishBase {
  @Get("publish")
  @Anonymous()
  override publish() {
    return "published";
  }
}

@Controller("rr01-named")
class NamedOverride extends PublishBase {
  @Get("publish")
  @Named()
  override publish() {
    return "published";
  }
}

@Controller("rr01-colliding")
class CollidingOverride extends PublishBase {
  @Get("publish")
  @Colliding()
  override publish() {
    return "published";
  }
}

class WrappedMiddle extends PublishBase {
  @Get("publish")
  @Anonymous()
  override publish() {
    return "published";
  }
}

@Controller("rr01-three-level")
class ThreeLevel extends WrappedMiddle {}

@Controller("rr04")
@BrowserRoute("session")
class Placement {
  // The declaration is applied first, then a wrapper that discards function metadata.
  @Get("declared-before-wrapper")
  @Discarding()
  @BrowserRoute("owner")
  declaredBeforeWrapper() {
    return "owner";
  }

  @Get("declared-after-wrapper")
  @BrowserRoute("owner")
  @Discarding()
  declaredAfterWrapper() {
    return "owner";
  }

  @Get("copying")
  @Copying()
  @BrowserRoute("owner")
  @RequirePermissions(publish)
  copying() {
    return "owner";
  }

  @Get("multiple")
  @Discarding()
  @Copying()
  @BrowserRoute("recent")
  @RequirePermissions(publish)
  @Discarding()
  multiple() {
    return "recent";
  }

  @Get("protected-group")
  @Discarding()
  @RequirePermissions(publish)
  protectedGroup() {
    return "group";
  }
}

// F-1: a class decorator that returns a transparent Proxy of the controller. Nest routes
// the Proxy, which shares the class's prototype but none of its reflect-metadata.
const ProxyClass = (): ClassDecorator => (target) => new Proxy(target, {});

@BrowserRoute("session")
class SessionBase {
  @Get("plain")
  plain() {
    return "plain";
  }
}

// The acceptance reproduction: the Proxy sits between @Controller and the policy decorators.
@Controller("f1-proxy-after")
@ProxyClass()
@BrowserRoute("owner")
@RequirePermissions(publish)
class ProxiedAfter extends SessionBase {}

@Controller("f1-proxy-before")
@BrowserRoute("owner")
@RequirePermissions(publish)
@ProxyClass()
class ProxiedBefore extends SessionBase {}

@Controller("f1-proxy-between")
@BrowserRoute("owner")
@ProxyClass()
@RequirePermissions(publish)
class ProxiedBetween extends SessionBase {}

@Controller("f1-proxy-twice")
@ProxyClass()
@ProxyClass()
@BrowserRoute("owner")
@RequirePermissions(publish)
class ProxiedTwice extends SessionBase {}

@Controller("f1-proxy-owner")
@ProxyClass()
@BrowserRoute("owner")
class ProxiedOwner extends SessionBase {}

@Controller("f1-proxy-group")
@ProxyClass()
@RequirePermissions(publish)
class ProxiedGroup extends SessionBase {}

@Controller("f1-proxy-recent")
@ProxyClass()
@BrowserRoute("recent")
@RequirePermissions(publish)
class ProxiedRecent extends SessionBase {}

// A proxied base class with no route path of its own, then plain and proxied subclasses.
@ProxyClass()
@BrowserRoute("owner")
@RequirePermissions(publish)
class ProxiedBase {
  @Get("plain")
  plain() {
    return "plain";
  }
}

@Controller("f1-proxied-base")
class FromProxiedBase extends ProxiedBase {}

@Controller("f1-proxied-chain")
@ProxyClass()
@RequirePermissions(write)
class ProxiedChain extends ProxiedBase {}

// RR-01 inside F-1: a wrapped override of a declared base route in a proxied controller.
@Controller("f1-proxied-wrapped")
@ProxyClass()
@BrowserRoute("owner")
class ProxiedWrapped extends PublishBase {
  @Get("publish")
  @Anonymous()
  override publish() {
    return "published";
  }
}

let authorization: Authorization;
let beforeMutation: () => void = () => {};

@BrowserRoute("session")
class MutationBase {
  @Post("write")
  @BrowserRoute("recent")
  @RequirePermissions(publish)
  write(@Req() _req: Request): Promise<unknown> {
    return Promise.resolve("unexpected");
  }
}

@Controller("rr01-mutation")
class MutationOverride extends MutationBase {
  @Post("write")
  @Anonymous()
  override async write(@Req() req: Request) {
    beforeMutation();
    return authorization.mutate(req, write, async () => "written");
  }
}

// F-1 through the guard-to-transaction binding: the proxied class policy must reach mutate.
@Controller("f1-mutation")
@ProxyClass()
@BrowserRoute("recent")
@RequirePermissions(publish)
class ProxiedMutation {
  @Post("write")
  async write(@Req() req: Request) {
    beforeMutation();
    return authorization.mutate(req, write, async () => "written");
  }
}

function sessionFixture(role: string, administrative = true, permissions: string[] = []) {
  return {
    id: "session",
    userId: "actor",
    administrative,
    authenticatedAt: new Date(),
    revokedAt: null as Date | null,
    lastSeenAt: new Date(),
    expiresAt: new Date(Date.now() + 60_000),
    user: {
      id: "actor",
      status: "ACTIVE",
      permissionRevision: 0,
      emailVerifiedAt: new Date(),
      roles: [
        { role: { key: role, permissions: permissions.map((key) => ({ permission: { key } })) } },
      ],
      permissionOverrides: [] as { effect: "ALLOW" | "DENY"; permission: { key: string } }[],
    },
  };
}
type Session = ReturnType<typeof sessionFixture>;

function mockDatabase(current: () => Session) {
  const db = {
    $queryRaw: async () => [
      { hits: 1, expires_at: new Date(Date.now() + 60_000), id: current().id },
    ],
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => work(db),
    userSession: { findUnique: async () => current(), update: async () => current() },
    permission: {
      count: async ({ where }: { where: { key: { in: string[] } } }) =>
        catalogue.filter((key) => where.key.in.includes(key)).length,
    },
  };
  return db;
}

const config = () =>
  testConfig({
    AUTH_PUBLIC_ORIGIN: origin,
    AUTH_AUDIT_KEY: "a".repeat(64),
    AUTH_SMTP_URL: "smtp://localhost:1",
    AUTH_MAIL_FROM: "fixture@example.test",
    AUTH_TERMS_VERSION: "test",
  });

const routeOf = (type: { prototype: object }, name: string): object => {
  const handler: unknown = Reflect.get(type.prototype, name);
  if (typeof handler !== "function") throw new Error("Missing fixture route.");
  return handler;
};
const policyOf = (type: { prototype: object }, name: string) =>
  resolvePolicy(type, routeOf(type, name));

function stray() {}
const stale = (next: Session) => {
  next.authenticatedAt = new Date(0);
  return next;
};

describe("route policy resolution by method identity", () => {
  const strict = { access: "recent", groups: [publish] };

  it.each([
    ["plain override", PlainOverride],
    ["anonymous wrapper", AnonymousOverride],
    ["named wrapper", NamedOverride],
    ["wrapper named after an unrelated base method", CollidingOverride],
    ["wrapped intermediate override, three levels", ThreeLevel],
  ] as const)("keeps the base method declaration through a %s", (_case, type) => {
    expect(policyOf(type, "publish")).toEqual(strict);
  });

  it("keeps declarations on inherited methods without an override", () => {
    expect(policyOf(PlainOverride, "inherited")).toEqual(strict);
    expect(policyOf(ThreeLevel, "inherited")).toEqual(strict);
    expect(policyOf(ThreeLevel, "unrelated")).toEqual({ access: "session", groups: [] });
  });

  it.each([
    ["declared-before-wrapper", "declaredBeforeWrapper", { access: "owner", groups: [] }],
    ["declared-after-wrapper", "declaredAfterWrapper", { access: "owner", groups: [] }],
    ["copying", "copying", { access: "owner", groups: [publish] }],
    ["multiple", "multiple", { access: "recent", groups: [publish] }],
    ["protected-group", "protectedGroup", { access: "session", groups: [publish] }],
  ] as const)("keeps the method declaration with wrapper placement %s", (_case, name, policy) => {
    expect(policyOf(Placement, name)).toEqual(policy);
  });

  it("rejects a handler that is not a method of the controller", () => {
    expect(() => resolvePolicy(PlainOverride, stray)).toThrow();
    expect(() => resolvePolicy(PlainOverride, routeOf(Placement, "copying"))).toThrow();
  });

  it("rejects a handler reachable under more than one property key", () => {
    @BrowserRoute("session")
    class Aliased {
      @BrowserRoute("owner")
      action() {}
    }
    Object.defineProperty(Aliased.prototype, "alias", {
      value: routeOf(Aliased, "action"),
      configurable: true,
      writable: true,
    });
    expect(() => policyOf(Aliased, "action")).toThrow();
    expect(() => policyOf(Aliased, "alias")).toThrow();

    // A subclass aliasing a base route under a new key is ambiguous as well.
    class Sub extends PublishBase {}
    Object.defineProperty(Sub.prototype, "copy", {
      value: routeOf(PublishBase, "publish"),
      configurable: true,
      writable: true,
    });
    expect(() => policyOf(Sub, "publish")).toThrow();
  });

  it("rejects declarations on static methods and fields", () => {
    expect(() => {
      class Static {
        @BrowserRoute("owner")
        static action() {}
        route() {}
      }
      return Static;
    }).toThrow();
    expect(() => {
      const decorate = BrowserRoute("owner") as PropertyDecorator;
      decorate({}, "field");
    }).toThrow();
  });

  it("rejects a second declaration of one kind across a wrapper in either position", () => {
    expect(() => {
      class Twice {
        @BrowserRoute("session")
        @Copying()
        @BrowserRoute("owner")
        action() {}
      }
      return Twice;
    }).toThrow(/single access policy/);
    expect(() => {
      class Twice {
        @RequirePermissions(publish)
        @Discarding()
        @RequirePermissions(write)
        action() {}
      }
      return Twice;
    }).toThrow(/single ALL or ANY/);
  });

  it("rejects raw policy metadata written beneath or onto a wrapper", () => {
    class Beneath {
      @Discarding()
      @SetMetadata("studyverse:access", "session")
      @BrowserRoute("owner")
      action() {}
    }
    expect(() => policyOf(Beneath, "action")).toThrow();

    @BrowserRoute("owner")
    class Onto {
      @Discarding()
      action() {}
    }
    Reflect.defineMetadata("studyverse:access", "public", routeOf(Onto, "action"));
    expect(() => policyOf(Onto, "action")).toThrow();

    // Capture the original declared function, which the wrapper hides from the prototype.
    let original: object = {};
    const capture: MethodDecorator = (_target, _key, descriptor: PropertyDescriptor) => {
      const value: unknown = descriptor.value;
      if (typeof value === "function") original = value;
    };
    class Removed {
      @Discarding()
      @RequirePermissions(publish)
      @BrowserRoute("session")
      @capture
      action() {}
    }
    expect(policyOf(Removed, "action").groups).toEqual([publish]);
    expect(Reflect.getOwnMetadataKeys(routeOf(Removed, "action"))).toEqual([]);
    expect(typeof original).toBe("function");
    Reflect.deleteMetadata("studyverse:permissions", original);
    expect(() => policyOf(Removed, "action")).toThrow();
  });

  // RR-03: documented, fail-closed composition limitation. Each step must strictly
  // strengthen; class-level steps precede method-level steps along the chain.
  it("still rejects a redundant base method declaration after a stronger subclass", () => {
    @BrowserRoute("owner")
    class Base {
      @BrowserRoute("recent")
      action() {}
    }
    expect(policyOf(Base, "action").access).toBe("recentOwner");
    @BrowserRoute("recent")
    class Stronger extends Base {}
    expect(() => policyOf(Stronger, "action")).toThrow();
  });
});

// The fixed diagnostic logged when a policy is rejected, so a test can tell an identity
// rejection from any other refusal.
function rejection(read: () => unknown): string[] {
  const logged = vi.spyOn(Logger.prototype, "error").mockImplementation(() => {});
  try {
    expect(read).toThrow(ForbiddenException);
    return logged.mock.calls.map(([message]) => String(message));
  } finally {
    logged.mockRestore();
  }
}

const matrixPolicies = [undefined, "public", "health", "session", "recent", "owner", "recentOwner"];
function declareAccess(policy: string) {
  if (policy === "health") return HealthRoute();
  if (policy === "public" || isSessionPolicy(policy)) return browserAccess(policy);
  throw new Error("Unexpected fixture policy.");
}
// One route declared through the production decorators, optionally proxied after the class
// declaration, the order that lost the class policy in F-1.
function matrixOutcome(classPolicy: string | undefined, methodPolicy: string | undefined) {
  return (proxied: boolean) => {
    class Fixture {
      route() {}
    }
    const descriptor = Object.getOwnPropertyDescriptor(Fixture.prototype, "route")!;
    if (methodPolicy)
      (declareAccess(methodPolicy) as MethodDecorator)(Fixture.prototype, "route", descriptor);
    if (classPolicy) declareAccess(classPolicy)(Fixture);
    const controller = proxied ? new Proxy(Fixture, {}) : Fixture;
    try {
      return resolvePolicy(controller, routeOf(controller, "route")).access;
    } catch {
      return "rejected";
    }
  };
}

describe("F-1: controller declarations across a transparent Proxy", () => {
  const owner = { access: "owner", groups: [publish] };

  it.each([
    ["after the declarations, beneath @Controller", ProxiedAfter],
    ["before the declarations", ProxiedBefore],
    ["between the declarations", ProxiedBetween],
    ["twice", ProxiedTwice],
  ] as const)("keeps Owner and the controller group with the Proxy applied %s", (_case, type) => {
    expect(policyOf(type, "plain")).toEqual(owner);
  });

  it("keeps an Owner-only, a permission-only and a recent proxied controller", () => {
    expect(policyOf(ProxiedOwner, "plain")).toEqual({ access: "owner", groups: [] });
    expect(policyOf(ProxiedGroup, "plain")).toEqual({ access: "session", groups: [publish] });
    expect(policyOf(ProxiedRecent, "plain")).toEqual({ access: "recent", groups: [publish] });
  });

  it("keeps declarations inherited from and added to a proxied base class", () => {
    expect(policyOf(FromProxiedBase, "plain")).toEqual(owner);
    expect(policyOf(ProxiedChain, "plain")).toEqual({ access: "owner", groups: [publish, write] });
    @BrowserRoute("recent")
    class Stronger extends ProxiedBase {}
    expect(policyOf(Stronger, "plain")).toEqual({ access: "recentOwner", groups: [publish] });
  });

  it("keeps RR-01 base method declarations inside a proxied controller", () => {
    expect(policyOf(ProxiedWrapped, "publish")).toEqual({
      access: "recentOwner",
      groups: [publish],
    });
    expect(policyOf(ProxiedWrapped, "unrelated")).toEqual({ access: "owner", groups: [] });
  });

  it("resolves all 49 class and method combinations exactly as without a Proxy", () => {
    const outcomes = matrixPolicies.flatMap((parent) =>
      matrixPolicies.map((method) => {
        const outcome = matrixOutcome(parent, method);
        return { parent, method, plain: outcome(false), proxied: outcome(true) };
      }),
    );
    expect(outcomes.filter(({ plain, proxied }) => plain !== proxied)).toEqual([]);
    expect(outcomes.filter(({ plain }) => plain !== "rejected")).toHaveLength(25);
  });

  it("rejects a second declaration of one kind across a Proxy", () => {
    expect(() => {
      @BrowserRoute("session")
      @ProxyClass()
      @BrowserRoute("owner")
      class Twice {}
      return Twice;
    }).toThrow(/single access policy/);
    expect(() => {
      @RequirePermissions(write)
      @ProxyClass()
      @RequirePermissions(publish)
      class Twice {}
      return Twice;
    }).toThrow(/single ALL or ANY/);
  });

  it("rejects a subclass that would weaken a proxied controller", () => {
    @BrowserRoute("session")
    class Weaker extends ProxiedBase {}
    expect(rejection(() => policyOf(Weaker, "plain"))).toContain(
      "Invalid authorization configuration. Declaration would weaken an inherited policy.",
    );
    @ProxyClass()
    @BrowserRoute("public")
    class Opened extends ProxiedBase {}
    expect(() => policyOf(Opened, "plain")).toThrow(ForbiddenException);
  });

  it("rejects raw policy metadata written on either side of a Proxy", () => {
    const forged = "Invalid authorization configuration. Authorization metadata was ";

    // Raw metadata applied to the Proxy, above a declaration on the original class.
    @SetMetadata("studyverse:access", "session")
    @ProxyClass()
    @BrowserRoute("owner")
    class OntoProxy extends SessionBase {}
    expect(rejection(() => policyOf(OntoProxy, "plain"))).toContain(
      forged + "not written by its decorator.",
    );

    // Raw metadata overwriting the declaration beneath the Proxy.
    @ProxyClass()
    @SetMetadata("studyverse:access", "session")
    @BrowserRoute("owner")
    class BeneathProxy extends SessionBase {}
    expect(rejection(() => policyOf(BeneathProxy, "plain"))).toContain(
      forged + "not written by its decorator.",
    );

    // A group added later to the Proxy, and a declaration deleted from the hidden class.
    let original: object = {};
    const capture: ClassDecorator = (target) => {
      original = target;
    };
    @ProxyClass()
    @BrowserRoute("owner")
    @capture
    class Hidden extends SessionBase {}
    expect(policyOf(Hidden, "plain")).toEqual({ access: "owner", groups: [] });
    Reflect.defineMetadata("studyverse:permissions", { requirement: write }, Hidden);
    expect(rejection(() => policyOf(Hidden, "plain"))).toContain(
      forged + "not written by its decorator.",
    );
    Reflect.deleteMetadata("studyverse:permissions", Hidden);
    expect(Hidden).not.toBe(original);
    Reflect.deleteMetadata("studyverse:access", original);
    expect(rejection(() => policyOf(Hidden, "plain"))).toContain(forged + "removed.");
  });
});

// A constructor function, not class syntax: its prototype property is writable.
function Legacy() {}

describe("F-1: unsupported controller identities fail closed", () => {
  const unsupported = "Invalid authorization configuration. Unsupported controller identity.";

  @BrowserRoute("owner")
  @RequirePermissions(publish)
  class OwnerBase {
    @Get("plain")
    plain() {
      return "plain";
    }
  }
  class OwnerChild extends OwnerBase {}

  it("rejects a Proxy that reports a different base class", () => {
    const misreported = new Proxy(OwnerChild, { getPrototypeOf: () => SessionBase });
    expect(rejection(() => policyOf(misreported, "plain"))).toContain(unsupported);
  });

  it("rejects a controller whose base class was replaced after declaration", () => {
    class Rewired extends OwnerBase {}
    Object.setPrototypeOf(Rewired, SessionBase);
    expect(rejection(() => policyOf(Rewired, "plain"))).toContain(unsupported);
  });

  it("rejects a Proxy that cannot report the class prototype", () => {
    const broken = new Proxy(OwnerChild, {
      get: (target, key, receiver): unknown =>
        key === "prototype" ? SessionBase.prototype : Reflect.get(target, key, receiver),
    });
    expect(rejection(() => resolvePolicy(broken, routeOf(OwnerChild, "plain")))).toContain(
      unsupported,
    );
  });

  it("rejects declarations on, and controllers built from, functions that are not classes", () => {
    expect(() => BrowserRoute("owner")(Legacy)).toThrow(/Expected a controller/);
    expect(() => RequirePermissions(publish)(() => {})).toThrow(/Expected a controller/);
    // A writable prototype can be replaced, so a plain function cannot anchor a class level,
    // even where both chains agree: OwnerBase <- Legacy <- FromLegacy.
    Object.setPrototypeOf(Legacy, OwnerBase);
    Object.setPrototypeOf(Legacy.prototype, OwnerBase.prototype);
    class FromLegacy extends OwnerBase {}
    Object.setPrototypeOf(FromLegacy, Legacy);
    Object.setPrototypeOf(FromLegacy.prototype, Legacy.prototype);
    expect(rejection(() => policyOf(FromLegacy, "plain"))).toContain(unsupported);
  });
});

describe("inherited and wrapped routes through the global HTTP guard", () => {
  let app: NestExpressApplication;
  let session = sessionFixture("STAFF");
  const get = (path: string) =>
    request(app.getHttpServer())
      .get("/api/v1/" + path)
      .set("Cookie", cookie);
  const as = (next: Session) => {
    session = next;
  };

  beforeAll(async () => {
    const settings = config();
    // The real startup validator runs: every configuration below is valid.
    app = await createTestApp(
      {
        imports: [AppModule.forRoot(settings)],
        controllers: [
          PlainOverride,
          AnonymousOverride,
          NamedOverride,
          CollidingOverride,
          ThreeLevel,
          Placement,
          MutationOverride,
          ProxiedAfter,
          ProxiedBefore,
          ProxiedBetween,
          ProxiedTwice,
          ProxiedOwner,
          ProxiedGroup,
          ProxiedRecent,
          FromProxiedBase,
          ProxiedChain,
          ProxiedWrapped,
          ProxiedMutation,
        ],
      },
      settings,
      (builder) => builder.overrideProvider(PrismaService).useValue(mockDatabase(() => session)),
    );
    authorization = app.get(Authorization);
  });
  beforeEach(() => {
    session = sessionFixture("STAFF");
    beforeMutation = () => {};
  });
  afterAll(async () => {
    await app.close();
  });

  const inheritedRoutes = [
    "rr01-plain/publish",
    "rr01-plain/inherited",
    "rr01-anonymous/publish",
    "rr01-named/publish",
    "rr01-colliding/publish",
    "rr01-three-level/publish",
    "rr01-three-level/inherited",
  ];

  it.each(inheritedRoutes)("enforces recency and question.publish on %s", async (path) => {
    as(sessionFixture("LEARNER", false));
    await get(path).expect(403);
    as(stale(sessionFixture("LEARNER", false)));
    await get(path).expect(401);
    as(sessionFixture("STAFF"));
    await get(path).expect(403);
    as(sessionFixture("STAFF", false, ["question.publish"]));
    await get(path).expect(403);
    as(stale(sessionFixture("STAFF", true, ["question.publish"])));
    await get(path).expect(401);
    as(stale(sessionFixture("OWNER")));
    await get(path).expect(401);
    as(sessionFixture("STAFF", true, ["question.publish"]));
    await get(path).expect(200);
    as(sessionFixture("OWNER"));
    await get(path).expect(200);
  });

  it("keeps an unrelated base method at its own weaker policy", async () => {
    as(sessionFixture("LEARNER", false));
    await get("rr01-colliding/unrelated").expect(200, "unrelated");
  });

  it.each(["declared-before-wrapper", "declared-after-wrapper"])(
    "keeps Owner-only on %s",
    async (path) => {
      as(sessionFixture("LEARNER", false));
      await get("rr04/" + path).expect(403);
      as(sessionFixture("STAFF", true, ["question.publish"]));
      await get("rr04/" + path).expect(403);
      as(sessionFixture("OWNER", false));
      await get("rr04/" + path).expect(403);
      as(sessionFixture("OWNER"));
      await get("rr04/" + path).expect(200, "owner");
    },
  );

  it("accepts a metadata-copying wrapper and keeps Owner plus the group", async () => {
    as(sessionFixture("STAFF", true, ["question.publish"]));
    await get("rr04/copying").expect(403);
    as(sessionFixture("OWNER"));
    await get("rr04/copying").expect(200, "owner");
  });

  it("keeps recency and the group through multiple wrappers", async () => {
    as(sessionFixture("LEARNER", false));
    await get("rr04/multiple").expect(403);
    as(sessionFixture("STAFF"));
    await get("rr04/multiple").expect(403);
    as(stale(sessionFixture("STAFF", true, ["question.publish"])));
    await get("rr04/multiple").expect(401);
    as(sessionFixture("STAFF", true, ["question.publish"]));
    await get("rr04/multiple").expect(200, "recent");
  });

  it("keeps a method group under a session controller", async () => {
    as(sessionFixture("LEARNER", false));
    await get("rr04/protected-group").expect(403);
    as(sessionFixture("STAFF"));
    await get("rr04/protected-group").expect(403);
    as(sessionFixture("STAFF", true, ["question.publish"]));
    await get("rr04/protected-group").expect(200, "group");
  });

  const postWrite = (path = "rr01-mutation/write") =>
    request(app.getHttpServer())
      .post("/api/v1/" + path)
      .set("Cookie", cookie)
      .set("Origin", origin)
      .set("X-StudyVerse-Request", "1")
      .send({});
  const granted = () => sessionFixture("STAFF", true, ["question.publish", "question.write"]);

  describe("guard-to-transaction binding of an inherited, wrapped route", () => {
    it("rejects a learner before the mutation", async () => {
      as(sessionFixture("LEARNER", false, ["question.write"]));
      let reached = false;
      beforeMutation = () => {
        reached = true;
      };
      await postWrite().expect(403);
      expect(reached).toBe(false);
    });

    it("commits when the inherited and service requirements still hold", async () => {
      as(granted());
      await postWrite().expect(201, "written");
    });

    it("rechecks the inherited group after the guard", async () => {
      as(granted());
      beforeMutation = () => {
        session.user.permissionOverrides.push({
          effect: "DENY",
          permission: { key: "question.publish" },
        });
      };
      await postWrite().expect(403);
    });

    it("rechecks inherited recency after the guard", async () => {
      as(granted());
      beforeMutation = () => {
        session.authenticatedAt = new Date(0);
      };
      await postWrite().expect(401);
    });
  });

  describe("F-1: proxied controllers through the real guard and startup validator", () => {
    const ownerRoutes = [
      "f1-proxy-after/plain",
      "f1-proxy-before/plain",
      "f1-proxy-between/plain",
      "f1-proxy-twice/plain",
      "f1-proxied-base/plain",
    ];

    // Before the fix, f1-proxy-after/plain returned 200 to every principal below.
    it.each(ownerRoutes)("keeps Owner-only and question.publish on %s", async (path) => {
      as(sessionFixture("LEARNER", false));
      await get(path).expect(403);
      as(sessionFixture("LEARNER", false, ["question.publish"]));
      await get(path).expect(403);
      as(sessionFixture("STAFF"));
      await get(path).expect(403);
      as(sessionFixture("STAFF", true, ["question.publish"]));
      await get(path).expect(403);
      as(sessionFixture("OWNER", false));
      await get(path).expect(403);
      as(sessionFixture("OWNER"));
      await get(path).expect(200, "plain");
    });

    it("keeps an Owner-only proxied controller from Staff", async () => {
      as(sessionFixture("STAFF", true, ["question.publish"]));
      await get("f1-proxy-owner/plain").expect(403);
      as(sessionFixture("OWNER"));
      await get("f1-proxy-owner/plain").expect(200, "plain");
    });

    it("keeps a proxied controller permission group", async () => {
      const path = "f1-proxy-group/plain";
      as(sessionFixture("LEARNER", false));
      await get(path).expect(403);
      as(sessionFixture("STAFF"));
      await get(path).expect(403);
      as(sessionFixture("STAFF", true, ["question.publish"]));
      await get(path).expect(200, "plain");
      as(sessionFixture("OWNER"));
      await get(path).expect(200, "plain");
    });

    it("keeps proxied controller recency with its group", async () => {
      const path = "f1-proxy-recent/plain";
      as(stale(sessionFixture("STAFF", true, ["question.publish"])));
      await get(path).expect(401);
      as(sessionFixture("STAFF"));
      await get(path).expect(403);
      as(sessionFixture("STAFF", true, ["question.publish"]));
      await get(path).expect(200, "plain");
    });

    it("accumulates groups across a proxied base and a proxied subclass", async () => {
      const path = "f1-proxied-chain/plain";
      as(sessionFixture("STAFF", true, ["question.publish", "question.write"]));
      await get(path).expect(403);
      as(sessionFixture("OWNER"));
      await get(path).expect(200, "plain");
    });

    it("keeps RR-01 recency, Owner and the group on a wrapped override", async () => {
      const path = "f1-proxied-wrapped/publish";
      as(sessionFixture("STAFF", true, ["question.publish"]));
      await get(path).expect(403);
      as(stale(sessionFixture("OWNER")));
      await get(path).expect(401);
      as(sessionFixture("OWNER"));
      await get(path).expect(200, "published");
    });

    it("rejects a learner before the proxied mutation", async () => {
      as(sessionFixture("LEARNER", false, ["question.publish", "question.write"]));
      let reached = false;
      beforeMutation = () => {
        reached = true;
      };
      await postWrite("f1-mutation/write").expect(403);
      expect(reached).toBe(false);
    });

    it("commits the proxied mutation when every requirement holds", async () => {
      as(granted());
      await postWrite("f1-mutation/write").expect(201, "written");
    });

    it("rechecks the proxied controller group under the transaction", async () => {
      as(granted());
      beforeMutation = () => {
        session.user.permissionOverrides.push({
          effect: "DENY",
          permission: { key: "question.publish" },
        });
      };
      await postWrite("f1-mutation/write").expect(403);
    });

    it("rechecks proxied controller recency under the transaction", async () => {
      as(granted());
      beforeMutation = () => {
        session.authenticatedAt = new Date(0);
      };
      await postWrite("f1-mutation/write").expect(401);
    });
  });
});

// Unsupported configurations: rejected at startup, and fail closed if startup is bypassed.
@Controller("rr-invalid-alias")
@BrowserRoute("session")
class AliasedRoute {
  @Get("action")
  @BrowserRoute("owner")
  action() {
    return "unexpected";
  }
}
Object.defineProperty(AliasedRoute.prototype, "alias", {
  value: Reflect.get(AliasedRoute.prototype, "action"),
  configurable: true,
  writable: true,
});

@Controller("rr-invalid-raw")
@BrowserRoute("session")
class RawBeneathWrapper {
  @Get("action")
  @Discarding()
  @SetMetadata("studyverse:access", "session")
  @BrowserRoute("owner")
  action() {
    return "unexpected";
  }
}

describe("unsupported wrapping and alias configurations", () => {
  let app: NestExpressApplication;
  let session = sessionFixture("OWNER");
  beforeAll(async () => {
    const settings = config();
    app = await createTestApp(
      { imports: [AppModule.forRoot(settings)], controllers: [AliasedRoute, RawBeneathWrapper] },
      settings,
      (builder) =>
        builder
          .overrideProvider(RoutePolicyValidator)
          .useValue({})
          .overrideProvider(PrismaService)
          .useValue(mockDatabase(() => session)),
    );
  });
  beforeEach(() => {
    session = sessionFixture("OWNER");
  });
  afterAll(async () => {
    await app.close();
  });

  it("rejects them at startup with a route diagnostic", () => {
    const validator = new RoutePolicyValidator(app.get(DiscoveryService), app.get(MetadataScanner));
    expect(() => validator.onApplicationBootstrap()).toThrow(
      /Invalid authorization policy on (AliasedRoute|RawBeneathWrapper)\./,
    );
  });

  it.each(["rr-invalid-alias/action", "rr-invalid-raw/action"])(
    "fails closed on %s at request time, even for Owner and Staff",
    async (path) => {
      for (const next of [sessionFixture("OWNER"), sessionFixture("STAFF")]) {
        session = next;
        await request(app.getHttpServer())
          .get("/api/v1/" + path)
          .set("Cookie", cookie)
          .expect("Content-Type", /application\/problem\+json/)
          .expect(403);
      }
    },
  );
});

// F-1: controller identities that disagree with the prototype chain Nest routes. Each is
// rejected at startup and, if startup were bypassed, at request time for every principal.
@BrowserRoute("owner")
@RequirePermissions(publish)
class IdentityBase {
  @Get("plain")
  plain() {
    return "unexpected";
  }
}

@Controller("f1-invalid-rewired")
class RewiredController extends IdentityBase {}
// The static chain now names a weaker base; the prototype chain still routes IdentityBase.
Object.setPrototypeOf(RewiredController, SessionBase);

class MisreportedTarget extends IdentityBase {}
const MisreportedController = new Proxy(MisreportedTarget, { getPrototypeOf: () => SessionBase });
Controller("f1-invalid-misreported")(MisreportedController);

describe("F-1: unsupported controller identities through the HTTP guard", () => {
  let app: NestExpressApplication;
  let session = sessionFixture("OWNER");
  beforeAll(async () => {
    const settings = config();
    app = await createTestApp(
      {
        imports: [AppModule.forRoot(settings)],
        controllers: [RewiredController, MisreportedController],
      },
      settings,
      (builder) =>
        builder
          .overrideProvider(RoutePolicyValidator)
          .useValue({})
          .overrideProvider(PrismaService)
          .useValue(mockDatabase(() => session)),
    );
  });
  afterAll(async () => {
    await app.close();
  });

  it.each([
    ["RewiredController", RewiredController],
    ["MisreportedTarget", MisreportedController],
  ] as const)("rejects %s at startup with a route diagnostic", (name, metatype) => {
    const discovery = app.get(DiscoveryService);
    const controllers = discovery.getControllers();
    const only = vi
      .spyOn(discovery, "getControllers")
      .mockReturnValue(controllers.filter((wrapper) => wrapper.metatype === metatype));
    try {
      const validator = new RoutePolicyValidator(discovery, app.get(MetadataScanner));
      expect(() => validator.onApplicationBootstrap()).toThrow(
        "Invalid authorization policy on " + name + ".plain",
      );
    } finally {
      only.mockRestore();
    }
  });

  it.each(["f1-invalid-rewired/plain", "f1-invalid-misreported/plain"])(
    "fails closed on %s at request time for every principal",
    async (path) => {
      for (const next of [
        sessionFixture("LEARNER", false),
        sessionFixture("STAFF", true, ["question.publish"]),
        sessionFixture("OWNER"),
      ]) {
        session = next;
        await request(app.getHttpServer())
          .get("/api/v1/" + path)
          .set("Cookie", cookie)
          .expect("Content-Type", /application\/problem\+json/)
          .expect(403);
      }
    },
  );
});
