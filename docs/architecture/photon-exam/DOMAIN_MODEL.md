# Photon Exam domain model

Phase 1 proposal · 13 December 2026 · [Decision records](ARCHITECTURE_DECISIONS.md) · [Lifecycle and transactions](SYSTEM_ARCHITECTURE.md) · [Access rules](AUTHORIZATION_SPEC.md)

## Identity and history

A saved paper answers “which work is this?” A frozen version answers “exactly what questions and rules did it contain?” A sitting identifies who can take that version and when. An artifact identifies the particular bytes generated for one version, layout and audience. A printable paper can have zero sittings. A sitting can have zero files.

```mermaid
erDiagram
    CATEGORY ||--|| POOL : controls
    CATEGORY ||--o{ SYLLABUS_VERSION : defines
    SYLLABUS_VERSION ||--o{ OFFERING : contains
    SUBJECT ||--o{ OFFERING : qualifies
    POOL ||--o{ QUESTION : owns
    QUESTION ||--o{ REVISION : seals
    REVISION ||--o| KEY : restricts
    PASSAGE_REVISION o|--o{ REVISION : contextualizes
    BLUEPRINT_VERSION o|--o{ PAPER_VERSION : constrains
    PAPER ||--o{ PAPER_VERSION : versions
    PAPER_VERSION ||--o{ SLOT : orders
    REVISION ||--o{ SLOT : supplies
    PAPER_VERSION ||--o{ ARTIFACT : renders
    PAPER_VERSION ||--o{ SITTING : schedules
    SITTING ||--o{ ATTEMPT : admits
    ATTEMPT ||--o{ RESPONSE : saves
    ATTEMPT ||--o| RESULT : finalizes
    SITTING ||--o{ RELEASE_EVENT : governs
```

The diagram shows potential cardinalities for new content. Freeze requires a nonempty paper. The first official workflow restricts republication pending RQ-13. Tables name existing reuse candidates. “New” indicates a missing concept. Rows describe logical responsibilities, including value objects, without prescribing tables.

**Classification and retention.** Catalogue labels may appear publicly once approved. Staff data stays within authorized scope. Candidate content requires an eligible delivery context. Restricted content requires a specific purpose and grant or an authorized post-release projection. Personal data requires ownership or scoped operational access. Mixed objects inherit the most restrictive applicable controls. Keep historical pins for the lifetime of every dependent record. Retain personal and audit history under approved schedules with holds, minimize identifiers and restrict access on rights withdrawal. Durations await agreement.

## Academic taxonomy

Taxonomy owns every row. A valid path starts in the question's own category. Board and level can be absent where the programme has no such dimension. Distinct competitive programmes can share subject names.

| Entity and purpose | Relationships and reuse | Change boundary | Access and retention |
|---|---|---|---|
| Exam category groups a programme | One pool and many syllabus editions per category. Reuse [ExamCategory](../../../database/prisma/schema.prisma#L702). | Stable identity, rename or retire for new work. | Catalogue, retain referenced labels in snapshots. |
| Board identifies an authority | One board to many syllabus editions, at most one per edition. New. | Manage names and retire codes, preserve identity. | Catalogue, retain historical authority. |
| Academic level identifies class or stage | One level to many editions, optional per edition. New. | Reorder or retire without reassigning identity. | Catalogue, preserve referenced levels. |
| Syllabus version bounds an academic year and curriculum | One category, optional board and level, many offerings. New. | Draft, activate, supersede. Freeze membership and labels at activation. | Staff draft, catalogue on activation, retain pinned editions. |
| Subject supplies a canonical discipline | Many editions through offerings. Reuse [Subject](../../../database/prisma/schema.prisma#L718). | Stable ID, editable current label, retire. | Catalogue, preserve historical labels. |
| Offering defines valid subject placement | One edition and subject, many chapters. New. | Edit in draft, seal with syllabus. | Catalogue after activation, retain edition path. |
| Chapter groups curriculum units | One offering, many topics. New. | Order and title editable until activation. | Catalogue, retain with syllabus. |
| Topic narrows selection | One chapter, many revision placements. New. | Draft then sealed, replace via later edition. | Catalogue, retain referenced paths. |
| Question pool isolates selection | One logical pool per category, many questions. New ownership rule. | Membership fixed at question creation. Retire with category. | Staff, retain through question history. |

## Bank, assets and intake

| Entity and owner | Relationships and reuse | Change boundary | Access and retention |
|---|---|---|---|
| Bank question identifies one academic item across corrections | One pool, many drafts and revisions. Adapt [QuestionBankItem](../../../database/prisma/schema.prisma#L1338). | Stable ID and pool, mutable availability and preferred revision. Archive stops new selection. | Staff, retain all used identities for history and exclusion. |
| Bank draft stages authoring | One question, optional base revision and import candidate, many review decisions. New. | Edit by expected revision, submit, return, approve, seal or abandon. Any content change voids approval. | Restricted composite, purge abandoned drafts by policy, retain approval evidence. |
| Bank review decision records validation | One reviewer and draft digest per decision. New, linked to AuditLog. | Append approval or rejection and reason. Digest covers private parts, sources and assets. | Restricted, retain with sealed revision or review schedule. |
| Bank revision captures academic truth | One question and offering, zero or more matching chapter/topic tags, one prompt, many possible slots. New. | Seal once including difficulty, response type, language, tags, provenance and dependencies. Corrections create successors. | Staff, expose only selected candidate fields, retain while pinned. |
| Bank rich content represents prompts and fragments | One owning draft or revision component per tree, many ordered nodes and asset references. Existing JSON fields are inputs. | Validate schema version on draft, freeze normalized tree and language with parent. | Inherit parent audience and retention, rebuild search text separately. |
| Bank option identifies a selectable value | Many per choice revision, one stable ID within its revision. Adapt [QuestionBankOption](../../../database/prisma/schema.prisma#L1355). | Freeze content and source order. Display labels follow presentation order. | Candidate via slot, retain with revision. Exclude legacy correctness flag. |
| Bank answer key defines valid responses | One per scorable revision, optional for print-only. New private component informed by answerKeySnapshot. | Seal typed value, accepted alternatives and matching semantics. | Restricted, retain for scoring evidence. |
| Bank solution explains an answer | Zero or one rich solution per revision with multiple steps or language variants. Adapt explanation semantics. | Seal with revision. Additional explanation creates a successor. | Restricted, retain with version, gate each media dependency. |
| Bank passage or case revision groups related items | One pool, many child revisions, at most one passage per child. New. | Draft then immutable numbered context, including shared figures and grouping rules. | Candidate via selected group, retain every pinned revision. |
| Bank source record traces provenance | Many revision citations per source, multiple sources per revision. New. | Pin edition, locator, year, attribution and evidence. Append rights decisions by use and audience. | Restricted originals, retain provenance and rights decisions even after withdrawal. |
| Assets media version preserves exact bytes | Many content nodes may reference an approved version. New, independent of video. | Quarantine, validate, approve or reject. Immutable bytes, hash and type. Replace by new version, withdraw access separately. | Candidate figure, restricted solution/source or staff branding by use. Keep pinned versions, reconcile orphans. |
| Ingestion batch tracks a submission | One submitting principal, one or more original asset versions, many candidates. New. | Pin input manifest and parser version, progress through validation, review, completion or failure. Retry by identity. | Restricted, retain reconciliation totals, expire scratch files by policy. |
| Ingestion candidate preserves extraction evidence | One batch and source position, at most one accepted bank draft per candidate. New. | Preserve extraction, confidence and diagnostics. Review duplicates, reject or link to correctable draft. | Restricted, retain linkage and decisions, remove unneeded working copies. |

Use paragraphs, text runs, lists, tables, bounded math expressions and approved figures with alternative text. Validate allowed constructs, dimensions and references. Reject executable markup, remote embeds and unsafe macros. Keep English navigation distinct from Unicode academic content. Separate response format (single, multiple, matching, blank, numeric, descriptive) from structure (assertion/reason, statement, diagram, case) and marks. Keys reference option IDs, sets, pairings, normalized text or decimal values with explicit units and tolerance. Missing keys block scored use. Missing solutions block a promised complete solution document. Review prompts, captions and filenames for embedded answers.

## Patterns, construction and distribution

| Entity and owner | Relationships and reuse | Change boundary | Access and retention |
|---|---|---|---|
| Blueprints pattern identifies a reusable exam design | One category, many versions. New. | Edit name, archive, preserve identity. | Staff, retain referenced patterns. |
| Blueprint version expresses one authoritative pattern | One pattern and syllabus context, many rules and paper versions. New. | Draft, validate totals, approve, supersede. Seal source, labels, duration and instructions. | Staff, retain pinned editions. |
| Blueprint section rule constrains selection | Many per version, each with quotas and a marking policy. New. | Freeze presented/required counts, grouping, allocations, navigation and time budgets. | Staff, retain with version. |
| Marking policy defines points and rounding | Blueprints supplies a versioned policy to many slots. Manual versions can pin explicit rules without a blueprint. Adapt markingConfig and markingSnapshot. | Seal positive, negative, partial, blank, precision, tolerance and optional-selection rules at freeze. | Restricted evaluation details, expose approved instructions, retain with evidence. |
| Builder generation record explains selection | One request, zero or one resulting draft per command, many selected IDs. New. | Preserve mode, actor, criteria, history boundary, algorithm, seed where used, selected revision order or shortage. | Staff, retain successful lineage and bounded failure diagnostics. |
| Saved Papers library identity groups work | One canonical category, many versions, optional cloned-from version. Reuse [Test](../../../database/prisma/schema.prisma#L1202). | Rename, organize, archive. Stable ID and lineage. | Staff, retain while versions, files or history depend on it. |
| Saved Papers draft stages selection | One paper, many sections and slots. Reuse draft [TestVersion](../../../database/prisma/schema.prisma#L1260). | Edit order, title, rules and pins with revision checks. Freeze once or discard unused work. | Staff, retain approved lineage and purge unused drafts by policy. |
| Saved Papers frozen version supplies reproducible content | Same version identity after freeze, optional blueprint version, many files and potential sittings. Adapt published TestVersion. | Seal all academic and display metadata, rules, assets, mode and manifest digest. Clone to edit. | Restricted composite, retain all pins for paper history. |
| Saved Papers section groups slots | Zero or more per version, optional subject. Reuse [TestVersionSection](../../../database/prisma/schema.prisma#L1316). | Draft order, instructions, counts and clock become immutable at freeze. | Candidate projection, retain with version. |
| Saved Papers slot fixes question usage | One version, optional same-version section and one exact bank revision. Extend [TestVersionQuestion](../../../database/prisma/schema.prisma#L1370). | Freeze order, canonical identity, passage, option and scoring pins. | Restricted composite, candidate projection only, retain with version. |
| Saved Papers Expert endorsement identifies curated material | One frozen version per endorsement, many historical approvals. New. | Append curator, review, designation and withdrawal. Clone creates independent lineage. | Staff, retain curation evidence. |
| Documents render request defines exact output | One version, template/configuration, variant and audience, many execution attempts. New with OutboxEvent. | Immutable manifest, mutable queue/lease/status until success or terminal failure. | Staff or restricted by output, preserve manifest for regeneration. |
| Documents artifact identifies a concrete PDF | One successful render and one immutable object version per artifact. Many artifacts per paper version. New. | Verify, make available, withdraw or explicitly delete permitted file. Regeneration records new bytes separately. | Private, answer-bearing variants restricted. No automatic PDF expiry. Preserve deletion and distribution history. |

Manual selection records explicit IDs. Random generation records the actual outcome because a seed alone cannot reconstruct a changing pool. Expert selection references a curated frozen version or starts a traced clone. Validate pool, rights, duplicate canonical IDs across sections and the 300-question ceiling under the same draft lock for all modes. Validate required counts against presented counts and maximum achievable marks. A shared passage counts once as context and zero toward the provisional answerable-item cap.

## Scheduled delivery and evidence

| Entity and owner | Relationships and reuse | Change boundary | Access and retention |
|---|---|---|---|
| Online sitting defines an examination opportunity | One frozen version, many attempts. New. | Draft, schedule, open, close or cancel. Pin audience, window, policy and shuffle before admission. Record exceptional changes. | Eligible catalogue summary, retain governing terms with attempts. |
| Online admission records consumption and eligibility | One principal and policy scope per official allowance, one successful attempt. New, references [SubscriptionPeriod](../../../database/prisma/schema.prisma#L949) or demo basis. | Reserve atomically at start, persist entitlement basis and policy version. Append exceptional cutoff, preserve consumption after finalization. | Personal, keep while repeats must be prevented and evidence retained. |
| Online attempt records participation | One original learner or guest, sitting and matching paper/version. Extend [TestAttempt](../../../database/prisma/schema.prisma#L1404). | Pin start, expiry and order. Active to submitted or auto-finalized with reason. Terminal evidence immutable. | Personal, retain for history and appeals. |
| Online presentation maps labels to stable choices | One ordered manifest per attempt, one entry per slot and ordered option mapping. New. | Seal at admission, identical on resume. | Personal candidate view, keep with evaluation. |
| Online response records learner work | At most one current state per attempt and presented slot. Adapt [AttemptQuestionState](../../../database/prisma/schema.prisma#L1437). | Versioned visits, flags and typed answers until cutoff. Freeze accepted state at finalization. | Personal, retain final responses with result. |
| Online section clock accounts for time | At most one per attempt and timed section. Adapt [AttemptSectionState](../../../database/prisma/schema.prisma#L1465). | Server updates active interval, elapsed time and lock. At most one running section. Seal on completion. | Personal, retain timing evidence. |
| Online guest claim associates completed demo work | Zero or one learner per claimed guest attempt, many claims per learner. New for future attempts. | Append once after proof, preserve original actor and scoring. | Personal, retain ownership association, minimize proof material. |
| Online result records final score | Zero or one per attempt, exactly one on successful finalization. Reuse [AttemptResult](../../../database/prisma/schema.prisma#L1482). | Insert once with total, maximum and calculation time. Correct disputes via linked adjudication. | Personal, release summary separately, retain with attempt. |
| Evaluation evidence explains scoring | One outcome per slot plus section aggregates per result, owned by Online. Extend breakdown semantics. | Seal answer references, applied rules, selected optional items, marks, rounding and scorer version. | Restricted and personal, preserve for reproducibility and appeals. |
| Online release event controls disclosure | Many ordered events per sitting and channel. Adapt [ResultReleaseEvent](../../../database/prisma/schema.prisma#L1292). | Append actor, reason, effective instant and release/withhold decision. Current visibility derives from authorized history. | Staff audit, retain decisions and distribution history with result. |
| Infrastructure command receipt and delivery intent | One scoped command receipt, zero or more event deliveries. Reuse [IdempotencyRecord](../../../database/prisma/schema.prisma#L1939) and [OutboxEvent](../../../database/prisma/schema.prisma#L1891). | Fix request digest and safe outcome reference, advance delivery state separately. | Internal, prune after retry horizon. Durable business uniqueness survives pruning. |
| Audit evidence records sensitive actions | Many entries per resource or actor. Reuse [AuditLog](../../../database/prisma/schema.prisma#L1910). | Append sanitized action, decision, version and correlation data. | Restricted, retain under audit policy independently of operational logs. |

## Compatibility decisions for later design

Prefer one Test identity over parallel paper and test catalogues that could disagree on ownership, history or archive state. Test.kind classifies the test. Creation mode belongs to the version. Existing many-category discovery links cannot confer bank membership. Treat activeVersionId as a compatibility pointer. Resolve legacy slugs to an explicitly eligible sitting or present a choice. A frozen print version alone grants zero online access.

The existing published-version boundary can support freezing if legacy consumers tolerate print-only versions and version-level release fields stay confined to legacy delivery. Verify these assumptions before adoption. Otherwise retain Test and attach a dedicated immutable manifest keyed to its version. Existing source links are nullable and mutable bank fields cannot reconstruct a missing revision. Preserve historical snapshots verbatim. Quarantine uncertain mappings from new selection.

Validate parentage from paper through version, sitting, attempt, section, slot and response. Strengthen freeze against concurrent child writes, including moves between drafts. Preserve existing subject snapshots, release events, active demos, retakes and completed guest associations. Route old and new claim paths by explicit cohort. Keep legacy version release behavior for legacy results. Never infer historical windows, assign a pool from an ambiguous join, or import browser fixtures as official results. Verify decimal range and precision against approved worked examples. [Existing constraints](../../../database/prisma/extra-constraints.sql#L250) · [Migration risks](REPOSITORY_ARCHITECTURE_AUDIT.md)
