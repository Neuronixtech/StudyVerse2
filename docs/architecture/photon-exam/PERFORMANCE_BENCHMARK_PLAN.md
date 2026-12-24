# Performance and capacity experiments · proposed, unmeasured

The client requests 500,000 canonical questions. The reported 200,000 are an inventory estimate. No corpus benchmark, database load test or production measurement was performed. All sizes, concurrency levels and targets below are experimental assumptions. [Requirements](../../requirements/photon-exam/PHOTON_EXAM_REQUIREMENTS_V2.md#L43) · [Physical indexes](DATABASE_DESIGN.md)

## Illustrative sizing

Assume three revisions per canonical question, four options per revision on average, 3 KiB prompt and metadata, 0.5 KiB per option, 2 KiB key and solution combined. Model 7 KiB per revision, one new 200 KiB image on 20% of revisions, 1 KiB search text per canonical item and 50% illustrative relational overhead for indexes and row storage. Binary GiB = KiB divided by 1,048,576. Round after calculation.

| Canonical | Revisions | Options | Revision payload | Search text | Relational with allowance | Private images |
|---:|---:|---:|---:|---:|---:|---:|
| 200,000 | 600,000 | 2,400,000 | 4.01 GiB | 0.19 GiB | 6.29 GiB | 22.89 GiB |
| 500,000 | 1,500,000 | 6,000,000 | 10.01 GiB | 0.48 GiB | 15.74 GiB | 57.22 GiB |

At 500k and five revisions, the same assumptions yield 2.5 million revisions, 10 million options and 95.37 GiB of images. Measure actual compression, TOAST, GIN growth, media reuse and UTF-8 sizes. Budget separately for passages, original files, PDF variants, staging, replicas, backups, WAL, vacuum headroom, history and temporary sorts. For example, 10,000 frozen papers × 150 slots × 4 KiB snapshots adds 5.72 GiB before indexes. 100,000 attempts × 150 slots × 1 KiB response and mapping adds 14.31 GiB. Four 2 MiB PDF variants for each of 10,000 papers add 78.13 GiB. Durable retrieval requires an explicit storage budget.

## Query and resource strategy

- Compare indexed relational predicates on current revisions against one current QuestionSearch projection. Lead B-trees with category and offering, then selective columns and stable ID. Compare common subject-only and rare topic/format combinations before adding indexes. Use partial indexes for active work, open drafts and due attempts.
- Build a GIN text vector only from authorized prompt and option text. Compare English stemming with simple Unicode tokenization for Hindi/Kannada. Preserve original text, normalize search copies and test conjuncts, diacritics, mixed scripts, formula tokens and transliteration separately. Require a native-reader relevance set. Evaluate tags GIN only if array containment dominates. Avoid indexing all rich JSON and private solutions.
- Use keyset pagination on selectedAt and itemId with a scope/filter-bound opaque cursor. Stable walks require a snapshot boundary or immutable candidate list. Revalidate authoritative visibility before returning a page. Compare exact distinct counts, capped counts marked as such and grouped facets. Never treat preview counts as a reservation.
- Anti-join GenerationUse on scope, item and time or read the relevant published/attempted facts. Benchmark sorted candidate ID windows and bounded joint allocation, including skew and worst shortages. Avoid database-wide random sorts. Record visited candidates and solver exits.
- Stage imports in bounded batches. Compare batch sizes 50, 250 and 1,000, resumable upserts, checkpoint latency and index maintenance. Track conflicts, vacuum, memory and write amplification. Keep long parsing and rendering outside transactions.
- Use bounded API, finalizer and bulk-worker pools. Sum per-process connection limits across replicas plus migration and operational headroom below database capacity. Reserve interactive and timeout capacity. Compare short read-committed commands and snapshot planning, log serialization retries and lock queues. Isolate render CPU, memory and scratch quotas. Start within the current PostgreSQL/Compose architecture. Consider partitioning or separate search/cache infrastructure only after a measured bottleneck persists.

## Benchmark matrix

Use disposable services, synthetic deterministic seeds and approved content-size distributions. Run both corpus sizes at 1, 3 and 5 revisions each with balanced and heavily skewed pools. Exercise cold and warm caches, mixed roles, current and archived revisions and 0%, 20% and 60% media. Include the same-origin gateway and browser journey. Record exact runtime, hardware, configuration, build, data seed, sample count, error distribution and repeated-run variability.

| Workload | Proposed sweep | Measures and acceptance evidence |
|---|---|---|
| Listing and search | 25/100 rows, broad category, rare chapter + topic + difficulty + PYQ, empty result, deep cursor and Hindi/Kannada | p50/p95/p99, plan, buffers, sort spill, scanned/returned ratio, relevance and no restricted snippets |
| Availability and generation | 30/150/300 slots, competing quotas, 0/50/95% exclusion, impossible case groups, 1/10/25 builders | Count accuracy, generation latency, retries, valid pins, zero duplicates, explicit shortage or budget exit |
| Admission | 100/500/1,000 learners over 60 s then 10 s, shared IP, duplicate starts, 300 positions | Connections, inserted rows, time to first question, conflict rate, one allowance and stable ordering |
| Answer saving | Same populations, batches of 1/5/20 every 5–30 s, retry, two tabs, section switches, temporary disconnect | Commit acknowledgement, stale edits, lock waits, no lost acknowledged answers, timer accuracy and legitimate throttling |
| Deadline | 50% and 100% concurrent submit in final 10 s, automatic expiry, worker outage and restart | Commit time, pool wait, finalization lag, one score, zero late writes or duplicate results |
| Private rendering | 1/4/8 parallel jobs, four variants, 300 slots, figures and complex scripts | Pages/s, peak memory, object bytes, queue age, label/answer alignment, access revocation |
| Import | 1k/10k/50k synthetic candidates, duplicate batches, malformed input and worker interruption | Validated items/s, retry convergence, review backlog, rejected inputs, DB load, zero automatic publication |
| Mixed traffic and recovery | Repeat admission/save/submit during import, rendering, backup, stalled dispatcher and restored object inventory | Interactive degradation, WAL growth, missing references, recovery time, queue drain and evidence parity |

The availability and generation row was measured in Phase 6B at 500,000 questions, for up to 300 places, competing rules, passages, shortages, and 10 and 25 simultaneous builders. See the [results and plans](benchmarks/paper-generation-500k-results.txt). Exclusion by earlier use was not measured, because it does not exist yet. Phase 6C repeated these measurements and added templates. See the [results](benchmarks/photon-expert-500k-results.txt).

Initial trial objectives for review at 500 concurrent learners are p95 below 500 ms for a 25-item listing and a save acknowledgement, below 2 s for admission and manual submit, and 99% of ordinary timeouts finalized within 60 s of close. These are proposed diagnostic thresholds, with no contracted SLA or measured pass. Agree distinct recovery, search relevance, generation, ingestion and rendering budgets from client workloads. Require zero secrecy, ownership, corruption and duplicate-finalization failures at every load. Capture query plans on disposable data and attribute regressions to database, gateway, API or worker before changing topology.
