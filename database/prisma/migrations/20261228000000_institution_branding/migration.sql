-- Photon Exam: institution branding. Additive only.
--
-- An institution may have a logo. Every version it ever had is kept, and a finalized paper
-- names the exact version it was printed with. Institutions start without a logo, and
-- papers finalized before this migration keep their snapshot untouched: no logo, and the
-- footer they were finalized with.
--
-- The whole migration is one transaction.
BEGIN;

-- AlterTable
ALTER TABLE "institutions" ADD COLUMN     "logo_id" UUID;

-- AlterTable
ALTER TABLE "paper_snapshots" ADD COLUMN     "logo_id" UUID;

-- CreateTable
CREATE TABLE "institution_logos" (
    "id" UUID NOT NULL,
    "institution_id" UUID NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "mime_type" VARCHAR(32) NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "storage_key" VARCHAR(200) NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "institution_logos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "institution_logos_storage_key_key" ON "institution_logos"("storage_key");

-- CreateIndex
CREATE INDEX "institution_logos_uploaded_by_id_idx" ON "institution_logos"("uploaded_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "institution_logos_id_institution_id_key" ON "institution_logos"("id", "institution_id");

-- CreateIndex
CREATE UNIQUE INDEX "institution_logos_institution_id_sha256_key" ON "institution_logos"("institution_id", "sha256");

-- CreateIndex
CREATE INDEX "institutions_logo_id_id_idx" ON "institutions"("logo_id", "id");

-- CreateIndex
CREATE INDEX "paper_snapshots_logo_id_idx" ON "paper_snapshots"("logo_id");

-- AddForeignKey
ALTER TABLE "institutions" ADD CONSTRAINT "institutions_logo_id_id_fkey" FOREIGN KEY ("logo_id", "id") REFERENCES "institution_logos"("id", "institution_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "institution_logos" ADD CONSTRAINT "institution_logos_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "institution_logos" ADD CONSTRAINT "institution_logos_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "paper_snapshots" ADD CONSTRAINT "paper_snapshots_logo_id_fkey" FOREIGN KEY ("logo_id") REFERENCES "institution_logos"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- -----------------------------------------------------------------------------
-- Value checks. Uploads of every accepted type are normalized to a PNG of at most
-- 1000 pixels a side before they are stored.
-- -----------------------------------------------------------------------------
ALTER TABLE "institution_logos" ADD CONSTRAINT "institution_logos_values_check" CHECK (
  "sha256" ~ '^[0-9a-f]{64}$'
  AND "mime_type" = 'image/png'
  AND "byte_size" BETWEEN 1 AND 5242880
  AND "width" BETWEEN 1 AND 1000 AND "height" BETWEEN 1 AND 1000
  AND "storage_key" ~ '^[a-z0-9/_.-]{1,200}$'
);

-- -----------------------------------------------------------------------------
-- A logo version is written once. Reuse the earlier migrations' guards.
-- -----------------------------------------------------------------------------
CREATE TRIGGER "institution_logos_append_only" BEFORE UPDATE OR DELETE ON "institution_logos"
  FOR EACH ROW EXECUTE FUNCTION "forbid_change"();
CREATE TRIGGER "institution_logos_no_truncate" BEFORE TRUNCATE ON "institution_logos"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();

-- -----------------------------------------------------------------------------
-- A snapshot still belongs to a finalized paper (Phase 6D). Now the logo its content
-- names must also be a logo of that paper's institution, with those exact bytes, and the
-- row must refer to it. Content that names no logo refers to none.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "guard_paper_snapshot"() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  printed jsonb := NULLIF(NEW.content -> 'logo', 'null'::jsonb);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM exam_papers p WHERE p.id = NEW.paper_id AND p.status <> 'DRAFT') THEN
    RAISE EXCEPTION 'Only a finalized paper has a snapshot' USING ERRCODE = '23514';
  END IF;
  IF printed ->> 'id' IS DISTINCT FROM NEW.logo_id::text
     OR (printed IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM institution_logos l
         JOIN exam_papers p ON p.id = NEW.paper_id AND p.institution_id = l.institution_id
        WHERE l.id = NEW.logo_id AND l.sha256 = printed ->> 'sha256')) THEN
    RAISE EXCEPTION 'A snapshot refers to the logo it names, which is one of its institution'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studyverse_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON "institution_logos" FROM studyverse_app;
  END IF;
END
$$;

COMMIT;
