# Photon Exam working decisions

13 December 2026 · Design baseline for the existing StudyVerse applications

The project owner accepted the Phase 0 audit and authorized detailed architecture documents. The client response supplies the business evidence. The project owner's provisional selections supply working assumptions for design. A change of status requires an explicit decision, approver, date and affected FR/RQ IDs. The original [clarification register](CLIENT_CLARIFICATIONS.md#L69) remains the source of pending client answers. [Requirements](PHOTON_EXAM_REQUIREMENTS_V2.md#L13) · [Phase 0 audit](../../architecture/photon-exam/REPOSITORY_ARCHITECTURE_AUDIT.md)

## Explicit client requirements

Page references are to the [annotated response](Notes_261206_214722.pdf). A tick on a capability supports that capability. The adjacent screen controls do not all carry the same evidential weight.

| FRs | Client evidence | Boundary of the answer |
|---|---|---|
| FR-01–06, FR-14–16, FR-20 | p. 1 endorses the bank, builder with Manual/Random/Expert, My Exam Papers, printable outputs, online mocks and classroom materials. p. 10 identifies Admin. | Staff grants, learner practice generation, Expert ownership and first-release sequence remain open. |
| FR-07–09, FR-12, FR-18 | pp. 1–3 identify NEET PCB, JEE Main/Advanced PCM, KCET PCMB and Foundation 6–10 with PCMB and Mental Ability, NCERT objective content. School includes Mathematics, Science, English, Hindi, Social Science, Kannada and IT. College includes PCMB, Kannada, Hindi, English and Computer Science. Each exam needs its own question pool. p. 7 names Karnataka Board and CBSE. | Subjects identify scripts that must render. Class coverage, bilingual presentation and official board/year patterns need evidence. |
| FR-10–13 | p. 10 gives the 500,000 growth target and Word, image and PDF input types. pp. 1–3, 7 include single/multiple choice, matching, blanks, diagrams, assertion/reason, statements, marks-based and case-study questions. | About 200,000 existing questions is a project-owner report. Intake files, answers, rights, extraction quality and the split between manual and automatic work are unverified. |
| FR-15, FR-17, FR-19 | pp. 4–5 indicate different questions across exams, filters and a 300-question maximum. pp. 8–9 illustrate compulsory and optional sections in a 90-minute, 35-mark PUC paper. | Overlap/exclusion scope and subquestion counting remain open. Part B shows two answers and 2 × 3 = 6. Confirm its intended marking before use. |
| FR-04, FR-06, FR-22–25 | p. 5 confirms question, key and solution PDFs without expiry, preview, header/institute, title/date/duration/hide time, logo/text watermark and border settings. Classroom output is PDF only. Marked classroom controls cover title/subtitle/creator, alignment, theme, font size/weight, labels, PYQ remark and preview. | Custom-brand authority, set behavior, classroom answer inclusion and distribution are unresolved. |
| FR-05, FR-26–29 | pp. 6–7 indicate scheduling, duration, labels, shuffle, saving, one attendance and no reattendance of the same paper. Online descriptive evaluation is excluded. | Both final submission and the end of exam duration are mentioned for solutions. Republication, score timing, late entry and descriptive response collection need confirmation. |

## Approved provisional engineering baseline

| Area | Working decision |
|---|---|
| Platform and access | Prioritize Photon Exam. Use the existing Next.js/NestJS/PostgreSQL/Prisma modular monolith, brand and repository layout. Owner and authorized Staff manage content. Learners consume eligible examinations. Visitors can take the designated demo under the provisional all-access subscription model. |
| Bank | Manual creation plus Word/PDF/image intake into reviewed drafts. Human validation precedes publication of extracted items. Preserve category ownership, structured multilingual academic content, math, diagrams, typed answers and immutable question versions. Design for the reported 200k and the 500k target. |
| Papers | Manual, constrained Random and curated Photon Expert. Configurable versioned blueprints, editable drafts, immutable published versions, maximum 300, no duplicate canonical question within one paper, configurable historical exclusion and explicit shortage reports. |
| Outputs | Question, answer-key, detailed solution and classroom PDFs. Durable retrieval, default Photon Educare branding, configurable starting number and content-aware option layout. |
| Online | Single official attempt with recovery of its active state. Server controls time, auto-submission and objective scoring. Provisional late entry ends at the earlier of individual expiry and global close. Descriptive content is printable only in the baseline. Preserve submitted evidence. Release official solutions after global close. |

## Deferred functionality

Video pipeline work, external teacher/institute accounts or tenancy, student batches/groups and multiple paper sets have no initial delivery allocation. PPTX and online descriptive grading are outside the specified outputs. Personal practice generation, descriptive response collection, bilingual display and additional institute branding require a scope decision. Group, set and source selectors visible in a third-party UI do not confer permission to use its sources, branding or content. E1–E5 remain available as written observations only in this checkout. [Source register](CLIENT_CLARIFICATIONS.md#L100)

## Unresolved client confirmations

| Register IDs | Decision needed | Design or release impact |
|---|---|---|
| RQ-01, RQ-10, RQ-11 | Admin versus learner creation, subscription/demo limits, Expert authorship and cloning. Also confirm natural subscription expiry versus explicit revocation during an attempt. | Grant matrix, admission, publication and ownership. |
| RQ-02, RQ-03, RQ-14, RQ-22 | Representative files per format/category including keys, equations, scripts and figures. Verify ownership/export rights, licensed sources, extraction expectations, reviewers, Options/Solution filter meaning. | Corpus processing, rights-aware selection and import economics. |
| RQ-04, RQ-05, RQ-09, RQ-12 | Historical exclusion population/window, shortage handling, current board/class/subject/year blueprints, Part B, optionality, exact positive/negative/partial/unattempted marks, precision/tolerance and class/language scope. Confirm passage counting. | Generator, scoring and print acceptance. |
| RQ-06, RQ-07, RQ-13 | Score versus solution release, late entry, reconnection, whether a new sitting of the same paper consumes the same allowance, and demo exceptions. Clarify changed revisions/clones and reuse of already-disclosed questions. | Admission identity, release embargo and republishing. |
| RQ-08, RQ-19 | Group meaning, reuse, duplication, archiving, file deletion and retention of drafts/history. | Library and artifact lifecycle. |
| RQ-15–18, RQ-20, RQ-21 | Sets and how they differ, starting number, option layout overrides, institute branding rights and answer inclusion in classroom output. | Document templates and distribution. |
| Cross-cutting | Which capabilities ship first, descriptive input, result/rank detail, accessibility acceptance samples, expected concurrency, load profile, storage, retention and recovery targets. | Acceptance thresholds and sizing. |

## Technical decisions requiring approval

The [decision records](../../architecture/photon-exam/ARCHITECTURE_DECISIONS.md) distinguish existing approvals from proposed mechanisms. Review the Test/paper mapping and compatibility plan, revision and private-content contracts, permission combinations, sitting/paper attempt scope, mid-attempt entitlement handling, scoring precision, audit/retention rules, job recovery, storage controls and feasibility criteria. The choice of renderer or extractor follows representative evidence. Detailed question-bank and Prisma database design require a separate approval after this review.

## Production acceptance gates

| Gate | Evidence required |
|---|---|
| Academic and rights | Owner supplies authorized samples, distribution permissions, blueprints and worked marking examples. Academic reviewer signs off on text, diagrams, scripts, case studies and key alignment. |
| Security | Current administrative sessions, granular grants/revocation, owner isolation, embargoed answers and private artifacts pass API, SSR, bundle, log and worker tests. Complete outstanding identity UAT and operational security review. |
| History and concurrency | Disposable database and cross-app tests demonstrate one admission, durable acknowledged saves, deterministic scoring, timeout recovery, immutable evidence and preserved guest claims under retries and simultaneous requests. |
| Operations | Pinned-runtime frontend/backend regressions, E2E and migration/restore rehearsals pass. Measure the 200k/500k workloads, shared-IP classrooms, mass submissions, PDF jobs and imports against agreed targets. Verify restoration of both DB references and object versions. |
| Release | Approve client-facing policies and first-release scope. Record provider feasibility and rollback/compatibility evidence for the capabilities actually released. |
