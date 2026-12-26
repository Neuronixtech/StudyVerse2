# Photon Exam implementation roadmap

Phase 1 review · 13 December 2026 · [FR matrix](REPOSITORY_ARCHITECTURE_AUDIT.md#L108) · [Client register](../../requirements/photon-exam/CLIENT_CLARIFICATIONS.md#L69) · [Decision records](ARCHITECTURE_DECISIONS.md)

Only Phase 1 documentation is authorized. Phase 2 requires explicit design approval. Subsequent schema changes, migrations, studies with real files and implementation require appropriate authorization. Sequence indicates dependencies and acceptance evidence. Each phase closes when its stated checks pass and the listed outcome is reviewable. Record pending decisions against the affected feature and keep unsupported variants disabled.

The first continuous demonstration ends in Phase 7. Authorized administrators create, review and publish a question, save it into a manual paper, freeze it and schedule an exam. An eligible learner starts, saves, reconnects and submits. The server evaluates the answer and releases the permitted result. A one-question score waits for the disclosure gate. This path exercises the bank, builder, My Exam Papers and online mocks. Phase 11 completes the printable and classroom PDF areas. Random and Expert extend the same builder.

## 1. System architecture

**FR-01–FR-29.** Depends on the approved Phase 0 audit and available client evidence.

- Deliver the audit, decision register, system and domain views, permission rules, architecture decisions and roadmap. Review trust boundaries, answer secrecy and transaction races.
- Check every FR, source link, ownership boundary and legacy migration risk. Use the current schema as evidence only.
- Carry RQ-01–RQ-22 and workload questions forward. Done when the seven documents are delivered for review. Explicit approval gates Phase 2.

## 2. Question bank, database design and migration strategy

**FR-01–FR-29.** Depends on Phase 1 approval.

- Produce the detailed question-bank design, proposed Prisma mapping, ownership and invariant map, query/index plan, compatibility cohorts and rollout/rollback design. Specify how private fields, immutable records and release policies are protected.
- Walk through fresh installation, upgrade, ambiguous mappings, guest claims, raw SQL guards, version mismatches and concurrent writers. Plan restartable reconciliation, parity counts, digest checks and disposable database rehearsals. Preserve every historical migration name and byte.
- RQ-02, RQ-05, RQ-09, RQ-13 and RQ-19 affect content, precision, uniqueness and retention. Done when every legacy cohort has a safe read path and the proposed design, test cases and migration sequence have been reviewed before implementation.

### Early feasibility work alongside Phases 2–5

After authorization and sample clearance, stratify Word, text PDF, scan and image examples by category, language and complexity. Have reviewers establish expected item boundaries, answers, passages and figures. Compare manual entry, structured extraction and optional assisted methods on held-out files. Track correction time, rejection and key misalignment by source class. Quarantine all input and keep unapproved external processing disabled.

Use the same authorized examples for question, key, solution and classroom PDF trials. Compare candidate approaches against reviewed print specimens, including Kannada/Hindi shaping, math, charts, page breaks, option length, branding, numbering and corresponding keys. Measure resource use and repeatability. Deliver a sample inventory, error examples and capability decisions for each format. Until samples arrive, synthetic fixtures can test contracts. Representative evidence gates provider choice and production ingestion. Manual authoring remains an independent delivery path.

## 3. Authorization foundation

**FR-01–FR-06, FR-11, FR-13, FR-20, FR-26–FR-29.** Depends on approved Phase 2 and implementation authorization.

- Deliver default-deny action declarations, resource policies, session rechecks, audited permission management and separate exam traffic classification. Demonstrate a scoped administrative action and its denial after revocation.
- Provision permissions without automatic legacy grants. Test ordinary versus administrative sessions, missing dependencies, scope substitution, stale revisions and concurrent suspension on disposable PostgreSQL.
- Confirm RQ-01 and RQ-10. Done when all exposed operations have audience and grant tests, role changes take effect consistently and existing identity journeys pass.

## 4. Academic taxonomy

**FR-01, FR-07–FR-09, FR-12, FR-18.** Depends on Phase 3.

- Deliver category, pool, board, level, syllabus and subject/chapter/topic management with scoped selectors. Show the same subject in two isolated programmes.
- Reconcile existing labels and joins, flag ambiguous placements and preserve historical names. Test invalid paths, sibling-pool access, retirement, script search and concurrent edition activation.
- Confirm RQ-05, RQ-12 and RQ-22. Done when reviewers can trace an approved academic path and cross-pool selection fails through API and UI.

## 5. Manual bank and rich content

**FR-01, FR-07–FR-13, FR-24.** Depends on Phases 3–4 and approved manual specimens.

- Deliver searchable manual drafts, private key and solution editing, passage and media handling, academic review and immutable publication. Start with a supported objective item. Validate rich multilingual examples and printable-only formats.
- Restrict source access, sanitize nodes and verify rights. Preserve legacy snapshots and quarantine incomplete mappings. Test edit-after-review, unauthorized private reads, stale publication, duplicate identity, media withdrawal, rendering and query plans.
- Resolve RQ-02, RQ-03, RQ-12, RQ-14 and RQ-22 for relevant content. Done when an authorized reviewer can approve an item and a later edit leaves the published revision reproducible. Bulk extraction follows Phase 12.

## 6. Manual builder and My Exam Papers

> For institutional papers this step was built in Phases 6A to 6E of the approved [delivery brief](CLAUDE_IMPLEMENTATION.md). Finalizing, archiving, copying and the library filters are in [Phase 6D](PAPER_FINALIZATION_PHASE_6D_REPORT.md). Several sets of one paper are in [Phase 6E](PAPER_SETS_AND_HISTORY_PHASE_6E_REPORT.md). Scored online delivery is not included.

**FR-02, FR-03, FR-08, FR-14, FR-17, FR-19–FR-21.** Depends on Phase 5.

- Deliver filtered manual selection, ordering, section and basic marking settings, library search, save, freeze, archive and traced clone. Demonstrate retrieval of the identical frozen version after a bank correction.
- Preserve Test and TestVersion references and legacy snapshots. Verify safe previews, rights, membership, whole-paper uniqueness, 300/301 counts, empty drafts, simultaneous edits and freeze races.
- Confirm RQ-04, RQ-08, RQ-09 and RQ-19 plus passage counting. Done when an administrator retrieves a reusable, scored-ready objective paper and only a new draft can change the content.

## 7. Online examination vertical slice

**FR-01–FR-03, FR-05, FR-14, FR-20, FR-26–FR-29.** Depends on Phases 3–6 and an approved objective example.

- Deliver publication, eligibility, single admission, stable ordering, server clocks, section transitions, durable batched responses, resume, submit, timeout recovery, server scoring and a gated own-result view. Include the minimum durable finalization worker and operational due scan.
- Preserve legacy demo claims and retakes by cohort. Validate identity consistency before enabling new sittings. Test two tabs, distinct concurrent starts, wrong learner, guest claim, cutoff, revoked entitlement, section expiry, retry after lost acknowledgement, worker restart and shared-IP traffic. Inspect actual learner payloads and bundles.
- Resolve RQ-01, RQ-06, RQ-07, RQ-09, RQ-10 and RQ-13 for rollout. Demonstrate one official sitting per paper pending repeat policy. Done when the full administrator-to-learner journey at the top of this plan passes cross-application tests and produces one immutable evaluated result under competing submissions.

## 8. Scoring, results and solution release

**FR-05, FR-12, FR-19, FR-26–FR-29.** Depends on Phase 7.

- Extend the working scorer to approved formats, optional sections, negative/partial credit, numerical tolerance and rounding. Deliver own history, scoped reports, independent visibility events, withholding and post-close review.
- Preserve legacy release events and totals. Compare worked scoring vectors with stored evidence. Test aggregate inference, overlapping embargoes, direct media reads, withheld results, replays and historical reproduction after corrections.
- Confirm RQ-05, RQ-06, RQ-09, RQ-10 and requested analytics. Done when academic reviewers reproduce each supported result and unauthorized review fails across all available channels.

## 9. Advanced blueprints and Random

> Random selection for institutional drafts was built in Phase 6B of the approved [delivery brief](CLAUDE_IMPLEMENTATION.md), ahead of this step. See the [Phase 6B report](RANDOM_GENERATION_PHASE_6B_REPORT.md). Blueprints followed in [Phase 6C](PHOTON_EXPERT_PHASE_6C_REPORT.md). [Phase 6D](PAPER_FINALIZATION_PHASE_6D_REPORT.md) records which questions an institution has used, and [Phase 6E](PAPER_SETS_AND_HISTORY_PHASE_6E_REPORT.md) leaves them out on request. Reservation and approved examination patterns remain here.

**FR-02, FR-07, FR-08, FR-10, FR-12, FR-15, FR-17–FR-21.** Depends on Phases 4–8 and approved patterns.

- Deliver versioned board and competitive patterns, quotas, no-repeat scopes, atomic history reservation where required, constrained selection and shortage explanations. Verify presented and required totals against approved examples.
- Introduce versioned rules alongside existing manual settings. Exclude unauthorized pools, unlicensed sources and restricted fields from diagnostics. Test overlapping quotas, competing requests, scarce pools, grouped cases, cap boundaries and 500k selection plans.
- Resolve RQ-04, RQ-05, RQ-09, RQ-12 and RQ-22. Done when a feasible request yields a valid frozen selection and an infeasible request explains the shortage without silently relaxing criteria.

## 10. Photon Expert

> Phase 6C of the approved delivery brief built Photon Expert on published blueprints: authoring, publication, withdrawal, and independent institution copies with source lineage. See the [Phase 6C report](PHOTON_EXPERT_PHASE_6C_REPORT.md). Institutional papers can be finalized since [Phase 6D](PAPER_FINALIZATION_PHASE_6D_REPORT.md). Endorsing complete papers by Photon Educare remains here.

**FR-02, FR-03, FR-16, FR-17, FR-19–FR-21.** Depends on the frozen library and Phase 9 pattern validation.

- Deliver curator review, version selection, withdrawal and authorized clone-to-edit. Preserve source lineage through edits and refreshes.
- Add explicit endorsements to approved versions only. Test unauthorized designation, concurrent withdrawal, clone independence, historical references and repeat-policy enforcement.
- Confirm RQ-01, RQ-11, RQ-13 and RQ-19. Done when a curator can withdraw future use while previous papers and results remain reproducible.

## 11. Printable and classroom documents

**FR-03, FR-04, FR-06, FR-09, FR-12, FR-17, FR-20–FR-25, FR-28.** Depends on Phases 5–6, Phase 8 release controls and rendering feasibility. Accept all supported creation modes.

- **Institution logos and branding: built and approved.** Institutions have an optional logo that is checked, stored privately and versioned. Finalization freezes the name, the logo version and the footer. See the [branding report](INSTITUTION_BRANDING_REPORT.md).
- **Phase 7A readiness.** The [assessment](PHASE_7A_READINESS.md) lists what is ready and what has to be built first. The samples are supplied and Chromium is approved as the renderer. The [approach](CLAUDE_IMPLEMENTATION.md#phase-7a-approach--approved-26-december-2026) is approved.
- **Phase 7A: built and approved.** Question paper, detailed solutions and answer key as PDF for each set of a finalized paper. See the [report](PDF_DOCUMENTS_PHASE_7A_REPORT.md). Phase 7B, the classroom PDF, has not started.
- **Reading answers (met in Phase 7A).** Institutions have no way to read answers today, and only Staff with `question.answers.read` do. Phase 7 needs its own authorized and audited operation, limited to the institution's finalized papers. It must read the exact revisions a paper names, and take the numbers from the paper's stored sets.
- Deliver four PDF variants, exact preview, approved page and classroom controls, private jobs, durable downloads and regeneration. Preserve immutable output manifests, object checksums and explicit deletion history.
- Validate numbering, answer mapping, math, long options, figures, scripts and page breaks against approved specimens. Test revoked jobs, restricted previews, stale worker completion, embargoes, restoration, independent file removal and retrieval without automatic expiry.
- Resolve RQ-06, RQ-14–RQ-21. Done when reviewers accept all four authorized outputs from a single frozen version and unauthorized delivery fails across variants.

## 12. Production bulk ingestion

**FR-01, FR-07–FR-13, FR-24.** Depends on Phases 3–5, feasibility evidence, licensed samples and approved review capacity.

- Deliver private intake, batch diagnostics, resumable processing, duplicate review, original-to-draft comparison and explicit publication. Enable each approved format separately.
- Use restartable batches with source positions, checksums and reconciliation counts. Isolate parsers and restrict originals. Test malformed files, repeated delivery, recovery, key drift, mixed scripts, duplicate candidates and attempted cross-pool publication.
- Resolve RQ-02, RQ-03, RQ-12, RQ-14 and RQ-22. Done when a representative authorized batch reconciles every source item to a reviewed outcome and retries create zero duplicate publications.

## 13. Performance, security and client acceptance

**FR-01–FR-29.** Depends on the release candidate and signed scope across all six areas.

- Deliver traceable acceptance evidence, load and recovery reports, access review, operational procedures and a release decision. Use approved classroom concurrency and throughput targets with realistic 200k and 500k corpora.
- Run pinned-runtime regressions, independent cross-app E2E, disposable database upgrade and restore rehearsals, object reconciliation, leakage checks, race tests, worker interruption, shared-IP reconnects and mass submissions. Validate legacy claims, archive history, rollback and migration checksums.
- Close applicable RQ-01–RQ-22, rights, accessibility, retention, workload and recovery targets or explicitly defer affected features. Done when all release gates have evidence, critical failures are resolved and client and engineering owners record acceptance. [Production gates](../../requirements/photon-exam/WORKING_DECISIONS.md)
