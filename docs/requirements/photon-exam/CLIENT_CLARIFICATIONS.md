# Photon Exam — Client clarifications and decision register

**Date:** 2026-12-13  
**Status:** Working record; not a signed requirements approval.  
**Companion:** [PHOTON_EXAM_REQUIREMENTS_V2.md](PHOTON_EXAM_REQUIREMENTS_V2.md)

## 1. Source register

References are bundled for traceability. Page numbers are PDF page numbers, starting at 1.

| ID | Source | Role |
|---|---|---|
| A1 | [Architecture of Photon Exam](references/client/01-original-architecture.pdf) | Initial 9-page handwritten architecture and UI reference |
| A2 | [Requirements understanding and client clarifications v0.1](references/client/02-original-clarification-questionnaire.pdf) | Our initial 12-question client-facing document |
| C1 | [Client annotated responses](references/client/03-client-annotated-response.pdf) | 11-page client response; p. 11 blank |
| E1 | [Generate PPT](references/exambro/01-classroom-presentation-config.webp) | Presentation configuration; reference only |
| E2 | [Manual exam and output selection](references/exambro/02-manual-exam-output-selection.webp) | Manual builder and outputs |
| E3 | [Generate PDF configuration](references/exambro/03-paper-pdf-config.webp) | Paper settings; additional reference controls |
| E4 | [Paper preview](references/exambro/04-paper-preview.webp) | Rich equations, diagrams, print layout |
| E5 | [My Exam Paper](references/exambro/05-my-exam-papers.webp) | Saved paper library and downloads |

The project owner separately reported approximately 200,000 existing questions across categories and administrator flexibility to add questions. This is not an independently verified inventory. C1 adds a 500,000-question expansion target.

Status key: **Confirmed** = explicit client annotation; **Partial** = client answered part of the question or a tick supports the feature but not all details; **Open** = no clear decision; **Proposed** = engineering recommendation; **Reference** = observed UI, not approved business requirement.

## 2. Client decisions and evidence

| Decision | Status | Evidence and interpretation |
|---|---|---|
| Six functional areas | Confirmed | C1 p. 1 ticks all six; classroom deliverable revised on p. 5 |
| Primary paper management by Admin | Partial | C1 p. 10 says Admin; exact Owner/Staff/learner capability matrix not explicit |
| Competitive categories | Confirmed | C1 p. 1 marks NEET, JEE and KCET categories |
| Foundation syllabus and subjects | Confirmed | C1 pp. 1–2: PCMB + Mental Ability, NCERT-based objective questions |
| School/college subjects | Confirmed | C1 pp. 2–3 lists subjects and types; see requirements v2 §3 and §6 |
| Question bank pools | Confirmed | C1 p. 3: separate questions for each exam, no copy-paste, differing levels |
| Difficulty and source filters | Partial | C1 pp. 4–5 screenshots show Easy/Medium/Hard, format filters, category-specific PYQ lists, No Repeat/Options/Solution controls; detailed semantics open |
| Random generation | Partial | C1 p. 4 says each exam has different questions; extent of history exclusion open |
| Maximum paper size | Confirmed | C1 p. 5 tick/underline at 300 questions |
| PDF expiry | Confirmed | C1 p. 5 explicitly says no expiry |
| Paper/answer key/solution PDFs | Confirmed | C1 p. 5 ticks outputs and formatting features |
| Classroom presentation | Confirmed | C1 p. 5 says PDF only; presentation formatting options ticked |
| Mock exam settings | Partial | C1 p. 6 ticks title, availability, duration, option display, shuffle, save; personal/group semantics unclear |
| Single attempt | Confirmed | C1 p. 6 says student can attend once and not reattend same paper; definition of paper vs publication open |
| Solution release | Partial | C1 p. 6 mentions final submission and end of exam duration; shared exam release timing unresolved |
| Online descriptive evaluation | Confirmed excluded | C1 p. 7 says no online evaluation; whether descriptive responses are collected at all is not stated |
| Board templates / blueprints | Confirmed | C1 p. 7 names Karnataka Board and CBSE; pp. 8–9 sample PUC paper |
| Bank capacity | Partial | 200k reported by project owner; C1 p. 10 says expand to 5 lakh; actual files/count not validated |
| Question addition | Partial | C1 p. 10 says Word, image, PDF; automatic extraction vs attachment/manual entry not defined |
| External source rights | Open | Neither client source confirms reproduction rights |
| Original subscription policy | Open | No explicit reconfirmation in C1 |

## 3. Original 12-question status

| Original ID | Topic | Current status |
|---|---|---|
| Q1 | Customer/business model | Partial — admin indicated, exact role split open |
| Q2 | Question bank | Partial — reported 200k, expand to 500k, source quality unknown |
| Q3 | Academic categories | Partial — subjects, board and category separation clarified; levels and source policies open |
| Q4 | Admin authoring | Partial — flexibility and Word/image/PDF; import behaviour open |
| Q5 | Paper creation access | Partial — admin indicated |
| Q6 | Random generation | Partial — different papers; history scope and shortages open |
| Q7 | Marking/patterns | Partial — blueprints and marks-based types; competitive scoring open |
| Q8 | Descriptive online evaluation | Confirmed excluded; printable-only approach recommended, response collection open |
| Q9 | Groups | Partial — personal/group reference; no semantics |
| Q10 | PDF/PPT | Mostly confirmed — paper outputs, PDF-only classroom, no expiry; branding permissions and extra controls open |
| Q11 | Distribution and results | Partial — single attempt; deadlines, visibility and distribution open |
| Q12 | Subscription and access | Open |

## 4. Remaining client questions (retain IDs from prior review)

Recommendations below are NOT client decisions. Ask the client to confirm, reject or specify alternatives. Do not infer sign-off from silence.

| ID | Priority | Clarification requested | Recommendation / why it matters | Client response |
|---|---|---|---|---|
| RQ-01 | Critical | Are Manual, Random, Photon Expert, paper PDFs and classroom PDFs exclusively Owner/authorized Staff capabilities? Can learners generate personal practice papers? | Admin-managed baseline; avoid additional teacher/institute role or tenancy without approval. | Pending |
| RQ-02 | Critical | Provide representative existing question-bank files with answers, solutions, diagrams, equations, language content and source metadata. How is the 200k inventory organized? | Inspect samples and content quality before estimating ingestion. | Pending |
| RQ-03 | Critical | Does Word/PDF/image upload mean attachments/manual entry, structured bulk import or automatic extraction from arbitrary documents? Who reviews/publishes extracted questions? | Start with reviewed drafts; run feasibility spike on representative files. | Pending |
| RQ-04 | High | What does No Repeat mean: within a paper, prior generated papers, previously attempted questions, or all official exams? What if available questions are insufficient? | Always prevent within-paper duplicates; configurable history scope; report shortages without silent filter relaxation. | Pending |
| RQ-05 | Critical | Which current board/class/subject/year blueprints must be supported? Will admins manage and version them? Can the client provide authoritative templates and confirm the sample Part B marks? | Configurable, versioned blueprints rather than hardcoded sample patterns. | Pending |
| RQ-06 | Critical | Release answers/solutions immediately after each student's submission or after the global scheduled exam closes? Is result score release separate? | Withhold shared-exam answers until global closure; immediate practice solutions only if personal practice is supported. | Pending |
| RQ-07 | High | Allow late entry? Does the earlier of individual duration and global closing time terminate an attempt? How should reconnection work? | Server-controlled time and resume same active attempt; clip to closing time if client agrees. | Pending |
| RQ-08 | High | Does exam group mean saved-paper folder, student batch/classroom, or assignment group? Is group functionality required initially? | Do not build batch management before group semantics are confirmed. | Pending |
| RQ-09 | High | Exact positive, negative, partial, unattempted and numeric tolerance scoring; optional questions and section timers for competitive exams? | Configurable, validated scoring and pattern versions. | Pending |
| RQ-10 | High | Does all-access subscription plus one free demo test remain unchanged? What usage limits or access restrictions apply to exams and outputs? | Retain existing model provisionally; confirm before wiring entitlements. | Pending |
| RQ-11 | Medium | Who authors/reviews Photon Expert papers? Can admins edit or duplicate them? | Versioned curated templates, clone to edit rather than overwrite published papers. | Pending |
| RQ-12 | High | Which school classes and college levels initially? Kannada/Hindi content beyond language subjects? Any bilingual display? | Preserve English interface; support Unicode and tested fonts for question content. | Pending |
| RQ-13 | High | Does one attempt apply per publication or to the underlying saved paper even if republished? Does demo-test policy differ? | One attempt per publication is a proposal; define exceptions explicitly. | Pending |
| RQ-14 | High | Does client own or have permission to reproduce, distribute and export all question-bank, PYQ and third-party content? | Establish provenance and rights before importing or distributing. | Pending |
| RQ-15 | Medium | Must PDF generation support the Paper Set selector (1–4) seen in ExamBro? | Implement only if required. | Pending |
| RQ-16 | High if sets required | Do sets differ by question order, option order or independently selected questions? | Same questions with shuffled order initially; set-specific key/solution alignment. | Pending |
| RQ-17 | Medium | Is configurable starting question number required? | Support if client needs combined subject/section papers. | Pending |
| RQ-18 | Medium | Automatic option layout or manual layout controls? | Content-aware layout, with override if necessary. | Pending |
| RQ-19 | High | May admins edit, duplicate, archive and reuse saved papers? What retention/delete behaviour is expected? | Editable drafts, immutable published versions, preserve attempts/history. | Pending |
| RQ-20 | Medium | Can staff upload institute branding per paper, or must all papers use Photon Educare branding? | Default to Photon Educare; customize only when authorized. | Pending |
| RQ-21 | Medium | Classroom PDFs: questions only, answers, solutions, or selectable inclusion? | Configurable inclusion for authorized users. | Pending |
| RQ-22 | Medium | Which sources beyond NCERT should be supported? What do Options and Solution filter controls mean? | Configurable source catalog; confirm rights and filter behaviour. | Pending |

Additional cross-cutting confirmations: which six capabilities must ship in the first release; descriptive response collection vs printable-only; required result/rank/analytics detail; expected concurrent students and generation throughput; media/storage/retention needs. The client has not yet established quantitative performance SLAs.

## 5. ExamBro observations — not client approvals

| Reference | Observation | Requirement impact |
|---|---|---|
| E1 | Title/subtitle/creator, alignment, theme, option labels, font size/weight, PYQ remark, preview | Keep approved controls but export PDF only, despite reference naming PPT |
| E2 | Subject tabs, sources, chapters, selected counts, total marks, save/next, three output choices | Paper selection should be independent of final output; do not assume every source tab is licensed or required |
| E3 | Header, institute, test metadata, date/time, watermark, border, option labels, group, Number Start, Paperset 1–4 | Extra settings require confirmation; no evidence of how sets are generated |
| E4 | Equations, graphs, diagrams, option grids and printable layout | Shared rich content rendering; preview and metadata validation; sample title is inconsistent with subject |
| E5 | Saved exam cards, category tabs, creation method/date, marks, question/solution/key downloads, refresh/delete controls | Saved library and output lifecycle; delete-file and delete-paper must be distinct |

## 6. Evidence conflicts and guardrails

- Initial reference suggested 30-day PDF expiry; C1 explicitly replaces it with no expiry.
- Initial PPT feature becomes PDF-only classroom material. Do not implement PPTX based on E1/E2.
- Earlier cross-category question reuse proposal is rejected by C1; category-specific question pools are required.
- Initial school marks were 1/2/3; C1 adds 5-mark and case study questions. College fill-in-the-blank/MCQ additions are recorded; preserve original numerical requirement pending confirmation.
- Sample Part B says answer any two and prints 2 × 3 = 6. Our earlier summary incorrectly attributed 2 marks per question; the 35-mark total implies 3 marks per answered question. Ask client to confirm actual blueprint, not the illustrative arithmetic alone.
- ExamBro sources beyond NCERT are not a reversal of the original NCERT annotation. Confirm source policy.
- Client describes release after final submission and after exam duration: do not silently choose one interpretation.
- 200k existing / 500k target does not prove the import corpus is complete, accurate, deduplicated or licensed.
- No independent repository audit has been performed for this requirements update. The deferred granular server-side authorization prerequisite must be checked against actual code before implementing admin endpoints.

## 7. Planning readiness

Ready: detailed requirements discussion and read-only audit of existing schema, frontend mocks, authentication/permission mechanisms and exam models.

Not yet ready: final ingestion design without samples, definitive blueprint catalog, marking/attempt/release policies, final role and subscription matrix, or full implementation authorization. Keep video pipeline deferred.

Record subsequent decisions here with ID, date, decision, approver, supporting source and impacted FR IDs. Preserve historical source files unchanged. References are internal planning materials; confirm permissions before committing third-party or client-confidential assets to any shared/public repository.
