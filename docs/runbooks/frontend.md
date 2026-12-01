# Frontend development

Run the following commands in `frontend/` using Node 22. For the browser prototype, select mock identity explicitly.

```sh
npm ci
STUDYVERSE_AUTH_MODE=prototype npm run dev
```

For real accounts with a separately running API, use `STUDYVERSE_API_ORIGIN=http://127.0.0.1:3001 npm run dev` and configure the API public origin to match the browser. For a same-origin gateway, the frontend uses relative API URLs. Build-time auth configuration determines which login UI ships.

Run `npm run lint`, `npm run typecheck`, `npm test` and `npm run test:e2e` from this package. Install Chromium with `npx playwright install chromium` first. The prototype Playwright harness selects its mode when it builds. When reusing a build with `E2E_SKIP_BUILD=1`, build with `STUDYVERSE_AUTH_MODE=prototype npm run build`. Use `npm run test:e2e:all` for the cross-browser suite after installing its browsers. Run `npm run traceability` to update the tracked test matrix from the frontend JSON reports.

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
- `src/lib/bookstore.ts` / `bookstore-store.ts`: bookstore rules (24-hour stock reservation, totals and shipping, return window, permissions) and every simulated order, payment, dispatch, return and refund action — see [BOOKSTORE_SPEC.md](../requirements/BOOKSTORE_SPEC.md)

Design tokens (the teal palette inspired by `docs/design/webiste-design.jpg`) live in `src/app/globals.css`.
