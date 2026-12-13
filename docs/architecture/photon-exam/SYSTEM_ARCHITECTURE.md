# Photon Exam system architecture

13 December 2026 · Phase 1 design proposal · Baseline `develop@fe53c66`

The first usable slice ends when a learner completes an official examination and the server records a reproducible score. Authorized staff can author a question, obtain review, freeze a manual paper and schedule that sitting. This path works with one manually entered question. Document rendering, random generation and bulk import can mature independently. [Working decisions](../../requirements/photon-exam/WORKING_DECISIONS.md) · [Domain model](DOMAIN_MODEL.md) · [Authorization](AUTHORIZATION_SPEC.md) · [Roadmap](IMPLEMENTATION_ROADMAP.md)

## Official domain and proposed environments

The project owner confirms purchase of **photoneducare.com**. Photon Educare is the customer-facing brand, Photon Exam is the examination module and StudyVerse is the internal engineering name. Hosting, DNS records, certificate issuance, identity provider registrations, email provisioning and production deployment settings remain unverified. The following targets describe the proposed topology. [Domain decisions](ARCHITECTURE_DECISIONS.md#domain-and-environments)

| Surface | Target | Routing and visibility |
|---|---|---|
| Production application | https://photoneducare.com | Canonical public origin. Caddy serves Next.js routes through the frontend upstream. |
| WWW redirect | https://www.photoneducare.com | Permanently redirect public navigation to the HTTPS apex, preserving path and query. Reject off-origin mutations. Issue sessions only on the canonical host. |
| Administration portal | https://photoneducare.com/admin | Same frontend origin, protected by administrative identity and action grants. |
| Backend APIs | https://photoneducare.com/api/v1 | Caddy forwards the original API path to NestJS. Use relative API paths in the browser. |
| Proposed staging | https://staging.photoneducare.com | Access-controlled deployment with its own Caddy routing, admin and API paths. |
| Local development | http://localhost:8080 | Existing Compose gateway with the same path split. Local HTTP is a development exception. |

### Edge, TLS and indexing

Propose Cloudflare DNS with proxied production web records and a separate staging target. Choose record types and destinations once hosting is confirmed. Restrict DNS administration, require MFA and scope automation credentials. Allow only intended hosts at the edge and Caddy. Block direct origin bypass and trust forwarded scheme and client IP only from verified proxies. Keep upstream ports private. Apply WAF and abuse controls by route, test shared-school IP traffic and exempt legitimate saves and submissions from interactive challenges.

Cover apex, www and staging with valid edge certificates, including HTTPS before the www redirect. Use Full (strict) with a matching, trusted, unexpired certificate on each proxied origin. Plan renewal and expiry alerts for both legs. Redirect HTTP to HTTPS at the edge, verify proxy scheme handling and test for redirect loops before enabling HSTS. Review all subdomains before extending HSTS to them. Local Caddy currently listens on port 8080. [Gateway](../../../infrastructure/caddy/Caddyfile#L1) · [Local Compose](../../../compose.yaml#L95) · [Cloudflare TLS requirements](https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/full-strict/)

Generate absolute, self-referencing canonical links, sitemap entries and social metadata for indexable public pages from the production apex and normalized path. Drop tracking parameters from canonical metadata. Exclude admin, authentication callbacks, exam runners, personal results, API responses and private downloads from sitemaps and mark them noindex. Require staging access control and send noindex across staging. Keep staging and local URLs out of production metadata.

### Environment-specific Identity settings

Use the exact origin below for AUTH_PUBLIC_ORIGIN, browser mutation origin checks and WebAuthn expected origin. Register each exact Google redirect URI with its own environment's OAuth client when enabled. Build links from trusted configuration. Never derive them from an arbitrary Host header. [Configuration](../../../backend/src/identity/auth-config.ts#L10) · [Google callback](../../../backend/src/identity/google.service.ts#L39) · [WebAuthn](../../../backend/src/identity/passkeys.service.ts#L21)

| Environment and allowed origin | WebAuthn RP ID | Google OAuth callback |
|---|---|---|
| https://photoneducare.com | photoneducare.com | https://photoneducare.com/api/v1/auth/google/callback |
| https://staging.photoneducare.com | staging.photoneducare.com | https://staging.photoneducare.com/api/v1/auth/google/callback |
| http://localhost:8080 | localhost | http://localhost:8080/api/v1/auth/google/callback |

Keep HTTPS session and proof cookies host-only with the existing __Host- prefix, Secure, HttpOnly, SameSite=Lax and Path=/, omitting Domain. Preserve expiry, rotation and revocation. Same-site sibling hosts still require exact origin validation. Retain the guard's Origin, Fetch Metadata, X-StudyVerse-Request and JSON checks for mutations. Deny cross-environment credentialed requests and avoid wildcard CORS. Keep Google's redirect confined to its dedicated callback with browser-bound state, nonce and PKCE validation. Verify exact WebAuthn origin, RP ID and single-use challenge on enrollment and login. Separate credentials and challenge stores by environment. Test rejection of staging-origin assertions at production even when the browser can request a parent-domain RP ID. [Cookie policy](../../../backend/src/identity/security.ts#L41) · [CSRF checks](../../../backend/src/identity/auth.guard.ts#L39) · [Google OAuth guidance](https://developers.google.com/identity/protocols/oauth2/web-server)

### Mail, isolation and document delivery

Provision a verified Photon Educare sender for transactional verification, password reset and invitation email. Configure AUTH_MAIL_FROM and a protected production AUTH_SMTP_URL using SMTPS. Review visible sender, subject, templates, passkey prompts and consent screens for Photon Educare branding. The current mail subject uses StudyVerse. Generate time-limited links for the correct environment, redact tokens from logs and monitor delivery failures, retries and bounces. [Mail service](../../../backend/src/identity/mail.service.ts#L58)

After selecting the mail provider, publish its authorized senders in a single SPF policy per sending domain, configure DKIM signing and selector records, then verify DMARC alignment with the visible From domain. Monitor aggregate reports before moving to quarantine or reject. Keep mail-related DNS records outside the web proxy. Verify headers and delivery with controlled recipients before launch. [Cloudflare email DNS guidance](https://developers.cloudflare.com/dns/manage-dns-records/how-to/email-records/)

Separate staging and production databases, storage buckets and credentials, job queues, audit keys, secrets, OAuth clients, backups and mail transports. Use synthetic staging data and a recipient allowlist or mail sink. Local Compose uses Mailpit. Test denial of cross-environment reads, jobs, tokens and email links.

Keep object storage private. Serve sensitive documents through the environment's same-origin API after checking current authorization, artifact audience, version, ownership and release policy on every request. Bypass Cloudflare shared caching for authenticated pages, APIs, callbacks and private media or PDFs, including previews and range responses. Preserve private, no-store headers. Test direct object denial, cache isolation between users and loss of access after withholding. [Delivery policy](AUTHORIZATION_SPEC.md)

## System context

```mermaid
flowchart LR
    Admin["Owner / authorized Staff"] -->|Author, review, publish| Photon["Photon Exam in StudyVerse"]
    Learner["Learner"] -->|Take exam, view own released results| Photon
    Guest["Visitor with demo cookie"] -->|Designated demo| Photon
    Source["Authorized academic sources"] -->|Staff-mediated intake| Photon
    Photon -->|Controlled materials| Class["Authorized print / classroom audience"]
    Photon -->|Private versioned objects| Storage["Object storage"]
```

## Containers and trust boundaries

```mermaid
flowchart LR
    Browser["Untrusted browser"] --> Gate["Caddy / same origin"]
    subgraph Application
      Gate -->|Pages| Next["Next.js frontend"]
      Gate -->|Versioned REST| API["NestJS API and Identity"]
      Next -->|Scoped server reads| API
      Worker["Exam worker, same backend release"]
    end
    API --> DB[("PostgreSQL / Prisma")]
    API --> Objects[("Private object storage")]
    Worker -->|Outbox, queue and domain state| DB
    Worker -->|Scoped source and output objects| Objects
    Worker --> Parser["Isolated parser / renderer process"]
```

Today Compose starts Caddy, frontend, backend, PostgreSQL, a one-shot migrator, Mailpit and Adminer. The diagram proposes the exam worker and storage integration. Use the existing root Compose orchestration for future local verification and private test storage. Give the worker an explicit, scoped identity and a separate resource budget. The migrator alone owns schema changes. The candidate UI never connects directly to PostgreSQL. Repository ownership remains in `frontend/`, `backend/`, `database/`, `infrastructure/` and the independent `tests/integration/` runner. [Compose](../../../compose.yaml#L5) · [Gateway](../../../infrastructure/caddy/Caddyfile#L1) · [Backend structure](../Backend_architecture.md#L241)

The browser, source documents and third-party markup are untrusted. Caddy forwards requests; NestJS authenticates the principal and authorizes the resource. Next.js server rendering acts with the requesting principal's scope. Authenticated exam responses use private, no-store caching. Object storage accepts service identities or narrow intake capabilities. Parser subprocesses receive scoped inputs and scratch space without API/database credentials or unrestricted network access. A downloaded or projected official key is a disclosure that software cannot recall.

## Backend dependencies and data ownership

An arrow points from the consumer to the service it calls. Identity, Authorization, Audit, Prisma transactions and Outbox are shared infrastructure. Authorization takes action/resource facts from the owning module and does not import feature modules. Modules write their own data through application services that can participate in a caller's transaction.

```mermaid
flowchart TD
    Ingest["Ingestion"] --> Bank["Question bank"]
    Ingest --> Media["Private assets"]
    Bank --> Tax["Academic taxonomy"]
    Bank --> Media
    Blueprint["Blueprints"] --> Tax
    Builder["Builder: manual, random, expert"] --> Bank
    Builder --> Blueprint
    Builder --> Paper["Saved papers and frozen versions"]
    Paper --> Bank
    Paper --> Blueprint
    Docs["Documents"] --> Paper
    Docs --> Media
    Online["Online exams and attempts"] --> Paper
    Online --> Eligibility["Entitlements / subscriptions"]
    Online --> Grading["Evaluation: deterministic rules"]
    Reports["Analytics"] --> ReadModel["Finalized result projection"]
```

| Owner | Owns writes and exported contracts | Frontend surface |
|---|---|---|
| Taxonomy | Category/subject offering, syllabus revision, board, level and topic placement. Exposes eligible taxonomy selections. | Admin taxonomy and shared selectors. |
| Bank and Assets | Bank owns identities, draft/review/publication, passage revisions, source/rights references and distinct public-content/private-answer projections. Assets owns immutable object references and access classifications. | Bank browser, rich editor and private reviewer workbench. |
| Ingestion | Intake batches, candidates, diagnostics and source locators. Submits validated drafts through Bank. | Import status and side-by-side source/candidate review. |
| Blueprints | Versioned sections, presented/required counts, allocations, marks, duration and instructions. Publishes constraints as immutable inputs. | Pattern library, editor and validation. |
| Builder and Saved Papers | Builder evaluates constraints and selects inputs. Saved Papers owns paper identity, editable selection, frozen manifest and Expert curation metadata. It revalidates all selections on freeze, regardless of creation mode. | Manual/Random/Expert builder and My Exam Papers. |
| Online Exams | Sittings, consumption/reservation of an attempt, durable responses, clocks, finalization, scores, release decisions and ownership claims. Entitlements supplies current access facts. | Schedule, eligible catalogue, instructions, live runner, palette and clocks. |
| Evaluation and Analytics | Evaluation accepts restricted frozen input and answers, and returns deterministic evidence to the finalizer. Finalized events feed a rebuildable read model. Analytics has no write path into scores. | Result, own history, answer review and scoped staff analysis. |
| Documents | Render jobs, template/config identity and artifact lifecycle. Reads a frozen paper projection appropriate to output purpose. | Preview, generation status, downloads and authorized classroom output. |

## Contracts and storage

Use same-origin REST under `/api/v1` and distinct OpenAPI request/response types per audience. The following are proposed operation families, without committing URL layout or implementing controllers.

| Boundary | Commands and reads | Contract guarantees |
|---|---|---|
| Staff bank, import and papers | Browse eligible IDs with cursor, create/edit draft, review, publish revision, submit criteria, save/freeze/clone, search library. | Expected draft revision on edit. Command idempotency on creation/freeze. Fields and asset access depend on operation and grant. |
| Documents | Request render from frozen version, poll status, preview/download by opaque artifact ID. | Accepted job reference for async work. A render manifest identifies output variant and audience. Every retrieval reauthorizes. |
| Sittings and runner | Publish, list eligible sittings, start/resume, get state, batch-save, switch section, submit. | Authoritative server time, deadlines, stable presentation IDs, response revisions and acknowledgement. Conflict response supplies safe reconciliation state. |
| Results | Own score summary, separately authorized answer review, staff report, release/withhold. | Independent score and solution policies. Return an explicit pending/withheld state. Score summary omits per-question indicators while solutions are embargoed. |

Use opaque IDs, bounded cursor pages and strict allowlists. Validation errors follow existing Problem Details and include safe field/shortage information. Use 401 for a missing valid session where required, 403 for a known denied action, 404 for an inaccessible private resource, 409 for a state/revision/idempotency conflict and 429 with retry guidance for quota exhaustion. Replays undergo current access checks before even returning a resource reference. [HTTP foundation](../../../backend/src/app.setup.ts#L19) · [Authorization contracts](AUTHORIZATION_SPEC.md)

PostgreSQL holds identities, typed/versioned content, asset metadata, checksums, question-key and solution records, pins, eligibility, response state, evaluation and audit evidence. Extract searchable text separately. Candidate DTOs must be constructed from learner-safe fields at the query boundary. Private object storage holds intake originals, validated figures, brand assets and rendered documents. Attach content type, class, hash/size, rights, immutable object version and parent revision. An identical byte hash does not merge access rights. Upload into quarantine via a short-lived, bounded intake grant or controlled ingress; completion verifies the actual object and attaches it to the batch. The existing JSON guard and body limits stay appropriate for command metadata. [Bank fields](../../../database/prisma/schema.prisma#L1338) · [Storage direction](../Backend_architecture.md#L385)

## Paper construction and document outputs

Manual selection pins approved canonical question revisions in category. Random generation counts eligible IDs under the submitted syllabus, subject/chapter/topic, format, difficulty, structural tags, source/year, blueprint and named historical-exclusion scope. Retain criteria, algorithm version and actual selected IDs. Evaluate overlapping quotas against a common candidate set. Allocate without replacement across the entire paper; preserve case-study groups. Diagnose deficient or conflicting quotas and require an explicit revised request. Enforce the 300 limit across sections on save/freeze. Under the proposed counting convention each answerable child is one question and a passage header contributes zero; confirm this with the client. Expert curation points to a reviewed frozen paper. Users can select that version or clone it with recorded lineage.

Freeze resolves title, academic/section labels, instructions, order, passage and question revisions, stable option IDs, asset versions, scoring and blueprint. Online publication rejects descriptive slots and unsupported objective rules. Printed material can contain descriptive questions. The document job pins template, fonts, renderer version, first number, label convention, option layout, header/watermark and edition of the brand. It derives paper, key, solution and classroom page order from the same manifest. Preview the produced bytes. Classroom output includes theme, positioning, title/subtitle/creator, text styling and PYQ controls. Answer-bearing variants have a restricted audience. PDFs have durable authorized retrieval; a short-lived retrieval credential does not expire the artifact. Retain manifests when removing generated bytes under the approved retention policy. [Output requirements](../../requirements/photon-exam/PHOTON_EXAM_REQUIREMENTS_V2.md#L137)

## Admission, time, release and retries

1. Publish a **sitting** for one frozen version, with UTC instants for open/close, duration, section rules, audience, shuffle and independent score/solution policies. Admission is open on the half-open interval from open inclusive to close exclusive. Display localized times. After admission starts, preserve the governing policy/window for existing candidates. Exceptional cancellation or replacement needs an explicit audited operation.
2. A learner must be active and entitled at admission. A visitor must prove the server-issued guest cookie and access the designated demo. Resolve an existing attempt first and apply its continuation policy. Reserve the actor and policy scope atomically. The design recommends sitting-scoped consumption with explicit support for paper-wide consumption. Until RQ-13 is resolved, the first slice supports a single official sitting for a paper and disallows republication that would create ambiguous repeat eligibility. Existing demo retakes are a separate legacy policy. [Admission decision](ARCHITECTURE_DECISIONS.md)
3. Record the start from the server clock. Provisional late entry gives a deadline of the earlier of start + duration and global close. Clock comparisons use one trusted database wall-clock reading **after acquiring the relevant locks**. Saves at or after the deadline are refused. Per-section time accumulates while active, including disconnect time. A switch charges elapsed time once, locks an exhausted section, and opens an eligible section under the frozen navigation rule. Overall/global deadlines always apply. Resume returns the durable order, visits, marks, answers, section clocks and revisions; refresh does not reset a budget.
4. For ordinary subscription expiry after a valid start, propose allowing completion until the existing deadline. Record the admitting period and check account/session status on protected calls. For explicit entitlement revocation or account suspension, propose stopping further writes as of the authorized revocation, preserving acknowledged answers and finalizing via the standard path with a reason. Make natural expiry and administrative reversal distinct, transactionally visible outcomes. Session logout/idle expiry alone requires reauthentication to resume and never pauses the clock. Result access after subscription expiry is a separate ownership/release decision. These policies need approval.
5. Save only explicit learner commands. An unsaved selection remains visibly pending. Each bounded batch has a request ID and expected revision per changed response. Reject a stale or invalid batch atomically and return canonical safe revisions. Distinct valid writes on separate questions can proceed in sequence without overwriting one another. Section switches send any intended pending save in the same command or wait for an acknowledgement. Submit may include a final bounded batch under the same rules before deadline. A timed-out attempt scores only acknowledged answers.
6. Both manual submit and automatic expiry call one finalizer. It always compares server time under lock and applies the effective cutoff, even if the expiry worker runs late. It scores using the private pinned rule revision, stable response IDs, decimal precision/rounding, tolerance and presented/required rules. Ambiguous optional-question or marking policies block online publication. Persist the terminal attempt, one result, item/section evidence and outbox event together. Existing results are returned on retry subject to release policy. A system error rolls back the unit, gates additional late answers and triggers retry/reconciliation. Keep finalization capacity available independently of import/render work.
7. Freeze assessment evidence at submission. A later guest claim associates a finalized designated demo with the authenticated learner using possession of the original cookie. Proposed new attempts record a separate, unique claim and an immutable original actor. Resolve history through that claim. Coordinate the rollout with the legacy completed-row renumbering path; concurrent or repeated claims must not transfer an already claimed result or consume a new official attempt. [Existing claim](../../../backend/src/identity/guest-continuation.ts#L23)
8. A score summary can be released independently when it cannot reveal embargoed answers. Hold revealing summaries, including single-item scores, until solution release. The provisional earliest official solution release is global close plus the configured release decision, and review requires a finalized owned attempt. Treat per-option correctness, revealing item breakdowns, key PDFs, source assets, solution media and answer-bearing classroom files as solution disclosure. Withholding cuts off subsequent access. For reused content, check outstanding official embargoes and known prior distribution at publication and release; withholding a previously downloaded file cannot restore secrecy. Until reuse policy is agreed, block ambiguous overlap and use a fresh, unexposed selection.

## Transaction and concurrency boundaries

Use short transactions. Design lock order is authorization policy/role revision when mutable, participating principals (Owner first, then Staff, learner and guest, sorted by ID within each class), session records, entitlement and consumption scope, paper or bank draft roots and their draft children, sorted rights and disclosure scopes, sitting, attempt, then section and response rows in stable order. Skip unrelated locks. For admission, take the actor lock before checking consumption and insert the reservation after validating the sitting. Within bank/paper assembly, lock the mutable parent before its draft/version children; reference frozen dependencies by immutable ID. For a shared mutable eligibility or embargo decision, publication and release must acquire the same conflict scope in a deterministic order (for example, sorted canonical question IDs). Reads of a sitting need only compatible shared access while a policy-changing operation takes exclusive access. Serialize writes per attempt, without a global lock per classroom. Derive target IDs before locking and reread all eligibility facts afterwards. On contention abort and retry the entire transaction with the same idempotency key, bounded backoff and fresh checks. External I/O occurs after commit.

| Operation | Atomic boundary, race and failure response |
|---|---|
| Question publication | Lock authorizing principal, question and current candidate. Require the precise reviewed content hash, valid category, rights and verified assets. Seal revision, audit and outbox together. An edit invalidates review; concurrent publications converge on one revision or conflict. |
| Paper freeze | Lock paper/draft and require expected revision. Recheck pinned questions, permission, eligible rights, blueprint quotas, cap and uniqueness across sections. Store all pins and the freeze event in one commit. All edits use the same parent lock, including when a paper has no slots yet. |
| Sitting publication | Lock controlling paper, shared disclosure scopes and then sitting, verify frozen version and applicable embargo/attempt policy. Persist audience, rules and window, then audit. Reject a repeat or overlapping disclosure conflict rather than guessing the client's policy. |
| Attempt admission | Recheck identity/entitlement and sitting eligibility. Atomically reserve a unique actor + policy scope even when no attempt row yet exists. Create attempt, frozen order and clocks in the same transaction. A concurrent loser reloads the active attempt or terminal outcome. |
| Answer save | Lock current principal/entitlement as required and attempt. Check owner, time, section, membership, input type, stable option IDs and expected revisions. Record batch outcome and responses together. A replay cannot report a lost save as accepted. |
| Section switch | Lock attempt and touched section states. Check expected active section/revision and effective time, apply final accepted changes, charge elapsed and move/lock once. Duplicate tab requests reconcile to canonical section state. |
| Manual submit | Lock attempt against saves/switches/worker. Before cutoff validate optional final batch, freeze response set, evaluate and write terminal result once. Repeated or competing terminal requests return the same result reference. |
| Timeout and revocation cutoff | Scan indexed due active attempts in bounded batches. Each finalizer rereads state/deadline after locking. Admission/resume/save paths detect overdue attempts even if jobs are offline. Revocation prevents further writes and enqueues finalization atomically with its durable decision where required. |
| Scoring | Pure deterministic rule evaluation over frozen data in the finalization unit for supported bounded papers. Persist rule/scorer version, input identities, rounding and item outcomes. A failure commits neither a partial result nor a successful submit. Never silently recompute an old result under new rules. |
| Solution release | Lock affected disclosure scopes then sitting in the agreed common order with other operations needing both. Recheck global close, release authority, prior events and conflicts. Change visibility, append event and audit as one write. Downloads check current policy on every access. |
| Permission revocation/suspension | Share the actor lock and rights-read protocol with protected commands, including concurrent grant changes and session invalidation. Either the authorized mutation commits first or it observes revocation and fails. [Detailed authorization protocol](AUTHORIZATION_SPEC.md) |

## Traffic and background processing

The current global guard's 10 non-GET operations per handler/session in 900 seconds, its per-action IP bucket and its general IP limit were designed around identity traffic. Adding a second limiter after this guard would still throttle a classroom. Classify routes at the guard boundary. Retain identity route budgets. For exam reads use pagination/caching of safe immutable assets; for saves enforce bounded batch count/size, per-attempt/actor bursts and sustained rates. Use a generous aggregate school-IP signal plus principal quotas. Separate admission, resume, submit and result capacity from autosaves. Throttle import/render work per staff member, job type and worker pool. Return Retry-After with jitter, keep unsaved status visible and honor idempotent replay. Size budgets from measured simultaneous classrooms, including reconnect and deadline bursts. [Current limiter](../../../backend/src/identity/auth.guard.ts#L60)

Use the existing `OutboxEvent` in the same commit as a domain transition. Evaluate the documented PostgreSQL-backed pg-boss approach first. Neither a dispatcher nor exam worker is currently wired in Compose. Outbox represents delivery intent; a domain job records desired output, input manifest, state, lease, retry limit, attempts and safe errors. The dispatcher can enqueue twice after a crash. Use a stable job identity and conditional state change so a repeated delivery converges on one logical result. Bulk import uniqueness includes source and source position. Render uniqueness includes paper version, manifest/config/template version, variant and audience. Reauthorize user-initiated jobs before restricted work and before delivery. System finalization uses a narrowly scoped system identity. [Outbox schema](../../../database/prisma/schema.prisma#L1891) · [Queue architecture](../Backend_architecture.md#L832)

| Failure | Recovery and evidence |
|---|---|
| Upload succeeds, DB completion fails | Intake remains quarantined. Retry completion by ID/hash. Reconcile orphaned temporary objects after a retention window. |
| Worker dies during parsing/rendering | Expired lease permits bounded retry. Write output to a private staging key, verify checksum and publish the DB pointer atomically. A stale worker cannot replace a successor's output. Retain permanent failures for authorized review/retry. |
| Browser reconnects or a submit acknowledgement is lost | Re-fetch attempt and last acknowledged revisions; replay the same command ID. Another tab and the expiry worker see the same terminal evidence. |
| DB unavailable near deadline | Client indicates unacknowledged changes. Recover using the saved server cutoff and durable writes, document the incident and apply any separately approved exceptional policy outside the historical record. |
| Rights withdrawn, file missing or restore incomplete | Suspend distribution at retrieval, retain decision history and references. Regenerate only with permitted pinned inputs. Restore PostgreSQL and object versions together; reconcile missing pins, artifacts, leases and due attempts. |

## Capacity and verification

At 200k and 500k stable questions, model category skew, multiple revisions, options, passages and realistic media sizes. Benchmark cursor search, common and rare intersecting filters, text search in supported scripts, shortage diagnosis and 300-slot generation under concurrent exam writes. Start with PostgreSQL relational filters, measured compound indexes and a separate search projection. Load-test warm/cold p50/p95/p99, plan/buffer usage, lock waits, save acknowledgement, finalization lag, worker backlog, memory and restore completeness. Page safe runner content as needed without changing pinned order. Test using the same-origin gateway and disposable services. SLOs, admission/worker capacity, retention and recovery targets require agreed workload evidence. Current scope supplies no requirement for a separate search cluster, distributed service topology or new queue datastore. [Evidence and benchmark plan](REPOSITORY_ARCHITECTURE_AUDIT.md)
