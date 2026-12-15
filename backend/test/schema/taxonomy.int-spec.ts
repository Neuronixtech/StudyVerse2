import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  connectAsApp,
  connectAsMigrator,
  expectAccepted,
  expectRefused,
  inRollback,
  scalar,
  waitUntilBlocked,
  type Db,
} from "../support/db.js";
import { createSubject } from "../support/fixtures.js";

// Phase 4 academic taxonomy rules in PostgreSQL. The API checks the same rules first;
// these tests show the database holds them even for a write that skips the API.

const MIGRATIONS = fileURLToPath(new URL("../../../database/prisma/migrations/", import.meta.url));
const migration = (name: string) => readFileSync(`${MIGRATIONS}${name}/migration.sql`, "utf8");
const BASELINE = [
  "20261125070533_init",
  "20261130000000_auth_identity",
  "20261214000000_photon_exam_permissions",
];
const TAXONOMY = "20261215120000_academic_taxonomy";
const tag = () => randomUUID().slice(0, 8).toUpperCase();

// ----- Synthetic fixtures ------------------------------------------------------------

async function category(db: Db) {
  const id = randomUUID();
  const t = tag();
  await db.query(
    "INSERT INTO exam_categories (id, name, slug, updated_at) VALUES ($1, $2, $3, now())",
    [id, "Category " + t, "category-" + t.toLowerCase()],
  );
  return id;
}
async function board(db: Db) {
  const id = randomUUID();
  const t = tag();
  await db.query("INSERT INTO boards (id, code, name, updated_at) VALUES ($1, $2, $3, now())", [
    id,
    "B" + t,
    "Board " + t,
  ]);
  return id;
}
async function level(db: Db) {
  const id = randomUUID();
  const t = tag();
  await db.query(
    "INSERT INTO academic_levels (id, code, name, position, updated_at) VALUES ($1, $2, $3, 0, now())",
    [id, "L" + t, "Level " + t],
  );
  return id;
}
async function programme(db: Db, categoryId: string, boardId?: string, levelId?: string) {
  const id = randomUUID();
  await db.query(
    `INSERT INTO academic_programmes (id, category_id, board_id, level_id, updated_at)
     VALUES ($1, $2, $3, $4, now())`,
    [id, categoryId, boardId ?? null, levelId ?? null],
  );
  return id;
}
async function syllabus(db: Db, programmeId: string, categoryId: string, year = "2026-27") {
  const id = randomUUID();
  await db.query(
    `INSERT INTO syllabi (id, programme_id, category_id, academic_year, name, updated_at)
     VALUES ($1, $2, $3, $4, 'Syllabus', now())`,
    [id, programmeId, categoryId, year],
  );
  return id;
}
async function version(db: Db, syllabusId: string, categoryId: string, edition = 1) {
  const id = randomUUID();
  await db.query(
    `INSERT INTO syllabus_versions (id, syllabus_id, category_id, edition, updated_at)
     VALUES ($1, $2, $3, $4, now())`,
    [id, syllabusId, categoryId, edition],
  );
  return id;
}
async function offering(
  db: Db,
  versionId: string,
  categoryId: string,
  subjectId: string,
  position = 0,
) {
  const id = randomUUID();
  await db.query(
    `INSERT INTO offerings (id, syllabus_version_id, category_id, subject_id, label, position, updated_at)
     VALUES ($1, $2, $3, $4, 'Physics', $5, now())`,
    [id, versionId, categoryId, subjectId, position],
  );
  return id;
}
async function chapter(db: Db, offeringId: string, versionId: string, code = "CH-1", position = 0) {
  const id = randomUUID();
  await db.query(
    `INSERT INTO chapters (id, offering_id, syllabus_version_id, code, name, position, updated_at)
     VALUES ($1, $2, $3, $4, 'Kinematics', $5, now())`,
    [id, offeringId, versionId, code, position],
  );
  return id;
}
async function topic(db: Db, chapterId: string, versionId: string, code = "T1", position = 0) {
  const id = randomUUID();
  await db.query(
    `INSERT INTO topics (id, chapter_id, syllabus_version_id, code, name, position, updated_at)
     VALUES ($1, $2, $3, $4, 'Motion', $5, now())`,
    [id, chapterId, versionId, code, position],
  );
  return id;
}
/** A draft edition with one subject, chapter and topic. */
async function draftTree(db: Db) {
  const categoryId = await category(db);
  const programmeId = await programme(db, categoryId);
  const syllabusId = await syllabus(db, programmeId, categoryId);
  const versionId = await version(db, syllabusId, categoryId);
  const subjectId = await createSubject(db);
  const offeringId = await offering(db, versionId, categoryId, subjectId);
  const chapterId = await chapter(db, offeringId, versionId);
  const topicId = await topic(db, chapterId, versionId);
  return {
    categoryId,
    programmeId,
    syllabusId,
    versionId,
    subjectId,
    offeringId,
    chapterId,
    topicId,
  };
}
const ACTIVATE = `UPDATE syllabus_versions SET state = 'ACTIVE', activated_at = now(), labels = '{}'
  WHERE id = $1`;

/** Runs the baseline migrations in a throwaway schema, then `work`, then drops it. */
async function inScratchSchema(work: (db: Db) => Promise<void>) {
  const db = await connectAsMigrator();
  const schema = "taxonomy_" + tag().toLowerCase();
  try {
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET search_path TO ${schema}`);
    // As in a deployment, Prisma's bookkeeping table exists before the first migration.
    await db.query("CREATE TABLE _prisma_migrations (id varchar(36) PRIMARY KEY)");
    for (const name of BASELINE) await db.query(migration(name));
    await work(db);
  } finally {
    await db.query("ROLLBACK").catch(() => undefined);
    await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => undefined);
    await db.end();
  }
}

describe("academic taxonomy migration", () => {
  it("upgrades a Phase 3B database without changing existing rows", async () => {
    await inScratchSchema(async (db) => {
      // Legacy catalogue rows, created before the taxonomy existed.
      const categories = [randomUUID(), randomUUID()];
      await db.query(
        `INSERT INTO exam_categories (id, name, slug, description, is_active, updated_at)
         VALUES ($1, 'Legacy JEE', 'legacy-jee', 'Engineering', true, now()),
                ($2, 'Legacy archived', 'legacy-archived', NULL, false, now())`,
        categories,
      );
      await db.query(
        `INSERT INTO subjects (id, name, slug, updated_at)
         VALUES (gen_random_uuid(), 'Physics', 'physics', now()),
                (gen_random_uuid(), 'Chemistry', 'chemistry', now())`,
      );
      const snapshot = async () => ({
        categories: (
          await db.query("SELECT to_jsonb(c) - 'edit' AS row FROM exam_categories c ORDER BY id")
        ).rows,
        subjects: (await db.query("SELECT to_jsonb(s) - 'edit' AS row FROM subjects s ORDER BY id"))
          .rows,
        permissions: (await db.query("SELECT key, description FROM permissions ORDER BY key")).rows,
      });
      const before = await snapshot();

      await db.query(migration(TAXONOMY));

      expect(await snapshot()).toEqual(before);
      expect(await scalar(db, "SELECT count(*)::int FROM exam_categories WHERE edit <> 0")).toBe(0);
      expect(await scalar(db, "SELECT count(*)::int FROM subjects WHERE edit <> 0")).toBe(0);
      for (const table of [
        "boards",
        "academic_levels",
        "academic_programmes",
        "syllabi",
        "syllabus_versions",
        "offerings",
        "chapters",
        "topics",
      ])
        expect(await scalar(db, `SELECT count(*)::int FROM ${table}`), table).toBe(0);
    });
  });

  it("rolls back entirely when it fails, and succeeds when rerun after the cause is fixed", async () => {
    await inScratchSchema(async (db) => {
      // A pre-existing object with a taxonomy table's name makes the migration fail.
      await db.query("CREATE TABLE academic_levels (id int)");
      await expect(db.query(migration(TAXONOMY))).rejects.toThrow(/already exists/);
      await db.query("ROLLBACK");
      // Nothing from the failed run remains: not even its first statements.
      expect(
        await scalar(
          db,
          `SELECT count(*)::int FROM information_schema.columns
           WHERE table_schema = current_schema() AND table_name = 'exam_categories' AND column_name = 'edit'`,
        ),
      ).toBe(0);
      expect(await scalar(db, "SELECT to_regclass('boards') IS NULL")).toBe(true);

      await db.query("DROP TABLE academic_levels");
      await db.query(migration(TAXONOMY));
      expect(await scalar(db, "SELECT to_regclass('syllabus_versions') IS NOT NULL")).toBe(true);
    });
  });
});

describe("academic taxonomy rules", () => {
  it("allows one programme per category, board and level combination, including absent ones", async () => {
    await inRollback(async (db) => {
      const c = await category(db);
      const b = await board(db);
      const l = await level(db);
      for (const [boardId, levelId] of [
        [b, l],
        [b, undefined],
        [undefined, l],
        [undefined, undefined],
      ] as const) {
        await programme(db, c, boardId, levelId);
        await expectRefused(
          db,
          `INSERT INTO academic_programmes (id, category_id, board_id, level_id, updated_at)
           VALUES (gen_random_uuid(), $1, $2, $3, now())`,
          /academic_programmes_unique_/,
          [c, boardId ?? null, levelId ?? null],
        );
      }
      // The same board and level are fine for another category.
      await programme(db, await category(db), b, l);
    });
  });

  it("refuses placements that cross categories, editions or parents", async () => {
    await inRollback(async (db) => {
      const tree = await draftTree(db);
      const other = await category(db);
      // A syllabus must carry its programme's category.
      await expectRefused(
        db,
        `INSERT INTO syllabi (id, programme_id, category_id, academic_year, name, updated_at)
         VALUES (gen_random_uuid(), $1, $2, '2027', 'Wrong', now())`,
        /syllabi_programme_id_category_id_fkey/,
        [tree.programmeId, other],
      );
      // An offering must carry its edition's category.
      await expectRefused(
        db,
        `INSERT INTO offerings (id, syllabus_version_id, category_id, subject_id, label, position, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, 'X', 5, now())`,
        /offerings_syllabus_version_id_category_id_fkey/,
        [tree.versionId, other, await createSubject(db, "Biology")],
      );
      // A chapter and topic must belong to the same edition as their parent.
      const elsewhere = await version(
        db,
        await syllabus(db, tree.programmeId, tree.categoryId, "2027-28"),
        tree.categoryId,
      );
      await expectRefused(
        db,
        `INSERT INTO chapters (id, offering_id, syllabus_version_id, code, name, position, updated_at)
         VALUES (gen_random_uuid(), $1, $2, 'X', 'X', 9, now())`,
        /chapters_offering_id_syllabus_version_id_fkey/,
        [tree.offeringId, elsewhere],
      );
      await expectRefused(
        db,
        `INSERT INTO topics (id, chapter_id, syllabus_version_id, code, name, position, updated_at)
         VALUES (gen_random_uuid(), $1, $2, 'X', 'X', 9, now())`,
        /topics_chapter_id_syllabus_version_id_fkey/,
        [tree.chapterId, elsewhere],
      );
    });
  });

  it("rejects duplicates and malformed values", async () => {
    await inRollback(async (db) => {
      const tree = await draftTree(db);
      await expectRefused(
        db,
        "INSERT INTO boards (id, code, name, updated_at) VALUES (gen_random_uuid(), 'cbse', 'x', now())",
        /boards_values_check/,
      );
      await expectRefused(
        db,
        "INSERT INTO syllabi (id, programme_id, category_id, academic_year, name, updated_at) VALUES (gen_random_uuid(), $1, $2, '26-27', 'x', now())",
        /syllabi_values_check/,
        [tree.programmeId, tree.categoryId],
      );
      await expectRefused(
        db,
        "INSERT INTO syllabi (id, programme_id, category_id, academic_year, name, updated_at) VALUES (gen_random_uuid(), $1, $2, '2026-27', 'x', now())",
        /syllabi_programme_id_academic_year_key/,
        [tree.programmeId, tree.categoryId],
      );
      await expectRefused(
        db,
        "INSERT INTO syllabus_versions (id, syllabus_id, category_id, edition, updated_at) VALUES (gen_random_uuid(), $1, $2, 0, now())",
        /syllabus_versions_values_check/,
        [tree.syllabusId, tree.categoryId],
      );
      await expectRefused(
        db,
        "INSERT INTO chapters (id, offering_id, syllabus_version_id, code, name, position, updated_at) VALUES (gen_random_uuid(), $1, $2, 'CH-1', 'Again', 1, now())",
        /chapters_offering_id_code_key/,
        [tree.offeringId, tree.versionId],
      );
      await expectRefused(
        db,
        "INSERT INTO topics (id, chapter_id, syllabus_version_id, code, name, position, updated_at) VALUES (gen_random_uuid(), $1, $2, 'T2', 'Same slot', 0, now())",
        /topics_chapter_id_position_key/,
        [tree.chapterId, tree.versionId],
      );
      await expectRefused(
        db,
        "INSERT INTO offerings (id, syllabus_version_id, category_id, subject_id, label, position, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 'Again', 3, now())",
        /offerings_syllabus_version_id_subject_id_key/,
        [tree.versionId, tree.categoryId, tree.subjectId],
      );
    });
  });

  it("enforces the edition lifecycle and seals content once a version leaves draft", async () => {
    await inRollback(async (db) => {
      const tree = await draftTree(db);
      // Activation needs a subject, and the state columns must agree.
      const empty = await version(
        db,
        await syllabus(db, tree.programmeId, tree.categoryId, "2030"),
        tree.categoryId,
      );
      await expectRefused(db, ACTIVATE, /needs at least one subject/, [empty]);
      await expectRefused(
        db,
        "UPDATE syllabus_versions SET state = 'ACTIVE' WHERE id = $1",
        /syllabus_versions_state_check/,
        [tree.versionId],
      );
      await expectAccepted(db, ACTIVATE, [tree.versionId]);

      // Sealed: no content can be added, changed or removed.
      await expectRefused(db, "DELETE FROM topics WHERE id = $1", /the version is ACTIVE/, [
        tree.topicId,
      ]);
      await expectRefused(
        db,
        "UPDATE chapters SET name = 'Renamed' WHERE id = $1",
        /the version is ACTIVE/,
        [tree.chapterId],
      );
      await expectRefused(
        db,
        "INSERT INTO topics (id, chapter_id, syllabus_version_id, code, name, position, updated_at) VALUES (gen_random_uuid(), $1, $2, 'T9', 'Late', 9, now())",
        /the version is ACTIVE/,
        [tree.chapterId, tree.versionId],
      );
      await expectRefused(
        db,
        "UPDATE offerings SET label = 'x' WHERE id = $1",
        /the version is ACTIVE/,
        [tree.offeringId],
      );
      // Published labels are frozen and the lifecycle never goes back.
      await expectRefused(
        db,
        `UPDATE syllabus_versions SET labels = '{"x":1}' WHERE id = $1`,
        /frozen once active/,
        [tree.versionId],
      );
      await expectRefused(
        db,
        "UPDATE syllabus_versions SET state = 'DRAFT' WHERE id = $1",
        /ACTIVE -> DRAFT is not allowed/,
        [tree.versionId],
      );
      // Only one draft and one active edition per syllabus.
      const draft = await version(db, tree.syllabusId, tree.categoryId, 2);
      await expectRefused(
        db,
        "INSERT INTO syllabus_versions (id, syllabus_id, category_id, edition, updated_at) VALUES (gen_random_uuid(), $1, $2, 3, now())",
        /syllabus_versions_one_draft_per_syllabus/,
        [tree.syllabusId, tree.categoryId],
      );
      await offering(db, draft, tree.categoryId, tree.subjectId);
      await expectRefused(db, ACTIVATE, /syllabus_versions_one_active_per_syllabus/, [draft]);

      // Retired editions never change again, except bookkeeping.
      await expectAccepted(
        db,
        "UPDATE syllabus_versions SET state = 'RETIRED', retired_at = now() WHERE id = $1",
        [tree.versionId],
      );
      await expectRefused(
        db,
        "UPDATE syllabus_versions SET retired_at = now() + interval '1 day' WHERE id = $1",
        /is retired and cannot change/,
        [tree.versionId],
      );
      await expectAccepted(db, "UPDATE syllabus_versions SET edit = edit + 1 WHERE id = $1", [
        tree.versionId,
      ]);
      // A retired edition is still history: it cannot be deleted, even by the owner role.
    });
    await inRollback(async (db) => {
      const tree = await draftTree(db);
      await expectRefused(db, "DELETE FROM syllabus_versions WHERE id = $1", /cannot be deleted/, [
        tree.versionId,
      ]);
    }, true);
  });

  it("keeps identities stable and refuses deletion of referenced or historical rows", async () => {
    await inRollback(async (db) => {
      const tree = await draftTree(db);
      const b = await board(db);
      await expectRefused(
        db,
        "UPDATE boards SET code = 'CHANGED' WHERE id = $1",
        /code cannot change/,
        [b],
      );
      await expectAccepted(
        db,
        "UPDATE boards SET name = 'Renamed', edit = edit + 1 WHERE id = $1",
        [b],
      );
      await expectRefused(
        db,
        "UPDATE offerings SET subject_id = $2 WHERE id = $1",
        /subject_id cannot change/,
        [tree.offeringId, await createSubject(db, "Maths")],
      );
      const sibling = await offering(
        db,
        tree.versionId,
        tree.categoryId,
        await createSubject(db, "Botany"),
        1,
      );
      await expectRefused(
        db,
        "UPDATE chapters SET offering_id = $2 WHERE id = $1",
        /offering_id cannot change/,
        [tree.chapterId, sibling],
      );
      await expectRefused(
        db,
        "UPDATE syllabi SET academic_year = '2031' WHERE id = $1",
        /academic_year cannot change/,
        [tree.syllabusId],
      );
      // The API role cannot delete catalogue identities or editions at all.
      await expectRefused(db, "DELETE FROM boards WHERE id = $1", /permission denied/, [b]);
      await expectRefused(db, "DELETE FROM syllabi WHERE id = $1", /permission denied/, [
        tree.syllabusId,
      ]);
      // Draft content is deletable, children first (foreign keys never cascade).
      await expectRefused(
        db,
        "DELETE FROM chapters WHERE id = $1",
        /topics_chapter_id_syllabus_version_id_fkey/,
        [tree.chapterId],
      );
    });
    await inRollback(async (db) => {
      const tree = await draftTree(db);
      await expectRefused(db, "DELETE FROM subjects WHERE id = $1", /offerings_subject_id_fkey/, [
        tree.subjectId,
      ]);
      await expectRefused(db, "TRUNCATE topics", /truncate/i);
    }, true);
  });

  it("makes content wait for a concurrent activation, then refuses it", async () => {
    // Committed fixtures (two sessions need to see them). Names are unique.
    const setup = await connectAsApp();
    const tree = await draftTree(setup);
    await setup.end();

    const activator = await connectAsApp();
    const writer = await connectAsApp();
    try {
      await activator.query("BEGIN");
      await activator.query("SELECT id FROM syllabus_versions WHERE id = $1 FOR UPDATE", [
        tree.versionId,
      ]);
      await activator.query(ACTIVATE, [tree.versionId]);

      await writer.query("BEGIN");
      const writerPid = await scalar<number>(writer, "SELECT pg_backend_pid()");
      const insert = writer
        .query(
          "INSERT INTO topics (id, chapter_id, syllabus_version_id, code, name, position, updated_at) VALUES (gen_random_uuid(), $1, $2, 'T2', 'Racing', 1, now())",
          [tree.chapterId, tree.versionId],
        )
        .then(
          () => null,
          (error: unknown) => error,
        );
      await waitUntilBlocked(activator, writerPid);
      await activator.query("COMMIT");
      const error = await insert;
      expect(error).toBeInstanceOf(Error);
      expect(error instanceof Error ? error.message : "").toMatch(/the version is ACTIVE/);
      await writer.query("ROLLBACK");
      expect(
        await scalar(activator, "SELECT count(*)::int FROM topics WHERE chapter_id = $1", [
          tree.chapterId,
        ]),
      ).toBe(1);
    } finally {
      await activator.query("ROLLBACK").catch(() => undefined);
      await writer.query("ROLLBACK").catch(() => undefined);
      await activator.end();
      await writer.end();
    }
  });

  it("serializes two concurrent drafts of the same syllabus: one wins", async () => {
    const setup = await connectAsApp();
    const tree = await draftTree(setup);
    await setup.query(ACTIVATE, [tree.versionId]);
    await setup.end();

    const a = await connectAsApp();
    const b = await connectAsApp();
    const insert =
      "INSERT INTO syllabus_versions (id, syllabus_id, category_id, edition, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, now())";
    try {
      await a.query("BEGIN");
      await b.query("BEGIN");
      await a.query(insert, [tree.syllabusId, tree.categoryId, 2]);
      const bPid = await scalar<number>(b, "SELECT pg_backend_pid()");
      const second = b.query(insert, [tree.syllabusId, tree.categoryId, 3]).then(
        () => null,
        (error: unknown) => error,
      );
      await waitUntilBlocked(a, bPid);
      await a.query("COMMIT");
      const error = await second;
      expect(error instanceof Error ? error.message : "").toMatch(
        /syllabus_versions_one_draft_per_syllabus/,
      );
    } finally {
      await a.query("ROLLBACK").catch(() => undefined);
      await b.query("ROLLBACK").catch(() => undefined);
      await a.end();
      await b.end();
    }
  });
});
