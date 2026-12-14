# Photon Exam Phase 3A: independent security re-review

> **Provenance.** This is the complete independent re-review report, delivered by Claude Code on 14 December 2026 in a read-only review session on feature/client-exam at c2ce98d. The text below is that report, unedited. Two mechanical changes were made: relative link targets gained a `../../../` prefix so they resolve from this directory, and the reviewer's one-line audience note was dropped. Line numbers in code references describe the working tree **at review time, before the RR-01/RR-04 remediation**. The archived evidence index, logs and probe source are in `~/.studyverse-local/verification-evidence/2026-12-14-phase3a-independent-rereview/` on the review machine. That archive holds only an evidence index, not the report text; this file is the authoritative copy. The later remediation is recorded in the [remediation report](AUTHORIZATION_REMEDIATION_REPORT.md#13-final-targeted-remediation-rr-01-and-rr-04).

## 1. Executive summary

| Decision | Result |
|---|---|
| **Phase 3A acceptance** | **NO-GO until one targeted correction (RR-01) is made.** After that, no full re-review is needed. |
| **Phase 3B** | **NO-GO** |
| AUTHZ-01, AUTHZ-02 | Resolved, for both controller/method composition and conflicting declarations |
| New defect | RR-01 (P2): inherited route policy is silently lost; reproduced as HTTP 200 |
| Independent verification | 1,023 executed: 1,023 passed, 0 failed, 0 skipped. Every suite in the implementation report, plus the Compose checks it skipped. |
| Migrations and production permissions | Unchanged |

The two original blockers are fixed. Codex and Claude Code built a sound declaration registry and composition model:
- Raw metadata writes are rejected in both decorator orders.
- Shared requirement objects are frozen copies.
- Malformed configuration fails closed before the Owner branch.
- Transactional authorization reuses the guard's binding.

One part of the inheritance fix (gap G2 in the remediation report) is incomplete. If a subclass overrides a route method and that override carries a wrapping decorator, the base method's access policy and permission group are dropped. A **non-administrative learner session got HTTP 200** on a route that required recent authentication plus `question.publish`, and startup validation accepted it.

## 2. Repository and branch verification

- **Branch:** `feature/client-exam`.
- **HEAD:** c2ce98d, identical to `origin/develop` (merge base c2ce98d). All Phase 3A work is uncommitted.
- **Changed tracked files:** [auth.guard.ts](../../../backend/src/identity/auth.guard.ts), [identity.module.ts](../../../backend/src/identity/identity.module.ts), [session.service.ts](../../../backend/src/identity/session.service.ts), [staff.service.ts](../../../backend/src/identity/staff.service.ts) and two architecture docs.
- **Untracked source and tests:** [access-policy.ts](../../../backend/src/identity/access-policy.ts), [authorization.ts](../../../backend/src/identity/authorization.ts), [authorization.spec.ts](../../../backend/src/identity/authorization.spec.ts) and [authorization.int-spec.ts](../../../backend/test/authorization.int-spec.ts). All four were reviewed in full.
- **Unchanged:** nothing under database/, frontend/, tests/ or infrastructure/ differs from develop. The working tree was identical (23 entries) before and after this review.
- **Original review:** recovered from the Codex session log (rollout `…09-33-13…ae6a…`, line 1729). It lists 8 findings; AUTHZ-01 and AUTHZ-02 were the blockers.
- **Project instructions:** AGENTS.md was read. There is no CLAUDE.md or backend AGENTS.md.

## 3. Original findings: resolution matrix

| ID | Original severity | Status | Evidence |
|---|---|---|---|
| **AUTHZ-01** Method metadata weakens controller policy | P1 | **RESOLVED** | `resolvePolicy` composes declarations and never overrides ([access-policy.ts:155-200](../../../backend/src/identity/access-policy.ts#L155-L200)). `compose` rejects any declaration that doesn't strictly strengthen the accumulated policy. Permission groups are kept as independent conjuncts. See detail below. |
| **AUTHZ-02** Conflicting declarations overwrite each other | P2 | **RESOLVED** | One declaration path throws on a second declaration in either order ([access-policy.ts:41-57](../../../backend/src/identity/access-policy.ts#L41-L57)). `browserAccess` rejects unsupported values. Runtime raw values such as `"learner"` or `{policy}` return a generic 403. Missing policy is rejected before the health shortcut ([auth.guard.ts:39-40](../../../backend/src/identity/auth.guard.ts#L39-L40)). See detail below. |
| AUTHZ-03 Guard and transaction policies diverge | P2 | **RESOLVED**, with residual RR-02 (P3) | `mutate` reuses the guard's bound policy and groups and can only strengthen them ([authorization.ts:78-99](../../../backend/src/identity/authorization.ts#L78-L99)). Integration tests remove the controller, method or service grant, expire recency, or replace grants after the guard; each blocks the write. |
| AUTHZ-04 Owner operations' session synchronization | P2 | **RESOLVED** | Every locked lookup now also locks the session row. Owner Staff administration locks Owner user, then Staff user, then Owner session ([session.service.ts:64-77](../../../backend/src/identity/session.service.ts#L64-L77)). Rotation tests run in both orders. |
| AUTHZ-05 Replacement removes DENY | P2 | **UNRESOLVED.** Doesn't block 3A; **blocks 3B** | Escalation reproduced through the real API (section 7). |
| AUTHZ-06 No role-wide synchronization | P2 | **UNRESOLVED.** Gated; no role-wide writer exists | Section 7. |
| AUTHZ-07 Concurrency coverage gaps | P3 | **RESOLVED** | Section 6. |
| AUTHZ-08 Contention and failure handling | P3, **raised to P2** | **UNRESOLVED** | Pool starvation reproduced (section 7). |

**AUTHZ-01 detail:**
- My 38 metadata probes and the repository's 66 unit/HTTP authorization tests confirm the 7×7 composition matrix.
- Owner-only and recent requirements survive composition. `owner` plus `recent` becomes `recentOwner`. A stale Owner gets 401 and a non-administrative Owner session gets 403.
- Mixed groups keep their logic: ALL(A,B) on the controller with ANY(C,D) on the method is evaluated as a conjunction, never flattened.

**AUTHZ-02 detail:**
- Covered both orders on methods and controllers: session with owner, public with owner, and health with browser.
- Startup validation and per-request checks call the same `resolvePolicy`, so they give the same result.

## 4. Additional metadata security assessment

### RR-01 (new, P2, blocks 3A acceptance): subclass overrides can drop inherited policy

[access-policy.ts:176](../../../backend/src/identity/access-policy.ts#L176) finds overridden base methods by `handler.name`, not by the method's property key. Any method decorator that wraps the implementation gives the override a different name or no name: tracing, retry, transactional and similar decorators all do this.

| Probe (my own tests, outside the repository) | Result |
|---|---|
| Base `@BrowserRoute("session")`, base method `recent` plus ALL(`question.publish`), plain override | Correct: learner 403, stale Staff 401 |
| Same base, override carries an anonymous wrapping decorator | **Learner (non-administrative) gets 200. Stale Staff without the grant gets 200.** |
| Wrapper named `traced`, and the base also has a method `traced` | Takes the wrong method's declaration: a `recentOwner` route resolves to `session` |
| Three-level chain with a wrapped override in the middle | The `recent` requirement and the group are lost |
| `RoutePolicyValidator` at startup | Accepts every case above |

The remediation report's claim that "A subclass must not silently weaken an inherited policy" therefore doesn't hold. Today it is latent: no production controller uses inheritance or wrapping decorators. Its preconditions are narrower than AUTHZ-01's. But it fails open, it passes startup validation, and it sits in the foundation's documented invariant.

**Fix:** find the handler's property key by identity on the controller's prototype chain, and fail closed if it can't be found. Add regression tests for the four cases above, an HTTP test with a learner session, and the startup validator.

### Raw metadata: verified, fails closed

These cases were all rejected:
- `SetMetadata` above a decorator.
- A replacement object with equal content: the check is by identity.
- `deleteMetadata` after declaration, on a method and on a base class.
- Raw-only metadata.
- Raw metadata on a base class.

A raw write placed below a decorator throws when the class is decorated. A raw write of an identical value is accepted, which is harmless. Metadata keyed by prototype and method name is ignored by both Nest and the resolver.

### RR-03 (P3, fails closed): some valid strengthening chains are rejected

The class chain is processed before base methods. So a base class `owner` with base method `recent` resolves to `recentOwner`, but adding a subclass declaring `recent` makes the inherited route **fail at startup**. This is an availability and usability issue, not a security one. Document it, or allow redundant declarations.

### RR-04 (P3, existed before Phase 3A): wrapper placement on a single method

On a single method, a wrapper that doesn't copy metadata, placed between `@Get` and `@BrowserRoute("owner")`, loses the method's declaration, so the route falls back to the controller's `session`. A wrapper that copies metadata is correctly rejected. Nest's own `Reflector` behaves the same way. Recommend a convention: access decorators go above any wrapping decorator.

### Mutable requirements: verified

These all left the enforced requirement unchanged:
- Changing the shared object or its `keys` array after decoration.
- `keys` defined as a getter whose value changes.
- `keys` as a Proxy array.
- Mutating the groups returned by `resolvePolicy`.

The stored wrapper, the requirement and its keys are all frozen ([access-policy.ts:80-94](../../../backend/src/identity/access-policy.ts#L80-L94)). Keys are strings, so a shallow copy of the array is sufficient. Any extra property fails validation.

### Runtime validation: verified

All 15 malformed group shapes were rejected:
- wrong-case or unknown mode
- empty or duplicate keys
- uppercase keys, keys over 120 characters, empty or non-string keys
- non-array keys, sparse arrays
- extra string or symbol properties
- null

`combineSessions` rejects non-session values. Public or health access combined with a group anywhere in the chain is rejected, as is a missing policy. Unregistered keys are checked against the database before the Owner branch ([authorization.ts:59-61](../../../backend/src/identity/authorization.ts#L59-L61)).

## 5. Guard-to-transaction security assessment

Through the guard, a service cannot weaken a route. `mutate` takes no policy from the client. It appends the service group to the route's groups, and `combineSessions` can only strengthen the session policy. Under lock it re-reads the session, the account, roles, overrides and recency. A second `authorize` call on a guarded request returns 403 (confirmed over HTTP), and a different session or actor is refused.

### RR-02 (P3): unsafe API design, not a vulnerability

Confirmed by HTTP probes:
- A service on a **public** route can call `authorize(req, "session", [])` with requirements of its own choosing, then `mutate`. Staff with the grant got 201.
- A hand-built request object outside HTTP can do the same. The integration fixture does exactly this.
- `check()` trusts a principal supplied by the caller: a forged one returned `{owner: true}`.

The protections still hold:
- `mutate` still requires an administrative session and the service group under lock: a learner gets 403, Staff without the grant gets 403.
- The guard's origin and header checks still run on public mutations: a request missing them gets 403.

No client-controlled input reaches these methods, so this is an extension point a careless service author could misuse, not an exploitable vulnerability.

**Recommendation, before the first business module:**
- `authorize(context)` should resolve the policy itself and refuse public and health routes.
- Or reach the binding only through a module-private capability.
- Make `check` private, or have it accept only a principal it loaded itself.

## 6. Concurrency and synchronization assessment

**Verified:**
- **Concurrent replacement:** exactly one success at revision 1, one 409, and one audit row with correct before/after keys. The effective permissions were confirmed through a fresh session.
- **Before and after a protected mutation:** suspension and revocation, both orders.
- **Other cases:** session-only rotation, the Owner session held through a grant write, Owner rotation during a target wait, callback rollback, stale revisions, and an unrelated actor making progress.

**How the tests synchronize:** they wait on `pg_blocking_pids()`, polling every 10 ms for up to 2 s; there are no sleeps.

**Caveat:** both replacements serialize first on the Owner's user row, because there is only one Owner. The 409 comes correctly from the revision check made under lock.

**Lock order, by inspection only (not a proof that deadlocks can't happen):**
- No current path takes a user lock after a session-row lock.
- The mail drain takes an outbox row, then the user; no path takes them the other way round.
- One edge: `target()` locks the target before checking that it isn't an Owner ([staff.service.ts:226-237](../../../backend/src/identity/staff.service.ts#L226-L237)). Two Owners administering each other at the same moment would deadlock; PostgreSQL would abort one, which would surface as a 500. Current flows can't create a second Owner. Informational only.

**Lock duration:** locks are held for the whole `work` callback (see AUTHZ-08). Future `work` must use only `tx`. A nested call on the pool needs a second connection and can starve itself.

## 7. Remaining technical debt

### AUTHZ-05 (P2): blocks Phase 3B acceptance

Reproduced through the real `Staff.grants` API on the disposable database:

| Step | Effective permissions |
|---|---|
| Before: role grants X, explicit DENY X, explicit ALLOW Y | `[Y]` |
| Owner replaces the list with `[Y]` | `[X, Y]`: **X restored** |

The audit records `before: [X, Y], after: [Y]`. That reads as X being *removed*, when the change actually *granted* X. Today the risk is latent: a fresh database has 0 `role_permissions` rows and no code writes DENY. Phase 3B's assignments and Staff permission UI make it live.

Required: effect-aware replacement (preserve DENY unless explicitly removed), keys plus effects in the audit, and the original review's four regression tests.

### AUTHZ-06 (P2)

No role-wide writer exists, so there's no exposure now. **Phase 3B must ship with no role defaults** (empty assignments, as the spec says) unless the synchronization protocol is built first.

### AUTHZ-08 (P2, raised from P3)

Probe setup: pool max 2, a user row lock held externally for about 7 s, two queued `mutate` calls.

Results:
- Both pool connections were consumed, and **an unrelated `SELECT 1` failed** after the connect timeout.
- Prisma's 5 s interactive-transaction timeout did **not** cancel the blocked statements. PostgreSQL kept both waiting until the lock was released, then they failed with P2028.
- `lock_timeout`, `statement_timeout` and `idle_in_transaction_session_timeout` are all 0.
- No Prisma error is mapped to an HTTP status, so lock timeouts, deadlocks and pool exhaustion all become generic 500s.

Not a 3A blocker, since nothing calls `mutate` yet. Required before the first production consumer:
- `SET LOCAL lock_timeout` and a statement budget inside `mutate`
- explicit Prisma transaction options
- mapping of P2028 and SQLSTATEs 40P01/55P03 to retryable 409/503 responses
- a pool-saturation test

### Commit ec84286

Not merged into develop; a separate decision. Nothing in Phase 3A depends on it.

### pg deprecation (P3, predates Phase 3A)

Traced to Prisma's `@prisma/adapter-pg` `PgTransaction.queryRaw` issuing overlapping queries on one client. It is emitted once per worker by `identity.int-spec.ts` (unchanged from develop) and `authorization.int-spec.ts`. Not application code. Pin `pg` below 9, or track the Prisma adapter fix, before upgrading.

### Earlier sleep-related failures

These were environmental:
- I checked for system sleep with `pmset`. Every run in this review had normal durations (integration 6.8 to 7.8 s), and the Docker VM clock was within about 50 ms of the host.
- The earlier post-wake identity-mail failures fit clock skew. The mail drain compares `available_at` against the database's `now()` ([mail.service.ts:74](../../../backend/src/identity/mail.service.ts#L74)), while lease and retry times come from the application's clock.

That design sensitivity to skew is P3 and predates Phase 3A. The rest is test robustness: the authorization suite shares one Owner session with a 10-minute recency window.

## 8. Independent verification results

Setup: pinned Node 22.23.5 (SHA-256 checked against nodejs.org SHASUMS256), disposable PostgreSQL 18.7 on tmpfs bound to loopback, and Mailpit 1.27.8. No dependencies were installed.

| Suite | Result |
|---|---|
| Backend lint, format, typecheck, Prisma validate, build | Pass |
| Backend unit and HTTP | **143/143** |
| PostgreSQL integration | **157/157 ×3**: plain, with deprecation tracing, shuffled (seed 4099) |
| Frontend lint and typecheck | Pass |
| Frontend unit | **490/490** |
| Chromium E2E against a fresh production build | **231/231** |
| Integrated identity E2E (API, PostgreSQL, SMTP, Chromium) | **2/2** |
| Isolated Compose stack (`verify-compose.sh`): routing, identity (3/3), restart persistence, graceful shutdown | **Pass** |
| `verify-migration-failure.sh` | **Pass** |
| My own probes: metadata, HTTP, PostgreSQL | 47; findings above |

The repository suites executed 1,023 tests with no failures or skips. Not run: Firefox and WebKit, which are outside the PR target.

Cleanup: only containers, volumes and images I created were removed. `studyverse-local_postgres-data` and the `studyverse-local-*` images are untouched.

## 9. Migrations and production permissions

- Migration SHA-256 values match CI: `9a1419eb…0f1b` for init and `d0672d17…59b0` for auth_identity. There are no changes under database/.
- A freshly migrated database holds exactly the 16 legacy keys, has 0 `role_permissions` rows, and records 2 applied migrations.
- None of the 17 Photon keys appears in non-test backend source, SQL, Prisma or frontend code.
- The legacy `tests` permission grants nothing: covered by the HTTP test and by the catalogue spec.

## 10. Recommended permission catalogue

The 17 keys:
- **Taxonomy and blueprints:** `taxonomy.manage`, `blueprint.manage`
- **Question bank:** `question.read`, `question.answers.read`, `question.write`, `question.import`, `question.review`, `question.publish`
- **Papers and documents:** `paper.read`, `paper.generate`, `expert.manage`, `document.generate`, `document.answers`
- **Sittings and results:** `exam.publish`, `exam.archive`, `result.read`, `result.release`

The design is sound:
- Browsing (`question.read`) is separate from answer access (`question.answers.read`).
- Generating documents (`document.generate`) is separate from answer-bearing documents (`document.answers`).
- Reviewing can't export answer keys.
- Action conjunctions map directly onto ALL groups. Resource and scope checks stay in `mutate` work.

It is **ready as a design**. Provisioning should wait until:
1. AUTHZ-05 is fixed.
2. Keys are seeded with empty assignments and no role defaults.
3. Answer-bearing actions (`question.answers.read`, `document.answers`) and grant changes require `recent`.

## 11. Required corrections

1. **RR-01 (blocks 3A):** resolve overrides by property key, fail closed if the key isn't found, and add the regression tests listed above.
2. **Before Phase 3B acceptance:** AUTHZ-05 effect-aware replacement and audit; no role defaults (AUTHZ-06).
3. **Before the first production `mutate` consumer:** AUTHZ-08 timeouts, error mapping and saturation test; RR-02 restrict `authorize` and `check`.
4. **P3 follow-ups:** document RR-03 and the RR-04 decorator convention; track the pg deprecation; give the authorization test suite a fresh Owner session per test.

## 12. Phase 3A acceptance: **NO-GO (conditional)**

The original blockers are resolved, but RR-01 is a reproduced fail-open in the inheritance invariant the remediation claims to close. Once it is fixed with regression tests and the backend unit and integration suites are rerun, I recommend **GO** without another full re-review.

## 13. Phase 3B: **NO-GO**

Phase 3B needs RR-01 fixed and AUTHZ-05 corrected before Staff permission assignment or the UI ships. It also needs either an explicit commitment to no role defaults or an AUTHZ-06 protocol, and separate explicit authorization from you.

No source, tests, schemas, migrations, persistent databases or accounts were modified, and nothing was committed. Evidence and probe source are archived outside the repository in `~/.studyverse-local/verification-evidence/2026-12-14-phase3a-independent-rereview/`. I also updated the project memory note with this verdict.

If you want to share this with the implementer, I can publish it as a private page.
