"use client";
import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { identityApi, refreshIdentity, signOut, useIdentity } from "@/lib/identity-client";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Callout } from "@/components/ui/feedback";
import { goToGoogle, googleMessage, googleStartMessage } from "./google-sign-in";

const PROFILE_PATH = "/dashboard/profile";

export function AccountSecurity() {
  const { principal } = useIdentity(),
    router = useRouter();
  const [status, setStatus] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  // A failed Google link or confirmation returns here with an allowlisted code only. Nothing
  // renders before the session loads in the browser, so reading the address here is safe.
  const [googleNotice] = useState(() =>
    typeof window === "undefined" ? null : googleMessage(new URLSearchParams(window.location.search).get("google")),
  );
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("google")) return;
    url.searchParams.delete("google");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, []);
  if (!principal) return null;
  async function submit(e: FormEvent<HTMLFormElement>, action: "profile" | "password" | "verify" | "close") {
    e.preventDefault();
    setError("");
    setStatus("");
    setBusy(true);
    const form = e.currentTarget,
      data = new FormData(form),
      value = (k: string) => String(data.get(k) ?? "");
    try {
      if (action === "profile")
        await identityApi("me/profile", "PATCH", {
          displayName: value("name"),
          city: value("city"),
          phone: value("phone") || null,
          targetExam: value("exam") || null,
          targetYear: value("year") ? Number(value("year")) : null,
        });
      if (action === "password")
        await identityApi("auth/change-password", "POST", { currentPassword: value("current"), newPassword: value("new") });
      if (action === "verify") await identityApi("auth/reauthenticate", "POST", { currentPassword: value("current") });
      if (action === "close") await identityApi("me/deactivate", "POST", { confirm: data.get("confirm") === "on" });
      if (action !== "profile") form.reset();
      await refreshIdentity(true);
      if (action === "close") router.replace("/");
      else setStatus(action === "verify" ? "Identity confirmed." : "Changes saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }
  async function google(intent: "link" | "reauthenticate") {
    try {
      const result = await identityApi<{ authorizationUrl: string }>("auth/google", "POST", {
        intent,
        returnTo: PROFILE_PATH,
      });
      goToGoogle(result.authorizationUrl);
    } catch (err) {
      setError(googleStartMessage(err));
    }
  }
  return (
    <div className="max-w-xl space-y-6">
      <h1 className="text-3xl font-bold">Profile &amp; security</h1>
      <p>{principal.email}</p>
      {(error || googleNotice) && <Callout tone="danger">{error || googleNotice}</Callout>}
      {status && <Callout tone="success">{status}</Callout>}
      <form onSubmit={(e) => void submit(e, "profile")} className="space-y-3">
        <Field label="Full name">{(p) => <Input {...p} name="name" defaultValue={principal.displayName} required minLength={2} />}</Field>
        <Field label="Mobile number">{(p) => <Input {...p} name="phone" type="tel" defaultValue={principal.phone ?? ""} />}</Field>
        <Field label="City">{(p) => <Input {...p} name="city" defaultValue={principal.city ?? ""} />}</Field>
        <Field label="Target exam">
          {(p) => (
            <select {...p} name="exam" defaultValue={principal.targetExam ?? ""}>
              <option value="">Choose an exam</option>
              {["jee-main", "jee-advanced", "mht-cet", "bitsat"].map((exam) => (
                <option key={exam} value={exam}>
                  {exam.toUpperCase()}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Target year">
          {(p) => <Input {...p} name="year" type="number" min={2020} max={2100} defaultValue={principal.targetYear ?? ""} />}
        </Field>
        <Button disabled={busy}>Save profile</Button>
      </form>
      {principal.hasPassword && (
        <form onSubmit={(e) => void submit(e, "password")} className="space-y-3">
          <h2 className="text-xl font-bold">Change password</h2>
          <Field label="Current password">
            {(p) => <Input {...p} name="current" type="password" required autoComplete="current-password" />}
          </Field>
          <Field label="New password">
            {(p) => <Input {...p} name="new" type="password" required minLength={15} autoComplete="new-password" />}
          </Field>
          <Button disabled={busy}>Update password</Button>
        </form>
      )}
      {principal.administrative && <Link href="/admin/login?next=/admin/profile">Confirm identity with your passkey</Link>}
      {principal.hasPassword && !principal.administrative && (
        <form onSubmit={(e) => void submit(e, "verify")} className="space-y-3">
          <Field label="Confirm password for sensitive actions">
            {(p) => <Input {...p} name="current" type="password" required autoComplete="current-password" />}
          </Field>
          <Button disabled={busy} variant="secondary">
            Confirm identity
          </Button>
        </form>
      )}
      <div className="flex flex-wrap gap-2">
        {principal.googleEnabled && !principal.googleLinked && !principal.administrative && (
          <Button variant="secondary" onClick={() => void google("link")}>
            Link Google
          </Button>
        )}
        {principal.googleEnabled && principal.googleLinked && !principal.administrative && (
          <Button variant="secondary" onClick={() => void google("reauthenticate")}>
            Confirm with Google
          </Button>
        )}
        <Button
          variant="secondary"
          onClick={() =>
            void signOut(true)
              .then(() => router.replace("/"))
              .catch((err) => setError(err.message))
          }
        >
          Log out of all devices
        </Button>
      </div>
      <form onSubmit={(e) => void submit(e, "close")} className="space-y-3">
        <label className="flex gap-2">
          <input name="confirm" type="checkbox" required />I want to deactivate my account and sign out of all devices.
        </label>
        <Button variant="danger" disabled={busy}>
          Deactivate account
        </Button>
      </form>
    </div>
  );
}
