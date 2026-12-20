import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const PRISMA_DIR = fileURLToPath(new URL("../../../database/prisma/", import.meta.url));
const INIT = "20261125070533_init";
const read = (path: string) => readFileSync(`${PRISMA_DIR}${path}`, "utf8");

// The behaviour of the migration is tested against PostgreSQL in test/schema; this
// checks its committed shape without a database.
describe("committed migrations", () => {
  it("has the initial migration and the provider lock", () => {
    const entries = readdirSync(`${PRISMA_DIR}migrations`).toSorted();
    expect(entries).toContain(INIT);
    expect(read("migrations/migration_lock.toml")).toContain('provider = "postgresql"');
  });

  it("runs the initial migration in one transaction", () => {
    const sql = read(`migrations/${INIT}/migration.sql`);
    const statements = sql
      .split("\n")
      .filter((line) => line.trim() !== "" && !line.startsWith("--"));
    expect(statements[0]).toBe("BEGIN;");
    expect(statements.at(-1)).toBe("COMMIT;");
    expect(sql.match(/^(BEGIN|COMMIT);$/gm)).toEqual(["BEGIN;", "COMMIT;"]);
  });

  it("runs the academic taxonomy migration in one transaction, adding rules only", () => {
    const sql = read("migrations/20261215120000_academic_taxonomy/migration.sql");
    const statements = sql
      .split("\n")
      .filter((line) => line.trim() !== "" && !line.startsWith("--"));
    expect(statements[0]).toBe("BEGIN;");
    expect(statements.at(-1)).toBe("COMMIT;");
    expect(sql.match(/^(BEGIN|COMMIT);$/gm)).toEqual(["BEGIN;", "COMMIT;"]);
    // Additive: nothing is dropped, renamed or rewritten, and no data is changed.
    expect(sql).not.toMatch(/\b(DROP|RENAME|TRUNCATE\s+(TABLE\s+)?")|\b(DELETE FROM|UPDATE ")/i);
    expect(sql).not.toMatch(/\bINSERT INTO\b/i);
  });

  it("runs the institution access migration in one transaction, adding only the role row", () => {
    const sql = read("migrations/20261219000000_institution_access/migration.sql");
    const statements = sql
      .split("\n")
      .filter((line) => line.trim() !== "" && !line.startsWith("--"));
    expect(statements[0]).toBe("BEGIN;");
    expect(statements.at(-1)).toBe("COMMIT;");
    expect(sql.match(/^(BEGIN|COMMIT);$/gm)).toEqual(["BEGIN;", "COMMIT;"]);
    // Additive: nothing is dropped, renamed or rewritten, and existing rows are untouched.
    expect(sql).not.toMatch(/\b(DROP|RENAME|TRUNCATE\s+(TABLE\s+)?")|\b(DELETE FROM|UPDATE ")/i);
    expect(sql).not.toMatch(/\bALTER TABLE "(?!institution)/);
    // The only data written is the new role, and an existing role of that key is kept.
    expect(sql.match(/\bINSERT INTO\b/gi)).toHaveLength(1);
    expect(sql).toMatch(
      /INSERT INTO roles[\s\S]*'INSTITUTION'[\s\S]*ON CONFLICT \(key\) DO NOTHING;/,
    );
  });

  it("runs the question bank migration in one transaction, relaxing only the legacy prompt columns", () => {
    const sql = read("migrations/20261220000000_question_bank/migration.sql");
    const statements = sql
      .split("\n")
      .filter((line) => line.trim() !== "" && !line.startsWith("--"));
    expect(statements[0]).toBe("BEGIN;");
    expect(statements.at(-1)).toBe("COMMIT;");
    expect(sql.match(/^(BEGIN|COMMIT);$/gm)).toEqual(["BEGIN;", "COMMIT;"]);
    // Additive: no data is written, nothing is renamed, and the only DROP relaxes the
    // two legacy NOT NULL columns that Photon questions keep in their revisions.
    expect(sql).not.toMatch(
      /\b(RENAME|TRUNCATE\s+(TABLE\s+)?")|\b(DELETE FROM|UPDATE "|INSERT INTO)\b/i,
    );
    expect(sql.match(/^.*\bDROP\b.*$/gm)).toEqual([
      'ALTER COLUMN "type" DROP NOT NULL,',
      'ALTER COLUMN "prompt" DROP NOT NULL;',
    ]);
    // Existing tables: only question_bank_items is altered, and only by adding to it.
    const altered = [...sql.matchAll(/^ALTER TABLE "([a-z_]+)"/gm)].map((m) => m[1]);
    const created = new Set([...sql.matchAll(/^CREATE TABLE "([a-z_]+)"/gm)].map((m) => m[1]));
    expect(
      altered.filter((table) => !created.has(table)).every((t) => t === "question_bank_items"),
    ).toBe(true);
  });

  it("contains prisma/extra-constraints.sql verbatim as its second part", () => {
    const sql = read(`migrations/${INIT}/migration.sql`);
    const marker = "-- Part 2: prisma/extra-constraints.sql (verbatim)\n";
    const start = sql.indexOf(marker);
    expect(start).toBeGreaterThan(0);
    const afterBanner = sql.indexOf("\n\n", start + marker.length) + 2;
    const custom = sql.slice(afterBanner, sql.lastIndexOf("\nCOMMIT;"));
    expect(custom).toBe(read("extra-constraints.sql").trimEnd() + "\n");
  });
});
