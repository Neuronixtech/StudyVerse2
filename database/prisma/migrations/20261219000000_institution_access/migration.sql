-- Photon Exam Phase 4.1: institutional access. Additive only.
--
-- Adds institutions, their single-use password-setup invitations, dated subscription
-- periods and exam-category grants, and registers the INSTITUTION role. No existing
-- row is changed: learners, Staff, the Owner, their roles, permissions and the
-- learner subscription tables keep exactly their current data, and nobody is
-- assigned the new role. An institution account is created only when an institution
-- accepts its invitation.
--
-- Rules Prisma cannot express follow the generated DDL: partial unique indexes, CHECK
-- constraints, immutability triggers, identity separation, truncate guards and
-- narrowed privileges. The whole migration is one transaction.
BEGIN;

-- CreateEnum
CREATE TYPE "InstitutionStatus" AS ENUM ('ACTIVE', 'SUSPENDED');

-- CreateTable
CREATE TABLE "institutions" (
    "id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "contact_email" VARCHAR(320) NOT NULL,
    "normalized_contact_email" VARCHAR(320) NOT NULL,
    "user_id" UUID,
    "status" "InstitutionStatus" NOT NULL DEFAULT 'ACTIVE',
    "suspended_at" TIMESTAMPTZ(6),
    "suspension_reason" VARCHAR(160),
    "edit" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "institutions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "institution_invitations" (
    "id" UUID NOT NULL,
    "institution_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "status" "InvitationStatus" NOT NULL DEFAULT 'PENDING',
    "invited_by_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "accepted_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "institution_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "institution_subscriptions" (
    "id" UUID NOT NULL,
    "institution_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "note" VARCHAR(500),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by_id" UUID,
    "cancellation_reason" VARCHAR(500),

    CONSTRAINT "institution_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "institution_category_grants" (
    "id" UUID NOT NULL,
    "institution_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "granted_by_id" UUID NOT NULL,
    "granted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_by_id" UUID,
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "institution_category_grants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "institutions_normalized_contact_email_key" ON "institutions"("normalized_contact_email");

-- CreateIndex
CREATE UNIQUE INDEX "institutions_user_id_key" ON "institutions"("user_id");

-- CreateIndex
CREATE INDEX "institutions_status_name_idx" ON "institutions"("status", "name");

-- CreateIndex
CREATE INDEX "institutions_created_by_id_idx" ON "institutions"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "institution_invitations_token_hash_key" ON "institution_invitations"("token_hash");

-- CreateIndex
CREATE INDEX "institution_invitations_institution_id_status_idx" ON "institution_invitations"("institution_id", "status");

-- CreateIndex
CREATE INDEX "institution_invitations_invited_by_id_idx" ON "institution_invitations"("invited_by_id");

-- CreateIndex
CREATE INDEX "institution_subscriptions_institution_id_starts_at_ends_at_idx" ON "institution_subscriptions"("institution_id", "starts_at", "ends_at");

-- CreateIndex
CREATE INDEX "institution_subscriptions_created_by_id_idx" ON "institution_subscriptions"("created_by_id");

-- CreateIndex
CREATE INDEX "institution_subscriptions_cancelled_by_id_idx" ON "institution_subscriptions"("cancelled_by_id");

-- CreateIndex
CREATE INDEX "institution_category_grants_institution_id_revoked_at_idx" ON "institution_category_grants"("institution_id", "revoked_at");

-- CreateIndex
CREATE INDEX "institution_category_grants_category_id_idx" ON "institution_category_grants"("category_id");

-- CreateIndex
CREATE INDEX "institution_category_grants_granted_by_id_idx" ON "institution_category_grants"("granted_by_id");

-- CreateIndex
CREATE INDEX "institution_category_grants_revoked_by_id_idx" ON "institution_category_grants"("revoked_by_id");

-- AddForeignKey
ALTER TABLE "institutions" ADD CONSTRAINT "institutions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "institutions" ADD CONSTRAINT "institutions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "institution_invitations" ADD CONSTRAINT "institution_invitations_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "institution_invitations" ADD CONSTRAINT "institution_invitations_invited_by_id_fkey" FOREIGN KEY ("invited_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "institution_subscriptions" ADD CONSTRAINT "institution_subscriptions_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "institution_subscriptions" ADD CONSTRAINT "institution_subscriptions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "institution_subscriptions" ADD CONSTRAINT "institution_subscriptions_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "institution_category_grants" ADD CONSTRAINT "institution_category_grants_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "institution_category_grants" ADD CONSTRAINT "institution_category_grants_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "exam_categories"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "institution_category_grants" ADD CONSTRAINT "institution_category_grants_granted_by_id_fkey" FOREIGN KEY ("granted_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "institution_category_grants" ADD CONSTRAINT "institution_category_grants_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- -----------------------------------------------------------------------------
-- The institution role. Grants no permission: Staff permissions are evaluated only
-- for STAFF and OWNER administrative sessions.
-- -----------------------------------------------------------------------------
INSERT INTO roles (id, key, name, description, is_system)
VALUES (gen_random_uuid(), 'INSTITUTION', 'Institution',
        'The sign-in account of one institution. Carries no Staff permission.', true)
ON CONFLICT (key) DO NOTHING;

-- -----------------------------------------------------------------------------
-- Partial unique indexes
-- -----------------------------------------------------------------------------
-- At most one live invitation per institution: sending again revokes the previous one.
CREATE UNIQUE INDEX "institution_invitations_one_pending"
  ON "institution_invitations" ("institution_id") WHERE "status" = 'PENDING';
-- At most one active licence per institution and category; history rows are revoked.
CREATE UNIQUE INDEX "institution_category_grants_one_active"
  ON "institution_category_grants" ("institution_id", "category_id") WHERE "revoked_at" IS NULL;

-- -----------------------------------------------------------------------------
-- Value and state checks
-- -----------------------------------------------------------------------------
ALTER TABLE "institutions" ADD CONSTRAINT "institutions_values_check" CHECK (
  btrim("name") <> '' AND btrim("contact_email") <> '' AND btrim("normalized_contact_email") <> ''
  AND "edit" >= 0
);
ALTER TABLE "institutions" ADD CONSTRAINT "institutions_status_check" CHECK (
  ("status" = 'SUSPENDED') = ("suspended_at" IS NOT NULL)
  AND ("suspension_reason" IS NULL OR "status" = 'SUSPENDED')
);
ALTER TABLE "institution_invitations" ADD CONSTRAINT "institution_invitations_state_check" CHECK (
  ("status" = 'ACCEPTED') = ("accepted_at" IS NOT NULL)
  AND ("status" = 'REVOKED') = ("revoked_at" IS NOT NULL)
);
ALTER TABLE "institution_subscriptions" ADD CONSTRAINT "institution_subscriptions_window_check"
  CHECK ("ends_at" > "starts_at");
ALTER TABLE "institution_subscriptions" ADD CONSTRAINT "institution_subscriptions_cancellation_check" CHECK (
  ("cancelled_at" IS NULL AND "cancelled_by_id" IS NULL AND "cancellation_reason" IS NULL)
  OR ("cancelled_at" IS NOT NULL AND "cancelled_by_id" IS NOT NULL
      AND btrim(coalesce("cancellation_reason", '')) <> '')
);
ALTER TABLE "institution_category_grants" ADD CONSTRAINT "institution_category_grants_revocation_check" CHECK (
  ("revoked_at" IS NULL) = ("revoked_by_id" IS NULL)
  AND ("revoked_at" IS NULL OR "revoked_at" >= "granted_at")
);

-- -----------------------------------------------------------------------------
-- Identity separation: an institution account holds the INSTITUTION role and no
-- other, and a learner, Staff member or Owner never becomes an institution account.
-- -----------------------------------------------------------------------------
CREATE FUNCTION "guard_institution_account"("account" uuid) RETURNS void
  LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
       SELECT 1 FROM "user_roles" ur JOIN "roles" r ON r."id" = ur."role_id"
       WHERE ur."user_id" = "account" AND r."key" = 'INSTITUTION')
     OR EXISTS (
       SELECT 1 FROM "user_roles" ur JOIN "roles" r ON r."id" = ur."role_id"
       WHERE ur."user_id" = "account" AND r."key" <> 'INSTITUTION') THEN
    RAISE EXCEPTION 'User % cannot be bound to an institution: it must hold only the INSTITUTION role', "account"
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
END;
$$;

CREATE FUNCTION "guard_institution"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."normalized_contact_email" IS DISTINCT FROM OLD."normalized_contact_email"
       OR NEW."contact_email" IS DISTINCT FROM OLD."contact_email"
       OR NEW."created_by_id" IS DISTINCT FROM OLD."created_by_id"
       OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
      RAISE EXCEPTION 'Institution % cannot change its contact email or creation record', OLD."id"
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF OLD."user_id" IS NOT NULL AND NEW."user_id" IS DISTINCT FROM OLD."user_id" THEN
      RAISE EXCEPTION 'Institution % is already bound to its account', OLD."id"
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  IF NEW."user_id" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."user_id" IS NULL) THEN
    PERFORM "guard_institution_account"(NEW."user_id");
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "institutions_guard"
  BEFORE INSERT OR UPDATE ON "institutions"
  FOR EACH ROW EXECUTE FUNCTION "guard_institution"();

CREATE FUNCTION "guard_institution_role"() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  "assigned" text;
BEGIN
  SELECT "key" INTO "assigned" FROM "roles" WHERE "id" = NEW."role_id";
  IF "assigned" = 'INSTITUTION' THEN
    IF EXISTS (
         SELECT 1 FROM "user_roles" ur JOIN "roles" r ON r."id" = ur."role_id"
         WHERE ur."user_id" = NEW."user_id" AND r."key" <> 'INSTITUTION') THEN
      RAISE EXCEPTION 'User % already holds another role and cannot become an institution account', NEW."user_id"
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM "institutions" WHERE "user_id" = NEW."user_id")
     OR EXISTS (
         SELECT 1 FROM "user_roles" ur JOIN "roles" r ON r."id" = ur."role_id"
         WHERE ur."user_id" = NEW."user_id" AND r."key" = 'INSTITUTION') THEN
    RAISE EXCEPTION 'Institution account % cannot hold the % role', NEW."user_id", "assigned"
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "user_roles_institution_separation"
  BEFORE INSERT OR UPDATE ON "user_roles"
  FOR EACH ROW EXECUTE FUNCTION "guard_institution_role"();

-- -----------------------------------------------------------------------------
-- Records of decisions are kept: invitations only leave PENDING, periods are only
-- cancelled (once), grants are only revoked (once). Nothing else changes.
-- -----------------------------------------------------------------------------
CREATE FUNCTION "guard_institution_invitation"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."institution_id" IS DISTINCT FROM OLD."institution_id"
     OR NEW."invited_by_id" IS DISTINCT FROM OLD."invited_by_id"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
     OR (OLD."status" <> 'PENDING' AND (
           NEW."status" IS DISTINCT FROM OLD."status"
           OR NEW."token_hash" IS DISTINCT FROM OLD."token_hash"
           OR NEW."expires_at" IS DISTINCT FROM OLD."expires_at")) THEN
    RAISE EXCEPTION 'Institution invitation % is closed or its origin cannot change', OLD."id"
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "institution_invitations_guard"
  BEFORE UPDATE ON "institution_invitations"
  FOR EACH ROW EXECUTE FUNCTION "guard_institution_invitation"();

CREATE FUNCTION "guard_institution_subscription"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."institution_id" IS DISTINCT FROM OLD."institution_id"
     OR NEW."starts_at" IS DISTINCT FROM OLD."starts_at"
     OR NEW."ends_at" IS DISTINCT FROM OLD."ends_at"
     OR NEW."note" IS DISTINCT FROM OLD."note"
     OR NEW."created_by_id" IS DISTINCT FROM OLD."created_by_id"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
     OR OLD."cancelled_at" IS NOT NULL THEN
    RAISE EXCEPTION 'Subscription period % can only be cancelled, once', OLD."id"
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "institution_subscriptions_guard"
  BEFORE UPDATE ON "institution_subscriptions"
  FOR EACH ROW EXECUTE FUNCTION "guard_institution_subscription"();

CREATE FUNCTION "guard_institution_grant"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."institution_id" IS DISTINCT FROM OLD."institution_id"
     OR NEW."category_id" IS DISTINCT FROM OLD."category_id"
     OR NEW."granted_by_id" IS DISTINCT FROM OLD."granted_by_id"
     OR NEW."granted_at" IS DISTINCT FROM OLD."granted_at"
     OR OLD."revoked_at" IS NOT NULL THEN
    RAISE EXCEPTION 'Category grant % can only be revoked, once', OLD."id"
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "institution_category_grants_guard"
  BEFORE UPDATE ON "institution_category_grants"
  FOR EACH ROW EXECUTE FUNCTION "guard_institution_grant"();

-- Row triggers do not fire on TRUNCATE. Reuse the initial migration's guard.
CREATE TRIGGER "institutions_no_truncate" BEFORE TRUNCATE ON "institutions"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "institution_invitations_no_truncate" BEFORE TRUNCATE ON "institution_invitations"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "institution_subscriptions_no_truncate" BEFORE TRUNCATE ON "institution_subscriptions"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "institution_category_grants_no_truncate" BEFORE TRUNCATE ON "institution_category_grants"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();

-- -----------------------------------------------------------------------------
-- Runtime role. Institutions, invitations, periods and grants are never deleted.
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studyverse_app') THEN
    REVOKE DELETE, TRUNCATE ON "institutions", "institution_invitations",
      "institution_subscriptions", "institution_category_grants" FROM studyverse_app;
  END IF;
END
$$;

COMMIT;
