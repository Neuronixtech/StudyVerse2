/**
 * Which product this build serves. The institutional edition (Photon Exam) is the default
 * for integrated builds: learner-facing courses, tests, bookstore, cart, subscriptions and
 * self-registration are hidden, but their code and data stay in place. The prototype keeps
 * the learner edition so its demo and regression suite run as before. Set at build time
 * through STUDYVERSE_EDITION (see next.config.ts).
 */
export const institutionEdition = process.env.NEXT_PUBLIC_STUDYVERSE_EDITION === "institution";

/** Learner-facing route trees that do not exist in the institutional edition. */
export const LEARNER_ROUTES = [
  "/courses",
  "/tests",
  "/books",
  "/subscribe",
  "/dashboard",
  "/results",
  "/learn",
  "/exam",
  "/signup",
  "/verify-email",
  "/admin/courses",
  "/admin/tests",
  "/admin/learners",
  "/admin/requests",
  "/admin/subscriptions",
  "/admin/bookstore",
  // The learner product's pricing, payment instructions and demo-test settings (prototype data).
  "/admin/settings",
] as const;

/** Whether a path belongs to a learner-facing route tree (exact segment match, any depth). */
export function isLearnerRoute(pathname: string) {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return LEARNER_ROUTES.some((root) => path === root || path.startsWith(root + "/"));
}
