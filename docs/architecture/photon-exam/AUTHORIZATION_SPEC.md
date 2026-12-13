# Photon Exam authorization specification

Phase 1 proposal · [System architecture](SYSTEM_ARCHITECTURE.md) · [Domain and history](DOMAIN_MODEL.md) · [Working decisions](../../requirements/photon-exam/WORKING_DECISIONS.md)

## Principal and policy resolution

The current global guard rejects missing route policy and checks origin, fetch site, request header, JSON mutations and session policy. Its session policies cover authentication, recency and Owner status. A general session is insufficient for a Photon administrative action. Retain the guard's same-origin protections, secure cookie handling and private/no-store behavior. Classify traffic before applying the identity-specific quotas. [Guard](../../../backend/src/identity/auth.guard.ts#L39) · [Sessions](../../../backend/src/identity/session.service.ts#L24)

1. Require an explicit audience, action, resource type and traffic class for every route. Default deny unknown keys, missing declarations, mismatched resource types and unclassified variants. Limit public access to explicitly public summaries. Use an explicit demo policy with server-verified proof. A public route cannot silently become a private resource reader.
2. Resolve a current, unrevoked session with active verified account, idle and absolute expiry checks. For administration require the administrative session issued through the verified admin flow and current OWNER or STAFF membership. Preserve the existing admin 30-minute idle and 8-hour maximum, subject to earlier expiry. Require recent authentication within the existing 10-minute window for grants, suspension, official publication, disclosure changes and restricted exports. Require recent Owner for identity administration. [Administrative issuance](../../../backend/src/identity/session.service.ts#L97)
3. For Staff, take the union of current role permissions, apply explicit user allows, then remove explicit denies. Reject unknown keys. Evaluate every required key. Owner authority is an explicit administrative policy branch, since the existing capabilities function only returns grants for Staff. Owner satisfies action grants subject to resource, workflow, time and rights checks. A nonadministrative session on the same account fails admin authorization.
4. Load authoritative parentage, scope, state and release facts through the owning service. Check resource eligibility before projection, mutation or delivery. Use the same policy evaluator for HTTP, server rendering, jobs and domain commands. A UI capability only controls presentation. Reject client-supplied actor, grant, ownership, score or release overrides.
5. Scope list, count, autocomplete, faceted search, exports and lookups consistently. Restrict data by assigned category and permitted paper/sitting population where applicable. Assign platform-wide scope explicitly. Missing scope denies access. Validate every member of bulk operations, including source and destination for moves and clones. Resource creators retain access only while currently authorized.

## Staff permission catalogue

Each row lists the complete conjunction for that action. A plus means every listed grant is required. The two additional read permissions split paper browsing and private bank content from generation and workflow authority. The legacy **tests** permission confers zero Photon grants. Provision keys with empty Staff assignments, review role defaults and invitations, issue explicit Owner-approved grants and audit changes.

| Operation | Required Staff grants | Additional resource check |
|---|---|---|
| Change category, syllabus or pool | taxonomy.manage | Valid hierarchy and scope, sealed editions protected. |
| Browse prompts, eligible diagrams and taxonomy filters | question.read | Approved scope, safe projection. |
| Read private bank key, solution or associated asset | question.read + question.answers.read | Exact revision, permitted purpose and rights. |
| Author or edit prompt-only draft | question.read + question.write | Editable draft, expected revision. Hidden key fields cannot be supplied, overwritten or echoed. |
| Author or edit keys and solutions | question.read + question.write + question.answers.read | Draft only, invalidate previous review. |
| Start import and read sanitized status | question.import | Approved source, intake-only capability, scope and limits. |
| Inspect originals or full extracted candidates | question.import + question.read + question.answers.read | Treat unclassified originals as restricted. Creating or correcting a bank draft also requires question.write. |
| Approve or reject academic content | question.read + question.answers.read + question.review | Review exact digest including key, solution, assets and rights. |
| Publish approved revision | question.read + question.publish | Require matching review decision. Return safe receipt. Private inspection requires the separate private read combination. |
| Manage pattern versions | blueprint.manage | Assigned syllabus, academic validation. Bank preview additionally requires question.read. |
| Browse saved papers and safe frozen previews | paper.read | Assigned library, safe slots only. |
| Create, generate, edit, duplicate or freeze | paper.read + paper.generate + question.read | Recheck each bank pin, pattern, exclusion and output purpose. |
| Endorse or withdraw Expert material | paper.read + expert.manage | Reviewed frozen version. Cloning or editing also requires the creation combination. |
| Generate, preview or download question-only paper or classroom PDF | paper.read + document.generate | Frozen manifest, permitted branding and distribution context. |
| Generate, preview or download answer-bearing file | paper.read + document.generate + document.answers | Includes keys, solutions, classroom answers, derivatives and embedded assets. Check export policy and audience. |
| Schedule or publish an official sitting | paper.read + exam.publish | Eligible frozen version and approved rules, audience, embargo and window. |
| View scoped learner summaries | result.read | Assigned sitting and minimal personal fields. No key access. |
| Change score or solution visibility | paper.read + result.release | Sitting policy, permitted channel, effective time and conflict check. Returns decision receipt only. |
| Archive paper or closed sitting | paper.read + exam.archive | Preserve dependencies and active deliveries. Cancellation needs separate authority and policy. |

Review alone cannot export keys. Document answer authority applies only to an authorized frozen output. It cannot retrieve arbitrary bank keys. Paper builders may reference an opaque approved marking manifest. The server resolves private parts internally. A publisher cannot turn an unreviewed draft into a sealed revision. Propose a reviewer distinct from the last author for official items, including Owner-authored material, pending staffing approval. Until agreed, exercise both actors in acceptance tests. Disable file deletion, ad hoc redistribution, score overrides and exceptional cancellation until their policies are approved.

## Candidate and asset access

| Context | Required facts | Permitted projection |
|---|---|---|
| Learner admission | Current learner session, active account, published sitting in window, eligible audience, effective subscription period after corrections or designated demo, available consumption scope | Own instructions and start or same-attempt resume. Ignore browser plan flags. |
| Active learner | Same actor, admitted attempt, matching sitting/version and accessible section before cutoff | Presented prompt, passage, authorized figures, display choices, own saved responses and flags, remaining time and revisions. |
| Guest demo | High-entropy server-issued guest cookie matched by digest, designated free demo and bound guest attempt | Own demo only. Rate-limit issuance and starts. A fingerprint or guessed ID supplies no ownership. |
| Ownership claim | Authenticated learner sign-in plus existing guest proof and completed eligible demo | Lock both principals and eligible work, claim once, consume guest access for claimed records. Repeating the same claim is harmless. Deny reassignment and active or official claims. |
| Result summary | Current owner or valid claim, finalized attempt and score channel released | Own aggregate under release policy. Withhold revealing breakdowns. Proposed history access survives normal subscription expiry. |
| Solution review | Current owner, finalized attempt, solution channel released, official global close reached and related embargoes clear | Only the attempt's pinned questions, mapped answers, released solution media and expressly distributed matching files. Guest review also requires demo policy and proof. |

Use the authoritative period and correction history at admission. Ordinary paid-period expiry after admission provisionally allows completion to the original deadline. Explicit entitlement removal or suspension serializes against writes, records a durable cutoff for affected active attempts and triggers system finalization. Reactivation cannot reopen consumed work. A lost session requires fresh authentication and ownership checks. A guest cookie limits access per possession, with no proof of unique human identity across cookies. Reject guest access to paid official sittings. [Periods](../../../database/prisma/schema.prisma#L949) · [Legacy claim](../../../backend/src/identity/guest-continuation.ts#L23)

**Live contract.** Select only allowlisted fields server-side. Use opaque presentation IDs free of correctness information. Exclude keys, explanations, correct flags, private source locators, marking internals and solution asset references at every nesting level. Apply this to JSON, errors, server components, HTML, hydration, prefetch, browser storage, static bundles, service workers, telemetry and logs. Remove prototype fixtures and scoring modules from the production learner graph. Never send hidden data to be filtered in the browser.

**Restricted contract.** A dedicated administrative read returns only authorized private components. A server-only grading projection resolves pinned rules and keys. A separate released-review query returns just the applicable review fields. Never serialize raw Prisma relations or reuse private DTOs for candidate responses. A score on a tiny paper may itself reveal the key. Hold inference-prone summaries until the solution gate clears.

**Delivery.** Bind media to its exact parent, usage, variant, audience and version. Validate these bindings even for thumbnails, range requests, HEAD, previews, cached jobs and retries. Strip embedded metadata, hidden layers, comments and answer-bearing alternatives from candidate files. Protect storage with private service access. Stream sensitive downloads through an authorization gateway that checks each request. Opaque IDs and storage paths provide no authority. Keep bearer URLs out of logs and markup. Durable PDF availability is compatible with revocable access.

Internal restricted authoring remains a trusted staff purpose. Block learner or classroom distribution of embargoed answers, including through a staff export intended for distribution. For official material reserve overlapping canonical items at publication and check prior disclosure. Block answer-bearing exports for those items while embargoed, even from another paper. Record disclosure before granting distribution. Withholding prevents future delivery. Previously downloaded content remains exposed. Where question-only distribution would pre-expose a scheduled paper, restrict it to controlled staff preparation. Tie released files to the correct order or provide an explicitly mapped review.

## Concurrent changes and audit

1. The initial guard rejects obviously unauthorized requests. Within the business transaction, coordinate mutable role-policy changes through a shared policy revision lock, exclusive for role definition writers. Lock participating principals in a common order, then session records. Re-read account, current session, recency, roles, overrides and scope under these locks. For multiple principals use Owner before Staff where applicable, then stable ID order within a class. Coordinate with the existing Owner-first management path. All role, assignment, invitation acceptance, suspension, session replacement and logout writers must participate in the applicable locks. [User lock](../../../backend/src/identity/security.ts#L59) · [Staff management](../../../backend/src/identity/staff.service.ts#L226)
2. Acquire entitlement and domain locks in [system order](SYSTEM_ARCHITECTURE.md). Recheck resource relationships, deadline, current authority and expected revision after waiting. Commit mutation, audit, command outcome and applicable outbox intent together. A revocation that wins the lock denies the mutation. A mutation that commits first is recorded as authorized at that instant. Roll back and retry deadlocks with fresh checks. Never trust a pre-lock snapshot or a cached command response.
3. Compare expected permission revision on replacement, increment on success, revoke affected sessions and invalidate cached grants. Ensure role-wide edits invalidate all affected authorizations, including jobs and stale sessions. Recompute effective grants after replacement because removing an override can expose a role grant. Reject stale administrative edits. [Current replacement](../../../backend/src/identity/staff.service.ts#L243)
4. Queue only scoped resource references and an authorization decision reference. Recheck requesting principal, durable delegation, grant revision, resource and policy before work and promotion. Expired or revoked delegation requires a new authorized request. Issue no background browser session. System timeout workers can finalize due attempts only. Reauthorize downloads separately. Discard inaccessible staged output.
5. Audit privileged reads, imports, reviews, freezes, publication, grant changes, admission exceptions, cutoffs, claims, release/withhold, restricted jobs and downloads. Record actor or system identity, action, target/version, verdict, reason code, time, policy revision and correlation ID. Keep denial evidence outside a rolled-back transaction with bounded event volume. Exclude tokens, raw sources, signed paths, prompts, responses, answers, private payloads and unnecessary personal data. Fail closed if required mutation audit cannot commit.

## Automated verification proposed

| Layer | Positive and negative assertions |
|---|---|
| Policy and route inventory | Generate the full role/action matrix. Remove each required grant individually. Exercise explicit deny, tests-only Staff, unknown action, missing policy, stale recent auth, ordinary Owner session and unauthorized cross-category bulk member. |
| Real transaction tests on disposable PostgreSQL | Pause after guard, race grant removal, role change, logout and suspension against publish, release and download authorization in both orders. Assert one valid serialization, audit consistency and rejected stale revisions. |
| Candidate integration | Swap actor, sitting, version, option, section, file and guest proofs. Race claim versus claim, save versus revocation, natural expiry versus resume and submit versus timeout. Verify ownership, preserved history and one result. |
| End-to-end leakage tests | Seed distinctive secret markers and inspect HTML, network, server-component payloads, bundles, logs, caches, preview metadata and rendered PDFs. Try direct asset access before close, after release and after withholding. Check reused items across sittings. |
| Jobs and perimeter | Revoke after enqueue and before promotion. Replay old receipts and test unauthorized storage access. Verify origin, header, body-size and request-type rejection plus legitimate shared-IP save and mass-submit traffic. |
