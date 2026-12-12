-- Doctor profile fields and the registration certificate. Additive only: new nullable columns, one new enum value.
ALTER TYPE "FileCategory" ADD VALUE IF NOT EXISTS 'DOCTOR_REGISTRATION_CERTIFICATE';

ALTER TABLE "doctors"
  ADD COLUMN "date_of_birth" DATE,
  ADD COLUMN "gender" "Gender",
  ADD COLUMN "qualifications" TEXT,
  ADD COLUMN "clinic_name" TEXT,
  ADD COLUMN "clinic_address" TEXT,
  ADD COLUMN "clinic_phone" TEXT,
  ADD COLUMN "registration_certificate_file_id" UUID;

CREATE UNIQUE INDEX "doctors_registration_certificate_file_id_key" ON "doctors"("registration_certificate_file_id");
ALTER TABLE "doctors"
  ADD CONSTRAINT "doctors_registration_certificate_file_id_fkey" FOREIGN KEY ("registration_certificate_file_id")
  REFERENCES "stored_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;
