import type { NextConfig } from "next";

const apiOrigin = process.env.STUDYVERSE_API_ORIGIN;
if (apiOrigin && (!URL.canParse(apiOrigin) || new URL(apiOrigin).origin !== apiOrigin || !/^https?:/.test(apiOrigin))) {
  throw new Error("STUDYVERSE_API_ORIGIN must be an exact trusted HTTP(S) origin");
}
// A gateway serves /api/v1 on the frontend origin. Direct development may use
// the trusted rewrite. Only the explicitly selected prototype uses mock identity.
const mode = process.env.STUDYVERSE_AUTH_MODE ?? (apiOrigin ? "proxy" : "gateway");
if (!["gateway", "proxy", "prototype"].includes(mode) || (mode === "proxy") !== Boolean(apiOrigin)) {
  throw new Error("Choose gateway or prototype without an API origin, or proxy with STUDYVERSE_API_ORIGIN");
}
// The institutional edition (Photon Exam) hides learner-facing features; the prototype
// keeps the learner edition unless one is chosen explicitly.
const edition = process.env.STUDYVERSE_EDITION ?? (mode === "prototype" ? "learner" : "institution");
if (!["institution", "learner"].includes(edition)) {
  throw new Error("STUDYVERSE_EDITION must be institution or learner");
}
const nextConfig: NextConfig = {
  ...(process.env.NEXT_STANDALONE === "1" ? { output: "standalone" } : {}),
  env: {
    NEXT_PUBLIC_STUDYVERSE_AUTH: mode === "prototype" ? "prototype" : "enabled",
    NEXT_PUBLIC_STUDYVERSE_EDITION: edition,
  },
  async rewrites() {
    return apiOrigin ? [{ source: "/api/v1/:path*", destination: apiOrigin + "/api/v1/:path*" }] : [];
  },
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
