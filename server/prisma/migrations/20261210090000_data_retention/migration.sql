-- CreateEnum
CREATE TYPE "RetentionDeletionStatus" AS ENUM ('SCHEDULED', 'PROCESSING', 'COMPLETED', 'BLOCKED', 'FAILED');

-- CreateEnum
CREATE TYPE "LegalHoldTarget" AS ENUM ('STORED_FILE', 'CONSULTATION', 'PATIENT', 'DOCTOR');

-- AlterEnum
ALTER TYPE "StoredFileStatus" ADD VALUE 'DELETED';

-- AlterTable
ALTER TABLE "stored_files" ADD COLUMN     "deleted_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "retention_deletions" (
    "id" UUID NOT NULL,
    "stored_file_id" UUID NOT NULL,
    "policy_id" TEXT NOT NULL,
    "policy_version" INTEGER NOT NULL,
    "parameters" JSONB NOT NULL,
    "context" JSONB NOT NULL,
    "status" "RetentionDeletionStatus" NOT NULL DEFAULT 'SCHEDULED',
    "round" INTEGER NOT NULL DEFAULT 1,
    "eligible_at" TIMESTAMP(3) NOT NULL,
    "scheduled_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "blocked_reason" TEXT,
    "last_error" TEXT,
    "job_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "retention_deletions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "legal_holds" (
    "id" UUID NOT NULL,
    "target_type" "LegalHoldTarget" NOT NULL,
    "target_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "applied_by_id" UUID NOT NULL,
    "applied_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "released_by_id" UUID,
    "released_at" TIMESTAMP(3),
    "release_reason" TEXT,

    CONSTRAINT "legal_holds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "retention_deletions_status_scheduled_at_idx" ON "retention_deletions"("status", "scheduled_at");

-- CreateIndex
CREATE INDEX "retention_deletions_policy_id_status_idx" ON "retention_deletions"("policy_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "retention_deletions_stored_file_id_policy_id_key" ON "retention_deletions"("stored_file_id", "policy_id");

-- CreateIndex
CREATE INDEX "legal_holds_target_type_target_id_idx" ON "legal_holds"("target_type", "target_id");

-- CreateIndex
CREATE INDEX "legal_holds_released_at_idx" ON "legal_holds"("released_at");

-- AddForeignKey
ALTER TABLE "retention_deletions" ADD CONSTRAINT "retention_deletions_stored_file_id_fkey" FOREIGN KEY ("stored_file_id") REFERENCES "stored_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------------------------- integrity rules
ALTER TABLE "retention_deletions"
  ADD CONSTRAINT "retention_deletions_round_check" CHECK ("round" >= 1),
  ADD CONSTRAINT "retention_deletions_completed_check" CHECK ("status" <> 'COMPLETED' OR "completed_at" IS NOT NULL),
  ADD CONSTRAINT "retention_deletions_text_size_check" CHECK (
    ("last_error" IS NULL OR length("last_error") <= 2000) AND ("blocked_reason" IS NULL OR length("blocked_reason") <= 200)),
  ADD CONSTRAINT "retention_deletions_policy_check" CHECK ("policy_id" ~ '^[A-Z0-9-]{3,40}$' AND "policy_version" >= 1);

ALTER TABLE "legal_holds"
  ADD CONSTRAINT "legal_holds_reason_check" CHECK (length(btrim("reason")) BETWEEN 10 AND 500),
  ADD CONSTRAINT "legal_holds_release_check" CHECK (
    ("released_at" IS NULL AND "released_by_id" IS NULL AND "release_reason" IS NULL)
    OR ("released_at" IS NOT NULL AND "released_by_id" IS NOT NULL AND length(btrim("release_reason")) BETWEEN 10 AND 500));

-- At most one active hold per target.
CREATE UNIQUE INDEX "legal_holds_one_active_per_target" ON "legal_holds"("target_type", "target_id") WHERE "released_at" IS NULL;

-- Deletion history is never deleted.
CREATE TRIGGER retention_deletions_no_delete
  BEFORE DELETE ON "retention_deletions"
  FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();

-- A legal hold is never deleted; the only change ever allowed is its single release.
CREATE OR REPLACE FUNCTION legal_hold_release_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'legal_holds is append-only: holds are released, never deleted';
  END IF;
  IF OLD.released_at IS NOT NULL THEN
    RAISE EXCEPTION 'legal_holds: a released hold cannot be changed';
  END IF;
  IF NEW.id <> OLD.id OR NEW.target_type <> OLD.target_type OR NEW.target_id <> OLD.target_id
     OR NEW.reason <> OLD.reason OR NEW.applied_by_id <> OLD.applied_by_id OR NEW.applied_at <> OLD.applied_at THEN
    RAISE EXCEPTION 'legal_holds: only the release fields can be set';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER legal_holds_release_only
  BEFORE UPDATE OR DELETE ON "legal_holds"
  FOR EACH ROW EXECUTE FUNCTION legal_hold_release_only();
