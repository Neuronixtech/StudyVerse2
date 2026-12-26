# Phase 6D · Finalizing and managing papers

Institutions can now finalize a paper. A finalized paper stays exactly as it was confirmed. It can be copied, archived and restored, and each of its questions is recorded as used. It was reviewed on 25 December 2026. Two points were changed after the review: maximum marks are calculated, and duplicating is safe to repeat. The work is on `feature/paper-builder`. It adds one migration, which has been applied only to disposable databases. No package or dependency was added.

[Generation rules](EXAM_GENERATION_SPEC.md#implemented-in-phase-6d) · [Database](DATABASE_DESIGN.md) · [Decisions ADR-50 to ADR-57](ARCHITECTURE_DECISIONS.md#phase-6d-finalized-papers)

## 1. What an institution can do

1. **Finalize a paper** from its preview. A confirmation names the questions, marks, duration and date, and says that the paper can never be edited or deleted afterwards. This works the same for papers chosen by hand, drawn at random or made from a Photon Expert template.
2. **See why a paper is not ready.** Missing questions, withdrawn questions, marks that do not add up and similar points are listed, with a way back to the editor.
3. **Be protected from surprises.** If the paper changed after the preview was opened, nothing is finalized. The institution reads the latest version first.
4. **Read finalized papers at any time** while it has a subscription and the exam category, even after questions in them were replaced or withdrawn.
5. **Duplicate** a draft, finalized or archived paper into a new draft. If questions must be replaced or the template is no longer offered, a message says so. Repeating a request whose answer was lost never makes a second copy.
6. **Archive** a finalized paper to move it out of the way, and **restore** it.
7. **Find papers** in My Question Papers by title, status, exam category and the way the questions were chosen, sorted by date or title, in pages of 20.

## 2. Requirements

| Requirement | How it is met | Evidence |
|---|---|---|
| Explicit confirmation | A dialog, and a digest of the previewed content that the server requires | Form, API and browser tests |
| Complete and valid papers only | The whole stored paper is checked again. All reasons are returned and nothing is changed. | API tests |
| Subscription, licence, ownership and eligibility checked again | Inside the transaction that finalizes, with the institution, paper, edition and questions locked | API tests, including a question withdrawn at the same moment |
| Stale previews and conflicts | The server computes the digest again and compares it. A newer draft is refused by its edit number. | API, form and browser tests |
| Atomic, once only | Paper, snapshot, uses and audit entry are written together or not at all. A repeated request returns the first result. | Tests with six simultaneous requests, a lost answer and a forced failure |
| Everything frozen | See section 3 | Tests that change every source afterwards |
| Drafts, finalized and archived papers | One status per paper, enforced by the service and by the database | API and database tests |
| Maximum marks | Calculated by the server from the sections, marks and optional questions. A different number is refused. | API and unit tests |
| Duplicate once per request | A key for each request, recorded with the copy it made | Tests with six simultaneous requests, a lost answer, a reload and a forced failure |
| Preview, duplicate, archive, restore | As described above. Archiving changes neither content nor history. | API, form and browser tests |
| Search, filters, sorting, pages | Done by the server | API and form tests |
| Record of used questions | One row for each logical question, paper and institution, only on finalization | API and database tests |
| Isolation between institutions | Another institution, an administrator and a signed-out visitor get nothing on any route | API and browser tests |
| Private pictures | Served for an institution's own finalized papers, never for solutions | API test |
| Answers stay confidential | Papers and snapshots contain no answer, solution or question digest | API and browser tests |

## 3. What is frozen

- **Examination details:** title, subtitle, date, duration, maximum, instructions, exam category, syllabus and subject names.
- **Branding:** the institution's name and the Photon Educare footer. The application has no institution logo yet.
- **Sections:** order, titles, instructions, rules, marks, negative marks and optional answers.
- **Questions:** the exact revision, position and marks, the full text, and the options in order.
- **Passages:** the exact version shared by its questions.
- **Photon Expert:** the template's name, version and digest, and what was customized.

Answers and solutions are not copied. They belong to the question revisions, which are immutable, and the paper names them exactly.

## 4. How it works

- **Lifecycle.** A paper is a draft, finalized or archived. A draft can be edited, discarded or finalized. A finalized paper can only be archived and restored.
- **Confirmation.** The server returns each draft with a digest of what would be frozen. Finalizing quotes it. The server builds the content again inside the transaction and stores it only if the digest matches. A new institution name since the preview is therefore noticed too.
- **Database rules.** Triggers refuse any change to a finalized paper, its sections, questions, snapshot and uses. A finalization cannot commit without its snapshot and one use for every question.
- **Copies.** `paper_copies` remembers which draft each request to duplicate made. The browser keeps the request's key until an answer arrives, also when the page is loaded again.
- **Ready for Phase 6E.** Uses are stored by institution, logical question and time, with an index for that search. The key is paper and question, so several sets of one paper cannot count a question twice.

| Change | Place |
|---|---|
| Migration `20261226000000_paper_lifecycle` | Tables `paper_snapshots`, `question_usages` and `paper_copies`; columns `status`, `finalized_at`, `finalized_by_id` and `archived_at` of `exam_papers` |
| `/api/v1/institution/papers/:id` | New: `finalize`, `archive`, `restore`, `duplicate`. A paper now has a status and a digest. |
| `/api/v1/institution/papers` | New filters: `status`, `q`, `categoryId`, `method`, `sort`. Archived papers appear only when asked for. |
| Refusals (409) | `incomplete`, `stale_preview`, `edit_conflict`, `paper_finalized`, `invalid_transition`, `syllabus_inactive`, `request_reused`, `copy_discarded` |
| Refusal (400) | `maximum_mismatch` |

## 5. Verification

Every check below passed on the final code, in disposable environments.

| Check | Result |
|---|---|
| Migration checksums, formatting, lint and types | Passed |
| Backend unit tests | 341 passed |
| Backend integration tests on PostgreSQL | 368 passed, 25 of them new |
| Frontend unit tests | 711 passed, 18 of them new |
| Frontend browser suite, Chromium | 231 passed |
| Full browser journeys, as in CI | 8 staff and institution, 2 learner passed |
| Finalization journey in Firefox and WebKit | Passed |
| Local Compose stack | 9 browser tests passed. Snapshots and uses survive a restart. |
| Forced migration failure on the Compose stack | Passed |
| Staging stack, local disposable copy | Passed: 10 browser tests, backup and restore, restart |

**New browser journey.** It finalizes a paper of each kind. The first is changed in another tab during the confirmation. A question in it is then replaced in the bank and the paper stays the same. The random and template papers are finalized at phone width. The journey continues with a copy, the library, archiving and restoring, another institution, and a cancelled and renewed subscription.

**Layout and accessibility.** 12 screens and states were checked at 1280 pixels, and at 390 pixels in light and dark. There was no sideways scrolling, and the automated WCAG A and AA scan found no violations.

**Upgrade and rollback.** A test upgrades Phase 6C tables that already hold papers. A forced failure leaves everything as it was. After the real migration, every existing paper is an editable draft and no use is recorded.

**Broken on purpose.** 21 safeguards were removed one at a time in scratch copies. Tests failed for 19 of them. One gap was real and now has a test: the database's check of the stored number of questions. The last one makes no difference, because another condition of the same rule already refuses the case.

**Performance.** Twelve papers of 300 questions, each with about 2 KB of text, on a local disposable database:

| Operation | Median ms | Slowest ms |
|---|---|---|
| Finalize | 66 | 77 |
| Read the draft with its digest | 25 | 34 |
| Read the finalized paper | 24 | 27 |
| Duplicate | 34 | 42 |
| Archive | 11 | 18 |
| Search the library | 9 | 13 |

A snapshot had 745 KB of text. PostgreSQL stored it in 37 KB, but the test text is repetitive. Real questions compress less.

The removed safeguards and the timings were run just before the last adjustments: the message after making a copy, the weight of one button, and the order of subject names.

**Not tested.** Screen readers and physical phones were not used. The library was not measured with thousands of papers.

The persistent local database, the root `.env` file, the stack on port 8080, staging and production were not touched.

## 6. Before deployment

1. **Approve the migration** for each persistent environment and take a backup first. It adds three tables and four columns in one transaction. The migrations of Phases 6A to 6C have to be applied before it.
2. **Deploy the backend and frontend together** with the migration.
3. **Never restore the Phase 6C application over a database that holds finalized papers.** It would show them as drafts. The database would still refuse every change to them, but institutions would see errors. The [deployment guide](../../deployment/COOLIFY_STAGING_DEPLOYMENT.md#18-rollback-limitations) has the check and the way out.

## 7. Limits and later work

- **Finalizing cannot be undone.** A paper finalized by mistake stays in the history, and its questions count as used.
- **A wrong question cannot be recalled** from finalized papers. It stays as it was printed.
- **Date and duration are optional.** The confirmation points out when they are missing.
- **Copies.** The library does not show which paper a copy came from. The audit log does.
- **No institution logo.** Managing logos is deferred, and is a prerequisite of PDF output in Phase 7A.
- **No filter by date.** The list can be sorted by last change or finalization.
- **Recorded, but not used yet.** Earlier use is not shown when questions are selected, and nothing is excluded.
- **Not in this phase:** paper sets, PDF output, answer keys for institutions, and Phase 6E.

## 8. Manual acceptance

Use invented names. Steps are done as an institution unless stated.

**Finalizing**

1. Create a paper by hand and leave one section empty. Its preview lists what is missing, and **Finalize paper** is not offered.
2. Complete the paper and select **Save and Preview**, then **Finalize paper**. Read the confirmation and cancel. The paper is still a draft.
3. Open the preview in two windows. Change the title in one and save. Finalize in the other: nothing is finalized, and **Show the latest version** brings the new title.
4. Finalize. The page shows **Finalized** with the date, and **Edit draft** is gone.
5. Finalize one paper drawn at random and one from a Photon Expert template. The second names the template and its version, and **Customized** if you changed it.
6. Open a draft in the editor and finalize it in a second window. Save in the editor: it is refused, and your changes can be saved as a copy.

**Staying the same**

7. As the Owner, publish a new version of a question in the finalized paper, and archive another one that has a picture. The finalized paper still shows the old text and the picture.
8. Replace the template with a new version. The paper still names the earlier one.

**Managing**

9. Duplicate the finalized paper. Turn the network off, select **Duplicate** again, turn it on and repeat: there is one new copy, not two. The message names the questions to replace. Change the copy: the original stays the same.
10. In **My Question Papers**, find a paper by part of its title. Try each choice under **Show**, **Questions chosen** and **Sort by**.
11. Archive the paper. It leaves the list, appears under **Archived**, and can be read and restored.
12. Discard a draft. **Discard** is not offered for finalized papers.

**Access**

13. Sign in as another institution and open the address of the finalized paper. It is not available.
14. As the Owner, remove the exam category from the institution. Its papers of that category disappear. Restore it: they return unchanged.
15. Cancel the subscription and open a finalized paper. It is hidden. Add a new period: it returns unchanged.

**Phone**

16. Repeat steps 2, 4, 9 and 11 on a phone.
