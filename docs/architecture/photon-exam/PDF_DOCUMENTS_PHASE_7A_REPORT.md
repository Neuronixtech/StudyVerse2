# Phase 7A: PDF documents

Institutions can now download their finalized papers as PDF: the question paper, the detailed solutions and the answer key, for every set. The layout follows the client's sample documents. The project owner reviewed the sample documents on 26 December 2026 and **approved the layout and branding**. The changes asked for in that review are included here, and ADR-70 to ADR-74 and ADR-76 are approved. The project owner merged the work into `develop` on 27 December 2026. A last check before closing the phase led to one correction, described [below](#characters-written-by-their-number), on the branch `feature/document-generation`. In all, the phase adds three migrations and one new container.

[Generation rules](EXAM_GENERATION_SPEC.md#implemented-in-phase-7a) · [Database](DATABASE_DESIGN.md) · [Decisions ADR-70 to ADR-76](ARCHITECTURE_DECISIONS.md#pdf-documents) · [Deployment](../../deployment/COOLIFY_STAGING_DEPLOYMENT.md)

## 1. What people can do

On the page of a finalized paper, the card **PDF documents** lists three documents for each set. The institution prepares one, or all of them, and downloads each when it is ready. The page updates by itself and can be closed meanwhile.

| Who | Can do |
|---|---|
| Institution with an active subscription and category | Prepare and download the documents of its own finalized and archived papers |
| Institution, expired or suspended | Nothing, not even download documents that are ready |
| Staff, the Owner, other institutions, visitors | Nothing |

| Document | Contains |
|---|---|
| Question paper | Header, instructions, sections and questions. No answers and no PYQ years. |
| Detailed solutions | Every question with its correct answer and solution |
| Answer key | Question numbers and answers only. Descriptive questions say "See solutions". |

**Layout.** The institution's name is in the header and its logo is a faint watermark behind the text. Without a logo there is no watermark. New papers have no line about the platform; papers finalized with such a line keep it. The preview on screen has the same look, but no page breaks.

**Compared with the client's samples.** Questions, options, formulas and pictures are not cut at a page break when they fit on one page. Long formulas are made smaller until they fit the line. Section titles stay with their first question.

**Marking guide.** In the solutions, a descriptive question shows its marking guide after the solution, under the heading "Marking Guide".

**English only.** By decision of the project owner, documents are printed in English. Latin and Greek letters and the signs of mathematics and science are supported: about 4,500 characters, each with a font.

| Situation | What happens |
|---|---|
| A random draw, a replacement or a Photon Expert paper | Only questions that can be printed are chosen and counted. If there are too few, the page says how many more match but cannot be printed. The rules of a blueprint are never relaxed. |
| Choosing questions by hand | Questions that cannot be printed are listed with the reason and cannot be added |
| A draft has text in Hindi, Kannada or another script, or a sign without a font | The editor and the preview say where, for example "in question 3". The paper cannot be finalized. It stays an editable draft, and no question is recorded as used. |
| Only an answer or solution has such text | The preview names the number of the question and nothing of the answer |
| A paper was finalized before this check | The page explains it. None of its documents is made, and there is no "Prepare" or "Try again". The paper can be read, copied and corrected. |
| Hindi and Kannada questions in the question bank | Unchanged: authoring, search and all records stay |

## 2. How it stays correct

- **One source.** All three documents come from the frozen paper and the exact revisions it names. They share the same numbers and option letters.
- **Answers stay on the server.** The API never sends answers as data. The program that lays out a question paper is never given them.
- **Nothing is left out.** A missing or changed picture or logo stops the document, with an explanation on the page.
- **Finished documents never change.** The database enforces this. Each file is compared with its checksum at every download.
- **Records.** The audit log names who requested and who downloaded which document.

## 3. How a document is made

1. The request is stored in the database, which is also the queue. An institution can have 24 documents waiting.
2. The API takes one document at a time, checks the subscription again, and builds a page with everything embedded.
3. The renderer prints the page with a new browser and ends that browser.
4. The API stores the file and marks the document as ready.

**If something fails.** A document is tried four times, with pauses of 5, 30 and 120 seconds. While the renderer is away or occupied, documents wait and no attempt is counted. A document that always fails waits between its attempts, so others are made meanwhile. What an interrupted attempt left on the disk is removed by the next one. If the API stops in the middle of a document, that document continues at most five minutes later.

**The renderer** has no network at all: the API reaches it through a socket file. It runs without root rights, with a read-only file system, no capabilities, 2 GB of memory, one processor and 256 processes. Chromium's own sandbox is always on, and the service refuses to start without it. It is also started without the settings that a platform adds to containers, because Coolify gives every container all secrets of the application.

| Measured on the development computer | Result |
|---|---|
| Short paper | Under 0.2 seconds for each document |
| 197 questions | Question paper: 14 pages, 0.6 s. Solutions: 25 pages, 0.6 s. Key: 1 page, 0.2 s. |
| 150 large pictures | 1.4 GB in the renderer |
| 300 photographs of 12 megapixels | Under 270 MB in the API, prepared in 6 seconds |

## 4. API and database

| Change | Place |
|---|---|
| Migration `20261229000000_paper_documents` | Table `paper_documents` with its rules. It only adds. |
| Migration `20261230000000_printable_questions` | Column `printable` of the search rows of questions, set by the database. It only adds. |
| Migration `20261231000000_formula_characters` | Formulas that write a character by its number count as not printable. One new function, one replaced, and the affected search rows. |
| Availability, draws and blueprint supply | New number `unprintable`: questions that match but cannot be printed |
| `GET /api/v1/institution/question-bank/questions` | `printable` for each question, `unprintable` for the list |
| `GET` and `POST /api/v1/institution/papers/:id/documents` | State of all documents, and requesting some |
| `GET /api/v1/institution/papers/:id/documents/:documentId/file` | Download |
| Refusals | `not_finalized`, `too_many_documents`, `not_english`, `document_unavailable` (409), `unknown_set` (400), `documents_unavailable` (503) |
| Finalizing a paper | Refused with `incomplete` when there is text that cannot be printed. A draft lists in `unprintableQuestions` the questions whose answer or solution is the reason. |
| Setting `DOCUMENT_RENDERER_SOCKET` | Set in both Compose files. Without it, the page says that documents cannot be made. |
| Service `renderer`, volume `renderer-socket` | Both Compose files |

The new package `renderer/` has one dependency, `playwright-core`. The API and the frontend have no new dependency.

## 5. Verification

All checks ran **locally** in disposable environments on an Apple computer with Docker Desktop (ARM), and again on 27 December 2026 for the correction. **GitHub Actions passed for the branch on 26 December 2026**, before the correction. "CI" below means the same steps as the hosted workflow, run locally.

| Check | Result |
|---|---|
| Migration checksums, schema, formatting, lint and types | Passed |
| Backend unit tests | 442 passed |
| Backend integration tests on PostgreSQL | 450 passed, 25 of them for documents |
| Frontend unit tests | 779 passed |
| Frontend browser suite, Chromium | 231 passed |
| Full browser journeys, as in CI | 10 staff and institution, 2 learner passed. This API has no renderer; the page says so. |
| Local Compose stack, with real PDFs | 11 browser tests passed, with restart |
| Forced migration failure on the Compose stack | Passed |
| Staging stack, local disposable copy, with real PDFs | 10 browser tests passed, with restart |
| Renderer: sandbox, isolation, limits, recovery, fonts | 11 tests passed, and every check from outside the container |
| Backup and restore into a fresh stack | Passed: 12 files, 3 of them documents. A deleted document was reported. |

All of these ran again on the final code, after the changes from the review and the final checks below.

**What the new tests cover.** Marking guide with and without a heading. Spellings of an answer, and 9 pairs that must stay apart. Signs of mathematics, Greek letters, units and chemistry that must be accepted. Every printed place that must be checked. A refusal that records no use, writes no audit entry and reveals no answer. A corrected draft that is then finalized. An older paper of which no document is made. No "Prepare" or "Try again" for such a paper. Pictures that the watermark does not change.

**Final checks before closing the phase.** Each point has a test.

| Point | What the test does |
|---|---|
| Two API instances never make the same document | Four workers with their own database connections race for 12 documents. Each is made once. |
| One document at a time for all instances | Three workers share a renderer that refuses a second document. All are finished, and waiting costs no attempt. The renderer's own tests check that it refuses. |
| A stopped server's work is taken over | After its lease, never before. A late result or failure changes nothing. |
| A finished document is never made again | Asked for again while the renderer fails. Row and file stay as they are. |
| Attempts are limited, and a document that always fails holds up no other | The first document in the queue breaks the connection each time. The others are finished at once. |
| Access is checked again before a document is made and at each download | Subscription ended, institution suspended, category licence removed |
| No files are left behind | After a failed print, storage that refuses the file, and servers that stopped in the middle |
| Only printable questions are drawn and counted | Draws, replacements, blueprint supply, passages and the list for choosing by hand |
| No permitted character prints as an empty box | The renderer prints all of them in regular, bold, italic and both |
| The three lists of characters agree | The database's list is compared over every character of Unicode |

**Killed on purpose.** On a full stack, the renderer and then the API were killed in the middle of a job. All documents were finished afterwards, each with exactly one file. The wait of up to five minutes after the API's death was shortened for this test.

**Broken on purpose.** 18 safeguards were removed one at a time in a scratch copy. The tests missed six. Three were gaps, closed with new tests: another institution with a licence for the same category, a late failure of an earlier attempt, and a missing answer in the solutions. The other three are doubled by a second check. After the review, 13 of the new safeguards were removed in the same way; the tests noticed all of them. Of the 17 safeguards of the final checks they missed one, the language of a replacement. That test was sharpened and now notices it.

**Existing tests that changed.** The documents journey continues the branding journey with the same institution, because a full run already uses all ten licence changes that one Owner session may make in 15 minutes. Tests of the preview now expect the new look. The documents journey now first tries to finalize a draft with a Hindi subtitle. The checks of the schema, of both Compose files and of backups now include documents and the renderer. No limit or security check was relaxed.

**Not tested.** Real printing on paper, screen readers, physical phones, and the renderer on a real Linux server or on an Intel or AMD processor.

The persistent database, the root `.env` file, the running local stack, staging and production were not touched.

## 6. Comparison with the client's samples

Six documents of a synthetic paper with 21 questions and two sets were made through the application and compared page by page with the client's PDFs. They cover all six formats, formulas, chemistry, diagrams, graphs as options, tables and a shared passage. They are kept outside the repository. In both sets, numbers, letters and solutions agree.

**The same:** the page border, header, boxed section title, text and number fonts, option columns, green letter, solution lines, key cells, and position and strength of the watermark.

**Decided on 26 December 2026**

| Finding | Decision |
|---|---|
| Pictures with a white background cut a rectangle out of the watermark, because it lies behind the content. The client's watermark lies on top. | Accepted. Pictures stay as they are, so that diagrams are easy to read. |
| For descriptive questions, the marking guide stands before the solution without a heading | Corrected: after the solution, with the heading "Marking Guide" |
| Blanks show every accepted spelling, such as "+7 / 7" | Corrected: different spellings of one answer are printed once. Answers that really differ, such as "newton / N", are all printed. Stored answers do not change. |
| A paper with text in another script is refused only after it is finalized. "Try again" is offered although it cannot help, and the key is made. | Corrected: checked before finalizing, in everything that is printed. No button that cannot help. |

**Intended differences:** date, time, marks, instructions and set in the header; a line with the rules of each section; a hint where several options may be correct; "Column I" and "Column II" with single lines in matching questions; no separation of a question from its options, which can leave space at the end of a page.

**Small differences:** the border ends 10 points higher, the first page has less room because of the longer header, option columns are slightly wider, and fractions on a line of their own are larger.

## 7. Open before production

The approval of Chromium requires these points to be validated on the real server. They cannot be tested on the development computer.

| Point | State |
|---|---|
| Sandbox on, no root, no privileges, no network, limits, clean-up, recovery | Tested in local containers. To be repeated on the server. |
| Whether the server's Linux allows Chromium's sandbox | **Open for the server.** It works on GitHub's Ubuntu machines: their check **PDF renderer** passed on 26 December 2026. Look for `ready` in the renderer's log on the server. |
| Intel or AMD processor | Works. GitHub's check passed on such a processor. |
| Free memory, processors and disk | **Open.** The limits of all services now add up to about 4.7 GB. Plan for a server with 8 GB. |
| Whether Coolify keeps the renderer without network | **Open.** Its current source code does. An application created with an old version may not. |

The [deployment guide](../../deployment/COOLIFY_STAGING_DEPLOYMENT.md) has the commands. If the sandbox is not possible, documents stay unavailable and everything else works. The sandbox must not be switched off.

## 8. Limits

- **A finished document cannot be made again**, also not after its layout is improved. A copy of the paper gets the new layout.
- **One document at a time** for all institutions together.
- **Documents do not expire** and use disk space, usually well under 1 MB each. Papers with many photographs can reach tens of megabytes.
- **Very many noisy photographs** in one paper can pass the limit of 64 MB for a page. The document then fails with an explanation.
- **A year typed into the text of a question** is printed.
- **Hindi and Kannada questions cannot be used in papers.** The question bank still shows them.
- **Words inside a picture are not checked.** The application cannot read them.
- **Signs without a font are refused**, such as ✅ or characters of a symbol font pasted from Word. They are never printed as an empty box. Permitting more needs a font and a migration.
- **Several API instances** share the queue safely, but they must share the storage and the renderer, and so run on one server.

### Characters written by their number

The last check before closing the phase compared the rule for permitted characters with what the renderer accepts. It found two differences. Both are corrected.

- **`\char` in a formula.** `\char"0939` prints a Hindi letter, but is itself plain text. Such a paper passed finalization, and then all its documents were refused. Nothing was printed wrongly. The API, the editor and the database now count such a formula as text that cannot be printed, whatever character it writes. The question bank still accepts it.
- **`\minuso`.** This sign is printed correctly, but the last check before printing refused it. It is now permitted.

The first migration was already merged, so the correction is a migration of its own. A new test renders every command of KaTeX and fails when one writes a character that the last check refuses. It covers later versions of KaTeX too.

## 9. Manual acceptance checklist

Deferred to the end of development. Use test accounts and an environment that may be changed.

**Documents**
- [ ] Finalize a paper with two sets, a logo, formulas, pictures, tables and a passage. Prepare all documents.
- [ ] Compare each document with the client's samples: header, sections, options, watermark, solutions, key.
- [ ] Take ten questions in set A and set B. Number, letter and solution agree in all three documents.
- [ ] Look at every page break. No question, formula or picture is cut without need.
- [ ] Print each document on paper. Text and formulas are sharp, and the watermark does not disturb reading.
- [ ] Do the same for an institution without a logo. There is no watermark.
- [ ] Open the solutions of a descriptive question with a marking guide. The guide has its own heading, after the solution.
- [ ] Open the answer key of a question with blanks. "+7" and "7" appear once. Answers that really differ all appear.
- [ ] Open a paper that was finalized with the old footer. Its documents show that footer.

**English only**
- [ ] Open the question picker of a draft. A Hindi or Kannada question is listed with the reason, and cannot be added.
- [ ] Draw a chapter that has English, Hindi and Kannada questions. Only English ones are chosen. The count says how many cannot be printed.
- [ ] Make a Photon Expert paper from a blueprint that needs more questions than can be printed. The shortage is explained, and the numbers of the blueprint stay.
- [ ] Open a draft that already has a Hindi or Kannada question. The editor and the preview name it, and the paper cannot be finalized.
- [ ] Replace that question at random. The new one is in English. The paper can be finalized, and its documents are made.
- [ ] Do the same with a question of which only the solution is in Hindi. The message names the number and shows nothing of the solution.
- [ ] In the question bank, find and edit a Hindi and a Kannada question as before.
- [ ] Finalize an English paper with Greek letters, formulas, powers of ten and chemical equations. All of them are printed.

**Access**
- [ ] Copy the address of a download and open it signed out, as Staff and as another institution. It is refused.
- [ ] Let the subscription end. Ready documents can no longer be downloaded.

**Operation**
- [ ] Do the checks of the PDF renderer in the deployment guide on the server.
- [ ] Restart the renderer while documents are waiting. They are finished afterwards.
- [ ] After the first scheduled backup, run `studyverse-verify-media`. It counts the documents and reports none missing.
