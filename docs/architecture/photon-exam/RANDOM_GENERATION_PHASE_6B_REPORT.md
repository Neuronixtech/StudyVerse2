# Phase 6B · Random question selection

Institutions can now draw questions at random into a paper, section by section, beside the questions they pick themselves. The work is on `feature/paper-builder`, on top of `cf57fc2`. It adds one migration, which has been applied only to disposable databases. No package or dependency was added.

[Specification](EXAM_GENERATION_SPEC.md#implemented-in-phase-6b) · [Decisions ADR-39 to ADR-42](ARCHITECTURE_DECISIONS.md#phase-6b-random-selection) · [Benchmark results](benchmarks/paper-generation-500k-results.txt)

## 1. What an institution can do

In step 2 of the paper builder, each section offers **Choose yourself** and **Draw at random**.

1. **Add rules.** A rule says how many questions to draw and what they must match: subject, chapters, topics, format, structure, language, kind of source, and previous-year examination and year. It can also set exact numbers of easy, medium and hard questions.
2. **See what matches.** Each rule shows how many questions match now, and by difficulty. It warns when there are too few, or when the matches are in several languages.
3. **Draw.** One section, or every section that has rules, is drawn in one request. Questions picked by hand stay and are not counted in the rules.
4. **Change the result.** Any question can be replaced at random or by hand. The replacement takes its place and marks. A shared passage is replaced as a whole. Drawing again asks first, then replaces only the drawn questions.
5. **Save.** Rules are saved with the section, so a reopened paper can be drawn again. **My Question Papers** shows which papers contain drawn questions.

If a request cannot be met, nothing changes. The message names the rule, the number asked for and the number available. Where one lower number would do, a button applies it.

## 2. Requirements

| Requirement | How it is met | Evidence |
|---|---|---|
| Academic filters | A rule's filters all apply together, along with the paper's subjects and the section's subject and format. | API test over every filter |
| Section-wise generation | Rules belong to sections. A request always includes the whole paper, so sections do not compete unnoticed. | API and browser tests |
| Difficulty distribution | Exact numbers for each difficulty. They always add up to the rule's total. | API and editor tests |
| Manual and random together | Each question records the selection that chose it, or none. A new draw keeps the ones picked by hand. | API, editor and browser tests |
| Replacement and regeneration | By the rule that chose the question. A question picked by hand is replaced with the same chapter, format, difficulty and language. | API, editor and browser tests |
| No duplicates across sections and revisions | Questions in the paper, in any revision, are excluded. So is every version of their passages. The database key also prevents a second placement. | API test with a newer revision |
| Shared passages | Drawn whole, together, in order and in one section. | API, solver and browser tests |
| Availability and shortages | Rules are solved together before a shortage is reported. Impossible requests are told apart from searches that ended undecided. | Solver compared with exhaustive search on 3,000 random problems |
| Subscription and category access | Checked when reading candidates, when recording and when returning content. | API tests, including access that ends during a draw |
| 500,000 questions | Section 4 | Benchmark |

## 3. How it works

- **Selection.** Candidates come from one consistent snapshot, starting at a random point of the stored sampling key. The rules are then solved together, outside any lock. Before the result is recorded, the chosen questions are locked and checked again. If one was withdrawn meanwhile, the draw starts over, up to three times.
- **Record.** `paper_generations` keeps the request, seed, algorithm version and result. The database refuses changes to it. Repeating a request with the same key returns the same questions, so a lost answer cannot produce a second selection.
- **Saving.** A draw does not change the saved paper. An ordinary save does, and it verifies that each drawn question belongs to a selection of the same institution, category and syllabus edition. A database trigger checks the same.
- **Confidentiality.** Responses contain the same public content as the question browser. Answers, solutions and source references are never included. Institutions can filter by kind of source but do not see the reference.
- **Limits.** 20 rules in a section, 60 in a paper and 300 questions in a paper. Selections never used in a saved paper are deleted after 30 days, when the institution next draws.

| Change | Place |
|---|---|
| Migration `20261224000000_paper_generation` | New table, `paper_sections.rules`, `paper_placements.generation_id`, `question_search.passage_id` and `source_kinds` |
| `POST /api/v1/institution/papers/draws` | Draws for sections, or replaces a question or passage |
| `POST /api/v1/institution/papers/draws/availability` | Counts for each rule. Nothing is reserved. |
| Paper save and detail | Accept and return rules and the selection behind each question. The method is MANUAL, RANDOM or MIXED. |

## 4. Performance

Measured on 500,000 synthetic published questions, 35,520 of them in 10,560 shared passages. PostgreSQL 18.7 and the API ran on one laptop. Times are complete HTTP requests. The benchmark ran three times in a row on the final code, with 15 requests for each case. The table gives the lowest and highest median of the three runs, and the slowest single request.

| Case | Median ms | Slowest ms |
|---|---|---|
| 10 from a chapter | 28–37 | 53 |
| 30 from a subject, by difficulty | 56–77 | 115 |
| 90 in three sections | 115–150 | 263 |
| 300 from the whole category (125,000 match) | 103–153 | 261 |
| 300 in ten sections, 50 rules, 150 requirements | 234–258 | 289 |
| Shortage, one rule or two sections competing | 22–24 | 30 |
| Replace one question | 34–35 | 45 |
| Counts for 50 rules | 33–35 | 54 |
| 25 institutions at once, 90 questions each | 632–738 | 814 |

Nearly all the high values come from the first run, which started just after the laptop woke from sleep. The [result file](benchmarks/paper-generation-500k-results.txt) lists every run.

Solving runs on the server's main thread. In the benchmark it held it for at most 40 ms. Artificial worst cases, with thousands of passages and no standalone questions, took up to about 0.4 seconds. The first version took 3.8 seconds on one of these. The search now has a fixed budget and starts with the hardest rule.

Two things measurement changed: an index prepared for passages made no difference and was removed, and rechecking the chosen questions was rewritten, which cut 30 questions of a subject from 229 to 61 ms.

## 5. Verification

Every check below passed on the final code. The last change was to one browser test. The checks that run that test were repeated after it; Compose, the migration failure check and the frontend browser suite do not use it.

| Check | Result |
|---|---|
| Migration checksums, formatting, lint and types | Passed, no lint warnings |
| Backend unit tests | 325 passed |
| Backend integration tests on PostgreSQL | 325 passed |
| Frontend unit tests | 662 passed |
| Frontend browser suite, Chromium | 231 passed |
| Full browser journeys, as in CI | 6 staff and institution, 2 learner passed |
| Local Compose stack and migration failure check | Passed |
| Staging stack, local disposable copy | Passed: 8 browser tests, backup and restore, restart |

Drawing, replacing, saving and reloading were also checked by hand-written scripts in Chromium, Firefox and WebKit, at 390 and 320 pixels, with an accessibility scan. No problems remained. That was before two small editor fixes, which have their own tests: chapters kept after a subject change, and the open panel after a section is moved or removed.

**Upgrade rehearsal.** A Phase 6A database with 500,000 questions and one saved paper was upgraded. A forced failure first left every row and column as it was. The real migration then took 13 seconds, filled in passages and kinds of source without a mismatch, and left the saved paper unchanged.

**Broken on purpose.** Seven safeguards were removed one at a time in a scratch copy: the recheck when recording, the licence check, exclusion of other revisions, exclusion of used passages, the provenance check on save, protection against a reused request key, and the absence of answers. At least one test failed each time.

**Found and fixed during verification.** The browser journey showed a wrong explanation when the only match was a passage longer than the number asked for. A solver test showed that ordinary requests for passages by difficulty could end undecided. Both have regression tests.

**One staging run failed first.** The last page of the browser journey was refused by the limit of 240 requests a minute for one address. A traced run counted 239 requests, so the longer journey passed or failed by chance. The test now waits for a new minute before the random selection part. The limit is unchanged.

**Environment.** Docker cannot currently mount folders from the external drive, because the drive was reconnected after Docker started. Container checks therefore ran from copies of the working tree on the internal disk. Restarting Docker Desktop should fix this, but it also stops the local stack on port 8080, so it was left alone.

The persistent local database, the root `.env` file, the stack on port 8080 and staging were not touched.

## 6. Before deployment

1. **Approve the migration** for each persistent environment and take a backup first. It is additive and runs in one transaction. Reading questions waits while it runs, about 13 seconds at 500,000 questions and much less for the present bank.
2. **Deploy the new backend with the migration.** Questions published by the old backend after the migration lack the new passage and source fields until they are published again. If that happens, run this once as the migrator role:

```sql
UPDATE question_search s
   SET passage_id = r.passage_id,
       source_kinds = ARRAY(SELECT DISTINCT x.kind::text FROM question_sources x
                             WHERE x.revision_id = r.id ORDER BY 1)
  FROM question_revisions r
 WHERE r.id = s.revision_id;
```

## 7. Limits and later work

- **Difficulty numbers divide a rule.** "At least five previous-year questions among thirty" is entered as two rules, one of 5 and one of 25.
- **Drawing again replaces every drawn question of the section**, including a hand-picked question that was replaced at random. The confirmation states how many. Single questions can be replaced instead.
- **Counts are per rule.** Two rules may count the same question. The draw itself takes this into account.
- **The request limit is shared.** The API's existing limit of 240 requests a minute counts everyone behind one internet address. Several teachers working at once in one institution could reach it. Worth reviewing before launch.
- **Difficulty has three levels.** Expert is not a level in the question bank.
- **Not in this phase:** exclusion of questions used earlier, Photon blueprints, finalization, sets A to D, Photon Expert and PDF output.

## 8. Manual acceptance

1. Create a paper, choose a syllabus and open step 2. Select **Draw at random** and **Add a rule**.
2. Choose a subject and two chapters, and check that the number of matches changes. Draw.
3. Switch to **Choose yourself** and add one question. Draw again: that question stays.
4. Set numbers by difficulty higher than what exists. The message names the shortage and the paper is unchanged.
5. Open **Options** on a drawn question and choose **Replace at random**. Its position and marks stay.
6. Add a second section with a rule and choose **Draw all 2 sections with rules**. No question appears twice.
7. Save, reload and preview. Rules and questions are as saved, and the preview shows no source or year.
8. As the Owner, cancel the institution's period. Drawing stops at once and the paper is hidden.
