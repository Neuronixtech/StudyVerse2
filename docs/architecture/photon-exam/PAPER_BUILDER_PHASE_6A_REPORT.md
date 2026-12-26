# Phase 6A · Manual examination papers

## Implementation and baseline

Institutions can compose, save, reopen, rename, discard and preview manual examination drafts. Each selection pins a bank revision. The existing question browser provides paged search, passage-aware rich content, filters and private media. The paper service owns the layout, scoring, draft lifecycle and access checks.

Work began from a clean checkout. The fetched `origin/develop` at `d5baeab` contains Phase 5 through PR #8 and includes `000c862` in its ancestry. The implementation is on `feature/paper-builder`. Application packages and runtime dependencies are unchanged.

## Storage and lifecycle

Migration `20261221000000_paper_builder` adds three tables within one PostgreSQL transaction.

| Table | Responsibility |
|---|---|
| `exam_papers` | Institution, category, syllabus edition, subject scope, examination details, creation method, aggregate marks and count, edit counter and timestamps |
| `paper_sections` | Ordered section headings, instructions, offering, format, default marks, negative marks and optional answer count |
| `paper_placements` | Ordered position, section, logical question, exact revision and optional marks override |

The composite revision foreign key ties each placement to its logical question. The primary key prevents a second placement of that question anywhere in the paper. A unique paper-wide position in the range 0–299 enforces the size limit in PostgreSQL. A placement trigger checks the revision against the paper's category and edition. The pinned revision identifies an immutable passage version.

The application creates drafts with edit 1. A successful save replaces the ordered layout in one transaction and increments the edit. A stale save or discard returns HTTP 409. Discard removes the draft and its child rows. The existing append-only audit log records create, update and discard with the session actor and paper ID. Saving and previewing produce no usage-history entry, publication, output document or learner attempt.

## Institution API

All paths below are relative to `/api/v1`. The checked-in OpenAPI contract describes the payloads. The API represents marks and deductions as integers in **hundredths of a mark**.

| Method and path | Behaviour |
|---|---|
| GET `institution/papers?offset=0` | Lists 20 entitled, institution-owned drafts per page in descending modification order |
| POST `institution/papers` | Creates a manual draft for a licensed category and active edition, with `expectedEdit: 0` |
| GET `institution/papers/:id` | Returns examination details, ordered sections, current eligibility, safe question content and shared passages for editing or preview |
| PUT `institution/papers/:id` | Validates and saves a complete draft layout against the supplied edit counter |
| POST `institution/papers/:id/discard` | Removes the owned draft if its edit counter still matches |

The existing category endpoint supplies the active syllabus, board, academic level and offerings. The syllabus determines the programme. The bank list accepts an additional bounded `offeringIds` filter for multi-subject papers. An empty paper subject selection includes all offerings of its edition.

## Authorization and eligibility

Every entry point derives the institution from its authenticated session, checks its subscription and restricts access to current category grants. Writes use `InstitutionAccess.write`, which locks and rechecks the account and institution in the business transaction. The existing browser guard enforces origin, request-header, rate and cache controls. Draft updates and deletion require a matching owner, licensed category and edit counter. Selected bank items are locked during save to serialize eligibility decisions with archival and publication.

An archived or superseded question keeps its pinned placement. Reopening returns an unavailable indicator and withholds its prompt. The editor can retain, remove or explicitly replace that placement. A retired edition remains identifiable on its draft. Its question pool is closed to new placements. Cancellation, expiry, suspension and category revocation deny access. Renewal restores a draft when the institution and its category are again eligible.

The public projection includes prompt, options and passage content. Answer keys, solutions and source-year remarks are excluded from paper responses. Images use the existing institution media route, including its licence and prompt-use checks.

## Frontend and marking rules

The institution portal links to `/institution/papers/new` and `/institution/papers`. Saved drafts have `/institution/papers/[id]/edit` and `/institution/papers/[id]/preview` routes. The editor keeps selections while filters and pages change. Sections and passage groups move with keyboard-operable controls. Save reports success after the transaction commits. A stale edit offers an explicit reload. The browser preview uses the profile name, the pinned syllabus and the mandatory Photon Educare footer.

Each independently selected bank question counts once. A passage contributes zero extra questions. For an answer-all section, the maximum is the sum of the effective marks. For an answer-any section with more placements than required answers, all choices must have equal effective marks. Its maximum is answer count multiplied by that mark. Negative marks describe deductions and do not reduce the attainable maximum. For the 10/8/5 example, the editor shows 23 presented, 18 to answer and 40 marks. Missing titles, empty sections, an unmet answer count or a mismatch with the declared maximum are draft issues. Duplicate placements, incompatible questions, invalid mark values and ambiguous optional scoring reject the mutation.

## Performance

The question picker requests 20 rows at a time, debounces text search by 300 ms and retains only the active result page and selected placement metadata. Selecting, moving and reordering questions are local operations. Explicit save sends configuration and revision IDs, uses batch validation and inserts, and returns a compact acknowledgement. The library reads stored totals without loading questions. The detail endpoint batches the public revision projection and returns each shared passage body once.

On disposable PostgreSQL 18.7 and Node 22.23.5, a local HTTP fixture with 300 distinct short descriptive questions in two sections took **39 ms to create** and **16 ms to reopen**, with a **148,899-byte** detail response. This is a single loopback observation with a small synthetic bank. Large images, long prompts, concurrent tenants and production latency were outside that measurement. Phase 5's separate 500,000-question search plans remain in the benchmarks directory.

## Implementation verification

Verification used the repository's Node 22.23.5, installed lockfile dependencies, PostgreSQL 18.7, Mailpit 1.27.8 and Chromium. All database-backed runs targeted isolated, password-protected loopback test databases under temporary storage.

| Gate | Result |
|---|---|
| Backend unit and HTTP contract | 309 passed, including exact optional scoring, duplicate logical identities, passage grouping and 300/301 boundaries |
| PostgreSQL integration | 312 passed, including migrations, schema drift and privileges, transaction limits, identity, taxonomy, question bank, protected media and paper drafts |
| Frontend unit and component | 605 passed, including route inventory, Hindi and Kannada passage preview, missing questions, numbering and optional marks |
| Institutional browser suite | 6 passed, covering Owner publication, institution selection, save/reopen, movement and replacement, preview confidentiality, tenant isolation, cancellation, renewal, rename, removal and confirmed discard |
| Learner browser regression | 2 passed |
| Frontend Chromium regression | 231 passed |
| Static checks | Backend and frontend lint, TypeScript, production builds, backend format, Prisma validation and formatting, integration runner type checking and all seven migration checksums passed |


The migration recovery regression deliberately collides with a table in a new schema, verifies PostgreSQL rolled back earlier DDL, clears the collision and applies the same SQL successfully. A separate test forces the audit insert to fail after a draft layout replacement and verifies that the saved title, edit and placements survive. The staff permission regression now locates its fixture through the existing paginated list API, so it can run after suites that created more than 50 staff records.



## Manual acceptance checklist

- Sign in to a licensed institution. Confirm only its active categories and published syllabus choices appear.
- Choose an edition, assign subjects and set a title, duration, date and instructions. Confirm board, level and edition in preview.
- Build answer-all and answer-any sections. Override one optional question's marks and confirm the ambiguous save is refused.
- Filter and paginate while selecting questions. Reorder a section, a passage group and a question within that group. Move the group to a compatible section.
- Save, reload, rename, replace a question and preview. Check rich content, protected images, language scripts, numbering and the footer.
- Open two editors. Save the first, then save or discard from the second. Confirm the first edit survives.
- Archive or supersede a selected question. Confirm the original placement is marked unavailable. Restore the licence after cancellation and verify the saved paper.
- Confirm another institution cannot list, read, edit or discard the paper. Cancel and confirm each destructive dialog separately.

## Decisions and dependencies

Phase 6A supports one active syllabus edition per new draft. It fixes the category and edition after creation and permits incomplete details. It uses the institution name for branding because the current profile has no custom logo or brand settings. The fixed-precision scale supports two fractional digits. One paper can contain up to 100 sections and 300 placements. The existing request body size bound also applies to long instructions.

Phase 6B can reuse placement validation, eligibility and scoring. Random or Expert creation will need its own creation policy. Finalization will need a transactional eligibility recheck, immutable layout and content snapshots, and usage recording at the agreed lifecycle event. Sets, documents and classroom copies need their own identities and authorization. Browser preview currently creates no downloadable artifact.

## Focused acceptance and coverage

The six implementation gates above total **1,465** reported cases. Relative to Phase 5's 1,455, five new cases are in `backend/src/papers/paper-rules.spec.ts`, two in the institution paper block of `backend/test/question-bank.int-spec.ts`, one in `backend/test/schema/migration.int-spec.ts` and two in `frontend/src/features/papers/paper-preview.test.tsx`. The gateway runs repeat some of the same journeys and are counted separately.

Existing tests extended include the Owner-to-institution journey in `tests/integration/question-bank.spec.ts`, the frontend route inventory, migration bookkeeping, constraint and privilege expectations. The paginated staff lookup is a fixture correction. The acceptance pass adds assertions to the browser journey and the Compose shell gate.

| Requirement | Regression and observable result |
|---|---|
| Incomplete save and reopen | Browser journey creates an untitled draft with fewer questions than required, checks issues and reads the saved edit. The editor also reopens a multi-section draft through the library. |
| Section creation, ordering, replacement, removal and cross-section movement | Browser adds a section, moves it up, saves, checks the first section on reopen, reorders questions, replaces a selection, moves it and previews. It then removes a placement and discards the draft. |
| Duplicate logical question across sections or revisions | HTTP integration rejects a repeated pin in another section. Scoring rejects distinct revision IDs with one item ID. The browser journey submits the old and newly published revisions together. |
| Exactly 300 and 301; expiry and suspension | HTTP integration publishes 301 fixture questions, saves and reads 300, rejects 301, waits for expiry, renews and suspends the institution. Database still contains edit 1 and 300 placements. |
| Questions presented versus required, optional maximum, decimals and ambiguous marks | Scoring uses 23 presented, 18 required, 40 marks, then checks hundredths and rejects unequal optional choices. Preview checks 1.25 marks and one shared passage. HTTP rejects negative marks. |
| Shared passage grouping and order | Scoring rejects split groups. Preview checks independent numbering, single rendering of a shared passage, and handling an unavailable first question. Chromium reverses two questions inside a shared passage, moves the group to another section, saves, checks the precise revision order and confirms one passage in preview. |
| Publication after saving; archived selections | Browser publishes revision 2, reopens the original pin with its content withheld, then explicitly saves the successor. HTTP integration archives a selected question, reopens and retains the unavailable pin. |
| Concurrent/stale edits and rollback | Two HTTP updates with the same counter yield one success and one conflict. A forced failure of the final audit insert preserves the previous title, edit and placement. |
| Cross-institution access, cross-category placement and grant removal | Paper integration checks another institution's read/discard, a foreign category revision, and read/discard after grant revocation. The browser also requests the paper as a second institution. |
| Subscription changes while editing | HTTP tests expiry on save. Browser cancellation closes the preview and renewal reopens the same paper. |
| Answers and solution media | The browser checks response and preview confidentiality. Question-bank media integration allows licensed published prompt images, denies solution images, and checks secret routes. The paper uses that same media endpoint. |
| Filtering, counts, visibility, unsaved changes, rich preview | Chromium selects while filtering, clears the filter and checks retained selection, verifies the running total, cancels dirty navigation and opens a numbered preview with KaTeX, a decoded protected image, a table and the Photon Educare footer. |

## Manual testing on the existing local Compose project

Run these commands from the repository root on `feature/paper-builder`. Defaults below assume the institution edition and the normal local project. Check the project and the published gateway port first.

```sh
git branch --show-current
docker compose ls
docker compose ps -a
docker compose port caddy 8080
docker compose build migrate backend frontend
```

Building the three images is sufficient preparation without changing your database. Both application images need rebuilding when coming from Phase 5. The new backend requires migration `20261221000000_paper_builder`. With the existing local PostgreSQL container running, this read-only query shows whether it has already completed. Substitute your configured database name if you changed the default.

```sh
docker compose exec -T postgres psql -U postgres -d studyverse -Atc "SELECT migration_name,finished_at FROM _prisma_migrations ORDER BY migration_name"
```

**Only when you approve upgrading your existing local database**, run the following yourself. Compose uses your existing named volumes. The migration job applies pending migrations. The final command brings up the rebuilt applications and gateway. Startup alone can invoke the migration dependency, so leave this entire block until you are ready.

```sh
docker compose up -d --wait postgres
docker compose run --rm --no-deps migrate
docker compose up -d --wait --wait-timeout 240
docker compose ps -a
curl -fsS http://localhost:8080/api/v1/health/ready
```

If the published port differs from 8080, substitute that port in every app URL. Use the configured mail inbox if your local setup overrides Mailpit.

1. Sign in as the existing Owner at `http://localhost:8080/admin/login` using the Owner password and passkey. On a fresh database, use the first-Owner procedure in [the backend runbook](../../runbooks/backend.md#first-owner). The initial sign-in consumes the enrollment code.
2. Open `http://localhost:8080/admin/taxonomy`. Use an active exam category (for example, NEET), Biology subject, programme, 2026–27 syllabus, and an active edition with Biology offered and a Cell biology chapter. Configure board and level if appropriate. A draft edition cannot supply the picker.
3. At `http://localhost:8080/admin/question-bank/new`, author three distinct questions for this category, edition, subject and chapter. Include a question with an equation and a table or prompt image. Supply the answer and solution as required by the format. Submit, review, explicitly acknowledge self-review if applicable, then publish each.
4. At `http://localhost:8080/admin/institutions`, use an active institution or create and invite one. Grant the exact category and an active subscription period covering today. For a new invitation open the email in `http://localhost:8025` and set the institution password. Use a separate browser profile for the institution. A second licensed institution is needed only for the tenant-isolation check.
5. Sign in at `http://localhost:8080/login`. Open `http://localhost:8080/institution/papers/new`. Choose the licensed category and published edition. Save an incomplete draft, then reopen it at `http://localhost:8080/institution/papers`.
6. Name it **Cell biology practice**, set duration to 30 minutes and maximum to 4.50. In Section A choose one question worth 2 marks. In Section B choose two others worth 2.50 each and enter 1 for **Questions to answer**. Expect **3 presented · 2 to answer · 4.5 marks**. An unequal marks override in Section B should flag ambiguous scoring.
7. Clear the override, reorder a question, save and preview. Confirm numbering, institution name, exam details, section order, equation, table/image and footer. Copy the browser's actual draft URL to reopen it. The routes are `/institution/papers/<paper-id>/edit` and `/institution/papers/<paper-id>/preview`.

## Final acceptance results and handoff

| Gate | Final result |
|---|---|
| Fresh local Compose | Passed. Fresh project volumes, seven completed migrations, healthy backend and frontend, Caddy health/API/static routing, Owner passkey enrollment, institution login and paper journey. All seven Chromium cases passed after the final fix. |
| Draft restart persistence | Passed. The gate compares the saved paper row, ordered section and pinned placement before and after backend shutdown, PostgreSQL restart and stack startup. |
| Staging configuration on local Docker Desktop | Passed after the final fix. Two HTTPS gateway tests and six identity/institution tests passed. Backup, restore to a different database, application switch, restart and redeploy all passed. |
| Failed migration | Passed. Invalid migration credentials caused Prisma P1000 and prevented backend startup. |
| Upgrade from Phase 5 | Passed. Six original migrations were deployed to a separate scratch database. A board inserted before the upgrade retained its ID, the seventh migration completed and the paper table opened empty. |
| Browser and frontend checks | Desktop editor at 1280 × 900 and mobile preview/editor at 390 × 844. Frontend unit/component tests 605/605, frontend lint and typecheck, and integration typecheck passed. |
| Remaining sign-off | Personal walkthrough on the retained disposable stack. Browser evidence covers Chromium desktop and mobile viewport emulation. Physical devices and other browser engines were outside this acceptance run. |

**Issues addressed.** Shared-passage action buttons previously widened a 390 px editor to 458 px. Wrapping the control row fixes the overflow. A browser regression exercises the actual group controls and checks the width. The restart gate previously compared only user counts. It now also checks persisted paper data. The browser fixtures now exercise incomplete drafts, revision supersession, duplicate revisions, filter retention, cancelled navigation, images, math and tables.

**Files changed during focused acceptance:** `frontend/src/features/papers/paper-editor.tsx`, `tests/integration/question-bank.spec.ts`, `infrastructure/scripts/verify-compose.sh` and this report. The uncommitted Phase 6A implementation also includes the Prisma schema and migration, backend papers module and question-bank contract, institution routes and editor, corresponding tests, CI migration checksum and architecture decision record. Use `git status --short --untracked-files=all` to include the new files in a handoff review.

**Disposable acceptance stack.** Manual acceptance can run on an isolated Compose project with throwaway settings. It never uses the developer project, its volumes or the root `.env`. From the repository root:

```sh
umask 077
work="$(mktemp -d)"
for key in POSTGRES_PASSWORD STUDYVERSE_MIGRATOR_PASSWORD STUDYVERSE_APP_PASSWORD AUTH_AUDIT_KEY; do
  printf '%s=%s\n' "$key" "$(openssl rand -hex 32)"
done >"$work/settings"
# Pick free loopback ports; the developer stack keeps its defaults.
printf 'STUDYVERSE_DATABASE=studyverse_test\nWEB_PORT=42880\nMAILPIT_PORT=42825\nADMINER_PORT=42881\n' >>"$work/settings"
project="sv-accept-$(openssl rand -hex 6)"
dc() { docker compose --env-file "$work/settings" -p "$project" "$@"; }
dc up -d --build --wait --wait-timeout 300
# First Owner, as in the backend runbook: the enrollment code is shown once, then deleted.
read -rs -p "Owner password: " owner_password; echo
printf '%s\n' "$owner_password" | dc exec -T backend node dist/identity/bootstrap-owner.js \
  --email owner@example.test --name Owner --enrollment-file /tmp/enrollment
dc exec -T backend cat /tmp/enrollment && dc exec -T backend rm /tmp/enrollment
```

Then follow steps 1–7 above with `http://localhost:42880` as the origin; the inbox is at `http://localhost:42825`. Keep `$work/settings` and the project name for as long as the stack is needed, and never commit them.

- **Status:** `dc ps -a`
- **Stop, keeping the drafts:** `dc stop`
- **Start again:** `dc up -d --wait`
- **Rebuild only the frontend after a source change:** `dc build frontend && dc up -d --no-deps --wait frontend`. This leaves the database, backend and gateway running.
- **Remove everything, including its data:** `dc down --volumes --rmi local`, then `rm -rf "$work"`.

**Retained demo stack.** Before manual acceptance, the retained demo's backend and frontend were checked against the final source. Every compiled backend file is identical to a fresh compile. The frontend predated the final mobile fix, so only its container was rebuilt (`--no-deps`). Its editor bundle is now byte-identical to a build of the current source.

After the rebuild, a read-only browser check passed at 390 px: institution sign-in; all three drafts listed with unchanged counts and edit numbers; shared-passage controls within the viewport; no horizontal overflow in the editors or previews; reordering inside a passage group; and previews with the footer, decoded images, one shared passage and no answers or solutions.

## Checkpoint verification, 23 December 2026

The tables above record the earlier acceptance runs. This run supersedes their counts. Every gate below ran on one unchanged working tree with Node 22.23.5, on disposable containers, before the commit.

| Gate | Result |
|---|---|
| Migration checksums, lint, format, types, Prisma validation | Passed for backend, frontend, the browser runner and the CI list of seven migrations |
| Backend unit and HTTP contract | 309 passed |
| Backend integration, PostgreSQL 18.7 | 312 passed |
| Frontend unit and component | 616 passed |
| Frontend Chromium | 231 passed |
| CI browser step, run locally from the workflow file | Institution suite 6 passed, learner suite 2 passed |
| Compose startup, routing, journey and restart persistence | 7 browser cases and all shell checks passed |
| Failed migration | Passed. The backend never started |
| Staging simulation | 2 gateway and 6 identity cases, backup, restore, switch and redeploy passed |

No test was skipped. These are local runs. Hosted GitHub Actions has not run on this branch, because the workflows start on pull requests and on pushes to `main` and `develop`.

**Section ownership.** A question placed in one section is disabled in every other section's picker, which names the section that holds it. It can be removed only from its own section, and is then offered to the others. Component tests cover renamed, reordered and same-named sections, superseded revisions and shared passages. The browser journey checks the lock at 1280 px and 390 px, after reordering, saving and reloading.

**Type-to-search category.** The browser journey selects an existing category through the search field. It also adds a category that is not in the catalogue, creates its first programme from the syllabus form, and confirms that the values already typed are kept.

**Question images in CI.** The browser step creates its own `MEDIA_STORAGE_DIR`, exercises a protected image, and removes the directory on exit. Forcing the step to fail kept the non-zero exit code and left no directory behind.

**Test dependency.** Every browser suite depends on the `owner-setup` project, which spends the Owner's one-time enrollment code. The question bank suite waits for a fresh API request window when another suite ran just before it.

**Known defect.** On a 390 px phone, the editor scrolls sideways (557 px wide) when a question's placement text is long. The browser test uses short text and does not catch it. Fixing it is part of the Phase 6A.1 proposals.

The persistent local database, the root environment file and the deployed staging environment were untouched. Phase 6B has not started.
