-- CreateEnum
CREATE TYPE "MonthlyReportStatus" AS ENUM ('PENDING', 'GENERATING', 'GENERATED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "MonthlyReportDeliveryStatus" AS ENUM ('NOT_STARTED', 'QUEUED', 'DELIVERED', 'PARTIAL', 'FAILED', 'SKIPPED');

-- AlterEnum
ALTER TYPE "FileCategory" ADD VALUE 'MONTHLY_REPORT_ARCHIVE';

-- CreateTable
CREATE TABLE "monthly_reports" (
    "id" UUID NOT NULL,
    "doctor_id" UUID NOT NULL,
    "period" VARCHAR(7) NOT NULL,
    "period_start" TIMESTAMP(3) NOT NULL,
    "period_end" TIMESTAMP(3) NOT NULL,
    "timezone" VARCHAR(64) NOT NULL,
    "status" "MonthlyReportStatus" NOT NULL DEFAULT 'PENDING',
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "generation_started_at" TIMESTAMP(3),
    "generated_at" TIMESTAMP(3),
    "pending_archive_key" TEXT,
    "archive_file_id" UUID,
    "archive_name" TEXT,
    "archive_sha256" CHAR(64),
    "archive_bytes" INTEGER,
    "consultation_count" INTEGER NOT NULL DEFAULT 0,
    "document_count" INTEGER NOT NULL DEFAULT 0,
    "missing_document_count" INTEGER NOT NULL DEFAULT 0,
    "payment_count" INTEGER NOT NULL DEFAULT 0,
    "total_paise" INTEGER NOT NULL DEFAULT 0,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'INR',
    "failure_reason" TEXT,
    "delivery_status" "MonthlyReportDeliveryStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "notified_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "monthly_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monthly_report_deliveries" (
    "id" UUID NOT NULL,
    "report_id" UUID NOT NULL,
    "recipient_role" "UserRole" NOT NULL,
    "recipient_id" UUID NOT NULL,
    "notification_id" UUID,
    "email_outbox_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "monthly_report_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "monthly_reports_archive_file_id_key" ON "monthly_reports"("archive_file_id");

-- CreateIndex
CREATE INDEX "monthly_reports_period_status_idx" ON "monthly_reports"("period", "status");

-- CreateIndex
CREATE INDEX "monthly_reports_status_updated_at_idx" ON "monthly_reports"("status", "updated_at");

-- CreateIndex
CREATE INDEX "monthly_reports_delivery_status_idx" ON "monthly_reports"("delivery_status");

-- CreateIndex
CREATE UNIQUE INDEX "monthly_reports_doctor_id_period_key" ON "monthly_reports"("doctor_id", "period");

-- CreateIndex
CREATE UNIQUE INDEX "monthly_report_deliveries_report_id_recipient_role_recipien_key" ON "monthly_report_deliveries"("report_id", "recipient_role", "recipient_id");

-- AddForeignKey
ALTER TABLE "monthly_reports" ADD CONSTRAINT "monthly_reports_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "doctors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monthly_reports" ADD CONSTRAINT "monthly_reports_archive_file_id_fkey" FOREIGN KEY ("archive_file_id") REFERENCES "stored_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monthly_report_deliveries" ADD CONSTRAINT "monthly_report_deliveries_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "monthly_reports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ------------------------------------------------------------------------------------------- integrity rules
ALTER TABLE "monthly_reports"
  ADD CONSTRAINT "monthly_reports_period_check" CHECK ("period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  ADD CONSTRAINT "monthly_reports_window_check" CHECK ("period_end" > "period_start"),
  ADD CONSTRAINT "monthly_reports_counts_check" CHECK ("attempt" >= 0 AND "consultation_count" >= 0 AND "document_count" >= 0
    AND "missing_document_count" >= 0 AND "payment_count" >= 0 AND "total_paise" >= 0),
  -- A GENERATED report always has its verified archive.
  ADD CONSTRAINT "monthly_reports_generated_check" CHECK ("status" <> 'GENERATED'
    OR ("archive_file_id" IS NOT NULL AND "archive_sha256" IS NOT NULL AND "archive_bytes" > 0 AND "generated_at" IS NOT NULL)),
  ADD CONSTRAINT "monthly_reports_currency_check" CHECK ("currency" = 'INR');

-- Report and delivery history is never deleted (audit trail of what was sent to whom).
CREATE TRIGGER monthly_reports_no_delete BEFORE DELETE ON "monthly_reports" FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
CREATE TRIGGER monthly_report_deliveries_append_only BEFORE UPDATE OR DELETE ON "monthly_report_deliveries" FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
