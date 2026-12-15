import type { ComponentProps, ReactNode } from "react";
import { Button } from "@/components/ui/button";

/** The multicolour Google "G", as Google's sign-in branding guidelines require. */
export function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false" className="size-5 shrink-0">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/**
 * Google's neutral sign-in button: white with a grey outline in the light theme and
 * near-black in the dark theme, so the mark keeps its colours on either background.
 */
export function GoogleButton({ children = "Continue with Google", ...props }: ComponentProps<typeof Button> & { children?: ReactNode }) {
  return (
    <Button
      type="button"
      block
      variant="secondary"
      className="border-[#747775] bg-white text-[#1F1F1F] hover:border-[#747775] hover:bg-[#F2F2F2] dark:border-[#8E918F] dark:bg-[#131314] dark:text-[#E3E3E3] dark:hover:bg-[#1F1F20]"
      {...props}
    >
      <GoogleMark />
      {children}
    </Button>
  );
}

/**
 * Plain-language messages for the allowlisted Google failure codes. The callback page
 * receives only these codes; anything else in the URL is ignored.
 */
const GOOGLE_MESSAGES = {
  cancelled: "Google sign-in was cancelled. You can try again or log in with your email and password.",
  account_exists:
    "An account with this email already exists. Log in with your email and password, then connect Google from your profile.",
  expired: "Your Google sign-in took too long and has expired. Please try again.",
  invalid: "We could not confirm that Google sign-in response. Please start again from this page.",
  terms: "Our Terms of Use have changed. Please review them and continue with Google again.",
  unavailable: "Google sign-in is temporarily unavailable. Try again later or log in with your email and password.",
  failed: "Google sign-in could not be completed. Please try again, or use your email and password.",
} as const;

/** API problem codes from starting a Google flow, shown with the same messages. */
const START_CODES: Record<string, keyof typeof GOOGLE_MESSAGES> = {
  google_unavailable: "unavailable",
  terms_outdated: "terms",
};

export function googleMessage(code: string | null | undefined): string | null {
  if (!code) return null;
  return Object.hasOwn(GOOGLE_MESSAGES, code) ? GOOGLE_MESSAGES[code as keyof typeof GOOGLE_MESSAGES] : null;
}

/** A friendly message for an error raised while starting a Google flow. */
export function googleStartMessage(error: unknown): string {
  const code = error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : "";
  return Object.hasOwn(START_CODES, code) ? GOOGLE_MESSAGES[START_CODES[code]] : GOOGLE_MESSAGES.failed;
}

/** Only learner pages are valid Google return destinations; admin and API paths are not. */
export function googleReturnTo(path: string): string | undefined {
  return /^\/(api|admin)(\/|$|\?)/i.test(path) ? undefined : path;
}

/** Sends the browser to Google's consent screen (a separate function so tests can observe it). */
export function goToGoogle(authorizationUrl: string) {
  window.location.assign(authorizationUrl);
}
