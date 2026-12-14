# Migration strategy · Phase 2 review only

## Baseline and protections

The starting checkout was clean on feature/client-exam at c2ce98d55df5efb6a4cee5e65f6e075000f4c6f4, also local develop and origin/develop. Relative to the historical audit at fe53c66 the added files are documents and design assets. Git patch comparison still marks ec84286 outstanding. Generic registration, integrated visibility controls and invitation password policy require the separate [auth review](REPOSITORY_ARCHITECTURE_AUDIT.md#L281). No reconciliation is assumed. The official customer domain is photoneducare.com. [Environment boundaries](SYSTEM_ARCHITECTURE.md#official-domain-and-proposed-environments)

| Committed migration | Verified file SHA-256 | Protected behavior |
|---|---|---|
| [20261125070533_init](../../../database/prisma/migrations/20261125070533_init/migration.sql#L720) | 9a1419ebce1d2cd3ff754a58acd295e0cc2aff4f712f0e3f6b41dd56431d0f1b | Relational base, composite section membership, single demo, actor checks, active attempts and sections, published guards, subject snapshots, append-only audit, corrections, subscription revocation and truncate guards. |
| [20261130000000_auth_identity](../../../database/prisma/migrations/20261130000000_auth_identity/migration.sql#L1) | d0672d17a260c1eeca64a97f6889c906e7ad50609060787400764b78b1c859b0 | Earlier session revocation and token hashing, administrative proof, invitation permissions, passkeys, challenges, OIDC, rate buckets, role and permission seeds and auth event restrictions. Never replay its session conversion on existing installations. |

Preserve directory names, SQL bytes, provider lock and [CI checksums](../../../.github/workflows/backend-tests.yml#L94). The initial migration embeds [extra-constraints.sql](../../../database/prisma/extra-constraints.sql) verbatim, checked by the [file suite](../../../backend/src/database/migrations.spec.ts#L27). Keep that historical copy intact. Add all subsequent guards through new reviewed migrations with their own verification. Preserve original migration assertions and extend the [PostgreSQL 18 suite](../../../backend/test/schema/migration.int-spec.ts#L31) for the exact new sequence, table count (currently 75 including bookkeeping), drift, extra objects, ownership and privileges. Retain explicit per-table exceptions and test new restricted grants.

## Dependency order for a separately authorized rollout

| Stage | Deployment dependency and scope | Gate and recovery |
|---|---|---|
| 0 · rehearse | Obtain approved disposable synthetic or sanitized data and isolated storage. Verify migration ledger, checksums, DB ownership, application version, backup and restore. Capture counts, digests, sequences, privileges and active windows. | Stop on drift or untested restore. No production discovery was performed in Phase 2. |
| 1 · authorization | Seed Permission catalogue keys below and add StaffCategory. Preserve roles, overrides, invitation contents, Owner, Staff, users, credentials, passkeys, sessions, OAuth and existing audit. Deploy deny-by-default checks before exposing routes. | Verify zero new grants and tests-only denial. Leave functionality disabled if validation fails. |
| 2 · taxonomy and storage | Reuse ExamCategory and Subject. Add Board, AcademicLevel, Difficulty, SyllabusVersion, Offering, Chapter, Topic, QuestionSource, AssetVersion and SourceRight. Add reviewed catalogue data only. | Reconcile slugs, scopes and activation. Keep unsupported editions inactive. |
| 3 · bank | Expand QuestionBankItem with nullable references and explicit cohort. Create passage, revision, option, secret, source, review and search structures. Add circular current pointer after revision keys exist. Create AssetUse with revision and passage links. Expand its exactly-one-parent check when adding the job link in stage 6. | Install composite keys and freeze guards. Deploy compatible readers before any new shape or legacy nullability change. Verify mixed cohorts and restricted query projections. |
| 4 · papers | Add blueprint, generation and endorsement structures, extend Test, TestVersion, sections and slots. Add new composites, conditional slot uniqueness and serialized child guards. | Verify legacy draft cascades, supersession, release exception, snapshots and print-only eligibility. Keep public discovery restricted to eligible sittings. |
| 5 · online | Add ExamSitting, release, disclosure and claim structures. Allow only sitting-based disclosure until the artifact link exists. Expand attempts, states and results. Install partial indexes, composite keys, late-write and terminal guards. Add artifact FK to disclosure once artifacts exist. | Deploy cohort-aware session claim code to every writer before new demo attempts. Deploy finalizer and reconciliation before accepting starts. Rehearse concurrent admission and rollback. |
| 6 · documents and intake | Add DocumentJob, DocumentArtifact, ImportBatch, ImportFile, ImportRun, ImportCandidate and ImportDecision. Complete asset and disclosure bindings. Upgrade workers after storage, rights and queue tests. | Enable reviewed variants and formats independently. Reconcile every file, lease and object digest. |
| 7 · reconcile and contract | Validate backfills and constraints, switch feature cohorts gradually and remove redundant readers only after a measured compatibility window. | Require signed retention and restore evidence before future destructive work. Keep legacy history readable. |

Use the [complete inventory](DATABASE_DESIGN.md) for field-level changes. Keep existing auth, subscription, audit, receipt and outbox tables. Deprecate editable legacy prompts, QuestionBankOption.isCorrect, inline explanation and key snapshots, attemptLimit and version-level visibility only for new flows. Historical readers continue using their original evidence. Never reuse video-specific tables.

### Permission seed

Insert by unique key with conflict-safe verification of existing definitions. The proposed keys are taxonomy.manage, question.read, question.answers.read, question.write, question.import, question.review, question.publish, blueprint.manage, paper.read, paper.generate, expert.manage, document.generate, document.answers, exam.publish, result.read, result.release and exam.archive. Leave RolePermission, UserPermission and InvitationPermission assignments untouched. Require reviewed Owner grants separately. Compare counts before and after. Existing tests permission confers none of these keys.

## Classification and restartable backfill

Classify old parents as LEGACY and keep their children in that cohort. Preserve unscheduled history, old result events, retakes, existing in-progress work, learner numbering and original guest continuation. No inferred sitting dates, rewritten attempts or retrospective consumption. Exclude every legacy record from new bank selection by default. Distinguish fully evidenced mappings, incomplete cases and contradictory data in a protected reconciliation report keyed by legacy ID and input digest.

For verified items, submit a reviewed draft through normal bank validation. Attach provenance to the original identity where safe, keeping all original snapshots unchanged. If adopting an old row in place conflicts with an existing frozen dependency, leave it legacy and record an explicit reviewed lineage in the new draft citation. Do not recategorize legacy parents that still serve old readers. Unknown category, syllabus, source, answer, licensing or rights remains quarantined until a reviewer supplies evidence. Never assign a generic category or invented key. Never promote localStorage or seed fixtures as student history.

Use small ordered primary-key batches per cohort with durable batch receipts, source digest, last committed key, counts and failure reason. Recheck concurrent source edits, retry from last committed key and perform a final anti-join for omissions. Keep old writers fenced from Photon identities. Reject mismatched versions before tightening constraints. Count eligible, quarantined, skipped and failed rows independently.

## Locks, deployment and failure handling

Follow the [repository migration policy](../Backend_architecture.md#L1163). Run one reviewed deployment job as studyverse_migrator. Keep studyverse_app free of DDL, ownership, trigger management, migration bookkeeping and TRUNCATE. Revoke unnecessary default grants on new evidence tables in the same deployment. Validate role behavior via direct negative tests.

Prefer small nullable expansions and independently validated CHECK and FK constraints. Build large unique indexes concurrently after duplicate checks, outside transaction-wrapped migrations. Inspect invalid index remnants after interruption before retry. Attach only eligible ordinary unique indexes as named constraints. Retain partial unique indexes as indexes. Measure validation scans and lock queues. Bound lock and statement timeouts, delay conflicting DDL around active exam windows, throttle backfills by contention, WAL and replica lag where applicable. A numeric widening may rewrite a large result table. Prefer shadow decimal columns with dual-write, parity checks and a later switch if rehearsal exceeds the lock budget.

Deploy readers for the conditional legacy shapes before permitting new writers. If a previous release cannot read them, pause new admissions and use the last compatible application image, keeping autosave and finalization services running for admitted attempts. Disable affected workers, preserve receipts and pending events, reconcile stalled work and repair forward with a reviewed successor migration. Never edit an applied migration or blindly replay a partial nontransactional step.

Before rollout, demonstrate encrypted database backup plus point-in-time recovery and immutable object version inventory. Restore into isolation with outbound mail, jobs and callbacks suppressed. Verify paired object digests, effective roles, audit chain, credentials, claims, result digests and due attempts. Reconcile writes since the recovery point before reopening. Agree recovery time and loss objectives first. Test fresh deploy, upgrade from both historical migrations, interruption during backfill, second deploy, mixed-version reads, application rollback and restore. Database integration tests use disposable instances exclusively.

## Illustrative read-only checks for later rehearsal

These queries assume proposed snake_case names after expansion. Each should return zero rows for new work. Inspect legacy anomalies separately and preserve the original records. No queries were executed against a database.

```sql
SELECT q.id FROM question_bank_items q
LEFT JOIN question_revisions r ON r.id = q.current_revision_id
WHERE q.cohort = 'PHOTON' AND q.current_revision_id IS NOT NULL
  AND (r.id IS NULL OR r.item_id <> q.id OR r.category_id IS DISTINCT FROM q.category_id
       OR r.state <> 'SEALED');

SELECT test_version_id FROM test_version_questions
WHERE revision_id IS NOT NULL GROUP BY test_version_id
HAVING count(*) > 300 OR count(*) <> count(DISTINCT source_question_id);

SELECT a.id FROM test_attempts a
JOIN exam_sittings s ON s.id = a.sitting_id
LEFT JOIN attempt_results r ON r.attempt_id = a.id
WHERE a.test_id <> s.test_id OR a.test_version_id <> s.version_id
   OR ((a.status IN ('SUBMITTED','AUTO_SUBMITTED')) <> (r.id IS NOT NULL));

SELECT a.id FROM test_attempts a
JOIN attempt_question_states x ON x.attempt_id = a.id
JOIN test_version_questions q ON q.id = x.test_version_question_id
WHERE a.sitting_id IS NOT NULL AND q.test_version_id <> a.test_version_id
UNION ALL
SELECT a.id FROM test_attempts a
JOIN attempt_section_states x ON x.attempt_id = a.id
JOIN test_version_sections s ON s.id = x.section_id
WHERE a.sitting_id IS NOT NULL AND s.test_version_id <> a.test_version_id;

SELECT user_id, scope,
       CASE WHEN scope = 'PAPER' THEN test_id ELSE sitting_id END AS consumed
FROM test_attempts WHERE scope IN ('PAPER','SITTING')
GROUP BY 1,2,3 HAVING count(*) > 1;
```

Also compare exact before/after primary-key sets and digests for protected cohorts, test shadow-score equality, inspect unvalidated constraints and invalid indexes, verify no unapproved grants, and compare object checksums to the manifest. Record differences without exporting private payloads.
