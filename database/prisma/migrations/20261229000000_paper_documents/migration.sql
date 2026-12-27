-- Photon Exam Phase 7A: PDF documents of finalized papers. Additive only.
--
-- One row for each document an institution asked for: a paper, its kind and its set. The
-- row is also the job that makes it. A finished document is never changed or replaced.
-- No existing row changes, and no document exists until one is asked for.
--
-- The whole migration is one transaction.
BEGIN;

-- CreateTable
CREATE TABLE "paper_documents" (
    "id" UUID NOT NULL,
    "paper_id" UUID NOT NULL,
    "institution_id" UUID NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "set_label" VARCHAR(1) NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "problem" VARCHAR(32),
    "requested_by_id" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),
    "storage_key" VARCHAR(200),
    "sha256" CHAR(64),
    "byte_size" INTEGER,
    "pages" INTEGER,
    "layout" INTEGER,
    "renderer" VARCHAR(100),

    CONSTRAINT "paper_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "paper_documents_storage_key_key" ON "paper_documents"("storage_key");

-- CreateIndex
CREATE INDEX "paper_documents_status_available_at_idx" ON "paper_documents"("status", "available_at");

-- CreateIndex
CREATE INDEX "paper_documents_institution_id_status_idx" ON "paper_documents"("institution_id", "status");

-- CreateIndex
CREATE INDEX "paper_documents_requested_by_id_idx" ON "paper_documents"("requested_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "paper_documents_paper_id_kind_set_label_key" ON "paper_documents"("paper_id", "kind", "set_label");

-- AddForeignKey
ALTER TABLE "paper_documents" ADD CONSTRAINT "paper_documents_paper_id_fkey" FOREIGN KEY ("paper_id") REFERENCES "exam_papers"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "paper_documents" ADD CONSTRAINT "paper_documents_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "paper_documents" ADD CONSTRAINT "paper_documents_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- -----------------------------------------------------------------------------
-- Value checks. Only a finished document has a file, and it has all its facts.
-- -----------------------------------------------------------------------------
ALTER TABLE "paper_documents" ADD CONSTRAINT "paper_documents_values_check" CHECK (
  "kind" IN ('PAPER', 'SOLUTIONS', 'KEY')
  AND "set_label" IN ('A', 'B', 'C', 'D')
  AND "status" IN ('QUEUED', 'RUNNING', 'READY', 'FAILED')
  AND "attempts" >= 0
  AND ("status" = 'FAILED') = ("problem" IS NOT NULL)
  AND ("status" IN ('READY', 'FAILED')) = ("finished_at" IS NOT NULL)
  AND CASE WHEN "status" = 'READY'
    THEN num_nulls("storage_key", "sha256", "byte_size", "pages", "layout", "renderer") = 0
      AND "storage_key" ~ '^[a-z0-9/_.-]{1,200}$' AND "sha256" ~ '^[0-9a-f]{64}$'
      AND "byte_size" > 0 AND "pages" > 0 AND "layout" > 0
    ELSE num_nonnulls("storage_key", "sha256", "byte_size", "pages", "layout", "renderer") = 0
  END
);

-- -----------------------------------------------------------------------------
-- A document belongs to a finalized paper of the same institution and to one of the sets
-- that paper was frozen with (papers of Phase 6D have set A alone). What it is a document
-- of never changes, and a finished one does not change at all.
-- -----------------------------------------------------------------------------
CREATE FUNCTION "guard_paper_document"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (
      SELECT 1 FROM exam_papers p JOIN paper_snapshots s ON s.paper_id = p.id
       WHERE p.id = NEW.paper_id AND p.institution_id = NEW.institution_id AND p.status <> 'DRAFT'
         AND COALESCE(s.content -> 'sets', '[{"label": "A"}]') @>
             jsonb_build_array(jsonb_build_object('label', NEW.set_label))
    ) THEN
      RAISE EXCEPTION 'A document belongs to a set of a finalized paper of its institution'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'READY'
     OR (NEW.id, NEW.paper_id, NEW.institution_id, NEW.kind, NEW.set_label)
        IS DISTINCT FROM (OLD.id, OLD.paper_id, OLD.institution_id, OLD.kind, OLD.set_label) THEN
    RAISE EXCEPTION 'A finished document is immutable' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "paper_documents_guard" BEFORE INSERT OR UPDATE ON "paper_documents"
  FOR EACH ROW EXECUTE FUNCTION "guard_paper_document"();
CREATE TRIGGER "paper_documents_no_delete" BEFORE DELETE ON "paper_documents"
  FOR EACH ROW EXECUTE FUNCTION "forbid_change"();
CREATE TRIGGER "paper_documents_no_truncate" BEFORE TRUNCATE ON "paper_documents"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studyverse_app') THEN
    REVOKE DELETE, TRUNCATE ON "paper_documents" FROM studyverse_app;
  END IF;
END
$$;

COMMIT;
