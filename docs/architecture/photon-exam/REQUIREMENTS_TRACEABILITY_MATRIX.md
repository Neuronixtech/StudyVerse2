# Photon Exam verification and traceability · Phase 2

[Requirements](../../requirements/photon-exam/PHOTON_EXAM_REQUIREMENTS_V2.md) · [Decision status](../../requirements/photon-exam/WORKING_DECISIONS.md) · [Phase 0 implementation evidence](REPOSITORY_ARCHITECTURE_AUDIT.md#L108)

Each row defines a proposed acceptance test, with the FR as its stable test group. The matrix covers design intent. Results require later implementation and execution. Client decisions remain tracked by RQ in the [original register](../../requirements/photon-exam/CLIENT_CLARIFICATIONS.md#L69).

| FR | Responsible module | Principal data | Acceptance test and negative case |
|---|---|---|---|
| FR-01 | Bank | QuestionBankItem, QuestionRevision, QuestionReview | Author, review, publish, correct and archive. Old content remains reproducible and a stale approval fails. |
| FR-02 | Builder | GenerationRequest, ExpertDecision, TestVersion | Save through Manual, Random and Expert. Apply identical pool and uniqueness checks to each. Phase 6C offers all three methods on institutional drafts: [API tests](../../../backend/test/blueprints.int-spec.ts), [browser journey](../../../tests/integration/photon-expert.spec.ts), [report](PHOTON_EXPERT_PHASE_6C_REPORT.md). |
| FR-03 | Saved Papers | Test, TestVersion | Retrieve a named paper after logout. Verify current draft and frozen selection remain distinct. |
| FR-04 | Documents | DocumentJob, DocumentArtifact | Compare paper, key and solution numbering and deny key access to a question-only exporter. |
| FR-05 | Online | ExamSitting, TestAttempt, AttemptResult | Run complete administrator-to-learner flow and verify server score after reconnect. Reject outside-window starts. |
| FR-06 | Documents | DocumentJob, AssetVersion | Render classroom PDF, verify intended audience and reject unsupported output formats. |
| FR-07 | Taxonomy | ExamCategory, Board, AcademicLevel, SyllabusVersion, Offering, Chapter, Topic | Navigate approved paths. Reject mismatched subject, edition and topic. Preserve retired labels. |
| FR-08 | Bank | QuestionBankItem, RevisionSource, TestVersionQuestion | Attempt cross-category import, lookup, selection and direct FK writes. Every route fails closed. |
| FR-09 | Content | QuestionRevision, RevisionOption | Preserve English UI and Hindi/Kannada search, input and print shaping. Check mixed-script glyphs. |
| FR-10 | Bank performance | QuestionSearch, GenerationUse | Execute both corpus sizes with revision and option growth. Record plans, tail latency and storage. |
| FR-11 | Intake and Bank | ImportBatch, ImportFile, QuestionRevision | Accept authorized Word, PDF and image specimens into review and manually author independently. Reject type spoofing. |
| FR-12 | Content | RevisionOption, RevisionSecret, PassageRevision, AssetUse | Validate every format and tag combination, figures and typed keys. Reject invalid matching pairs and inaccessible media. |
| FR-13 | Ingestion | ImportRun, ImportCandidate, ImportDecision | Kill and retry worker, replay completion and race cancel. Verify one accepted draft per segment, complete provenance and zero automatic publication. |
| FR-14 | Manual builder | TestVersionSection, TestVersionQuestion | Filter and reorder scoped items, verify counts and totals, reject unavailable revisions. |
| FR-15 | Random | GenerationRequest, GenerationUse, BlueprintSection | Reproduce pins after bank changes, test intersecting quotas and concurrent exclusions. Demand explicit shortages. Phase 6B covers institutional drafts without history exclusion: [API tests](../../../backend/test/paper-generation.int-spec.ts), [solver tests](../../../backend/src/papers/paper-selection.spec.ts), [editor tests](../../../frontend/src/features/papers/paper-draw.test.tsx), [report](RANDOM_GENERATION_PHASE_6B_REPORT.md). |
| FR-16 | Expert | ExpertDecision, Test | Authorize endorsement, clone and withdraw. Deny unauthorized designation and preserve prior use. Phase 6C covers published blueprints and institution copies, not endorsed frozen papers: [API tests](../../../backend/test/blueprints.int-spec.ts), [report](PHOTON_EXPERT_PHASE_6C_REPORT.md). |
| FR-17 | Saved Papers | TestVersionQuestion | Test 299/300/301, shared case children and concurrent additions to the last slot. |
| FR-18 | Blueprints | Board, SyllabusVersion, BlueprintVersion | Compare separately approved year and subject specimens for Karnataka and CBSE. Reject unsupported claims of conformity. Phase 6C provides versioned blueprints per category and syllabus edition. No official pattern is included or claimed: [API tests](../../../backend/test/blueprints.int-spec.ts), [report](PHOTON_EXPERT_PHASE_6C_REPORT.md). |
| FR-19 | Blueprints | BlueprintSection, TestVersion | Validate sample 22 presented, 15 required and 35 attainable under inferred Part B. Reject inconsistent optional totals and timers. Phase 6C validates optional questions, quantities and totals before publication: [rule tests](../../../backend/src/blueprints/blueprint-rules.spec.ts), [API tests](../../../backend/test/blueprints.int-spec.ts). Section timers are not included. |
| FR-20 | Library | Test, TestVersion | Filter by title, category, creation mode and date. Deny cross-scope retrieval. |
| FR-21 | Library and Documents | Test, TestVersion, DocumentArtifact | Race edit and freeze, clone, regenerate, withdraw a file and archive paper. Verify historical digests and surviving references. |
| FR-22 | Documents | DocumentJob, AssetUse, DocumentArtifact | Check header, date, duration, watermark and border in exact preview. Retrieve after simulated 30 days with fresh credentials. |
| FR-23 | Documents | DocumentJob | Check configurable first number and long-option layout. Keep unapproved set and group controls disabled. |
| FR-24 | Rendering | AssetVersion, RevisionOption, PassageRevision | Compare accessible screen and printed math, graphs, labels, pagination and subject title. Reject an incorrect key map. |
| FR-25 | Classroom | DocumentJob, DocumentArtifact | Check theme, alignment, fonts, creator, labels and PYQ visibility. Deny embargoed answer variants. |
| FR-26 | Online | ExamSitting, AttemptQuestionState | Test open/close boundaries, labels, pinned shuffling and resume. Deny scheduling an invalid frozen version. |
| FR-27 | Online and Identity | TestAttempt, AttemptSectionState, GuestClaim, SubscriptionPeriod | Race starts, reconnect and switch tabs, expire sections and revoke eligibility. Verify one consumption and a claim that preserves evidence. |
| FR-28 | Evaluation and release | RevisionSecret, AttemptResult, SittingRelease, Disclosure | Use approved decimal vectors and denominator. Check independent release, withholding, single-item inference and overlapping embargoes. |
| FR-29 | Online and infrastructure | AttemptResult, IdempotencyRecord, OutboxEvent | Race save, submit and timeout, crash before and after commit. Verify one result, immutable terminal rows and stable replay after receipt expiry. |

## Cross-cutting suites and release evidence

- **Contracts and authorization** — Generate positive and negative grant combinations from the [permission catalogue](AUTHORIZATION_SPEC.md#staff-permission-catalogue). Exercise ordinary Owner sessions, tests-only Staff, DENY, stale revision, wrong actor, sibling scope, job revocation and direct storage access. Inspect responses, SSR, hydration, search, logs, cache and PDF bytes for planted answer markers.
- **Database** — Run raw invalid writes as the restricted application role and competing transactions on independent connections. Test FK mismatch, invalid transitions, sealed child insert, deletion cascade, TRUNCATE, duplicate consumption and terminal response insertion. Retain [version](../../../backend/test/schema/test-versions.int-spec.ts), [attempt](../../../backend/test/schema/attempts.int-spec.ts), [label](../../../backend/test/schema/subject-labels.int-spec.ts) and all other existing regression suites.
- **Upgrade and recovery** — Follow the [migration rehearsal](DATABASE_MIGRATION_STRATEGY.md) on a disposable database. Compare grants, migration ledger, session and credential digests, guest continuation, subscription corrections, audit counts, object restoration and due work. Exercise repeat deploy and interrupted backfill.
- **End to end** — Use the pinned repository runtime, independent frontend/backend suites, root Compose and the separate tests/integration package. Run administrator creation through learner submission and post-close review. Include early script and PDF trials with approved samples and the [capacity matrix](PERFORMANCE_BENCHMARK_PLAN.md).
- **Evidence** — Record build, migration IDs, seed, runtime, observed outcome, failure trace without private data and approver per FR. Phase 0 targeted tests remain historical evidence only. Client approvals, security review and operational recovery sign-off gate production.

## Phase 3A foundation evidence

The common prerequisite for FR-01–FR-06, FR-11, FR-13, FR-20 and FR-26–FR-29 now has [HTTP tests](../../../backend/src/identity/authorization.spec.ts) and [PostgreSQL transaction tests](../../../backend/test/authorization.int-spec.ts). They cover registered permissions, session audience, overrides, Owner restrictions, request integrity, resource denial in a test callback, rollback, stale revisions, session rotation and both commit orders for revocation and suspension. These tests establish reusable enforcement. Each production feature still requires its own resource checks and FR acceptance tests. [Phase 3A evidence](AUTHORIZATION_IMPLEMENTATION_REPORT.md)

## Phase 3A remediation evidence

These checks extend the cross-cutting foundation above. Functional requirements remain subject to their individual domain acceptance tests.

| Review item | Evidence | Outstanding boundary |
|---|---|---|
| AUTHZ-01 | [Composition matrix](AUTHORIZATION_SPEC.md#access-policy-composition) and [HTTP regressions](../../../backend/src/identity/authorization.spec.ts) cover all access pairs, separate ALL/ANY groups, explicit DENY, administrative sessions, Owner and recency. | Re-review the resolver and every future route declaration. |
| AUTHZ-02 | [Registration and startup](../../../backend/src/identity/access-policy.ts) plus runtime tests reject stacked declarations, public/health conflicts and malformed metadata. They also reject raw metadata writes in either order and weakening through controller inheritance or method overrides. See the [remediation report](AUTHORIZATION_REMEDIATION_REPORT.md#4-changes-completed-by-claude-code). | Verify registered catalogue keys for each new action. |
| AUTHZ-03 | [HTTP-to-transaction tests](../../../backend/test/authorization.int-spec.ts) change current authority after the guard and use a weaker service declaration. | Require original requests and trusted service groups. Jobs need separate authority. |
| AUTHZ-04 and AUTHZ-07 | [Concurrency evidence](DATA_INTEGRITY_AND_CONCURRENCY.md#phase-3a-remediation) covers Owner rotation, independent revocation in both orders and simultaneous replacements with audit and revision assertions. | Repeat with future resource locks and audit failures. |
| AUTHZ-05 | [Staff permission tests](../../../backend/test/staff-permissions.int-spec.ts) cover DENY preservation, denied-key conflicts, audit version 2 beside historical rows, invitation acceptance and the 128-key limit. The [Staff screen tests](../../../frontend/src/features/auth/staff-management.test.tsx) and the integrated browser test cover the permission-loss regression. | None for replacement. No DENY management workflow exists. |
| AUTHZ-06 | No role-definition editor, role-wide writer, role default or automatic Photon Exam assignment exists. | Resolve role-wide synchronization before enabling those capabilities. |
| AUTHZ-08 | [Transaction limit tests](../../../backend/test/transaction-limits.int-spec.ts) cover lock, statement, idle, total-time and pool-saturation failures, rollback, 503 mapping, recovery and connection hygiene on disposable PostgreSQL. | Synthetic measurements only. Load-test with realistic data and concurrency before production workloads. |
| RR-02 | [HTTP-to-transaction tests](../../../backend/test/authorization.int-spec.ts) show that public, health, RPC and synthetic contexts cannot create authenticated context and that a switched session is rejected by `check`. | None. |
| Photon Exam permissions | Migration `20261214000000_photon_exam_permissions` registers 17 keys with no assignments; fresh, upgrade and failure-recovery rehearsals are in the [Phase 3B report](AUTHORIZATION_PHASE_3B_REPORT.md#5-permission-catalogue-and-migration). | Approve the migration for each persistent environment. |

Phase 3A awaited independent re-review and explicit acceptance when this table was first written. The F-1 correction's independent review was later waived by the project owner (2026-12-14). Phase 3B status and evidence are in the [Phase 3B report](AUTHORIZATION_PHASE_3B_REPORT.md).
