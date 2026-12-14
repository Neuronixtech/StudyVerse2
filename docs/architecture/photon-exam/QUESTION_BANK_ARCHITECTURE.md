# Question bank architecture · Phase 2 proposal

[Phase 1 domain](DOMAIN_MODEL.md) · [Taxonomy](ACADEMIC_TAXONOMY_SPEC.md) · [Contracts](QUESTION_CONTENT_SPEC.md) · [Intake](QUESTION_INGESTION_SPEC.md) · [Database](DATABASE_DESIGN.md)

## Baseline and decisions to resolve

The approved scope covers design of the bank, all three builder modes, saved papers, printed and classroom PDFs and scheduled mocks. The owner reports approximately 200,000 questions. The client requests capacity for 500,000. Corpus quality, rights and workload remain unverified. [Working decisions](../../requirements/photon-exam/WORKING_DECISIONS.md)

| Repository or evidence conflict | Proposed resolution |
|---|---|
| Mutable item prompt and option flags coexist with required immutable revisions | Keep the canonical item ID. Move new content into numbered revisions and separate private components. Legacy snapshots remain independent evidence. |
| Current UI contains keys and scores locally | Replace its production data contract with server projections. Never treat browser fixtures, local history or prototype marking as authoritative. [Current types](../../../frontend/src/lib/types.ts#L100) · [Scorer](../../../frontend/src/lib/exam.ts#L64) |
| Test supports several category tags, the client requires distinct pools | Require one owning category on new work. Preserve existing discovery joins. |
| Current formats cover three response types and published slots require key JSON | Introduce explicit response format and conditional legacy fields. Printable descriptive items can lack a key. |
| Existing retakes, demo reassignment and version-level solution release conflict with official policy | Distinguish cohorts, consume one allowance, append demo claims and move new visibility decisions to the sitting. [Race protocol](DATA_INTEGRITY_AND_CONCURRENCY.md) |
| Official board pattern, competitive marks, review staffing, subscription, overlap and release timing remain open | Gate affected capabilities on approved examples or decisions. Document assumptions as proposals. [Client register](../../requirements/photon-exam/CLIENT_CLARIFICATIONS.md#L69) |

## Write model

Bank owns QuestionBankItem as a stable identity, one immutable category and an optional current published revision pointer. One open QuestionRevision per item serves as the mutable draft. This avoids separate draft and published content graphs. Allocate revision numbers under the parent lock. Drafts may be incomplete within the structural limits of the editor. Keep unclassified extraction in ImportCandidate until a valid placement exists.

1. Create an item or fork a sealed revision. Copy content by value and pin unchanged asset versions. Preserve option IDs for semantically unchanged choices. Assign new IDs to replacements. Track the last editor and expected edit counter.
2. Validate placements, language, rich nodes, answer shape, shared context, duplicate flags, citations, rights and asset state. Compute a digest of canonical versioned content including private parts, ordered options, passage, academic labels and citations. Save by expected counter. A change to any child invalidates prior review.
3. Submit for review. An authorized reviewer inspects original evidence, candidate, key, solutions and rendering. Append a signed-in actor decision for this exact digest and counter. Return rejected work to editing with reason. Propose independent review for official use pending staffing approval.
4. Explicit publication locks the item and candidate, verifies the current approval and dependencies, seals all children, updates the current pointer and safe search projection, appends audit and outbox intent atomically. Fail on stale approval. Publication of an item grants no learner access.
5. A correction creates a successor. Already frozen slots retain their exact predecessor. Require renewed review for placement, content, key, passage or solution changes. Archive the item to prevent future selection. Withdraw distribution on rights loss and identify affected papers, files and sittings through reverse references. Preserve evidence for historical scoring under the approved retention policy.

## Orthogonal dimensions

| Dimension | Representation and effect |
|---|---|
| Academic placement | Category, edition, offering, optional chapter and topic. Index relational IDs. |
| Response | Single choice, multiple choice, numerical, blank, matching or descriptive. Governs submission shape. |
| Structure | Independent tags for assertion/reason, statements, diagram, graph, passage or case. A diagram can appear in an assertion MCQ. |
| Difficulty and language | Configurable Easy, Medium, Hard catalogue plus explicit language tag. Preserve Unicode and original spelling. |
| Origin | Multiple RevisionSource citations, source edition, PYQ exam/year/session, original locator, attribution, evidence and permitted purposes. Unknown PYQ status differs from verified non-PYQ. |
| Marks | Optional author hints. Paper rules determine scored outcomes. A five-mark numerical has one response format. |
| Context | Immutable PassageRevision shared by selected children in the same pool. Validate child order, group completeness and compatible placements at freeze. |

## Search and deduplication

Select current, eligible revisions via the parent pointer. Query scoped metadata and safe prompt text first, hydrate only the requested page. Index immutable revision attributes and build a replaceable QuestionSearch row per current item. Apply authority, rights, status and pool filters before counts, snippets and facets. Exclude private solution text, OCR originals, answer markers and filenames. Never score from a search row. [Sizing and experiments](PERFORMANCE_BENCHMARK_PLAN.md)

Use an exact fingerprint of normalized language, prompt, passage, sorted option content and figure hashes within category. Preserve case-sensitive variables, signs, units and meaningful math order. A second, looser comparison of tokens and figure similarity can suggest candidates for review. A different key for identical content is a high-priority conflict. Distinguish retries by request identity from possible academic duplicates. A reviewer may link to an existing identity, create a correction, reject or explicitly justify a distinct item. Record decision and candidates. Prevent silent merging, including across pools. Resolve simultaneous identical submissions by locking the category/fingerprint scope and rerunning checks before seal.

## Rights and access

Require at least one evidenced source, including an internal author record for original work. Record permitted storage, editing, online presentation, printing, solution distribution and classroom use separately. Default to denied for unknown purposes. Check all dependencies at selection, freeze, publication, rendering and delivery. Enforce the [permission combinations](AUTHORIZATION_SPEC.md) inside changes. Raw intake and authoring composite data are restricted. Safe bank previews remain staff-only. Release a learner projection only through a valid attempt or distribution context.
