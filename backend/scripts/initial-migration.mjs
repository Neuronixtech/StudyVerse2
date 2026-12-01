// Milestone 1 is frozen. Subsequent schema changes live in incremental migrations.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const file = new URL(
  "../../database/prisma/migrations/20261125070533_init/migration.sql",
  import.meta.url,
);
const expected = "9a1419ebce1d2cd3ff754a58acd295e0cc2aff4f712f0e3f6b41dd56431d0f1b";
if (createHash("sha256").update(readFileSync(file)).digest("hex") !== expected) {
  throw new Error("The frozen Milestone 1 migration has changed.");
}
console.log("The initial migration matches the approved Milestone 1 checksum.");
