"use client";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import Link from "next/link";
import { Logo } from "@/components/brand";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Callout } from "@/components/ui/feedback";
import { integratedIdentity, identityApi, refreshIdentity, returnPath, useIdentity } from "@/lib/identity-client";
import { institutionEdition } from "@/lib/edition";
import { GoogleButton, goToGoogle, googleMessage, googleReturnTo, googleStartMessage } from "./google-sign-in";

type Mode = "login" | "admin" | "register" | "forgot" | "reset" | "verify" | "invite" | "institution";
const titles: Record<Mode, string> = {
  login: "Log in",
  admin: "Admin console",
  register: "Create your account",
  forgot: "Forgot password?",
  reset: "Set a new password",
  verify: "Verify your email",
  invite: "Accept your staff invitation",
  institution: "Set up your institution account",
};
// The institutional edition signs institutions in; learner sign-up and Google sign-up are closed.
const signInAudience = institutionEdition ? "institution" : "learner";
export function IdentityForm({ mode }: { mode: Mode }) {
  const router = useRouter(),
    params = useSearchParams(),
    identity = useIdentity();
  const proof = useRef("");
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [error, setError] = useState("");
  const [options, setOptions] = useState<{ termsVersion: string; google: boolean } | null>(null);
  const [secret, setSecret] = useState("");
  const [existing, setExisting] = useState(false);
  useEffect(() => {
    if (!integratedIdentity) return;
    let live = true;
    const token = new URLSearchParams(window.location.hash.slice(1)).get("token");
    if (token) {
      proof.current = token;
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    identityApi<{ termsVersion: string; google: boolean }>("auth/options")
      .then((value) => {
        if (live) setOptions(value);
      })
      .catch(() => {
        if (live) setError("Account service unavailable. Reload to try again.");
      });
    return () => {
      live = false;
    };
  }, []);
  const next = returnPath(params.get("next"), mode === "admin");
  // Failed Google callbacks land here with an allowlisted code; unknown codes are ignored.
  const googleProblem = mode === "login" || mode === "register" ? googleMessage(params.get("google")) : null;
  const shown = error || googleProblem;
  const loginLink = "/login?next=" + encodeURIComponent(next);
  const needsEmail = ["login", "admin", "register", "forgot"].includes(mode);
  const needsStaffPassword = !existing || identity.principal?.hasPassword === false;
  const newCredential = ["verify", "reset", "institution"].includes(mode) || (mode === "invite" && needsStaffPassword);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    const data = new FormData(event.currentTarget);
    const text = (key: string) => String(data.get(key) ?? "");
    try {
      if (newCredential && text("password") !== text("confirm")) throw new Error("Passwords do not match.");
      if (mode === "login" || mode === "admin") {
        const result = await identityApi<
          | { step: "register"; options: Parameters<typeof startRegistration>[0]["optionsJSON"] }
          | { step: "authenticate"; options: Parameters<typeof startAuthentication>[0]["optionsJSON"] }
          | { id: string }
        >("auth/login", "POST", {
          email: text("email"),
          password: text("password"),
          audience: mode === "admin" ? "admin" : signInAudience,
          recoveryCode: text("recovery") || undefined,
        });
        if ("step" in result) {
          const credential =
            result.step === "register"
              ? await startRegistration({ optionsJSON: result.options })
              : await startAuthentication({ optionsJSON: result.options });
          const completed = await identityApi<{ recoveryCode?: string }>("auth/passkey/complete", "POST", { credential });
          if (completed.recoveryCode) {
            await refreshIdentity(true);
            setSecret(completed.recoveryCode);
            setMessage("Passkey registered. Save your recovery code in a password manager.");
            return;
          }
        }
        await refreshIdentity(true);
        router.replace(next);
        return;
      }
      if (mode === "register" || mode === "forgot") {
        await identityApi(
          mode === "register" ? "auth/register" : "auth/forgot-password",
          "POST",
          mode === "register" ? { email: text("email"), displayName: text("name") } : { email: text("email") },
        );
        setMessage("If this email is eligible, a link will arrive in your inbox.");
        return;
      }
      if (!proof.current) throw new Error("Open the link from your email to continue.");
      if (mode === "institution") {
        await identityApi("auth/institution-invitations/accept", "POST", { token: proof.current, newPassword: text("password") });
      } else if (mode === "invite") {
        const accepted = await identityApi<{ setupCode: string }>("auth/staff-invitations/accept", "POST", {
          token: proof.current,
          displayName: existing ? undefined : text("name"),
          newPassword: needsStaffPassword ? text("password") : undefined,
        });
        setSecret(accepted.setupCode);
      } else if (mode === "verify") {
        await identityApi("auth/verify-email", "POST", {
          token: proof.current,
          displayName: text("name"),
          newPassword: text("password"),
          termsVersion: options?.termsVersion,
          acceptTerms: data.get("terms") === "on",
        });
      } else {
        await identityApi("auth/reset-password", "POST", { token: proof.current, newPassword: text("password") });
      }
      proof.current = "";
      setMessage(
        mode === "reset"
          ? "Password updated. You can now sign in."
          : mode === "invite"
            ? "Invitation accepted. Save this one-time setup code for your first admin login."
            : mode === "institution"
              ? "Your institution account is ready. You can now sign in."
              : "Email verified. You can now sign in.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }
  // One flow for both pages: Google signs returning learners in, and creates an account for a
  // first-time learner who agreed to the current terms by continuing.
  async function google() {
    if (!options) return;
    setError("");
    setBusy(true);
    try {
      const { authorizationUrl } = await identityApi<{ authorizationUrl: string }>("auth/google", "POST", {
        intent: "login",
        termsVersion: options.termsVersion,
        returnTo: googleReturnTo(next),
      });
      goToGoogle(authorizationUrl);
    } catch (err) {
      setError(googleStartMessage(err));
      setBusy(false);
    }
  }
  return (
    <div className="mx-auto w-full max-w-md space-y-5 p-4">
      {(mode === "admin" || mode === "invite") && <Logo suffix="Admin" />}
      <h1 className="text-3xl font-extrabold tracking-tight">{titles[mode]}</h1>
      {mode === "login" && institutionEdition && (
        <p className="text-sm text-slate-600">
          For institution accounts. Photon Educare staff sign in to the{" "}
          <Link className="font-medium underline" href="/admin/login">
            admin console
          </Link>
          .
        </p>
      )}
      {!integratedIdentity && <Callout tone="info">Email links are available when the account service is connected.</Callout>}
      {shown && <Callout tone="danger">{shown}</Callout>}
      {message ? (
        <>
          <Callout tone="success">{message}</Callout>
          {secret && <code className="block break-all">{secret}</code>}
          <Link className="underline" href={mode === "admin" ? next : mode === "invite" ? "/admin/login" : loginLink}>
            {mode === "admin" ? "Continue to admin console" : "Go to login"}
          </Link>
        </>
      ) : integratedIdentity ? (
        <form onSubmit={submit} className="space-y-5">
          {mode === "invite" && (
            <label className="flex gap-2">
              <input type="checkbox" checked={existing} onChange={(e) => setExisting(e.target.checked)} />
              Use my existing verified account
            </label>
          )}
          {mode === "invite" && existing && identity.status !== "authenticated" && (
            <Callout tone="info">Sign in to the matching account in another tab, then return to accept.</Callout>
          )}
          {(mode === "verify" || mode === "register" || (mode === "invite" && !existing)) && (
            <Field label="Full name" required>
              {(p) => <Input {...p} required name="name" autoComplete="name" minLength={2} maxLength={160} />}
            </Field>
          )}
          {needsEmail && (
            <Field label="Email address" required>
              {(p) => <Input {...p} required type="email" name="email" autoComplete="email" maxLength={320} />}
            </Field>
          )}
          {(newCredential || mode === "login" || mode === "admin") && (
            <Field label={newCredential ? "New password" : "Password"} required>
              {(p) => (
                <Input
                  {...p}
                  required
                  type="password"
                  name="password"
                  autoComplete={newCredential ? "new-password" : "current-password"}
                  minLength={newCredential ? 15 : 1}
                  maxLength={256}
                />
              )}
            </Field>
          )}
          {mode === "admin" && (
            <Field label="Setup or recovery code (first login or lost passkey)">
              {(p) => <Input {...p} name="recovery" type="password" autoComplete="off" />}
            </Field>
          )}
          {newCredential && (
            <Field label="Confirm password" required>
              {(p) => <Input {...p} required type="password" name="confirm" autoComplete="new-password" />}
            </Field>
          )}
          {mode === "verify" && (
            <label className="flex gap-2">
              <input name="terms" type="checkbox" required />I accept the terms of use ({options?.termsVersion}).
            </label>
          )}
          <Button block type="submit" loading={busy} disabled={!options}>
            {mode === "forgot" ? "Send reset link" : mode === "register" ? "Send verification link" : titles[mode]}
          </Button>
          {mode === "login" && (
            <div className="flex justify-between">
              <Link href="/forgot-password">Forgot password?</Link>
              {institutionEdition ? (
                <Link href="/contact">Need access? Contact us</Link>
              ) : (
                <Link href={"/signup?next=" + encodeURIComponent(next)}>Create an account</Link>
              )}
            </div>
          )}
          {options?.google && !institutionEdition && (mode === "login" || mode === "register") && (
            <div className="space-y-2">
              <GoogleButton disabled={busy} onClick={() => void google()} />
              <p className="text-center text-xs text-slate-600">
                By continuing with Google, you agree to our{" "}
                <Link className="font-medium underline" href="/terms">
                  Terms of Use
                </Link>
                .
              </p>
            </div>
          )}
          {mode === "register" && <Link href={loginLink}>Already registered? Log in</Link>}
        </form>
      ) : null}
    </div>
  );
}
