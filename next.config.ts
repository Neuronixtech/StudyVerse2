import type { NextConfig } from "next";

const apiOrigin = process.env.STUDYVERSE_API_ORIGIN;
if (apiOrigin && (!URL.canParse(apiOrigin) || new URL(apiOrigin).origin !== apiOrigin || !/^https?:/.test(apiOrigin))) {
  throw new Error("STUDYVERSE_API_ORIGIN must be an exact trusted HTTP(S) origin");
}
const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_STUDYVERSE_AUTH: apiOrigin ? "enabled" : "prototype" },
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
