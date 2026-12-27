import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unprintable } from "../../src/papers/paper-language.js";
import { UNPRINTABLE } from "../../src/papers/printable.js";
import { runPrisma } from "../setup/global-setup.js";
import { TEST_DATABASE_MIGRATION_URL } from "../setup/integration-env.js";
import { connectAsMigrator, scalar, type Db } from "../support/db.js";

// global-setup.ts emptied the test database and ran `prisma migrate deploy`.
const EXTRA_SQL = readFileSync(
  fileURLToPath(new URL("../../../database/prisma/extra-constraints.sql", import.meta.url)),
  "utf8",
);
// Phase 4 adds its own reviewed rules in a later migration; the frozen file stays as it is.
const TAXONOMY_SQL = readFileSync(
  fileURLToPath(
    new URL(
      "../../../database/prisma/migrations/20261215120000_academic_taxonomy/migration.sql",
      import.meta.url,
    ),
  ),
  "utf8",
);
// Phase 4.1 institutional access adds its rules the same way.
const INSTITUTION_SQL = readFileSync(
  fileURLToPath(
    new URL(
      "../../../database/prisma/migrations/20261219000000_institution_access/migration.sql",
      import.meta.url,
    ),
  ),
  "utf8",
);
// Phase 5 question bank rules, likewise.
const QUESTION_BANK_SQL = readFileSync(
  fileURLToPath(
    new URL(
      "../../../database/prisma/migrations/20261220000000_question_bank/migration.sql",
      import.meta.url,
    ),
  ),
  "utf8",
);
const PAPER_SQL = readFileSync(
  new URL(
    "../../../database/prisma/migrations/20261221000000_paper_builder/migration.sql",
    import.meta.url,
  ),
  "utf8",
);
// Phase 6B random selection, likewise.
const GENERATION_SQL = readFileSync(
  new URL(
    "../../../database/prisma/migrations/20261224000000_paper_generation/migration.sql",
    import.meta.url,
  ),
  "utf8",
);
// Phase 6C examination blueprints, likewise.
const BLUEPRINT_SQL = readFileSync(
  new URL(
    "../../../database/prisma/migrations/20261225000000_exam_blueprints/migration.sql",
    import.meta.url,
  ),
  "utf8",
);
// Phase 6D paper lifecycle, likewise.
const LIFECYCLE_SQL = readFileSync(
  new URL(
    "../../../database/prisma/migrations/20261226000000_paper_lifecycle/migration.sql",
    import.meta.url,
  ),
  "utf8",
);
// Phase 6E sets of a paper and the choice of used questions, likewise.
const SETS_SQL = readFileSync(
  new URL(
    "../../../database/prisma/migrations/20261227000000_paper_sets_and_history/migration.sql",
    import.meta.url,
  ),
  "utf8",
);
// Institution branding, likewise.
const BRANDING_SQL = readFileSync(
  new URL(
    "../../../database/prisma/migrations/20261228000000_institution_branding/migration.sql",
    import.meta.url,
  ),
  "utf8",
);
// Phase 7A documents of papers, likewise.
const DOCUMENTS_SQL = readFileSync(
  new URL(
    "../../../database/prisma/migrations/20261229000000_paper_documents/migration.sql",
    import.meta.url,
  ),
  "utf8",
);
// Which published questions papers can be printed with, likewise.
const PRINTABLE_SQL = readFileSync(
  new URL(
    "../../../database/prisma/migrations/20261230000000_printable_questions/migration.sql",
    import.meta.url,
  ),
  "utf8",
);
// Formulas that write a character by its number are not printable either.
const FORMULA_SQL = readFileSync(
  new URL(
    "../../../database/prisma/migrations/20261231000000_formula_characters/migration.sql",
    import.meta.url,
  ),
  "utf8",
);
const namesIn = (
  pattern: RegExp,
  sql = [
    EXTRA_SQL,
    TAXONOMY_SQL,
    INSTITUTION_SQL,
    QUESTION_BANK_SQL,
    PAPER_SQL,
    GENERATION_SQL,
    BLUEPRINT_SQL,
    LIFECYCLE_SQL,
    SETS_SQL,
    BRANDING_SQL,
    DOCUMENTS_SQL,
    PRINTABLE_SQL,
    FORMULA_SQL,
  ].join("\n"),
) => [...sql.matchAll(pattern)].map((m) => m[1]).toSorted();

describe("initial migration on PostgreSQL", () => {
  let db: Db;

  beforeAll(async () => {
    db = await connectAsMigrator();
  });

  afterAll(async () => {
    await db.end();
  });

  it("runs on PostgreSQL 18", async () => {
    const version = await scalar<number>(db, "SELECT current_setting('server_version_num')::int");
    expect(Math.floor(version / 10_000)).toBe(18);
  });

  it("applied exactly the committed migration, completely", async () => {
    const { rows } = await db.query<{
      migration_name: string;
      finished: boolean;
      rolled_back: boolean;
    }>(
      `SELECT migration_name, finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS rolled_back
       FROM _prisma_migrations ORDER BY started_at`,
    );
    expect(rows).toEqual([
      { migration_name: "20261125070533_init", finished: true, rolled_back: false },
      { migration_name: "20261130000000_auth_identity", finished: true, rolled_back: false },
      {
        migration_name: "20261214000000_photon_exam_permissions",
        finished: true,
        rolled_back: false,
      },
      { migration_name: "20261215120000_academic_taxonomy", finished: true, rolled_back: false },
      { migration_name: "20261219000000_institution_access", finished: true, rolled_back: false },
      { migration_name: "20261220000000_question_bank", finished: true, rolled_back: false },
      { migration_name: "20261221000000_paper_builder", finished: true, rolled_back: false },
      { migration_name: "20261224000000_paper_generation", finished: true, rolled_back: false },
      { migration_name: "20261225000000_exam_blueprints", finished: true, rolled_back: false },
      { migration_name: "20261226000000_paper_lifecycle", finished: true, rolled_back: false },
      {
        migration_name: "20261227000000_paper_sets_and_history",
        finished: true,
        rolled_back: false,
      },
      { migration_name: "20261228000000_institution_branding", finished: true, rolled_back: false },
      { migration_name: "20261229000000_paper_documents", finished: true, rolled_back: false },
      { migration_name: "20261230000000_printable_questions", finished: true, rolled_back: false },
      { migration_name: "20261231000000_formula_characters", finished: true, rolled_back: false },
    ]);
  });

  it("rolls back a failed paper upgrade and retries against the existing question bank", async () => {
    // A fresh namespace resolves its Phase 5 dependencies from public.
    await db.query("CREATE SCHEMA paper_upgrade_fixture");
    try {
      await db.query("SET search_path TO paper_upgrade_fixture, public");
      await db.query("CREATE TABLE paper_sections (probe integer)");
      await expect(db.query(PAPER_SQL)).rejects.toThrow(/already exists/);
      await db.query("ROLLBACK");
      expect(
        await scalar(db, "SELECT to_regclass('paper_upgrade_fixture.exam_papers')::text"),
      ).toBeNull();
      await db.query("DROP TABLE paper_upgrade_fixture.paper_sections");
      await db.query(PAPER_SQL);
      expect(await scalar(db, "SELECT count(*)::int FROM paper_upgrade_fixture.exam_papers")).toBe(
        0,
      );
    } finally {
      await db.query("ROLLBACK");
      await db.query("RESET search_path");
      await db.query("DROP SCHEMA paper_upgrade_fixture CASCADE");
    }
  });

  it("adds blueprints to a database with saved papers, or changes nothing at all", async () => {
    // The Phase 6B tables in a fresh namespace, with a paper saved before the upgrade.
    await db.query("CREATE SCHEMA blueprint_upgrade_fixture");
    try {
      await db.query("SET search_path TO blueprint_upgrade_fixture, public");
      await db.query(PAPER_SQL);
      await db.query("ALTER TABLE exam_papers DROP CONSTRAINT exam_papers_institution_id_fkey");
      await db.query(
        "ALTER TABLE exam_papers DROP CONSTRAINT exam_papers_version_id_category_id_fkey",
      );
      await db.query(`INSERT INTO exam_papers (id, institution_id, category_id, version_id, title, method, updated_at)
        SELECT gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'Before', m, now()
          FROM unnest(ARRAY['MANUAL', 'RANDOM', 'MIXED']) AS m`);
      // A name already taken fails the last table, after exam_papers was altered.
      await db.query("CREATE TABLE blueprint_sections (probe integer)");
      await expect(db.query(BLUEPRINT_SQL)).rejects.toThrow(/already exists/);
      await db.query("ROLLBACK");
      const added = `SELECT count(*)::int FROM information_schema.columns
        WHERE table_schema = 'blueprint_upgrade_fixture' AND column_name IN ('changes', 'blueprint_version_id')`;
      expect(await scalar(db, added)).toBe(0);
      expect(
        await scalar(db, "SELECT to_regclass('blueprint_upgrade_fixture.exam_blueprints')::text"),
      ).toBeNull();
      await db.query("DROP TABLE blueprint_upgrade_fixture.blueprint_sections");
      await db.query(BLUEPRINT_SQL);
      const { rows } = await db.query(
        "SELECT method, blueprint_version_id, changes FROM blueprint_upgrade_fixture.exam_papers ORDER BY method",
      );
      expect(rows).toEqual(
        ["MANUAL", "MIXED", "RANDOM"].map((method) => ({
          method,
          blueprint_version_id: null,
          changes: [],
        })),
      );
    } finally {
      await db.query("ROLLBACK");
      await db.query("RESET search_path");
      await db.query("DROP SCHEMA blueprint_upgrade_fixture CASCADE");
    }
  });

  it("keeps saved papers as editable drafts when it adds the lifecycle, or changes nothing", async () => {
    // The Phase 6C tables in a fresh namespace, with papers saved before the upgrade.
    await db.query("CREATE SCHEMA lifecycle_upgrade_fixture");
    try {
      await db.query("SET search_path TO lifecycle_upgrade_fixture, public");
      await db.query(PAPER_SQL);
      await db.query("ALTER TABLE exam_papers DROP CONSTRAINT exam_papers_institution_id_fkey");
      await db.query(
        "ALTER TABLE exam_papers DROP CONSTRAINT exam_papers_version_id_category_id_fkey",
      );
      await db.query(BLUEPRINT_SQL);
      await db.query(`INSERT INTO exam_papers (id, institution_id, category_id, version_id, title, method, updated_at)
        SELECT gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'Before', m, now()
          FROM unnest(ARRAY['MANUAL', 'RANDOM', 'EXPERT']) AS m`);
      const before = (await db.query("SELECT * FROM exam_papers ORDER BY id")).rows;
      // A name already taken fails the last table, after exam_papers was altered.
      await db.query("CREATE TABLE question_usages (probe integer)");
      await expect(db.query(LIFECYCLE_SQL)).rejects.toThrow(/already exists/);
      await db.query("ROLLBACK");
      expect((await db.query("SELECT * FROM exam_papers ORDER BY id")).rows).toEqual(before);
      expect(
        await scalar(db, "SELECT to_regclass('lifecycle_upgrade_fixture.paper_snapshots')::text"),
      ).toBeNull();
      await db.query("DROP TABLE lifecycle_upgrade_fixture.question_usages");
      await db.query(LIFECYCLE_SQL);
      expect((await db.query("SELECT * FROM exam_papers ORDER BY id")).rows).toEqual(
        before.map((paper: object) => ({
          ...paper,
          status: "DRAFT",
          finalized_at: null,
          finalized_by_id: null,
          archived_at: null,
        })),
      );
      // They can still be edited, and nothing claims that their questions were used.
      const edited = await db.query("UPDATE exam_papers SET title = 'After', edit = edit + 1");
      expect(edited.rowCount).toBe(3);
      const history = "SELECT count(*)::int FROM lifecycle_upgrade_fixture.question_usages";
      expect(await scalar(db, history)).toBe(0);
    } finally {
      await db.query("ROLLBACK");
      await db.query("RESET search_path");
      await db.query("DROP SCHEMA lifecycle_upgrade_fixture CASCADE");
    }
  });

  it("keeps every saved and finalized paper when it adds sets and history, or changes nothing", async () => {
    // The Phase 6D tables in a fresh namespace, with a draft and a finalized paper.
    await db.query("CREATE SCHEMA sets_upgrade_fixture");
    const papers = "SELECT * FROM exam_papers ORDER BY title";
    const frozen = "SELECT * FROM paper_snapshots";
    try {
      await db.query("SET search_path TO sets_upgrade_fixture, public");
      await db.query(PAPER_SQL);
      await db.query(BLUEPRINT_SQL);
      await db.query(LIFECYCLE_SQL);
      await db.query("CREATE TABLE syllabi (id uuid, academic_year varchar(64))");
      await db.query("INSERT INTO syllabi VALUES (gen_random_uuid(), '2026-27')");
      for (const key of [
        "institution_id_fkey",
        "version_id_category_id_fkey",
        "finalized_by_id_fkey",
      ])
        await db.query(`ALTER TABLE exam_papers DROP CONSTRAINT exam_papers_${key}`);
      await db.query(`INSERT INTO exam_papers (id, institution_id, category_id, version_id, title, method, presented, updated_at)
        SELECT gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), t, 'MANUAL', 1, now()
          FROM unnest(ARRAY['Draft', 'Final']) AS t`);
      // The deferred check needs a whole paper, which this namespace cannot hold.
      await db.query("ALTER TABLE exam_papers DISABLE TRIGGER exam_papers_finalized");
      await db.query(`UPDATE exam_papers SET status = 'FINAL', finalized_at = now(),
        finalized_by_id = gen_random_uuid() WHERE title = 'Final'`);
      await db.query("ALTER TABLE exam_papers ENABLE TRIGGER exam_papers_finalized");
      await db.query(`INSERT INTO paper_snapshots (paper_id, digest, content)
        SELECT id, repeat('0', 64), '{"v": 1, "presented": 1}' FROM exam_papers WHERE status = 'FINAL'`);
      const before = (await db.query(papers)).rows;
      const snapshots = (await db.query(frozen)).rows;
      // A name already taken fails the second table, after exam_papers was altered.
      await db.query("ALTER TABLE syllabi ADD COLUMN starts_on date");
      await expect(db.query(SETS_SQL)).rejects.toThrow(/already exists/);
      await db.query("ROLLBACK");
      expect((await db.query(papers)).rows).toEqual(before);
      await db.query("ALTER TABLE syllabi DROP COLUMN starts_on");
      await db.query(SETS_SQL);
      const after = (await db.query(papers)).rows;
      expect(after).toEqual(
        before.map((paper: object) => ({
          ...paper,
          set_count: 1,
          set_seed: expect.stringMatching(/^[0-9a-f-]{36}$/),
          reuse_policy: "ALL",
          reuse_paper_ids: [],
        })),
      );
      expect(new Set(after.map((p: { set_seed: string }) => p.set_seed)).size).toBe(2);
      expect((await db.query(frozen)).rows).toEqual(snapshots);
      expect((await db.query("SELECT starts_on, ends_on FROM syllabi")).rows).toEqual([
        { starts_on: null, ends_on: null },
      ]);
      // The finalized paper is as immutable as before, its new columns included.
      await expect(
        db.query("UPDATE exam_papers SET set_count = 2 WHERE title = 'Final'"),
      ).rejects.toThrow(/immutable/);
      // Code of Phase 6D still saves drafts: every new column has a default.
      await db.query(`INSERT INTO exam_papers (id, institution_id, category_id, version_id, title, method, updated_at)
        SELECT gen_random_uuid(), institution_id, category_id, version_id, 'Older code', 'MANUAL', now()
          FROM exam_papers WHERE title = 'Draft'`);
      for (const [change, rule] of [
        ["set_count = 0", /exam_paper_sets_check/],
        ["set_count = 5", /exam_paper_sets_check/],
        ["reuse_policy = 'SOMETIMES'", /exam_paper_reuse_check/],
        ["reuse_policy = 'PAPERS'", /exam_paper_reuse_check/],
        ["reuse_paper_ids = ARRAY[gen_random_uuid()]", /exam_paper_reuse_check/],
        ["reuse_paper_ids = NULL", /exam_paper_reuse_check/],
      ] as const)
        await expect(
          db.query(`UPDATE exam_papers SET ${change} WHERE title = 'Draft'`),
        ).rejects.toThrow(rule);
      for (const dates of [
        "starts_on = '2026-04-01'",
        "starts_on = '2026-04-01', ends_on = '2026-04-01'",
        "starts_on = '2026-04-01', ends_on = '2062-03-31'",
      ])
        await expect(db.query(`UPDATE syllabi SET ${dates}`)).rejects.toThrow(
          /syllabi_period_check/,
        );
    } finally {
      await db.query("ROLLBACK");
      await db.query("RESET search_path");
      await db.query("DROP SCHEMA sets_upgrade_fixture CASCADE");
    }
  });

  it("keeps every institution and finalized paper when it adds branding, or changes nothing", async () => {
    // The Phase 6 tables in a fresh namespace: institutions, a draft, and papers that
    // Phases 6D and 6E finalized, each with the footer of its time.
    await db.query("CREATE SCHEMA branding_upgrade_fixture");
    const schools = "SELECT * FROM institutions ORDER BY name";
    const papers = "SELECT * FROM exam_papers ORDER BY title";
    const frozen = "SELECT * FROM paper_snapshots ORDER BY content ->> 'v'";
    try {
      await db.query("SET search_path TO branding_upgrade_fixture, public");
      await db.query(`CREATE TABLE institutions (id uuid PRIMARY KEY, name varchar(200) NOT NULL)`);
      await db.query("CREATE TABLE syllabi (id uuid)");
      await db.query(PAPER_SQL);
      await db.query(BLUEPRINT_SQL);
      await db.query(LIFECYCLE_SQL);
      await db.query(SETS_SQL);
      for (const key of ["version_id_category_id_fkey", "finalized_by_id_fkey"])
        await db.query(`ALTER TABLE exam_papers DROP CONSTRAINT exam_papers_${key}`);
      await db.query(
        "INSERT INTO institutions SELECT gen_random_uuid(), n FROM unnest(ARRAY['One', 'Two']) AS n",
      );
      await db.query(`INSERT INTO exam_papers (id, institution_id, category_id, version_id, title, method, presented, updated_at)
        SELECT gen_random_uuid(), i.id, gen_random_uuid(), gen_random_uuid(), t, 'MANUAL', 1, now()
          FROM unnest(ARRAY['Draft', 'Phase 6D', 'Phase 6E']) AS t, institutions i WHERE i.name = 'One'`);
      // The deferred check needs a whole paper, which this namespace cannot hold.
      await db.query("ALTER TABLE exam_papers DISABLE TRIGGER exam_papers_finalized");
      const freeze = (title: string) =>
        db.query(
          "UPDATE exam_papers SET status = 'FINAL', finalized_at = now(), finalized_by_id = gen_random_uuid() WHERE title = $1",
          [title],
        );
      const keep = (title: string, content: object, logo = "") =>
        db.query(
          `INSERT INTO paper_snapshots (paper_id, digest, content${logo && ", logo_id"})
           SELECT id, repeat('0', 64), $2::jsonb${logo && `, '${logo}'`} FROM exam_papers WHERE title = $1`,
          [title, content],
        );
      const footer = "Powered by Photon Educare";
      for (const [v, title] of [
        [1, "Phase 6D"],
        [2, "Phase 6E"],
      ] as const) {
        await freeze(title);
        await keep(title, { v, institutionName: "One", footer });
      }
      const before = [
        (await db.query(schools)).rows,
        (await db.query(papers)).rows,
        (await db.query(frozen)).rows,
      ];
      // A name already taken fails the new table, after institutions was altered.
      await db.query("CREATE TABLE institution_logos (probe integer)");
      await expect(db.query(BRANDING_SQL)).rejects.toThrow(/already exists/);
      await db.query("ROLLBACK");
      expect((await db.query(schools)).rows).toEqual(before[0]);
      expect((await db.query(frozen)).rows).toEqual(before[2]);
      await db.query("DROP TABLE branding_upgrade_fixture.institution_logos");
      await db.query(BRANDING_SQL);
      const unbranded = (row: object) => ({ ...row, logo_id: null });
      expect((await db.query(schools)).rows).toEqual(before[0].map(unbranded));
      expect((await db.query(papers)).rows).toEqual(before[1]);
      expect((await db.query(frozen)).rows).toEqual(before[2].map(unbranded));
      // Code of Phase 6E still finalizes: its snapshot names no logo.
      await freeze("Draft");
      await db.query("BEGIN");
      await keep("Draft", { v: 2, institutionName: "One", footer });
      await db.query("ROLLBACK");

      // A snapshot refers to exactly the logo it names, and to one of its institution.
      await db.query(
        "ALTER TABLE institution_logos DROP CONSTRAINT institution_logos_uploaded_by_id_fkey",
      );
      const logo = async (name: string, sha: string) =>
        (
          await db.query<{ id: string }>(
            `INSERT INTO institution_logos (id, institution_id, sha256, mime_type, byte_size, width, height, storage_key, uploaded_by_id)
             SELECT gen_random_uuid(), id, repeat($2, 64), 'image/png', 9, 9, 9, 'logos/' || $2 || '.png', gen_random_uuid()
               FROM institutions WHERE name = $1 RETURNING id`,
            [name, sha],
          )
        ).rows[0].id;
      const [own, other] = [await logo("One", "a"), await logo("Two", "b")];
      // A version is written once, whoever asks.
      for (const change of [
        "UPDATE institution_logos SET width = 8",
        "DELETE FROM institution_logos",
        "TRUNCATE institution_logos CASCADE",
      ])
        await expect(db.query(change)).rejects.toThrow(/append-only|TRUNCATE|truncate/);
      const named = (id: string, sha: string) => ({ v: 3, logo: { id, sha256: sha.repeat(64) } });
      for (const [content, reference] of [
        [named(own, "a"), ""],
        [{ v: 3, logo: null }, own],
        [{ v: 2 }, own],
        [named(own, "a"), other],
        [named(other, "b"), other],
        [named(own, "b"), own],
      ] as const)
        await expect(keep("Draft", content, reference)).rejects.toThrow(/refers to the logo/);
      await keep("Draft", named(own, "a"), own);
      await expect(
        db.query("UPDATE institutions SET logo_id = $1 WHERE name = 'One'", [other]),
      ).rejects.toThrow(/institutions_logo_id_id_fkey/);
      await db.query("UPDATE institutions SET logo_id = $1 WHERE name = 'One'", [own]);
    } finally {
      await db.query("ROLLBACK");
      await db.query("RESET search_path");
      await db.query("DROP SCHEMA branding_upgrade_fixture CASCADE");
    }
  });

  it("keeps every finalized paper when it adds documents, and allows them of its sets alone", async () => {
    await db.query("CREATE SCHEMA documents_upgrade_fixture");
    try {
      await db.query("SET search_path TO documents_upgrade_fixture, public");
      await db.query(`CREATE TABLE institutions (id uuid PRIMARY KEY, name varchar(200) NOT NULL)`);
      await db.query("CREATE TABLE syllabi (id uuid)");
      for (const sql of [PAPER_SQL, BLUEPRINT_SQL, LIFECYCLE_SQL, SETS_SQL, BRANDING_SQL])
        await db.query(sql);
      for (const key of ["version_id_category_id_fkey", "finalized_by_id_fkey"])
        await db.query(`ALTER TABLE exam_papers DROP CONSTRAINT exam_papers_${key}`);
      await db.query("INSERT INTO institutions VALUES (gen_random_uuid(), 'One')");
      await db.query(`INSERT INTO exam_papers (id, institution_id, category_id, version_id, title, method, presented, updated_at)
        SELECT gen_random_uuid(), i.id, gen_random_uuid(), gen_random_uuid(), t, 'MANUAL', 1, now()
          FROM unnest(ARRAY['Draft', 'Phase 6D', 'Phase 6E']) AS t, institutions i`);
      // The deferred check needs a whole paper, which this namespace cannot hold.
      await db.query("ALTER TABLE exam_papers DISABLE TRIGGER exam_papers_finalized");
      await db.query(
        "UPDATE exam_papers SET status = 'FINAL', finalized_at = now(), finalized_by_id = gen_random_uuid() WHERE title <> 'Draft'",
      );
      for (const [title, content] of [
        ["Phase 6D", { v: 1 }],
        ["Phase 6E", { v: 2, sets: [{ label: "A" }, { label: "B" }] }],
      ] as const)
        await db.query(
          `INSERT INTO paper_snapshots (paper_id, digest, content)
           SELECT id, repeat('0', 64), $2::jsonb FROM exam_papers WHERE title = $1`,
          [title, content],
        );
      const read = async () => [
        (await db.query("SELECT * FROM exam_papers ORDER BY title")).rows,
        (await db.query("SELECT * FROM paper_snapshots ORDER BY paper_id")).rows,
      ];
      const before = await read();
      // An index name already taken fails the upgrade after its table was made.
      await db.query("CREATE TABLE probe (id integer)");
      await db.query("CREATE INDEX paper_documents_requested_by_id_idx ON probe (id)");
      await expect(db.query(DOCUMENTS_SQL)).rejects.toThrow(/already exists/);
      await db.query("ROLLBACK");
      expect(
        await scalar(db, "SELECT to_regclass('documents_upgrade_fixture.paper_documents')"),
      ).toBeNull();
      expect(await read()).toEqual(before);
      await db.query("DROP TABLE probe");
      await db.query(DOCUMENTS_SQL);
      expect(await read()).toEqual(before);
      expect(await scalar<number>(db, "SELECT count(*)::int FROM paper_documents")).toBe(0);

      await db.query(
        "ALTER TABLE paper_documents DROP CONSTRAINT paper_documents_requested_by_id_fkey",
      );
      const add = (title: string, kind: string, set: string) =>
        db.query(
          `INSERT INTO paper_documents (id, paper_id, institution_id, kind, set_label, requested_by_id)
           SELECT gen_random_uuid(), id, institution_id, $2, $3, gen_random_uuid() FROM exam_papers WHERE title = $1`,
          [title, kind, set],
        );
      await add("Phase 6D", "KEY", "A");
      await add("Phase 6E", "KEY", "B");
      for (const [title, set] of [
        ["Draft", "A"],
        ["Phase 6D", "B"],
        ["Phase 6E", "C"],
      ])
        await expect(add(title, "KEY", set)).rejects.toThrow(/belongs to a set/);
      await expect(add("Phase 6D", "OTHER", "A")).rejects.toThrow(/values_check/);
      await expect(add("Phase 6D", "KEY", "A")).rejects.toThrow(/duplicate key/);
      // Finished means complete, and then nothing changes any more.
      await expect(
        db.query("UPDATE paper_documents SET status = 'READY', finished_at = now()"),
      ).rejects.toThrow(/values_check/);
      await db.query(`UPDATE paper_documents SET status = 'READY', finished_at = now(), sha256 = repeat('a', 64),
        storage_key = 'documents/' || id || '.pdf', byte_size = 9, pages = 1, layout = 1, renderer = 'r'`);
      for (const change of [
        "UPDATE paper_documents SET pages = 2",
        "UPDATE paper_documents SET status = 'QUEUED'",
        "DELETE FROM paper_documents",
        "TRUNCATE paper_documents",
      ])
        await expect(db.query(change)).rejects.toThrow(/immutable|append-only|TRUNCATE|truncate/);
    } finally {
      await db.query("ROLLBACK");
      await db.query("RESET search_path");
      await db.query("DROP SCHEMA documents_upgrade_fixture CASCADE");
    }
  });

  it("marks the questions published before as printable or not, and changes nothing else of them", async () => {
    await db.query("CREATE SCHEMA printable_upgrade_fixture");
    try {
      await db.query("SET search_path TO printable_upgrade_fixture, public");
      await db.query(`CREATE TABLE question_revisions (id uuid, passage_id uuid, body jsonb);
        CREATE TABLE question_options (revision_id uuid, body jsonb);
        CREATE TABLE question_passages (id uuid, title text, body jsonb);
        CREATE TABLE question_secrets (revision_id uuid, answer jsonb, solution jsonb);
        CREATE TABLE question_search (item_id text, revision_id uuid)`);
      const hindi = "\u0939\u093f\u0928\u094d\u0926\u0940";
      const says = (text: string) => ({ v: 1, blocks: [{ kind: "paragraph", text }] });
      const formula = { v: 1, blocks: [{ kind: "math", latex: 'x \\char"0939' }] };
      // The first of the two migrations did not know such formulas.
      const cases: Record<string, { of?: object; expected: boolean; corrected?: boolean }> = {
        "in English": { expected: true },
        "with a character by its number": {
          of: { body: formula },
          expected: true,
          corrected: false,
        },
        "with one in its solution": {
          of: { solution: formula },
          expected: true,
          corrected: false,
        },
        "with a picture described in Hindi": {
          of: { body: { alt: `"${hindi}" \\`, caption: "Cell" } },
          expected: true,
        },
        "that quotes a key": { of: { body: says(`"alt": "${hindi}"`) }, expected: false },
        "with Hindi text": { of: { body: says(hindi) }, expected: false },
        "with a Hindi option": { of: { option: says(hindi) }, expected: false },
        "with a Hindi passage": { of: { passage: says(hindi) }, expected: false },
        "with a Hindi passage title": { of: { title: hindi }, expected: false },
        "with a Hindi answer": { of: { answer: says(hindi) }, expected: false },
        "with a Hindi solution": { of: { solution: says(hindi) }, expected: false },
      };
      for (const [name, { of = {} }] of Object.entries(cases)) {
        const q = { body: says("Why?"), option: says("x\u00b2"), title: "P", ...of };
        const { passage, answer = null, solution = null } = q as Record<string, unknown>;
        await db.query(
          `WITH ids AS (SELECT gen_random_uuid() AS r, gen_random_uuid() AS p),
                a AS (INSERT INTO question_revisions SELECT r, p, $2 FROM ids),
                b AS (INSERT INTO question_options SELECT r, o FROM ids, unnest(ARRAY[$3, '{}']::jsonb[]) AS o),
                c AS (INSERT INTO question_passages SELECT p, $4, $5 FROM ids),
                d AS (INSERT INTO question_secrets SELECT r, $6, $7 FROM ids)
           INSERT INTO question_search SELECT $1, r FROM ids`,
          [name, q.body, JSON.stringify(q.option), q.title, passage ?? {}, answer, solution],
        );
      }
      const rows = "SELECT * FROM question_search ORDER BY item_id";
      const before = (await db.query(rows)).rows;
      // A name already taken fails the upgrade after the column was added.
      await db.query(
        "CREATE FUNCTION set_question_printable() RETURNS int LANGUAGE sql AS 'SELECT 1'",
      );
      await expect(db.query(PRINTABLE_SQL)).rejects.toThrow(/already exists/);
      await db.query("ROLLBACK");
      expect((await db.query(rows)).rows).toEqual(before);
      await db.query("DROP FUNCTION printable_upgrade_fixture.set_question_printable()");
      await db.query(PRINTABLE_SQL);
      expect((await db.query(rows)).rows).toEqual(
        before.map((row: { item_id: string }) => ({
          ...row,
          printable: cases[row.item_id].expected,
        })),
      );
      const first = (await db.query(rows)).rows;
      await db.query(
        "CREATE FUNCTION content_names_characters(jsonb) RETURNS int LANGUAGE sql AS 'SELECT 1'",
      );
      await expect(db.query(FORMULA_SQL)).rejects.toThrow(/already exists/);
      await db.query("ROLLBACK");
      expect((await db.query(rows)).rows).toEqual(first);
      await db.query("DROP FUNCTION printable_upgrade_fixture.content_names_characters(jsonb)");
      await db.query(FORMULA_SQL);
      const printable = (name: string) => cases[name].corrected ?? cases[name].expected;
      expect((await db.query(rows)).rows).toEqual(
        before.map((row: { item_id: string }) => ({ ...row, printable: printable(row.item_id) })),
      );
      // Whatever a client writes, the database decides.
      await db.query("UPDATE question_search SET printable = NOT printable");
      await db.query("INSERT INTO question_search VALUES ('unknown', gen_random_uuid(), true)");
      expect((await db.query(rows.replace("ORDER", "WHERE printable ORDER"))).rows).toHaveLength(
        Object.keys(cases).filter(printable).length,
      );
    } finally {
      await db.query("ROLLBACK");
      await db.query("RESET search_path");
      await db.query("DROP SCHEMA printable_upgrade_fixture CASCADE");
    }
  });

  it("applies the application's own list of characters that papers can be printed with", async () => {
    // Every character of Unicode, but for the null character, which JSON columns refuse.
    const { rows } = await db.query<{ code: number }>(
      `SELECT code FROM generate_series(1, 1114111) AS code
        WHERE code NOT BETWEEN 55296 AND 57343 AND content_printable(to_jsonb(chr(code)))`,
    );
    const all = Array.from({ length: 0x10ffff }, (_, i) => i + 1).filter(
      (code) =>
        !(code >= 0xd800 && code <= 0xdfff) && !UNPRINTABLE.test(String.fromCodePoint(code)),
    );
    // Control characters are written as \\u0001 in JSON. No stored text contains any.
    const stored = rows
      .map((r) => r.code)
      .filter((code) => code >= 32 || [9, 10, 13].includes(code));
    expect(stored).toEqual(all);
    expect(all.length).toBeGreaterThan(4000);
  });

  it("applies the application's own rule to formulas that write a character by its number", async () => {
    const slash = "\\";
    const formulas = [
      ...[0, 1, 2, 3, 4, 5].flatMap((n) =>
        ["char65", "@char{65}", 'char"0939', "char", "charge", "char@", "chair"].flatMap((name) =>
          ["", "x", '"', '"x', "é\n"].map((before) => before + slash.repeat(n) + name),
        ),
      ),
      `${slash}text{${slash}char65}`,
      `${slash}frac{1}{2}${slash}${slash}${slash}char65`,
    ];
    const { rows } = await db.query<{ found: boolean; quoted: boolean }>(
      `SELECT content_names_characters(jsonb_build_object('kind', 'math', 'latex', f)) AS found,
              content_names_characters(jsonb_build_object('text', '"latex": "' || f)) AS quoted
         FROM unnest($1::text[]) WITH ORDINALITY AS u(f, i) ORDER BY i`,
      [formulas],
    );
    expect(rows.map((r) => r.found)).toEqual(formulas.map((latex) => unprintable({ latex })));
    expect(new Set(rows.map((r) => r.found)).size).toBe(2);
    // The text of a question may speak of such a command.
    expect(rows.some((r) => r.quoted)).toBe(false);
  });

  it("registers the 16 legacy and 17 Photon Exam permission keys exactly once", async () => {
    const legacy = [
      "books.edit",
      "books.photos",
      "cancellations.decide",
      "courses",
      "dispatch.manage",
      "inventory.adjust",
      "learners",
      "orders.process",
      "payments.verify",
      "pricing",
      "pricing.change",
      "refunds.record",
      "reports.view",
      "returns.review",
      "subscriptions",
      "tests",
    ];
    const photon = [
      "blueprint.manage",
      "document.answers",
      "document.generate",
      "exam.archive",
      "exam.publish",
      "expert.manage",
      "paper.generate",
      "paper.read",
      "question.answers.read",
      "question.import",
      "question.publish",
      "question.read",
      "question.review",
      "question.write",
      "result.read",
      "result.release",
      "taxonomy.manage",
    ];
    // Other suites add fixture.* keys to this shared database; ignore only those.
    const { rows } = await db.query<{ key: string; description: string | null }>(
      "SELECT key, description FROM permissions WHERE key NOT LIKE 'fixture.%' ORDER BY key",
    );
    expect(rows.map((r) => r.key)).toEqual([...legacy, ...photon].toSorted());
    for (const row of rows) {
      if (photon.includes(row.key)) expect(row.description).toMatch(/^[A-Z].{10,}\.$/);
      else expect(row.description).toBeNull();
    }
    const restricted = rows.filter((r) => r.description?.startsWith("Restricted:"));
    expect(restricted.map((r) => r.key)).toEqual(["document.answers", "question.answers.read"]);
  });

  it("a second deploy changes nothing", () => {
    expect(runPrisma(["migrate", "deploy"], TEST_DATABASE_MIGRATION_URL)).toContain(
      "No pending migrations to apply",
    );
    expect(runPrisma(["migrate", "status"], TEST_DATABASE_MIGRATION_URL)).toContain(
      "Database schema is up to date",
    );
  });

  it("the live database has no drift from the Prisma schema", () => {
    // --exit-code: 0 = no difference, 2 = difference (execFileSync throws on non-zero).
    const out = runPrisma(
      [
        "migrate",
        "diff",
        "--from-config-datasource",
        "--to-schema",
        "../database/prisma/schema.prisma",
        "--script",
        "--exit-code",
      ],
      TEST_DATABASE_MIGRATION_URL,
    );
    expect(out).toContain("This is an empty migration");
  });

  it("creates every partial unique index named in extra-constraints.sql", async () => {
    // Only partial (WHERE) unique indexes: Prisma's own unique indexes are in the schema.
    const expected = namesIn(/CREATE UNIQUE INDEX "([a-z_]+)"[^;]*\bWHERE\b/g);
    const { rows } = await db.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexdef LIKE '% WHERE %' ORDER BY 1",
    );
    expect(rows.map((r) => r.indexname)).toEqual(expected);
    expect(namesIn(/CREATE UNIQUE INDEX "([a-z_]+)"/g, EXTRA_SQL)).toHaveLength(10);
    expect(expected).toHaveLength(22);
  });

  it("creates every CHECK constraint named in extra-constraints.sql", async () => {
    const expected = namesIn(/ADD CONSTRAINT "([a-z_]+_check)"/g);
    const { rows } = await db.query<{ conname: string }>(
      `SELECT conname FROM pg_constraint k JOIN pg_namespace n ON n.oid = k.connamespace
       WHERE n.nspname = 'public' AND k.contype = 'c' ORDER BY 1`,
    );
    expect(rows.map((r) => r.conname)).toEqual(expected);
    expect(namesIn(/ADD CONSTRAINT "([a-z_]+_check)"/g, EXTRA_SQL)).toHaveLength(42);
    expect(expected).toHaveLength(89);
  });

  it("creates every trigger and function named in extra-constraints.sql", async () => {
    const triggers = await db.query<{ tgname: string }>(
      `SELECT t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND NOT t.tgisinternal ORDER BY 1`,
    );
    expect(triggers.rows.map((r) => r.tgname)).toEqual(
      namesIn(/CREATE (?:CONSTRAINT )?TRIGGER "([a-z_]+)"/g),
    );
    const functions = await db.query<{ proname: string }>(
      "SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' ORDER BY 1",
    );
    expect(functions.rows.map((r) => r.proname)).toEqual(namesIn(/CREATE FUNCTION "([a-z_]+)"/g));
  });

  it("is owned by the migrator; the app role gets exactly the intended privileges per table", async () => {
    // has_table_privilege() with a list is true if ANY listed privilege is held, so each
    // privilege is checked separately and compared as an exact set.
    const { rows } = await db.query<{ table: string; owner: string; privileges: string[] }>(
      `SELECT t.tablename AS table, t.tableowner AS owner,
              ARRAY(SELECT p FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) AS p
                    WHERE has_table_privilege('studyverse_app', format('public.%I', t.tablename), p)) AS privileges
       FROM pg_tables t WHERE t.schemaname = 'public'`,
    );
    expect(rows.length).toBe(109); // 108 application tables + _prisma_migrations
    expect(rows.filter((r) => r.owner !== "studyverse_migrator")).toEqual([]);
    const ROW_ACCESS = ["SELECT", "INSERT", "UPDATE", "DELETE"];
    const EXPECTED: Record<string, string[]> = {
      auth_events: ["SELECT", "INSERT"],
      audit_logs: ["SELECT", "INSERT"], // append-only history
      decision_corrections: ["SELECT", "INSERT"], // append-only corrections
      subscription_periods: ["SELECT", "INSERT", "UPDATE"], // never deleted
      subscription_requests: ["SELECT", "INSERT", "UPDATE"], // never deleted
      payment_submissions: ["SELECT", "INSERT", "UPDATE"], // never deleted
      // Academic taxonomy identities and editions are archived or retired, never deleted.
      boards: ["SELECT", "INSERT", "UPDATE"],
      academic_levels: ["SELECT", "INSERT", "UPDATE"],
      academic_programmes: ["SELECT", "INSERT", "UPDATE"],
      syllabi: ["SELECT", "INSERT", "UPDATE"],
      syllabus_versions: ["SELECT", "INSERT", "UPDATE"],
      // Institutions, invitations, subscription periods and licences are kept as records.
      institutions: ["SELECT", "INSERT", "UPDATE"],
      institution_invitations: ["SELECT", "INSERT", "UPDATE"],
      institution_subscriptions: ["SELECT", "INSERT", "UPDATE"],
      institution_category_grants: ["SELECT", "INSERT", "UPDATE"],
      // Question revisions move through their workflow but are never deleted; passages,
      // images and question history are immutable records.
      question_revisions: ["SELECT", "INSERT", "UPDATE"],
      question_passages: ["SELECT", "INSERT"],
      question_passage_assets: ["SELECT", "INSERT"],
      media_assets: ["SELECT", "INSERT"],
      question_events: ["SELECT", "INSERT"],
      paper_generations: ["SELECT", "INSERT", "DELETE"], // immutable; unused ones expire
      institution_logos: ["SELECT", "INSERT"], // every version, never changed
      paper_snapshots: ["SELECT", "INSERT"], // a finalized paper, frozen
      question_usages: ["SELECT", "INSERT"], // append-only history
      paper_documents: ["SELECT", "INSERT", "UPDATE"], // jobs, then finished files; never deleted
      paper_copies: ["SELECT", "INSERT"], // which draft a request to duplicate made
      _prisma_migrations: [], // migration bookkeeping: migrator only
    };
    const unexpected = rows.filter(
      (r) => JSON.stringify(r.privileges) !== JSON.stringify(EXPECTED[r.table] ?? ROW_ACCESS),
    );
    expect(unexpected).toEqual([]);
  });
});
