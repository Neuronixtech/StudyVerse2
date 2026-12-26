# Phase 6E · Several sets, and leaving out used questions

An institution can now print one paper in up to four sets, and can leave out questions it has already used. Both work for papers chosen by hand, drawn at random or made from a Photon Expert template. The work was finished on 25 December 2026 on `feature/paper-builder`. It was reviewed on the same day. Two points were changed after the review: sets now vary more, and the academic year can be chosen only when its dates are entered. It adds one migration, which has been applied only to disposable databases. No package or dependency was added.

[Generation rules](EXAM_GENERATION_SPEC.md#implemented-in-phase-6e) · [Database](DATABASE_DESIGN.md) · [Decisions ADR-58 to ADR-63](ARCHITECTURE_DECISIONS.md#phase-6e-sets-and-earlier-use)

## 1. What an institution can do

**Sets**

1. **Choose one to four sets**, A to D. One is the default.
2. **Read every set before finalizing.** The preview has a tab for each set, and a table that shows where each question of set A is printed in the others.
3. **Shuffle again** if it does not like the orders. Nothing else shuffles a paper that has been previewed.
4. **Learn what is possible.** If a paper is too small for the chosen number of sets, a message names the highest possible number.

**Used questions**

5. **Choose what to leave out:** nothing (the default), questions used in the last 30 or 90 days, in the current academic year, in papers it selects, or at any time.
6. **See earlier use.** A used question shows how often and when it was used, and in which of the institution's own papers.
7. **See why questions are short.** Counts and shortages say how many questions were left out. The choice is never relaxed.
8. **Decide about conflicts.** If a draft already holds questions that the choice rules out, they are listed. The institution replaces or removes them, or changes the choice. Until then the paper cannot be finalized.

Photon Educare staff can enter the first and last day of the academic year of a syllabus.

## 2. Requirements

| Requirement | How it is met | Evidence |
|---|---|---|
| Set A keeps the approved order | Set A is the paper's own order. The database refuses anything else. | Unit, API and database tests |
| Shuffle inside sections, passages whole | Questions and whole passages change places inside their section. A passage keeps its internal order. | Unit, API and browser tests |
| Same questions, revisions, options, marks and rules | A set is only a list of numbers that points to the questions of set A | API and database tests |
| No two sets alike, and as different as feasible | Every possible order has a number, and each set takes a different one. Of up to 24 tried, the one with the fewest numbers in common is taken. | All orders of small papers counted, and a 300-question paper |
| Impossible number of sets | The highest possible number is named. Finalizing is refused. | Unit, API and form tests |
| Preview equals result | The orders are part of the digest that confirms a paper | API and browser tests |
| Changes invalidate previews | A changed or reshuffled paper has a new digest. The old one is refused. | API and browser tests |
| Orders stored with finalization | Part of the snapshot, written in the same transaction | API and database tests |
| One numbering map | Stored for each set, for the paper, answer key and solutions of Phase 7A | API tests |
| One use for each question | The number of sets does not matter | API and database tests |
| Only own, finalized papers count | Every search names the institution. Drafts, previews and draws leave no trace. | API tests with two institutions |
| Same question in another revision | Uses are compared by logical question | API test |
| Archived papers count | Archiving changes no use | API test |
| Indian dates, server clock | Periods start at midnight in India | API tests on both sides of midnight |
| Academic calendar | The Owner and Staff with `taxonomy.manage` enter the dates of each syllabus. Without them, the choice is disabled with an explanation, and the server refuses it. | API and form tests |
| Every way of making a paper | One module decides for browsing, random, templates, replacement, sections, copies and finalizing | API tests for each way, browser tests for hand-picked and random papers |
| Checked again when finalizing | Under the lock that all finalizations of the institution wait for | Test that finalizes two papers with the same question at once |

## 3. Rules worth knowing

- **30 days** means today and the 30 days before it, as whole days in India.
- **Academic year.** The year that covers today counts, also for a syllabus of the same programme that has not begun or is over. The years of two syllabi of one programme cannot overlap.
- **Passages.** A random draw leaves out a passage if any of its questions was used. When choosing by hand, its unused questions stay available. They are never recorded as used.
- **Orders are kept** when the title, marks or instructions change. Adding, removing or moving questions gives new orders.
- **Copies** keep the number of sets and the choice, and get their own orders.
- **Papers from before.** Drafts have one set and leave nothing out. Papers finalized in Phase 6D read as one set.

## 4. API and database

| Change | Place |
|---|---|
| Migration `20261227000000_paper_sets_and_history` | `exam_papers`: `set_count`, `set_seed`, `reuse_policy`, `reuse_paper_ids`. `syllabi`: `starts_on`, `ends_on`. A stricter check of finalized papers. |
| `POST /api/v1/institution/papers/usage` | New: earlier use of a draft's questions, and which are ruled out |
| `POST /api/v1/institution/papers/:id/shuffle` | New: other orders for sets B to D |
| Papers, draws and counts | New fields `setCount` and `reuse`. A paper is returned with its `sets`. |
| Question bank | New filters for earlier use, and the use of each question |
| Syllabi | New fields `startsOn` and `endsOn`. Changes are audited. Institutions see `yearStartsOn` for a syllabus and a template. |
| Refusals (400) | `academic_year_unset`, `papers_unknown` |

No index was added. The one created in Phase 6D serves every new search, as the benchmark shows.

## 5. Verification

All checks passed on the final code, after the review changes, in disposable environments.

| Check | Result |
|---|---|
| Migration checksums, formatting, lint and types | Passed |
| Backend unit tests | 362 passed, 21 of them new |
| Backend integration tests on PostgreSQL | 394 passed, 26 of them new |
| Frontend unit tests | 737 passed, 26 of them new |
| Frontend browser suite, Chromium | 231 passed |
| Full browser journeys, as in CI | 9 staff and institution, 2 learner passed |
| Journey for sets and earlier use in Firefox and WebKit | Passed |
| Local Compose stack | 10 browser tests passed, with restart |
| Forced migration failure on the Compose stack | Passed |
| Staging stack, local disposable copy | Passed: 11 browser tests, backup and restore, restart |

**New browser journey.** On a desktop, it replaces a used question, reads three sets, shuffles them and finalizes the paper. At phone width, it draws questions with used ones left out, chooses a previous paper, and applies an academic year after the Owner enters its dates. Another institution sees no earlier use. Templates and copies with used questions are covered by API and form tests, not by this journey.

**Layout and accessibility.** 14 screens and states were checked at 1280 pixels in light, and at 390 pixels in light and dark. There was no sideways scrolling, and the automated WCAG A and AA scan found no violations. Two small changes came later and were not scanned again: one line break, and the disabled academic-year choice with its explanation.

**Upgrade and failure.** A test upgrades Phase 6D tables that hold a draft and a finalized paper. A forced failure leaves everything as it was. After the real migration, both papers are unchanged, with one set and nothing left out.

**Broken on purpose.** 36 safeguards were removed one at a time in scratch copies, before the review changes. Tests fail for 35 of them. One of these was a real gap in the tests: earlier use shown from another institution was not noticed. A stricter test closes it.

**The last safeguard is redundant, not untested behaviour.** When earlier use is shown, papers of exam categories without a licence are filtered out. Such a paper can never appear there:

- A question can never change its exam category. A trigger refuses it.
- Each revision has the category of its question. A foreign key ensures it.
- A paper accepts only questions of its own category. The database checks each one.
- Both places that show earlier use ask only about questions of a licensed category.

The filter therefore changes no result. It stays as a second barrier in case one of these rules is ever relaxed.

**Not tested.** Screen readers and physical phones were not used.

The persistent local database, the root `.env` file, the stack on port 8080, staging and production were not touched.

## 6. Performance

500,000 questions and 1,129,101 recorded uses by 200 institutions. The measured institution had 54,501 uses. Each figure is the range of the medians of three runs, in milliseconds, on a local disposable database.

| Operation | Nothing left out | Every used question left out |
|---|---|---|
| Draw 10 questions of a chapter | 28–30 | 24–25 |
| The same, when only 20 are unused | 22–23 | 22–24 |
| Draw 90 questions in 3 sections | 127–131 | 147–150 |
| Draw 300 questions of a category | 106–120 | 129–144 |
| Draw 300 questions with 50 rules | 230–233 | 258–263 |
| Replace one question | 29–31 | 28–31 |
| Count a whole category | 40–41 | 50–51 |
| Browse a whole category, first page | 63–65 | 111–112 |

The slowest median was 326–336 ms, for 300 questions with 50 rules and 50 selected papers.

| Four sets of 300 questions | Median | Slowest |
|---|---|---|
| Save | 52–55 | 79 |
| Preview | 25–26 | 32 |
| Shuffle | 10–11 | 16 |
| Finalize | 64–69 | 82 |

These figures were measured before sets preferred variation. Measured alone, working out four sets of 300 questions now takes 4 to 9 ms, up to about 4 ms more than before.

When 25 institutions drew 90 questions at the same moment, all had their answer within 813 ms. [All figures and query plans](benchmarks/paper-history-500k-results.txt)

## 7. Before deployment

1. **Approve the migration** for each persistent environment and take a backup first. It adds six columns and replaces one function, in one transaction. The migrations up to Phase 6D have to be applied before it.
2. **Deploy the backend and frontend together** with the migration.
3. **Enter the dates of the academic year** for each syllabus. No environment has any yet, and until then institutions cannot choose the current academic year.
4. **Know the limits of going back.** Phase 6D code runs on the new database, but ignores the choice of used questions and cannot finalize papers with several sets. See the [deployment guide](../../deployment/COOLIFY_STAGING_DEPLOYMENT.md#18-rollback-limitations).

## 8. Limits and later work

- **Two sets can share some numbers.** In a trial, two sets of one 300-question section shared a number in 1 of 14 pairs. Two sets of ten sections with 30 questions each shared about 6 of 300 numbers. Short papers share more.
- **Options are never shuffled.** The order of options is the same in every set.
- **Drafts reserve nothing.** Two drafts can hold the same question. If both leave out used questions, only the first can be finalized with it.
- **At most 50 earlier papers** can be selected.
- **Replacing all conflicts** handles 30 questions at a time.
- **New academic dates** reach an open editor when its page is loaded again.
- **Not in this phase:** PDF output, answer keys and institution logos. Logos are a prerequisite of Phase 7A.

## 9. Decisions

On 25 December 2026 the product owner approved ADR-39 to ADR-42, ADR-51, ADR-52, ADR-57, ADR-59, ADR-61, ADR-62 and ADR-63. The approved positions are in [Architecture decisions](ARCHITECTURE_DECISIONS.md#phase-6e-sets-and-earlier-use).

Two technical decisions followed on 26 December 2026:

| Decision | What was decided |
|---|---|
| ADR-58 | The orders of the sets follow from a number stored with the draft, so they never change by themselves. |
| ADR-60 | One numbering map is stored for each set, for all later documents. |

## 10. Ready for Phase 7

Checked before this phase was committed. No answer route for institutions and no PDF output was added.

| Check | Result | Evidence |
|---|---|---|
| Finalized questions keep their exact revision | Yes | API tests publish a corrected question afterwards. The paper stays the same. |
| Finalized passages keep their exact revision | Yes | New API test with a corrected passage |
| Original answers and solutions stay available after a correction | Yes, to Staff with `question.answers.read`. Every read is audited. | New API test |
| Archiving a question keeps them too | Yes. The database refuses to change or delete them. | New API and database test |
| One numbering map for each set | Yes. The new test reads the original answer for every number of both sets. | New API test, database check |
| Institutions see no answers or solutions | Yes, in the question bank, previews, finalized papers and stored snapshots | API and browser tests |
| Papers finalized with one set in Phase 6D | They read, archive, restore and copy as before. | New API test with a whole paper |
| Institution branding and logo versions | **Missing.** Both are prerequisites of Phase 7A. | [Roadmap](IMPLEMENTATION_ROADMAP.md) |

Phase 7 also needs its own authorized and audited way for an institution to obtain answers of its finalized papers. Today no institution can read them.

## 11. Manual acceptance

Deferred until development is complete. Use invented names. Steps are done as an institution unless stated.

**Sets**

1. Make a paper with two sections and a shared passage. Under **Number of sets**, choose three sets, then save and preview.
2. Open each set. Set A has your order. In B and C the questions have moved inside their sections, the passage is whole, and options and marks are the same.
3. Load the page again. The orders are the same. Select **Shuffle again**: B and C change, A does not.
4. Open the preview in two windows. Shuffle in one and finalize in the other: nothing is finalized, and the latest version is offered.
5. Finalize. All sets can still be read, and shuffling is no longer offered.
6. Make a paper with two questions in one section and ask for four sets. The message says that two are possible.

**Used questions**

7. Make another paper by hand and leave out every question used before. The questions of the first paper are hidden, and their number is shown. Show them: they cannot be chosen, and name the paper that used them.
8. Draw questions at random and from a Photon Expert template with the same choice. No used question appears. Ask for more than remain: the shortage names how many were left out.
9. Replace one question, then draw one section again. No used question appears.
10. Duplicate the finalized paper and choose to leave out used questions. All are listed as conflicts. Replace some and remove the others.
11. Choose selected previous papers, and pick one. Only its questions are left out.
12. Archive the first paper. Its questions still count as used.
13. As the Owner, publish a new version of a used question. It still counts as used.
14. Put the same unused question in two drafts that leave out used questions. Finalize one, then the other: the second is refused and names the question.

**Academic year**

15. Before any dates are entered, open the list of choices. The academic year cannot be chosen, and a message says why.
16. As the Owner, enter the first and last day for the syllabus. Load the editor again: the academic year can be chosen.

**Access and phone**

17. Sign in as another institution. The same questions are not marked as used.
18. Repeat steps 1, 2, 7 and 10 on a phone.
