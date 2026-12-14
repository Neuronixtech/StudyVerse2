# Paper generation and saved library · Phase 2 proposal

[Blueprints](EXAM_BLUEPRINT_SPEC.md) · [Physical model](DATABASE_DESIGN.md) · [Transaction rules](DATA_INTEGRITY_AND_CONCURRENCY.md)

## One library, three entry points

Reuse Test for the named paper and TestVersion for an editable selection that freezes once. Test.kind continues to describe exam type. Store creation method on the version. Retain TestVersionSection for ordered delivery leaves and TestVersionQuestion for slots. Parent sections and instructions are preserved in the frozen manifest. A scheduled ExamSitting and a rendered DocumentArtifact each reference exactly one frozen version. Neither requires creation of the other.

| Mode | User workflow and persisted evidence |
|---|---|
| Manual | Choose category, filter scoped bank by offering and attributes, add exact revision IDs, reorder slots and view count and attainable marks. Save an incomplete draft with diagnostics. |
| Random | Submit criteria and exclusion policy. Store a GenerationRequest with normalized input, algorithm version, candidate snapshot digest, seed, actual ordered assignments or shortage report. Commit a validated selection into an editable draft. |
| Photon Expert | A scoped curator endorses a reviewed frozen version. Select that version directly or duplicate to an editable paper with source lineage. Append withdrawal to stop new use. Confirm curator, review and cloning rights under RQ-11. |

Apply the same structural checks and parent lock to all modes, including empty drafts. Reject cross-category, unpublished, archived, duplicate canonical IDs and over-cap saves. A partially populated draft may fall short of a quota. Freeze requires every quota and mark to reconcile. Show edits against the submitted revision counter. Replacing a pinned question with its successor is explicit.

## Constrained selection

1. Normalize criteria against the approved pattern. Resolve category, edition, subject, chapter, topic, response format, tags, difficulty, source/PYQ exam and year, language, rights, availability and historical exclusion. Unconfirmed Options and Solution filter semantics remain disabled.
2. Filter indexed current revisions with an anti-join to scoped history. Count distinct canonical IDs after eligibility, reporting both available and requested counts. Preview counts are advisory. Recheck on commit. Exclude any canonical identity already selected across sections.
3. Represent each selectable unit by eligible leaf assignments, a vector of quota contributions and its canonical members. A required case bundle occupies its child count and carries one passage. Reject a partial bundle unless the pattern explicitly permits a subset. Preserve internal order and adjacency.
4. For disjoint buckets, sample sorted eligible IDs without replacement using a versioned seeded procedure. For overlapping quotas, assign scarce requirements first with forward capacity checks. Use bounded backtracking for bundles and cross-cutting constraints. One item may satisfy difficulty and PYQ constraints simultaneously, while occupying a single slot. Never allow two slots for two revisions of the same question.
5. For example, if the only hard item is also the only PYQ and both quotas apply to one slot, that item satisfies both. If two separate sections each require it, report the shared shortage despite sufficient independent counts. Distinguish proven infeasibility from solver budget exhaustion. Return affected predicates, counts and diagnostic status for an explicit retry or changed request.
6. Avoid a full random sort. Progressive candidate windows must expand before declaring shortage. Compute outside the write lock using a consistent snapshot. Lock history scope on commit where strict exclusion applies, recheck rights, current pins and competing selections, then persist generation evidence and draft together. Retry changed eligibility with an explicit new selection outcome. Return the same committed draft on command replay.

Within-paper uniqueness is mandatory. RQ-04 must define whether historical exclusion covers generated, frozen, published or attempted material, which population, lookback, release on abandonment and shortage policy. Use versioned scope and event time. Query the corresponding facts, including presented attempts for learner-specific history. A strict generated-history policy reserves the initial selection on commit. Revalidate edits at the relevant event. Preserve actual IDs, ordering, quota assignment, timestamps and algorithm version for reproduction even when inventory changes. Seed alone is insufficient.

## Freeze, reuse and output

Freeze pins academic and display labels, instructions, title, marks, effective policies, exact revision and private key references, immutable passage and media versions, order, choice IDs, blueprint version and digest. Restrict subsequent changes to lifecycle metadata. The library filters by category, mode, date and title. Renaming a library entry leaves past output titles intact. Clone into a new Test with lineage or create a successor version under the same Test. Archive stops new distribution and preserves attempts. Block equivalent reissues pending RQ-13. Group management and multiple sets remain deferred.

A render manifest pins template, renderer, font and brand versions, ordered numbering and labels. Use the same map for question, key and solution pages. Support header image, institute, title, date/time visibility, duration, watermark image/text, border and preview. Starting number and content-aware option layout are provisional. For classroom PDFs support title, subtitle, creator, light/dark theme, normal/medium/large type, regular/bold weight, top/left/right alignment, alphabetic/numeric labels, PYQ remarks and preview. Default to questions only pending RQ-21. Authorize restricted variants separately. Store output bytes and exact preview with no time-based expiry. [Asset delivery](QUESTION_INGESTION_SPEC.md)

Verify 299, 300 and 301 slots, concurrent clone and archive, wrong subject titles, impossible overlapping quotas, competing exclusions, replay after bank revision and identical question-to-key alignment across outputs.
