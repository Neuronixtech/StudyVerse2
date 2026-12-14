import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from "@nestjs/common";
import { METHOD_METADATA } from "@nestjs/common/constants.js";
import { DiscoveryService, MetadataScanner } from "@nestjs/core";
import type { SessionPolicy } from "./session.service.js";

export interface PermissionRequirement {
  readonly mode: "all" | "any";
  readonly keys: readonly string[];
}

type Access = SessionPolicy | "public" | "health";
const accessKey = "studyverse:access";
const permissionsKey = "studyverse:permissions";
const logger = new Logger("AccessPolicy");

export function invalidPolicy(reason: string): never {
  // Only fixed diagnostic categories. No permission names, tokens or request data.
  logger.error("Invalid authorization configuration. " + reason);
  throw new ForbiddenException();
}

export function isSessionPolicy(value: unknown): value is SessionPolicy {
  return value === "session" || value === "recent" || value === "owner" || value === "recentOwner";
}

function isAccess(value: unknown): value is Access {
  return value === "public" || value === "health" || isSessionPolicy(value);
}

const policyKeys = [accessKey, permissionsKey] as const;

// The exact values written by the decorators below. Resolution rejects metadata
// that differs from these records, so a raw SetMetadata on the same key cannot
// replace a declaration in either decorator order.
//
// Every declaration is recorded against a stable prototype, with the object that
// received its metadata (the holder). Class declarations are recorded per class
// prototype, which a Proxy returned by another class decorator shares with the class
// it wraps. Method declarations are recorded per declaring prototype and property
// key. A wrapping decorator, method or class, replaces the object Nest sees but
// cannot move or drop a declaration recorded this way.
type Declaration = { value: unknown; holder: object };
const classDeclarations = new WeakMap<object, Map<string, Declaration>>();
const methodDeclarations = new WeakMap<object, Map<string | symbol, Map<string, Declaration>>>();

function duplicate(key: string): never {
  throw new Error(
    key === accessKey
      ? "Declare a single access policy per target."
      : "Declare a single ALL or ANY permission requirement per target.",
  );
}

// The prototype of a class, or of a Proxy of a class. Class syntax makes `prototype`
// a non-writable, non-configurable data property, so the Proxy invariants force any
// Proxy of the class to report this same object. Anything else has no stable
// identity to record a declaration against, and yields undefined.
function classPrototype(target: unknown): object | undefined {
  if (typeof target !== "function") return undefined;
  try {
    const own = Object.getOwnPropertyDescriptor(target, "prototype");
    const value: unknown = own?.value;
    return own && !own.writable && !own.configurable && value && typeof value === "object"
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}

function declare(key: string, value: unknown): MethodDecorator & ClassDecorator {
  return (target: object, property?: string | symbol, descriptor?: PropertyDescriptor) => {
    if (property === undefined) {
      const prototype = classPrototype(target);
      if (!prototype) throw new Error("Expected a controller or route method.");
      const own = classDeclarations.get(prototype) ?? new Map<string, Declaration>();
      if (Reflect.hasOwnMetadata(key, target) || own.has(key)) duplicate(key);
      Reflect.defineMetadata(key, value, target);
      own.set(key, { value, holder: target });
      classDeclarations.set(prototype, own);
      return;
    }
    // Instance route methods only: the target is the declaring prototype.
    const holder: unknown = descriptor?.value;
    if (typeof target === "function" || typeof holder !== "function")
      throw new Error("Expected a controller or instance route method.");
    const byProperty =
      methodDeclarations.get(target) ?? new Map<string | symbol, Map<string, Declaration>>();
    const own = byProperty.get(property) ?? new Map<string, Declaration>();
    if (Reflect.hasOwnMetadata(key, holder) || own.has(key)) duplicate(key);
    Reflect.defineMetadata(key, value, holder);
    own.set(key, { value, holder });
    byProperty.set(property, own);
    methodDeclarations.set(target, byProperty);
  };
}

export const HealthRoute = () => declare(accessKey, "health");

export function browserAccess(policy: SessionPolicy | "public") {
  if (policy !== "public" && !isSessionPolicy(policy))
    throw new Error("Unsupported access policy.");
  return declare(accessKey, policy);
}

export function RequirePermissions(requirement: PermissionRequirement) {
  // Snapshot the declaration so later changes to a shared object cannot alter it.
  // Shape is left as written so malformed input still fails validation.
  const value: unknown = requirement;
  const snapshot =
    value && typeof value === "object"
      ? Object.freeze({
          ...value,
          ...(Array.isArray(requirement.keys)
            ? { keys: Object.freeze([...requirement.keys]) }
            : {}),
        })
      : value;
  return declare(permissionsKey, Object.freeze({ requirement: snapshot }));
}

export function permissionGroup(value: unknown): PermissionRequirement {
  if (
    !value ||
    typeof value !== "object" ||
    !Object.hasOwn(value, "keys") ||
    !Object.hasOwn(value, "mode") ||
    Reflect.ownKeys(value).length !== 2
  )
    return invalidPolicy("Malformed permission group.");
  const mode: unknown = Reflect.get(value, "mode");
  const rawKeys: unknown = Reflect.get(value, "keys");
  const keys: unknown[] = Array.isArray(rawKeys) ? [...rawKeys] : [];
  if (
    (mode !== "all" && mode !== "any") ||
    !keys.length ||
    new Set(keys).size !== keys.length ||
    !keys.every(
      (key): key is string => typeof key === "string" && /^[a-z][a-z0-9._-]{0,119}$/.test(key),
    )
  )
    return invalidPolicy("Invalid permission requirement.");
  return Object.freeze({ mode, keys: Object.freeze(keys) });
}

// Preserve both independent restrictions, including in an additional service policy.
export function combineSessions(a: SessionPolicy, b: SessionPolicy): SessionPolicy {
  for (const policy of [a, b]) {
    if (!isSessionPolicy(policy)) return invalidPolicy("Expected an authenticated policy.");
  }
  if (a === b || b === "session") return a;
  if (a === "session") return b;
  return "recentOwner";
}

// Validate the value before its origin so unsupported values keep their own diagnostic.
function accessValue(value: unknown): Access {
  return isAccess(value) ? value : invalidPolicy("Unsupported access policy.");
}

function groupValue(raw: unknown): PermissionRequirement {
  if (
    !raw ||
    typeof raw !== "object" ||
    !Object.hasOwn(raw, "requirement") ||
    Reflect.ownKeys(raw).length !== 1
  )
    return invalidPolicy("Malformed permission metadata.");
  return permissionGroup(Reflect.get(raw, "requirement"));
}

const readValue = (key: string, value: unknown) =>
  key === accessKey ? { access: accessValue(value) } : { group: groupValue(value) };
type Declared = { access?: Access; group?: PermissionRequirement };

// Reads recorded declarations, one result per record. Each holder must still own
// exactly the metadata its decorator wrote. Every other object carrying policy
// metadata for the same target must hold a value that a decorator recorded.
function readRecords(records: Map<string, Declaration>[], others: object[]): Declared[] {
  const declared = records.map((own) => {
    const result: Declared = {};
    for (const [metadataKey, { value, holder }] of own) {
      if (!Reflect.hasOwnMetadata(metadataKey, holder))
        return invalidPolicy("Authorization metadata was removed.");
      const current: unknown = Reflect.getOwnMetadata(metadataKey, holder);
      Object.assign(result, readValue(metadataKey, current));
      if (current !== value)
        invalidPolicy("Authorization metadata was not written by its decorator.");
    }
    return result;
  });
  const carriers = new Set<object>(others);
  for (const own of records) for (const { holder } of own.values()) carriers.add(holder);
  for (const carrier of carriers) {
    for (const metadataKey of policyKeys) {
      if (!Reflect.hasOwnMetadata(metadataKey, carrier)) continue;
      const current: unknown = Reflect.getOwnMetadata(metadataKey, carrier);
      readValue(metadataKey, current);
      if (!records.some((own) => own.get(metadataKey)?.value === current))
        invalidPolicy("Authorization metadata was not written by its decorator.");
    }
  }
  return declared;
}

// One class of the chain: the declarations recorded against its prototype, whichever
// object (the class or a Proxy of it) received them.
function readClass(type: object, prototype: object): Declared {
  const own = classDeclarations.get(prototype);
  return readRecords(own ? [own] : [], [type])[0] ?? {};
}

// A later declaration (subclass, then method) may only add restrictions.
function compose(earlier: Access, later: Access): Access {
  if (later === earlier) return earlier;
  if (earlier === "public" || earlier === "health" || later === "public" || later === "health")
    return invalidPolicy("Conflicting route audiences.");
  const combined = combineSessions(earlier, later);
  if (combined === earlier) return invalidPolicy("Declaration would weaken an inherited policy.");
  return combined;
}

// Base classes first, then the controller.
function classChain(controller: object): object[] {
  const classes = [controller];
  for (
    let parent: unknown = Object.getPrototypeOf(controller);
    typeof parent === "function" && parent !== Function.prototype;
    parent = Object.getPrototypeOf(parent)
  )
    classes.unshift(parent);
  return classes;
}

// The controller's prototype chain, nearest first, as Nest resolves route handlers.
function prototypeChain(controller: object): object[] {
  const chain: object[] = [];
  for (
    let prototype: unknown = Reflect.get(controller, "prototype");
    prototype && typeof prototype === "object" && prototype !== Object.prototype;
    prototype = Object.getPrototypeOf(prototype)
  )
    chain.push(prototype);
  return chain;
}

// The controller's classes and their prototypes, outermost first, paired level by
// level. Each class must be class syntax whose prototype is that level's prototype,
// so the static chain (which a Proxy may misreport, or code may rewire) and the
// prototype chain Nest routes describe the same classes. Otherwise the identity is
// ambiguous and is rejected rather than resolved against either chain.
function controllerChain(controller: object): { classes: object[]; prototypes: object[] } {
  let classes: object[];
  let prototypes: object[];
  try {
    classes = classChain(controller);
    prototypes = prototypeChain(controller).toReversed();
  } catch {
    return invalidPolicy("Unsupported controller identity.");
  }
  if (
    classes.length !== prototypes.length ||
    classes.some((type, level) => classPrototype(type) !== prototypes[level])
  )
    return invalidPolicy("Unsupported controller identity.");
  return { classes, prototypes };
}

// The one property key under which the controller exposes this handler, found by
// function identity. Function names are never consulted. A handler that is not
// reachable, or is reachable under several keys, is rejected rather than guessed.
function routeKey(prototypes: object[], handler: object): string | symbol {
  const seen = new Set<string | symbol>();
  const keys: (string | symbol)[] = [];
  for (const prototype of prototypes) {
    for (const key of Reflect.ownKeys(prototype)) {
      if (seen.has(key)) continue; // Shadowed by a nearer prototype.
      seen.add(key);
      const descriptor = Object.getOwnPropertyDescriptor(prototype, key);
      if (descriptor && "value" in descriptor && descriptor.value === handler) keys.push(key);
    }
  }
  if (keys.length !== 1)
    return invalidPolicy(
      keys.length ? "Route handler has several property keys." : "Route handler is not a method.",
    );
  return keys[0];
}

// Method declarations for this property key, outermost prototype first. Each was
// recorded against its declaring prototype, so a wrapper installed by another
// decorator cannot hide it. Every function carrying policy metadata for the route
// must hold exactly what a decorator recorded.
function readMethod(prototypes: object[], key: string | symbol): Declared[] {
  const entries = prototypes.flatMap((prototype) => {
    const own = methodDeclarations.get(prototype)?.get(key);
    return own ? [own] : [];
  });
  const installed = prototypes.flatMap((prototype) => {
    const value: unknown = Object.getOwnPropertyDescriptor(prototype, key)?.value;
    return typeof value === "function" ? [value] : [];
  });
  return readRecords(entries, installed);
}

// Every declaration that applies to the route, outermost first: base classes, the
// controller, then the route method's declarations from base to nearest prototype.
// Class declarations are read through each class's prototype, so a transparent Proxy
// of the controller or of a base class resolves exactly as the class it wraps.
export function resolvePolicy(controller: object, handler: object) {
  if (typeof controller !== "function" || typeof handler !== "function")
    return invalidPolicy("Unsupported route.");
  const { classes, prototypes } = controllerChain(controller);
  const key = routeKey(prototypes.toReversed(), handler);
  let access: Access | undefined;
  const groups: PermissionRequirement[] = [];
  for (const declared of [
    ...classes.map((type, level) => readClass(type, prototypes[level])),
    ...readMethod(prototypes, key),
  ]) {
    if (declared.access) access = access ? compose(access, declared.access) : declared.access;
    if (declared.group) groups.push(declared.group);
  }
  if (!access) return invalidPolicy("Missing access policy.");
  if (groups.length && (access === "public" || access === "health"))
    return invalidPolicy("Permissions require authentication.");
  return { access, groups };
}

// Validate structure without requiring database availability during startup.
// Catalogue membership is checked against current data at each decision.
@Injectable()
export class RoutePolicyValidator implements OnApplicationBootstrap {
  constructor(
    @Inject(DiscoveryService) private readonly discovery: DiscoveryService,
    @Inject(MetadataScanner) private readonly scanner: MetadataScanner,
  ) {}

  onApplicationBootstrap() {
    for (const { metatype } of this.discovery.getControllers()) {
      if (!metatype) continue;
      const prototype: object = metatype.prototype;
      for (const name of this.scanner.getAllMethodNames(prototype)) {
        const handler: unknown = Reflect.get(prototype, name);
        if (typeof handler !== "function" || !Reflect.hasMetadata(METHOD_METADATA, handler))
          continue;
        try {
          resolvePolicy(metatype, handler);
        } catch (cause) {
          throw new Error(`Invalid authorization policy on ${metatype.name}.${name}`, { cause });
        }
      }
    }
  }
}
