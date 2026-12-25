-- Photon Exam Phase 6D: finalizing, archiving and the history of used questions.
-- Additive only.
--
-- Adds a paper's lifecycle, the frozen content of a finalized paper (paper_snapshots),
-- the questions an institution has used (question_usages) and which draft each request to
-- duplicate made (paper_copies). Every paper saved before
-- this migration stays an editable draft, and no earlier use of a question is recorded.
--
-- The whole migration is one transaction.
BEGIN;

-- AlterTable
ALTER TABLE "exam_papers" ADD COLUMN     "archived_at" TIMESTAMPTZ(6),
ADD COLUMN     "finalized_at" TIMESTAMPTZ(6),
ADD COLUMN     "finalized_by_id" UUID,
ADD COLUMN     "status" VARCHAR(16) NOT NULL DEFAULT 'DRAFT';

-- CreateTable
CREATE TABLE "paper_snapshots" (
    "paper_id" UUID NOT NULL,
    "digest" VARCHAR(64) NOT NULL,
    "content" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "paper_snapshots_pkey" PRIMARY KEY ("paper_id")
);

-- CreateTable
CREATE TABLE "paper_copies" (
    "institution_id" UUID NOT NULL,
    "request_key" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "copy_id" UUID NOT NULL,
    "template_dropped" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "paper_copies_pkey" PRIMARY KEY ("institution_id","request_key")
);

-- CreateTable
CREATE TABLE "question_usages" (
    "paper_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "revision_id" UUID NOT NULL,
    "institution_id" UUID NOT NULL,
    "used_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "question_usages_pkey" PRIMARY KEY ("paper_id","item_id")
);

-- CreateIndex
CREATE INDEX "question_usages_institution_id_item_id_used_at_idx" ON "question_usages"("institution_id", "item_id", "used_at");

-- CreateIndex
CREATE INDEX "question_usages_revision_id_item_id_idx" ON "question_usages"("revision_id", "item_id");

-- CreateIndex
CREATE INDEX "exam_papers_finalized_by_id_idx" ON "exam_papers"("finalized_by_id");

-- AddForeignKey
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_finalized_by_id_fkey" FOREIGN KEY ("finalized_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "paper_snapshots" ADD CONSTRAINT "paper_snapshots_paper_id_fkey" FOREIGN KEY ("paper_id") REFERENCES "exam_papers"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "paper_copies" ADD CONSTRAINT "paper_copies_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_usages" ADD CONSTRAINT "question_usages_paper_id_fkey" FOREIGN KEY ("paper_id") REFERENCES "exam_papers"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_usages" ADD CONSTRAINT "question_usages_revision_id_item_id_fkey" FOREIGN KEY ("revision_id", "item_id") REFERENCES "question_revisions"("id", "item_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_usages" ADD CONSTRAINT "question_usages_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- -----------------------------------------------------------------------------
-- Value checks
-- -----------------------------------------------------------------------------
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_paper_status_check" CHECK (
  "status" IN ('DRAFT', 'FINAL', 'ARCHIVED')
  AND ("status" = 'DRAFT') = ("finalized_at" IS NULL)
  AND ("finalized_at" IS NULL) = ("finalized_by_id" IS NULL)
  AND ("status" = 'ARCHIVED') = ("archived_at" IS NOT NULL)
  AND ("status" = 'DRAFT' OR ("presented" > 0 AND length(btrim("title")) > 0))
);
ALTER TABLE "paper_snapshots" ADD CONSTRAINT "paper_snapshot_values_check" CHECK (
  "digest" ~ '^[0-9a-f]{64}$'
  AND jsonb_typeof("content") = 'object'
  AND "content" ? 'v'
);

-- -----------------------------------------------------------------------------
-- A paper starts as a draft. Finalizing it changes nothing but its status; afterwards
-- it can only be archived and restored, and never deleted.
-- -----------------------------------------------------------------------------
CREATE FUNCTION "guard_exam_paper_lifecycle"() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  finalizing CONSTANT text[] := ARRAY['status', 'finalized_at', 'finalized_by_id', 'updated_at'];
  archiving CONSTANT text[] := ARRAY['status', 'archived_at'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'A paper starts as a draft' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'A finalized paper cannot be deleted' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'DRAFT' AND NEW.status = 'DRAFT' THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'DRAFT' AND NEW.status = 'FINAL'
     AND to_jsonb(NEW) - finalizing = to_jsonb(OLD) - finalizing THEN
    RETURN NEW;
  END IF;
  IF (OLD.status, NEW.status) IN (('FINAL', 'ARCHIVED'), ('ARCHIVED', 'FINAL'))
     AND to_jsonb(NEW) - archiving = to_jsonb(OLD) - archiving THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'A finalized paper is immutable' USING ERRCODE = 'integrity_constraint_violation';
END;
$$;
CREATE TRIGGER "exam_papers_lifecycle"
  BEFORE INSERT OR UPDATE OR DELETE ON "exam_papers"
  FOR EACH ROW EXECUTE FUNCTION "guard_exam_paper_lifecycle"();

-- Sections and placements change only with a draft. The paper row is locked, so neither
-- can be written while another transaction finalizes. A discarded draft, already gone
-- when its rows follow, takes them along.
CREATE FUNCTION "guard_paper_content"() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  parent uuid;
  current_status text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.paper_id <> OLD.paper_id THEN
    RAISE EXCEPTION 'Paper content stays in its paper' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  parent := CASE WHEN TG_OP = 'DELETE' THEN OLD.paper_id ELSE NEW.paper_id END;
  SELECT p.status INTO current_status FROM exam_papers p WHERE p.id = parent FOR UPDATE;
  IF current_status <> 'DRAFT' THEN
    RAISE EXCEPTION 'The content of a finalized paper is immutable'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "paper_sections_sealed"
  BEFORE INSERT OR UPDATE OR DELETE ON "paper_sections"
  FOR EACH ROW EXECUTE FUNCTION "guard_paper_content"();
CREATE TRIGGER "paper_placements_sealed"
  BEFORE INSERT OR UPDATE OR DELETE ON "paper_placements"
  FOR EACH ROW EXECUTE FUNCTION "guard_paper_content"();

-- -----------------------------------------------------------------------------
-- The snapshot and the usages belong to a finalized paper and match what it contains.
-- -----------------------------------------------------------------------------
CREATE FUNCTION "guard_paper_snapshot"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM exam_papers p WHERE p.id = NEW.paper_id AND p.status <> 'DRAFT') THEN
    RAISE EXCEPTION 'Only a finalized paper has a snapshot' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "paper_snapshots_scope" BEFORE INSERT ON "paper_snapshots"
  FOR EACH ROW EXECUTE FUNCTION "guard_paper_snapshot"();

CREATE FUNCTION "guard_question_usage"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM exam_papers p
      JOIN paper_placements q ON q.paper_id = p.id AND q.item_id = NEW.item_id AND q.revision_id = NEW.revision_id
     WHERE p.id = NEW.paper_id AND p.status <> 'DRAFT'
       AND p.institution_id = NEW.institution_id AND p.finalized_at = NEW.used_at
  ) THEN
    RAISE EXCEPTION 'A use is recorded only for a question of a finalized paper' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "question_usages_scope" BEFORE INSERT ON "question_usages"
  FOR EACH ROW EXECUTE FUNCTION "guard_question_usage"();

-- Finalizing is all or nothing: when it commits, the paper has its snapshot and one
-- use for each of its questions.
CREATE FUNCTION "check_paper_finalized"() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  placed integer;
BEGIN
  SELECT count(*) INTO placed FROM paper_placements q WHERE q.paper_id = NEW.id;
  IF placed <> NEW.presented
     OR placed <> (SELECT count(*) FROM question_usages u WHERE u.paper_id = NEW.id)
     OR NOT EXISTS (SELECT 1 FROM paper_snapshots s WHERE s.paper_id = NEW.id) THEN
    RAISE EXCEPTION 'A finalized paper needs its snapshot and the use of every question'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "exam_papers_finalized"
  AFTER UPDATE ON "exam_papers"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (OLD.status = 'DRAFT' AND NEW.status <> 'DRAFT')
  EXECUTE FUNCTION "check_paper_finalized"();

-- All are history: written once. Reuse the earlier migrations' guards.
CREATE TRIGGER "paper_snapshots_append_only" BEFORE UPDATE OR DELETE ON "paper_snapshots"
  FOR EACH ROW EXECUTE FUNCTION "forbid_change"();
CREATE TRIGGER "question_usages_append_only" BEFORE UPDATE OR DELETE ON "question_usages"
  FOR EACH ROW EXECUTE FUNCTION "forbid_change"();
CREATE TRIGGER "paper_copies_append_only" BEFORE UPDATE OR DELETE ON "paper_copies"
  FOR EACH ROW EXECUTE FUNCTION "forbid_change"();
-- Row triggers do not fire on TRUNCATE.
CREATE TRIGGER "exam_papers_no_truncate" BEFORE TRUNCATE ON "exam_papers"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "paper_sections_no_truncate" BEFORE TRUNCATE ON "paper_sections"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "paper_placements_no_truncate" BEFORE TRUNCATE ON "paper_placements"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "paper_snapshots_no_truncate" BEFORE TRUNCATE ON "paper_snapshots"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "paper_copies_no_truncate" BEFORE TRUNCATE ON "paper_copies"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "question_usages_no_truncate" BEFORE TRUNCATE ON "question_usages"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studyverse_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON "paper_snapshots", "question_usages", "paper_copies" FROM studyverse_app;
    REVOKE TRUNCATE ON "exam_papers", "paper_sections", "paper_placements" FROM studyverse_app;
  END IF;
END
$$;

COMMIT;
