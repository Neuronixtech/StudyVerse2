# Photon Exam — Functional requirements v2

**Project:** StudyVerse / Photon Educare  
**Date:** 2026-12-13  
**Status:** Working requirements baseline; not final client sign-off or implementation authorization.

## 1. Purpose and scope

The client has prioritized the examination module over the video pipeline. Photon Exam expands the original student assessment module into an administrator-managed question bank, paper builder, saved-paper library, printable and classroom materials, and online examination engine. The existing StudyVerse integration branch is `develop`. Keep the current application theme, backend architecture and role model unless a separately approved change is required. Video architecture and implementation are deferred.

Evidence hierarchy: explicit client annotations take precedence over the initial architecture and ExamBro references. An approved feature does not automatically approve every setting visible in a reference application. See [CLIENT_CLARIFICATIONS.md](CLIENT_CLARIFICATIONS.md) for sources, assumptions, conflicts and open decisions. Requirements below are assigned stable IDs for later traceability; implementation approaches are proposals unless stated otherwise.

## 2. Six major functional areas

| ID | Area | Scope |
|---|---|---|
| FR-01 | Question bank | Categorized questions, answers, solutions and academic metadata; authoring and file-based addition |
| FR-02 | Exam builder | Manual selection, Random generation and Photon Expert prepared papers |
| FR-03 | My Exam Papers | Save, retrieve and reuse selected papers |
| FR-04 | Paper PDF generation | Printable question paper, answer key and detailed solution PDFs |
| FR-05 | Online mock examinations | Scheduled, timed, single-attempt assessments, scoring and performance analysis |
| FR-06 | Classroom presentation PDF | Question-based teaching materials with configurable presentation layouts; PDF only, not PPTX |

Source: client annotations pp. 1, 5–6 (C1).

## 3. Academic taxonomy and question organization

| Category | Subjects / scope |
|---|---|
| NEET | Physics, Chemistry, Biology |
| JEE Main | Physics, Chemistry, Mathematics |
| JEE Advanced | Physics, Chemistry, Mathematics |
| KCET | Physics, Chemistry, Mathematics, Biology |
| Foundation (classes 6–10) | Physics, Chemistry, Mathematics, Biology, Mental Ability; NCERT-based objective questions |
| School Academics | Mathematics, Science, English, Hindi, Social Science, Kannada, Information Technology |
| College Academics | Physics, Chemistry, Mathematics, Biology, Kannada, Hindi, English, Computer Science |

**FR-07 — Academic navigation.** Support category, subject, academic level/class, chapter and topic. For academic papers, account for board and syllabus; Karnataka Board and CBSE are named by the client. Exact class coverage and syllabus versions remain open. A possible navigation path is JEE Main → Physics → Class 11 → Units and Measurements → Dimensions. This is not a prescribed database hierarchy.

**FR-08 — Category-specific question pools.** The client requests separate questions per exam because question levels differ, without copying questions across categories. Do not automatically share questions across NEET/JEE/KCET. Common subject or taxonomy metadata may be reused (engineering proposal). Separate physical databases or tables per category are not required.

**FR-09 — Language.** The original interface is English-only. Hindi and Kannada appear as academic subjects, so question content should support their scripts, including exports. Whether bilingual content or wider non-English subject content is needed remains open.

Sources: A1 pp. 1–4; C1 pp. 1–3, 7.

## 4. Question bank and ingestion

**FR-10 — Inventory and scale.** Approximately 200,000 existing questions across all categories were reported by the project owner; the annotated client document requests expansion to 500,000. These are a reported inventory and growth target, not a verified count of clean, import-ready records.

**FR-11 — Administration.** Provide administrators with flexibility to add and maintain questions. Word, image and PDF are explicitly identified as addition methods. Manual authoring is part of our proposed workflow. Exact bulk-import semantics and existing file formats remain unresolved; obtain representative source samples before committing to extraction technology.

**FR-12 — Question content.** Support question stems, answer options, correct answers, solutions, scientific notation, equations, images and diagrams, and where applicable passages, graph-based options and tables. Difficulty: Easy, Medium, Hard. Preserve source/PYQ metadata; distinguish question format from structural tags and marks.

| Dimension | Examples |
|---|---|
| Response format | Single correct MCQ, multiple correct MCQ, numeric, fill in the blanks, matching; descriptive for academic papers |
| Structure / presentation | Assertion-reason, statement-based, diagram-based, case study / passage-based |
| Source | PYQ or non-PYQ; category-specific source and year where available |
| Scoring | Positive, negative and partial marks as applicable; policies not yet settled |

A PYQ can also be an assertion-reason MCQ with a diagram. These dimensions must not be forced into one mutually exclusive type enum. For case studies, support a shared passage with related questions (proposed representation).

**FR-13 — Ingestion safety (proposal).** Upload → extract or manually enter → draft → review → validate → publish. Do not publish machine-extracted questions without review. Validate answers, equations, diagrams, category placement and duplicates. Preserve provenance and obtain content rights confirmation. OCR/AI extraction from arbitrary documents is not assumed to be approved.

Sources: C1 pp. 1–4, 7, 10; E3/E4. Existing question-bank samples have not been supplied here.

## 5. Exam creation methods

**FR-14 — Manual.** Select category and subject, browse chapters/topics and eligible questions, choose individual questions, show selected count and total marks, review, save or proceed to output. Provide search and filter controls. The detailed question selection interaction remains to be designed.

**FR-15 — Random.** Configure subject, chapter, topic and question quantities; separate MCQ/numeric counts where applicable; chapter/topic allocations; difficulty and structure filters; PYQ criteria; No Repeat. Display available counts and total marks. Client wants different questions across exams, but historical exclusion scope is open. Prevent duplicate questions within a single paper. Recommended: reject infeasible configurations with actionable shortages rather than silently relaxing constraints. Do not implement permanent global exclusion by default.

| Filter | Evidence / notes |
|---|---|
| Difficulty | Easy, Medium, Hard |
| Structure / format | AR & Statement, Match Type, Numeric; support other applicable formats |
| JEE PYQ | No PYQ, JEE Main, IIT shown |
| NEET PYQ | No PYQ, NEET, AIIMS, AIPMT shown |
| KCET PYQ | KCET shown |
| Other controls | No Repeat, Options, Solution; precise semantics open |
| Sources | NCERT retained in initial annotation; ExamBro shows additional source tabs, not approved for replication |

**FR-16 — Photon Expert.** Select ready-made expert papers. Ownership, review, editing and duplication permissions are open. Do not assume a new external expert role is required.

**FR-17 — Paper limit.** Maximum 300 questions per paper is marked approved in C1 p. 5. Confirm counting semantics for passage subquestions and multiple sets during detailed design.

Sources: A1 pp. 1–4; C1 pp. 4–5; E2.

## 6. Academic examination blueprints and marking

**FR-18 — Board-specific papers.** Academic papers should follow current prescribed Karnataka Board and CBSE templates and blueprints. Obtain authoritative client-supplied examples for supported classes, subjects and years. Do not treat the sample unit test as a universal pattern.

| Academic category | Client-described question types |
|---|---|
| Foundation | NCERT-based objective questions: matching, fill in blanks, single and multiple correct answers |
| School | MCQ; 1, 2, 3, 5-mark questions; case studies / paragraphs with related questions |
| College | MCQ; fill in blanks; 1, 2, 3, 5-mark questions; five-mark numerical questions were in the initial reference and should be retained pending clarification |

**FR-19 — Blueprint capability (proposal).** Model board, class, subject, academic year/version, exam type, duration, total marks, instructions and sections. Sections need question format, count presented, count required, marks and applicable chapter/topic distribution. Preserve optional-question rules and theory/numeric subdivisions.

Illustrative sample from C1 pp. 8–9: first PUC unit test, December 2026, 90 minutes, 35 marks.

| Section | Presented | Answer | Marks per answered question | Section marks |
|---|---:|---:|---:|---:|
| A — MCQ | 5 | 5 | 1 | 5 |
| A — Fill blanks | 3 | 3 | 1 | 3 |
| B | 4 | 2 | 3 (inferred) | 6 |
| C | 4 | 2 | 3 | 6 |
| D — Theory | 4 | 2 | 5 | 10 |
| D — Numerical | 2 | 1 | 5 | 5 |
| Total | 22 | 15 | — | 35 |

Source note: Part B says answer any two and prints `2 × 3 = 6`; 3 marks per answered question is inferred from that instruction and the stated 35-mark total. Earlier discussion incorrectly listed 2 marks per answered question. Confirm intended Part B policy before encoding any blueprint.

Competitive marking, optional-question rules and section timing must be confirmed by the client, not inferred from example screens. No online descriptive evaluation is required (C1 p. 7). Proposed initial approach: descriptive questions are printable only; confirm whether descriptive response collection without grading is expected.

## 7. Save and manage examination papers

**FR-20 — Saved papers.** Name, save, retrieve and reuse a selected paper. Category filtering, creation mode/date, total marks and downloadable outputs are visible in E5. The group/personal field exists in references; its business meaning is open.

A saved paper, an online publication and a generated output are distinct concepts. A single saved question selection should support the following outputs:

```mermaid
flowchart TD
  Q[Question bank] --> M[Manual / Random / Photon Expert]
  M --> P[Saved paper]
  P --> D[Question paper / answer key / solution PDF]
  P --> O[Published online mock test]
  P --> C[Classroom presentation PDF]
  O --> A[Student attempts and results]
```

**FR-21 — Lifecycle (proposal).** Support viewing, renaming drafts, editing drafts, duplication, regeneration, archiving and deletion of generated files without deleting the underlying exam/history. Preserve exact question versions, ordering and scoring for published tests and submitted attempts. Bank edits must not mutate historical papers or results. Determine snapshot/retention rules for saved but unpublished papers.

Sources: A1 pp. 4–6; C1 p. 5; E5.

## 8. PDF question paper generation

**FR-22 — Paper outputs.** Generate question paper, answer key and detailed solution PDFs with preview. Client marks header/image, institute name, test name, date, duration, hide date/time, logo/text watermark and border options as accepted. Mathematical and scientific content must render accurately. PDF retrieval must not expire after 30 days; client explicitly says no expiry. Storage and regeneration approach is an internal design decision subject to retention requirements.

**FR-23 — Additional reference settings (not confirmed).** E3 shows A–D or 1–4 labels, exam group, configurable starting question number and a Paper Set selector (1–4). Confirm required settings and whether sets differ by question order, option order or selection. If shuffling is supported, keep set-specific answer keys and solutions aligned. Automatic content-aware option layout with an optional override is recommended.

**FR-24 — Rendering quality.** E4 illustrates fractions, roots, superscripts/subscripts, Greek symbols, vector notation, physics diagrams, graph-based answer options and multiple column arrangements. Reuse a structured content representation across the editor, bank preview, test runner and exports. Validate page breaks, numbering, readable images and equations. The reference preview shows a Biology-style title with Physics questions; use metadata consistency checks and preview to catch mismatches. Do not copy the reference application's branding or assets into production.

Sources: A1 pp. 5–6; C1 p. 5; E2–E5.

## 9. Classroom presentation PDF

**FR-25 — Output.** PDF only; no PPTX export engine. Retain the accepted presentation customization: title, subtitle, created-by, light/dark theme, normal/medium/large font size, regular/bold, MCQ alignment top/left/right, A–D or 1–4 labels, show/hide PYQ remarks and preview. Landscape slide-like pages are a proposal. Question-only versus answer/solution inclusion remains open.

Sources: A1 p. 8; C1 p. 5; E1.

## 10. Online mock examinations

**FR-26 — Publish and schedule.** Configure mock test title, availability start/end, duration, option labels, shuffle questions and save exam. Personal/group option shown; semantics unresolved. Retain relevant existing test runner features: overall/section timers where applicable, palette, mark for review, clear response, save/next and manual/automatic submission. Distribution and subscription policies require reconfirmation.

**FR-27 — Attempts.** Student gets one attempt and cannot retake the same examination after final submission. Definition of same paper versus publication remains open. Recommended: resume the existing active attempt after refresh or reconnect, never create another active attempt. Server owns time and state. Late entry and end-time clipping need confirmation.

**FR-28 — Scoring and release.** Automatically evaluate supported objective responses under the approved marking rules and provide results and accuracy analysis. No online descriptive evaluation. Client says solutions after final submission and also after exam duration; precise release timing remains unresolved. Recommendation: for shared scheduled exams, withhold answers/solutions until the global availability window closes; for personal practice, if supported, release after submission. Never expose answer keys to the student prematurely via API payloads, assets or PDFs.

**FR-29 — Immutability and consistency (engineering baseline).** Published versions and submitted attempts must remain immutable. Submission/scoring must be idempotent, concurrency-safe and use the exact published content/scoring snapshot. Handle timeout, disconnected clients and duplicate submissions without losing answers or creating new attempts.

Sources: A1 pp. 5, 7; C1 pp. 6–7; previous StudyVerse exam requirements.

## 11. Access and security

Admin is indicated by the client (C1 p. 10). Proposed baseline: existing Owner and appropriately authorized Staff manage bank/papers/publication; learners consume allowed published tests; visitors retain the previously agreed demo access, subject to reconfirmation. Do not introduce teacher/institute tenancy without explicit approval. Final role/action matrix, subscriptions and asset access remain open.

Existing project finding: granular backend staff permission enforcement was deferred during authentication integration. Implement and test it before exposing new protected question-bank or exam administration endpoints. UI permission checks are not an authorization boundary. Protect answers, source documents, exports and audit events; enforce resource ownership and server-side entitlement checks. Keep the existing manual authentication UAT and production-security gates tracked separately.

## 12. Quality attributes and acceptance approach (proposed)

- Design for 500,000 questions, including realistic rich media. Benchmark indexed filtering, pagination, random selection, ingestion and concurrent exam activity using representative data; agree latency and concurrency targets rather than inventing SLAs.
- Retain current modular monolith and PostgreSQL as the starting point; no separate search service, microservices or AI dependency is justified solely by question count.
- Validate uploaded file types and sizes; isolate processing, sanitize rich content, and authorize asset retrieval. Preserve original documents and extraction provenance as permitted by rights/retention policy.
- Automated tests must cover quota feasibility, duplicate prevention, category isolation, scoring, version immutability, access boundaries, answer secrecy, timing, reconnect/submit races, PDF math/images/language rendering and failure recovery.
- Verify independent frontend/backend builds, disposable database migrations, Docker Compose startup and existing regression gates. No production migration or deployment is authorized by this document.

## 13. Changes from the original scope

| Original | Revised |
|---|---|
| Admin-published tests and limited question bank | 200k reported / 500k target question bank and advanced paper building |
| Limited question formats | Rich objective formats, diagrams, case studies and printable descriptive questions |
| Manual test creation | Manual, constrained Random and Photon Expert |
| Limited saved tests | Reusable saved-paper library separated from online publications |
| No printable/classroom output | Paper, answer key, solution and classroom PDFs; no PPTX |
| Limited board patterns | Board-specific blueprints and optional-question sections |
| Unresolved retake rules | One attempt, no retake after submission |
| English-only interface | English interface remains baseline; language-subject content needs script support |

## 14. Proposed implementation planning areas (not approval to build)

1. Repository and schema audit; permission enforcement prerequisite.
2. Academic taxonomy and question bank/content model with versioning.
3. Representative ingestion feasibility spike and reviewed import workflow.
4. Blueprint model; manual, random and expert builder; saved papers.
5. Shared content rendering and PDF outputs.
6. Online publication, attempt lifecycle, evaluation and analytics.
7. Full regression, security, performance and client acceptance.

Exact order and first-release scope require approval. Do not start schema migrations or implementation until the next planning step is authorized.
