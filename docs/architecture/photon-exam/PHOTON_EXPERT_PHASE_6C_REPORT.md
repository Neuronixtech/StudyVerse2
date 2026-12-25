# Phase 6C · Photon Expert and examination blueprints

Photon Educare can now prepare examination blueprints and publish them. Licensed institutions start papers from them, as a third method beside choosing questions and drawing them at random. The work is on `feature/paper-builder`, on top of `f794f57`, and is committed there. It adds one migration, which has been applied only to disposable databases. No package or dependency was added.

[Blueprint specification](EXAM_BLUEPRINT_SPEC.md#implemented-in-phase-6c) · [Generation](EXAM_GENERATION_SPEC.md#extended-in-phase-6c) · [Decisions ADR-43 to ADR-49](ARCHITECTURE_DECISIONS.md#phase-6c-photon-expert)

No real examination's pattern is included. Tests use invented patterns only.

## 1. What Photon Educare can do

The administration console has a new entry, **Exam blueprints**.

1. **Create** a blueprint with a name, an exam category and a syllabus edition.
2. **Configure** its subjects, duration, instructions and maximum marks. Each section has a title, instructions, marks, negative marks, and optionally a subject, a question format and a number of questions to answer. Rules set how many questions a section has and what they must match, including chapters, topics and difficulty.
3. **Check it.** A list shows what is still missing, and each entry leads to its place. **Check question availability** tells whether the question bank can fill every section now.
4. **Publish.** The version can no longer change. If an earlier version was published, it is replaced.
5. **Change it later** with **New version**, which copies an earlier version into a draft, also for a newer syllabus edition. Subjects, chapters and topics that do not exist in the new edition stay marked in the draft. The author replaces each one or confirms what applies without it. Until then the draft cannot be published.
6. **Withdraw** a published version, with a reason, or **archive** the blueprint. All versions and their history stay readable.

A draft edited by two people at once is saved for the first. The second is told, and nothing is overwritten.

## 2. What an institution can do

**Create Question Paper** offers three ways to start: choose questions, draw at random, or **Start from Photon Expert**.

1. **Browse** the published templates of its licensed categories.
2. **Preview** one: sections, marks, optional questions, rules, instructions, and whether enough questions exist now.
3. **Use this template.** The paper builder opens with everything filled in. The paper is the institution's own draft.
4. **Fill it** by drawing one section or all unfinished sections, by choosing questions, or both. Questions chosen by hand count towards the template.
5. **Change anything** except the exam category and syllabus. After saving, the paper shows **Customized** and what was changed, such as duration or marks.

If there are too few questions, nothing is drawn. The message names the section, the rule, the number asked for and the number available. The template's requirements are never relaxed.

A paper keeps working after its template is replaced or withdrawn. If that happens before the first save, nothing is lost: the paper can be saved without the template.

## 3. Requirements

| Requirement | How it is met | Evidence |
|---|---|---|
| Create, configure, validate and publish blueprints | Drafts can be unfinished. Publication checks completeness, possible rules, and that the marks add up. | Rule, API, form and browser tests |
| Versions and preserved history | Numbered versions, with one draft and one published at a time. | API tests |
| Published versions cannot change | Refused by the service and by database triggers, for sections too. | API and database tests |
| Copying to another syllabus edition | A missing chapter never widens a rule by itself. Open choices are stored with the draft, and a save that does not account for each one is refused. | API tests for complete, partial and entirely missing matches, database test, form tests |
| Permissions | `blueprint.manage` to edit. `paper.read` and `expert.manage`, with a recent sign-in, to publish or withdraw. | API test for each role |
| Audit history | Every change is recorded with person and time. The console shows it for each blueprint. | API test |
| Only eligible templates | Published, active, in an active edition, and in a category licensed now. Others look like unknown templates. | API and browser tests |
| Independent copy | The content is copied into an ordinary paper. Institutions have no way to change or create a blueprint. | API and browser tests |
| Customized decided by the server | Compared with the template on every save. A client cannot set it. | Unit, API and browser tests |
| Availability across all sections | All rules are solved together, before use and on every draw. | API tests |
| Existing builder and engine reused | The same three steps, selection engine and save. Passages, pinned revisions, duplicate prevention and locking are unchanged. | Tests of Phases 6A and 6B still pass |
| 300 questions | Enforced for drafts, published versions, papers and in the database. | Rule and API tests |

## 4. How it works

- **Content.** A blueprint version uses the sections and rules of a paper, so a copy needs no translation. A section's number of questions is the sum of its rules, and cannot contradict them.
- **Lineage.** A paper stores the version it came from. The link is checked when the paper is created and cannot be changed later. If the version is withdrawn at the same moment, the paper is refused, not half saved.
- **Counting kept questions.** For template papers, the engine first assigns questions already in the section to matching places, as many as possible, and then draws the rest. Manual and Random papers keep their Phase 6B behaviour, where hand-picked questions come in addition to the rules.
- **Customized.** The kinds of change are subjects, duration, instructions, sections, number of questions, marks, optional questions, difficulty, rules, and questions that match no rule. An unfinished paper is not called customized.
- **Confidentiality.** Institutions never receive the source note, the authors, drafts or earlier versions.

| Change | Place |
|---|---|
| Migration `20261225000000_exam_blueprints` | Tables `exam_blueprints`, `blueprint_versions` and `blueprint_sections`; columns `exam_papers.blueprint_version_id` and `changes` |
| `/api/v1/admin/blueprints` | Blueprints, versions, availability, publication, withdrawal and history |
| `/api/v1/institution/blueprints` | List, preview and availability of published templates |
| Papers and draws | `blueprintVersionId` on a new paper, `template` and `changes` in answers, `fill` on draws. The method can be EXPERT. |

## 5. Verification

Every check below passed. After the first review, copying to another edition was corrected. The checks marked * were then repeated on the corrected code. The others were last run before it, and passed again with [Phase 6D](PAPER_FINALIZATION_PHASE_6D_REPORT.md#5-verification).

| Check | Result |
|---|---|
| Migration checksums, formatting, lint and types * | Passed |
| Backend unit tests * | 341 passed |
| Backend integration tests on PostgreSQL * | 343 passed |
| Frontend unit tests * | 693 passed |
| Frontend browser suite, Chromium | 231 passed |
| Full browser journeys, as in CI * | 7 staff and institution, 2 learner passed |
| Local Compose stack | 8 browser tests passed |
| Forced migration failure on the Compose stack | Passed |
| Staging stack, local disposable copy | Passed: 9 browser tests, backup and restore, restart |

**New browser journey.** It goes from an empty blueprint to publication, and from an institution's preview on a phone to a saved paper. It continues with a customization, a replaced version, a late save, a revoked category and a cancelled subscription. It runs in CI in Chromium, and was also run in Firefox and WebKit.

**Layout and accessibility.** 17 screens and states were checked at 1280 pixels, and at 390 pixels in light and dark. There was no sideways scrolling, and the automated WCAG A and AA scan found no violations.

**Upgrade.** A test upgrades Phase 6B tables that already hold papers. A forced failure leaves everything as it was. After the real migration, existing papers have no template and no changes.

**Broken on purpose.** Eleven safeguards were removed one at a time in scratch copies: the licence filter, the published-only filter, the check when a paper is created, the hidden source note, protection against overwriting a draft, the publication checks, the recent sign-in, counting of kept questions, the customization check, and both database seals. At least one test failed each time.

**Performance.** The Phase 6B benchmark was repeated on 500,000 synthetic questions, with no meaningful change. The highest median of each case rose by at most 8 ms, and the largest cases did not get slower. The new operations were measured in three runs of 15 requests:

| Case | Median ms | Slowest ms |
|---|---|---|
| Draw the last 10 of 300, with 290 already there | 33–91 | 189 |
| Preview a template with 300 questions and 50 rules | 10–31 | 65 |
| Check that template against the whole bank | 204–208 | 316 |
| Save a 300-question paper made from it | 55–58 | 84 |

The high values come from the first run. All runs are in the [result file](benchmarks/photon-expert-500k-results.txt).

**Corrected after review.** A copy to another edition used to leave missing chapters out and name them once. A rule that lost all its chapters then covered the whole subject. Now nothing is widened without a decision, and open choices are shown every time the draft is opened.

**Found and fixed during verification.** After a blueprint was created, an invisible dialog blocked the new page. A shortage in one of several sections did not name its section. Saving a paper while its template was being withdrawn could end in a database deadlock. Each has a regression test. On phones, the save button of the blueprint form could scroll out of view.

**Seen once, not reproduced.** In one early WebKit run of the journey, the duration typed into a blueprint draft was missing after saving. The server refused publication and asked for the duration, so nothing incorrect was published. 74 further attempts in WebKit, 24 of them through the whole console flow, lost nothing, and three complete journeys passed there afterwards. The cause is unknown. A timing problem of the automated typing is likely but not shown, so no code was changed for it. The browser journey still types, saves and reads back the duration in every run. Step 2 of the checklist should also be done in Safari.

**Not tested.** Screen readers and physical phones were not used.

The persistent local database, the root `.env` file, the stack on port 8080, staging and production were not touched.

## 6. Before deployment

1. **Approve the migration** for each persistent environment and take a backup first. It only adds tables and two columns, in one transaction. The Phase 6A and 6B migrations have to be applied before it.
2. **Deploy the backend and frontend together** with the migration.
3. **Grant permissions deliberately.** Staff need `blueprint.manage` to prepare blueprints, and `paper.read` with `expert.manage` to publish them. Checking availability also needs `question.read`.
4. **Enter real patterns only from an approved source.** The source note is required for publication, but the system cannot judge whether it is true.

## 7. Limits and later work

- **One person can write and publish a blueprint**, if they hold both permissions. Both names are recorded. The approved matrix has no separate approval step.
- **Sections are not nested.** "Part D · Theory" and "Part D · Numerical" are two sections.
- **Not configurable:** compulsory questions within a choice, time limits for a section, and minimum or maximum numbers. "At least five previous-year questions among thirty" is entered as two rules, one of 5 and one of 25.
- **Availability is a snapshot.** Nothing is reserved. Questions can be withdrawn between the check and the draw.
- **A paper's template cannot be updated or replaced.** A new version is used by starting a new paper. The category and syllabus of a template paper are fixed.
- **Drawing a finished section again** replaces its drawn questions, after a confirmation, as in Phase 6B.
- **Institutions cannot save their own reusable blueprints**, as required. They can copy a paper.
- **The request limit is shared.** The existing limit of 240 requests a minute counts everyone behind one internet address, and should be reviewed before launch.
- **Not in this phase:** exclusion of questions used earlier, finalization, sets A to D, PDF output, endorsing complete papers, and Phase 6D.

## 8. Manual acceptance

Use invented names and patterns. Steps 1 to 7 are done as the Owner, the rest as an institution unless stated.

**Blueprint**

1. Open **Exam blueprints** and create a blueprint. **Publish version 1** is disabled, and a list shows what is missing.
2. Enter a duration, a source note and two sections, each with a rule. Save and reload: every value is kept. Do this in Safari too. In one section, ask for fewer answers than questions. The totals count only the answers required.
3. Enter a wrong maximum. The blueprint cannot be published until the maximum equals the total.
4. Ask for more questions than exist and select **Check question availability**. The message names the section and the numbers. Correct it and check again.
5. Open the draft in two windows and save in both. The second save is refused and nothing is overwritten.
6. Publish. The fields are gone and only the content is shown. If a second syllabus edition lacks one of the chapters, select **New version** for that edition. The rule names the missing chapter, also after a reload, and the draft cannot be published until you decide.
7. Sign in as staff with `blueprint.manage` only: editing works and publishing is not offered. With `paper.read` and `expert.manage` only, it is the other way round.

**Institution**

8. Open **Create Question Paper** and select **Start from Photon Expert**. Only templates of licensed categories appear.
9. Preview the template. Sections, marks and rules match the blueprint. The source note is not shown.
10. Select **Use this template**. In step 2, choose one question by hand, then draw all unfinished sections. The question stays, and each section has exactly the template's number.
11. Save. The paper follows the template. Change the duration and save again: it shows **Customized** and names the duration. The blueprint is unchanged.
12. Ask for more hard questions than exist and draw. The message names the shortage and the paper stays as it was.
13. Preview the paper, and repeat steps 8 to 11 on a phone.

**Changes and access**

14. As the Owner, create and publish version 2. The institution sees only version 2, and its saved paper is the same as before.
15. Withdraw version 2 with a reason. The template disappears from the list, and existing papers still open and save.
16. Remove the category from the institution. Its templates and papers of that category disappear. Restore it: they return.
17. Cancel the institution's subscription. Photon Expert shows no templates.

**Earlier methods**

18. Create one paper by hand and one at random. Both work as before and show no template.
