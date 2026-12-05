-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('PENDING', 'PROCESSING', 'RETRY_PENDING', 'COMPLETED', 'DEAD_LETTER', 'CANCELLED');

-- CreateEnum
CREATE TYPE "JobAttemptOutcome" AS ENUM ('SUCCEEDED', 'RETRYABLE_FAILURE', 'PERMANENT_FAILURE', 'TIMED_OUT', 'LOST');

-- CreateTable
CREATE TABLE "background_jobs" (
    "id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "priority" INTEGER NOT NULL DEFAULT 0,
    "run_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "correlation_id" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "locked_by" TEXT,
    "lock_expires_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "last_error" TEXT,
    "result" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "background_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_executions" (
    "id" BIGSERIAL NOT NULL,
    "job_id" UUID NOT NULL,
    "attempt" INTEGER NOT NULL,
    "worker_id" TEXT NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL,
    "finished_at" TIMESTAMP(3) NOT NULL,
    "duration_ms" INTEGER NOT NULL,
    "outcome" "JobAttemptOutcome" NOT NULL,
    "error_category" TEXT,
    "error_message" TEXT,

    CONSTRAINT "job_executions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "background_jobs_idempotency_key_key" ON "background_jobs"("idempotency_key");

-- CreateIndex
CREATE INDEX "background_jobs_status_run_at_priority_idx" ON "background_jobs"("status", "run_at", "priority");

-- CreateIndex
CREATE INDEX "background_jobs_type_created_at_idx" ON "background_jobs"("type", "created_at");

-- CreateIndex
CREATE INDEX "background_jobs_status_lock_expires_at_idx" ON "background_jobs"("status", "lock_expires_at");

-- CreateIndex
CREATE INDEX "job_executions_outcome_started_at_idx" ON "job_executions"("outcome", "started_at");

-- CreateIndex
CREATE UNIQUE INDEX "job_executions_job_id_attempt_key" ON "job_executions"("job_id", "attempt");

-- AddForeignKey
ALTER TABLE "job_executions" ADD CONSTRAINT "job_executions_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "background_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Integrity rules the application relies on.
ALTER TABLE "background_jobs"
  ADD CONSTRAINT "background_jobs_attempts_check" CHECK ("attempts" >= 0 AND "attempts" <= "max_attempts"),
  ADD CONSTRAINT "background_jobs_max_attempts_check" CHECK ("max_attempts" BETWEEN 1 AND 1000),
  ADD CONSTRAINT "background_jobs_type_check" CHECK ("type" ~ '^[a-z][a-z0-9.-]{2,63}$'),
  ADD CONSTRAINT "background_jobs_payload_size_check" CHECK (jsonb_typeof("payload") = 'object' AND octet_length("payload"::text) <= 4096),
  ADD CONSTRAINT "background_jobs_result_size_check" CHECK ("result" IS NULL OR octet_length("result"::text) <= 8192),
  ADD CONSTRAINT "background_jobs_last_error_size_check" CHECK ("last_error" IS NULL OR length("last_error") <= 2000),
  ADD CONSTRAINT "background_jobs_processing_lock_check" CHECK ("status" <> 'PROCESSING' OR ("locked_by" IS NOT NULL AND "lock_expires_at" IS NOT NULL)),
  ADD CONSTRAINT "background_jobs_final_check" CHECK ("status" NOT IN ('COMPLETED', 'DEAD_LETTER', 'CANCELLED') OR "finished_at" IS NOT NULL);

ALTER TABLE "job_executions"
  ADD CONSTRAINT "job_executions_duration_check" CHECK ("duration_ms" >= 0 AND "finished_at" >= "started_at"),
  ADD CONSTRAINT "job_executions_error_size_check" CHECK ("error_message" IS NULL OR length("error_message") <= 2000);
