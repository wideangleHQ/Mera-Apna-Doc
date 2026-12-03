-- CreateTable
CREATE TABLE "prescriptions" (
    "id" UUID NOT NULL,
    "consultation_id" UUID NOT NULL,
    "doctor_id" UUID NOT NULL,
    "current_version" INTEGER NOT NULL DEFAULT 0,
    "draft" JSONB,
    "draft_revision" INTEGER NOT NULL DEFAULT 0,
    "draft_updated_at" TIMESTAMP(3),
    "document_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "prescriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prescription_versions" (
    "id" UUID NOT NULL,
    "prescription_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "content" JSONB NOT NULL,
    "content_sha256" TEXT NOT NULL,
    "header" JSONB NOT NULL,
    "amendment_reason" TEXT,
    "issued_by_id" UUID NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "document_version_id" UUID NOT NULL,
    "patient_language" TEXT NOT NULL,
    "translation_status" TEXT NOT NULL,
    "translation_note" TEXT,
    "translated_version_id" UUID,

    CONSTRAINT "prescription_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "prescriptions_consultation_id_key" ON "prescriptions"("consultation_id");

-- CreateIndex
CREATE UNIQUE INDEX "prescriptions_document_id_key" ON "prescriptions"("document_id");

-- CreateIndex
CREATE INDEX "prescriptions_doctor_id_updated_at_idx" ON "prescriptions"("doctor_id", "updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "prescription_versions_document_version_id_key" ON "prescription_versions"("document_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "prescription_versions_translated_version_id_key" ON "prescription_versions"("translated_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "prescription_versions_prescription_id_version_no_key" ON "prescription_versions"("prescription_id", "version_no");

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_consultation_id_fkey" FOREIGN KEY ("consultation_id") REFERENCES "consultations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "doctors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "patient_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_versions" ADD CONSTRAINT "prescription_versions_prescription_id_fkey" FOREIGN KEY ("prescription_id") REFERENCES "prescriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_versions" ADD CONSTRAINT "prescription_versions_document_version_id_fkey" FOREIGN KEY ("document_version_id") REFERENCES "patient_document_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_versions" ADD CONSTRAINT "prescription_versions_translated_version_id_fkey" FOREIGN KEY ("translated_version_id") REFERENCES "patient_document_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Integrity rules (Phase 9)
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_current_version_nonneg" CHECK ("current_version" >= 0);
ALTER TABLE "prescription_versions" ADD CONSTRAINT "prescription_versions_version_positive" CHECK ("version_no" >= 1);
ALTER TABLE "prescription_versions" ADD CONSTRAINT "prescription_versions_translation_status" CHECK ("translation_status" IN ('RENDERED', 'NOT_NEEDED', 'UNAVAILABLE'));
ALTER TABLE "prescription_versions" ADD CONSTRAINT "prescription_versions_amendment_reason" CHECK (("version_no" = 1) OR ("amendment_reason" IS NOT NULL));
-- Issued prescriptions are medical records: never edited or deleted.
CREATE TRIGGER prescription_versions_append_only BEFORE UPDATE OR DELETE ON "prescription_versions" FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
