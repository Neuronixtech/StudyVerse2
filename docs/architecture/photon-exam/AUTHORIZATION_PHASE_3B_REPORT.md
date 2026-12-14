# Photon Exam authorization: Phase 3B report

Phase 3B hardens the authorization foundation and adds the Photon Exam Staff permissions. It completes AUTHZ-05, RR-02 and AUTHZ-08. It also registers the 17 approved permission keys and connects Staff permission management to the server catalogue. All changes are uncommitted on `feature/client-exam`. No persistent database was migrated and nothing was deployed.

**Recommendation: GO for Phase 4 (academic taxonomy), subject to the release gates in [section 10](#10-limitations-latent-defects-and-release-gates).**

## 1. Phase 3A status

F-1 was found by the focused acceptance check before Phase 3B: a class decorator that returned a `Proxy` dropped the controller's class policy. It is corrected and recorded in [remediation report section 14](AUTHORIZATION_REMEDIATION_REPORT.md#14-f-1-targeted-remediation-controller-identity-across-a-proxy). Class declarations are now keyed by the class `prototype`. The static class chain and the prototype chain must agree level by level, or the controller is rejected at startup and at request time.

The permanent regression tests reproduced the bypass before the fix (every principal received 200) and pass after it (only the Owner receives 200). The project owner waived the further independent acceptance review on 2026-12-14 and directed work to continue with Phase 3B. F-1 therefore has focused test evidence but no independent reviewer verdict.

## 2. AUTHZ-05: effect-aware Staff permission replacement

[`StaffService.grants`](../../../backend/src/identity/staff.service.ts#L278) now replaces **ALLOW** overrides only:

1. Lock the actor, then the target Staff user, then the actor's session row. Re-read the actor's authority under the lock.
2. Compare the expected permission revision. A stale value returns 409 `permission_revision_conflict`.
3. Validate every requested key against the catalogue. An unknown key returns 400 `unknown_permission`.
4. Load the target's overrides. A requested key that carries an explicit DENY returns 409 `permission_denied_override`, which lists the keys. Nothing is changed.
5. Delete the ALLOW rows and insert the requested ALLOW rows. DENY rows are never touched.
6. Increment the permission revision, revoke the target's sessions and write the audit row in the same transaction.

The audit metadata is now `{ version: 2, before, after, added, removed, denied, revision }`. `before` and `after` remain lists of ALLOW keys, so readers of historical rows (with no `version`) still interpret those two fields the same way. `denied` records the DENY overrides that were preserved.

Invitation acceptance uses `createMany({ skipDuplicates: true })`, so an invited key that the account already denies keeps its DENY. No DENY management workflow was added.

The Staff list now returns `effectivePermissions`: role grants plus ALLOW overrides, minus DENY overrides. It is computed by the same [`effectiveGrants`](../../../backend/src/identity/session.service.ts) function the session uses. The new Owner-only `GET /api/v1/admin/staff/permissions` returns `{ maxPermissionKeys, permissions: [{ key, description }] }`.

**Request limit.** [`MAX_PERMISSION_KEYS = 128`](../../../backend/src/identity/staff-permissions.ts#L8) applies to invitations and replacement through `@ArrayMaxSize`. The frontend reads it from the catalogue. Boundary tests separate the two failure modes:

| Keys | Result |
|---|---|
| 32 and 33 | 200 (33 is all registered keys) |
| 128 unregistered | 400 `unknown_permission` (size accepted, catalogue rejected) |
| 129 | 400 `validation_failed`, field error "permissionKeys must contain no more than 128 elements" |

Duplicate keys are still rejected.

## 3. RR-02: authenticated context only from the guard

[`Authorization`](../../../backend/src/identity/authorization.ts) no longer accepts a caller-supplied principal or policy.

- `authorize(context)` (line 42) resolves the route policy itself through `resolvePolicy`. It accepts only HTTP contexts and session-based policies. Public and health routes, RPC or synthetic contexts, and a second binding of the same request are refused. The guard is its only caller.
- `check(req, requirement)` (line 62) is a read-only decision. It reloads the principal and requires the current session and user to match the guard's binding, then evaluates the route groups and the requirement. A cookie switched after the guard is rejected.
- `mutate` keeps its contract and now runs inside a bounded transaction.

Three integration tests show that a public route cannot create an authenticated context and that non-HTTP contexts are refused. Every earlier Phase 3A guarantee test still passes.

## 4. AUTHZ-08: bounded transactions

[`boundedTransaction`](../../../backend/src/database/bounded-transaction.ts#L73) wraps every Staff management transaction and `Authorization.mutate`. It sets PostgreSQL limits with `set_config(..., true)`, so they end with the transaction and never reach the pooled connection.

| Limit | Variable | Default | Proposed starting value |
|---|---|---|---|
| Connection acquisition | `AUTHZ_TX_MAX_WAIT_MS` | 3000 ms | 3 s |
| Interactive transaction | `AUTHZ_TX_TIMEOUT_MS` | 10000 ms | 10 s |
| Lock wait | `AUTHZ_LOCK_TIMEOUT_MS` | 2000 ms | 2 s |
| Statement | `AUTHZ_STATEMENT_TIMEOUT_MS` | 5000 ms | 5 s |
| Idle in transaction | `AUTHZ_IDLE_TIMEOUT_MS` | 5000 ms | 5 s |

The starting values are adopted unchanged. Keep the acquisition wait below `DATABASE_CONNECT_TIMEOUT_MS` (default 5000 ms), so a saturated pool fails on the transaction's budget first.

Transient failures are mapped to 503 with code `database_busy`, `Retry-After: 2` and the fixed message "The service is busy. Nothing was changed. Try again shortly.":

- lock or statement timeout (SQLSTATE 55P03 or 57014)
- deadlock or serialization failure (40P01 or 40001)
- idle-session termination or an administrator shutdown
- transaction timeout or acquisition timeout (Prisma P2028)
- pool exhaustion, or an unreachable database (P1001)

The exception filter also maps raw transient errors raised outside a bounded transaction. Other 5xx messages stay hidden.

**No automatic retries.** A transaction callback may contain caller-supplied work, and repeating it has not been shown to be safe. The client may retry after the advertised delay. The lock order is: actor user, then target Staff user, then session rows.

**Measured on disposable PostgreSQL 18.7 with deliberately small limits.** These are mechanism checks, not production capacity figures.

| Scenario | Result |
|---|---|
| Limits after commit | All 4 pooled connections show `lock_timeout = 0` |
| Replacement or suspension blocked by a held user lock | 503 with `Retry-After: 2` in under 1.5 s. Nothing changed. Replacement succeeds once the lock is released. |
| Statement timeout | Rolled back |
| Total transaction time exceeded | Rolled back |
| Idle in transaction | Rolled back, then the pool recovers |
| Pool saturated | `TransientDatabaseException` in under 1 s, HTTP 503, then recovery |
| Unreachable database | Classified as transient |
| After the suite | No connection left idle in a transaction |

## 5. Permission catalogue and migration

[`20261214000000_photon_exam_permissions`](../../../database/prisma/migrations/20261214000000_photon_exam_permissions/migration.sql) registers the 17 approved keys with descriptions. Two descriptions begin "Restricted:": `question.answers.read` and `document.answers`. The migration writes **no** role, user or invitation assignments.

The migration is one `DO` statement, so PostgreSQL applies it atomically. An existing key with the same description is accepted. An existing key with a different description stops the migration with "Existing permission definitions differ from the approved catalogue: <keys>", and nothing is inserted. The migration needs no TEMP privilege.

sha256 `d7472c1381c4cd06c107b284ce61efa574c579a6fe4cf53663c60d298e1a2034`. The two earlier migration files are unchanged (checksums verified). The checksum list in CI, `verify-compose.sh`, and the migration and audit schema tests now include the new migration.

Rehearsals ran on a disposable tmpfs PostgreSQL 18.7 container with the production role split:

| Rehearsal | Result |
|---|---|
| Fresh initialization | 3 migrations applied, recorded checksums match. 33 keys (16 legacy, 17 Photon). 0 assignments of any kind. |
| Upgrade from the seeded previous baseline | Pre-existing users, roles, role grants, ALLOW and DENY overrides, a `tests` holder, a pending invitation and a historical audit row are hash-identical before and after. 17 keys added, 0 Photon assignments. A second deploy reports no pending migrations. |
| Conflicting definition | Prisma reports P3018 / P0001 with the mismatch message. The manually inserted key is the only extra row; none of the catalogue is inserted. |
| Recovery | Correct the definition, run `prisma migrate resolve --rolled-back 20261214000000_photon_exam_permissions`, deploy again. Result: 33 keys, 0 assignments, "Database schema is up to date". |
| Identical pre-existing definition | Accepted, 33 keys. |

## 6. Action-level permission matrix

Required Staff grants are conjunctions, from the [catalogue table](AUTHORIZATION_SPEC.md#staff-permission-catalogue). No examination business endpoint exists yet. This matrix is the declaration each future route must carry.

| Action | Route policy | Staff grants (ALL) | Owner |
|---|---|---|---|
| Change category, syllabus or topic pool | session | taxonomy.manage | Yes |
| Browse questions and safe previews | session | question.read | Yes |
| Read private key, solution or source asset | **recent** | question.read + question.answers.read | Yes, recent |
| Author or edit prompt-only draft | session | question.read + question.write | Yes |
| Author or edit keys and solutions | **recent** | question.read + question.write + question.answers.read | Yes, recent |
| Start import, read sanitized status | session | question.import | Yes |
| Inspect originals or extracted candidates | **recent** | question.import + question.read + question.answers.read | Yes, recent |
| Approve or reject academic content | **recent** | question.read + question.answers.read + question.review | Yes, recent |
| Publish approved revision | session | question.read + question.publish | Yes |
| Manage pattern and blueprint versions | session | blueprint.manage | Yes |
| Browse saved papers | session | paper.read | Yes |
| Create, generate, edit, duplicate or freeze | session | paper.read + paper.generate + question.read | Yes |
| Endorse or withdraw Expert material | recent | paper.read + expert.manage | Yes, recent |
| Generate question-only document | session | paper.read + document.generate | Yes |
| Generate answer-bearing document | **recent** | paper.read + document.generate + document.answers | Yes, recent |
| Schedule or publish official sitting | recent | paper.read + exam.publish | Yes, recent |
| View learner result summaries | session | result.read | Yes |
| Change score or solution visibility | recent | paper.read + result.release | Yes, recent |
| Archive paper or closed sitting | recent | paper.read + exam.archive | Yes, recent |
| Manage Staff permissions and invitations | recentOwner | none (Owner only) | Yes |

- **recent** means authentication within ten minutes. Every action that exposes answer keys, solutions or answer-bearing files requires it.
- Publication, release, endorsement and archive also require it because they are hard to reverse.
- The Owner satisfies registered action grants through the Owner policy and still meets the same recency rule.
- The legacy `tests` key confers no Photon permission.
- Resource checks (scope, revision, review state, embargo) are additional to the grants and belong to each Phase 4+ module.

## 7. Staff management

**Backend.**
- The catalogue endpoint returns the server catalogue.
- The Staff list returns `effectivePermissions`.
- Problem responses carry a stable `code`.
- The OpenAPI document is regenerated.

**Frontend** ([staff-management.tsx](../../../frontend/src/features/auth/staff-management.tsx) and [staff-permissions.ts](../../../frontend/src/lib/staff-permissions.ts)), integrated mode:

- **The server catalogue is authoritative.** The screen loads it with the Staff list. A registered key the UI has no label for appears under "Other", labelled by its key with the server description.
- **Nothing is dropped silently.** The editor starts from every ALLOW override the server reports, labelled or not.
- **Unknown keys fail safe.** If an assigned key is missing from the catalogue, editing is disabled for that member and an error explains why. Suspension remains available.
- **ALLOW, DENY and effective access are shown separately.** DENY appears as a disabled checkbox with the badge "Denied — not effective". Effective access comes from the server, with role grants marked "Effective via role". DENY keys are never sent, and the server preserves them.
- **Dependencies are hints only.** A warning lists the usual companion grants. Nothing is selected automatically.
- **Restricted keys need confirmation.** Newly granting `question.answers.read` or `document.answers`, on save or in an invitation, opens a confirmation dialog. Keeping an existing restricted grant does not.
- **The key limit comes from the server.** Save is disabled above `maxPermissionKeys`.
- **Errors are distinguished by code.**
  - `permission_revision_conflict`: "Nothing was saved", with a Reload staff action.
  - `permission_denied_override`: the server's explanation.
  - A failed load: the reason, with a Try again action.

**Defect reproduced and fixed.** With the pre-Phase 3B component, a member holding ALLOW `courses`, `question.read` and `future.feature` saved after the Owner ticked "Learner records" sent only `["courses","learners"]`. The new component sends all four.

**Also fixed.** The Invite, Save and Suspend/Reactivate buttons rendered with the UI kit default `type="button"`. They did not submit their forms on click; only pressing Enter in a field did.

Prototype mode (`StaffPage`) and its tests are unchanged.

## 8. Verification

All database work used a disposable tmpfs PostgreSQL 18.7 container and disposable Compose projects. No persistent database was used.

| Check | Result |
|---|---|
| Backend lint (oxlint, type-aware), format, typecheck, build | Pass, lint 0 warnings |
| Prisma validate and format check | Pass |
| Migration checksums (CI list) | 3/3 OK |
| Backend unit and HTTP tests (includes OpenAPI contract) | 218/218 in 13 files |
| Backend PostgreSQL integration | 194/194 in 17 files, plain and shuffled (seed 3170) |
| Transaction limits suite | 9/9, three consecutive runs |
| Frontend lint and typecheck | Pass |
| Frontend unit tests | 504/504 in 29 files (490 before, 14 new) |
| Frontend Chromium E2E | 231/231 |
| Integrated identity E2E (browser + API + PostgreSQL + SMTP) | 3/3: the 2 existing flows plus the new Staff permission regression |
| Isolated Compose verification (`verify-compose.sh`, fresh project, `studyverse_test`) | Pass: routing, health, migrations (3 recorded), non-root healthy images without credentials, the Compose browser suite (4 tests, including the Staff regression), restart persistence and graceful shutdown |
| `verify-migration-failure.sh` | Pass: migration authentication failed (P1000) and the backend never started |

New backend tests since the end of F-1 (169 to 194 integration, 213 to 218 unit):

| Area | Tests |
|---|---|
| [Staff permissions](../../../backend/test/staff-permissions.int-spec.ts) | 12 |
| [Transaction limits](../../../backend/test/transaction-limits.int-spec.ts) | 9 |
| RR-02 in [authorization.int-spec](../../../backend/test/authorization.int-spec.ts) | 3 |
| Catalogue registration in the migration test | 1 |
| Exception filter | 5 |

## 9. Preservation evidence

- Phase 3A guarantees are unchanged and their tests pass: the access-policy composition matrix, declaration integrity, method and controller identity (70 resolver tests including F-1), guard-to-transaction rechecks, Owner rotation and revocation ordering.
- The upgrade rehearsal shows existing access data byte-identical after the migration.
- DENY overrides survive replacement, invitation acceptance and UI saves.
- No role defaults, role-wide writers or automatic Photon Exam assignments exist (AUTHZ-06 remains deferred).

## 10. Limitations, latent defects and release gates

| Item | Classification | Gate |
|---|---|---|
| F-1 has focused tests but no independent reviewer verdict | Accepted by the project owner | Include in the pre-production security review. |
| F-2: a route function under a non-copying wrapper, copied onto another controller or exposed under a new key by prototype manipulation after decoration | Latent, unsupported pattern. It does **not** fail closed: the copy carries none of its method declarations and takes the destination's class policy. No current code does this. | Code review rule: define routes as class methods and use inheritance; never copy route functions between prototypes. Re-review before any such pattern is adopted. |
| F-3: a route handler rebound on the instance in a constructor | Latent, unsupported pattern. Fails closed: the route is refused for every principal. | Do not bind route handlers in constructors. |
| AUTHZ-06 role-wide synchronization | Deferred by decision | No role editor, role-wide writer or role default until resolved. |
| Transaction limits are synthetic measurements | Not production evidence | Load-test with realistic data and concurrency before production workloads. Tune the five variables from those results. |
| pg deprecation warning "client.query() when the client is already executing a query" from `@prisma/adapter-pg` | Technical debt | Resolve before a pg 9 upgrade. Dependency upgrades were out of scope. |
| 503 `database_busy` responses are logged at error level | Technical debt | Revisit log levels with production monitoring. |
| Guard rate-limit labels use the handler's `name` | Technical debt | Harmless today; switch to the route key if labels collide. |
| ec84286 not integrated | Out of scope | Separate decision. |
| No examination business endpoint exists | By design | Each Phase 4+ route must declare the matrix in section 6 and add positive and negative tests. |

## 11. Phase 4 readiness

Phase 4 (academic taxonomy) can start. It needs only `taxonomy.manage` at session policy, which is registered and assignable through the Staff screen. Business mutations should use `Authorization.mutate` with a server-defined permission group, so they inherit the lock order, revision checks and bounded transaction.

Before production use of Photon Exam features:
- Commit and review this work.
- Approve the migration for each persistent environment.
- Run the load test in section 10.
- Decide the remaining items in section 10.

## 12. Evidence

Logs are in `~/.studyverse-local/verification-evidence/2026-12-14-phase3b/`:

- migration rehearsal script and log
- backend regression
- integrated identity E2E
- Compose verification
- frontend permission-loss reproduction

F-1 evidence is in `2026-12-14-phase3a-f1-remediation/`.
