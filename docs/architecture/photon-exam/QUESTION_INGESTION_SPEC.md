# Question ingestion and private assets · Phase 2 proposal

[Physical inventory](DATABASE_DESIGN.md) · [Bank lifecycle](QUESTION_BANK_ARCHITECTURE.md) · [Storage direction](../Backend_architecture.md#L385)

## Intake contract and state transitions

| Step | Durable state and transaction | Failure and recovery |
|---|---|---|
| Initiate | Authorize question.import and category. Create ImportBatch with caller-scoped request ID and input policy. Issue a short-lived, size-bound write to one opaque quarantine key. | Same key and digest returns the batch. Different payload conflicts. Cleanup abandoned uploads after reconciliation. |
| Complete | Inspect actual bytes, size, checksum, detected MIME, immutable object version and submitting actor. Link each original through ImportFile with ordinal and sanitized display name. Seal the ordered manifest. | Mismatch blocks processing. Retain safe failure code, isolate suspect bytes and prevent reading quarantine from normal asset routes. |
| Queue | Record batch READY and an OutboxEvent together. Dispatcher delivers a stable work identity. | Duplicate or lost acknowledgements resume from the durable state. Reconcile stalled READY rows. |
| Process | Claim a fenced ImportRun with lease, run number, parser/config version and checkpoint. Parse approved Word, PDF or image input into candidate segments. Commit bounded groups under the current fence. | Heartbeat leases. A stale worker cannot commit after takeover. Retry transient failures within configured budget, route persistent or unsafe errors to FAILED. |
| Review | Upsert ImportCandidate by file, extraction version and deterministic source position. Preserve original extraction, warnings, error paths, duplicate suggestions and page references. Human review creates an ImportDecision. | Corrections stay in the linked bank draft. A new parser version produces new evidence. Compare previous dispositions before accepting the same source segment again. |
| Accept | Lock candidate and source segment. Validate current scope, rights, category, duplicate disposition and expected revision. Create or link exactly one bank draft and append decision in one transaction. | Double acceptance returns the original draft. A conflicting decision requires re-review. No extraction identity has publish authority. |
| Finish | Record counts for accepted, rejected, failed and pending candidates. Close review only when every input segment is accounted for. Bank publication requires its own approval and explicit command. | A completed import can still contain unpublished drafts. Retain the chain from sealed revision to reviewer, segment, run and original. |
| Cancel | Lock batch, mark cancellation, invalidate worker fence and stop new promotions. Record actor and reason. | Cancellation wins before a segment commit or follows an already committed draft. Preserve decisions and published work. Reconcile partial output, explicitly resume eligible work or start a linked replacement. |

Use a locator with file ordinal, page range and bounding box for a PDF or scan, paragraph/table/cell and run span for Word, and rectangle plus orientation for images. Store original coordinates and normalized crop references. Represent a case group with a shared context locator and individual child offsets. A repeated upload hash suggests prior work within authorized scope. It cannot confer rights or establish academic equality. Lock prior accepted normalized source spans when segmentation changes and require reviewer resolution of overlaps.

## Untrusted input boundary

- Configure an allowlist by detected type and supported version. Inspect Word containers for macros, embedded packages, path traversal and external relationships. Treat legacy binary Word as unsupported until isolated parsing is proven. Disable PDF scripts, forms, attachments and remote loads. Decode images with bounded dimensions and strip metadata from approved derivatives.
- Require configured limits for file and batch bytes, file count, page count, archive entries, nesting, expansion ratio, total expanded bytes, decoded pixels, text length, nodes, candidate count, CPU, memory, scratch space, wall time, concurrent work and retries. Apply before allocation and during streaming. Fail closed if missing or exceeded. Verify just below, at and beyond each boundary, including nested compression bombs.
- Run parsers with scoped input, isolated scratch, no ambient network, credentials or direct publish permission. Reject external links, active markup, unsafe math and unsupported structures. Sanitize previews independently. Treat extracted text as untrusted data. Require review of question boundaries, units, scripts, diagrams, key alignment, solutions, source authority and rights.
- Raw source inspection requires import plus bank and private answer reads. Draft changes require write. Recheck requesting authority at execution and promotion. Persist diagnostics as restricted codes and locations. Avoid raw content in worker traces. No OCR or AI provider is selected. Compare authorized representative files against manual entry before enabling a format. [Trials](IMPLEMENTATION_ROADMAP.md)

## Private storage

Reuse the repository's private object abstraction direction and existing outbox. Keep exam assets independent of VideoAsset, transcoding, HLS and playback sessions. Store bytes in private object storage and metadata in PostgreSQL. One AssetVersion row identifies immutable bytes by asset family, revision, opaque storage key, object version, SHA-256, MIME and size. Record owner, class and approval state. Never overwrite a pinned key. Treat hashes as integrity checks, never authorization.

| Usage | Binding and access |
|---|---|
| Question, option graph, diagram or passage | AssetUse pins the owning revision, node path and purpose. Validate class, exact attempt membership, version and section accessibility. |
| Answer figure or solution | Separate restricted use even when visually similar to a prompt. Require private grants or released review. |
| Word, PDF or image original | ImportFile binds the immutable original to its batch. Restricted source reviewers only, no direct learner delivery. |
| Header, logo or watermark | Pin approved brand asset versions in the DocumentJob configuration. Verify institute branding rights. |
| Question, answer key, solution and classroom PDFs | Separate DocumentArtifact objects for each manifest, variant and audience. Treat every answer-bearing variant as restricted, including classroom output. |

Store upload staging and approved bytes under separate permissions. Use a conditional promotion of the verified object pointer under the winning job lease. Reconcile successful storage writes whose DB transaction failed. Authorize each request, range, preview and retry through the same-origin API at photoneducare.com. Stream sensitive material with private no-store policy. Any internal download credential is short-lived and confined to the identified object. Durable PDFs have no arbitrary expiry. Revocation prevents further reads without rewriting history.

Keep originals and provenance according to confirmed rights and retention. Use a two-step deletion decision with holds, dependency checks across all historical references and an audit receipt. Serialize new pins against deletion. Purge only unreferenced eligible bytes, retry interrupted deletes and retain tombstone metadata. File deletion is distinct from paper archival. Preserve required historical assets even after regeneration. Test restoration of database references and object versions together.
