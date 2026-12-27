# StudyVerse API

The NestJS backend for StudyVerse: a modular monolith on PostgreSQL 18 with Prisma 7, as described in [the backend architecture](../architecture/Backend_architecture.md). The data model and migration policy are in [the database model](../architecture/database.md).

The API provides health, identity and staff administration. Apply the foundation migration followed by the incremental identity migration to a local development database before enabling sign-in.

## Requirements

- Node.js **22.23.5**, pinned in [`.nvmrc`](../../backend/.nvmrc) (`nvm use` in `backend`). Any 22.x from 22.22.3 works (`engines`; `@nestjs/schematics` needs 22.22.3). CI (`setup-node` reads `.nvmrc`) and the container image (`ARG NODE_VERSION` in the Dockerfile) use the same version; `src/runtime-versions.spec.ts` fails if they drift apart
- PostgreSQL 18: the Docker Compose service in [root Compose](../../compose.yaml), or any PostgreSQL 18 with the same roles

## Local setup

For the complete Docker stack, follow the [repository quickstart](../../README.md#run-locally-with-docker). For direct host development, use a local PostgreSQL 18 instance initialized with [the role script](../../database/init/01-roles-and-databases.sh). The default Compose database is private to the containers.

```bash
cd backend
cp .env.example .env
# Configure host-reachable development URLs and identity settings in backend/.env.
npm ci
npm run db:migrate:deploy
npm run start:dev
```

The host API and Prisma CLI load `backend/.env`. Root `.env` is for Compose. Both are git-ignored.

## Authentication

Set the five identity settings in [the API environment example](../../backend/.env.example). Use the frontend origin for `AUTH_PUBLIC_ORIGIN`, including its port. The production API requires HTTPS and an SMTPS relay. For local development, run a mail sink such as Mailpit and point the API at its SMTP port. The API sends verification, reset and invitation links from its PostgreSQL outbox, as branded HTML emails with a plain-text alternative. `AUTH_MAIL_FROM` is a bare address; the optional `AUTH_MAIL_FROM_NAME` (for example `Photon Educare`) sets the display name. Links are issued at dispatch and single-use proofs are stored as digests.

Run `npm run db:migrate:deploy` in `backend` with a local migrator URL, then start the API with its runtime database role. In `frontend/`, start Next.js with `STUDYVERSE_API_ORIGIN=http://127.0.0.1:3001 npm run dev`. The same variable must be set at build time for a production frontend.

For Google, configure both client credentials and register the exact callback `<AUTH_PUBLIC_ORIGIN>/api/v1/auth/google/callback`. A matching email on an existing account requires explicit linking from a recently authenticated session.

Learners choose a 15–128 character password after verifying their address. Sessions support multiple devices. Learner sessions expire after 24 hours idle or 14 days total. Administrative sessions expire after 30 minutes idle or 8 hours total. Sensitive actions require authentication within the past 10 minutes. Password resets revoke all sessions. A password change revokes the previous sessions and issues a replacement cookie to the device making the change.

### First Owner

For Docker Compose, verify the owner's mailbox and supply the password on protected stdin. Set `OWNER_EMAIL` and `OWNER_NAME` and point `PASSWORD_FILE` at a private file outside the repository. Provision once on the intended local database.

```sh
docker compose exec -T backend node dist/identity/bootstrap-owner.js --email "$OWNER_EMAIL" --name "$OWNER_NAME" --enrollment-file /tmp/owner-enrollment < "$PASSWORD_FILE"
(umask 077; set -C; docker compose exec -T backend cat /tmp/owner-enrollment > "$NEW_ENROLLMENT_FILE") && docker compose exec -T backend rm /tmp/owner-enrollment
```

Set `NEW_ENROLLMENT_FILE` to a new private path before running the commands. Transfer the code to the owner before recreating the backend container.

Verify the intended owner's mailbox out of band. From `backend`, build the API, export `NODE_ENV` and the runtime `DATABASE_URL`, then run the following with a protected password file and a new enrollment file path outside the repository.

```sh
npm run auth:bootstrap-owner -- --email "$OWNER_EMAIL" --name "$OWNER_NAME" --enrollment-file "$NEW_ENROLLMENT_FILE" < "$PASSWORD_FILE"
```

The command accepts a new identity once per database. At `/admin/login` the owner supplies the password and enrollment code, registers a user-verified passkey, and receives a replacement recovery code to store securely. Subsequent administrative sign-ins require the password and passkey. A recovery code plus password can replace a lost passkey. Resetting a password by email leaves the passkey requirement in force.

### Browser integration tests

`npm test` from `tests/integration/` builds the integrated frontend and starts Chromium and the compiled API. It requires a fresh local database ending in `_test`, both migrations, a newly bootstrapped owner, Mailpit, and the environment used in the [backend CI job](../../.github/workflows/backend-tests.yml). Point `TEST_MAILPIT` at Mailpit's HTTP port and `AUTH_SMTP_URL` at its SMTP port. Set `TEST_OWNER_EMAIL`, `TEST_OWNER_PASSWORD` and `TEST_OWNER_SETUP_FILE` to the test owner's details. The WebAuthn test consumes the enrollment code.

## Container

[`Dockerfile`](../../infrastructure/docker/backend.Dockerfile) builds from the repository root, because it needs `database/prisma/`:

| Target     | Contents                                                                                                                           | Runs                                                            |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `runtime`  | `dist/` and production dependencies only (no Prisma CLI, TypeScript or test tools), code owned by root, process as the `node` user | `node dist/main.js`; `HEALTHCHECK` probes `/api/v1/health/live` |
| `migrator` | The build stage, with the Prisma CLI and the migrations                                                                            | `prisma migrate deploy` once, then exits                        |

No secrets or `.env` files are in the image (`Dockerfile.dockerignore`): configuration comes from environment variables at run time. `SIGTERM` (for example `docker stop`) closes the HTTP server and the database pool and exits 0 (`src/shutdown.ts`).

Local Compose runs the compiled API in development mode for loopback HTTP and Mailpit. It keeps the runtime read-only, drops capabilities, waits for successful migrations and publishes the gateway on loopback. The standalone backend runtime image defaults to production mode. The frontend image serves the same-origin gateway configuration.

### PDF renderer

[`renderer.Dockerfile`](../../infrastructure/docker/renderer.Dockerfile) builds a separate container that turns finished HTML into a PDF with Chromium. The API reaches it through a socket file in a shared volume. The container has no network. The API makes documents in the background, one at a time, from a queue in the table `paper_documents`.

- **On the host** (`npm run start:dev`) there is no renderer: papers say that documents cannot be made. Use the Compose stack to work on documents.
- **Logs.** `docker compose logs renderer` shows `ready`, `printed`, `failed` with the reason, or `not_started` when Chromium's sandbox is not possible. It never shows content of a document.
- **Checks.** `infrastructure/scripts/verify-renderer.sh` tests the sandbox, isolation, limits and recovery in throwaway containers.
- **Language.** Papers are printed in English, with a fixed list of characters. See [below](#changing-the-fonts-or-the-permitted-characters) before changing a font or that list.
- **A new layout.** Raise `LAYOUT_VERSION` in `backend/src/documents/document-html.ts` when printed documents change. Finished documents stay as they are.

#### Changing the fonts or the permitted characters

The same rule is kept in several places, and tests compare them:

| Place                                                                 | What it does                                                                                                                             |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/src/papers/printable.ts`                                     | The list (`PRINTABLE`), and the rule for formulas that write a character by its number (`BY_NUMBER`). Decides when a paper is finalized. |
| `frontend/src/features/papers/printable.ts`                           | The same, for the editor. It only informs.                                                                                               |
| Database functions `content_printable` and `content_names_characters` | The same, for `question_search.printable`. Decides what is drawn, counted and offered.                                                   |
| `printsBoxes` in `backend/src/documents/document-html.ts`             | The last check before printing. It also permits the signs that only KaTeX's own fonts have.                                              |
| `infrastructure/docker/renderer.Dockerfile`                           | The fonts.                                                                                                                               |

The database computes the column whenever a search row is written: at publication, for a corrected revision, when a question is restored, and when the search rows are rebuilt. It does not notice a new font or a new list. That takes a migration.

**To permit more characters**

1. Add the font in `renderer.Dockerfile`. If the text needs a font of its own in the layout, change the styles in `document-html.ts` too, and raise `LAYOUT_VERSION`.
2. Change the list in both files.
3. Add a new migration, and never change one that is merged. In one transaction, it replaces `content_printable` with the new list and then runs `UPDATE question_search SET printable = printable;`. The trigger computes every row again.
4. Add the migration to every inventory: the checksums in `backend-tests.yml`, `verify-compose.sh`, and the schema tests.
5. Run the checks below.

**To remove a font or permit fewer characters**, do the same in the other direction. First count what it affects: the questions that are printable now and would not be afterwards, and the finalized papers that use them. Finished documents stay as they are. A finalized paper with a removed character gets no new documents, and its snapshot cannot be corrected. Its institution must copy the paper, replace the questions and finalize the copy.

**To rebuild the renderer image with other font versions, or to update KaTeX**, change no list, but run the checks. The font packages come from Debian without a fixed version, so any rebuild without the build cache can bring newer ones.

**Checks**

1. `infrastructure/scripts/verify-renderer.sh` prints every permitted character in four styles and looks for the empty box.
2. In `backend/`, `npm test` renders every command of KaTeX, and `npm run test:integration` compares the database with the list for every character of Unicode.
3. In `frontend/`, `npm test` compares its copy of the list and the rule.

**After the deployment**

1. `docker compose logs renderer` shows `fonts/` and twelve characters in the line `ready`. They change only when a font does. `SELECT renderer, count(*) FROM paper_documents WHERE status = 'READY' GROUP BY 1` shows which fonts made the existing documents.
2. `SELECT language, printable, count(*) FROM question_search GROUP BY 1, 2 ORDER BY 1, 2` shows how many questions papers can use. Compare it with the numbers from before.
3. `SELECT count(*) FROM question_search WHERE printable IS DISTINCT FROM question_printable(revision_id)` must be 0.
4. Documents that failed with `not_english` are not made again by themselves. The institution asks for them again.

## Scripts

| Command                           | What it does                                                    |
| --------------------------------- | --------------------------------------------------------------- |
| `npm run start:dev`               | Build and run with file watching                                |
| `npm run build` / `npm start`     | Compile to `dist/` / run the compiled app                       |
| `npm run lint`                    | oxlint with type-aware rules                                    |
| `npm run format` / `format:check` | Prettier                                                        |
| `npm run typecheck`               | `tsc --noEmit` over `src/` and `test/`                          |
| `npm test`                        | Unit and HTTP tests; no database or network needed              |
| `npm run test:integration`        | Integration tests against a PostgreSQL test database            |
| `npm run openapi:update`          | Rewrite `openapi.v1.json` after a reviewed API change           |
| `npm run prisma:generate`         | Regenerate the Prisma client                                    |
| `npm run db:validate`             | `prisma validate` and `prisma format --check`                   |
| `npm run db:migrate:*`            | Prisma Migrate; see the policy in `docs/architecture/database.md`            |
| `npm run db:initial-migration`    | Verify the SHA-256 checksum of the frozen Milestone 1 migration |

## Configuration

All settings come from environment variables, documented in [`.env.example`](../../backend/.env.example). They are validated at startup. An invalid or missing variable stops the process with a list of every problem; the list names the variables and never prints their values.

| Variable                                           | Default                           | Notes                                                        |
| -------------------------------------------------- | --------------------------------- | ------------------------------------------------------------ |
| `NODE_ENV`                                         | required                          | `development`, `test` or `production`                        |
| `HOST`, `PORT`                                     | `127.0.0.1`, `3001`               | Use `0.0.0.0` only inside a container                        |
| `LOG_LEVEL`                                        | `info`                            | `fatal` to `trace`, or `silent`                              |
| `DATABASE_URL`                                     | required                          | The least-privilege `studyverse_app` role                    |
| `DATABASE_POOL_MAX`, `DATABASE_CONNECT_TIMEOUT_MS` | `10`, `5000`                      | Connection pool bounds                                       |
| `HEALTH_DB_TIMEOUT_MS`                             | `2000`                            | Readiness check timeout                                      |
| `SWAGGER_ENABLED`                                  | `true`, but `false` in production | OpenAPI docs at `/api/docs`                                  |
| `CORS_ORIGINS`                                     | empty                             | Exact origins, comma-separated; empty means same-origin only |
| `TRUST_PROXY`                                      | `false`                           | `1` behind Caddy                                             |
| `MEDIA_STORAGE_DIR`                                | empty                             | Private folder for images, logos and PDF documents           |
| `DOCUMENT_RENDERER_SOCKET`                         | empty                             | Socket of the PDF renderer; empty means no PDF documents     |

The Prisma CLI also reads `DATABASE_MIGRATION_URL` (owner role) and `DATABASE_SHADOW_URL`. The integration tests read `TEST_DATABASE_URL` and `TEST_DATABASE_MIGRATION_URL`.

## HTTP conventions

- **Versioned routes** under `/api/v1` (§9.1).
- **Errors** are RFC 9457 Problem Details, `application/problem+json` (§9.4):

  ```json
  {
    "type": "about:blank",
    "title": "Bad Request",
    "status": 400,
    "detail": "The request is invalid.",
    "instance": "/api/v1/...",
    "code": "validation_failed",
    "requestId": "3f1c2a9e-...",
    "errors": [{ "field": "address.postalCode", "messages": ["postalCode must be a string"] }]
  }
  ```

  Client errors keep their message. Server errors always say "An unexpected error occurred." and are logged with the request ID. Responses never include stack traces, SQL, hosts or query strings. Codes so far: `validation_failed`, `malformed_json`, `payload_too_large`, `malformed_url`, `unsupported_encoding`, `unsupported_charset`, `request_aborted`.

- **Validation**: DTOs are validated, unknown fields are rejected, and values are transformed to their declared types (§9.3).
- **Request IDs**: every response has `X-Request-Id`. A caller's value is reused if it is a short, safe token; otherwise one is generated.
- **Security**: helmet headers; JSON bodies only, up to 100 kB; CORS off unless configured (§9.7).

## Endpoints

| Method and path            | Response                                                                                                                                           |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/health/live`  | `200 {"status":"ok",...}`. The process is serving. Never touches the database                                                                      |
| `GET /api/v1/health/ready` | `200` when the database answers `SELECT 1` within `HEALTH_DB_TIMEOUT_MS`, otherwise `503` with `error.database.status = "down"`. No driver details |

Health responses aren't cacheable and aren't written to the request log.

## API contract

The OpenAPI 3 document is generated from the code and served at `/api/docs` (JSON at `/api/docs/openapi.json`) when `SWAGGER_ENABLED` is on. [`openapi.v1.json`](../../backend/openapi.v1.json) is the committed contract. `npm test` fails when the code and the contract differ, so contract changes show up in review. After reviewing a change, run `npm run openapi:update` and commit the file.

## Logging

One JSON line per request on stdout: `time`, `level`, `service`, `env`, the request ID, method, path, status and duration. Bodies, headers, cookies and query strings are never logged, and sensitive fields are redacted as a second layer. Health probes are not logged.

## Tests

- **Unit and HTTP** (`src/**/*.spec.ts`, `npm test`): configuration, request IDs, logging, error format, security headers, CORS, proxy trust, health with an unreachable database, and the OpenAPI contract. Tests build the app with `createTestApp`, which uses the same setup as `main.ts`.
- **Integration** (`test/**/*.int-spec.ts`, `npm run test:integration`) against a real PostgreSQL 18 test database. The global setup refuses to run unless both test URLs point at a database whose name ends in `_test`, empties it, and applies the committed migrations with `prisma migrate deploy`. Suites:
  - `health`, `database-roles`: readiness and role privileges.
  - `schema/migration` checks both migrations, a second deploy, schema drift, custom constraints and the runtime role's table privileges.
  - `schema/test-versions`, `schema/attempts`: published-version immutability (including TRUNCATE and cascades), sections and section timers, guest retakes, one in-progress attempt, guest-attempt claims.
  - `schema/decisions`, `schema/corrections`: write-once payment and subscription decisions, resubmission history, append-only decision corrections, revoking a wrongly approved subscription while preserving the access window, period immutability, the deferred revocation-needs-correction check at real `COMMIT`.
  - `schema/audit-and-bookkeeping`: append-only audit logs (app role and owner role), and `_prisma_migrations` closed to the app role.
  - `schema/subject-labels`: published tests keep the subject names they were published with.
  - `schema/carts`, `schema/stock`: one active cart per guest, idempotent and concurrent-safe guest cart merge, no overselling under concurrent reservations.
  - `schema/deactivation`, `schema/constraints`: deactivation keeps history, RESTRICT blocks hard deletes, and the remaining CHECKs and unique indexes.

  Rules are exercised as the app role (`studyverse_app`), mostly inside rolled-back transactions.

- **CI**: [`.github/workflows/backend-tests.yml`](../../.github/workflows/backend-tests.yml) runs everything on each pull request, against a `postgres:18.7` service with the same roles.

## Layout

```text
backend/
├── src/
│   ├── main.ts                  # load config, create the app, listen
│   ├── app.module.ts            # root module, built from a validated config
│   ├── app.setup.ts             # HTTP conventions shared by main.ts and tests
│   ├── config/                  # environment validation, APP_CONFIG token
│   ├── common/errors/           # Problem Details filter, validation pipe
│   ├── common/logging/          # pino logging, request IDs
│   ├── database/                # PrismaService
│   ├── health/                  # live and ready endpoints
│   ├── openapi/                 # contract generation and docs
│   ├── testing/                 # createTestApp, testConfig
│   └── generated/prisma/        # Prisma client (generated, git-ignored)
├── test/                        # integration tests
├── openapi.v1.json              # committed API contract
└── prisma.config.ts             # Prisma CLI configuration (schema in ../database/prisma)
```
