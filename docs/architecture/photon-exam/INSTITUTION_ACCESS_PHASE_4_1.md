# Photon Exam institutional access: Phase 4.1

**Change record, 2026-12-19.** This adds to the approved Photon Exam documents and replaces none of them.

StudyVerse becomes an institution-focused product. Photon Educare's platform Owner creates one account per institution. Each institution gets dated subscription periods and licensed exam categories from the existing academic taxonomy. Learner-facing features are hidden: courses, tests, bookstore, cart, subscriptions and self-registration. Their code, tables and data stay in place.

The work is on `feature/institution-access`, branched from `origin/develop` at `e9ad269`. It is **uncommitted**. Nothing was pushed, merged, deployed or migrated on a persistent database.

## 1. Rules this slice enforces

| Rule | Where it is enforced |
| --- | --- |
| One account per institution, and one institution per account | `institutions.user_id` is unique. The trigger `guard_institution_account` requires the bound user to hold the `INSTITUTION` role and no other role. `user_roles_institution_separation` stops that user gaining any other role, and stops any user with another role becoming an institution. |
| Unique contact email; no silent identity conversion | `normalized_contact_email` is unique, and the email cannot change. Creating an institution is refused when the email already belongs to a user or a pending Staff invitation. Acceptance refuses if an account appeared in the meantime (`409 account_collision`). A Staff invitation to an institution's email is refused. |
| No emailed passwords, no shared logins | A single-use invitation that expires after 3 days goes through the existing mail outbox. Its token is issued at dispatch and sent in the URL fragment. The institution sets its own password, which needs at least 15 characters. |
| Institution derived from the session only | `InstitutionAccess.principal` reads the session, requires a non-administrative `INSTITUTION` session, and loads the institution by `user_id`. No request field names an institution or a category's owner. |
| No grants means zero records | Content queries use `licensed(ids)`, which always produces an explicit `IN (…)` list. An empty list matches nothing. Category detail is filtered by the requested category **and** the licence list. Unlicensed categories answer 404, so they are indistinguishable from missing ones. |
| Platform Staff permissions stay separate | The `INSTITUTION` role carries no permission. Institutions get 403 on every admin API. The Owner, Staff and learners get 403 `institution_only` on the institution API. |
| Periods: start-inclusive, end-exclusive, server time, India dates | The Owner enters a first day and a last day in India time (Asia/Kolkata). They are stored as the first day's local midnight and the midnight **after** the last day, as UTC instants. Access is evaluated on every request with server time. |
| On expiry only information, recovery, sign-out and renewal remain | `GET /institution/account` still answers, and so do password recovery and sign-out. Content routes answer 403 `subscription_inactive`. Data is kept. |
| Renewal restores only what is licensed now | Licences and periods are independent. A renewal never brings back a revoked category. |
| Suspension blocks everything at once | The institution and its user are set to `SUSPENDED`. `Identity.invalidate` revokes sessions, tokens and queued mail, and pending invitations are revoked. Sign-in and recovery stop. |
| Existing sessions are rechecked on every change | Nothing about access is cached or carried in the session. Each request reads the current rows. |
| Writes recheck access inside their transaction | `InstitutionAccess.write` locks the account, then the institution (`FOR SHARE`), and re-evaluates entitlement in the transaction that writes. The Owner's changes lock the institution `FOR UPDATE`, so a write that races a cancellation waits and is then refused. |
| Every change is audited and history is kept | Each Owner change runs in one transaction with one `audit_logs` row (`institution.*`). Periods can only be cancelled, with a reason. Grants can only be revoked. Invitations close once. The app role has no `DELETE` or `TRUNCATE` on the four tables. |
| Learner features hidden everywhere | Learner sign-up is controlled by the backend `AUTH_LEARNER_SIGNUP` setting, which defaults to `closed`. That refuses registration, verification resend and verification, and Google never creates a new account; existing linked Google accounts still sign in. On the frontend, `STUDYVERSE_EDITION` defaults to `institution` (`learner` for the prototype). There, `src/proxy.ts` answers 404 for every learner route tree, including direct URLs, client navigation and prefetches, and the navigation no longer links to them. |

## 2. What was added

**Database.** Migration `20261219000000_institution_access` is additive only. It contains:

- the `InstitutionStatus` enum;
- four tables: `institutions`, `institution_invitations`, `institution_subscriptions` and `institution_category_grants`;
- the `INSTITUTION` role, inserted with `ON CONFLICT DO NOTHING`;
- two partial unique indexes: one pending invitation per institution, and one active grant per institution and category;
- six CHECK constraints, five guard triggers with their functions, and no-truncate triggers;
- `REVOKE DELETE, TRUNCATE` from the app role.

Earlier migration files and their checksums are unchanged.

**API (`backend/src/institutions`).**

| Route | Who | Purpose |
| --- | --- | --- |
| `GET/POST /admin/institutions` | Owner | List and search; create (name and contact email) |
| `GET /admin/institutions/:id` | Owner | Detail: account, latest invitation, periods, licences, licence history |
| `POST /admin/institutions/:id/invitation` | Owner | Send or resend the setup invitation |
| `POST /admin/institutions/:id/suspend`, `/reactivate` | Owner | With a reason |
| `POST /admin/institutions/:id/periods`, `/periods/:periodId/cancel` | Owner | Add a dated period (overlaps refused); cancel with a reason |
| `PUT /admin/institutions/:id/categories` | Owner | Replace the licensed categories, with `expectedEdit` |
| `POST /auth/institution-invitations/accept` | Public | Set the password from the emailed link |
| `GET /institution/account` | Institution | Institution, subscription state and licensed categories (works while inactive) |
| `GET /institution/categories`, `/categories/:categoryId` | Institution, active subscription | Licensed categories and their published syllabus editions |

`POST /auth/login` accepts `audience: "institution"`. Institution accounts cannot change their profile or deactivate themselves (403 `institution_managed`); the Owner manages their identity.

**Frontend.**

- Owner screens at `/admin/institutions` (list, search, create) and `/admin/institutions/[institutionId]` (invitation, suspension, periods, licences).
- `/institution/accept` to accept an invitation.
- `/institution`: the landing page with the subscription, licensed categories and renewal contact.
- `/institution/categories/[categoryId]`: published syllabi with subject chapter counts.
- An institution home page.
- The header, footer and admin navigation without learner features. In the institution edition, the admin dashboard links only to real screens and no longer shows a mock-data badge.

## 3. Decisions and assumptions

1. **Separate subscription model.** Institution periods do not reuse the learner `SubscriptionPeriod`. That model carries priced plans and payment corrections, and has no categories.
2. **The account is created at acceptance**, never earlier. The binding is `institutions.user_id` plus the `INSTITUTION` role.
3. **Owner management uses the `owner` session policy**, as the taxonomy's global operations do, rather than recent-authentication.
4. **Invitations last 3 days.** Resending supersedes the earlier link.
5. **"Expiry while signed in" in the browser journey is reproduced by cancelling the running period.** Both make the subscription inactive at once. The exact expiry instant, start-inclusive and end-exclusive, is proven in the PostgreSQL integration suite with a period ending seconds ahead.
6. **The admin rate limits stay at the default tier:** 10 changes per session per action, and 45 per client IP per action, in each 15 minutes. That is enough for managing institutions one at a time.
7. **A learner edition is still buildable.** Set `STUDYVERSE_EDITION=learner` for the frontend and `AUTH_LEARNER_SIGNUP=open` for the API. CI runs the learner registration journey that way, separately from the institutional suite.
8. **Not in this slice:** question banks, paper generation and documents (Phases 5–7); payment collection; automatic renewal reminders. The institution pages show no paper counts and no controls for these.

## 4. Verification

Every check below ran on 2026-12-19. The pre-commit fixes described below changed only institution-edition frontend code and staging files. Frontend unit tests, prototype e2e and the staging verification were run again after them. The staging run includes the institution browser journey. It used a disposable PostgreSQL 18.7 container and Mailpit v1.27.8 bound to loopback, plus an isolated Compose project removed afterwards. No live mail was sent, no persistent database was touched, and `.env` was not modified.

| Check | Result |
| --- | --- |
| Backend lint (oxlint, type-aware), Prettier, typecheck, Prisma validate and format, build | Pass |
| Backend unit and HTTP tests, including the OpenAPI contract (regenerated) and the migration-shape test | 17 files, **286/286** |
| Backend PostgreSQL integration, a fresh install of all 5 migrations by `prisma migrate deploy` | 21 files, **275/275**; the new `institutions.int-spec.ts` passes 19/19 |
| Frontend lint, typecheck (`next typegen`), unit and component tests | 34 files, **585/585** (after the pre-commit fixes below) |
| Frontend production build, institution edition | Pass. Every learner route tree answers **404** over HTTP, including RSC requests and encoded, case and trailing-slash variants. Institution, admin and public routes answer 200. |
| Prototype e2e (learner edition, Playwright) | **231/231** |
| Cross-app suite, institution edition (compiled API and production frontend, PostgreSQL, SMTP) | **4/4**, including the full institution journey |
| Cross-app suite, learner edition (`test:learner`) | **2/2** |
| Staging: `verify-staging-compose.sh` (staging Compose file, HTTPS edge, Caddy gateway with basic authentication, smtps mail, `TRUST_PROXY=2`) | **Pass** after the pre-commit fixes: edition checks, gate suite **2/2**, identity and institution suite **4/4**, backup and restore, restart and redeploy persistence |
| Compose: `verify-compose.sh` on an isolated project (images built, 5 migrations, gateway, browser identity and institution journey, restart persistence, graceful shutdown) | **Pass**, 5/5 browser tests |
| Compose: `verify-migration-failure.sh` | **Pass** |
| Migration checksums (four earlier files unchanged, one new) | `sha256` check passes for all five |
| Upgrade from the `develop` baseline | Pass. The four earlier migrations were applied, users, roles, a DENY override, categories, a subject, a plan and a session were seeded, then the new migration was applied. md5 snapshots of every earlier table are identical. The new tables start empty, and no user holds `INSTITUTION`. `prisma migrate diff` reports no drift. |

**What the suites cover.**

- **Backend.** Expired, unassigned and cross-institution access; two institutions; invalid, superseded, expired and replayed invitations; an account collision at creation and at acceptance; a Staff invitation to an institution's email; repeated submits; grant removal returning zero records; archived and unknown categories; a stale edit counter; overlapping periods and a double cancellation; the exact expiry instant for a signed-in institution, then renewal (a revoked category stays revoked); suspension (401, sign-in and recovery refused) and reactivation; admin and learner isolation in both directions; closed learner sign-up (register, resend, verify, Google); a write refused after its subscription was cancelled by a transaction it waited on; and the database rules (role separation, immutability, no `DELETE`).
- **Browser journey.** The Owner creates and invites an institution. The institution accepts from Mailpit, and the link fails on replay. It signs in and sees no subscription. The Owner licenses NEET only and adds a period: NEET's syllabus shows, and JEE is not available on the page or from the API. The Owner cancels the period while the institution is signed in: content goes and the session stays. A renewal brings back NEET only. Suspension ends the session and sign-in. The Owner's list shows the institution as suspended.

**Fixed along the way.** The browser journey found two UI defects, both now covered by unit tests:

1. The create dialog stayed open after navigating. Next keeps the previous page mounted but hidden, so the dialog blocked the new page.
2. The list request had a stray `/` before its query string.

### Pre-commit verification (2026-12-19)

**Existing learner accounts.**

- A learner cannot sign in on the institution-edition form: the API refuses the `institution` audience for non-institution accounts, with the generic failure and no session. Google is not offered there.
- The Google callback only signs in accounts holding `LEARNER`, so an institution account can never use Google.
- Learner sessions get 403 `institution_only` on the institution API.
- Learner accounts and their data are untouched: no migration changes them.

Fixed:

1. A learner session from before the switch had no way to sign out. The header now offers **Log out** to any signed-in site account, and `/institution` offers **Sign out** to non-institution accounts.
2. A `?next=` pointing at a learner page now falls back to `/institution`, never to a 404.
3. `/admin/settings` holds only the learner product's prototype pricing, payment and demo-test data, so it is hidden in the institution edition with the other learner screens.
4. The sign-in form says it is for institutions, and links Photon staff to the admin console.

All four have regression tests.

**Staging.**

- `compose.staging.yaml` now passes `AUTH_LEARNER_SIGNUP` (default `closed`) to the API and `STUDYVERSE_EDITION` (default `institution`) to the frontend build.
- `verify-staging-compose.sh` asserts both: learner pages 404, institution and admin pages 200, and registration refused.
- The gate's one-prompt browser test now exercises the institution edition: browsing, a refused sign-in, a password-reset request and an invalid invitation. Learner sign-up is not available there. Successful institution sign-in through the gate is covered by the institution journey, which runs through the same gateway.

- The staging browser run splits the gate suite and the identity suite, with a 61-second pause between them. All test traffic comes from one client address. Together the two suites exceed the API's per-address budget of 240 requests a minute, which is a fixed window. A signed-out session check then received 429, and the page showed "Account service unavailable" instead of redirecting to sign-in. The pause lets the window close, so each suite has the budget of a single client. The limit itself is unchanged. The gate test now also asserts that every signed-out session check answers 401, so a future 429 is named in the failure.

**`STUDYVERSE_EDITION` is build-time only.** It is a frontend image build argument, inlined into the bundle and `proxy.ts` by `next build`. The supported values are `institution` and `learner`; any other value fails the build. `AUTH_LEARNER_SIGNUP` is read by the API at start-up; the values are `closed` and `open`, and any other value stops start-up.

## 5. Local walkthrough

These steps use the local Compose stack (`docker compose up -d --build`). The Owner must already be provisioned. Do **not** re-run the one-time Owner bootstrap on a developer database.

1. Sign in at `/admin/login` as the Owner, and open **Institutions**.
2. Choose **New institution**, enter a name and a contact email, and choose **Send invitation**.
3. Open Mailpit (`http://localhost:8025`) and follow the link **Set your password**. Choose a password of 15 or more characters.
4. Sign in at `/login` with the institution's email. The landing page shows **No active subscription**.
5. As the Owner, tick an exam category (it needs a published syllabus edition under **Academic taxonomy**), choose **Save categories**, then add a period whose first day is today.
6. Reload `/institution`. The category is listed, and opening it shows its published syllabi. Other categories answer "Category not available".
7. As the Owner, **Cancel period**. The institution's next request shows the subscription as inactive. Add a new period to renew.
8. **Suspend** the institution. Its session ends at once and sign-in is refused. **Reactivate** restores sign-in.

## 6. Open items

- Rebuilding the frontend image is enough to get the institution edition. Staging and production also need `AUTH_LEARNER_SIGNUP` left unset or set to `closed` on the API. No staging or production change was made.
- Existing learner accounts keep their data. Learner pages answer 404 in the institution edition, and the institution sign-in form does not accept learner accounts.
