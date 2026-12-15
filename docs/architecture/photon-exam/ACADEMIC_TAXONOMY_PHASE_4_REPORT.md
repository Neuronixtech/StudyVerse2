# Photon Exam academic taxonomy: Phase 4 report

Phase 4 adds the academic taxonomy: the database model and migration, a NestJS taxonomy module with management and read-only selector APIs, the Academic taxonomy admin screen, and tests at every layer. It is on `feature/academic-taxonomy`. No persistent database was migrated, nothing was deployed, and staging was not touched.

**Recommendation: GO.** The review decisions are applied (section 0), and [section 14](#14-verification) has the final test results.

## 0. Final review decisions (2026-12-15)

| Decision | Outcome | Where |
| --- | --- | --- |
| 1. Higher change limits for taxonomy editing | **Approved and applied.** 300 per session and 600 per client IP in each 15 minutes, **per action** (per route handler), not across actions. | Section 6 |
| 2. Archiving shared categories and subjects | **Not approved as first built; corrected.** Every change to the shared exam categories and subjects is now an Owner-only global operation, enforced by the API. Staff holding only `taxonomy.manage` cannot create, rename, archive or restore them. The Owner's archive or restore shows the cross-module impact and needs an explicit acknowledgement, which the server checks. | Sections 6, 7 and 9 |
| Clone compatibility | **Tightened.** The source must be a published edition of a syllabus for the **same programme** (category, board and level); the same category alone is no longer enough. | Section 7 |
| Selectors beyond 100 entries | **Fixed.** Every category, board, level, programme, subject and syllabus picker searches on the server and pages with "Show more". | Sections 5 and 9 |
| Accepted limitations | No bulk import, topics added one at a time, and the screen clones only from the same syllabus. | Section 12 |

No new permission was introduced; the Owner role is the existing authority for global changes. The category and subject tables are not duplicated.

## 1. Hierarchy

```mermaid
erDiagram
    ExamCategory ||--o{ AcademicProgramme : "offered as"
    Board |o--o{ AcademicProgramme : "optional"
    AcademicLevel |o--o{ AcademicProgramme : "optional"
    AcademicProgramme ||--o{ Syllabus : "one per academic year"
    Syllabus ||--o{ SyllabusVersion : "editions"
    SyllabusVersion ||--o{ Offering : "subjects"
    Subject ||--o{ Offering : "placed as"
    Offering ||--o{ Chapter : ""
    Chapter ||--o{ Topic : ""
```

- **Exam category** and **subject** are the existing catalogue rows that courses, tests and products already use. They are reused, not duplicated. `CourseModule` and `Lesson` are not used for taxonomy.
- **Board** and **academic level** are new catalogue lists. Both are optional.
- An **academic programme** is one valid combination of category, optional board and optional level. Examples: "CBSE · Class 12" for a board exam, or "JEE Main" with no board and no level. Categories therefore do not have to share one hierarchy.
- A **syllabus** is the identity "this programme in this academic year". It holds numbered **editions** (`SyllabusVersion`): DRAFT, then ACTIVE, then RETIRED.
- An edition places **subjects** (`Offering`), and each subject has ordered **chapters** with ordered **topics**.

Question-bank ownership stays per category, as approved. `Offering` carries `categoryId`, and `(id, categoryId)` is unique so later question revisions can reference both together.

## 2. Schema decisions and differences from the approved design

The approved model is in [ACADEMIC_TAXONOMY_SPEC.md](ACADEMIC_TAXONOMY_SPEC.md) and [DATABASE_DESIGN.md](DATABASE_DESIGN.md). Phase 4 follows it, with these differences:

| Approved | Implemented | Why |
| --- | --- | --- |
| `SyllabusVersion` holds category, board?, level? and academic year. Uniqueness is `(categoryId, boardId, levelId, academicYear, edition)` with NULLS NOT DISTINCT. | `AcademicProgramme(category, board?, level?)` and `Syllabus(programme, academicYear, name)`. `SyllabusVersion(syllabus, edition)` holds the lifecycle. | The brief asks for explicit valid category/offering combinations and for syllabus identities separate from their revisions. The same uniqueness holds: one programme per combination (four partial unique indexes cover each null case), one syllabus per programme and year, and one edition number per syllabus. |
| Board: "active or retired". | `isActive` flag (archive and restore). | Same meaning as categories and subjects. |
| Offering `U(syllabusId, subjectId)`. | `U(syllabusVersionId, subjectId)`, plus `U(syllabusVersionId, position)`. | Same rule. Positions are unique per parent everywhere, so ordering is deterministic. |
| Composite keys `(offeringId, categoryId)`, `(chapterId, offeringId)`, `(topicId, chapterId)`. | All present as unique targets. Chapters and topics also carry `syllabusVersionId`, with composite foreign keys to their parent's `(id, syllabusVersionId)`. | A chapter or topic can never belong to a different edition from its parent, even through a direct database write. |
| Difficulty, QuestionSource, SourceRight. | Deferred. | They belong to the question bank (Phase 5+). Nothing in Phase 4 references them. |

No seed data was added and no legacy classification was inferred. Existing categories and subjects gain only an `edit` counter, which starts at 0.

## 3. Database rules

The database itself enforces these rules, so they also hold for a write that bypasses the API:

- **Foreign keys.** Every foreign key is `ON DELETE RESTRICT ON UPDATE RESTRICT`. Nothing cascades.
- **Category consistency.** Composite foreign keys force each syllabus, edition and offering to carry its parent's category. Chapters and topics must carry their parent's edition.
- **Value checks.** Codes are upper-case: boards and levels match `^[A-Z0-9][A-Z0-9_-]{0,63}$`, chapters and topics also allow dots. Academic years look like `2026`, `2026-27` or `2026-2027`. Names must not be blank. Positions and edit counters are never negative, and edition numbers are positive.
- **Lifecycle.** A state check keeps the columns consistent with the state. A DRAFT has no activation time, retirement time or labels. An ACTIVE edition has an activation time and labels. A RETIRED edition has a retirement time no earlier than its activation.
- **Lifecycle trigger** (`guard_syllabus_version`):
  - Only DRAFT→ACTIVE, DRAFT→RETIRED and ACTIVE→RETIRED are allowed.
  - Activation needs at least one subject.
  - Labels and the activation time freeze once an edition leaves DRAFT.
  - A retired edition never changes again, except its bookkeeping fields (`edit`, `updated_at`, `editor_id`).
  - Editions are never deleted.
- **Sealing trigger** (`guard_syllabus_content`). Subjects, chapters and topics can be inserted, updated or deleted only while their edition is a DRAFT. The trigger reads the edition `FOR SHARE`, so a content write and a concurrent activation run one after the other.
- **Identity guards.** Codes, parents, categories and academic years never change. Moving a chapter to another subject is refused, because it would rewrite history.
- **One draft and one active edition per syllabus**, enforced by partial unique indexes.
- **Truncation** is refused on all eight tables.
- **Runtime role.** The `studyverse_app` role cannot DELETE boards, levels, programmes, syllabi or editions. Draft subjects, chapters and topics stay deletable; the sealing trigger refuses deletion after activation.

## 4. Migration

- **Name:** `20261215120000_academic_taxonomy`. It is new and additive. The existing migrations are unchanged, and their CI checksums still match.
- **Checksum:** SHA-256 `c045eb7a7916b7c19f72250ed219421dfb96aad2e03879b8fe5a3f68ce37e3f2`, added to the pinned list in `.github/workflows/backend-tests.yml`.
- **What it does:**
  - Adds a defaulted `edit` column to `exam_categories` and `subjects`.
  - Creates the eight new tables, with their indexes, checks, functions, triggers and the privilege narrowing.
  - Runs in one transaction (`BEGIN` … `COMMIT`).
  - Contains no `DROP`, `RENAME`, `UPDATE`, `DELETE`, `TRUNCATE` or `INSERT`. A unit test asserts this.
- **Upgrade:** tested from a Phase 3B database that already held catalogue rows. Every existing row is unchanged, every `edit` is 0, the permission catalogue is unchanged, and the new tables are empty.
- **Failure recovery:** a conflicting pre-existing object makes the migration fail and roll back completely. None of its earlier statements remain. Once the conflict is removed, a rerun succeeds.
- **Drift:** `prisma migrate diff` against the schema reports no drift. The partial indexes, checks and triggers are verified by name in `migration.int-spec.ts`, because Prisma's diff does not see them.
- **Rollback in operation:** the migration only adds objects. Reverting the application leaves unused tables behind; it does not need a down-migration. No live migration has been run.

## 5. API contracts

All routes are under `/api/v1`. Responses are JSON, and errors are RFC 9457 Problem Details with a stable `code`. Every change sends the `edit` counter it is based on as `expectedEdit`. A stale value returns 409 `edit_conflict`.

### Management: `admin/taxonomy`

These routes need a browser session and `taxonomy.manage`. Changes to the shared exam categories and subjects also need the Owner (section 6).

| Resource | Routes |
| --- | --- |
| Categories, subjects, boards, levels | `GET {kind}?q&status&limit&offset` · `POST {kind}` · `PATCH {kind}/:id` · `POST {kind}/:id/archive` · `POST {kind}/:id/restore` · `PUT levels/order` |
| Shared entries (Owner only) | `GET categories/:id/impact` · `GET subjects/:id/impact`, returning `{ courses, tests, products, programmes, syllabusEditions }`. Archive and restore of a category or subject take `{ expectedEdit, acknowledgeImpact? }`. |
| Programmes | `GET programmes?q&categoryId&boardId&levelId&status&limit&offset` (`q`: category, board or level name) · `POST programmes` · archive and restore |
| Syllabi | `GET syllabi?categoryId&programmeId&boardId&levelId&q&status&limit&offset` · `GET syllabi/:id` · `POST syllabi` · `PATCH syllabi/:id` · archive and restore · `POST syllabi/:id/versions {cloneFromVersionId?}` |
| Editions | `GET versions/:id` · `GET versions/:id/search?q` · `POST versions/:id/activate` · `POST versions/:id/retire` · `POST versions/:id/offerings` · `PUT versions/:id/offerings/order` |
| Subjects of an edition | `GET offerings/:id/outline` · `PATCH offerings/:id` · `DELETE offerings/:id` · `POST offerings/:id/chapters` · `PUT offerings/:id/chapters/order` |
| Chapters and topics | `PATCH chapters/:id` · `DELETE chapters/:id` · `POST chapters/:id/topics` · `PUT chapters/:id/topics/order` · `PATCH topics/:id` · `DELETE topics/:id` |

`DELETE` takes `{ expectedEdit }` as a JSON body, because the guard requires a JSON content type on every change. A reorder sends the complete list of sibling IDs; a partial or stale list returns 409 `invalid_order`.

### Read-only selectors: `taxonomy`

These routes need a browser session and either `taxonomy.manage` or `question.read`. They only offer published editions (ACTIVE, or RETIRED for history).

`GET categories?q&limit&offset` · `GET paths?categoryId&boardId&levelId&q&limit&offset` (active editions of active syllabi; `q` matches the syllabus name, academic year, board or level) · `GET versions/:id/offerings` · `GET offerings/:id/chapters` · `GET chapters/:id/topics`

### Bounds

- **Pagination:** lists use `limit` (1–100, default 50) and `offset` (≤ 10,000) and return `{ items, total, limit, offset }`.
- **Search:** at most 50 hits.
- **Size limits:**

  | Scope | Limit |
  | --- | --- |
  | Subjects per edition | 30 |
  | Chapters per subject | 100 |
  | Topics per chapter | 100 |
  | Chapters per edition | 600 |
  | Topics per edition | 3,000 |
  | Editions per syllabus | 100 |
  | Academic levels | 200 |

  These limits keep the outline and clone operations bounded.

### Problem codes

| Code | Meaning |
| --- | --- |
| `duplicate` | Name, code or combination already exists (case-insensitive names) |
| `edit_conflict` | Stale `expectedEdit` |
| `syllabus_sealed` | The edition is not a draft |
| `archived_reference` | References an archived entry |
| `in_use` | Archiving something that active entries still use |
| `invalid_transition` | Lifecycle step not allowed |
| `activation_requirements` | No subject, or a subject without chapters |
| `cross_category` | Clone source, or placement, from another category |
| `incompatible_source` | Clone source from another programme, or a draft |
| `cross_module_impact` | Archiving or restoring a shared entry that courses, tests or products use, without `acknowledgeImpact` |
| `not_placeable` | A new placement in an edition that is not ACTIVE, or whose syllabus, programme or category is archived |
| `invalid_order` | Partial or stale reorder |
| `limit_reached` | A size limit above |
| `invalid_reference` | Foreign-key failure |
| `taxonomy_rule` | Another database rule refused the change |

OpenAPI: `backend/openapi.v1.json` is regenerated. The 46 new paths and their schemas use a `Taxonomy` prefix, and nothing outside taxonomy changed (checked by comparing every existing path and schema).

## 6. Authorization

The existing foundation is reused. There is no second mechanism.

| Principal | Management | Selectors |
| --- | --- | --- |
| Anonymous | 401 | 401 |
| Learner (non-administrative session) | 403 | 403 |
| Staff without `taxonomy.manage` | 403 | 403 (unless `question.read`) |
| Staff with `question.read` only | 403 | 200 |
| Staff with `taxonomy.manage` (role grant or ALLOW) | 200, except shared-catalogue changes: 403 | 200 |
| Staff with a role grant and an explicit DENY | 403 | 403 |
| Owner | 200 | 200 |

**Shared catalogue: global operations.** Exam categories and subjects are the rows courses, tests and bookstore products already use, and their `isActive` flag hides an entry in all of them. Changing them is therefore a global operation, not a taxonomy one:

| Operation on a category or subject | Staff with `taxonomy.manage` | Owner |
| --- | --- | --- |
| List and search | Allowed | Allowed |
| Use an active one in a programme or edition | Allowed | Allowed |
| Create, rename, change the description | 403 | Allowed |
| Archive or restore | 403 | Allowed, with the impact acknowledgement below |
| Impact preview | 403 | Allowed |

- **Enforced twice on the server.** These routes declare the `owner` session policy on top of the controller's, and the service passes the same policy to `Authorization.mutate`, so the check is repeated inside the write transaction.
- **Impact check.** An Owner's archive or restore counts the entry's references (courses, tests including test-version sections, bookstore products, programmes and syllabus editions) inside the transaction, with the row locked `FOR UPDATE`, so no new reference can appear until it commits. If any course, test or product uses the entry and `acknowledgeImpact` is not `true`, the change is refused with 409 `cross_module_impact` and the counts in the message. The audit row records the counts. The existing `in_use` rule still applies first: an entry used by an active programme or a draft or active edition cannot be archived at all.
- **Why create and rename are global too.** A rename relabels the entry in every course, test and product (published test sections and published syllabus editions keep their recorded names), and a new category or subject appears in all their pickers. Neither should happen through taxonomy rights alone.
- **Taxonomy-owned records** (boards, levels, programmes, syllabi, editions and their content) keep the approved lifecycle under `taxonomy.manage`.

The Staff invitation screen describes `taxonomy.manage` as "Manage categories, syllabi and topic pools" (from the Phase 3B permission catalogue). That text was not changed here, because changing the catalogue needs separate approval. In practice, Staff manage the taxonomy's own records and use the shared categories.

- **Declaration.** Controllers declare `@BrowserRoute("session")` and `@RequirePermissions` at class level.
- **Re-check on every change.** Each change runs in `Authorization.mutate`, which checks the session and permission again inside the same bounded transaction that writes and audits. A revocation that commits first therefore stops the change.
- **Recent authentication.** It is not required, because the action matrix lists taxonomy as `session`.
- **No automatic grants.** No permission is granted automatically. The Staff role carries none, and a test confirms that a new Staff member is refused.

**Audit.** Every successful change writes one `audit_logs` row in the same transaction. The row records:

- `action`: `taxonomy.<entity>.<operation>`
- `targetType` and `targetId`
- metadata: the changed fields, counts for cascaded deletes, and the clone source
- `requestId`

A refused or failed change writes nothing. Activation also audits the edition it retires.

**Rate limits (approved).** The global guard allows 10 changes per action per session, and 45 per action per IP, in each 15 minutes. That makes building a syllabus impossible: adding 100 chapters is 100 `createChapter` calls. Phase 4 adds a declared `@EditingRoute()` tier.

| | Default tier (unchanged) | Editing tier |
| --- | --- | --- |
| Changes per session, per action, per 15 minutes | 10 | 300 |
| Changes per client IP, per action, per 15 minutes | 45 | 600 |
| Requests per client IP per minute, all routes together | 240 | 240 |

- **Per action, not aggregate.** Each route handler has its own bucket, so 300 topic additions do not use up the allowance for chapters. The 240-per-minute IP limit still caps the total across all routes.
- **Isolated buckets.** Editing-tier buckets are named `editing:<Controller>.<handler>`; default-tier buckets keep their existing names. An editing route therefore never shares a bucket, and so a higher limit, with a default-tier handler of the same name.
- **Scope.** Only the authenticated taxonomy management controller declares the tier. The guard ignores it on public routes. Sign-in, registration, mail and Staff administration limits are unchanged. Authorization, transaction timeouts and audit are untouched; the limiter runs before them, as before.
- **Tests.** Unit tests cover the tier choice, the public-route exclusion, both limit tables and the bucket names. An HTTP test preloads a session bucket with 299 changes: the 300th change succeeds, the 301st gets 429 with `Retry-After` and writes nothing, another action in the same session and the same action in another session still succeed, and a default-tier Staff route in the same session still gets 429 on its 11th change.

## 7. Lifecycle and versioning

1. Create a syllabus, then a draft edition: empty, or cloned. The syllabus and its programme must be active. A clone copies every subject, chapter and topic with new IDs. The source must be an ACTIVE or RETIRED edition of a syllabus for the **same programme**: this syllabus, or another academic year's syllabus with the same category, board and level. Refused with nothing written:
   - a source from another category (`cross_category`);
   - a source from another programme in the same category, for example a board-independent one (`incompatible_source`);
   - a draft source (`incompatible_source`);
   - a source whose subjects include an archived one (`archived_reference`).
2. Edit the draft: add, rename, reorder and remove subjects, chapters and topics.
3. Activate. This requires at least one subject and at least one chapter per subject. Activation:
   - locks the syllabus and the edition;
   - checks that the syllabus, programme, category, board, level and every subject are active, and holds them `FOR SHARE` so none can be archived meanwhile;
   - retires the current active edition in the same transaction;
   - records the names of the category, board, level, syllabus and subjects in `labels`.

   Renaming a category later never changes what a published edition shows.
4. Retire. A draft is retired to discard it; the record is kept. A retired edition is permanent history.

**New placements versus history.** Archived and retired records take no new placements: a programme needs an active category, board and level; a syllabus an active programme; an edition an active syllabus and programme; and a subject added to an edition an active subject. Retired editions and archived entries stay readable: management lists filter by status, and the selectors still return the subjects, chapters and topics of retired editions. `TaxonomySelectors.assertPlaceable` is the check later phases call for their own placements (section 10).

Archiving is refused while something active depends on the entry. A category, board or level cannot be archived while an active programme uses it, a programme while an active syllabus uses it, a syllabus while it has a draft or active edition, or a subject while a draft or active edition uses it. As a result, an archived entry never has active children.

## 8. Concurrency

- **Edit counters.** Optimistic `edit` counters cover every record that can be renamed, archived or activated.
- **Lock order.** Within one request, locks are taken parent first: syllabus, edition, subject, chapter, topic. Referenced catalogue rows are taken `FOR SHARE`.
- **Content changes.** Changes to one edition take its row `FOR UPDATE`, so they run one at a time. The size limits and positions therefore hold under concurrency.
- **Name checks.** Case-insensitive name checks are serialized per catalogue list with a transaction-scoped advisory lock.
- **Reordering** works in two steps: shift every sibling by +100,000, then write the final positions. The `(parent, position)` unique index never sees a temporary duplicate.
- **Verified races:**
  - Two concurrent activations: exactly one succeeds.
  - Two concurrent identical boards: exactly one is created.
  - A topic insert racing an activation: it waits on the edition lock, then is refused because the edition is now ACTIVE.
  - Two concurrent drafts of one syllabus: the second waits, then is refused by the one-draft index.

## 9. Admin screen

`/admin/taxonomy` ("Academic taxonomy", in the Content group). The nav entry is shown to the Owner and to Staff whose server-reported permissions include `taxonomy.manage`. Other Staff see it locked, like other restricted entries. Prototype builds hide it, because there is no API behind them. The screen has three tabs.

**Long lists.** Every picker of categories, boards, levels, programmes, subjects and syllabi loads 50 entries. When there are more, it shows a search box, which searches on the server, and "Show more", which loads the next page. The count shown is, for example, "50 of 120". A chosen entry stays selected when a search hides it.

- **Syllabi**
  - Filter by category, board, level, status and search, with pagination.
  - Create a syllabus. The programme selector is disabled until a category is chosen, then lists only that category's programmes.
  - Open a syllabus to see its editions, start a draft (empty or a copy), rename, and archive.
  - The edition editor activates or retires with a confirmation dialog, finds a chapter or topic, and lists subjects with reordering. For the chosen subject it shows chapters and nested topics, which can be added, edited, removed (with confirmation) and reordered. Active and retired editions are read-only and explain how to change them.
- **Programmes:** create with dependent catalogue selectors, then filter, archive and restore.
- **Catalogue:** categories, subjects, boards and levels.
  - Create: category and subject slugs are derived from the name; codes are upper-cased.
  - Rename, archive, restore, search and filter by status.
  - Reorder levels, which is offered only on the complete list.
  - **Categories and subjects for Staff:** read-only, with a note: "Courses, tests and bookstore products use the same exam categories, so only the Owner can add, rename, archive or restore them."
  - **Categories and subjects for the Owner:** archive and restore open a dialog headed as a global change. It loads the server's counts (courses, tests, bookstore products, programmes, syllabus editions) and, when other modules use the entry, shows "Affects other modules" and requires the checkbox "I understand this also hides it in those places" before "Archive everywhere" is enabled.

How the screen behaves:

- **Data source.** Everything comes from the API. Nothing is kept in `localStorage`.
- **Confirmed success.** A success message appears only after the server confirms. Lists reload from the server after each change.
- **States.** Loading uses skeletons and empty lists show empty states. Load failures offer "Try again", and a stale edit offers "Reload".
- **Lost access.** A 401 or 403 replaces the screen with "Your access changed" and refreshes the session.
- **Design.** Existing components, themes and responsive patterns are reused, and no unrelated page was redesigned. Inline edit buttons have specific accessible names, for example "Edit Kinematics".

**Reusable selectors.**
- `TaxonomyPathSelector` (`frontend/src/features/taxonomy/taxonomy-path-selector.tsx`) provides the dependent choices: category, then active syllabus edition, then subject, chapter and topic. Each choice clears the levels below it and loads the next one. Categories and syllabi are searched and paged on the server. It uses only the read-only selector API, so question readers need no management rights. `useTaxonomyOptions` is exported for custom layouts.
- `RemotePicker` (`frontend/src/features/taxonomy/remote-picker.tsx`) is the searchable, paged select used throughout.

## 10. Phase 5 contract

Phase 5 (question bank) can rely on:

- **Placement.** A question revision places into `(categoryId, offeringId, chapterId?, topicId?)` of an ACTIVE edition. Reference the unique targets `offerings(id, categoryId)`, `chapters(id, offeringId)` and `topics(id, chapterId)` with composite foreign keys, so a placement cannot cross categories or parents.
- **New-placement check.** Call `TaxonomySelectors.assertPlaceable(tx, { categoryId?, versionId, offeringId?, chapterId?, topicId? })` inside the write transaction. It locks the edition, syllabus, programme and category `FOR SHARE`, refuses an edition that is not ACTIVE or has an archived parent (`not_placeable`), a category mismatch (`cross_category`), and levels that do not belong together (404). Existing placements in retired editions stay valid and readable.
- **Immutable published editions.** Labels are frozen and content is sealed, so a placement never changes meaning. Retired editions stay readable for historical placements.
- **Pickers.** Use `/api/v1/taxonomy/*` and `TaxonomyPathSelector`. They need `question.read` or `taxonomy.manage`.
- **Archiving.** Archiving a subject is refused while a draft or active edition uses it. Phase 5 should extend `in_use` checks when questions reference editions, and add question counts to the shared-entry impact.
- **Shared catalogue.** Question-bank screens must not offer category or subject changes; those stay Owner-only.

## 11. Changed files

**Database**
- `database/prisma/schema.prisma`: eight new models. `ExamCategory` and `Subject` gain `edit` and relations. `User` gains the edition editor relation.
- `database/prisma/migrations/20261215120000_academic_taxonomy/migration.sql`: new.

**Backend**
- New:
  - `backend/src/taxonomy/`: module, controllers, DTOs, responses, support, base, and the catalogue, syllabus and selector services.
  - `backend/src/identity/rate-tier.spec.ts`
  - `backend/test/taxonomy.int-spec.ts`
  - `backend/test/schema/taxonomy.int-spec.ts`
- Changed:
  - `backend/src/app.module.ts`: imports `TaxonomyModule`.
  - `backend/src/identity/auth.guard.ts`: the `EditingRoute` rate tier, with its own bucket names.
  - `backend/.oxlintrc.json`: allows Prisma's `_count` and `_max`.
  - `backend/openapi.v1.json`
  - `backend/src/database/migrations.spec.ts`
  - `backend/test/schema/migration.int-spec.ts`
  - `backend/test/schema/audit-and-bookkeeping.int-spec.ts`: the pinned migration list.

**Frontend**
- New:
  - `frontend/src/app/admin/(console)/taxonomy/page.tsx`
  - `frontend/src/features/taxonomy/`: admin screen, panels, shared hooks, searchable picker, path selector and tests.
  - `frontend/src/lib/taxonomy-client.ts`
- Changed:
  - `frontend/src/features/admin/admin-shell.tsx`: nav entry, the `grant` and `integratedOnly` options.
  - `frontend/src/lib/hooks.ts` and `frontend/src/lib/types.ts`: `Admin.grants` carries the server permission keys.
  - `frontend/src/app/routes.test.ts`: 60 routes.
  - `frontend/e2e/public/routes.spec.ts`: adds `/admin/taxonomy`, 60 routes.

**Cross-app and CI**
- `tests/integration/identity.spec.ts`:
  - New Phase 4 journey, including a check that Staff with `taxonomy.manage` see the shared categories read-only and that the API refuses their archive.
  - New `registerLearner` helper, shared with the existing learner test.
  - `ownerLogin` now keeps the passkey's advanced signature counter, so the Owner can sign in more than twice in one run.
- `.github/workflows/backend-tests.yml`: the new migration checksum.

## 12. Limitations and unresolved decisions

Both earlier decisions are settled (section 0). Accepted for Phase 4:

1. **No bulk import.** Topics are added one at a time. Bulk import belongs to ingestion, which is out of scope.
2. **Clone source in the UI.** The screen offers only the editions of the same syllabus. The API also accepts a published edition of another syllabus for the same programme, for example last year's.

Other limitations:

3. **Staff need the Owner for new categories and subjects.** This follows decision 2. Staff can use every active one.
4. **Impact counts cover the existing tables only.** Courses, tests and products have no backend module yet; the counts read their tables directly. Phase 5 adds questions.
5. **Slug and code are immutable.** They are set at creation; the screen says so.
6. **Search** uses case-insensitive `contains` without a full-text index. It is bounded by pagination and the per-edition limits.
7. **The existing CI frontend job does not run the integrated build.** The integrated screen is covered by component tests and the cross-app browser test.
8. **The `taxonomy.manage` description** still says "Manage categories, syllabi and topic pools" (section 6). Changing it needs approval of a permission catalogue change.

## 13. Security assessment

- **Access.** Server-side authorization covers every route through the existing guard, with permission groups evaluated on current data. Every change re-checks inside its transaction. DENY overrides win. A revoked grant stops the next change. Revoking through Staff management also ends the member's sessions, so the browser sees 401; a session that survived would see 403. The browser test accepts either and checks that nothing was written.
- **Input validation.**
  - Allow-listed DTOs reject unknown fields.
  - Path IDs are parsed as UUIDs, and length and pattern limits match the database checks.
  - Search terms go through Prisma's parameterized queries.
  - The two raw SQL helpers take table names only from a fixed list.
- **Integrity.** Database rules enforce category consistency, sealing, the lifecycle and identity immutability, so a defect in the API cannot rewrite published history.
- **No data exposure.** Selectors return only IDs, codes and names of published editions. No answer-bearing data exists in this phase.
- **Bounded resources.** Every list is paginated or capped, transactions use the AUTHZ-08 timeouts, and clone and outline sizes are capped.
- **Cross-module impact.** Staff with taxonomy rights cannot hide or relabel anything in courses, tests or bookstore products: every change to shared categories and subjects needs the Owner, checked twice on the server. The Owner's archive or restore is refused unless the counted impact is acknowledged, and the audit row records it.
- **Residual risk.**
  - The raised change limit on taxonomy routes allows more writes per session, per action. It applies only to authenticated taxonomy management, and the 240-per-minute IP limit still bounds the total.
  - The UI hides management for unauthorized users, but this is presentation only; the API is the control.

## 14. Verification

Final results, after the review decisions. They come from a disposable PostgreSQL 18.7 container (`sv-tax-pg`, `*_test` databases created by `database/init`) and a throwaway Mailpit, both removed afterwards. The local Compose stack and staging were not used.

| Suite | Result |
| --- | --- |
| Backend lint (oxlint, type-aware), typecheck, Prettier, `prisma validate` and format check | Clean |
| Backend unit and HTTP tests, including the OpenAPI contract and the migration SQL checks | 272 / 272 passed (16 files) |
| Backend PostgreSQL integration, on a fresh database, and again after the cross-app run (CI order) | 255 / 255 passed (20 files), both times |
| ↳ of which new database rules (`test/schema/taxonomy.int-spec.ts`) | 9 / 9 |
| ↳ of which new taxonomy API (`test/taxonomy.int-spec.ts`) | 26 / 26 |
| Frontend lint and typecheck | Clean |
| Frontend unit and component tests | 563 / 563 passed (31 files), including 19 taxonomy tests |
| Frontend browser suite (Playwright, prototype build) | 231 / 231 passed |
| Cross-application browser suite (compiled API, integrated build, PostgreSQL, Mailpit) | 4 / 4 passed, including the Phase 4 journey |
| Shared lint of the cross-app tests | Clean |
| Migration checksums (all four, against the CI list) | OK; no earlier migration changed |
| Tracked secrets | None: only `.env.example` templates are tracked, unchanged; no `.env`, key or enrollment file is staged |

**What failed along the way, and the fixes:**

- **Pinned counts.** Older tests pinned the migration list and the route count. They now include the new migration and route.
- **Cross-app test helper.** The helper replayed the Owner's passkey with a stale signature counter. The server correctly refused it as a possible cloned authenticator. The helper now keeps the counter current.
- **Revocation assertion.** The cross-app test now accepts 401, because changing a Staff member's permissions also ends their sessions.

None of these was a defect in the taxonomy code.

**Corrections after review:** one existing frontend test expected the old archive dialog and was updated for the impact dialog. Every new test passed on its first full run.

## 15. Test traceability

| Requirement | Evidence |
| --- | --- |
| Fresh migration, no drift, objects present | `backend/test/schema/migration.int-spec.ts` |
| Upgrade from baseline, data preserved | `backend/test/schema/taxonomy.int-spec.ts` › upgrades a Phase 3B database |
| Failure recovery | › rolls back entirely when it fails |
| Foreign keys, cross-category and cross-edition placement | › refuses placements that cross categories, editions or parents |
| Duplicates and value checks | › rejects duplicates and malformed values · HTTP › rejects duplicates case-insensitively |
| Historical preservation, sealing, lifecycle | › enforces the edition lifecycle · HTTP › builds, activates, seals and clones |
| Archive and reference restrictions | › keeps identities stable · HTTP › refuses archived references |
| Concurrency | DB › content waits for activation; concurrent drafts · HTTP › concurrent activations; concurrent boards |
| Owner, Staff with and without permission, DENY, revocation, learner, anonymous | `backend/test/taxonomy.int-spec.ts` › authorization |
| Validation, pagination, search, hierarchy | HTTP › validation; hierarchy and lifecycle |
| Audit consistency and rollback | HTTP › audit assertions; rolls back a failed clone |
| Rate tier, 429, per-action isolation, default limits unchanged | `backend/src/identity/rate-tier.spec.ts` · HTTP › answers 429 after 300 changes to one action |
| Taxonomy-only Staff cannot change shared categories or subjects (courses, tests and products unchanged, nothing audited) | HTTP › refuses every shared-catalogue change to Staff holding taxonomy.manage · cross-app › Phase 4 journey |
| Owner impact warning and acknowledgement, `in_use` still applies | HTTP › makes the Owner acknowledge the cross-module impact · UI › Owner acknowledgement test |
| Clone compatibility by programme, not category alone | HTTP › clones only published editions of a syllabus for the same programme |
| No new placements in retired or archived records; history readable | HTTP › accepts new placements only in an active edition |
| Selectors beyond the first page | HTTP › finds categories and paths by server-side search · UI › finds categories beyond the first page |
| UI rendering, permissions, forms, dependent selectors, states, server rejection, shared catalogue read-only for Staff | `frontend/src/features/taxonomy/taxonomy-admin.test.tsx` |
| Owner → syllabus → refresh → Staff invite → permitted edit → revoke → refused → learner refused | `tests/integration/identity.spec.ts` › Phase 4 journey |
