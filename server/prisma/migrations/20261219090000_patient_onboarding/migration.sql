-- Details and terms collected before payment. Additive, all nullable; existing rows are untouched.
ALTER TABLE "consultations"
  ADD COLUMN "patient_first_name" TEXT,
  ADD COLUMN "patient_last_name" TEXT,
  ADD COLUMN "patient_age" INTEGER,
  ADD COLUMN "patient_gender" "Gender",
  ADD COLUMN "terms_version" TEXT,
  ADD COLUMN "terms_accepted_at" TIMESTAMP(3);
