# Phase 3A authorization remediation report

**Branch:** feature/client-exam at c2ce98d55df5efb6a4cee5e65f6e075000f4c6f4 (equal to develop and origin/develop; all work uncommitted)
**Date:** 13 December 2026
**Status:** Remediation complete. **Awaiting independent re-review.** This report is not an acceptance. Phase 3B is not authorized.

The first independent review returned NO-GO on two confirmed route-policy defects, AUTHZ-01 and AUTHZ-02, and six non-blocking findings, AUTHZ-03 to AUTHZ-08. Remediation was carried out in two stages. OpenAI Codex implemented most of it, then stopped during verification when its usage limit ran out. Claude Code then recovered the state, closed three residual gaps of the same defect class, completed verification and wrote this report. The [implementation report](AUTHORIZATION_IMPLEMENTATION_REPORT.md) remains the historical baseline.

## 1. Recovered state at handover

| Item | Finding |
|---|---|
| Git | HEAD c2ce98d, 0 ahead and 0 behind develop. No staged changes. Phase 3A and remediation exist only as working-tree changes. |
| Source | access-policy.ts (new), authorization.ts, auth.guard.ts, session.service.ts, staff.service.ts and identity.module.ts contained the remediation. |
| Tests | authorization.spec.ts (52 tests) and authorization.int-spec.ts (21 tests) contained Codex's regressions. |
| Docs | AUTHORIZATION_SPEC.md, AUTHORIZATION_IMPLEMENTATION_REPORT.md, DATA_INTEGRITY_AND_CONCURRENCY.md and REQUIREMENTS_TRACEABILITY_MATRIX.md were updated. They linked to this report, which did not exist. |
| Verification | Codex's session log records 129 unit/HTTP and 157 PostgreSQL tests passing. It stopped while rerunning two Firefox cases and the integrated identity E2E. |
| Classification | **C — implemented but not verified.** The report was missing and verification incomplete. |

Codex left a disposable Compose project (`photon-fix-ogqhla-*` containers) and temporary directories under /private/tmp/photon*. Claude Code did not use or modify them.

## 2. Root causes

### AUTHZ-01: method metadata could weaken controller policy

The original guard read one value with `Reflector.getAllAndOverride(access, [handler, controller])`. The first defined value won, so a method declaration replaced the controller declaration instead of adding to it.

Claude Code independently reproduced this through HTTP against develop's real `AuthGuard`, using an exported develop tree and a mocked session store. The session was an administrative Staff session without OWNER.

| Controller | Method | develop result | Required |
|---|---|---|---|
| owner | session | **200** | 403 |
| owner | public | **200** | reject |
| owner | health | **200** | reject |
| recentOwner | owner (Owner authenticated more than 10 minutes ago) | **200** | 401 |

### AUTHZ-02: conflicting declarations silently overwrote each other

`BrowserRoute` and `HealthRoute` both used `SetMetadata` on one key. A second declaration on the same target overwrote the first, so the outcome depended on decorator order.

| Same method, decorators listed top to bottom | develop result (Staff) |
|---|---|
| `@BrowserRoute("session")` `@BrowserRoute("owner")` | **200** (session survives) |
| `@BrowserRoute("owner")` `@BrowserRoute("session")` | 403 (owner survives) |

Codex's session log also records that its new regression tests failed against the original Phase 3A code before correction. That pre-remediation code was never committed, so this claim is inherited and could not be re-run.

## 3. Changes inherited from Codex

| File | Change |
|---|---|
| backend/src/identity/access-policy.ts | Single declaration path for `HealthRoute`, `BrowserRoute` (via `browserAccess`) and `RequirePermissions`. A second declaration of either kind on one target throws at decoration. Controller and method policies are composed, not overridden. Permission groups are kept as independent conjuncts. Structural validation runs per request, and `RoutePolicyValidator` validates every registered route at application bootstrap. |
| backend/src/identity/auth.guard.ts | Uses `resolvePolicy` and delegates authenticated checks to `Authorization.authorize`. A missing policy now fails inside the resolver. |
| backend/src/identity/authorization.ts | `authorize` binds the validated policy, groups, session ID and user ID to the original request in a private WeakMap. `mutate` reuses that binding. The service may only add a group or strengthen the session policy. It re-reads authority under lock and checks the actor and session have not changed. |
| backend/src/identity/session.service.ts | Every locked lookup now also locks the matching session row. The `{ staffId }` lock option takes the target Staff user lock before the session lock. Unknown policies are rejected. |
| backend/src/identity/staff.service.ts | Owner grant and status changes use `{ staffId }`. The order is Owner user, then Staff user, then Owner session. |
| backend/src/identity/identity.module.ts | Registers `RoutePolicyValidator` and `DiscoveryModule`. |
| Tests | Composition matrix, ALL/ANY combinations, DENY, Owner and recency, malformed metadata, both decorator orders, startup diagnostics. HTTP-to-transaction drift scenarios. Session revocation, suspension and grant replacement in both orders. Concurrent replacements with audit checks. Owner rotation before and after a grant write. |
| Docs | Composition matrix and mutation contract in the spec. Future module responsibilities. Concurrency section. Traceability rows. |

## 4. Changes completed by Claude Code

### Residual gaps found and reproduced

Probing Codex's implementation showed three remaining ways to weaken a route through metadata. All belong to the AUTHZ-01/02 defect class.

| Gap | Behaviour before the fix |
|---|---|
| G1: raw write to the policy key | `@SetMetadata("studyverse:access","session")` placed above `@BrowserRoute("owner")` resolved to `session`. The reverse order was already rejected, so this was the one-order case of AUTHZ-02. The same applied to the permissions key. |
| G2: controller inheritance | `@BrowserRoute("public") class Sub extends OwnerBase` resolved to `public`. A `session` subclass resolved to `session`. A subclass `RequirePermissions` replaced the base group, because `Reflect.getMetadata` returns only the nearest value. A subclass overriding a route method dropped the base method's declaration. |
| G3: mutable requirement | `RequirePermissions(shared)` stored a reference, so later changes to `shared` changed the enforced requirement. |

Fourteen tests were added. Eight failed against Codex's implementation before correction:

- raw access write
- raw permission write
- shared-object change
- session subclass
- class-chain accumulation
- method override
- HTTP route with an overwritten policy
- HTTP public subclass of an Owner controller

The other six passed before the fix. Four confirm Codex's corrections: session/owner stacked in both orders, on a method and on a controller. The remaining two are public and health subclasses; they passed only because the base's permission group triggered a different rejection. The HTTP public-subclass case, which has no group, did fail.

### Corrections in access-policy.ts

1. **Declaration registry.** `declare` records each exact value it writes in a module-private WeakMap, per target and key. At resolution, a value is first validated, then compared with the record. Metadata the decorator did not write, or that was removed after declaration, is an invalid configuration. A raw write before the decorator still throws at decoration, so both orders fail closed.
2. **Declaration chain.** `resolvePolicy` collects declarations from outermost to innermost: base classes, the controller, overridden base implementations of the handler, then the handler. Access policies are folded with the same composition rules. Every permission group found is kept.
3. **Requirement snapshot.** `RequirePermissions` stores a frozen copy, with frozen keys, of what was passed. The shape is kept as written so malformed input still fails validation.

### Test change to an existing case

The 7 × 7 composition-matrix test previously put metadata on plain objects with `Reflect.defineMetadata`. The registry now treats that as undeclared, correctly. The test now declares through the production decorators (`HealthRoute`, `browserAccess`). All 49 expected outcomes are unchanged. No other existing test was changed, skipped or weakened.

## 5. Resolved policy semantics

**Access composition.** A declaration later in the chain may only add restrictions. The table applies to each step: base class to subclass, class to method, and base method to overriding method.

| Earlier \ later | none | public | health | session | recent | owner | recentOwner |
|---|---|---|---|---|---|---|---|
| none | Reject | public | health | session | recent | owner | recentOwner |
| public | public | public | Reject | Reject | Reject | Reject | Reject |
| health | health | Reject | health | Reject | Reject | Reject | Reject |
| session | session | Reject | Reject | session | recent | owner | recentOwner |
| recent | recent | Reject | Reject | Reject | recent | recentOwner | recentOwner |
| owner | owner | Reject | Reject | Reject | recentOwner | owner | recentOwner |
| recentOwner | recentOwner | Reject | Reject | Reject | Reject | Reject | recentOwner |

A declaration that would weaken the accumulated policy is rejected. This holds even where the combined result would be safe, because the developer's intent conflicts with the route.

**Permission groups.** Each group found in the chain must pass independently. For example, `ANY(A,B)` on the controller and `ANY(C,D)` on the method means ANY(A,B) AND ANY(C,D). Groups are never flattened. ALL requires every key, ANY at least one effective key. Keys must be unique within a group, well formed and registered in the `permissions` table. This holds for unused ANY alternatives and for Owner. Explicit DENY removes a Staff grant before evaluation. Any group also requires an administrative session and current OWNER or STAFF membership.

**Conflict detection.**

| Case | When it is rejected |
|---|---|
| Two declarations of one kind on one target, same or different values | At decoration, in either order |
| Raw metadata on a policy key | At decoration if written first; at startup and per request if written later |
| Public or health combined with an authenticated policy, or with each other, anywhere in the chain | Startup and per request |
| Public or health route carrying a permission group | Startup and per request |

**Runtime validation.** These are rejected before authentication and before the Owner branch, so Owner cannot authorize them:

- unknown access identifiers
- malformed or extra metadata fields
- invalid modes
- empty groups
- duplicate keys
- malformed keys
- unregistered or removed metadata
- a missing effective policy

Unknown but well-formed keys are rejected against the database at decision time, also before the Owner branch. Configuration errors return a generic 403 Problem Details response. The log line holds a fixed category with no key names, request data or tokens. Ordinary outcomes are unchanged: invalid, expired or revoked sessions get 401, insufficient authority 403, and a stale expected revision 409.

## 6. Guard-to-transaction consistency (AUTHZ-03)

The guard resolves the policy once and `Authorization.authorize` binds the validated result to the original request. `mutate` has no way to accept a policy or group from the client. It reuses the bound route policy and groups, adds the server-defined service group, and can only strengthen the session policy through `combineSessions`. It re-reads session, account, roles, overrides and recency under the actor and session locks. It rejects a different session or actor, a missing binding and a second binding.

Integration tests (`rechecks the real HTTP decision under lock after …`) drive a real HTTP route that deliberately passes a weaker `{ policy: "session" }`. The route requires `recent` plus ANY groups at controller and method level. The tests show that losing the controller, method or service grant, recency expiring, or the grant being replaced after the guard each prevent the write.

Residual risk: `Authorization.authorize` is a public method. A service handling a **public** route, which has no guard binding, could call it to create its own binding. Treat it as guard-only. Consider restricting it before business modules are added.

## 7. Transactions and concurrency (AUTHZ-04, AUTHZ-07)

**Lock order.**

| Operation | Locks acquired, in order |
|---|---|
| Locked session lookup | Actor user, then actor session |
| Owner Staff administration | Owner user, then Staff user, then Owner session |
| Sign-ins (password, passkey, Google) and password change | Own user, then rotate the previous browser session |
| Invitation acceptance | Issuer, then principal user, then principal session |

By inspection, no path takes a user-row lock after a session-row lock. This is an inspection result, not a general proof of deadlock freedom.

**Linearization.** The decision takes effect at the successful locked re-check, under READ COMMITTED. If revocation commits first, the queued mutation fails. If the mutation commits first, it stays authorized. A later revocation only prevents reuse.

**Tests.** The PostgreSQL tests wait on `pg_blocking_pids()` with bounded polling (10 ms interval, 2 s limit) rather than sleeping. They cover:

- grant replacement, suspension and session-only revocation, each winning first and losing first
- two replacements at the same revision: one winner, one 409, one audit row with before/after keys, revision 1, effective permissions confirmed through a fresh session
- Owner session rotation before and after a target wait
- callback rollback
- stale actor and target revisions
- an unrelated actor making progress

Claude Code made no changes to concurrency code and inherits these tests. It verified that they pass and reviewed the lock order.

## 8. Resource-level boundaries

This foundation checks authentication, administrative session, role, recency, action-level grants, and the transaction re-check of current actor authority. It does **not** establish:

- resource ownership
- academic category scope
- question and paper lifecycle
- subscription eligibility and admission
- answer and solution release
- private document and asset delivery
- learner data minimization

Each future module must enforce these inside the `mutate` callback, or its read path, under its own locks, and test them. See [future module responsibilities](AUTHORIZATION_SPEC.md#future-module-responsibilities). Jobs and CLI entry points have no guard binding and need their own trusted authorization path.

## 9. Verification

Claude Code ran everything below on 13 December 2026. It used Node 22.23.5 from nodejs.org, matching backend/.nvmrc, with the SHA-256 checked against SHASUMS256.txt. Services were its own disposable PostgreSQL 18.7 container (tmpfs storage, loopback-only port, throwaway passwords) and Mailpit 1.27.8. No dependency was installed or upgraded. No persistent database or existing account was touched.

### Final results

| Suite | Files | Executed | Passed | Failed | Skipped |
|---|---:|---:|---:|---:|---:|
| Backend unit and HTTP, including OpenAPI | 12 | 143 | 143 | 0 | 0 |
| — authorization.spec.ts (of the above) | 1 | 66 | 66 | 0 | 0 |
| PostgreSQL integration, including identity, migration replay and drift | 15 | 157 | 157 | 0 | 0 |
| — authorization.int-spec.ts (of the above) | 1 | 21 | 21 | 0 | 0 |
| — identity.int-spec.ts (of the above) | 1 | 6 | 6 | 0 | 0 |
| Frontend unit and component | 28 | 490 | 490 | 0 | 0 |
| Integrated identity E2E (API, PostgreSQL, SMTP, Chromium) | 1 | 2 | 2 | 0 | 0 |
| Frontend production browser E2E (Chromium, fresh build) | — | 231 | 231 | 0 | 0 |

These checks passed: backend lint (oxlint, no warnings), Prettier check, backend typecheck, production build, Prisma validate and format check, frontend lint and typecheck, integration-runner typecheck, shared automation lint and `docker compose config`. The integration suite was also run three times with shuffled file order (seeds 11, 23, 37), with 157/157 each time. One of those orders put authorization before identity.

**Test counts by origin**

| Suite | develop baseline | Initial Phase 3A | Codex remediation | Claude Code |
|---|---:|---:|---:|---:|
| Unit/HTTP | 77 | 100 | 129 | 143 |
| Integration | 136 | 144 | 157 | 157 |

### Runs with failures, recorded for completeness

Three earlier integration runs in this session failed for environmental reasons.

| Run | Result | Cause |
|---|---|---|
| 1 | 156/157 | The host laptop, on battery, entered system sleep for 903 s (pmset log 20:24:26 IST). One carts test reported a 30 s timeout after 881 s. |
| 2 | 151/157 | Another sleep. One authorization HTTP test stalled for 900 s. The suite's fixture Owner session, created in `beforeAll`, then fell outside the 10-minute `recentOwner` window, so five later Owner operations returned 401. |
| 3 | 153/157 | Ran immediately after wake. Four identity tests found no drainable verification mail. This fits a lagging Docker VM clock: Prisma stamps `availableAt` from the app clock, and the outbox query compares it with the database's `now()`. The identity and mail code is unchanged from develop. |

All later runs passed with clocks in sync.

### Browser E2E

`npm run test:e2e` ran against a fresh production build on Chromium, the regular PR target. Result: 231 expected, 0 unexpected, 0 flaky, 0 skipped, in 61 s. The frontend is unchanged by this remediation.

### Migrations and production permissions

| Directory | SHA-256 of migration.sql | Matches CI |
|---|---|---|
| 20261125070533_init | 9a1419ebce1d2cd3ff754a58acd295e0cc2aff4f712f0e3f6b41dd56431d0f1b | Yes |
| 20261130000000_auth_identity | d0672d17a260c1eeca64a97f6889c906e7ad50609060787400764b78b1c859b0 | Yes |

- `git status` shows no changes under database/, and the Prisma schema is unchanged.
- A freshly migrated disposable database holds exactly the 16 legacy keys: books.edit, books.photos, cancellations.decide, courses, dispatch.manage, inventory.adjust, learners, orders.process, payments.verify, pricing, pricing.change, refunds.record, reports.view, returns.review, subscriptions and tests.
- None of the 17 proposed Photon keys exist, and none appear in non-test source, SQL or Prisma files.
- Tests use random `fixture.<uuid>` keys and the mocked catalogue only.
- `tests` is not mapped to any Photon permission; an HTTP test confirms it grants nothing.

## 10. Files changed by Claude Code

| File | Change |
|---|---|
| backend/src/identity/access-policy.ts | Declaration registry, declaration-chain resolution, requirement snapshot |
| backend/src/identity/authorization.spec.ts | 14 new tests; matrix test now declares through decorators |
| docs/architecture/photon-exam/AUTHORIZATION_REMEDIATION_REPORT.md | New (this report) |
| docs/architecture/photon-exam/AUTHORIZATION_SPEC.md | Inheritance and raw-metadata rules |
| docs/architecture/photon-exam/AUTHORIZATION_IMPLEMENTATION_REPORT.md | One bullet in "Remediated implementation" |
| docs/architecture/photon-exam/REQUIREMENTS_TRACEABILITY_MATRIX.md | AUTHZ-02 evidence |

## 11. Remaining defects and limitations

| ID | Item | Status |
|---|---|---|
| AUTHZ-05 | Staff permission replacement deletes all overrides, including DENY, and audits keys without their effects | Open. Predates Phase 3A. Gate on effect-aware replacement before role defaults or DENY management. |
| AUTHZ-06 | No synchronization protocol for role-wide permission changes | Open. No role-wide writer exists. Gate before one is added. |
| AUTHZ-08 | No lock-wait or transaction budget, no retry policy, and pool saturation untested | Open. Gate before examination workloads. |
| — | `Authorization.authorize` is public, so a service on a public route could self-bind | Low. Restrict before business modules. |
| — | Raw `SetMetadata` on the policy keys is unsupported | Fails closed; document for module authors. |
| — | The authorization int-spec shares one Owner session with a 10-minute recency window, so a suspended run cascades failures | Test robustness. Consider a fresh Owner session per test. |
| — | The pg concurrent `client.query()` deprecation warning appears twice per integration run | Predates this work. Investigate before a pg@9 upgrade. |
| — | Not run by Claude Code: full Compose stack scripts (verify-compose.sh, verify-migration-failure.sh), Firefox and WebKit | Codex's log shows a Compose stack run with failures under investigation. Treat it as unverified. |
| — | Outstanding commit ec84286 | Not merged. A separate decision remains. |

## 12. Recommendation

**GO for independent Phase 3A re-review.** Both blockers are corrected and covered by regression tests, which were confirmed to fail before the fix where reproducible. The non-blocking findings are addressed or explicitly gated. Phase 3A is **not** accepted until the re-review concludes. Phase 3B (catalogue seeding, assignments and Staff permission UI) remains unauthorized.

## 13. Final targeted remediation (RR-01 and RR-04)

**Date:** 14 December 2026 · **Branch:** feature/client-exam at c2ce98d, all work still uncommitted · **Status:** targeted correction complete. **Awaiting targeted independent acceptance verification.** This section is not an acceptance.

The [independent re-review](AUTHORIZATION_SECURITY_REREVIEW.md) confirmed that AUTHZ-01 and AUTHZ-02 are resolved. It found one remaining fail-open defect, RR-01, which blocks Phase 3A acceptance. The project owner also required RR-04 to be corrected in code, not by convention. Sections 1 to 12 above are unchanged.

### 13.1 Root causes

**RR-01.** The resolver found overridden base implementations by looking up `handler.name` on each base prototype. A wrapping method decorator (tracing, retry, transaction and similar) installs a new function. That function can be anonymous, carry the decorator's own name, or carry the name of an unrelated method. The base method's declarations were then skipped, or another method's were used instead.

**RR-04.** Method declarations were stored on the function object that a decorator received. A wrapper applied after the declaration installs a different function on the prototype. A wrapper that doesn't copy metadata leaves the route handler with no declaration, so the route silently fell back to the controller policy. A wrapper that does copy metadata was rejected instead, because the copy was not the recorded function.

### 13.2 Reproduction before correction

The new regression tests were written first and run against the uncorrected resolver. Logs are kept outside the repository.

| Evidence | Result before correction |
|---|---|
| Resolver tests (17) | 13 failed. Examples: an anonymous, named, colliding or three-level wrapped override resolved to `session` with no group, where `recent` plus ALL(`question.publish`) was declared. A declaration beneath a non-copying wrapper resolved to the controller's `session`. Aliases, static-method declarations and unresolvable handlers were accepted. |
| Unsupported-configuration tests (3) | All 3 failed. The startup validator accepted an alias and raw metadata beneath a wrapper, and runtime served them with HTTP 200. |
| HTTP tests (17) through the real guard | The app could not start: the startup validator rejected the valid metadata-copying configuration. With the validator bypassed in a scratch copy, 11 failed. Learners got **200** on every wrapped inherited route. Staff got **200** on an Owner-only method declared beneath a wrapper. A learner reached **201** on a wrapped mutation route. Revoking the inherited grant or expiring recency after the guard still produced 201. |
| PostgreSQL tests (6 new) | Run against a scratch backend copy containing the pre-correction resolver. 2 failed: the wrapped inherited route returned **201** without the base-method grant, at the guard and again after revocation under lock. The controller-level and recency scenarios passed, because class declarations were never lost. |
| Reviewer's archived probes | R1 (anonymous, named, colliding, three-level) and R2 (non-copying wrapper) reproduced exactly as reported. |

### 13.3 Correction

Only [access-policy.ts](../../../backend/src/identity/access-policy.ts) changed. The guard, `Authorization`, the session and Staff services, and the composition rules are unchanged.

1. **Declaration identity.** A class declaration is still recorded per class. A method declaration is now recorded per **declaring prototype and property key**, together with the function that received the metadata. Wrappers installed later cannot move or remove a declaration recorded this way.
2. **Route identity.** `resolvePolicy` finds the property key under which the controller's prototype chain exposes the handler, by function identity. A key shadowed by a nearer prototype is ignored, as are accessors. Function names are never read.
3. **Fail closed on ambiguity.** If no key exposes the handler, or more than one does (an alias), the route is rejected as invalid configuration. A non-function controller or handler is rejected.
4. **Declaration chain.** As before, class declarations come first, from base to controller. They are followed by every recorded method declaration for that key, from the outermost prototype to the nearest. Inherited methods, overrides, wrapped overrides and inherited wrapped overrides all contribute their declarations. The composition rules are unchanged.
5. **Raw-metadata protection preserved.**
   - Each recorded declaration must still be present, with the identical value, on the function that received it. Removal or replacement, even beneath a wrapper, is rejected.
   - Every function on the chain for that key, and every recorded holder, may carry policy metadata only if it is identical to a recorded declaration. This accepts copying wrappers and rejects raw writes onto a wrapper.
   - A second declaration of one kind on one method throws at decoration, including across a wrapper.
6. **Unsupported targets.** Declarations on static methods or fields throw at decoration.
7. **Startup and runtime equivalence.** `RoutePolicyValidator` and `AuthGuard` both call the same `resolvePolicy` with the class and the handler Nest routes to. Every case above is rejected at startup, and again with a generic 403 if startup validation is bypassed.

**Supported wrapper behavior.** A wrapping decorator may sit above or below `BrowserRoute`, `HealthRoute` or `RequirePermissions`. It may copy or discard function metadata, and several may be stacked. In every case the declared policy applies. A wrapper placed above `@Get` that discards Nest's route metadata removes the route, so Nest returns 404. It never produces a weaker policy.

### 13.4 Regression tests added

| File | Tests | Coverage |
|---|---:|---|
| [route-policy-identity.spec.ts](../../../backend/src/identity/route-policy-identity.spec.ts) (new) | 17 resolver | Plain, anonymous, named and colliding overrides; three-level chain with a wrapped intermediate; inherited methods without overrides; the five wrapper placements; unresolved and aliased handlers, including a subclass alias; static methods and fields; duplicate declarations across a wrapper; raw metadata beneath and onto a wrapper; removal beneath a wrapper; RR-03 limitation pinned |
| same | 13 HTTP | The real global guard with a mocked store, and the real startup validator. Learners, Staff without the grant, non-administrative Staff, stale Staff, stale Owner, granted Staff and Owner on seven inherited routes. Owner-only declared before and after a wrapper. Copying wrapper, multiple wrappers, and a method group under a session controller. |
| same | 4 guard-to-transaction | A wrapped inherited route calling `Authorization.mutate`. Learner refused before the service. Commit when authorized. Inherited group revoked after the guard gives 403; inherited recency expired after the guard gives 401. |
| same | 3 unsupported | An alias and raw metadata beneath a wrapper. Rejected by the startup validator with a route diagnostic, and fail closed for Owner and Staff at request time. |
| [authorization.int-spec.ts](../../../backend/test/authorization.int-spec.ts) | 6 PostgreSQL | A subclass with an anonymously wrapped override of the guarded fixture route. Controller, method or service grant revoked, or recency expired, after the guard; unchanged commits; base-method grant missing at the guard. |

**Existing test adjusted.** The 7×7 composition-matrix test in [authorization.spec.ts](../../../backend/src/identity/authorization.spec.ts) declared method policies on free-standing functions that were never controller methods. The resolver now correctly rejects those. The fixture now builds a real controller class with a real route method and declares through the production decorators. All 49 expected outcomes are unchanged. No other existing test was changed, skipped or weakened.

### 13.5 Verification

Run on 14 December 2026 with Node 22.23.5, the pinned runtime with SHA-256 checked, and a disposable PostgreSQL 18.7 container (tmpfs, loopback port, throwaway credentials). No dependency was installed or upgraded. No persistent database or account was touched.

| Check | Result |
|---|---|
| Backend lint (oxlint, type-aware) | Pass, 0 warnings |
| Prettier check, typecheck, production build, Prisma validate | Pass |
| Migration checksums (CI values) | Both OK |
| Backend unit and HTTP | **180/180** in 13 files: 143 previous plus 37 new |
| — authorization.spec.ts | 66/66 |
| — route-policy-identity.spec.ts | 37/37 |
| PostgreSQL integration, run twice: plain, and shuffled with seed 7331 | **163/163** each, 15 files: 157 previous plus 6 new |
| — authorization.int-spec.ts, including all existing concurrency tests | 27/27 |
| Reviewer's archived probes against the corrected code | 82 passed. R1 all variants keep `recentOwner` and the group. R1 over HTTP: learner 403, stale Staff 401. R2 resolves to `owner` without a copying wrapper and is accepted with one. |

No test failed or was skipped in the final runs. A freshly migrated database holds exactly the 16 legacy permission keys and has 0 rows in `role_permissions`, `user_permissions` and `user_roles`. None of the 17 proposed Photon keys appears in non-test source, SQL, Prisma or frontend files.

The change is confined to authorization policy resolution, tests and documentation. Every other Phase 3A source file is byte-identical to the reviewed version. Nothing under database/, frontend/, tests/ or infrastructure/ changed, so the previously verified frontend, E2E and Compose results were not repeated.

### 13.6 Remaining limitations

| Item | Status |
|---|---|
| RR-03 | **Unchanged, fails closed.** Each declaration must strictly strengthen the accumulated policy, and class declarations precede method declarations along the chain. A stronger subclass declaration can therefore make a redundant inherited method declaration invalid at startup. Pinned by a regression test and documented in the [specification](AUTHORIZATION_SPEC.md#access-policy-composition). |
| Raw metadata hidden beneath a non-copying wrapper, with no supported declaration on that method | Unreachable, so it is ignored. Raw policy metadata is unsupported, and the effective policy is still the declared one. |
| `AuthGuard` uses `handler.name` for rate-limit labels and the identity mail quota | Predates Phase 3A and is outside authorization. A wrapped identity handler would share a rate-limit bucket under the wrong label. Not changed here, since that would alter authentication behavior. Record for the identity owner. |
| Class decorators that return an unrelated replacement class | Declarations on the original class are not on the chain. Missing policy then fails closed. |

### 13.7 Deferred findings and implementation gates

These were **not** implemented in this remediation.

| Finding | Gate |
|---|---|
| AUTHZ-05: Staff permission replacement removes DENY; audit lacks effects | **Must be resolved before Phase 3B acceptance.** |
| AUTHZ-06: no role-wide synchronization protocol | **No role defaults or role-wide grant writer may be introduced until it is resolved.** |
| AUTHZ-08: no lock or statement budget, no retry and error mapping, pool saturation untested | **Must be resolved before the first production business API uses `Authorization.mutate`.** |
| RR-02: `Authorization.authorize` and `check` are public extension points | **Must be resolved before the first production business API uses `Authorization.mutate`.** |
| Outstanding authentication commit ec84286 | Separate decision. Untouched. |
| `pg` driver deprecation from `@prisma/adapter-pg` | No upgrade made. Pin or track before pg 9. |

### 13.8 Recommendation

**Ready for targeted independent acceptance verification of RR-01 and RR-04.** That covers this section, the new and adjusted tests, and the backend unit and integration suites. Phase 3A is **not** self-certified as accepted. Phase 3B remains unauthorized.

## 14. F-1 targeted remediation (controller identity across a Proxy)

**Date:** 14 December 2026 · **Branch:** feature/client-exam at c2ce98d, all work still uncommitted · **Status:** targeted correction complete. **Awaiting focused independent acceptance of F-1.** This section is not an acceptance. Sections 1 to 13 above are unchanged.

The targeted acceptance of section 13 confirmed that RR-01 and RR-04 are resolved, and that every suite passes. It failed on one P2 finding, F-1. The project owner kept F-1 as a Phase 3A blocker and approved recording controller declarations against stable prototype identity. Acceptance evidence is in `~/.studyverse-local/verification-evidence/2026-12-14-phase3a-targeted-acceptance/` on the review machine.

### 14.1 Root cause

Class declarations were recorded against the constructor that received them, and read back from each constructor on the static chain (`Object.getPrototypeOf(controller)`).

A class decorator may return a `Proxy` of the class. Nest then registers and routes the Proxy, which shares the class's `prototype` but none of its reflect-metadata. If the Proxy sits between `@Controller` and the policy decorators, the declarations live on the hidden class, which is on neither chain. The route silently took the weaker base-class policy.

The same reading let a rewired static chain stand in for the controller's real ancestry, for example a Proxy whose `getPrototypeOf` trap names another base class, or `Object.setPrototypeOf` on the constructor. The defect predates Phase 3A. This also corrects the claim in section 13.6 that replacement classes fail closed. That holds for unrelated replacement classes, but not for a transparent Proxy.

### 14.2 Reproduction before correction

The permanent regression tests were written first and run against the uncorrected resolver. Logs are kept outside the repository.

| Evidence | Result before correction |
|---|---|
| Acceptance reproduction (`PublishBase` at `session`; `@Controller @ProxyClass() @BrowserRoute("owner") @RequirePermissions(ALL question.publish)`), real guard and real startup validator, store mocked | The app started. **HTTP 200** for a learner, Staff without the grant, stale Staff, granted Staff and Owner. |
| New resolver, startup and request-time tests in route-policy-identity.spec.ts | 18 failed. |
| — resolver | Proxied controllers resolved to the base `session` with no group, where `owner` plus the group was declared. 31 of the 49 matrix combinations resolved differently with a Proxy: class policies were dropped, so invalid combinations were accepted and valid ones were rejected or weakened. Duplicates across a Proxy were accepted. A weaker subclass of a proxied base, and raw metadata on either side of a Proxy, were not rejected for the right reason. |
| — unsupported identities | A Proxy misreporting its base class, and a constructor rewired after declaration, resolved to the weaker `session`. |
| — HTTP | With the validator bypassed, a learner got **200** on a rewired controller and on a misreporting Proxy. |
| New HTTP suite in the same file | Could not start. The uncorrected validator rejected a subclass of a proxied base class, because the base's declarations were invisible. |
| New PostgreSQL tests in authorization.int-spec.ts | Could not start. A proxied controller with no base class lost its access policy entirely, and the validator refused it. This shape was a wrongful rejection rather than a bypass. The bypass requires a weaker declared base class, which the HTTP tests cover. |

### 14.3 Correction

Only [access-policy.ts](../../../backend/src/identity/access-policy.ts) changed. The guard, `Authorization`, the session and Staff services, composition rules and method resolution are unchanged.

1. **Stable class identity.** A class declaration is recorded against the class's `prototype` object, together with the object that received the metadata (the holder). Only class syntax is accepted. Its `prototype` is a non-writable, non-configurable data property, so the Proxy invariants force any Proxy of the class to report the same object. A declaration on a plain function, an arrow function or anything without such a prototype throws at decoration.
2. **Reading through the prototype.** Each class on the chain contributes the declarations recorded against its prototype, whichever object received them: the class, or a Proxy of it applied before or between the declarations, or stacked.
3. **Consistent controller identity.** The static chain (base classes to controller) and the prototype chain Nest routes are paired level by level. Each class must be class syntax whose prototype is the prototype at that level. A misreporting Proxy, a constructor rewired after declaration, a plain-function base class and a Proxy that cannot report its prototype are all rejected with the fixed diagnostic `Unsupported controller identity.` The resolver never falls back to either chain alone.
4. **Duplicate and raw-metadata protection preserved.** A second declaration of one kind on a class prototype throws at decoration, including across a Proxy. Each recorded holder must still own the identical metadata. The class at each level, and every holder, may carry policy metadata only if it is identical to a recorded declaration. Class and method declarations now share one checking routine.
5. **Startup and runtime equivalence.** `RoutePolicyValidator` and `AuthGuard` still call the same `resolvePolicy` with the metatype Nest registered and the handler on its prototype. Every case above is rejected at startup, and with a generic 403 at request time if startup validation is bypassed.

**Supported.** A transparent Proxy, meaning one with no traps or with traps that do not change identity, on a controller or base class, placed above, below or between the policy decorators, or applied more than once.

**Unsupported, fails closed.** Traps that misreport the base class. Constructors whose static prototype is changed after declaration. Base classes that are not class syntax.

### 14.4 Regression tests added

| File | Tests | Coverage |
|---|---:|---|
| [route-policy-identity.spec.ts](../../../backend/src/identity/route-policy-identity.spec.ts) | 11 resolver | Proxy after, before and between the declarations, and stacked. Owner-only, group-only and recent proxied controllers. Inheritance from a proxied base: plain subclass, strengthening subclass and proxied subclass accumulating groups. RR-01 wrapped override in a proxied controller. Parity of all 49 matrix combinations with and without a Proxy. Duplicate declarations across a Proxy. Weaker and public subclasses of a proxied base. Raw metadata on the Proxy, beneath it, added later, and deleted from the hidden class. |
| same | 4 unsupported identity | A Proxy misreporting its base class. A rewired constructor. A Proxy that cannot report its prototype. Plain-function declarations and base classes. Each is checked against the fixed diagnostic. |
| same | 14 HTTP, 4 of them guard-to-transaction | Through the real guard and real startup validator, store mocked. Five Owner-plus-group routes, covering the acceptance reproduction, the Proxy before, between and stacked, and a proxied base. Each route is tested with a learner, a learner holding the grant, Staff, granted Staff, non-administrative Owner and Owner. Also: Owner-only, group-only, recency with group, accumulated groups, and RR-01 inside a proxied controller. The guard-to-transaction binding of a proxied mutation route: learner refused before the service, commit when authorized, a group DENY after the guard gives 403, and recency expired after the guard gives 401. |
| same | 4 unsupported over HTTP | Rewired and misreporting controllers. Each is rejected by the startup validator with a route diagnostic, and fails closed at request time for a learner, granted Staff and Owner. |
| [authorization.int-spec.ts](../../../backend/test/authorization.int-spec.ts) | 6 PostgreSQL | A proxied controller with class recency and a class group beneath the Proxy, plus a method group, calling `Authorization.mutate`. Controller, method or service grant denied, or recency expired, after the guard. The unchanged case commits. Without the controller grant the guard refuses and nothing is written. |

**Existing test adjusted.** The PostgreSQL fixture's `GuardedAction.write` body moved into a shared helper, `guardedWrite`, so the proxied fixture runs the identical service call. Its behavior and every existing assertion are unchanged. No existing test was changed, skipped or weakened.

### 14.5 Verification

Run on 14 December 2026 with Node 22.23.5, the pinned runtime with SHA-256 checked, and a disposable PostgreSQL 18.7 container (tmpfs, loopback port, throwaway credentials). No dependency was installed or upgraded. No persistent database or account was touched.

| Check | Result |
|---|---|
| Acceptance reproduction after correction, same probe | Learner 403, Staff without the grant 403, stale Staff 403, granted Staff 403, Owner 200. The app starts with the real validator. |
| Backend lint (oxlint, type-aware) | Pass, 0 warnings |
| Prettier check, typecheck, production build, Prisma validate | Pass |
| Backend unit and HTTP | **213/213** in 13 files: 180 previous plus 33 new |
| — route-policy-identity.spec.ts | 70/70 |
| — authorization.spec.ts | 66/66, unchanged |
| PostgreSQL integration, run twice: plain, and shuffled with seed 8821 | **169/169** each, 15 files: 163 previous plus 6 new |
| — authorization.int-spec.ts, including all lock and concurrency tests | 33/33 |
| Migration checksums against the CI list, and applied checksums in `_prisma_migrations` | Both match: `9a1419eb…0f1b` (init) and `d0672d17…59b0` (auth_identity). Nothing under database/ changed. |
| Freshly migrated disposable database | Exactly the 16 legacy permission keys. None of the 17 proposed Photon keys. 0 rows in `role_permissions`, `user_permissions`, `user_roles` and `invitation_permissions`. |
| Photon key scan of non-test source, SQL, Prisma, frontend and the build output | No match. The keys appear only in the two authorization spec files. |

Nothing under database/, frontend/, tests/ or infrastructure/ changed. The previously verified frontend, E2E and Compose results were therefore not repeated.

### 14.6 Remaining limitations

| Item | Status |
|---|---|
| F-2 (P3, from the acceptance report) | **Unchanged and documented as unsupported.** A route function wrapped by a non-copying wrapper, with `@Get` above it, can be copied manually onto another controller as a mixin, moved to another key, or exposed under a new key after being shadowed. It then carries none of its declarations and takes the destination's class policy. This requires direct prototype manipulation after decoration, and it is outside F-1's scope. Define routes as class methods, and use inheritance rather than copying functions between prototypes. |
| F-3 (P3) | **Unchanged, fails closed.** Nest routes `instance[methodName]`, but the validator and guard read the prototype. A handler rebound in the constructor passes startup and is then refused for everyone. So the statement in section 13.3(7) that both resolve "the handler Nest routes to" holds for prototype methods only. Do not bind route handlers in constructors. |
| F-4 (informational) | **Unchanged.** RR-03. |
| Section 13.6, "Class decorators that return an unrelated replacement class" | Still fails closed for unrelated replacements. Transparent Proxies are now supported (14.3). |

The section 13.7 gates are unchanged: AUTHZ-05, AUTHZ-06, AUTHZ-08, RR-02, ec84286 and the `pg` deprecation.

### 14.7 Recommendation

**Ready for focused independent acceptance of F-1.** That means replaying the original reproduction, verifying the correction and its tests, and confirming the previous acceptance guarantees. Phase 3A is **not** self-certified as accepted.

### 14.8 Status update (14 December 2026)

The section 14 status and recommendation above are kept as written. Afterwards, the project owner directed that the focused independent acceptance of F-1 not proceed, and that work continue with Phase 3B on the strength of the regression tests. The read-only reviewer was stopped before reaching a verdict. F-1 therefore has test evidence but no independent verdict. The section 13.7 gates AUTHZ-05, AUTHZ-08 and RR-02 are resolved in the [Phase 3B report](AUTHORIZATION_PHASE_3B_REPORT.md). AUTHZ-06, ec84286 and the `pg` deprecation remain open.
