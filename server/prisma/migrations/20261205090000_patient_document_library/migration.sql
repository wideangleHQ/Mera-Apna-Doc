-- CreateEnum
CREATE TYPE "DocumentCategory" AS ENUM ('MEDICAL_REPORT', 'DIAGNOSTIC_REPORT', 'LAB_REPORT', 'PRESCRIPTION_DOCUMENT', 'MEDICAL_IMAGE', 'DISCHARGE_SUMMARY', 'PREVIOUS_MEDICAL_RECORD', 'OTHER');

-- CreateEnum
CREATE TYPE "DocumentSource" AS ENUM ('PATIENT_UPLOAD', 'DOCTOR_GENERATED');

-- CreateEnum
CREATE TYPE "DocumentStatus" AS ENUM ('ACTIVE', 'DELETED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "FileCategory" ADD VALUE 'PATIENT_LIBRARY_DOCUMENT';
ALTER TYPE "FileCategory" ADD VALUE 'DOCTOR_GENERATED_DOCUMENT';

-- DropIndex
DROP INDEX "consultation_documents_stored_file_id_key";

-- AlterTable
ALTER TABLE "consultation_documents" ADD COLUMN     "library_version_id" UUID;

-- AlterTable
ALTER TABLE "stored_files" ADD COLUMN     "original_name" TEXT;

-- CreateTable
CREATE TABLE "patient_documents" (
    "id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "family_member_id" UUID,
    "consultation_id" UUID,
    "source" "DocumentSource" NOT NULL DEFAULT 'PATIENT_UPLOAD',
    "category" "DocumentCategory" NOT NULL,
    "title" TEXT NOT NULL,
    "status" "DocumentStatus" NOT NULL DEFAULT 'ACTIVE',
    "current_version" INTEGER NOT NULL DEFAULT 1,
    "created_by_role" TEXT NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "deleted_by_role" TEXT,
    "deleted_by_id" UUID,

    CONSTRAINT "patient_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_document_versions" (
    "id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "stored_file_id" UUID NOT NULL,
    "uploaded_by_role" TEXT NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_document_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "patient_documents_patient_id_status_created_at_idx" ON "patient_documents"("patient_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "patient_documents_patient_id_family_member_id_status_idx" ON "patient_documents"("patient_id", "family_member_id", "status");

-- CreateIndex
CREATE INDEX "patient_documents_patient_id_category_idx" ON "patient_documents"("patient_id", "category");

-- CreateIndex
CREATE INDEX "patient_documents_consultation_id_idx" ON "patient_documents"("consultation_id");

-- CreateIndex
CREATE UNIQUE INDEX "patient_document_versions_stored_file_id_key" ON "patient_document_versions"("stored_file_id");

-- CreateIndex
CREATE UNIQUE INDEX "patient_document_versions_document_id_version_no_key" ON "patient_document_versions"("document_id", "version_no");

-- CreateIndex
CREATE INDEX "consultation_documents_stored_file_id_idx" ON "consultation_documents"("stored_file_id");

-- CreateIndex
CREATE UNIQUE INDEX "consultation_documents_consultation_id_library_version_id_key" ON "consultation_documents"("consultation_id", "library_version_id");

-- AddForeignKey
ALTER TABLE "consultation_documents" ADD CONSTRAINT "consultation_documents_library_version_id_fkey" FOREIGN KEY ("library_version_id") REFERENCES "patient_document_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_documents" ADD CONSTRAINT "patient_documents_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_documents" ADD CONSTRAINT "patient_documents_family_member_id_fkey" FOREIGN KEY ("family_member_id") REFERENCES "family_members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_documents" ADD CONSTRAINT "patient_documents_consultation_id_fkey" FOREIGN KEY ("consultation_id") REFERENCES "consultations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_document_versions" ADD CONSTRAINT "patient_document_versions_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "patient_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_document_versions" ADD CONSTRAINT "patient_document_versions_stored_file_id_fkey" FOREIGN KEY ("stored_file_id") REFERENCES "stored_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Integrity rules enforced by the database (Phase 8)
ALTER TABLE "patient_documents" ADD CONSTRAINT "patient_documents_current_version_positive" CHECK ("current_version" >= 1);
ALTER TABLE "patient_documents" ADD CONSTRAINT "patient_documents_title_length" CHECK (char_length("title") BETWEEN 1 AND 200);
-- Deleted ⇔ deletion record present.
ALTER TABLE "patient_documents" ADD CONSTRAINT "patient_documents_deletion_consistent" CHECK (("status" = 'DELETED') = ("deleted_at" IS NOT NULL));
-- Patient uploads link to consultations only by sharing; doctor-generated documents always belong to one consultation.
ALTER TABLE "patient_documents" ADD CONSTRAINT "patient_documents_source_consultation" CHECK (("source" = 'DOCTOR_GENERATED') = ("consultation_id" IS NOT NULL));
ALTER TABLE "patient_document_versions" ADD CONSTRAINT "patient_document_versions_version_positive" CHECK ("version_no" >= 1);
-- Versions are history: never edited or removed by the application.
CREATE TRIGGER patient_document_versions_append_only BEFORE UPDATE OR DELETE ON "patient_document_versions" FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
