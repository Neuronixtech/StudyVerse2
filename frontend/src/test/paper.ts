import type { Saved } from "@/features/papers/paper-model";

/** What the server adds to every paper that is still a draft. */
export const AS_DRAFT = {
  status: "DRAFT",
  finalizedAt: null,
  archivedAt: null,
  maximum: null,
  digest: "d".repeat(64),
  footer: "Powered by Photon Educare",
  sets: [],
} as const satisfies Partial<Saved>;
