-- Photon Exam Phase 4: academic taxonomy. Additive only.
--
-- Reuses exam_categories (programme family and question-pool key) and subjects, adding
-- only an optimistic-concurrency counter to each. Adds boards, academic levels, valid
-- category/board/level programmes, syllabi (one programme's curriculum for an academic
-- year), syllabus versions (editions: DRAFT -> ACTIVE -> RETIRED), offerings (subject
-- placements), chapters and topics. No rows are inserted or changed: existing
-- categories, subjects and their catalogue links keep exactly their current data, and
-- no classification is inferred for legacy content.
--
-- Rules Prisma cannot express follow the generated DDL: partial unique indexes, CHECK
-- constraints, lifecycle and freeze triggers, truncate guards and narrowed privileges.
-- The whole migration is one transaction, so a failure leaves nothing behind.
BEGIN;

-- AlterTable
ALTER TABLE "exam_categories" ADD COLUMN     "edit" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "subjects" ADD COLUMN     "edit" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "boards" (
    "id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "edit" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "boards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academic_levels" (
    "id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "position" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "edit" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "academic_levels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academic_programmes" (
    "id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "board_id" UUID,
    "level_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "edit" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "academic_programmes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "syllabi" (
    "id" UUID NOT NULL,
    "programme_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "academic_year" VARCHAR(64) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "edit" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "syllabi_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "syllabus_versions" (
    "id" UUID NOT NULL,
    "syllabus_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "edition" INTEGER NOT NULL,
    "state" VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
    "labels" JSONB,
    "editor_id" UUID,
    "edit" INTEGER NOT NULL DEFAULT 0,
    "activated_at" TIMESTAMPTZ(6),
    "retired_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "syllabus_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offerings" (
    "id" UUID NOT NULL,
    "syllabus_version_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "label" VARCHAR(160) NOT NULL,
    "position" INTEGER NOT NULL,
    "edit" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "offerings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chapters" (
    "id" UUID NOT NULL,
    "offering_id" UUID NOT NULL,
    "syllabus_version_id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(240) NOT NULL,
    "position" INTEGER NOT NULL,
    "edit" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "chapters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "topics" (
    "id" UUID NOT NULL,
    "chapter_id" UUID NOT NULL,
    "syllabus_version_id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(240) NOT NULL,
    "position" INTEGER NOT NULL,
    "edit" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "topics_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "boards_code_key" ON "boards"("code");

-- CreateIndex
CREATE UNIQUE INDEX "academic_levels_code_key" ON "academic_levels"("code");

-- CreateIndex
CREATE INDEX "academic_levels_position_id_idx" ON "academic_levels"("position", "id");

-- CreateIndex
CREATE INDEX "academic_programmes_category_id_is_active_idx" ON "academic_programmes"("category_id", "is_active");

-- CreateIndex
CREATE INDEX "academic_programmes_board_id_idx" ON "academic_programmes"("board_id");

-- CreateIndex
CREATE INDEX "academic_programmes_level_id_idx" ON "academic_programmes"("level_id");

-- CreateIndex
CREATE UNIQUE INDEX "academic_programmes_id_category_id_key" ON "academic_programmes"("id", "category_id");

-- CreateIndex
CREATE INDEX "syllabi_category_id_academic_year_idx" ON "syllabi"("category_id", "academic_year");

-- CreateIndex
CREATE UNIQUE INDEX "syllabi_programme_id_academic_year_key" ON "syllabi"("programme_id", "academic_year");

-- CreateIndex
CREATE UNIQUE INDEX "syllabi_id_category_id_key" ON "syllabi"("id", "category_id");

-- CreateIndex
CREATE INDEX "syllabus_versions_category_id_state_idx" ON "syllabus_versions"("category_id", "state");

-- CreateIndex
CREATE INDEX "syllabus_versions_editor_id_idx" ON "syllabus_versions"("editor_id");

-- CreateIndex
CREATE UNIQUE INDEX "syllabus_versions_syllabus_id_edition_key" ON "syllabus_versions"("syllabus_id", "edition");

-- CreateIndex
CREATE UNIQUE INDEX "syllabus_versions_id_category_id_key" ON "syllabus_versions"("id", "category_id");

-- CreateIndex
CREATE INDEX "offerings_category_id_subject_id_syllabus_version_id_idx" ON "offerings"("category_id", "subject_id", "syllabus_version_id");

-- CreateIndex
CREATE INDEX "offerings_subject_id_idx" ON "offerings"("subject_id");

-- CreateIndex
CREATE UNIQUE INDEX "offerings_syllabus_version_id_subject_id_key" ON "offerings"("syllabus_version_id", "subject_id");

-- CreateIndex
CREATE UNIQUE INDEX "offerings_syllabus_version_id_position_key" ON "offerings"("syllabus_version_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "offerings_id_category_id_key" ON "offerings"("id", "category_id");

-- CreateIndex
CREATE UNIQUE INDEX "offerings_id_syllabus_version_id_key" ON "offerings"("id", "syllabus_version_id");

-- CreateIndex
CREATE INDEX "chapters_syllabus_version_id_idx" ON "chapters"("syllabus_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "chapters_offering_id_code_key" ON "chapters"("offering_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "chapters_offering_id_position_key" ON "chapters"("offering_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "chapters_id_offering_id_key" ON "chapters"("id", "offering_id");

-- CreateIndex
CREATE UNIQUE INDEX "chapters_id_syllabus_version_id_key" ON "chapters"("id", "syllabus_version_id");

-- CreateIndex
CREATE INDEX "topics_syllabus_version_id_idx" ON "topics"("syllabus_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "topics_chapter_id_code_key" ON "topics"("chapter_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "topics_chapter_id_position_key" ON "topics"("chapter_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "topics_id_chapter_id_key" ON "topics"("id", "chapter_id");

-- AddForeignKey
ALTER TABLE "academic_programmes" ADD CONSTRAINT "academic_programmes_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "exam_categories"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "academic_programmes" ADD CONSTRAINT "academic_programmes_board_id_fkey" FOREIGN KEY ("board_id") REFERENCES "boards"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "academic_programmes" ADD CONSTRAINT "academic_programmes_level_id_fkey" FOREIGN KEY ("level_id") REFERENCES "academic_levels"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "syllabi" ADD CONSTRAINT "syllabi_programme_id_category_id_fkey" FOREIGN KEY ("programme_id", "category_id") REFERENCES "academic_programmes"("id", "category_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "syllabi" ADD CONSTRAINT "syllabi_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "exam_categories"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "syllabus_versions" ADD CONSTRAINT "syllabus_versions_syllabus_id_category_id_fkey" FOREIGN KEY ("syllabus_id", "category_id") REFERENCES "syllabi"("id", "category_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "syllabus_versions" ADD CONSTRAINT "syllabus_versions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "exam_categories"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "syllabus_versions" ADD CONSTRAINT "syllabus_versions_editor_id_fkey" FOREIGN KEY ("editor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "offerings" ADD CONSTRAINT "offerings_syllabus_version_id_category_id_fkey" FOREIGN KEY ("syllabus_version_id", "category_id") REFERENCES "syllabus_versions"("id", "category_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "offerings" ADD CONSTRAINT "offerings_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "exam_categories"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "offerings" ADD CONSTRAINT "offerings_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "chapters" ADD CONSTRAINT "chapters_offering_id_syllabus_version_id_fkey" FOREIGN KEY ("offering_id", "syllabus_version_id") REFERENCES "offerings"("id", "syllabus_version_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "topics" ADD CONSTRAINT "topics_chapter_id_syllabus_version_id_fkey" FOREIGN KEY ("chapter_id", "syllabus_version_id") REFERENCES "chapters"("id", "syllabus_version_id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- -----------------------------------------------------------------------------
-- Uniqueness Prisma cannot express
-- -----------------------------------------------------------------------------

-- One programme per category/board/level combination. Board and level are optional
-- (competitive programmes may have neither), so each nullness case has its own index:
-- two programmes for NEET with no board and no level are duplicates, not distinct rows.
CREATE UNIQUE INDEX "academic_programmes_unique_board_and_level"
  ON "academic_programmes" ("category_id", "board_id", "level_id")
  WHERE "board_id" IS NOT NULL AND "level_id" IS NOT NULL;
CREATE UNIQUE INDEX "academic_programmes_unique_board_only"
  ON "academic_programmes" ("category_id", "board_id")
  WHERE "board_id" IS NOT NULL AND "level_id" IS NULL;
CREATE UNIQUE INDEX "academic_programmes_unique_level_only"
  ON "academic_programmes" ("category_id", "level_id")
  WHERE "board_id" IS NULL AND "level_id" IS NOT NULL;
CREATE UNIQUE INDEX "academic_programmes_unique_category_only"
  ON "academic_programmes" ("category_id")
  WHERE "board_id" IS NULL AND "level_id" IS NULL;

-- At most one draft and one active edition per syllabus. Concurrent activations of the
-- same syllabus serialize here even if application locking were bypassed.
CREATE UNIQUE INDEX "syllabus_versions_one_draft_per_syllabus"
  ON "syllabus_versions" ("syllabus_id") WHERE "state" = 'DRAFT';
CREATE UNIQUE INDEX "syllabus_versions_one_active_per_syllabus"
  ON "syllabus_versions" ("syllabus_id") WHERE "state" = 'ACTIVE';

-- -----------------------------------------------------------------------------
-- Value checks. Codes are stored upper-case so uniqueness is case-insensitive.
-- -----------------------------------------------------------------------------

ALTER TABLE "exam_categories" ADD CONSTRAINT "exam_categories_edit_check" CHECK ("edit" >= 0);
ALTER TABLE "subjects" ADD CONSTRAINT "subjects_edit_check" CHECK ("edit" >= 0);
ALTER TABLE "boards" ADD CONSTRAINT "boards_values_check" CHECK (
  "code" ~ '^[A-Z0-9][A-Z0-9_-]{0,63}$' AND btrim("name") <> '' AND "edit" >= 0);
ALTER TABLE "academic_levels" ADD CONSTRAINT "academic_levels_values_check" CHECK (
  "code" ~ '^[A-Z0-9][A-Z0-9_-]{0,63}$' AND btrim("name") <> '' AND "position" >= 0 AND "edit" >= 0);
ALTER TABLE "academic_programmes" ADD CONSTRAINT "academic_programmes_values_check" CHECK ("edit" >= 0);
ALTER TABLE "syllabi" ADD CONSTRAINT "syllabi_values_check" CHECK (
  "academic_year" ~ '^[0-9]{4}(-[0-9]{2}|-[0-9]{4})?$' AND btrim("name") <> '' AND "edit" >= 0);
ALTER TABLE "syllabus_versions" ADD CONSTRAINT "syllabus_versions_values_check" CHECK (
  "edition" > 0 AND "edit" >= 0);
-- Lifecycle columns agree with the state: a draft has no activation, labels or
-- retirement; an active edition has its frozen labels; a retired one keeps whatever
-- activation it had and records when it was retired.
ALTER TABLE "syllabus_versions" ADD CONSTRAINT "syllabus_versions_state_check" CHECK (
  ("state" = 'DRAFT' AND "activated_at" IS NULL AND "retired_at" IS NULL AND "labels" IS NULL)
  OR ("state" = 'ACTIVE' AND "activated_at" IS NOT NULL AND "retired_at" IS NULL AND "labels" IS NOT NULL)
  OR ("state" = 'RETIRED' AND "retired_at" IS NOT NULL
      AND ("activated_at" IS NULL) = ("labels" IS NULL)
      AND ("activated_at" IS NULL OR "retired_at" >= "activated_at")));
ALTER TABLE "offerings" ADD CONSTRAINT "offerings_values_check" CHECK (
  btrim("label") <> '' AND "position" >= 0 AND "edit" >= 0);
ALTER TABLE "chapters" ADD CONSTRAINT "chapters_values_check" CHECK (
  "code" ~ '^[A-Z0-9][A-Z0-9._-]{0,63}$' AND btrim("name") <> '' AND "position" >= 0 AND "edit" >= 0);
ALTER TABLE "topics" ADD CONSTRAINT "topics_values_check" CHECK (
  "code" ~ '^[A-Z0-9][A-Z0-9._-]{0,63}$' AND btrim("name") <> '' AND "position" >= 0 AND "edit" >= 0);

-- -----------------------------------------------------------------------------
-- Stable identities: codes, parents and categories never change. Moving a chapter
-- or topic to another parent would rewrite history, so it is refused.
-- -----------------------------------------------------------------------------

CREATE FUNCTION "guard_taxonomy_identity"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  col text;
BEGIN
  FOREACH col IN ARRAY TG_ARGV LOOP
    IF (to_jsonb(NEW) -> col) IS DISTINCT FROM (to_jsonb(OLD) -> col) THEN
      RAISE EXCEPTION '% %: % cannot change', TG_TABLE_NAME, OLD."id", col
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "boards_identity_guard" BEFORE UPDATE ON "boards"
  FOR EACH ROW EXECUTE FUNCTION "guard_taxonomy_identity"('id', 'code', 'created_at');
CREATE TRIGGER "academic_levels_identity_guard" BEFORE UPDATE ON "academic_levels"
  FOR EACH ROW EXECUTE FUNCTION "guard_taxonomy_identity"('id', 'code', 'created_at');
CREATE TRIGGER "academic_programmes_identity_guard" BEFORE UPDATE ON "academic_programmes"
  FOR EACH ROW EXECUTE FUNCTION "guard_taxonomy_identity"('id', 'category_id', 'board_id', 'level_id', 'created_at');
CREATE TRIGGER "syllabi_identity_guard" BEFORE UPDATE ON "syllabi"
  FOR EACH ROW EXECUTE FUNCTION "guard_taxonomy_identity"('id', 'programme_id', 'category_id', 'academic_year', 'created_at');
CREATE TRIGGER "offerings_identity_guard" BEFORE UPDATE ON "offerings"
  FOR EACH ROW EXECUTE FUNCTION "guard_taxonomy_identity"('id', 'syllabus_version_id', 'category_id', 'subject_id', 'created_at');
CREATE TRIGGER "chapters_identity_guard" BEFORE UPDATE ON "chapters"
  FOR EACH ROW EXECUTE FUNCTION "guard_taxonomy_identity"('id', 'offering_id', 'syllabus_version_id', 'created_at');
CREATE TRIGGER "topics_identity_guard" BEFORE UPDATE ON "topics"
  FOR EACH ROW EXECUTE FUNCTION "guard_taxonomy_identity"('id', 'chapter_id', 'syllabus_version_id', 'created_at');

-- -----------------------------------------------------------------------------
-- Syllabus version lifecycle. Editions are classification history: never deleted,
-- identity fixed, DRAFT -> ACTIVE -> RETIRED or DRAFT -> RETIRED only. Activation
-- needs at least one subject. After activation the labels and activation time are
-- frozen, and a retired edition never changes again.
-- -----------------------------------------------------------------------------

CREATE FUNCTION "guard_syllabus_version"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  bookkeeping text[] := ARRAY['edit', 'updated_at', 'editor_id'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'syllabus version % is classification history and cannot be deleted', OLD."id"
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."syllabus_id" IS DISTINCT FROM OLD."syllabus_id"
     OR NEW."category_id" IS DISTINCT FROM OLD."category_id" OR NEW."edition" IS DISTINCT FROM OLD."edition"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'syllabus version %: its syllabus, category and edition cannot change', OLD."id"
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD."state" = 'RETIRED' AND (to_jsonb(NEW) - bookkeeping) IS DISTINCT FROM (to_jsonb(OLD) - bookkeeping) THEN
    RAISE EXCEPTION 'syllabus version % is retired and cannot change', OLD."id"
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD."state" <> 'DRAFT' AND (NEW."labels" IS DISTINCT FROM OLD."labels"
                                 OR NEW."activated_at" IS DISTINCT FROM OLD."activated_at") THEN
    RAISE EXCEPTION 'syllabus version %: labels and activation are frozen once active', OLD."id"
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW."state" IS DISTINCT FROM OLD."state" THEN
    IF NOT ((OLD."state" = 'DRAFT' AND NEW."state" IN ('ACTIVE', 'RETIRED'))
            OR (OLD."state" = 'ACTIVE' AND NEW."state" = 'RETIRED')) THEN
      RAISE EXCEPTION 'syllabus version %: % -> % is not allowed', OLD."id", OLD."state", NEW."state"
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF NEW."state" = 'ACTIVE'
       AND NOT EXISTS (SELECT 1 FROM "offerings" WHERE "syllabus_version_id" = NEW."id") THEN
      RAISE EXCEPTION 'syllabus version % needs at least one subject before activation', OLD."id"
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "syllabus_versions_lifecycle_guard"
  BEFORE UPDATE OR DELETE ON "syllabus_versions"
  FOR EACH ROW EXECUTE FUNCTION "guard_syllabus_version"();

-- Subjects, chapters and topics can be added, changed or removed only while their
-- edition is a DRAFT. FOR SHARE waits for a concurrent activation of the same edition
-- (and blocks one that starts later), so content can never slip into a sealed edition.
CREATE FUNCTION "guard_syllabus_content"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  version_id uuid;
  current_state text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    version_id := OLD."syllabus_version_id";
  ELSE
    version_id := NEW."syllabus_version_id";
  END IF;
  SELECT "state" INTO current_state FROM "syllabus_versions" WHERE "id" = version_id FOR SHARE;
  IF current_state IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION '% of syllabus version % cannot change: the version is %',
      TG_TABLE_NAME, version_id, coalesce(current_state, 'missing')
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "offerings_frozen_after_activation"
  BEFORE INSERT OR UPDATE OR DELETE ON "offerings"
  FOR EACH ROW EXECUTE FUNCTION "guard_syllabus_content"();
CREATE TRIGGER "chapters_frozen_after_activation"
  BEFORE INSERT OR UPDATE OR DELETE ON "chapters"
  FOR EACH ROW EXECUTE FUNCTION "guard_syllabus_content"();
CREATE TRIGGER "topics_frozen_after_activation"
  BEFORE INSERT OR UPDATE OR DELETE ON "topics"
  FOR EACH ROW EXECUTE FUNCTION "guard_syllabus_content"();

-- Row triggers do not fire on TRUNCATE. Reuse the initial migration's guard.
CREATE TRIGGER "boards_no_truncate" BEFORE TRUNCATE ON "boards"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "academic_levels_no_truncate" BEFORE TRUNCATE ON "academic_levels"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "academic_programmes_no_truncate" BEFORE TRUNCATE ON "academic_programmes"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "syllabi_no_truncate" BEFORE TRUNCATE ON "syllabi"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "syllabus_versions_no_truncate" BEFORE TRUNCATE ON "syllabus_versions"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "offerings_no_truncate" BEFORE TRUNCATE ON "offerings"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "chapters_no_truncate" BEFORE TRUNCATE ON "chapters"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "topics_no_truncate" BEFORE TRUNCATE ON "topics"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();

-- -----------------------------------------------------------------------------
-- Runtime role. Catalogue identities and editions are archived or retired, never
-- deleted: no DELETE for the API. Draft subjects, chapters and topics stay deletable
-- (the content trigger refuses it once the edition is sealed).
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studyverse_app') THEN
    REVOKE DELETE, TRUNCATE ON "boards", "academic_levels", "academic_programmes", "syllabi", "syllabus_versions" FROM studyverse_app;
  END IF;
END
$$;

COMMIT;
