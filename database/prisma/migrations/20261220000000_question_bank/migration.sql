-- Photon Exam Phase 5: the central question bank. Additive only.
--
-- Extends question_bank_items (the existing bank identity) with a cohort, a fixed exam
-- category and pointers to its revisions, and adds versioned question revisions with
-- their options, private answer and solution, sources, shared passages, media
-- references, an append-only history and a rebuildable search projection.
--
-- Existing rows become cohort LEGACY and keep every value: the legacy columns type and
-- prompt become nullable only so that Photon rows can leave them empty, and a CHECK
-- still requires both for LEGACY rows. No existing row is changed by this migration.
--
-- Rules Prisma cannot express follow the generated DDL: CHECK constraints, partial
-- unique indexes, search indexes, lifecycle and immutability triggers, truncate guards
-- and narrowed privileges. The whole migration is one transaction.
BEGIN;

-- AlterTable
ALTER TABLE "question_bank_items" ADD COLUMN     "archived_at" TIMESTAMPTZ(6),
ADD COLUMN     "category_id" UUID,
ADD COLUMN     "cohort" VARCHAR(16) NOT NULL DEFAULT 'LEGACY',
ADD COLUMN     "created_by_id" UUID,
ADD COLUMN     "current_revision_id" UUID,
ADD COLUMN     "edit" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "head_revision_id" UUID,
ALTER COLUMN "type" DROP NOT NULL,
ALTER COLUMN "prompt" DROP NOT NULL;

-- CreateTable
CREATE TABLE "question_revisions" (
    "id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "state" VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
    "syllabus_version_id" UUID NOT NULL,
    "offering_id" UUID NOT NULL,
    "chapter_id" UUID,
    "topic_id" UUID,
    "format" VARCHAR(16) NOT NULL,
    "structures" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "difficulty" VARCHAR(8),
    "language" VARCHAR(8) NOT NULL DEFAULT 'en',
    "body" JSONB NOT NULL,
    "marks" DECIMAL(5,2),
    "negative_marks" DECIMAL(5,2),
    "passage_id" UUID,
    "passage_order" INTEGER,
    "search_text" TEXT NOT NULL DEFAULT '',
    "digest" CHAR(64),
    "edit" INTEGER NOT NULL DEFAULT 0,
    "author_id" UUID NOT NULL,
    "editor_id" UUID NOT NULL,
    "based_on_id" UUID,
    "submitted_at" TIMESTAMPTZ(6),
    "approved_by_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "published_by_id" UUID,
    "published_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "question_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "question_options" (
    "revision_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "side" VARCHAR(8) NOT NULL DEFAULT 'CHOICE',
    "position" INTEGER NOT NULL,
    "body" JSONB NOT NULL,

    CONSTRAINT "question_options_pkey" PRIMARY KEY ("revision_id","id")
);

-- CreateTable
CREATE TABLE "question_secrets" (
    "revision_id" UUID NOT NULL,
    "answer" JSONB,
    "solution" JSONB,

    CONSTRAINT "question_secrets_pkey" PRIMARY KEY ("revision_id")
);

-- CreateTable
CREATE TABLE "question_sources" (
    "id" UUID NOT NULL,
    "revision_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "exam_name" VARCHAR(160),
    "exam_year" INTEGER,
    "exam_session" VARCHAR(64),
    "reference" VARCHAR(300),
    "original_id" VARCHAR(120),

    CONSTRAINT "question_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "question_passages" (
    "id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "category_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "language" VARCHAR(8) NOT NULL DEFAULT 'en',
    "body" JSONB NOT NULL,
    "search_text" TEXT NOT NULL DEFAULT '',
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "question_passages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_assets" (
    "id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "mime_type" VARCHAR(32) NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "storage_key" VARCHAR(200) NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "question_revision_assets" (
    "revision_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "usage" VARCHAR(10) NOT NULL,
    "category_id" UUID NOT NULL,

    CONSTRAINT "question_revision_assets_pkey" PRIMARY KEY ("revision_id","asset_id","usage")
);

-- CreateTable
CREATE TABLE "question_passage_assets" (
    "passage_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,

    CONSTRAINT "question_passage_assets_pkey" PRIMARY KEY ("passage_id","asset_id")
);

-- CreateTable
CREATE TABLE "question_events" (
    "id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "revision_id" UUID,
    "action" VARCHAR(24) NOT NULL,
    "actor_id" UUID NOT NULL,
    "reason" VARCHAR(500),
    "digest" CHAR(64),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "question_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "question_search" (
    "item_id" UUID NOT NULL,
    "revision_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "syllabus_version_id" UUID NOT NULL,
    "offering_id" UUID NOT NULL,
    "chapter_id" UUID,
    "topic_id" UUID,
    "format" VARCHAR(16) NOT NULL,
    "structures" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "difficulty" VARCHAR(8) NOT NULL,
    "language" VARCHAR(8) NOT NULL,
    "pyq_keys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "search_text" TEXT NOT NULL DEFAULT '',
    "sample_key" INTEGER NOT NULL,
    "published_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "question_search_pkey" PRIMARY KEY ("item_id")
);

-- CreateIndex
CREATE INDEX "question_revisions_item_id_category_id_idx" ON "question_revisions"("item_id", "category_id");

-- CreateIndex
CREATE INDEX "question_revisions_syllabus_version_id_category_id_idx" ON "question_revisions"("syllabus_version_id", "category_id");

-- CreateIndex
CREATE INDEX "question_revisions_offering_id_syllabus_version_id_idx" ON "question_revisions"("offering_id", "syllabus_version_id");

-- CreateIndex
CREATE INDEX "question_revisions_chapter_id_offering_id_idx" ON "question_revisions"("chapter_id", "offering_id");

-- CreateIndex
CREATE INDEX "question_revisions_topic_id_chapter_id_idx" ON "question_revisions"("topic_id", "chapter_id");

-- CreateIndex
CREATE INDEX "question_revisions_passage_id_category_id_idx" ON "question_revisions"("passage_id", "category_id");

-- CreateIndex
CREATE INDEX "question_revisions_category_id_state_offering_id_chapter_id_idx" ON "question_revisions"("category_id", "state", "offering_id", "chapter_id", "topic_id");

-- CreateIndex
CREATE INDEX "question_revisions_author_id_idx" ON "question_revisions"("author_id");

-- CreateIndex
CREATE INDEX "question_revisions_editor_id_idx" ON "question_revisions"("editor_id");

-- CreateIndex
CREATE INDEX "question_revisions_approved_by_id_idx" ON "question_revisions"("approved_by_id");

-- CreateIndex
CREATE INDEX "question_revisions_published_by_id_idx" ON "question_revisions"("published_by_id");

-- CreateIndex
CREATE INDEX "question_revisions_based_on_id_idx" ON "question_revisions"("based_on_id");

-- CreateIndex
CREATE UNIQUE INDEX "question_revisions_item_id_number_key" ON "question_revisions"("item_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "question_revisions_id_item_id_key" ON "question_revisions"("id", "item_id");

-- CreateIndex
CREATE UNIQUE INDEX "question_revisions_id_category_id_key" ON "question_revisions"("id", "category_id");

-- CreateIndex
CREATE UNIQUE INDEX "question_options_revision_id_side_position_key" ON "question_options"("revision_id", "side", "position");

-- CreateIndex
CREATE INDEX "question_sources_kind_exam_name_exam_year_idx" ON "question_sources"("kind", "exam_name", "exam_year");

-- CreateIndex
CREATE UNIQUE INDEX "question_sources_revision_id_position_key" ON "question_sources"("revision_id", "position");

-- CreateIndex
CREATE INDEX "question_passages_category_id_created_at_idx" ON "question_passages"("category_id", "created_at");

-- CreateIndex
CREATE INDEX "question_passages_created_by_id_idx" ON "question_passages"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "question_passages_family_id_number_key" ON "question_passages"("family_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "question_passages_id_category_id_key" ON "question_passages"("id", "category_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_assets_storage_key_key" ON "media_assets"("storage_key");

-- CreateIndex
CREATE INDEX "media_assets_category_id_sha256_idx" ON "media_assets"("category_id", "sha256");

-- CreateIndex
CREATE INDEX "media_assets_uploaded_by_id_idx" ON "media_assets"("uploaded_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_assets_id_category_id_key" ON "media_assets"("id", "category_id");

-- CreateIndex
CREATE INDEX "question_revision_assets_revision_id_category_id_idx" ON "question_revision_assets"("revision_id", "category_id");

-- CreateIndex
CREATE INDEX "question_revision_assets_asset_id_category_id_idx" ON "question_revision_assets"("asset_id", "category_id");

-- CreateIndex
CREATE INDEX "question_passage_assets_passage_id_category_id_idx" ON "question_passage_assets"("passage_id", "category_id");

-- CreateIndex
CREATE INDEX "question_passage_assets_asset_id_category_id_idx" ON "question_passage_assets"("asset_id", "category_id");

-- CreateIndex
CREATE INDEX "question_events_item_id_created_at_idx" ON "question_events"("item_id", "created_at");

-- CreateIndex
CREATE INDEX "question_events_revision_id_item_id_idx" ON "question_events"("revision_id", "item_id");

-- CreateIndex
CREATE INDEX "question_events_actor_id_idx" ON "question_events"("actor_id");

-- CreateIndex
CREATE UNIQUE INDEX "question_search_revision_id_key" ON "question_search"("revision_id");

-- CreateIndex
CREATE INDEX "question_search_category_id_published_at_item_id_idx" ON "question_search"("category_id", "published_at" DESC, "item_id");

-- CreateIndex
CREATE INDEX "question_search_category_id_syllabus_version_id_offering_id_idx" ON "question_search"("category_id", "syllabus_version_id", "offering_id", "chapter_id", "topic_id");

-- CreateIndex
CREATE INDEX "question_search_category_id_difficulty_format_idx" ON "question_search"("category_id", "difficulty", "format");

-- CreateIndex
CREATE INDEX "question_search_category_id_sample_key_idx" ON "question_search"("category_id", "sample_key");

-- CreateIndex
CREATE UNIQUE INDEX "question_search_revision_id_item_id_key" ON "question_search"("revision_id", "item_id");

-- CreateIndex
CREATE INDEX "question_bank_items_cohort_category_id_is_archived_updated__idx" ON "question_bank_items"("cohort", "category_id", "is_archived", "updated_at");

-- CreateIndex
CREATE INDEX "question_bank_items_created_by_id_idx" ON "question_bank_items"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "question_bank_items_id_category_id_key" ON "question_bank_items"("id", "category_id");

-- CreateIndex
CREATE UNIQUE INDEX "question_bank_items_current_revision_id_key" ON "question_bank_items"("current_revision_id");

-- CreateIndex
CREATE UNIQUE INDEX "question_bank_items_head_revision_id_key" ON "question_bank_items"("head_revision_id");

-- AddForeignKey
ALTER TABLE "question_bank_items" ADD CONSTRAINT "question_bank_items_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "exam_categories"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_bank_items" ADD CONSTRAINT "question_bank_items_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_bank_items" ADD CONSTRAINT "question_bank_items_current_revision_id_id_fkey" FOREIGN KEY ("current_revision_id", "id") REFERENCES "question_revisions"("id", "item_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_bank_items" ADD CONSTRAINT "question_bank_items_head_revision_id_id_fkey" FOREIGN KEY ("head_revision_id", "id") REFERENCES "question_revisions"("id", "item_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_revisions" ADD CONSTRAINT "question_revisions_item_id_category_id_fkey" FOREIGN KEY ("item_id", "category_id") REFERENCES "question_bank_items"("id", "category_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_revisions" ADD CONSTRAINT "question_revisions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "exam_categories"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_revisions" ADD CONSTRAINT "question_revisions_syllabus_version_id_category_id_fkey" FOREIGN KEY ("syllabus_version_id", "category_id") REFERENCES "syllabus_versions"("id", "category_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_revisions" ADD CONSTRAINT "question_revisions_offering_id_syllabus_version_id_fkey" FOREIGN KEY ("offering_id", "syllabus_version_id") REFERENCES "offerings"("id", "syllabus_version_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_revisions" ADD CONSTRAINT "question_revisions_chapter_id_offering_id_fkey" FOREIGN KEY ("chapter_id", "offering_id") REFERENCES "chapters"("id", "offering_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_revisions" ADD CONSTRAINT "question_revisions_topic_id_chapter_id_fkey" FOREIGN KEY ("topic_id", "chapter_id") REFERENCES "topics"("id", "chapter_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_revisions" ADD CONSTRAINT "question_revisions_passage_id_category_id_fkey" FOREIGN KEY ("passage_id", "category_id") REFERENCES "question_passages"("id", "category_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_revisions" ADD CONSTRAINT "question_revisions_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_revisions" ADD CONSTRAINT "question_revisions_editor_id_fkey" FOREIGN KEY ("editor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_revisions" ADD CONSTRAINT "question_revisions_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_revisions" ADD CONSTRAINT "question_revisions_published_by_id_fkey" FOREIGN KEY ("published_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_revisions" ADD CONSTRAINT "question_revisions_based_on_id_fkey" FOREIGN KEY ("based_on_id") REFERENCES "question_revisions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_options" ADD CONSTRAINT "question_options_revision_id_fkey" FOREIGN KEY ("revision_id") REFERENCES "question_revisions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_secrets" ADD CONSTRAINT "question_secrets_revision_id_fkey" FOREIGN KEY ("revision_id") REFERENCES "question_revisions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_sources" ADD CONSTRAINT "question_sources_revision_id_fkey" FOREIGN KEY ("revision_id") REFERENCES "question_revisions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_passages" ADD CONSTRAINT "question_passages_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "exam_categories"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_passages" ADD CONSTRAINT "question_passages_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "exam_categories"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_revision_assets" ADD CONSTRAINT "question_revision_assets_revision_id_category_id_fkey" FOREIGN KEY ("revision_id", "category_id") REFERENCES "question_revisions"("id", "category_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_revision_assets" ADD CONSTRAINT "question_revision_assets_asset_id_category_id_fkey" FOREIGN KEY ("asset_id", "category_id") REFERENCES "media_assets"("id", "category_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_passage_assets" ADD CONSTRAINT "question_passage_assets_passage_id_category_id_fkey" FOREIGN KEY ("passage_id", "category_id") REFERENCES "question_passages"("id", "category_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_passage_assets" ADD CONSTRAINT "question_passage_assets_asset_id_category_id_fkey" FOREIGN KEY ("asset_id", "category_id") REFERENCES "media_assets"("id", "category_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_events" ADD CONSTRAINT "question_events_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "question_bank_items"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_events" ADD CONSTRAINT "question_events_revision_id_item_id_fkey" FOREIGN KEY ("revision_id", "item_id") REFERENCES "question_revisions"("id", "item_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_events" ADD CONSTRAINT "question_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_search" ADD CONSTRAINT "question_search_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "question_bank_items"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_search" ADD CONSTRAINT "question_search_revision_id_item_id_fkey" FOREIGN KEY ("revision_id", "item_id") REFERENCES "question_revisions"("id", "item_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "question_search" ADD CONSTRAINT "question_search_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "exam_categories"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- -----------------------------------------------------------------------------
-- Value and state checks
-- -----------------------------------------------------------------------------
ALTER TABLE "question_bank_items" ADD CONSTRAINT "question_bank_items_cohort_check" CHECK (
  ("cohort" = 'LEGACY' AND "type" IS NOT NULL AND "prompt" IS NOT NULL
     AND "category_id" IS NULL AND "current_revision_id" IS NULL AND "head_revision_id" IS NULL)
  OR ("cohort" = 'PHOTON' AND "category_id" IS NOT NULL AND "created_by_id" IS NOT NULL
     AND "type" IS NULL AND "prompt" IS NULL AND "explanation" IS NULL)
);
ALTER TABLE "question_bank_items" ADD CONSTRAINT "question_bank_items_archive_check" CHECK (
  "edit" >= 0 AND ("cohort" = 'LEGACY' OR "is_archived" = ("archived_at" IS NOT NULL))
);

ALTER TABLE "question_revisions" ADD CONSTRAINT "question_revisions_values_check" CHECK (
  "number" > 0 AND "edit" >= 0
  AND "state" IN ('DRAFT', 'IN_REVIEW', 'APPROVED', 'PUBLISHED', 'SUPERSEDED', 'DISCARDED')
  AND "format" IN ('SINGLE', 'MULTIPLE', 'NUMERICAL', 'BLANK', 'MATCH', 'DESCRIPTIVE')
  AND "structures" IS NOT NULL AND cardinality("structures") <= 6
  AND "structures" <@ ARRAY['ASSERTION_REASON', 'STATEMENT', 'DIAGRAM', 'PASSAGE', 'CASE_STUDY', 'GRAPH']::text[]
  AND ("difficulty" IS NULL OR "difficulty" IN ('EASY', 'MEDIUM', 'HARD'))
  AND "language" IN ('en', 'hi', 'kn')
  AND jsonb_typeof("body") = 'object'
  AND ("marks" IS NULL OR "marks" > 0)
  AND ("negative_marks" IS NULL OR "negative_marks" >= 0)
  AND ("topic_id" IS NULL OR "chapter_id" IS NOT NULL)
  AND ("passage_order" IS NULL OR ("passage_id" IS NOT NULL AND "passage_order" > 0))
  AND ("digest" IS NULL OR "digest" ~ '^[0-9a-f]{64}$')
);
-- Review and publication facts exist exactly in the states that need them.
ALTER TABLE "question_revisions" ADD CONSTRAINT "question_revisions_workflow_check" CHECK (
  ("state" IN ('IN_REVIEW', 'APPROVED', 'PUBLISHED', 'SUPERSEDED')) = ("digest" IS NOT NULL AND "submitted_at" IS NOT NULL)
  AND ("state" IN ('APPROVED', 'PUBLISHED', 'SUPERSEDED')) = ("approved_by_id" IS NOT NULL AND "approved_at" IS NOT NULL)
  AND ("state" IN ('PUBLISHED', 'SUPERSEDED')) = ("published_by_id" IS NOT NULL AND "published_at" IS NOT NULL)
  AND ("state" NOT IN ('IN_REVIEW', 'APPROVED', 'PUBLISHED', 'SUPERSEDED')
       OR ("difficulty" IS NOT NULL AND "chapter_id" IS NOT NULL))
);
ALTER TABLE "question_options" ADD CONSTRAINT "question_options_values_check" CHECK (
  "side" IN ('CHOICE', 'LEFT', 'RIGHT') AND "position" >= 0 AND jsonb_typeof("body") = 'object'
);
ALTER TABLE "question_secrets" ADD CONSTRAINT "question_secrets_values_check" CHECK (
  ("answer" IS NOT NULL OR "solution" IS NOT NULL)
  AND ("answer" IS NULL OR jsonb_typeof("answer") = 'object')
  AND ("solution" IS NULL OR jsonb_typeof("solution") = 'object')
);
ALTER TABLE "question_sources" ADD CONSTRAINT "question_sources_values_check" CHECK (
  "position" >= 0
  AND "kind" IN ('PYQ', 'TEXTBOOK', 'REFERENCE', 'ORIGINAL', 'OTHER')
  AND ("exam_year" IS NULL OR "exam_year" BETWEEN 1950 AND 2100)
  AND ("kind" <> 'PYQ' OR (btrim(coalesce("exam_name", '')) <> '' AND "exam_year" IS NOT NULL))
  AND ("exam_name" IS NULL OR btrim("exam_name") <> '')
);
ALTER TABLE "question_passages" ADD CONSTRAINT "question_passages_values_check" CHECK (
  "number" > 0 AND btrim("title") <> '' AND "language" IN ('en', 'hi', 'kn')
  AND jsonb_typeof("body") = 'object'
);
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_values_check" CHECK (
  "sha256" ~ '^[0-9a-f]{64}$'
  AND "mime_type" IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')
  AND "byte_size" > 0 AND "byte_size" <= 5242880
  AND "width" BETWEEN 1 AND 10000 AND "height" BETWEEN 1 AND 10000
  AND "storage_key" ~ '^[a-z0-9/_.-]{1,200}$'
);
ALTER TABLE "question_revision_assets" ADD CONSTRAINT "question_revision_assets_usage_check"
  CHECK ("usage" IN ('PROMPT', 'SOLUTION'));
ALTER TABLE "question_events" ADD CONSTRAINT "question_events_action_check" CHECK (
  "action" IN ('CREATED', 'EDITED', 'SUBMITTED', 'APPROVED', 'REJECTED', 'PUBLISHED',
               'SUPERSEDED', 'REVISION_STARTED', 'DUPLICATED', 'DISCARDED', 'ARCHIVED', 'RESTORED')
  AND ("digest" IS NULL OR "digest" ~ '^[0-9a-f]{64}$')
);
ALTER TABLE "question_search" ADD CONSTRAINT "question_search_values_check" CHECK (
  "structures" IS NOT NULL AND "pyq_keys" IS NOT NULL AND cardinality("pyq_keys") <= 60
  AND "difficulty" IN ('EASY', 'MEDIUM', 'HARD')
);

-- -----------------------------------------------------------------------------
-- Partial unique indexes and search indexes
-- -----------------------------------------------------------------------------
-- At most one open (editable or under review) revision per question.
CREATE UNIQUE INDEX "question_revisions_one_open"
  ON "question_revisions" ("item_id") WHERE "state" IN ('DRAFT', 'IN_REVIEW', 'APPROVED');
-- At most one published revision per question: the one institutions see.
CREATE UNIQUE INDEX "question_revisions_one_published"
  ON "question_revisions" ("item_id") WHERE "state" = 'PUBLISHED';
-- Language-neutral word search ('simple' keeps Hindi and Kannada words as written).
CREATE INDEX "question_revisions_search_idx"
  ON "question_revisions" USING gin (to_tsvector('simple', "search_text"));
CREATE INDEX "question_search_text_idx"
  ON "question_search" USING gin (to_tsvector('simple', "search_text"));
CREATE INDEX "question_search_structures_idx" ON "question_search" USING gin ("structures");
CREATE INDEX "question_search_pyq_idx" ON "question_search" USING gin ("pyq_keys");

-- -----------------------------------------------------------------------------
-- Question identity: the cohort and category never change, and a Photon question is
-- never deleted (archive it). The current revision must be the published one.
-- -----------------------------------------------------------------------------
CREATE FUNCTION "guard_question_item"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."cohort" = 'PHOTON' THEN
      RAISE EXCEPTION 'Question % cannot be deleted: archive it instead', OLD."id"
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND (
       NEW."cohort" IS DISTINCT FROM OLD."cohort"
       OR NEW."category_id" IS DISTINCT FROM OLD."category_id"
       OR NEW."created_by_id" IS DISTINCT FROM OLD."created_by_id"
       OR NEW."created_at" IS DISTINCT FROM OLD."created_at") THEN
    RAISE EXCEPTION 'Question % cannot change its cohort, category or creation record', OLD."id"
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."current_revision_id" IS NOT NULL AND NEW."current_revision_id" IS NULL THEN
    RAISE EXCEPTION 'Question % cannot lose its published revision', OLD."id"
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "question_bank_items_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "question_bank_items"
  FOR EACH ROW EXECUTE FUNCTION "guard_question_item"();

-- -----------------------------------------------------------------------------
-- Revisions: content changes only while DRAFT; state moves only along the workflow;
-- published and later revisions are immutable; nothing is deleted.
-- -----------------------------------------------------------------------------
CREATE FUNCTION "guard_question_revision"() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  "cohort" text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Question revision % cannot be deleted', OLD."id"
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT i."cohort" INTO "cohort" FROM "question_bank_items" i WHERE i."id" = NEW."item_id";
    IF "cohort" IS DISTINCT FROM 'PHOTON' OR NEW."state" <> 'DRAFT' THEN
      RAISE EXCEPTION 'A question revision starts as a DRAFT of a Photon question'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."item_id" IS DISTINCT FROM OLD."item_id"
     OR NEW."category_id" IS DISTINCT FROM OLD."category_id"
     OR NEW."number" IS DISTINCT FROM OLD."number"
     OR NEW."author_id" IS DISTINCT FROM OLD."author_id"
     OR NEW."based_on_id" IS DISTINCT FROM OLD."based_on_id"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'Question revision % cannot change its identity', OLD."id"
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD."state" <> 'DRAFT' AND (
       NEW."syllabus_version_id" IS DISTINCT FROM OLD."syllabus_version_id"
       OR NEW."offering_id" IS DISTINCT FROM OLD."offering_id"
       OR NEW."chapter_id" IS DISTINCT FROM OLD."chapter_id"
       OR NEW."topic_id" IS DISTINCT FROM OLD."topic_id"
       OR NEW."format" IS DISTINCT FROM OLD."format"
       OR NEW."structures" IS DISTINCT FROM OLD."structures"
       OR NEW."difficulty" IS DISTINCT FROM OLD."difficulty"
       OR NEW."language" IS DISTINCT FROM OLD."language"
       OR NEW."body" IS DISTINCT FROM OLD."body"
       OR NEW."marks" IS DISTINCT FROM OLD."marks"
       OR NEW."negative_marks" IS DISTINCT FROM OLD."negative_marks"
       OR NEW."passage_id" IS DISTINCT FROM OLD."passage_id"
       OR NEW."passage_order" IS DISTINCT FROM OLD."passage_order"
       OR NEW."search_text" IS DISTINCT FROM OLD."search_text"
       OR NEW."editor_id" IS DISTINCT FROM OLD."editor_id") THEN
    RAISE EXCEPTION 'Question revision % is %: its content cannot change', OLD."id", OLD."state"
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW."state" IS DISTINCT FROM OLD."state" THEN
    IF NOT (
         (OLD."state" = 'DRAFT' AND NEW."state" IN ('IN_REVIEW', 'DISCARDED'))
      OR (OLD."state" = 'IN_REVIEW' AND NEW."state" IN ('DRAFT', 'APPROVED'))
      OR (OLD."state" = 'APPROVED' AND NEW."state" IN ('DRAFT', 'PUBLISHED'))
      OR (OLD."state" = 'PUBLISHED' AND NEW."state" = 'SUPERSEDED')) THEN
      RAISE EXCEPTION 'Question revision % cannot move from % to %', OLD."id", OLD."state", NEW."state"
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  ELSIF OLD."state" <> 'DRAFT' THEN
    RAISE EXCEPTION 'Question revision % is % and cannot change', OLD."id", OLD."state"
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD."state" IN ('PUBLISHED', 'SUPERSEDED') AND (
       NEW."digest" IS DISTINCT FROM OLD."digest"
       OR NEW."submitted_at" IS DISTINCT FROM OLD."submitted_at"
       OR NEW."approved_by_id" IS DISTINCT FROM OLD."approved_by_id"
       OR NEW."approved_at" IS DISTINCT FROM OLD."approved_at"
       OR NEW."published_by_id" IS DISTINCT FROM OLD."published_by_id"
       OR NEW."published_at" IS DISTINCT FROM OLD."published_at"
       OR NEW."edit" IS DISTINCT FROM OLD."edit") THEN
    RAISE EXCEPTION 'Question revision % is % and cannot change', OLD."id", OLD."state"
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "question_revisions_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "question_revisions"
  FOR EACH ROW EXECUTE FUNCTION "guard_question_revision"();

-- At commit, a question's current revision is its published one. Deferred, because
-- publication supersedes the previous revision before the pointer moves.
CREATE FUNCTION "check_question_current"() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  "question" uuid;
BEGIN
  IF TG_TABLE_NAME = 'question_bank_items' THEN "question" := NEW."id"; ELSE "question" := NEW."item_id"; END IF;
  IF EXISTS (
       SELECT 1 FROM "question_bank_items" i
       LEFT JOIN "question_revisions" r ON r."id" = i."current_revision_id"
       WHERE i."id" = "question" AND i."current_revision_id" IS NOT NULL
         AND r."state" IS DISTINCT FROM 'PUBLISHED') THEN
    RAISE EXCEPTION 'The current revision of question % must be published', "question"
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "question_bank_items_current_published"
  AFTER INSERT OR UPDATE ON "question_bank_items" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "check_question_current"();
CREATE CONSTRAINT TRIGGER "question_revisions_current_published"
  AFTER UPDATE ON "question_revisions" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "check_question_current"();

-- Options, the answer and solution, sources and media references of a revision change
-- (insert, update or delete) only while the revision is a DRAFT.
CREATE FUNCTION "guard_question_child"() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  "parent" uuid;
  "parent_state" text;
BEGIN
  IF TG_OP = 'DELETE' THEN "parent" := OLD."revision_id"; ELSE "parent" := NEW."revision_id"; END IF;
  IF TG_OP = 'UPDATE' AND NEW."revision_id" IS DISTINCT FROM OLD."revision_id" THEN
    RAISE EXCEPTION 'A % row cannot move to another revision', TG_TABLE_NAME
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT r."state" INTO "parent_state" FROM "question_revisions" r WHERE r."id" = "parent";
  IF "parent_state" IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'Question revision % is %: its % cannot change', "parent", "parent_state", TG_TABLE_NAME
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "question_options_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "question_options"
  FOR EACH ROW EXECUTE FUNCTION "guard_question_child"();
CREATE TRIGGER "question_secrets_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "question_secrets"
  FOR EACH ROW EXECUTE FUNCTION "guard_question_child"();
CREATE TRIGGER "question_sources_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "question_sources"
  FOR EACH ROW EXECUTE FUNCTION "guard_question_child"();
CREATE TRIGGER "question_revision_assets_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "question_revision_assets"
  FOR EACH ROW EXECUTE FUNCTION "guard_question_child"();

-- Passages, their media links, uploaded media and the history are never changed.
CREATE FUNCTION "forbid_question_record_change"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows are immutable', TG_TABLE_NAME
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$;
CREATE TRIGGER "question_passages_immutable"
  BEFORE UPDATE OR DELETE ON "question_passages"
  FOR EACH ROW EXECUTE FUNCTION "forbid_question_record_change"();
CREATE TRIGGER "question_passage_assets_immutable"
  BEFORE UPDATE OR DELETE ON "question_passage_assets"
  FOR EACH ROW EXECUTE FUNCTION "forbid_question_record_change"();
CREATE TRIGGER "media_assets_immutable"
  BEFORE UPDATE OR DELETE ON "media_assets"
  FOR EACH ROW EXECUTE FUNCTION "forbid_question_record_change"();
CREATE TRIGGER "question_events_immutable"
  BEFORE UPDATE OR DELETE ON "question_events"
  FOR EACH ROW EXECUTE FUNCTION "forbid_question_record_change"();

-- Row triggers do not fire on TRUNCATE. Reuse the initial migration's guard. The
-- search projection is rebuildable and may be emptied.
CREATE TRIGGER "question_revisions_no_truncate" BEFORE TRUNCATE ON "question_revisions"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "question_options_no_truncate" BEFORE TRUNCATE ON "question_options"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "question_secrets_no_truncate" BEFORE TRUNCATE ON "question_secrets"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "question_sources_no_truncate" BEFORE TRUNCATE ON "question_sources"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "question_passages_no_truncate" BEFORE TRUNCATE ON "question_passages"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "media_assets_no_truncate" BEFORE TRUNCATE ON "media_assets"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "question_revision_assets_no_truncate" BEFORE TRUNCATE ON "question_revision_assets"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "question_passage_assets_no_truncate" BEFORE TRUNCATE ON "question_passage_assets"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "question_events_no_truncate" BEFORE TRUNCATE ON "question_events"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();

-- -----------------------------------------------------------------------------
-- Runtime role. Revisions, passages, media and history are never deleted (draft
-- children are replaced, under the trigger above). The projection is rebuildable.
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studyverse_app') THEN
    REVOKE DELETE, TRUNCATE ON "question_revisions" FROM studyverse_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON "question_passages", "media_assets",
      "question_passage_assets" FROM studyverse_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON "question_events" FROM studyverse_app;
    REVOKE TRUNCATE ON "question_options", "question_secrets", "question_sources",
      "question_revision_assets", "question_search" FROM studyverse_app;
  END IF;
END
$$;

COMMIT;
