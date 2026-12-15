"use client";

import { useEffect, useMemo, useState } from "react";
import { getSubscription, PERMISSION_LABEL } from "./access";
import { ALL_BOOK_PERMISSIONS } from "./bookstore";
import { integratedIdentity, useIdentity } from "./identity-client";
import type { Admin, Learner, Permission } from "./types";
import { useAppState, useNow } from "./store";

/** Current learner/admin session plus derived subscription info */
export function useSession() {
  const state = useAppState();
  const now = useNow();
  const live = useIdentity();
  const principal = live.principal;
  const prototypeLearner = state.learners.find((l) => l.id === state.session.learnerId);
  const prototypeAdmin = state.admins.find((a) => a.id === state.session.adminId);
  const learner: Learner | undefined = integratedIdentity
    ? principal && !principal.administrative && principal.roles.includes("LEARNER")
      ? {
          id: principal.id,
          name: principal.displayName,
          email: principal.email,
          phone: principal.phone ?? "",
          city: principal.city ?? "",
          targetExam: principal.targetExam ?? "jee-main",
          targetYear: principal.targetYear ?? new Date(principal.joinedAt).getFullYear(),
          joinedAt: Date.parse(principal.joinedAt),
        }
      : undefined
    : prototypeLearner;
  const admin: Admin | undefined = integratedIdentity
    ? principal?.administrative
      ? {
          id: principal.id,
          name: principal.displayName,
          email: principal.email,
          role: principal.roles.includes("OWNER") ? "owner" : "staff",
          status: "active",
          invitedAt: Date.parse(principal.joinedAt),
          permissions: (Object.keys(PERMISSION_LABEL) as Permission[]).filter((p) => principal.permissions.includes(p)),
          bookPermissions: ALL_BOOK_PERMISSIONS.filter((p) => principal.permissions.includes(p)),
          grants: principal.permissions,
        }
      : undefined
    : prototypeAdmin;
  const sub = useMemo(() => getSubscription(state, learner?.id, now), [state, learner?.id, now]);
  return {
    state,
    identityStatus: live.status,
    ready: state.ready && (!integratedIdentity || live.status !== "loading"),
    learner,
    admin,
    sub,
    now,
  };
}

export type LoadStatus = "loading" | "error" | "success";

/**
 * Simulates network latency / failure for catalog-style views, driven by the
 * prototype toolbar. Without the toggles enabled it resolves immediately.
 */
export function useSimulatedLoad(key: string): { status: LoadStatus; retry: () => void } {
  const { prefs } = useAppState();
  const [settledKey, setSettledKey] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [recovered, setRecovered] = useState<string | null>(null);
  const token = `${key}#${attempt}`;

  useEffect(() => {
    if (!prefs.simulateLatency && !prefs.simulateError) return;
    const t = setTimeout(() => setSettledKey(token), prefs.simulateLatency ? 1100 : 0);
    return () => clearTimeout(t);
  }, [token, prefs.simulateLatency, prefs.simulateError]);

  const retry = () => {
    setRecovered(`${key}#${attempt + 1}`);
    setAttempt((a) => a + 1);
  };

  if (!prefs.simulateLatency && !prefs.simulateError) return { status: "success", retry };
  if (settledKey !== token) return { status: "loading", retry };
  if (prefs.simulateError && recovered !== token) return { status: "error", retry };
  return { status: "success", retry };
}
