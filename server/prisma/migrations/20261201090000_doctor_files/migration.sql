-- Phase 3: file storage for doctor photo and signature.
-- photo_file_key / signature_file_key were Phase 1 placeholders that no endpoint ever wrote (always NULL),
-- so replacing them with foreign keys to stored_files loses no data. All existing doctor rows are kept.

-- CreateEnum
CREATE TYPE "FileCategory" AS ENUM ('DOCTOR_PHOTO', 'DOCTOR_SIGNATURE');

-- CreateEnum
CREATE TYPE "StoredFileStatus" AS ENUM ('ACTIVE', 'PENDING_DELETION');

-- AlterTable
ALTER TABLE "doctors" DROP COLUMN "photo_file_key",
DROP COLUMN "signature_file_key",
ADD COLUMN     "photo_file_id" UUID,
ADD COLUMN     "signature_file_id" UUID;

-- CreateTable
CREATE TABLE "stored_files" (
    "id" UUID NOT NULL,
    "category" "FileCategory" NOT NULL,
    "status" "StoredFileStatus" NOT NULL DEFAULT 'ACTIVE',
    "storage_provider" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "doctor_id" UUID,
    "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletion_requested_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stored_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stored_files_storage_key_key" ON "stored_files"("storage_key");

-- CreateIndex
CREATE INDEX "stored_files_doctor_id_category_idx" ON "stored_files"("doctor_id", "category");

-- CreateIndex
CREATE INDEX "stored_files_status_deletion_requested_at_idx" ON "stored_files"("status", "deletion_requested_at");

-- CreateIndex
CREATE UNIQUE INDEX "doctors_photo_file_id_key" ON "doctors"("photo_file_id");

-- CreateIndex
CREATE UNIQUE INDEX "doctors_signature_file_id_key" ON "doctors"("signature_file_id");

-- AddForeignKey
ALTER TABLE "doctors" ADD CONSTRAINT "doctors_photo_file_id_fkey" FOREIGN KEY ("photo_file_id") REFERENCES "stored_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctors" ADD CONSTRAINT "doctors_signature_file_id_fkey" FOREIGN KEY ("signature_file_id") REFERENCES "stored_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "doctors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

