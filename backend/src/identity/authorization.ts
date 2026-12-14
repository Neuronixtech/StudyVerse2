import { ForbiddenException, Inject, Injectable, type ExecutionContext } from "@nestjs/common";
import { revisionConflict } from "./staff-permissions.js";
import { boundedTransaction } from "../database/bounded-transaction.js";
import type { Request } from "express";
import type { Transaction } from "./security.js";
import { Sessions, type SessionPolicy } from "./session.service.js";
import {
  combineSessions,
  invalidPolicy,
  isSessionPolicy,
  permissionGroup,
  resolvePolicy,
  type PermissionRequirement,
} from "./access-policy.js";
export type { PermissionRequirement } from "./access-policy.js";

type Principal = Awaited<ReturnType<Sessions["current"]>>;
export type AuthorizedActor = {
  userId: string;
  permissionRevision: number;
  owner: boolean;
};

@Injectable()
export class Authorization {
  // Bound to the original HTTP request. No transport field can supply or replace this context.
  private readonly routes = new WeakMap<
    Request,
    {
      policy: SessionPolicy;
      groups: readonly PermissionRequirement[];
      sessionId: string;
      userId: string;
    }
  >();

  constructor(@Inject(Sessions) private readonly sessions: Sessions) {}

  // Called by the global guard with the execution context Nest built for the route. The
  // policy and groups are resolved here from the route's declarations, never supplied by
  // a caller, so a public or health route cannot manufacture an authenticated context.
  async authorize(context: ExecutionContext) {
    if (context.getType() !== "http") invalidPolicy("Unsupported execution context.");
    const { access: policy, groups } = resolvePolicy(context.getClass(), context.getHandler());
    if (!isSessionPolicy(policy)) invalidPolicy("Route does not authenticate.");
    const req = context.switchToHttp().getRequest<Request>();
    if (this.routes.has(req)) invalidPolicy("Repeated request authorization.");
    const snapshot = groups.map(permissionGroup);
    const principal = await this.sessions.current(this.sessions.db, req, policy);
    if (snapshot.length) await this.evaluate(this.sessions.db, principal, snapshot);
    this.routes.set(req, {
      policy,
      groups: snapshot,
      sessionId: principal.session.id,
      userId: principal.user.id,
    });
  }

  // Read path: re-evaluates the bound route's session policy and groups, plus a service
  // requirement, against current data. The principal is always loaded here. A check
  // never authorizes a later write: use mutate for that.
  async check(req: Request, requirement: PermissionRequirement): Promise<AuthorizedActor> {
    const route = this.bound(req);
    const groups = [...route.groups, permissionGroup(requirement)];
    const current = await this.sessions.current(this.sessions.db, req, route.policy);
    this.sameSession(route, current);
    return this.evaluate(this.sessions.db, current, groups);
  }

  private bound(req: Request) {
    const route = this.routes.get(req);
    return route ?? invalidPolicy("Missing authenticated request context.");
  }

  private sameSession(route: { sessionId: string; userId: string }, current: Principal) {
    if (current.session.id !== route.sessionId || current.user.id !== route.userId)
      throw new ForbiddenException();
  }

  private async evaluate(
    tx: Transaction,
    { session, user, rights }: Principal,
    groups: readonly PermissionRequirement[],
  ): Promise<AuthorizedActor> {
    if (!session.administrative || !groups.length) throw new ForbiddenException();
    // Deduplicate only for catalogue lookup. Preserve the conjunction of independent groups.
    const catalogueKeys = [...new Set(groups.flatMap((group) => group.keys))];
    const known = await tx.permission.count({ where: { key: { in: catalogueKeys } } });
    if (known !== catalogueKeys.length) return invalidPolicy("Unregistered permission.");

    const owner = rights.roles.includes("OWNER");
    if (!owner) {
      const granted = (key: string) => rights.permissions.includes(key);
      if (
        !rights.roles.includes("STAFF") ||
        !groups.every(({ mode, keys }) =>
          mode === "all" ? keys.every(granted) : keys.some(granted),
        )
      )
        throw new ForbiddenException();
    }
    return { userId: user.id, permissionRevision: user.permissionRevision, owner };
  }

  // Check resource ownership and lifecycle inside work, using this same transaction.
  async mutate<T>(
    req: Request,
    requirement: PermissionRequirement,
    work: (tx: Transaction, actor: AuthorizedActor) => Promise<T>,
    options: { policy?: SessionPolicy; expectedRevision?: number } = {},
  ): Promise<T> {
    const route = this.bound(req);
    const policy =
      options.policy === undefined ? route.policy : combineSessions(route.policy, options.policy);
    const groups = [...route.groups, permissionGroup(requirement)];
    const { expectedRevision } = options;
    return boundedTransaction(
      this.sessions.db,
      this.sessions.config.database.transactions,
      async (tx) => {
        const current = await this.sessions.current(tx, req, policy, true);
        this.sameSession(route, current);
        const actor = await this.evaluate(tx, current, groups);
        if (expectedRevision !== undefined && expectedRevision !== actor.permissionRevision)
          throw revisionConflict();
        return work(tx, actor);
      },
    );
  }
}
