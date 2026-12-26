"use client";

import { useSyncExternalStore } from "react";
import { institutionEdition, isLearnerRoute } from "./edition";

export const integratedIdentity = process.env.NEXT_PUBLIC_STUDYVERSE_AUTH === "enabled";
export interface Principal {
  id: string;
  displayName: string;
  email: string;
  joinedAt: string;
  expiresAt: string;
  phone: string | null;
  city: string | null;
  targetExam: "jee-main" | "jee-advanced" | "mht-cet" | "bitsat" | null;
  targetYear: number | null;
  administrative: boolean;
  hasPassword: boolean;
  googleEnabled: boolean;
  googleLinked: boolean;
  roles: string[];
  permissions: string[];
}
type IdentityState = { status: "loading" | "error" | "visitor" | "authenticated"; principal: Principal | null };
const initial: IdentityState = { status: "loading", principal: null };
let snapshot = initial;
let generation = 0;
let expiryTimer: ReturnType<typeof setTimeout> | undefined;
const subscribers = new Set<() => void>();
let channel: BroadcastChannel | undefined;

export type FieldError = { field: string; messages: string[] };
const fieldErrors = (value: unknown): FieldError[] | undefined =>
  Array.isArray(value)
    ? value.filter(
        (e): e is FieldError =>
          !!e && typeof e === "object" && typeof e.field === "string" && Array.isArray(e.messages) && e.messages.every((m: unknown) => typeof m === "string"),
      )
    : undefined;
export class IdentityError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Stable problem code from the API, such as permission_revision_conflict. */
    readonly code?: string,
    /** Field errors, for a request the API could not accept as sent. */
    readonly errors?: FieldError[],
  ) {
    super(message);
  }
}
export async function identityApi<T>(path: string, method = "GET", body?: object): Promise<T> {
  const res = await fetch("/api/v1/" + path, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    ...(method !== "GET"
      ? { headers: { "Content-Type": "application/json", "X-StudyVerse-Request": "1" }, body: JSON.stringify(body ?? {}) }
      : {}),
  });
  if (!res.ok) throw refusal(path, res.status, await res.json().catch(() => ({})));
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}
/** The API's problem document as an error. A lost session is noticed everywhere at once. */
function refusal(path: string, status: number, details: { detail?: string; code?: unknown; errors?: unknown }) {
  if (status === 401 && path !== "auth/session" && path !== "auth/login") void refreshIdentity();
  return new IdentityError(
    status,
    details.detail ?? "Unable to reach the sign-in service. Try again.",
    typeof details.code === "string" ? details.code : undefined,
    fieldErrors(details.errors),
  );
}
/** A private file, with the name the server gives it. */
export async function identityFile(path: string): Promise<{ blob: Blob; name: string }> {
  const res = await fetch("/api/v1/" + path, { credentials: "same-origin", cache: "no-store" });
  if (!res.ok) throw refusal(path, res.status, await res.json().catch(() => ({})));
  const name = /filename\*=UTF-8''([^;]+)/.exec(res.headers.get("Content-Disposition") ?? "")?.[1];
  return { blob: await res.blob(), name: name ? decodeURIComponent(name) : "document" };
}
/** As identityApi, for a large body: `onProgress` hears how much of it was sent, from 0 to 1. */
export function identityUpload<T>(path: string, body: object, onProgress: (sent: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    // fetch() cannot report the progress of a request body.
    const request = new XMLHttpRequest();
    request.open("POST", "/api/v1/" + path);
    request.setRequestHeader("Content-Type", "application/json");
    request.setRequestHeader("X-StudyVerse-Request", "1");
    request.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    request.onerror = () => reject(new Error("The upload was interrupted. Check your connection and try again."));
    request.onload = () => {
      let answer: unknown;
      try {
        answer = JSON.parse(request.responseText);
      } catch {
        answer = {};
      }
      if (request.status >= 200 && request.status < 300) resolve(answer as T);
      else reject(refusal(path, request.status, answer as object));
    };
    request.send(JSON.stringify(body));
  });
}
export async function refreshIdentity(broadcast = false) {
  const version = ++generation;
  let next: IdentityState;
  try {
    next = { status: "authenticated", principal: await identityApi<Principal>("auth/session") };
  } catch (error) {
    next = { status: error instanceof IdentityError && error.status === 401 ? "visitor" : "error", principal: null };
  }
  if (version !== generation) return;
  snapshot = next;
  clearTimeout(expiryTimer);
  if (subscribers.size && next.principal) {
    const remaining = Date.parse(next.principal.expiresAt) - Date.now();
    expiryTimer = setTimeout(() => void refreshIdentity(), Math.max(0, remaining) + 1000);
  }
  subscribers.forEach((listener) => listener());
  if (broadcast) channel?.postMessage("changed");
}
function subscribe(listener: () => void) {
  if (!integratedIdentity) return () => {};
  subscribers.add(listener);
  if (subscribers.size === 1) {
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel("studyverse-identity");
      channel.onmessage = () => void refreshIdentity();
    }
    window.addEventListener("focus", onFocus);
    window.addEventListener("pageshow", onFocus);
    void refreshIdentity();
  }
  return () => {
    subscribers.delete(listener);
    if (!subscribers.size) {
      clearTimeout(expiryTimer);
      channel?.close();
      channel = undefined;
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pageshow", onFocus);
      generation++;
      snapshot = initial;
    }
  };
}
const onFocus = () => {
  void refreshIdentity();
};
export function useIdentity() {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => initial,
  );
}
export async function signOut(all = false) {
  await identityApi(all ? "auth/logout-all" : "auth/logout", "POST", {});
  await refreshIdentity(true);
}
export function returnPath(raw: string | null, admin = false) {
  const fallback = admin ? "/admin" : institutionEdition ? "/institution" : "/dashboard";
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || /[\\\u0000-\u001f]/.test(raw)) return fallback;
  const base = "https://studyverse.invalid";
  try {
    const url = new URL(raw, base);
    // Dot segments are resolved first, so "/..//host" must not become a protocol-relative "//host".
    if (url.origin !== base || url.pathname.startsWith("//")) return fallback;
    if (admin && url.pathname !== "/admin" && !url.pathname.startsWith("/admin/")) return fallback;
    const signIn = ["/login", "/signup", "/forgot-password", "/admin/login", "/admin/invite", "/reset-password", "/verify-email", "/institution/accept"];
    if (signIn.includes(url.pathname)) return fallback;
    // Learner pages do not exist in the institutional edition: never send anyone to a 404.
    if (institutionEdition && isLearnerRoute(url.pathname)) return fallback;
    return url.pathname + url.search;
  } catch {
    return fallback;
  }
}
