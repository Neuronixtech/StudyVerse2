BEGIN;

-- CreateTable
CREATE TABLE "exam_papers" (
    "id" UUID NOT NULL,
    "institution_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "subtitle" VARCHAR(240) NOT NULL DEFAULT '',
    "instructions" TEXT NOT NULL DEFAULT '',
    "exam_date" VARCHAR(10),
    "minutes" INTEGER,
    "maximum" INTEGER,
    "subjects" UUID[],
    "method" TEXT NOT NULL DEFAULT 'MANUAL',
    "edit" INTEGER NOT NULL DEFAULT 1,
    "presented" INTEGER NOT NULL DEFAULT 0,
    "total" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "exam_papers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "paper_sections" (
    "paper_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "instructions" TEXT NOT NULL,
    "offering_id" UUID,
    "format" VARCHAR(16),
    "marks" INTEGER NOT NULL,
    "negative" INTEGER NOT NULL,
    "answer_count" INTEGER,

    CONSTRAINT "paper_sections_pkey" PRIMARY KEY ("paper_id","position")
);

-- CreateTable
CREATE TABLE "paper_placements" (
    "paper_id" UUID NOT NULL,
    "section_position" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "revision_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "marks" INTEGER,

    CONSTRAINT "paper_placements_pkey" PRIMARY KEY ("paper_id","item_id")
);

-- CreateIndex
CREATE INDEX "exam_papers_institution_id_updated_at_id_idx" ON "exam_papers"("institution_id", "updated_at", "id");

-- CreateIndex
CREATE INDEX "paper_placements_revision_id_item_id_idx" ON "paper_placements"("revision_id", "item_id");

-- CreateIndex
CREATE UNIQUE INDEX "paper_placements_paper_id_position_key" ON "paper_placements"("paper_id", "position");

-- AddForeignKey
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_version_id_category_id_fkey" FOREIGN KEY ("version_id", "category_id") REFERENCES "syllabus_versions"("id", "category_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "paper_sections" ADD CONSTRAINT "paper_sections_paper_id_fkey" FOREIGN KEY ("paper_id") REFERENCES "exam_papers"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "paper_placements" ADD CONSTRAINT "paper_placements_paper_id_section_position_fkey" FOREIGN KEY ("paper_id", "section_position") REFERENCES "paper_sections"("paper_id", "position") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "paper_placements" ADD CONSTRAINT "paper_placements_revision_id_item_id_fkey" FOREIGN KEY ("revision_id", "item_id") REFERENCES "question_revisions"("id", "item_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "paper_placements" ADD CONSTRAINT "paper_placement_bounds_check"
 CHECK (position BETWEEN 0 AND 299 AND (marks IS NULL OR marks BETWEEN 1 AND 1000000));
ALTER TABLE "paper_sections" ADD CONSTRAINT "paper_section_bounds_check"
 CHECK (position BETWEEN 0 AND 99 AND marks BETWEEN 1 AND 1000000 AND negative BETWEEN 0 AND 1000000 AND (answer_count IS NULL OR answer_count BETWEEN 1 AND 300));
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_paper_summary_check"
 CHECK (presented BETWEEN 0 AND 300 AND total BETWEEN 0 AND 300000000 AND edit > 0);

CREATE FUNCTION "guard_paper_placement"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM exam_papers p JOIN question_revisions r
    ON r.category_id=p.category_id AND r.syllabus_version_id=p.version_id
    WHERE r.id=NEW.revision_id AND p.id=NEW.paper_id) THEN
   RAISE EXCEPTION 'Question placement outside paper syllabus' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "paper_placement_scope" BEFORE INSERT OR UPDATE ON paper_placements
 FOR EACH ROW EXECUTE FUNCTION guard_paper_placement();

COMMIT;
