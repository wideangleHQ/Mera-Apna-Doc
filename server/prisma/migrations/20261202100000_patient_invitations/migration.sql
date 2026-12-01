-- Personal patient invitations: the doctor enters a patient name + mobile; the link carries a passcode
-- (first 3 letters of the patient name + last 4 digits of the patient mobile). Additive only.

-- CreateTable
CREATE TABLE "patient_invitations" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "doctor_id" UUID NOT NULL,
    "referral_id" UUID NOT NULL,
    "patient_name" TEXT NOT NULL,
    "patient_mobile" TEXT NOT NULL,
    "patient_id" UUID,
    "first_used_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "patient_invitations_code_key" ON "patient_invitations"("code");

-- CreateIndex
CREATE INDEX "patient_invitations_doctor_id_created_at_idx" ON "patient_invitations"("doctor_id", "created_at");

-- CreateIndex
CREATE INDEX "patient_invitations_doctor_id_patient_mobile_idx" ON "patient_invitations"("doctor_id", "patient_mobile");

-- AddForeignKey
ALTER TABLE "patient_invitations" ADD CONSTRAINT "patient_invitations_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "doctors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_invitations" ADD CONSTRAINT "patient_invitations_referral_id_fkey" FOREIGN KEY ("referral_id") REFERENCES "doctor_referrals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_invitations" ADD CONSTRAINT "patient_invitations_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

