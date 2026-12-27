# Photon Educare • Start implementation in StudyVerse2

Act as the engineer in the existing StudyVerse2 checkout. Begin coding now. The project owner approved customizable copies for Photon Expert and delegated routine remaining choices to engineering. Use the defaults below and record meaningful assumptions in the implementation report. Skip further option rounds and planning-only deliverables.

## First delivery — institution access and test-focused navigation

1. Read the repo instructions, inspect Git status, fetch origin and check the latest origin/develop for the Phase 3 authorization and Phase 4 academic taxonomy work. Base feature/institution-access on origin/develop. If the branch already exists, inspect it and resume safely. Preserve unrelated local work using a separate worktree when needed. Do not merge the taxonomy branch on the owner's behalf. If Phase 4 is still pending, implement independent work on develop's schema and identify any blocked changes. Reuse the actual taxonomy once available. Never create a substitute category model.
2. Inspect the current NestJS session/identity, invitation and mail outbox, Owner/Staff administration, authorization guard and transaction checks, Prisma conventions, OpenAPI, Next.js routes and tests. Keep the current design, Caddy same-origin routing and single-command local Docker Compose. Document the institutional MVP as a short dated change alongside existing Photon Exam docs. Keep prior approved records intact. This brief supersedes learner-oriented assumptions for this release.
3. Start with failing tests for expired, unassigned and cross-institution access. Then implement a working vertical slice through the real database, API and UI. The adjacent src/ and tests/ are optional standalone reference code. Adapt their logic to the existing project where useful. Never copy the standalone package.json into the application or install a second runtime.
4. Support one account per institution and one institution per such account. Use the existing user/session mechanisms with a distinct institution identity or binding. Enforce uniqueness in PostgreSQL. Existing learners and administrators must never automatically acquire institution access. No shared admin login or emailed passwords. Preserve existing Owner and Staff sign-in, passkeys, authorization, explicit DENY rules, recovery and audit.
5. Default institution management to the platform Owner. Build an Institutions list and detail screen. The Owner can create an institution with name and unique contact email, send/resend an expiring single-use password-setup invitation using the existing mail outbox, suspend/reactivate access, and manage dated subscription periods and category assignments. Never silently convert an existing user's identity. Use a transaction and independent audit entry for each successful change. Keep previous subscription decisions and records. Avoid duplicating compatible functionality. No payment gateway or new automatic Staff grants.
6. Allow the institution to accept its invitation, sign in, recover its password, see its subscription and assigned categories, and contact Photon for manual renewal. Reuse the existing support channel if configured. Use a server-provided list of active assigned categories and a real authenticated institution landing page as the first end-to-end milestone. No fake paper counts, empty marketing cards or controls for unfinished features.
7. Enforce access on the server. Derive the institution from the authenticated session. Scope queries by institution and category and verify the actual resource owner. Filter the central bank by published/eligible status and the subscribed category. Never trust caller-provided institution or resource category metadata. No category grants means zero records. Empty SQL filters must never mean all categories. Keep platform Staff permissions separate from institution access.
8. Use start-inclusive and end-exclusive periods, server time, UTC instants and Asia/Kolkata for local date entry/display. An inclusive end date in the UI maps to the next local midnight. Show the actual expiry date clearly. On expiry allow access only to recovery, sign-out, subscription information and renewal. No questions, history, drafts, presentations, previews, exports, re-downloads or direct file access. Retain data. Renewal restores only currently licensed categories. Suspension blocks institutional access entirely. Recheck existing sessions immediately on access changes. Revoke affected sessions on suspension. Do not depend on cron jobs, frontend checks or stale claims.
9. Apply existing transaction authorization, locking and audit conventions to mutations. Check access again inside the write transaction. Scope asset, job, history, download and answer routes as they become available. Include negative tests for revoked access during writes. Reuse existing session infrastructure and avoid auth rewrites.
10. Hide Courses, Bookstore, cart, learner registration and student mock-exam entry points from the institutional release. Enforce scope on direct URLs, APIs and alternate sign-up paths as applicable, including Google. Preserve shared tables, existing users, reusable code and data. Keep the existing authentication regression paths covered under their intended mode. No Coming Soon tiles. Retain the current Photon Educare theme.
11. Use additive migrations only. Preserve all old SQL/checksums. Update the actual repository's workflow, verification scripts, checksum and migration fixtures, OpenAPI and route expectations as applicable. Verify fresh install and upgrade from the actual baseline on disposable PostgreSQL and Mailpit. Never send live messages. No persistent database changes. Never modify .env or show secrets.
12. Demonstrate Owner creates and invites institution → accept from Mailpit → sign in → observe inactive subscription → Owner activates NEET only → authorized NEET and denied JEE → expiry while signed in → renewal → suspension. Include two institutions, invalid and replayed invitations, grant removal, account collision, repeated submits, admin and learner isolation, and tests around the exact expiry instant. Test actual endpoints for all capabilities implemented, with no placeholder endpoints for later phases. Run applicable backend/frontend lint, formatting, typechecks, builds, Prisma validation, unit, database integration, browser and Compose checks. Keep failures distinct from unrun checks. Never weaken tests to obtain a pass.

Deliver the first working slice for review. Report the branch/base, changes, exact checks, migration effect, assumptions, blockers, and a short local walkthrough. Use the existing develop → feature → reviewed PR into develop workflow. Keep work uncommitted unless the owner has explicitly authorized Git publication. No push, PR, merge, staging change, production migration, DNS change or deployment. Do not stop for routine product questions. If blocked, continue independent work and report the specific dependency.

## Subsequent deliveries in dependency order

Start each subsequent feature from the updated develop after its dependencies land. Do not widen the first PR to include all these modules.

### Phase 5 — central question bank

- Reuse Phase 4 taxonomy placement checks and active editions. Owner and authorized Photon Staff author, review and publish versioned questions with existing action and answer permissions. Preserve recent-auth requirements for protected Staff operations. Institutions select approved content only. No institution-authored bank, free-form replacement questions, or changes to canonical content.
- Begin with a real manual-authoring journey through publication and institution selection for single-correct MCQs. Then cover multiple-correct, numeric, blanks, matching, descriptive, assertion-reason, statement, passages and grouped subquestions. Support difficulty, source, PYQ and year, Unicode including Hindi/Kannada, safe math, diagrams, media and tables. Keep answers/solutions out of list and preview payloads. No answer reveal by CSS alone.
- Indexed filters and server pagination from day one. Keep category pools separate. Add question counts to taxonomy impact checks. Plan for 200k reported questions and 500k target. Do not load all rows into application memory. Keep real import pending representative source files, rights and validation. No unattended extraction-to-publication.

### Phase 6 — paper builder and library

- Implement Manual first, Random second, Photon Expert third on shared selection logic. Enforce the 300 presented-question maximum per paper. Count each answerable subquestion once. Keep related questions and shared passages intact. Prevent duplicate logical question IDs even across revisions. Validate required versus presented counts, total marks, difficulty, section/format constraints and eligible placements. Use content-aware math and option rendering.
- Random uses subject/chapter/topic, quantities, difficulty, format, source and PYQ filters. Do not silently relax constraints or split groups. Return actionable shortages. For overlapping quotas, solve feasibility across the complete selection before reporting a shortage. Reject unexplained partial papers.
- Use Photon-managed published blueprint versions. Clone into an editable draft. Allow sections, quantities, marks, difficulty, instructions and duration changes. Derive Customized on the server. Never alter original templates or create institution-owned reusable blueprints. Do not hardcode unverified board patterns or scoring. Use an illustrative example only as a test fixture.
- Offer include all by default, last 30/90 days, current academic year using the configured syllabus/calendar, selected prior papers, or all prior papers. Indicate earlier use during manual selection. Exclusions apply to every selection path. Record usage at explicit finalization only, per institution, once per logical question per paper across all sets. Archives preserve history. Drafts, previews, re-downloads and presentations never record usage.
- Draft is editable with in-browser preview only. Require explicit confirmation to finalize. Pin revisions, branding, instructions, scoring and all previewed orders in one transaction. Protect against stale preview IDs, concurrent finalization and repeat-history changes. Use database uniqueness, locks and retry-safe semantics. Finalized and archived papers are immutable. Duplicate to edit. Default to allowing archive reads and exports while entitled.
- Generate one set by default, up to A–D. A retains original order. Shuffle whole groups within their parts only. Preserve option order. If distinct sets are impossible, request fewer sets. Each set's paper, key and solutions use one saved numbering map. Never reshuffle after preview.

### Phase 7 — exports and classroom delivery

- Match the supplied reference PDFs for A4 paper, key and solutions and 16:9 classroom slides. No exact copying of another app's UI. Use the institution's name and, if it has one, its logo. Decision of 26 December 2026: new papers, previews and generated documents carry no "Powered by Photon Educare" footer. The application itself keeps its Photon Educare branding. Papers finalized earlier keep the branding they were finalized with, including that footer. Every document of a paper uses the branding frozen at its finalization, and a missing or damaged logo is reported, never replaced by the current one. Keep equations, tables, graphics and choices together when feasible. Do not expose correct answers or PYQ year labels on exam papers. Include answer labels and explanations in solutions, and only numbered answers in the key.
- Preserve authorized document availability with no arbitrary 30-day deletion. Enforce entitlement on each retrieval and at generation time. Existing offline downloads cannot be revoked. A preview can restrict server download routes but cannot prevent screenshots or browser printing.
- Create independent presentation copies from a paper or select bank questions directly. Allow manual updates and adding random questions while retaining current picks. Save and manage title, subtitle, author, top/left/right MCQ alignment, light/dark theme, letters/numbers, three sizes, regular/bold, preview and PYQ visibility (on by default). Classroom PDF is questions only with a cover and normally one question per slide. No PPTX.
- Implement fullscreen Web Presenter with keyboard/touch navigation, direct jump, question count, Show Answer, Show Solution and Hide. Retrieve only authorized reveals on demand. Reset on every navigation, hide and session change. Reject stale replies even when returning to the previous slide.
- Deferred for this MVP: online exams, student dashboards, attempts, grading, results, video, commerce, payment automation and institution-specific staff accounts.

#### Phase 7A approach — approved 26 December 2026

**State.** Built on `feature/document-generation` and approved on 26 December 2026, with ADR-70 to ADR-74; ADR-76 was approved on 27 December 2026. The project owner merged it into `develop` on 27 December 2026. A small correction follows on the same branch. The [report](PDF_DOCUMENTS_PHASE_7A_REPORT.md) has the results, and what is still open on the server.

Phase 7A delivers the question paper, the detailed solutions and the answer key. Phase 7B delivers the classroom PDF. The layout follows the client's four sample PDFs. They stay outside the repository, and nothing in them (names, logo, questions, answers) may appear in code, fixtures or screenshots.

**Page layout, measured in the samples**

| Element | Measurement and rule |
|---|---|
| Page | A4 portrait. A thin border (0.75 pt) 14.25 pt from each edge on every page. The page number is centred below it, 12 pt. |
| Text | Liberation Serif, 12 pt on 15 pt lines, justified. Question numbers in Liberation Sans. English only, decided on 26 December 2026: a paper with text in another script, or a sign without a font, cannot be finalized. Draws, replacements, Photon Expert papers and counts use only questions that can be printed. |
| Header, first page only | Institution name, bold 19.5 pt, centred. Below it "Subjects : …" at the left and the title in bold at the centre. Solutions add "( Solutions )". A 1.5 pt rule closes it. |
| Additions to the header | The samples have no date, time, marks, instructions or set. Print those that the paper has, and the set when there is more than one. |
| Section heading | Bold, underlined, 13.5 pt, in a centred box with a rule below, such as "Physics - Section A ( MCQ )" |
| Question | Number at 18.5 pt, text from 41 pt to 564 pt. Pictures at the left inside the text. Tables use the full width. |
| Options | "A)" to "D)" in 4, 2 or 1 columns. The widest option decides, measured at its natural width. |
| Solutions | Question and options again, with the letter of the correct option in green. Then "Solution : (Correct Answer: C )" in bold, and the explanation. A marking guide follows under its own heading, "Marking Guide". The words carry the answer too, so nothing depends on colour. |
| Answer key | Centred grid of 10 columns, each cell 39 × 23.25 pt, such as "1 - C". Fewer, wider columns for sections with longer answers (several letters, numbers, matching). Descriptive questions show "See solutions". |
| Watermark | The frozen logo of the institution, centred on every page, 300 pt wide, opacity 0.2. No logo, no watermark. No platform name or footer on papers finalized under the new branding rule. It lies behind the content, so a picture with a white background covers it. Accepted on 26 December 2026: pictures are never changed for it. |

**Faults in the samples that are not copied**

- Options separated from their question at a page break. A question and its options stay together unless they are longer than a page.
- A "Solution" heading left alone at the bottom of a page, and formulas cut at the top of one.
- The watermark drawn over the text. Ours lies beneath it.

**How a document is made**

1. The API checks the session, institution, subscription, category and that the paper is finalized. It repeats the check when generating and at each download.
2. A document record is created for paper, set and kind. A background worker in the API takes one job at a time. Jobs survive a restart and have a limit for each institution, a time limit and a limited number of retries.
3. The API builds complete HTML from the frozen snapshot, its numbering map, the exact revisions and the frozen branding. It checks the checksum of every picture and logo, then embeds pictures at print size, with fonts and formulas. A missing or damaged file fails the job with a clear message.
4. The renderer container prints the HTML with a pinned Chromium and returns the PDF.
5. The API stores the PDF privately with its checksum and the versions of layout, renderer and fonts. A finished document never changes and does not expire. Backup and integrity checks include it.

Answers are read through a new operation for the institution's own finalized papers only. Each use is recorded in the audit log. Answers go into the PDF and are never sent to the browser as data.

**Rules for the renderer container**

- It has no network at all. Only the API can reach it, through a socket file in a volume that the two containers share. It has no route to the internet or the database, and holds no secrets.
- It runs as an ordinary user with a read-only file system, no capabilities and no new privileges, and with limits on memory, processor, processes and time.
- Scripts of the page are off. A content policy forbids everything that is not embedded, and **every request of the page is aborted as well**. In the trial the content policy alone did not stop a page from navigating elsewhere.
- Chromium's own sandbox stays on. Docker's default profile blocks it. Use that profile with only the calls for user namespaces added. Never use a privileged container or an unrestricted profile.
- If the sandbox cannot start, the renderer refuses to work and says why. It never falls back to printing without it.
- It accepts finished HTML only, never an address or a file path.
- Each document gets a new browser process and its own temporary folder. Both are removed afterwards, also after a crash or a timeout.

**Measured in the trial** (synthetic papers, one processor, locked-down container without network)

| Document | Pages | Time | Peak memory |
|---|---|---|---|
| Paper, 50 questions | 8 | under 1 s | 243 MB |
| Solutions, 50 questions | 12 | under 1 s | 277 MB |
| Solutions, 300 questions | 65 | 2.5 s | 858 MB |
| Solutions, 300 questions with 150 pictures at print size | 97 | 5 s | 1.2–1.4 GB |

- Set the memory limit to 2 GB and print one document at a time. The last document fails with 1 GB. The third fails with 512 MB.
- Embed pictures at print size. 80 pictures of 1600 × 1200 pixels crashed the renderer at 1 GB. Reduced to 900 pixels they needed 571 MB.
- The trial image has 1.36 GB. Install only the needed fonts and libraries to reduce it.
- The same input gave the same file twice, apart from its creation time.

**To be validated before production**

| Point | Evidence needed |
|---|---|
| Sandbox | On, with the narrowed profile, on the server itself. Its Linux may restrict user namespaces. The trial tested it only with Docker's profile switched off. |
| Container | Ordinary user, no capabilities, no privileged mode, checked on the running container |
| Isolation | Hostile pages reach no address, file, database or other service, by any route tried |
| Limits | Time, memory, processor and processes: a page that exceeds each one fails alone, and the next document succeeds |
| Recovery | The browser, the renderer and the API are each stopped during a job. The job finishes once, and no temporary files or unfinished documents remain. |
| Queue | One document at a time, a limited number of waiting jobs for each institution, and limited retries. A repeated request gives the same document. |
| Server | Free memory for 2 GB more, processor and disk, measured on the server |

**Order of work.** Start `feature/document-generation` from develop after Phase 6 and the branding work are merged.

1. Renderer container with the rules above, its fonts, and tests with hostile pages.
2. Document records, worker, private storage, backup, download with access checks.
3. Question paper for sets A to D, with progress and download on the paper's page.
4. Protected reading of answers, then the answer key and the solutions.
5. On-screen preview brought in line with the documents: same fonts, watermark in place of the logo above the name.

**Tests.** Compare page count, positions and text with the measurements above, for synthetic papers with each question format, long formulas, chemistry, wide tables, large pictures and passages across pages. Check that numbers and answers agree between paper, key and solutions for all four sets, and that papers show no answers and no PYQ years. Cover papers without a logo, with a replaced or damaged logo, and with the earlier footer. Cover other institutions, expiry and suspension during generation and at download, restart during a job, and repeated requests.

**For Phase 7B, from the sample.** 16:9 slides (1137.77 × 640 pt): a cover with institution name and title, then one question on each slide. A blue bar and a "QUESTION n" tab at the top, round blue option letters in 4 or 2 columns, and PYQ remarks such as "[NEET 2022]" in bold blue italics after the question. The line at the bottom names the author of the presentation. The sample's questions are pictures. Ours are real text. Sources and years are not in the paper snapshot, so they must be read from the exact revisions.
