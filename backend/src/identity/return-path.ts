/** Longest accepted return destination, in characters. */
export const MAX_RETURN_PATH = 512;

// Sign-in pages: returning to one after signing in would loop.
const SIGN_IN_PAGES = new Set([
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
  "/admin/login",
  "/admin/invite",
]);

// Backslashes (browsers read them as slashes) and control characters.
function hasUnsafeCharacter(value: string) {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code === 0x5c || code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * The page a learner returns to after signing in, or null when `raw` is not a safe
 * destination. Accepts only a path on this site: never another origin (including
 * protocol-relative `//host` forms, before or after normalization), never the API or the
 * admin console, and never a sign-in page. The fragment is dropped.
 */
export function learnerReturnPath(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw || raw.length > MAX_RETURN_PATH) return null;
  if (!raw.startsWith("/") || raw.startsWith("//") || hasUnsafeCharacter(raw)) return null;
  const base = "https://studyverse.invalid";
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return null;
  }
  const path = url.pathname;
  if (url.origin !== base || path.startsWith("//")) return null;
  if (SIGN_IN_PAGES.has(path) || /^\/(api|admin)(\/|$)/i.test(path)) return null;
  return path + url.search;
}
