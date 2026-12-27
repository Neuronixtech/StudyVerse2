# StudyVerse

StudyVerse provides a Next.js frontend, a NestJS API and PostgreSQL-backed learner and staff accounts. Courses, subscriptions and bookstore operations currently use prototype data.

## Run locally with Docker

From a fresh clone, with Docker and the Compose plugin installed:

```sh
cp .env.example .env
```

Fill the four empty values in `.env`. Use a separate random 64-character hex value for each. The template includes a Docker command that generates one value. Then start the application:

```sh
docker compose up -d --build
docker compose ps -a
```

Open **http://localhost:8080**. Register a learner and open the verification message in Mailpit at **http://localhost:8025**. Inspect database entries in Adminer at **http://localhost:8081** (server: `postgres`, user: `postgres`, database: `studyverse`, password: `POSTGRES_PASSWORD`). The first startup creates the local database and applies the two committed migrations. The migration service should exit with code 0. Caddy, frontend, backend, renderer, PostgreSQL and Mailpit should report healthy. Adminer should report running and serve its login page on port `ADMINER_PORT` (default `8081`). Use `docker compose logs migrate` if startup stops at migration.

Root Compose binds its browser ports to loopback. `WEB_PORT` selects the public origin used for links, Google callbacks and passkeys. Keep it stable after enrolling passkeys. The named volume belongs to the `studyverse-local` project. `docker compose down` stops the stack and retains its database. This configuration uses local development HTTP and SMTP. A deployed API requires a public HTTPS origin and a production SMTPS relay.

## Packages and commands

| Directory | Responsibility | Commands from that directory |
| --- | --- | --- |
| `frontend/` | Next.js, UI fixtures, component and prototype E2E tests | `npm ci`, `npm run build`, `npm test`, `npm run test:e2e` |
| `backend/` | NestJS, API contract, unit, HTTP and PostgreSQL tests | `npm ci`, `npm run build`, `npm test`, `npm run test:integration` |
| `tests/integration/` | Cross-application Playwright journeys | `npm ci`, `npm run typecheck`, `npm test` with disposable test services |
| `renderer/` | Prints finished papers as PDF with Chromium, in a container without network | `infrastructure/scripts/verify-renderer.sh` from the repository root; needs only Docker |
| `database/` | Prisma schema, immutable migrations and PostgreSQL role initialization | Use the pinned Prisma commands from `backend/` |
| `infrastructure/` | Image definitions, Caddy and disposable stack verification | Build independently with `docker compose build frontend` or `docker compose build backend migrate` |
| `scripts/` | Project-wide automation | `node scripts/traceability.mjs` from the repository root |

The applications, the renderer and the integration runner each own their lockfile. Local Docker startup needs only Git, Docker and configured values in `.env`. Source development uses Node 22.23.5.

## Documentation

- [Backend setup and first owner](docs/runbooks/backend.md#first-owner)
- [Frontend development and prototype routes](docs/runbooks/frontend.md)
- [Backend architecture](docs/architecture/Backend_architecture.md) and [database model](docs/architecture/database.md)
- [Product requirements](docs/requirements/PLAN.md) and [bookstore specification](docs/requirements/BOOKSTORE_SPEC.md)
- [Frontend test plan](docs/testing/FRONTEND_TEST_PLAN.md), [traceability](docs/testing/TEST_TRACEABILITY.md) and [initial migration review](docs/reports/INITIAL_MIGRATION_REVIEW.md)
