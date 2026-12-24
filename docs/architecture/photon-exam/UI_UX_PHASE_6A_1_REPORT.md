# Phase 6A.1 · UI/UX refinement

**Status:** implemented, verified and approved on 24 December 2026, on `feature/paper-builder` after the Phase 6A head `bff5327`. Not merged or deployed. At the time of this report Phase 6B and PDF generation had not started.

**Scope kept:** frontend only. No migration, backend, authentication, authorization, dependency or `.env` change. Improvements that need the backend are listed under [Backend items for approval](#backend-items-for-approval).

## Result

- Of the 22 audit findings, 20 are fixed and 2 were already resolved in Phase 6A and still hold. Three of the fixed ones have a smaller remaining part that needs the backend.
- A failed save no longer removes the paper. The editor explains what happened and offers a way forward for each case.
- A paper is built in three steps, with Save Draft and the score always visible.
- No page scrolls sideways at any tested width from 320 to 1440 px, in either theme.

## What changed

### Approved decisions

| Decision | Implementation |
|---|---|
| Three-step builder | Examination details, Questions and sections, Review and preview. Moving between steps keeps every entry. Saved drafts open on Questions. |
| Unequal optional marks | The backend rule is unchanged. A message names each question that would change and its present marks. "Set all to 3 marks" applies it on one click. Nothing changes before that click. |
| Question-level marks | Section marks and overrides work as before. The question form now says its marks are for reference. In the editor each question shows whether its marks come from the section or were set for that question. |
| Concurrent editing | A stale save is refused as before. The page offers "Save my changes as a copy" and "Open the latest saved version", which asks before discarding anything. The copy is an ordinary new draft through the existing create route, so the server checks licence, revisions and scoring again. |
| Footer and marketing | The address and social-link placeholders are gone. Support email and phone remain. Home, About, Contact, sign-in and footer describe examination paper creation for institutions. |

### Loss of work

| Situation | What the person sees |
|---|---|
| No answer from the server | "Not saved: the server did not answer", with "Try saving again". The retry first checks whether the last attempt was saved, so it neither adds a second paper nor reports a false conflict. |
| Too many requests | The same, with advice to wait a minute |
| Session ended or institution suspended | The paper is hidden. The page explains how to sign in again in a new tab and that access may be suspended. |
| Subscription ended | The paper is hidden, the end date is shown and support contacts are offered. This also happens at the last moment of the subscription without any click. |
| Category withdrawn | The paper is hidden and the reason is given |
| Paper changed or discarded elsewhere | Nothing is overwritten; a copy can be saved |
| Copy refused | The reason is given, and both ways out remain |
| Leaving with unsaved work | A question before links, Back and log out, and the browser's own question before closing or reloading |

Hidden work stays only in the memory of that tab. It returns after the server confirms the same account's access. If a different account signs in, it is deleted. Question content, session tokens and private images are not written to localStorage, sessionStorage or IndexedDB.

### Other screens

- **Question bank and picker:** question text and labelled options are separate, with mathematics, chemistry, tables and images rendered. Chosen filters are listed in full. Compatible filters stay when the section changes, and incompatible ones are cleared. Errors offer a retry and an empty search offers to clear the filters.
- **Preview:** a white sheet in both themes. It has the institution's name, date, time allowed, maximum marks, marks per question and "Powered by Photon Educare". Difficulty, revision, syllabus edition and previous-year remarks are not shown.
- **Dashboard and My Question Papers:** create and browse actions first, then recent papers. The papers list is compact, and the discard question names the paper.
- **Taxonomy:** the Owner can create a subject while adding it to a draft edition. Staff see whom to ask and get no create button.
- **Equation entry:** pasted LaTeX is recognised and conversion is offered, never applied by itself. Symbols work without first clicking a text box.
- **Owner screens:** readable question list on phones, styled staff form, question bank card on the console home.
- **Common:** in-page confirmation boxes, dates in one format, correct singular and plural, distinct control names for screen readers.

## Audit findings

| # | Finding | Status | Evidence |
|---|---|---|---|
| 1 | Questions unreadable in lists | Fixed | Browser check, pictures |
| 2 | Editor wider than a phone | Fixed | Width sweep |
| 3 | A refused save removed the editor | Fixed | Unit tests and three browser engines |
| 4 | A stale save offered only to lose the work | Fixed | Unit tests and three browser engines |
| 5 | One different optional mark blocked saving without help | Fixed; saving such a draft needs the backend (B4) | Unit tests and three browser engines |
| 6 | Saved drafts opened at the details | Fixed | Unit tests and three browser engines |
| 7 | Filter values cut off | Fixed: closed lists can still shorten a long name, and the chip shows it in full | Browser check, picture |
| 8 | Filters lost on section change | Fixed | Unit tests and three browser engines |
| 9 | Picker errors had no retry, empty results no way out | Fixed | Unit tests |
| 10 | Mark overrides did not show the default | Fixed | Unit tests |
| 11 | Pasted equations stayed raw | Fixed for new entry; existing questions need their author (see limitations) | Unit tests, browser check |
| 12 | Empty subject list was a dead end | Fixed | Unit test, browser check as Owner |
| 13 | Staff view of the empty subject list, not verified before | Fixed | Browser check as Staff; the server still answers 403 to subject creation |
| 14 | Section ownership and duplicate prevention | Already resolved, still holds | Unit and integration tests |
| 15 | No answers reach institutions | Already resolved, still holds | Integration test and a scan of institution responses |
| 16 | The preview did not look like a paper | Fixed | Browser check in both themes |
| 17 | Back gave no warning | Fixed | Three browser engines |
| 18 | Papers were hard to reach | Fixed | Pictures |
| 19 | Ended access was unclear; expiry by date untested | Fixed; suspension wording needs the backend (B2) | Seven browser checks |
| 20 | Wording and native confirmation boxes | Fixed | Tests, pictures |
| 21 | Owner screens on a phone | Fixed; formulas in the Owner's list need the backend (B6) | Width sweep, pictures |
| 22 | Controls shared one name for screen readers | Fixed | Unit tests, accessibility scan |

No finding is deferred or still outstanding.

## Verification

All checks used disposable local stacks and synthetic accounts.

### Regression gates

| Gate | Result |
|---|---|
| Migration checksums, backend lint, format, types, Prisma validation | Passed |
| Backend unit tests | 309 passed |
| Backend integration tests | 312 passed |
| Frontend lint and types | Passed |
| Frontend unit tests | 645 passed |
| Browser suite against the API and PostgreSQL (CI step) | 6 passed, plus 2 learner tests |
| Frontend Chromium suite | 231 passed |
| Compose verification | Passed, 7 browser tests |
| Migration failure check | Passed |
| Staging simulation | Passed |

### Checks for this phase

| Check | Result |
|---|---|
| Editor flow: filters, scoring, network failure, lost answer, conflict, copy, Back, first save | 11 of 11 in each of Chromium, Firefox and WebKit |
| Access: expiry by date, expiry at the last moment, sign-out, other account, withdrawn category, suspension | 7 of 7 |
| Taxonomy as Owner and Staff | 5 of 5 |
| Accessibility rules (WCAG 2.1 A and AA) on 17 pages in both themes, keyboard use, equation entry, candidate preview, answer secrecy | 21 of 21 |
| Sideways overflow at 1440, 1280, 1024, 768, 390, 360 and 320 px, plus 720 px as 1440 px at 200% zoom, in both themes | 416 of 416 views |
| Log out and closing the tab ask first, desktop and phone, in Chromium | 8 of 8 |
| Realistic paper | 20 questions, 16 to answer, 30 of 30 marks |

The large paper had 100 questions in 4 sections, 400 marks:

| Action | Time |
|---|---|
| Open the editor | 266 ms |
| Change section | 132 ms |
| Save | 117 ms |
| Open the review step | 196 ms |
| Open the preview | 237 ms |

These times are from a local machine and do not predict staging. They were measured shortly before the last label and message corrections.

### Changes to existing tests

- **Paper builder and navigation tests** follow the approved screens: steps, section tabs, in-page confirmation boxes and new control names. The checks on ownership, passages, secrecy, licensing and scoring remain. The navigation test now requires that no "coming soon" text appears.
- **Institution access test** now waits for a fresh request allowance, using the suite's existing helper. The committed identity tests made exactly 240 requests in a minute, the API's limit. The dashboard's recent papers add a request, which passed it. The limit is unchanged.
- **Accessibility scan** leaves out the symbol toolbar. Buttons such as "√x" are named "Square root" for screen readers. WCAG exempts symbols from the rule that the name must contain the visible text.
- **Shared sign-in folder:** the CI browser step, Compose verification and staging simulation all keep the test Owner's passkey in `tests/integration/test-results/`. Run them one at a time. Overlapping runs replaced each other's passkey twice during this work, and each time the CI step failed at Owner sign-in.
- **Unit tests under heavy load:** tests can pass their 5-second limit when several suites run at once on one machine, including tests this phase did not touch. Run alone, the suite passes.

## Remaining limitations

1. **Existing raw LaTeX stays raw.** The editor does not rewrite published questions. An author must open a new revision and accept the conversion.
2. **Closing or reloading the tab loses unsaved work**, after the browser's warning. This follows from not storing question content in the browser.
3. **A copy can be refused** if a chosen question was revised or withdrawn, or the syllabus edition has retired. The server does not say which question.
4. **"Save my changes as a copy" adds a second paper.** The two versions are not merged.
5. **Checked in browser engines, not on physical phones** or with a screen reader in use.
6. **Text to confirm:** the About page still has the founder and director quotations and "10 years of experience in online classes", word for word as before.

## Backend items for approval

None of these is implemented.

| # | Item | Why |
|---|---|---|
| B1 | Request key for creating a paper | Lets the server itself prevent a duplicate after a lost answer. The page now looks for the earlier save instead. |
| B2 | Separate answer for a suspended institution | It is now the same as an ended session, so the page has to mention both. |
| B3 | Tell a cancelled subscription from one that never existed | Both now read "Not active". |
| B4 | Allow saving a draft with unequal optional marks as unfinished | It would need a rule for the provisional total. |
| B5 | Name the question that is no longer eligible | The page could then point to it. |
| B6 | Structured question text in the Owner's list | The list receives plain text, so formulas are missing or raw there. |

## Screenshots

"Before" is the committed Phase 6A frontend and "after" is this work, on the same sample data.

### Changed screens

**Paper editor**
![Paper editor before and after](phase-6a-1-screenshots/paper-editor.webp)

**Create paper**
![Create paper before and after](phase-6a-1-screenshots/create-paper.webp)

**Paper preview**
![Paper preview before and after](phase-6a-1-screenshots/paper-preview.webp)

**Question bank**
![Question bank before and after](phase-6a-1-screenshots/question-bank.webp)

**My Question Papers**
![My Question Papers before and after](phase-6a-1-screenshots/my-question-papers.webp)

**Institution dashboard**
![Institution dashboard before and after](phase-6a-1-screenshots/institution-dashboard.webp)

**Ended access: dashboard**
![Ended access dashboard before and after](phase-6a-1-screenshots/ended-access-dashboard.webp)

**Ended access: paper**
![Ended access paper before and after](phase-6a-1-screenshots/ended-access-paper.webp)

**Owner: console home**
![Owner console before and after](phase-6a-1-screenshots/owner-dashboard.webp)

**Owner: question bank**
![Owner question bank before and after](phase-6a-1-screenshots/owner-question-bank.webp)

**Owner: new question**
![New question before and after](phase-6a-1-screenshots/owner-new-question.webp)

**Owner: staff**
![Staff page before and after](phase-6a-1-screenshots/owner-staff.webp)

**Public home**
![Public home before and after](phase-6a-1-screenshots/public-home.webp)

**Contact**
![Contact before and after](phase-6a-1-screenshots/public-contact.webp)

### New states

**Step 1**
![Examination details](phase-6a-1-screenshots/step-1-details.webp)

**Step 3**
![Review and preview](phase-6a-1-screenshots/step-3-review.webp)

**Filters in use**
![Filters and chips](phase-6a-1-screenshots/filters-and-chips.webp)

**Unequal optional marks**
![Unequal optional marks](phase-6a-1-screenshots/unequal-optional-marks.webp)

**Changed elsewhere**
![Concurrent edit](phase-6a-1-screenshots/concurrent-edit.webp)

**Access ended while editing**
![Access recovery](phase-6a-1-screenshots/access-recovery.webp)

**Leaving with unsaved work**
![Leave without saving](phase-6a-1-screenshots/leave-without-saving.webp)

**Empty subject list, Owner and Staff**
![Empty subject list](phase-6a-1-screenshots/taxonomy-empty-subjects.webp)

**Equation entry**
![Equation entry](phase-6a-1-screenshots/equation-entry.webp)

**Dark theme**
![Dark theme](phase-6a-1-screenshots/dark-theme.webp)

## Manual acceptance checklist

Use a test institution with an active subscription. Items marked (Owner) need the Owner's account.

**Build a paper**
- [ ] Create a paper: enter details, choose questions in two sections, review and save.
- [ ] Move between the three steps. Every entry is still there.
- [ ] Reopen the draft. It opens on Questions, and the details are one click away.
- [ ] Set a section to "answer any 4 of 6" and give one question different marks. The message names that question, and nothing changes until you press "Set all to…".
- [ ] Enter a maximum that differs from the total. The difference is shown beside the score.
- [ ] Choose a chapter filter, then change section. The filter is still there.
- [ ] A question used in one section cannot be ticked in another.

**Protect the work**
- [ ] Turn the network off and save. The paper stays. Turn it on and press "Try saving again".
- [ ] Open the same paper in two tabs and save in both. The second offers a copy or the latest version.
- [ ] Change something and press Back, a menu link and Log out. Each asks first.
- [ ] Log out in another tab, then save. The paper is hidden. Sign in again, press "Check again", and it returns.
- [ ] (Owner) Cancel the test institution's period while a paper is open, then save as the institution. The questions disappear and the notice is clear.

**Look and read**
- [ ] The preview is white in both themes and shows no difficulty or previous-year remark.
- [ ] Repeat one paper on your own phone. Nothing scrolls sideways.
- [ ] (Owner) Paste LaTeX without $ signs into a new question. Conversion is offered.
- [ ] (Owner) Create a subject while adding it to a draft edition. A Staff account has no such button.
- [ ] Read the Home, About and Contact text. Confirm the quotations and the "10 years" statement.
