-- CreateEnum
CREATE TYPE "SubscriptionFeeType" AS ENUM ('ONBOARDING', 'PLAN');

-- CreateEnum
CREATE TYPE "DoctorPaymentPurpose" AS ENUM ('ONBOARDING', 'SUBSCRIPTION_PURCHASE', 'SUBSCRIPTION_RENEWAL');

-- AlterTable
-- onboarding_due_at is added nullable, backfilled for existing doctors (trial end + 30 days, the approved rule),
-- then made NOT NULL.
ALTER TABLE "doctors" ADD COLUMN     "onboarding_due_at" TIMESTAMP(3),
ADD COLUMN     "onboarding_paid_at" TIMESTAMP(3),
ADD COLUMN     "plan_paid_through" TIMESTAMP(3),
ADD COLUMN     "service_status_changed_at" TIMESTAMP(3);

UPDATE "doctors" SET "onboarding_due_at" = "trial_ends_at" + INTERVAL '30 days' WHERE "onboarding_due_at" IS NULL;
ALTER TABLE "doctors" ALTER COLUMN "onboarding_due_at" SET NOT NULL;

-- CreateTable
CREATE TABLE "subscription_plans" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "duration_months" INTEGER NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscription_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "doctor_payments" (
    "id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "doctor_id" UUID NOT NULL,
    "purpose" "DoctorPaymentPurpose" NOT NULL,
    "fee_type" "SubscriptionFeeType" NOT NULL,
    "plan_id" UUID,
    "plan_code" TEXT,
    "duration_months" INTEGER,
    "amount_paise" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" "PaymentStatus" NOT NULL DEFAULT 'CREATED',
    "gateway" TEXT NOT NULL,
    "gateway_order_id" TEXT,
    "gateway_payment_id" TEXT,
    "gateway_status" TEXT,
    "failure_code" TEXT,
    "failure_reason" TEXT,
    "requires_review" BOOLEAN NOT NULL DEFAULT false,
    "review_reason" TEXT,
    "paid_at" TIMESTAMP(3),
    "last_checked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "doctor_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "doctor_payment_events" (
    "id" BIGSERIAL NOT NULL,
    "doctor_payment_id" UUID NOT NULL,
    "from_status" "PaymentStatus",
    "to_status" "PaymentStatus" NOT NULL,
    "source" TEXT NOT NULL,
    "gateway_payment_id" TEXT,
    "gateway_status" TEXT,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "doctor_payment_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "doctor_subscriptions" (
    "id" UUID NOT NULL,
    "doctor_id" UUID NOT NULL,
    "fee_type" "SubscriptionFeeType" NOT NULL,
    "doctor_payment_id" UUID NOT NULL,
    "plan_id" UUID,
    "plan_code" TEXT,
    "plan_name" TEXT,
    "duration_months" INTEGER,
    "amount_paise" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "period_start" TIMESTAMP(3),
    "period_end" TIMESTAMP(3),
    "paid_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "doctor_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_events" (
    "id" BIGSERIAL NOT NULL,
    "doctor_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "from_status" "DoctorServiceStatus",
    "to_status" "DoctorServiceStatus",
    "reason" TEXT,
    "data" JSONB,
    "dedupe_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "subscription_plans_code_key" ON "subscription_plans"("code");

-- CreateIndex
CREATE UNIQUE INDEX "doctor_payments_reference_key" ON "doctor_payments"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "doctor_payments_gateway_order_id_key" ON "doctor_payments"("gateway_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "doctor_payments_gateway_payment_id_key" ON "doctor_payments"("gateway_payment_id");

-- CreateIndex
CREATE INDEX "doctor_payments_doctor_id_created_at_idx" ON "doctor_payments"("doctor_id", "created_at");

-- CreateIndex
CREATE INDEX "doctor_payments_status_updated_at_idx" ON "doctor_payments"("status", "updated_at");

-- CreateIndex
CREATE INDEX "doctor_payments_requires_review_idx" ON "doctor_payments"("requires_review");

-- CreateIndex
CREATE INDEX "doctor_payments_paid_at_idx" ON "doctor_payments"("paid_at");

-- CreateIndex
CREATE INDEX "doctor_payment_events_doctor_payment_id_id_idx" ON "doctor_payment_events"("doctor_payment_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "doctor_subscriptions_doctor_payment_id_key" ON "doctor_subscriptions"("doctor_payment_id");

-- CreateIndex
CREATE INDEX "doctor_subscriptions_doctor_id_period_end_idx" ON "doctor_subscriptions"("doctor_id", "period_end");

-- CreateIndex
CREATE INDEX "doctor_subscriptions_fee_type_paid_at_idx" ON "doctor_subscriptions"("fee_type", "paid_at");

-- CreateIndex
CREATE INDEX "doctor_subscriptions_plan_code_paid_at_idx" ON "doctor_subscriptions"("plan_code", "paid_at");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_events_dedupe_key_key" ON "subscription_events"("dedupe_key");

-- CreateIndex
CREATE INDEX "subscription_events_doctor_id_id_idx" ON "subscription_events"("doctor_id", "id");

-- CreateIndex
CREATE INDEX "subscription_events_type_created_at_idx" ON "subscription_events"("type", "created_at");

-- CreateIndex
CREATE INDEX "doctors_service_status_idx" ON "doctors"("service_status");

-- CreateIndex
CREATE INDEX "doctors_plan_paid_through_idx" ON "doctors"("plan_paid_through");

-- AddForeignKey
ALTER TABLE "doctor_payments" ADD CONSTRAINT "doctor_payments_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "doctors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctor_payments" ADD CONSTRAINT "doctor_payments_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctor_payment_events" ADD CONSTRAINT "doctor_payment_events_doctor_payment_id_fkey" FOREIGN KEY ("doctor_payment_id") REFERENCES "doctor_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctor_subscriptions" ADD CONSTRAINT "doctor_subscriptions_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "doctors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctor_subscriptions" ADD CONSTRAINT "doctor_subscriptions_doctor_payment_id_fkey" FOREIGN KEY ("doctor_payment_id") REFERENCES "doctor_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctor_subscriptions" ADD CONSTRAINT "doctor_subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_events" ADD CONSTRAINT "subscription_events_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "doctors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ------------------------------------------------------------------------------------------- integrity rules

-- Money is integer paise, positive, INR only (as for patient payments).
ALTER TABLE "subscription_plans" ADD CONSTRAINT "subscription_plans_amount_positive" CHECK ("amount_paise" > 0),
  ADD CONSTRAINT "subscription_plans_duration_range" CHECK ("duration_months" BETWEEN 1 AND 60),
  ADD CONSTRAINT "subscription_plans_currency_inr" CHECK ("currency" = 'INR');

ALTER TABLE "doctor_payments" ADD CONSTRAINT "doctor_payments_amount_positive" CHECK ("amount_paise" > 0),
  ADD CONSTRAINT "doctor_payments_currency_inr" CHECK ("currency" = 'INR'),
  -- Onboarding is never a plan; a plan payment always carries its plan snapshot.
  ADD CONSTRAINT "doctor_payments_fee_type_shape" CHECK (
    ("fee_type" = 'ONBOARDING' AND "purpose" = 'ONBOARDING' AND "plan_id" IS NULL AND "duration_months" IS NULL)
    OR ("fee_type" = 'PLAN' AND "purpose" IN ('SUBSCRIPTION_PURCHASE', 'SUBSCRIPTION_RENEWAL')
        AND "plan_id" IS NOT NULL AND "plan_code" IS NOT NULL AND "duration_months" BETWEEN 1 AND 60)
  ),
  ADD CONSTRAINT "doctor_payments_paid_when_captured" CHECK ("status" <> 'CAPTURED' OR "paid_at" IS NOT NULL);

ALTER TABLE "doctor_subscriptions" ADD CONSTRAINT "doctor_subscriptions_amount_positive" CHECK ("amount_paise" > 0),
  ADD CONSTRAINT "doctor_subscriptions_shape" CHECK (
    ("fee_type" = 'ONBOARDING' AND "plan_id" IS NULL AND "period_start" IS NULL AND "period_end" IS NULL)
    OR ("fee_type" = 'PLAN' AND "plan_id" IS NOT NULL AND "period_start" IS NOT NULL AND "period_end" > "period_start")
  );

-- The onboarding fee is charged once per doctor, ever (BR-12).
CREATE UNIQUE INDEX "doctor_subscriptions_one_onboarding_per_doctor"
  ON "doctor_subscriptions"("doctor_id") WHERE "fee_type" = 'ONBOARDING';

-- Billing history is append-only (same trigger function as the patient ledger).
CREATE TRIGGER doctor_subscriptions_append_only
  BEFORE UPDATE OR DELETE ON "doctor_subscriptions"
  FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
CREATE TRIGGER doctor_payment_events_append_only
  BEFORE UPDATE OR DELETE ON "doctor_payment_events"
  FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
CREATE TRIGGER subscription_events_append_only
  BEFORE UPDATE OR DELETE ON "subscription_events"
  FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();

-- A gateway order belongs to exactly one domain: never both a consultation payment and a doctor payment.
CREATE OR REPLACE FUNCTION prevent_cross_domain_gateway_order() RETURNS trigger AS $$
BEGIN
  IF NEW.gateway_order_id IS NULL THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'doctor_payments' AND EXISTS (SELECT 1 FROM payments WHERE gateway_order_id = NEW.gateway_order_id) THEN
    RAISE EXCEPTION 'gateway order % already belongs to a consultation payment', NEW.gateway_order_id USING ERRCODE = 'unique_violation';
  END IF;
  IF TG_TABLE_NAME = 'payments' AND EXISTS (SELECT 1 FROM doctor_payments WHERE gateway_order_id = NEW.gateway_order_id) THEN
    RAISE EXCEPTION 'gateway order % already belongs to a doctor payment', NEW.gateway_order_id USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER doctor_payments_order_domain BEFORE INSERT OR UPDATE OF gateway_order_id ON "doctor_payments"
  FOR EACH ROW EXECUTE FUNCTION prevent_cross_domain_gateway_order();
CREATE TRIGGER payments_order_domain BEFORE INSERT OR UPDATE OF gateway_order_id ON "payments"
  FOR EACH ROW EXECUTE FUNCTION prevent_cross_domain_gateway_order();

-- ------------------------------------------------------------------------------------------------ plan seed
-- Approved prices (08_doctor_subscription_and_billing.md, BR-13). Re-running never overwrites a changed price.
INSERT INTO "subscription_plans" ("id", "code", "name", "duration_months", "amount_paise", "currency", "active", "sort_order", "updated_at") VALUES
  (gen_random_uuid(), 'QUARTERLY',   'Quarterly (3 months)',   3,  150000, 'INR', true, 1, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'HALF_YEARLY', 'Half-yearly (6 months)', 6,  300000, 'INR', true, 2, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'ANNUAL',      'Annual (12 months)',     12, 600000, 'INR', true, 3, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
