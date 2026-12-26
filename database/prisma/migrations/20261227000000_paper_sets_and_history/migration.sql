-- Photon Exam Phase 6E: several sets of one paper, and leaving out questions already used.
-- Additive only.
--
-- A draft records how many sets it is printed in, the seed their orders come from, and
-- which earlier uses of a question rule it out. A syllabus may record the dates of its
-- academic year. Papers saved before this migration have one set and leave nothing out;
-- papers finalized before it keep their snapshot, which means one set in its own order.
--
-- The whole migration is one transaction.
BEGIN;

-- AlterTable
ALTER TABLE "exam_papers" ADD COLUMN     "reuse_paper_ids" UUID[] DEFAULT ARRAY[]::UUID[],
ADD COLUMN     "reuse_policy" VARCHAR(16) NOT NULL DEFAULT 'ALL',
ADD COLUMN     "set_count" SMALLINT NOT NULL DEFAULT 1,
ADD COLUMN     "set_seed" UUID NOT NULL DEFAULT gen_random_uuid();

-- AlterTable
ALTER TABLE "syllabi" ADD COLUMN     "ends_on" DATE,
ADD COLUMN     "starts_on" DATE;


-- -----------------------------------------------------------------------------
-- Value checks
-- -----------------------------------------------------------------------------
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_paper_sets_check" CHECK ("set_count" BETWEEN 1 AND 4);
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_paper_reuse_check" CHECK (
  "reuse_policy" IN ('ALL', 'DAYS_30', 'DAYS_90', 'YEAR', 'PAPERS', 'USED')
  AND "reuse_paper_ids" IS NOT NULL
  AND array_position("reuse_paper_ids", NULL) IS NULL
  AND ("reuse_policy" = 'PAPERS') = (cardinality("reuse_paper_ids") > 0)
  AND cardinality("reuse_paper_ids") <= 50
);
-- Both dates or neither, and never longer than two years: a mistyped year is refused.
ALTER TABLE "syllabi" ADD CONSTRAINT "syllabi_period_check" CHECK (
  ("starts_on" IS NULL) = ("ends_on" IS NULL)
  AND ("starts_on" IS NULL OR ("ends_on" > "starts_on" AND "ends_on" - "starts_on" <= 731))
);

-- -----------------------------------------------------------------------------
-- Finalizing is all or nothing (Phase 6D). Now the snapshot must also hold the order of
-- every set: set A is the paper's own order, and each other set is a different order of
-- the same questions in which every question stays in its section.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "check_paper_finalized"() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  placed integer;
  sets jsonb;
BEGIN
  SELECT count(*) INTO placed FROM paper_placements q WHERE q.paper_id = NEW.id;
  SELECT s.content -> 'sets' INTO sets FROM paper_snapshots s WHERE s.paper_id = NEW.id;
  IF placed <> NEW.presented
     OR placed <> (SELECT count(*) FROM question_usages u WHERE u.paper_id = NEW.id)
     OR NOT EXISTS (SELECT 1 FROM paper_snapshots s WHERE s.paper_id = NEW.id) THEN
    RAISE EXCEPTION 'A finalized paper needs its snapshot and the use of every question'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- A snapshot of Phase 6D names no sets. It can only be a paper with one.
  IF sets IS NULL AND NEW.set_count = 1 THEN
    RETURN NULL;
  END IF;
  IF sets IS NULL OR jsonb_typeof(sets) <> 'array' OR jsonb_array_length(sets) <> NEW.set_count THEN
    RAISE EXCEPTION 'A finalized paper needs the order of each of its sets'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF sets -> 0 -> 'order' IS DISTINCT FROM (SELECT jsonb_agg(n ORDER BY n) FROM generate_series(1, placed) n)
     OR (SELECT count(DISTINCT v -> 'order') FROM jsonb_array_elements(sets) v) <> NEW.set_count
     OR EXISTS (
       SELECT 1 FROM jsonb_array_elements(sets) WITH ORDINALITY s(v, i)
        WHERE v ->> 'label' IS DISTINCT FROM substr('ABCD', i::int, 1)
           OR jsonb_array_length(v -> 'order') <> placed
           OR placed <> (
             SELECT count(DISTINCT a.position)
               FROM jsonb_array_elements_text(v -> 'order') WITH ORDINALITY o(original, printed)
               JOIN paper_placements a ON a.paper_id = NEW.id AND a.position = o.original::int - 1
               JOIN paper_placements b ON b.paper_id = NEW.id AND b.position = o.printed::int - 1
              WHERE a.section_position = b.section_position)
     ) THEN
    RAISE EXCEPTION 'Each set needs its own order of the same questions, within their sections'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END;
$$;

COMMIT;
