# Paper generation and saved library · Phase 2 proposal

[Blueprints](EXAM_BLUEPRINT_SPEC.md) · [Physical model](DATABASE_DESIGN.md) · [Transaction rules](DATA_INTEGRITY_AND_CONCURRENCY.md)

## One library, three entry points

Reuse Test for the named paper and TestVersion for an editable selection that freezes once. Test.kind continues to describe exam type. Store creation method on the version. Retain TestVersionSection for ordered delivery leaves and TestVersionQuestion for slots. Parent sections and instructions are preserved in the frozen manifest. A scheduled ExamSitting and a rendered DocumentArtifact each reference exactly one frozen version. Neither requires creation of the other.

| Mode | User workflow and persisted evidence |
|---|---|
| Manual | Choose category, filter scoped bank by offering and attributes, add exact revision IDs, reorder slots and view count and attainable marks. Save an incomplete draft with diagnostics. |
| Random | Submit criteria and exclusion policy. Store a GenerationRequest with normalized input, algorithm version, candidate snapshot digest, seed, actual ordered assignments or shortage report. Commit a validated selection into an editable draft. |
| Photon Expert | Phase 6C offers published blueprint versions, which are copied to an editable paper with source lineage. Endorsing complete, frozen papers depends on finalization: a scoped curator endorses a reviewed frozen version. Select that version directly or duplicate to an editable paper with source lineage. Append withdrawal to stop new use. Confirm curator, review and cloning rights under RQ-11. |

Apply the same structural checks and parent lock to all modes, including empty drafts. Reject cross-category, unpublished, archived, duplicate canonical IDs and over-cap saves. A partially populated draft may fall short of a quota. Freeze requires every quota and mark to reconcile. Show edits against the submitted revision counter. Replacing a pinned question with its successor is explicit.

## Constrained selection

1. Normalize criteria against the approved pattern. Resolve category, edition, subject, chapter, topic, response format, tags, difficulty, source/PYQ exam and year, language, rights, availability and historical exclusion. Unconfirmed Options and Solution filter semantics remain disabled.
2. Filter indexed current revisions with an anti-join to scoped history. Count distinct canonical IDs after eligibility, reporting both available and requested counts. Preview counts are advisory. Recheck on commit. Exclude any canonical identity already selected across sections.
3. Represent each selectable unit by eligible leaf assignments, a vector of quota contributions and its canonical members. A required case bundle occupies its child count and carries one passage. Reject a partial bundle unless the pattern explicitly permits a subset. Preserve internal order and adjacency.
4. For disjoint buckets, sample sorted eligible IDs without replacement using a versioned seeded procedure. For overlapping quotas, assign scarce requirements first with forward capacity checks. Use bounded backtracking for bundles and cross-cutting constraints. One item may satisfy difficulty and PYQ constraints simultaneously, while occupying a single slot. Never allow two slots for two revisions of the same question.
5. For example, if the only hard item is also the only PYQ and both quotas apply to one slot, that item satisfies both. If two separate sections each require it, report the shared shortage despite sufficient independent counts. Distinguish proven infeasibility from solver budget exhaustion. Return affected predicates, counts and diagnostic status for an explicit retry or changed request.
6. Avoid a full random sort. Progressive candidate windows must expand before declaring shortage. Compute outside the write lock using a consistent snapshot. Lock history scope on commit where strict exclusion applies, recheck rights, current pins and competing selections, then persist generation evidence and draft together. Retry changed eligibility with an explicit new selection outcome. Return the same committed draft on command replay.

### Implemented in Phase 6B

Institutions draw questions at random into their editable drafts. The [completion report](RANDOM_GENERATION_PHASE_6B_REPORT.md) has the evidence. The steps above map to it as follows.

- **Rules.** A section keeps up to 20 rules, a paper up to 60. A rule has a count and may limit subject, chapters, topics, formats, structures, language, kinds of source, and previous-year examination and year. Values within one filter are alternatives, except structures, which must all apply. The paper's subjects and the section's subject and format always apply too.
- **Quotas.** A rule may split its count into exact numbers of easy, medium and hard questions. Each question fills one place, so quotas inside a rule divide it. "At least five previous-year questions among thirty" is written as two rules.
- **Joint solution.** All rules of a request are solved together. Standalone questions are a bipartite matching, which fails only when no assignment exists. Shared passages are taken whole, in one section, one version of each. Where passages are needed to finish, a search with a fixed budget runs.
- **Outcomes.** SELECTED, INFEASIBLE (proven) or EXHAUSTED (the budget ended first). A shortage names its rules and difficulties, the numbers requested and available, matches already in the paper, and matches in passages that cannot be used. Nothing is relaxed and no part of a selection is returned.
- **Consistency.** Candidates come from one snapshot, from a random point along the stored sampling key. Solving holds no lock. Recording locks the chosen questions and rechecks access, edition and publication. Saving the paper repeats the checks.
- **Evidence.** `paper_generations` keeps the normalized request, seed, algorithm version, candidate digest and actual outcome, and cannot be updated. The same request key returns the same outcome.
- **Redrawing.** A new draw replaces the section's drawn questions, keeps the ones picked by hand, and returns a replaced question only when nothing else matches. One question, or one whole passage, can be replaced by the rule that chose it.

Exclusion by earlier use, finalization and sets are not part of Phase 6B.

### Extended in Phase 6C

[Photon Expert](PHOTON_EXPERT_PHASE_6C_REPORT.md) uses the same selection engine. A paper started from a template is an editable copy that keeps a link to the published version.

- **Questions already in the paper can count.** A request can ask that kept questions fill matching places first (`fill`). The engine assigns as many of them as possible, then draws only the rest. All other steps stay the same. Without the option, requests behave as in Phase 6B.
- **Whole-template check.** Before a blueprint is published or a template is used, its rules are solved for all sections together. The answer says whether the questions published at that moment are enough. Nothing is chosen or reserved.
- **Method and changes.** A template paper has the method EXPERT. On each save the server compares it with its template and stores the kinds of change. An unfinished paper is not reported as changed.

Within-paper uniqueness is mandatory. RQ-04 must define whether historical exclusion covers generated, frozen, published or attempted material, which population, lookback, release on abandonment and shortage policy. Use versioned scope and event time. Query the corresponding facts, including presented attempts for learner-specific history. A strict generated-history policy reserves the initial selection on commit. Revalidate edits at the relevant event. Preserve actual IDs, ordering, quota assignment, timestamps and algorithm version for reproduction even when inventory changes. Seed alone is insufficient.

## Freeze, reuse and output

Freeze pins academic and display labels, instructions, title, marks, effective policies, exact revision and private key references, immutable passage and media versions, order, choice IDs, blueprint version and digest. Restrict subsequent changes to lifecycle metadata. The library filters by category, mode, date and title. Renaming a library entry leaves past output titles intact. Clone into a new Test with lineage or create a successor version under the same Test. Archive stops new distribution and preserves attempts. Block equivalent reissues pending RQ-13. Group management and multiple sets remain deferred.

A render manifest pins template, renderer, font and brand versions, ordered numbering and labels. Use the same map for question, key and solution pages. Support header image, institute, title, date/time visibility, duration, watermark image/text, border and preview. Starting number and content-aware option layout are provisional. For classroom PDFs support title, subtitle, creator, light/dark theme, normal/medium/large type, regular/bold weight, top/left/right alignment, alphabetic/numeric labels, PYQ remarks and preview. Default to questions only pending RQ-21. Authorize restricted variants separately. Store output bytes and exact preview with no time-based expiry. [Asset delivery](QUESTION_INGESTION_SPEC.md)

### Implemented in Phase 6D

[Finalization](PAPER_FINALIZATION_PHASE_6D_REPORT.md) freezes institutional papers of all three methods.

- **What is frozen.** Institution name and footer, category, syllabus and subject names, title, subtitle, date, duration, maximum and instructions. For each section its order, rules, marks, negative marks and optional answers. For each question its revision, position, marks, full text and options in order, with shared passages. For template papers also the template's name, version and digest, and what was customized.
- **What stays elsewhere.** Answers and solutions belong to the immutable question revisions and are not copied. Pictures are immutable and referred to by ID.
- **Confirmation.** The draft is returned with a digest of this content. Finalizing quotes it. The server locks the paper, its edition and its questions, checks everything again, and freezes only if the digest is the same.
- **Copies.** A duplicate is a new draft. The source is recorded in the audit log, not on the paper.
- **Use of questions.** Finalizing records one use for each logical question, paper and institution. Drafts, previews and copies record none. Exclusion by earlier use and paper sets are not part of Phase 6D.

### Implemented in Phase 6E

[Sets and earlier use](PAPER_SETS_AND_HISTORY_PHASE_6E_REPORT.md) apply to institutional papers of all three methods.

- **Sets.** One to four sets, A to D. Set A is the paper's own order. The others change the order of questions and whole passages inside each section. Questions, revisions, options, marks and rules are the same in every set. Orders with fewer question numbers in common are preferred.
- **Numbering.** The snapshot holds one map for each set: at place n - 1 stands the number, in set A, of the question printed as number n. Every document made from the paper reads this map.
- **Preview.** Orders are fixed as soon as a draft is saved and part of the digest that finalizing quotes. They change when questions are added, removed or moved, or when somebody asks to shuffle again.
- **Earlier use.** A paper stores which earlier uses rule a question out: none, the last 30 or 90 days, the current academic year, chosen papers, or any use. A use is a question of a paper this institution finalized, in any revision, archived or not.
- **Where it applies.** Browsing, random selection, counts, replacement, templates and copies. A shortage names how many questions were left out, and the choice is never relaxed. The academic year can be chosen only when its dates are entered. Finalizing checks again under the institution's lock.
- **Conflicts.** Questions already in a draft stay until somebody replaces or removes them.

### Implemented with institution branding

[Institution branding](INSTITUTION_BRANDING_REPORT.md) applies to institutional papers of all methods.

- **What a paper shows.** The institution's name, and its logo if it has one. Since Phase 7A the logo is a faint watermark behind the paper, on screen as in print. New papers have no line about the platform.
- **What is frozen.** Finalizing stores the name, the exact logo version (ID, checksum, type and size in pixels) or none, and the footer, which is empty for new papers. All of it is part of the digest that the institution confirms, so a change of name or logo after the preview is refused as an outdated preview.
- **Sets.** The branding is stored once for the paper. Sets A to D cannot differ.
- **Earlier papers.** Snapshots of Phases 6D and 6E are not rewritten. They keep their footer and have no logo.
- **Drafts and copies.** They always show the current branding.
- **Missing or damaged logo.** The paper says so. A draft cannot be finalized until its logo is intact. Another logo is never shown instead.

### Implemented in Phase 7A

[PDF documents](PDF_DOCUMENTS_PHASE_7A_REPORT.md) are made from finalized papers only, one at a time, when the institution asks for them.

- **Documents.** For each set: the question paper, the detailed solutions and the answer key. Drafts have none. Archived papers keep theirs.
- **Source.** The frozen snapshot, the numbering map of the set, and the answers and solutions of the exact revisions. A later correction of a question changes no document.
- **Letters and numbers.** All three documents take the numbers from the same map and the letters from the same frozen order of options.
- **Question paper.** No answers and no PYQ years. The program that lays it out is never given the answers.
- **English only, checked when a paper is finalized.** Letters must be Latin or Greek. Signs of mathematics and science are allowed. Text in another script, pictographs and signs without a font are not. Every permitted character is listed in `backend/src/papers/printable.ts`. A formula that writes a character by its number, with `\char`, is refused too. The check covers the institution's name, title, instructions, sections, subjects, passages, questions, options, answers and solutions. A refusal has the code `incomplete` and names places and question numbers, never the content of an answer. Nothing is frozen and no use is recorded. The draft stays editable, and it lists in `unprintableQuestions` the questions whose answer or solution is the reason.
- **Only printable questions are drawn.** This holds for draws, replacements and Photon Expert papers, and for every count of available questions. What decides is the text itself, not the language a question is filed under. A passage with one question that cannot be printed is not drawn.
- **Nothing is relaxed.** When too few questions can be printed, the draw reports a shortage and says in `unprintable` how many more match but cannot be printed. The numbers, chapters, difficulty and language of a rule or blueprint stay as they are, so a rule that asks for Hindi finds only the few such questions that have no Hindi text.
- **Replacing a question that cannot be printed.** One chosen by a rule is replaced by that rule. One picked by hand is replaced by a question of the same chapter, format and difficulty, in any language that can be printed.
- **Picking by hand.** The list shows questions that cannot be printed with the reason, and does not add them. A draft may already hold one: it still fills its place in the rules, can be removed or replaced, and stops only the finalization.
- **Papers finalized before that check.** If one has such text, all its documents are refused alike with `not_english`. They can be copied and corrected.
- **Marking guide.** In the solutions, after the solution and under its own heading "Marking Guide". Without a guide there is no heading.
- **Accepted answers of a blank.** Different spellings of one answer are printed once, as first written: a plus sign before a plain number, the kind of minus sign, spaces, and a capital at the start of a word of four letters or more. Everything else is printed, such as "7 / 7.0", "1/2 / 0.5" or "CO / Co". Stored answers and how they are checked do not change.
- **Refusals.** A missing or changed picture or logo and an answer that does not fit its question end the document with an explanation. Nothing is left out or replaced.
- **Permanence.** A finished document never changes and does not expire. Access is checked when it is requested, made and downloaded.

Verify 299, 300 and 301 slots, concurrent clone and archive, wrong subject titles, impossible overlapping quotas, competing exclusions, replay after bank revision and identical question-to-key alignment across outputs.
