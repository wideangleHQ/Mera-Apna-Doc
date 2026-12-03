-- Phase 7: consultation lifecycle — timeline, test requests, patient documents, closure record. Additive only.

-- CreateEnum
CREATE TYPE "TestRequestStatus" AS ENUM ('REQUESTED', 'RESULTS_SUBMITTED', 'REVIEWED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ConsultationDocumentKind" AS ENUM ('SUPPORTING', 'TEST_RESULT');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "FileCategory" ADD VALUE 'PATIENT_SUPPORTING_DOCUMENT';
ALTER TYPE "FileCategory" ADD VALUE 'PATIENT_TEST_RESULT';

-- AlterTable
ALTER TABLE "consultations" ADD COLUMN     "closed_by_id" UUID,
ADD COLUMN     "closed_by_role" TEXT,
ADD COLUMN     "closure_reason" TEXT,
ADD COLUMN     "problem" TEXT,
ADD COLUMN     "submitted_at" TIMESTAMP(3),
ADD COLUMN     "symptoms" TEXT;

-- AlterTable
ALTER TABLE "stored_files" ADD COLUMN     "patient_id" UUID;

-- CreateTable
CREATE TABLE "consultation_events" (
    "id" BIGSERIAL NOT NULL,
    "consultation_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "from_status" "ConsultationStatus",
    "to_status" "ConsultationStatus",
    "actor_role" TEXT NOT NULL,
    "actor_id" UUID,
    "reason" TEXT,
    "data" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "consultation_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "test_requests" (
    "id" UUID NOT NULL,
    "consultation_id" UUID NOT NULL,
    "doctor_id" UUID NOT NULL,
    "instructions" TEXT,
    "status" "TestRequestStatus" NOT NULL DEFAULT 'REQUESTED',
    "due_at" TIMESTAMP(3) NOT NULL,
    "submitted_at" TIMESTAMP(3),
    "reviewed_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "cancel_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "test_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "test_request_items" (
    "id" UUID NOT NULL,
    "test_request_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "notes" TEXT,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "test_request_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consultation_documents" (
    "id" UUID NOT NULL,
    "consultation_id" UUID NOT NULL,
    "test_request_id" UUID,
    "stored_file_id" UUID NOT NULL,
    "kind" "ConsultationDocumentKind" NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "content_check" TEXT NOT NULL,
    "relevance_confirmed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "consultation_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "consultation_events_consultation_id_id_idx" ON "consultation_events"("consultation_id", "id");

-- CreateIndex
CREATE INDEX "test_requests_consultation_id_created_at_idx" ON "test_requests"("consultation_id", "created_at");

-- CreateIndex
CREATE INDEX "test_requests_status_due_at_idx" ON "test_requests"("status", "due_at");

-- CreateIndex
CREATE UNIQUE INDEX "test_request_items_test_request_id_position_key" ON "test_request_items"("test_request_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "consultation_documents_stored_file_id_key" ON "consultation_documents"("stored_file_id");

-- CreateIndex
CREATE INDEX "consultation_documents_consultation_id_created_at_idx" ON "consultation_documents"("consultation_id", "created_at");

-- CreateIndex
CREATE INDEX "consultation_documents_test_request_id_idx" ON "consultation_documents"("test_request_id");

-- CreateIndex
CREATE INDEX "consultations_doctor_id_status_updated_at_idx" ON "consultations"("doctor_id", "status", "updated_at");

-- CreateIndex
CREATE INDEX "stored_files_patient_id_category_idx" ON "stored_files"("patient_id", "category");

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_events" ADD CONSTRAINT "consultation_events_consultation_id_fkey" FOREIGN KEY ("consultation_id") REFERENCES "consultations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_requests" ADD CONSTRAINT "test_requests_consultation_id_fkey" FOREIGN KEY ("consultation_id") REFERENCES "consultations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_requests" ADD CONSTRAINT "test_requests_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "doctors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_request_items" ADD CONSTRAINT "test_request_items_test_request_id_fkey" FOREIGN KEY ("test_request_id") REFERENCES "test_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_documents" ADD CONSTRAINT "consultation_documents_consultation_id_fkey" FOREIGN KEY ("consultation_id") REFERENCES "consultations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_documents" ADD CONSTRAINT "consultation_documents_test_request_id_fkey" FOREIGN KEY ("test_request_id") REFERENCES "test_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_documents" ADD CONSTRAINT "consultation_documents_stored_file_id_fkey" FOREIGN KEY ("stored_file_id") REFERENCES "stored_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_documents" ADD CONSTRAINT "consultation_documents_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- The consultation timeline is append-only, like the financial ledger (reuses the Phase 6 trigger function).
CREATE TRIGGER consultation_events_append_only
  BEFORE UPDATE OR DELETE ON "consultation_events"
  FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();

-- A stored file has at most one owner type.
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_single_owner" CHECK (num_nonnulls("doctor_id", "patient_id") <= 1);
