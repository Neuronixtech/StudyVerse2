import { fileURLToPath } from "node:url";
import React from "react";
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    settings: {
      next: { rootDir: fileURLToPath(new URL(".", import.meta.url)) },
      react: { version: React.version },
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Generated test output
    "playwright-report/**",
    "test-results/**",
    "blob-report/**",
    "reports/**",
  ]),
]);

export default eslintConfig;
