-- Photon Exam Phase 6B: random question selection. Additive only.
--
-- Adds a record of each random selection (paper_generations), the rules a section was
-- filled by, and a link from a placement to the selection that chose it. Placements
-- and sections saved before this migration keep NULL: picked by hand, no rules.
--
-- The rebuildable projection question_search gains the pinned passage version and the
-- kinds of source cited, so selection can filter and keep passages whole without
-- reading revisions. Only projection rows that have either are rewritten.
--
-- The whole migration is one transaction.
BEGIN;

-- AlterTable
ALTER TABLE "question_search" ADD COLUMN     "passage_id" UUID,
ADD COLUMN     "source_kinds" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "paper_sections" ADD COLUMN     "rules" JSONB;

-- AlterTable
ALTER TABLE "paper_placements" ADD COLUMN     "generation_id" UUID;

-- CreateTable
CREATE TABLE "paper_generations" (
    "id" UUID NOT NULL,
    "institution_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "request_key" UUID NOT NULL,
    "request_hash" VARCHAR(64) NOT NULL,
    "category_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "criteria" JSONB NOT NULL,
    "algorithm" VARCHAR(32) NOT NULL,
    "seed" VARCHAR(64) NOT NULL,
    "candidates_hash" VARCHAR(64) NOT NULL,
    "state" VARCHAR(16) NOT NULL,
    "revision_ids" UUID[],
    "result" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "paper_generations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "paper_generations_institution_id_created_at_idx" ON "paper_generations"("institution_id", "created_at");

-- CreateIndex
CREATE INDEX "paper_generations_created_by_id_idx" ON "paper_generations"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "paper_generations_institution_id_request_key_key" ON "paper_generations"("institution_id", "request_key");

-- CreateIndex
CREATE INDEX "question_search_passage_id_idx" ON "question_search"("passage_id");

-- CreateIndex
CREATE INDEX "paper_placements_generation_id_idx" ON "paper_placements"("generation_id");

-- AddForeignKey
ALTER TABLE "paper_placements" ADD CONSTRAINT "paper_placements_generation_id_fkey" FOREIGN KEY ("generation_id") REFERENCES "paper_generations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "paper_generations" ADD CONSTRAINT "paper_generations_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "paper_generations" ADD CONSTRAINT "paper_generations_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "paper_generations" ADD CONSTRAINT "paper_generations_version_id_category_id_fkey" FOREIGN KEY ("version_id", "category_id") REFERENCES "syllabus_versions"("id", "category_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- -----------------------------------------------------------------------------
-- Fill the projection from the revisions it already mirrors.
-- -----------------------------------------------------------------------------
UPDATE "question_search" s
   SET "passage_id" = r."passage_id",
       "source_kinds" = k."kinds"
  FROM "question_revisions" r
 CROSS JOIN LATERAL (
   SELECT coalesce(array_agg(DISTINCT x."kind"::text ORDER BY x."kind"::text), ARRAY[]::text[]) AS "kinds"
     FROM "question_sources" x WHERE x."revision_id" = r."id"
 ) k
 WHERE r."id" = s."revision_id"
   AND (r."passage_id" IS NOT NULL OR cardinality(k."kinds") > 0);

-- -----------------------------------------------------------------------------
-- Value checks
-- -----------------------------------------------------------------------------
ALTER TABLE "question_search" ADD CONSTRAINT "question_search_source_kinds_check" CHECK (
  "source_kinds" IS NOT NULL
  AND "source_kinds" <@ ARRAY['PYQ', 'TEXTBOOK', 'REFERENCE', 'ORIGINAL', 'OTHER']::text[]
);
ALTER TABLE "paper_sections" ADD CONSTRAINT "paper_section_rules_check" CHECK (
  "rules" IS NULL OR jsonb_typeof("rules") = 'array'
);
ALTER TABLE "paper_generations" ADD CONSTRAINT "paper_generation_values_check" CHECK (
  "state" IN ('SELECTED', 'INFEASIBLE', 'EXHAUSTED')
  AND "revision_ids" IS NOT NULL
  AND cardinality("revision_ids") <= 300
  AND ("state" = 'SELECTED') = (cardinality("revision_ids") > 0)
  AND jsonb_typeof("criteria") = 'object'
  AND jsonb_typeof("result") = 'object'
  AND "request_hash" ~ '^[0-9a-f]{64}$'
  AND "candidates_hash" ~ '^[0-9a-f]{64}$'
);

-- -----------------------------------------------------------------------------
-- A placement may name only a selection of its own institution, category and edition
-- that really chose that revision. A selection never changes once recorded.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "guard_paper_placement"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM exam_papers p JOIN question_revisions r
    ON r.category_id=p.category_id AND r.syllabus_version_id=p.version_id
    WHERE r.id=NEW.revision_id AND p.id=NEW.paper_id) THEN
   RAISE EXCEPTION 'Question placement outside paper syllabus' USING ERRCODE='23514';
 END IF;
 IF NEW.generation_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM exam_papers p JOIN paper_generations g
    ON g.institution_id=p.institution_id AND g.category_id=p.category_id AND g.version_id=p.version_id
    WHERE p.id=NEW.paper_id AND g.id=NEW.generation_id AND NEW.revision_id=ANY(g.revision_ids)) THEN
   RAISE EXCEPTION 'Question placement does not match its random selection' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

CREATE TRIGGER "paper_generations_immutable"
  BEFORE UPDATE ON "paper_generations"
  FOR EACH ROW EXECUTE FUNCTION "forbid_question_record_change"();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studyverse_app') THEN
    REVOKE UPDATE, TRUNCATE ON "paper_generations" FROM studyverse_app;
  END IF;
END
$$;

COMMIT;
