-- Phase 5: doctor referral codes, patients, family members, OTP challenges, consultations,
-- and doctors.service_status (availability for new consultations). Additive only: no existing data changes.

-- CreateEnum
CREATE TYPE "DoctorServiceStatus" AS ENUM ('TRIAL', 'ACTIVE', 'BUFFER', 'HARD_PAUSED');

-- CreateEnum
CREATE TYPE "FamilyRelationship" AS ENUM ('SPOUSE', 'CHILD', 'PARENT', 'SIBLING', 'GRANDPARENT', 'GRANDCHILD', 'OTHER');

-- CreateEnum
CREATE TYPE "Gender" AS ENUM ('FEMALE', 'MALE', 'OTHER', 'UNDISCLOSED');

-- CreateEnum
CREATE TYPE "ConsultationStatus" AS ENUM ('NOT_ACTIVATED', 'ACTIVE', 'AWAITING_RESULTS', 'CLOSED_DOCTOR', 'CLOSED_NO_ACTION', 'CLOSED_AUTO');

-- AlterTable
ALTER TABLE "doctors" ADD COLUMN     "service_status" "DoctorServiceStatus" NOT NULL DEFAULT 'TRIAL';

-- CreateTable
CREATE TABLE "doctor_referrals" (
    "id" UUID NOT NULL,
    "doctor_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "languages" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "doctor_referrals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patients" (
    "id" UUID NOT NULL,
    "mobile" TEXT NOT NULL,
    "name" TEXT,
    "preferred_language" TEXT NOT NULL DEFAULT 'en',
    "first_referral_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "patients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "family_members" (
    "id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "relationship" "FamilyRelationship" NOT NULL,
    "date_of_birth" DATE,
    "gender" "Gender",
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "family_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_otp_challenges" (
    "id" UUID NOT NULL,
    "mobile" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "referral_id" UUID,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "ip_address" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_otp_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consultations" (
    "id" UUID NOT NULL,
    "public_id" TEXT,
    "doctor_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "family_member_id" UUID,
    "referral_id" UUID,
    "consult_again_of_id" UUID,
    "status" "ConsultationStatus" NOT NULL DEFAULT 'NOT_ACTIVATED',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "activated_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),

    CONSTRAINT "consultations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "doctor_referrals_code_key" ON "doctor_referrals"("code");

-- CreateIndex
CREATE INDEX "doctor_referrals_doctor_id_active_idx" ON "doctor_referrals"("doctor_id", "active");

-- CreateIndex
CREATE UNIQUE INDEX "patients_mobile_key" ON "patients"("mobile");

-- CreateIndex
CREATE INDEX "family_members_patient_id_deleted_at_idx" ON "family_members"("patient_id", "deleted_at");

-- CreateIndex
CREATE INDEX "patient_otp_challenges_mobile_created_at_idx" ON "patient_otp_challenges"("mobile", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "consultations_public_id_key" ON "consultations"("public_id");

-- CreateIndex
CREATE INDEX "consultations_patient_id_created_at_idx" ON "consultations"("patient_id", "created_at");

-- CreateIndex
CREATE INDEX "consultations_doctor_id_status_idx" ON "consultations"("doctor_id", "status");

-- AddForeignKey
ALTER TABLE "doctor_referrals" ADD CONSTRAINT "doctor_referrals_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "doctors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patients" ADD CONSTRAINT "patients_first_referral_id_fkey" FOREIGN KEY ("first_referral_id") REFERENCES "doctor_referrals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "family_members" ADD CONSTRAINT "family_members_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_otp_challenges" ADD CONSTRAINT "patient_otp_challenges_referral_id_fkey" FOREIGN KEY ("referral_id") REFERENCES "doctor_referrals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "doctors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_family_member_id_fkey" FOREIGN KEY ("family_member_id") REFERENCES "family_members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_referral_id_fkey" FOREIGN KEY ("referral_id") REFERENCES "doctor_referrals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_consult_again_of_id_fkey" FOREIGN KEY ("consult_again_of_id") REFERENCES "consultations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

