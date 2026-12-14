# Phase 3A authorization implementation report

## Status after independent review

The first review returned **NO-GO** for acceptance. The [remediation report](AUTHORIZATION_REMEDIATION_REPORT.md) records the corrections, tests and current limits. Phase 3A awaits independent re-review. Earlier evidence below remains the historical implementation baseline. The [current contract](AUTHORIZATION_SPEC.md#access-policy-composition) supersedes its method-only declarations and opt-in session locks.

## Baseline before implementation

On feature/client-exam at c2ce98d55df5efb6a4cee5e65f6e075000f4c6f4, local develop, origin/develop and live develop matched. The Phase 2 decision appendix and eleven new design documents were already present. The live feature/auth tip ec84286 remains outstanding by Git patch comparison. The [separate authentication assessment](REPOSITORY_ARCHITECTURE_AUDIT.md#L281) still applies.

The existing [capabilities function](../../../backend/src/identity/session.service.ts#L29) unions permissions from every assigned role, then applies one explicit override per user and permission. ALLOW adds a key and DENY removes it. Only Staff receive the resulting list. Owner authority is a separate policy check. Replacing overrides can reveal an underlying role grant. The [Staff service](../../../backend/src/identity/staff.service.ts#L226) locks the recent Owner then the Staff target, checks expected revision for replacement, increments it, revokes sessions and audits the write. Suspension invalidates sessions. Reactivation requires a fresh login.

The global guard already rejects missing policy and checks request integrity, rate limits and session policy. Session validity covers expiry, inactivity, verification, account state and revocation. The gap is a reusable business permission check for administrative actions. A regular session can belong to an Owner or Staff account. The administrative flag must be checked independently.

## Implementation and interfaces

Phase 3A implements the reusable action check and a transaction wrapper. The initial submission provided the baseline for the first review. Business APIs, category assignments and production Photon permission keys remain planned. The existing Permission table supplies the key registry, so the implementation works before the catalogue migration.

| File | Change |
|---|---|
| [auth.guard.ts](../../../backend/src/identity/auth.guard.ts) | Add method-level RequirePermissions to the existing global guard, preserving browser policy and request checks. |
| [authorization.ts](../../../backend/src/identity/authorization.ts) | Add PermissionRequirement, AuthorizedActor, Authorization.check and Authorization.mutate. |
| [session.service.ts](../../../backend/src/identity/session.service.ts) | Add an opt-in authorization lock mode to Sessions.current. Existing boolean lock callers use their original paths. |
| [identity.module.ts](../../../backend/src/identity/identity.module.ts) | Provide and export Authorization for service injection. |
| [authorization.spec.ts](../../../backend/src/identity/authorization.spec.ts) | Exercise decorator and global guard through a test-only controller using disposable session and permission fixtures. |
| [authorization.int-spec.ts](../../../backend/test/authorization.int-spec.ts) | Exercise real session, permission, transaction and Staff services against disposable PostgreSQL. |
| [Authorization spec](AUTHORIZATION_SPEC.md) and [traceability](REQUIREMENTS_TRACEABILITY_MATRIX.md) | Append implementation status and evidence. Keep previous plans and historical results. |

### Example for future callers

The example uses proposed keys. Until provisioned, these keys fail closed for every actor.

```typescript
const editDraft = {
  mode: "all",
  keys: ["question.read", "question.write"],
} as const;

@BrowserRoute("recent")
@RequirePermissions(editDraft)
edit(@Req() req: Request) {
  return this.editor.edit(req);
}
```

Inside the owning service, supply the original request and server-defined operation requirements. The transaction automatically retains the resolved guard requirements. Reusing the same group is valid. The following example illustrates the extension point. Domain checks and writes belong to the future module.

```typescript
return this.authorization.mutate(
  req,
  editDraft,
  async (tx, actor) => {
    const draft = await this.lockDraft(tx, draftId);
    await this.assertEditable(tx, actor, draft);
    return this.saveAndAudit(tx, actor, draft, changes);
  },
  { policy: "recent", expectedRevision },
);
```

- The initial submission required one method-level group. The revised implementation allows one group per controller and one per method with an effective authenticated BrowserRoute. Stacking requirements is a declaration error. Missing route policy, conflicting public/health declarations, empty, malformed, duplicated or unknown keys deny access. A BrowserRoute alone continues to enforce its established session policy. Future business endpoints must explicitly declare permissions and include route coverage tests.
- ALL requires every key. ANY requires at least one effective key. Every declared key must exist in the database, even for ANY or Owner. Use ANY only for genuinely interchangeable rights. Dependencies below always use ALL. No implicit grants, inheritance by name or translation of tests into Photon authorities.
- Sessions.current supplies the verified session and effective capabilities. Authorization.authorize binds the authenticated request in the guard. Authorization.check evaluates an already resolved principal without binding it. It cannot establish freshness for a later write. Owner satisfies individual action grants after administrative authentication and key validation. Staff requires administrative authentication, STAFF membership and effective grants. Both must pass resource checks. A valid session lacking authority receives 403. Invalid credentials, expired or revoked sessions receive 401. Stale expected revision receives 409. Existing Problem Details, request origin, fetch metadata, custom header, JSON and private cache policy apply.
- Identity quotas remain 240/IP/minute, 45/action/IP/900 seconds and 10/action/session/900 seconds with the existing email buckets. For future runner operations, select an explicit traffic class before the current guard's first quota check. Keep identity as the default and size batched saves, admissions and submissions after workload tests. Phase 3A adds no traffic bypass.

## Authorization ordering and limits

Authorization.mutate owns the Prisma transaction. It resolves the session digest to the actor, locks that user with the same FOR UPDATE used by Staff changes, then locks the matching session row. Rotation can update a prior browser session independently of its user's lock. The second lock covers that case. It re-reads session, user, roles and overrides, checks the requested policy and all declared keys, and optionally compares the actor's permissionRevision. Only then does it call the supplied work with the transaction and a minimal actor containing userId, permissionRevision and owner.

The action decision linearizes at the successful locked checks for the participating identity writers. A protected mutation holding the actor lock commits or rolls back before a competing grant change or suspension proceeds. When the change wins first, the waiting mutation sees current revocation or status and fails. Request arrival order and guard success alone confer no priority. PostgreSQL holds the locks to transaction end. The callback must lock and validate resource ownership, current state, deadlines and dependencies before writing, and audit through the same transaction. Avoid external side effects and long waits in the callback. Reauthenticate and reevaluate on retries.

Current Owner administration locks Owner before target Staff. Keep ordinary actions scoped to their own actor then session then domain objects. A future multi-user operation must coordinate all actors in a common order before domain locks. Prevent acquiring an Owner lock after a Staff lock. Independent users can proceed concurrently. The design assumes the repository's current read-committed behavior and participating writers. The user lock does not protect arbitrary direct changes to role definitions or overrides. There is currently no role-wide grant editor. Before adding one, implement the shared role-policy synchronization protocol, invalidate affected sessions and test both orders. Current business checks do not supply a general-purpose resource ACL, automatic audit entries, job delegation, an answer-release engine or permanent authorization for subsequent reads.

## Recommended Phase 3B catalogue

These are proposals for administrative sessions only. Owner satisfies the action-grant column once the keys are registered. Staff must hold the named key and every dependency shown. Both are subject to resource scope, approved purpose, lifecycle, authentication recency where specified and the negative cases below. Learner and guest access uses separate ownership and eligibility policies. Test each row with the named grant missing, a missing dependency, an explicit deny and an out-of-scope resource.

| Permission | Protected action | Additional Staff keys | Restricted data boundary and required negative case |
|---|---|---|---|
| taxonomy.manage | Maintain academic paths | None | Reject cross-scope changes and edits to sealed editions. |
| question.read | Browse approved prompt projections | None | Deny private keys, original files and solution thumbnails. |
| question.answers.read | Inspect private keys and solutions | question.read | Deny bulk export and unassigned revisions. |
| question.write | Edit draft content | question.read, plus question.answers.read for private parts | Reject hidden key changes, publication and frozen edits. |
| question.import | Submit files and inspect safe status | Add question.read and question.answers.read for originals, question.write for draft edits | Reject raw-file reads with upload authority alone and automatic publication. |
| question.review | Review the exact candidate and key | question.read, question.answers.read | Reject changed digest, unauthorized reviewer and document export. |
| question.publish | Seal an approved revision | question.read | Reject unreviewed content and private key disclosure in receipts. |
| blueprint.manage | Manage pattern versions | Add question.read for bank preview | Reject sealed edits and unauthorized bank queries. |
| paper.read | Browse saved papers | None | Deny hidden answers and other scopes. |
| paper.generate | Create, edit, clone or freeze papers | paper.read, question.read | Reject unauthorized pins and attempts to retrieve marking secrets. |
| expert.manage | Endorse or withdraw curated versions | paper.read, creation combination for clones | Reject implicit editing of curated material. |
| document.generate | Render, preview and download question-only outputs | paper.read | Deny answer-bearing derivatives including classroom variants. |
| document.answers | Access answer-bearing outputs | paper.read, document.generate | Deny arbitrary bank access, embargoed distribution and revoked downloads. |
| exam.publish | Schedule an eligible frozen paper | paper.read | Reject unsupported rules and attempts to release results. |
| result.read | Read minimal authorized learner summaries | None | Deny unrelated learner details, raw responses, private keys and cross-sitting queries. |
| result.release | Change score or solution visibility | paper.read | Reject early disclosure, score edits and implicit access to personal reports. |
| exam.archive | Archive eligible papers or closed sittings | paper.read | Reject active examination deletion and destruction of evidence. |

Phase 3B requires separate approval for idempotent catalogue seeding, permission management and scope data. Verify zero automatic assignments to roles, overrides or invitations, including legacy tests holders. Decide category assignment, student report scope, independent academic review and recent-authentication requirements with the project owner before enabling protected endpoints. Coordinate the [migration plan](DATABASE_MIGRATION_STRATEGY.md) and update exact migration and privilege assertions in that phase.

## Verification and review decision

Node 22.23.5 from the repository pin ran in an isolated temporary installation with existing locked project dependencies. Disposable PostgreSQL 18.7 and Mailpit services were used. The database suite resets only the temporary studyverse_test database. The independent Compose project used its own fresh scratch directory and loopback ports. The test containers have been stopped. The working tree retains separate documentation and implementation paths.

| Suite | Before Phase 3A code | Final result |
|---|---:|---:|
| Backend unit and HTTP including OpenAPI | 77 in 11 files | 100 passed in 12 files |
| PostgreSQL integration including identity and migration replay | 136 in 14 files | 144 passed in 15 files |
| Frontend unit and component | 490 passed in 28 files during baseline | Same run, frontend unchanged |
| Frontend production Chromium | No separate baseline | 231 passed |
| Integrated identity against API, PostgreSQL and SMTP | No separate baseline | 2 passed |
| Compose gateway and integrated identity | No separate baseline | 3 passed, including two repeated identity journeys |

The two backend suites grew by 23 and 8 tests respectively. Concurrency cases observe PostgreSQL blocking PIDs and hold the controlling transaction until the competing query is actually waiting. They cover both winner orders for grant replacement and suspension, unrelated actor progress, independent session-row revocation, role grants and explicit denials, stale revisions, rollback and cross-user refusal. Test-only APIs and random disposable permission keys provide coverage without production routes or seeds.

Backend lint, formatting, typecheck, production build, Prisma validation and format, frontend lint and typecheck, shared automation lint, integration runner typecheck and Compose configuration passed. The Compose checks also covered migration order, gateway failure behavior, restart persistence, clean shutdown and refusal to start after migration authentication failure. The regular PR browser target was Chromium. Nightly Firefox and WebKit runs were outside this verification. Phase 0's earlier 229 selected frontend tests and three migration-file checks are a different baseline.

Both committed migration files matched [CI](../../../.github/workflows/backend-tests.yml#L94) before and after verification.

| Directory | SHA-256 of migration.sql |
|---|---|
| 20261125070533_init | 9a1419ebce1d2cd3ff754a58acd295e0cc2aff4f712f0e3f6b41dd56431d0f1b |
| 20261130000000_auth_identity | d0672d17a260c1eeca64a97f6889c906e7ad50609060787400764b78b1c859b0 |

**Historical recommendation for the first review.** The existing pg driver emitted a concurrent-query deprecation warning in baseline and final integration runs. Investigate it before a future driver upgrade. The outstanding authentication branch still needs a separate decision on registration privacy, password visibility and invitation password validation. Production authentication UAT and domain configuration remain separate gates. Phase 3B catalogue provisioning, business endpoints, commits and release require further approval.


## Remediated implementation

- [Access policy](../../../backend/src/identity/access-policy.ts) and [module registration](../../../backend/src/identity/identity.module.ts) reject conflicting declarations, validate registered routes at startup and recheck their structure at runtime. A follow-up hardening also rejects metadata not written by the policy decorators, composes declarations across controller inheritance and method overrides, and snapshots permission requirements. Unknown keys are rejected during authorization. Existing public authentication routes retain their original declarations.
- The [guard](../../../backend/src/identity/auth.guard.ts) and [authorization service](../../../backend/src/identity/authorization.ts) preserve every controller, method and service permission group. A private request binding identifies the original actor and session. The transaction reloads current rights and compares any supplied actor revision. A weaker service policy cannot erase an earlier restriction.
- [Sessions](../../../backend/src/identity/session.service.ts) now locks the matching session for every locked lookup. [Staff administration](../../../backend/src/identity/staff.service.ts) locks the acting Owner, target Staff and acting session before the final authorization read. See [ordering and evidence](DATA_INTEGRITY_AND_CONCURRENCY.md#phase-3a-remediation).
- The 17 proposed keys and the legacy grant model remain unchanged. Retain explicit decisions on replacement effects, role synchronization, scope and export policy as prerequisites for those future capabilities. The [verification record](AUTHORIZATION_REMEDIATION_REPORT.md#verification) distinguishes original tests from remediation coverage.
