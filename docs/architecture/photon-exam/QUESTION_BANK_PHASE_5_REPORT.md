# Photon Exam central question bank: Phase 5

Branch `feature/question-bank`, from `origin/develop` at `947a420` (Phases 4 and 4.1 merged). The project owner reviewed the first version on 2026-12-20 and approved it on condition of the corrections in section 8. Nothing is merged or deployed. No persistent database was changed: every check ran on disposable containers.

This report covers what Phase 5 adds, the decisions behind it, how it was verified, and what is still open. Format support is stated per format in section 3; nothing below claims more than the tests show.

## 1. Rules this slice enforces

- **Identity and versions.** A question is one `question_bank_items` row (cohort `PHOTON`) with numbered revisions. A revision is edited only while it is a `DRAFT`. Once `PUBLISHED` its content, options, answer, solution, sources and images never change. A correction is a new revision; the old one becomes `SUPERSEDED` and stays readable. The database enforces this with triggers, not just the API.
- **Workflow.** `DRAFT → IN_REVIEW → APPROVED → PUBLISHED`. A reviewer can return `IN_REVIEW` or `APPROVED` work to `DRAFT` with a reason. A pending change to a published question can be `DISCARDED`. Archiving hides a question from institutions and future selection and keeps all history; restoring brings it back. At most one revision per question is open and at most one is published (partial unique indexes). The current pointer must name a published revision at commit (deferred constraint trigger).
- **Review integrity.** Submission records a SHA-256 digest of the canonical content, including the private answer and solution. Approval and publication recompute it and refuse if it changed.
- **Completeness before review.** Content, difficulty, a chapter, a valid option set, a correct answer (except descriptive), coverage of every blank, complete match pairs and a solution are all required. PASSAGE and CASE_STUDY need a passage; DIAGRAM and GRAPH need an image. Every problem is returned together as field errors.
- **Placement.** Every revision sits in an ACTIVE syllabus edition of its own category. It reuses Phase 4's `assertPlaceable`, and composite foreign keys keep a placement from crossing categories at the database level. A question's category never changes.
- **Permissions.** These reuse the existing keys:
  - `question.read`: browse and preview, never answers.
  - `question.answers.read`: view, set or change answers and solutions; every read is audited as `question.answers.read`.
  - `question.write`: create and edit drafts, submit, duplicate, discard.
  - `question.review`: approve and return; also requires `question.answers.read`.
  - `question.publish`: publish, which needs a sign-in within the last 10 minutes.
  - Archiving and restoring are **Owner-only** (an approved MVP decision; no new permission key). They need an Owner sign-in within the last 10 minutes, checked at the route, again inside the transaction, and by an explicit Owner check there (`403 owner_only`).

  The Owner holds every capability. Staff get their effective permissions; an explicit DENY wins. Every change re-checks the session and permissions inside its own transaction and writes both a `QuestionEvent` and an `AuditLog` row. Nothing grants permissions automatically.
- **Self-review.** Staff can never approve a revision they wrote or edited (`403 self_review`). The Owner can, but only by confirming it explicitly (`acknowledgeSelfReview`, otherwise `409 self_review_unconfirmed`). The approval event records `selfReview: true`.
- **Institutions.** They see only published, non-archived questions of their active licensed categories, and only while a subscription period is running. Every route re-derives this from the session: list, preview by id, editions, outline, facets and images. Anything outside the licence reads as not found. Responses never include answers, solutions or the `hasSecret` flag. Institutions get no administrative access, and administrators are not institutions (`403 institution_only`).
- **Images.** Images are identified by their bytes (PNG, JPEG, WebP or GIF; never SVG). Limits are 3 MB, 10,000 px a side and 40 megapixels. They are stored outside PostgreSQL behind a replaceable `MediaStorage` interface. Content refers to them only by asset id; base64 and URLs in content are refused. Responses are `private, no-store` and `nosniff`, with a `default-src 'none'; sandbox` CSP. Institutions receive only images used in a question or passage, never images used only in solutions.

## 2. What was added

**Database.** Migration `20261220000000_question_bank` is additive:
- New tables: `question_revisions`, `question_options`, `question_secrets` (answer and solution, kept apart from safe content), `question_sources` (PYQ: exam name, year, session, reference, original id), `question_passages` (versioned by family), `media_assets`, `question_revision_assets`, `question_passage_assets`, `question_events` and `question_search`.
- `question_search` is a projection of published, non-archived questions holding exactly what browsing needs, plus `sample_key` for Phase 6's constrained random selection.
- Its only change to an existing table: `question_bank_items` gains nullable columns and a `cohort` column (existing rows default to `LEGACY` and remain valid), and its unused legacy `type` and `prompt` columns become nullable.
- It adds CHECK constraints, triggers, `TRUNCATE` guards and narrowed `studyverse_app` privileges. Revisions cannot be deleted; passages, media and events are insert-only.
- Earlier migrations and their checksums are unchanged.

**API** (`backend/src/questions/`, OpenAPI regenerated):
- `admin/question-bank`:
  - Questions: list with server-side filters, search, sort and bounded pages; create; detail with versions and history.
  - Revisions: read; secret (audited); save draft; submit, approve, reject, publish, discard and duplicate.
  - Questions: start a new revision; archive; restore.
  - Passages: list, create and read.
  - Media: upload and read.
- `institution/question-bank`: questions (list with counts) and preview; licensed editions; outline; PYQ facets; media.
- The media upload route alone accepts a 5 MB JSON body. Everything else keeps the 100 KB limit.
- `MEDIA_STORAGE_DIR` (optional, absolute) enables filesystem storage. Without it, uploads and image reads return 503 and everything else works.

**Content model** (`question-content.ts`, `{ v: 1, blocks }`):
- Blocks: paragraph, math (LaTeX), list, table and image. Inline nodes: text with bold, italic, underline, superscript or subscript marks; inline math; and blanks.
- Validation is strict: exact keys and NFC text. C0/C1 control characters and bidi overrides are refused, while zero-width joiners are kept for Hindi and Kannada.
- Every LaTeX expression must parse with KaTeX 0.19.1 (`trust: false`, mhchem for chemistry). Commands that link, load, style or define macros are refused.
- The same JSON can drive the editor, the browser and, later, the PDF and presenter.

**Frontend:**
- `/admin/question-bank`: list and filters.
- `/admin/question-bank/new` and the edit form. Fields follow the requested authoring order: placement (category → syllabus edition → subject → chapter → topic) → format → structures → difficulty → passage → content → options → correct answer → solution → marks → PYQ and sources. Images are added inside any content block. A live preview sits alongside.
- `/admin/question-bank/[itemId]`: workflow actions by state and permission, the self-review confirmation, the recent-sign-in prompt, version history with old revisions viewable, the event timeline, and an audited "Show answer key".
- `/institution/question-bank`: filters for placement, difficulty, format, structure, PYQ exam and year, and text, with counts and a preview dialog. It is linked from the institution portal and header.
- A content block editor with an inline mini-markup and a snippet toolbar for fractions, roots, powers, Greek letters, scientific notation, chemistry, and super- and subscripts. A safe renderer (`ContentView`) inserts no markup except KaTeX's own output.
- Reusable parts for Phase 6: `useBankFilters`, `useBankSearch`, `BankFilters`, `BankQuestionList` (optional selection checkboxes) and `BankQuestionModal`.

**Passage groups.** A passage is immutable and versioned by family; each question revision is pinned to one version. `GET admin/question-bank/passages/:id` lists the family's versions and the question group: each question's newest and published revisions, with the version and order each uses. This is the foundation Phase 6 paper generation uses to keep related questions together. The passage picker offers **New version**, which never changes the version a published question uses.

**Backup and recovery.** A backup is a set of three files made by one command in the `postgres` container (`database/backup/`): the database dump, an archive of the media volume under the original storage paths, and checksums.
- `studyverse-restore-media` restores the media into a fresh volume and keeps every name and owner.
- `studyverse-verify-media` checks every recorded image's presence, size and SHA-256, and reports missing or corrupted ones.
- No Docker volume name is hard-coded: the media volume is also mounted into `postgres` at `/media`.
- The procedure is in the staging guide, sections 15 and 16, and `verify-backup-restore.sh` rehearses it end to end.

**Infrastructure.** Both Compose files add a `question-media` volume and `MEDIA_STORAGE_DIR`. The backend image creates that directory owned by `node`; it is the only writable path besides `/tmp`. `verify-compose.sh` checks this. The CI checksum list, the Compose migration list and the staging guide are updated. Coolify itself was not changed.

## 3. Formats and structures: what is complete

| Format | Authoring UI | Answer validation | Completeness | Preview | Tested end to end |
|---|---|---|---|---|---|
| Single correct | yes | yes | yes | yes | API (create, invalid edit, edit, review, publish, institution view) and browser journey |
| Multiple correct | yes | yes | yes | yes | API, the same path |
| Numerical (value, tolerance, unit) | yes | yes (decimal only) | yes | yes | API, the same path |
| Fill in the blank (`[[b1]]`) | yes | yes (per-blank accepted answers) | yes | yes | API, the same path |
| Match the following | yes | yes (pairs) | yes | yes | API, the same path |
| Descriptive (optional marking guide) | yes | yes | yes | yes | API, the same path |

Where rich content works, tested by the integration suite with representative synthetic content:

| Part | Formatted text, mathematics and chemistry | Images |
|---|---|---|
| Question stem | yes | yes |
| Answer options (and both match columns) | yes | yes ("graph" options are image options) |
| Correct answer | numerical value, unit and blank answers are plain text; the descriptive marking guide takes full content | marking guide only (treated as a solution image) |
| Detailed solution | yes | yes (never served to institutions) |
| Shared passage or case study | yes | yes |

The integration suite publishes an assertion–reason question, a statements question, a graph-option question, a diagram question, a chemistry fill-in-the-blank, a matching table and a descriptive question with a marking guide. It checks each stored and served exactly as authored.

Structures (assertion–reason, statement, diagram, passage, case study, graph) are independent tags that combine with any format, difficulty and PYQ metadata. Diagram and graph require an image before review. Passage and case study require a shared passage. There are no special assertion–reason or graph-option editors: those questions are written as text or images in the general editor. "Graph" options are image options.

## 4. Decisions and assumptions

1. **Reuse `question_bank_items` as the identity.** The legacy prototype rows stay valid under cohort `LEGACY`; no code used them.
2. **The answer and solution live in `question_secrets`.** Every safe view comes from queries that never select that table, so a missing filter cannot leak a key.
3. **A solution is required before review**, matching CLIENT_CLARIFICATIONS on worked solutions. A chapter is required before review; a topic stays optional.
4. **Owner self-approval** is allowed only with explicit confirmation, as the brief specifies as the audited MVP default. Staff self-approval is forbidden, and anyone who edited the revision counts as a contributor.
5. **Uploads travel as base64 in JSON** on one route with its own parser, so the existing guard (Origin, `X-StudyVerse-Request`, JSON only) applies unchanged. Bytes are decoded and verified before storage, and only the asset id ever enters content. The 5 MB body allows a 3 MB image plus base64 overhead.
6. **Institution search uses `question_search`.** One indexed table holds only published facts, which keeps queries fast and confidential at once. Publish, archive and restore maintain it in the same transaction.
7. **Text search** uses PostgreSQL `to_tsvector('simple', …)` with prefix terms. Each search word must match the start of a word, so Hindi and Kannada match whole or leading words. There is no stemming or transliteration.
8. **PYQ exam names match exactly** (whitespace normalised). Facets list the names in use, so the browser offers only existing values.
9. **Media storage is the local filesystem** in a Docker volume. Object storage (for example S3-compatible storage) would replace `FilesystemMediaStorage` without schema changes.
10. **Archiving and restoring are Owner-only for the MVP** (approved at review). Staff with `question.publish` publish but cannot archive or restore.
11. **Whole-word and prefix search is accepted for Hindi and Kannada in the MVP** (approved at review). There is no stemming, transliteration or other search engine.
12. **The 500,000-question benchmark is the accepted baseline** (approved at review). There is no Redis, Elasticsearch or further optimisation.

## 5. Verification

All runs used disposable containers (`sv-qb-pg` PostgreSQL 18.7 on 127.0.0.1:55433, `sv-qb-mail` Mailpit) and throwaway secrets. Final gates ran on 2026-12-20 against the final code.

The Mac went to sleep twice during the final gates (on battery, and with the lid closed). This interrupted the browser, cross-app and backup runs with network-suspended errors and timeouts. Each affected gate was rerun with the machine awake and passed; nothing was skipped or weakened.

| Check | Result |
|---|---|
| Backend typecheck, oxlint (type-aware), Prettier | clean |
| Backend unit (`npm test`, includes OpenAPI contract) | 304/304 (286 before this phase) |
| Backend integration (`npm run test:integration`, real PostgreSQL 18.7) | 309/309 across 22 files (275 before this phase) |
| Question bank integration suite alone | 34/34 |
| Frontend typecheck (with `next typegen`), ESLint | clean |
| Frontend unit (`vitest`) | 603/603 (585 before this phase) |
| Frontend production build | succeeds; the four new routes are listed |
| Cross-app browser journeys (`tests/integration`, institutional edition) | 6/6: the Owner setup project, four identity journeys and the independent question bank journey. The question bank journey also passes run on its own (6 s, no waiting). |
| Learner-edition browser journeys | 2/2 |
| Migrations on an empty database | all six apply; `prisma migrate diff` reports no drift |
| Upgrade from the develop baseline | develop's five migrations applied by `prisma migrate deploy`, legacy `question_bank_items` and options rows inserted, then this branch deployed. The five baseline checksums are unchanged and there is no drift. The legacy row becomes cohort `LEGACY` and the app role can still edit and delete it. |
| CI checksum list | all six verify; the five earlier migration files are byte-identical |
| Prototype end-to-end (`frontend`, Playwright) | 231/231, including the route audit over the four new routes |
| Local Compose stack (`verify-compose.sh`, isolated project, throwaway secrets) | passed: images, six migrations, writable media volume (and read-only code), identity journey, restart persistence, graceful shutdown |
| Failed-migration handling (`verify-migration-failure.sh`) | passed |
| Staging Compose stack on disposable containers (`verify-staging-compose.sh`) | passed |
| Database and media backup and restore (`verify-backup-restore.sh`) | passed (section 8) |
| Compose syntax | `compose.yaml` valid; `compose.staging.yaml` valid apart from the pre-existing Coolify-only `exclude_from_hc` key |

The question bank integration suite (`backend/test/question-bank.int-spec.ts`) covers:
- **Creation and validation:** creation and field-level validation, including HTML, unknown blocks, `\href`, unparseable LaTeX, bidi and control characters, base64 images, unknown formats, structures, difficulties and languages, bad marks, answers that reference no option, and malformed PYQ data. It also covers all six formats with independent structures, and mathematics, chemistry, Hindi, Kannada and NFC.
- **Placement:** cross-category placement at version, offering and chapter level; inactive editions; unknown categories.
- **Workflow:**
  - The full path: immutability while in review and once published, new revisions copied from the published one, and superseded history.
  - Completeness errors and duplicate options.
  - Rejection with a reason, stale `expectedEdit` and invalid transitions.
  - Discard, duplicate, archive and restore, with projection upkeep.
- **Recent sign-in and concurrency:** recent sign-in for publish and archive; racing edits and racing publications (exactly one wins); refusing publication after the edition is retired, with nothing changed.
- **Permissions:** missing permissions, DENY (including flipping a held grant to DENY), answers kept behind `question.answers.read` while writers keep the stored key, Staff self-review refused while another reviewer may approve, and institutions and administrators kept apart.
- **Institutions:**
  - Only published questions of licensed categories; no answer, solution or `hasSecret` in list or preview.
  - Direct ids outside the licence return 404, including editions, outline and facets.
  - A pending revision does not leak, and archiving removes the question.
  - Filters for placement, difficulty, format, structure, PYQ yes/no, exam, year and text (Hindi and Kannada included), with sorting, pagination and bounds.
  - No licence, an expired period, no period, suspension, and cancellation (access ends at once).
- **Images:**
  - Type detection by bytes, deduplication, SVG and mislabelled files, and strict base64. The upload route's larger body limit does not loosen the global one.
  - Private headers. A solution-only image is hidden from institutions and from readers without answer access, and archiving hides its prompt images.
  - A failed storage write leaves no database row.
- **Passages:** shared, versioned and confined to their category.
- **Database rules:**
  - Published content, options and key cannot change; revisions cannot be deleted; events and media are immutable; truncation is blocked; the category is immutable; the published pointer cannot be lost.
  - Cross-category foreign keys; one open revision; inserts only as a draft; the current pointer is checked at commit.
  - The SVG MIME type is refused.

The browser journey `the Owner authors, reviews and publishes an MCQ; only a licensed, subscribed institution finds it (Phase 5)` follows the brief's path:
1. The Owner writes a single-correct MCQ in the creation form. The live preview shows rendered mathematics and the key.
2. The Owner saves the draft, submits it, confirms self-review, approves and publishes.
3. A NEET-licensed institution with a running period finds the question by search and previews it with no key or solution; its API response contains neither.
4. An institution licensed only for JEE gets 404 by id and no search results.
5. Cancelling the first institution's period returns 403 at once, and the page explains why.

The journey waits out the 240 requests/minute per-IP window first, and it continues the Owner's session from the previous test: the per-address sign-in limit of 5 per 15 minutes is already used by the earlier journeys. Neither limit was relaxed.

### Performance (500,000 questions)

The data set is 500,000 published questions:
- 4 categories, 24 subjects, 960 chapters and 4,800 topics.
- All six formats, three difficulties and three languages.
- One in three questions is a PYQ.
- 1,000,000 options, a secret per question, and the search projection.

It was loaded on a disposable database with triggers bypassed for speed (CHECK constraints still applied); the load took 75 s. The database is 1.6 GB, of which `question_search` is 352 MB and `question_revisions` 575 MB. The scripts and every plan (`EXPLAIN (ANALYZE, BUFFERS)`) are in [`benchmarks/`](benchmarks/question-bank-500k-plans.txt). The machine was Docker Desktop on macOS with default PostgreSQL settings.

| Query (as the services build it) | Plan | Time |
|---|---|---|
| Institution count, two licensed categories (250k rows) | index-only scan | 12 ms |
| Institution first page, newest first | parallel scan + top-20 sort | 24 ms |
| Institution deepest allowed page (offset 10,000) | parallel scan + sort | 28 ms |
| Chapter + difficulty + format | bitmap on placement index | 0.5 ms |
| Difficulty × format counts | index-only scan | 15 ms |
| PYQ exam + year | GIN on `pyq_keys` AND category | 6 ms |
| Rare words, prefix search | GIN full text | 0.7 ms |
| A word in every row, counted | bitmap over 250k rows | 220 ms (worst case) |
| Structure filter | GIN on `structures` | 26 ms |
| Phase 6 preparation: 10 questions of a chapter by `sample_key` | bitmap on placement index | 0.3 ms |
| Admin count, everything | parallel hash join | 144 ms |
| Admin first page of a category, recently changed | backward index scan | 0.2 ms |
| Admin status filter (drafts) | partial index | <0.1 ms |
| Admin word search | GIN full text | 3 ms |
| Admin PYQ year | index on sources + join | 36 ms |
| Hydrating a page's options (20 revisions) | index scans | 26 ms |

Every list is paginated, with at most 50 rows and an offset of at most 10,000. Hydration loads one page by id in a fixed number of queries; there are no per-row queries.

Two shapes are slower:
- A search word present in nearly every question, counted over a large licence: 220 ms.
- The unfiltered admin count: 144 ms.

Neither needs a new service. If production data shows them, the options are an estimated count for very broad searches and a minimum search-term length.

## 6. Manual acceptance checklist

Use the local Compose stack after applying this branch's migration to a disposable or local development database. Do not apply it to staging or production until approved.

1. **Owner sign-in:** `/admin/login` with password and passkey. **Question bank** appears in the admin navigation.
2. **Create:** **New question**. Choose category, syllabus edition, subject and chapter. Pick Single correct, Medium.
   - Type text with `$\frac{1}{2}$`, `H_{2}O` and `$\ce{2H2 + O2 -> 2H2O}$`, and check the rendered preview.
   - Fill four options and mark one correct. Add a solution, marks and a PYQ source (NEET, 2023).
   - **Create draft**: the detail page shows Draft, revision 1 and a CREATED event.
3. **Images:** edit the draft and add an Image block. Upload a PNG and add alt text, then save. The image shows in the preview. Uploading an SVG or a renamed text file is refused.
4. **Review:**
   - **Submit for review**. Editing is no longer offered.
   - **Approve** asks you to confirm self-review; confirm it.
   - **Publish**. If more than 10 minutes have passed since sign-in, you are asked to sign in again.
5. **Immutability:**
   - **Edit (new revision)** opens revision 2 as a draft.
   - Change the wording and save; revision 1 still shows the old text under **Versions**.
   - **Discard change** returns to revision 1.
6. **Answer key:** **Show answer key** reveals the key and solution. The audit log has a `question.answers.read` entry.
7. **Staff:**
   - Invite a Staff member with only **Browse questions (no answers)**. They can list and preview, but cannot create, see keys, approve or publish.
   - Add **write** and **review** for them. They cannot approve their own submission.
8. **Institution:**
   - License an institution for the question's category, with a running period, and sign in as it.
   - **Browse questions**: filter by chapter, difficulty, format, PYQ exam and year, and search a word. The preview shows no answer or solution.
   - Opening `/api/v1/institution/question-bank/questions/<id>` for a question of another category returns 404.
9. **Access ends:** cancel the institution's period or suspend it. The question bank page reports the inactive subscription, or the session ends.
10. **Archive:** as the Owner, archive the question. It disappears from the institution browser and its history remains. **Restore** brings it back. A Staff member with the publish permission sees no Archive or Restore button, and the API refuses them (`403`).
11. **Languages:** create a Hindi or Kannada question. It renders correctly, and searching a whole word from it finds it.
12. **Passages:** create a passage, use it in two case-study questions and publish both. Then use **New version** to correct the passage text. Both published questions still show the original text until one of them is revised to use the new version and republished.
13. **Backup and restore:** on a disposable stack, follow the staging guide sections 15 and 16. Make a backup set, restore it into a fresh stack, and run `studyverse-verify-media`; it reports every image present. Then delete one image file and run it again; it reports that image as missing.

## 7. Open items

- **Not done in this phase** (out of scope per the brief): bulk import, OCR, AI, paper generation and random selection (only the `sample_key` and indexes are prepared), PDF and presenter output, and Photon Expert.
- **Applying the migration** to staging or production needs your approval and a pre-deployment backup.
- **Editor limits:**
  - The mini-markup editor is functional but basic: there is no WYSIWYG, and tables are pipe-separated text.
  - There are no special editors for assertion–reason or graph options.
- **Hindi and Kannada search** matches whole and leading words only (`simple` configuration), with no stemming. This limitation is accepted for the MVP.
- **Staging backups** move to the new backup command at the next deployment. Until then, the existing scheduled `pg_dump` task covers only the database. Update the scheduled task as in section 15 when deploying this branch.

## 8. Review corrections (2026-12-20)

The project owner reviewed the first version and approved it for commit, push and a pull request into `develop`, on condition of these corrections.

| Item | What changed | Evidence |
|---|---|---|
| Owner-only archive and restore | The route needs a recent Owner sign-in; the transaction re-checks it and also checks `actor.owner` (`403 owner_only`). The admin screen shows the actions only to the Owner. | The integration test publishes as Staff, which is allowed, then has Staff archive and restore, which return 403 with no history written. The Owner archives and restores, both audited, and a stale Owner session gets 401. Frontend tests confirm Staff see Publish but no Archive or Restore, and the Owner sees Archive. |
| Hindi and Kannada search | Whole-word and prefix matching accepted and documented (sections 4 and 7). | Integration filter test with Hindi and Kannada words. |
| Performance | The 500,000-question benchmark is the accepted baseline. | Section 5. |
| Media backup and recovery | Backup sets with database, media and checksums. A media restore that keeps names and owners, and a verifier that reports missing or corrupted images. Staging guide sections 8, 15 and 16. | `verify-backup-restore.sh` covers all nine required checks on two disposable stacks: questions with images in stems, options, passages and solutions are published and backed up, then copied off-stack with checksums. The set is restored into a fresh stack, and all images are confirmed present and rendering in the browser for the Owner and the institution. Access is checked for licensed and unlicensed institutions and anonymous users, and a missing and a corrupted image are each reported by id and path. |
| Shared passages | Passage detail returns the family's versions and the question group (version and order per question). The picker offers **New version**. | The integration test publishes two questions on version 1, then adds version 2. Neither published question changes. One question adopts version 2 through its own reviewed revision, its history still names version 1, the group lists both questions with the right versions and orders, and the database refuses an update to a passage. |
| All six formats | Each goes through create, an invalid edit (refused), an edit, review and publication, with mathematics in stems and options, images in stems and options, a solution with mathematics and an image, and passages. | The integration test covers assertion–reason, statements, graph options, a diagram, chemistry blanks, a matching table and a descriptive question with a marking guide. Prompt and option images are served to the institution; solution and guide images are not; and words found only in solutions are not searchable. |
| Publication and versioning | No code change needed. | Existing tests: independent draft revisions, an unchanged published revision, no leak of the replacement, supersession with history kept, archive and restore with history, and racing edits and publications. |
| Answer confidentiality | No code change needed; tests extended. | Institutions get 403 on admin question, revision, secret, draft and passage routes, and 404 for revision ids on the browser route. No answer, solution, `hasSecret` or digest appears in list, preview or facets, nor in the rendered page in the browser journey. Staff without answer access get 403 on the key, and a stale Staff sign-in gets 401 on publish. |
| Browser test independence | A Playwright setup project (`owner.setup.ts`) spends the Owner's one-time setup code. It saves the passkey and one Owner session under git-ignored `test-results/`. The question bank journey is its own file and depends only on that project. | It passes alone and in the full suite. The only wait is the per-address window of 240 requests a minute, and it happens only when an earlier suite in the same run used it (`freshRateWindow`, documented in `owner.ts`). Every request reaches the API from one loopback address, so separate addresses cannot isolate the suites. |

