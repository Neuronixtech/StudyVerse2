-- Photon Exam Phase 6C: Photon Expert examination templates. Additive only.
--
-- Adds templates (exam_blueprints), their numbered versions and sections, and a link
-- from a paper to the published version it was copied from. Papers saved before this
-- migration keep no template and an empty list of changes.
--
-- The whole migration is one transaction.
BEGIN;

-- AlterTable
ALTER TABLE "exam_papers" ADD COLUMN     "blueprint_version_id" UUID,
ADD COLUMN     "changes" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "exam_blueprints" (
    "id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "edit" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "exam_blueprints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "blueprint_versions" (
    "id" UUID NOT NULL,
    "blueprint_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "state" VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
    "description" TEXT NOT NULL DEFAULT '',
    "source" TEXT NOT NULL DEFAULT '',
    "subjects" UUID[],
    "minutes" INTEGER,
    "instructions" TEXT NOT NULL DEFAULT '',
    "maximum" INTEGER,
    "presented" INTEGER NOT NULL DEFAULT 0,
    "to_answer" INTEGER NOT NULL DEFAULT 0,
    "total" INTEGER NOT NULL DEFAULT 0,
    "edit" INTEGER NOT NULL DEFAULT 1,
    "digest" VARCHAR(64),
    "unresolved" JSONB NOT NULL DEFAULT '[]',
    "created_by_id" UUID NOT NULL,
    "edited_by_id" UUID NOT NULL,
    "published_by_id" UUID,
    "retired_by_id" UUID,
    "retire_reason" VARCHAR(1000),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "published_at" TIMESTAMPTZ(6),
    "retired_at" TIMESTAMPTZ(6),

    CONSTRAINT "blueprint_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "blueprint_sections" (
    "blueprint_version_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "instructions" TEXT NOT NULL,
    "offering_id" UUID,
    "format" VARCHAR(16),
    "marks" INTEGER NOT NULL,
    "negative" INTEGER NOT NULL,
    "answer_count" INTEGER,
    "rules" JSONB NOT NULL,

    CONSTRAINT "blueprint_sections_pkey" PRIMARY KEY ("blueprint_version_id","position")
);

-- CreateIndex
CREATE INDEX "exam_blueprints_created_by_id_idx" ON "exam_blueprints"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "exam_blueprints_category_id_name_key" ON "exam_blueprints"("category_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "exam_blueprints_id_category_id_key" ON "exam_blueprints"("id", "category_id");

-- CreateIndex
CREATE INDEX "blueprint_versions_state_category_id_published_at_idx" ON "blueprint_versions"("state", "category_id", "published_at");

-- CreateIndex
CREATE INDEX "blueprint_versions_version_id_category_id_idx" ON "blueprint_versions"("version_id", "category_id");

-- CreateIndex
CREATE INDEX "blueprint_versions_created_by_id_idx" ON "blueprint_versions"("created_by_id");

-- CreateIndex
CREATE INDEX "blueprint_versions_edited_by_id_idx" ON "blueprint_versions"("edited_by_id");

-- CreateIndex
CREATE INDEX "blueprint_versions_published_by_id_idx" ON "blueprint_versions"("published_by_id");

-- CreateIndex
CREATE INDEX "blueprint_versions_retired_by_id_idx" ON "blueprint_versions"("retired_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "blueprint_versions_blueprint_id_number_key" ON "blueprint_versions"("blueprint_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "blueprint_versions_id_category_id_version_id_key" ON "blueprint_versions"("id", "category_id", "version_id");

-- CreateIndex
CREATE INDEX "exam_papers_blueprint_version_id_idx" ON "exam_papers"("blueprint_version_id");

-- AddForeignKey
ALTER TABLE "exam_blueprints" ADD CONSTRAINT "exam_blueprints_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "exam_categories"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "exam_blueprints" ADD CONSTRAINT "exam_blueprints_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "blueprint_versions" ADD CONSTRAINT "blueprint_versions_blueprint_id_category_id_fkey" FOREIGN KEY ("blueprint_id", "category_id") REFERENCES "exam_blueprints"("id", "category_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "blueprint_versions" ADD CONSTRAINT "blueprint_versions_version_id_category_id_fkey" FOREIGN KEY ("version_id", "category_id") REFERENCES "syllabus_versions"("id", "category_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "blueprint_versions" ADD CONSTRAINT "blueprint_versions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "blueprint_versions" ADD CONSTRAINT "blueprint_versions_edited_by_id_fkey" FOREIGN KEY ("edited_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "blueprint_versions" ADD CONSTRAINT "blueprint_versions_published_by_id_fkey" FOREIGN KEY ("published_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "blueprint_versions" ADD CONSTRAINT "blueprint_versions_retired_by_id_fkey" FOREIGN KEY ("retired_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "blueprint_sections" ADD CONSTRAINT "blueprint_sections_blueprint_version_id_fkey" FOREIGN KEY ("blueprint_version_id") REFERENCES "blueprint_versions"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_blueprint_version_id_category_id_version_id_fkey" FOREIGN KEY ("blueprint_version_id", "category_id", "version_id") REFERENCES "blueprint_versions"("id", "category_id", "version_id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- One draft and one published version of a template at a time.
CREATE UNIQUE INDEX "blueprint_version_one_draft" ON "blueprint_versions"("blueprint_id") WHERE "state" = 'DRAFT';
CREATE UNIQUE INDEX "blueprint_version_one_published" ON "blueprint_versions"("blueprint_id") WHERE "state" = 'PUBLISHED';

-- -----------------------------------------------------------------------------
-- Value checks
-- -----------------------------------------------------------------------------
ALTER TABLE "exam_blueprints" ADD CONSTRAINT "exam_blueprint_name_check" CHECK (
  length(btrim("name")) > 0
);
ALTER TABLE "blueprint_versions" ADD CONSTRAINT "blueprint_version_values_check" CHECK (
  "number" > 0
  AND "edit" > 0
  AND "subjects" IS NOT NULL
  AND ("minutes" IS NULL OR "minutes" BETWEEN 1 AND 10080)
  AND ("maximum" IS NULL OR "maximum" BETWEEN 1 AND 300000000)
  AND "presented" BETWEEN 0 AND 300
  AND "to_answer" BETWEEN 0 AND "presented"
  AND "total" BETWEEN 0 AND 300000000
  AND jsonb_typeof("unresolved") = 'array'
);
-- What a state requires. Published content is complete and adds up.
ALTER TABLE "blueprint_versions" ADD CONSTRAINT "blueprint_version_state_check" CHECK (
  "state" IN ('DRAFT', 'PUBLISHED', 'RETIRED')
  AND ("state" = 'DRAFT') = ("published_at" IS NULL)
  AND ("published_at" IS NULL) = ("published_by_id" IS NULL)
  AND ("published_at" IS NULL) = ("digest" IS NULL)
  AND ("state" = 'RETIRED') = ("retired_at" IS NOT NULL)
  AND ("retired_at" IS NULL) = ("retired_by_id" IS NULL)
  AND ("retired_at" IS NULL) = ("retire_reason" IS NULL)
  AND ("digest" IS NULL OR "digest" ~ '^[0-9a-f]{64}$')
  AND ("state" = 'DRAFT' OR (
    "maximum" IS NOT NULL AND "maximum" = "total" AND "minutes" IS NOT NULL
    AND "to_answer" > 0 AND length(btrim("source")) > 0
    -- Nothing copied from another edition still waits for a decision.
    AND "unresolved" = '[]'::jsonb
  ))
);
ALTER TABLE "blueprint_sections" ADD CONSTRAINT "blueprint_section_values_check" CHECK (
  "position" BETWEEN 0 AND 99
  AND "marks" BETWEEN 1 AND 1000000
  AND "negative" BETWEEN 0 AND 1000000
  AND ("answer_count" IS NULL OR "answer_count" BETWEEN 1 AND 300)
  AND jsonb_typeof("rules") = 'array'
);
-- Only a paper copied from a template can differ from one.
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_paper_changes_check" CHECK (
  "changes" IS NOT NULL
  AND "changes" <@ ARRAY['SUBJECTS', 'DURATION', 'INSTRUCTIONS', 'SECTIONS', 'QUANTITIES', 'MARKS',
    'OPTIONAL', 'DIFFICULTY', 'RULES', 'QUESTIONS']::text[]
  AND ("blueprint_version_id" IS NOT NULL OR cardinality("changes") = 0)
);

-- -----------------------------------------------------------------------------
-- A version changes only as a draft. Publishing seals it; retiring records who, when
-- and why, and nothing else.
-- -----------------------------------------------------------------------------
CREATE FUNCTION "guard_blueprint_version"() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  sealing CONSTANT text[] := ARRAY['state', 'retired_at', 'retired_by_id', 'retire_reason', 'updated_at'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'DRAFT' THEN
      RAISE EXCEPTION 'A blueprint version starts as a draft' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.state <> 'DRAFT' THEN
      RAISE EXCEPTION 'A published blueprint version cannot be deleted' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF (NEW.id, NEW.blueprint_id, NEW.category_id, NEW.version_id, NEW.number, NEW.created_by_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.blueprint_id, OLD.category_id, OLD.version_id, OLD.number, OLD.created_by_id, OLD.created_at) THEN
    RAISE EXCEPTION 'A blueprint version keeps its identity' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.state = 'DRAFT' THEN
    IF NEW.state = 'RETIRED' THEN
      RAISE EXCEPTION 'Only a published blueprint version can be retired' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF NEW.state = 'PUBLISHED' AND NOT EXISTS (
      SELECT 1 FROM blueprint_sections s WHERE s.blueprint_version_id = NEW.id
    ) THEN
      RAISE EXCEPTION 'A blueprint version needs a section to be published' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.state = 'PUBLISHED' AND NEW.state = 'RETIRED'
     AND to_jsonb(NEW) - sealing = to_jsonb(OLD) - sealing THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'A % blueprint version is immutable', lower(OLD.state) USING ERRCODE = 'integrity_constraint_violation';
END;
$$;
CREATE TRIGGER "blueprint_versions_sealed"
  BEFORE INSERT OR UPDATE OR DELETE ON "blueprint_versions"
  FOR EACH ROW EXECUTE FUNCTION "guard_blueprint_version"();

-- Sections change only with a draft. The version row is locked, so a section cannot be
-- written while another transaction publishes. A discarded draft takes its sections along.
CREATE FUNCTION "guard_blueprint_section"() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  parent uuid;
  current_state text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.blueprint_version_id <> OLD.blueprint_version_id THEN
    RAISE EXCEPTION 'A blueprint section stays in its version' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  parent := CASE WHEN TG_OP = 'DELETE' THEN OLD.blueprint_version_id ELSE NEW.blueprint_version_id END;
  SELECT v.state INTO current_state FROM blueprint_versions v WHERE v.id = parent FOR UPDATE;
  IF current_state <> 'DRAFT' THEN
    RAISE EXCEPTION 'Sections of a % blueprint version are immutable', lower(current_state)
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "blueprint_sections_sealed"
  BEFORE INSERT OR UPDATE OR DELETE ON "blueprint_sections"
  FOR EACH ROW EXECUTE FUNCTION "guard_blueprint_section"();

-- Row triggers do not fire on TRUNCATE. Reuse the initial migration's guard.
CREATE TRIGGER "blueprint_versions_no_truncate" BEFORE TRUNCATE ON "blueprint_versions"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "blueprint_sections_no_truncate" BEFORE TRUNCATE ON "blueprint_sections"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();

-- -----------------------------------------------------------------------------
-- A paper starts from a published version and keeps naming the one it started from.
-- -----------------------------------------------------------------------------
CREATE FUNCTION "guard_exam_paper_blueprint"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.blueprint_version_id IS DISTINCT FROM OLD.blueprint_version_id THEN
      RAISE EXCEPTION 'A paper keeps the template it started from' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  ELSIF NEW.blueprint_version_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM blueprint_versions v WHERE v.id = NEW.blueprint_version_id AND v.state = 'PUBLISHED'
  ) THEN
    RAISE EXCEPTION 'A paper can start only from a published template' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "exam_papers_blueprint"
  BEFORE INSERT OR UPDATE ON "exam_papers"
  FOR EACH ROW EXECUTE FUNCTION "guard_exam_paper_blueprint"();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studyverse_app') THEN
    REVOKE TRUNCATE ON "exam_blueprints", "blueprint_versions", "blueprint_sections" FROM studyverse_app;
  END IF;
END
$$;

COMMIT;
