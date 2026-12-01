# StudyVerse — UI prototype

A clickable UI prototype of StudyVerse, the subscription learning platform for JEE Main, JEE Advanced and MHT-CET aspirants described in [PLAN.md](PLAN.md). It's built with Next.js 16 (App Router, Cache Components) and Tailwind CSS v4.

The default frontend runs the seeded browser prototype. To use PostgreSQL-backed identity, configure the API and supply `STUDYVERSE_API_ORIGIN=http://127.0.0.1:3001` when starting or building Next.js. Learner accounts, staff administration and sessions then use the same-origin API. Payments, courses, bookstore operations and subscriptions continue to use prototype data. [API setup](apps/api/README.md#authentication)

## Run it

```bash
cd frontend
npm ci
npm run dev        # http://localhost:3000
npm run build      # production build (validates every route)
npm run lint
```

## Tests

```bash
cd frontend
npm test             # unit + component tests (Vitest + React Testing Library)
npm run test:e2e     # builds the app and runs the Playwright journeys (Chromium)
npm run test:e2e:all # Chromium + Firefox + WebKit (first: npx playwright install firefox webkit)
npm run verify       # lint, type-check, unit/component and Chromium E2E
npm run traceability # rebuild the case-by-case matrix from reports/ (see design/docs)
```

The prototype browser journeys run at a fixed instant (20 Nov 2026, 10:00 IST) against the seeded mock data, so results don't depend on the machine or the date. The plan is in [design/docs/FRONTEND_TEST_PLAN.md](design/docs/FRONTEND_TEST_PLAN.md), and the case-by-case coverage is in [design/docs/TEST_TRACEABILITY.md](design/docs/TEST_TRACEABILITY.md). Shared fixtures and helpers live in `src/test/`, and Playwright specs in `e2e/`.

## Exploring the prototype

Use the **Prototype** button in the bottom-left corner to:

- switch learner personas: Visitor, Aarav (no subscription), Diya (pending request), Rohan (active), Sneha (expired)
- sign in to the admin console as the **Owner** (Vikram) or a **Staff admin** (Priya, who has limited permissions — e.g. she can dispatch books but not verify payments)
- simulate slow-network skeletons and request errors on list views
- reset all mock data

Login pages also have one-click demo accounts. Any email that belongs to a mock learner signs in with any password of 6+ characters.

**Tip:** open the admin console in one tab and a learner view in another. Approving a request in the admin tab updates the learner tab live.

## Main routes

| Area | Routes |
| --- | --- |
| Public | `/`, `/courses`, `/courses/[slug]`, `/tests`, `/tests/[testId]`, `/subscribe` |
| Auth | `/login`, `/signup`, `/forgot-password`, `/reset-password` |
| Learning | `/learn/[slug]/[lessonId]` (simulated player with resume and progress tracking) |
| Exam (NTA-style) | `/exam/[testId]` (instructions), `/exam/[testId]/live`, `/results/[attemptId]`, `/results/[attemptId]/review` |
| Learner | `/dashboard`, `/dashboard/courses`, `/dashboard/attempts`, `/dashboard/subscription`, `/dashboard/profile` |
| Admin | `/admin/login`, `/admin`, `/admin/courses`, `/admin/tests`, `/admin/learners`, `/admin/requests`, `/admin/subscriptions`, `/admin/staff` (owner only), `/admin/settings` |
| Bookstore | `/books`, `/books/catalog`, `/books/[slug]`, `/books/cart`, `/books/checkout`, `/books/orders/[orderId]/payment`, `/dashboard/orders`, `/dashboard/addresses` |
| Bookstore admin | `/admin/bookstore` (overview), `/books`, `/orders`, `/dispatch`, `/returns`, `/reports`, `/settings` (owner only) — all under `/admin/bookstore` |

## Code map

- `src/app`: routes, grouped into `(site)`, `(auth)`, `(player)`, `(exam)` and `admin/(console)` layouts
- `src/features`: one folder of client views per area (home, courses, player, exam, results, dashboard, admin…)
- `src/components`: the design system (`ui/`), site chrome (`layout/`) and shared cards and visuals
- `src/lib/mock`: seed data (courses, a 36-question bank, tests, learners, requests, attempts)
- `src/lib/store.ts`: the prototype store (`useSyncExternalStore`, localStorage, cross-tab sync) and every simulated action
- `src/lib/exam.ts`: scoring (single, multi with partial marking, numerical with tolerance), palette states and attempt snapshots
- `src/lib/access.ts`: subscription status (renewals extend expiry), lesson and test access rules, admin permissions
- `src/lib/bookstore.ts` / `bookstore-store.ts`: bookstore rules (24-hour stock reservation, totals and shipping, return window, permissions) and every simulated order, payment, dispatch, return and refund action — see [BOOKSTORE_SPEC.md](BOOKSTORE_SPEC.md)

Design tokens (the teal palette inspired by `design/webiste-design.jpg`) live in `src/app/globals.css`.
