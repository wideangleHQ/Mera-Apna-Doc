-- Patient sign-in uses the referral link passcode + mobile number (client decision); SMS OTP is not used.
-- Drops the OTP challenge table added earlier in Phase 5 (it only ever held short-lived sign-in codes).

-- DropForeignKey
ALTER TABLE "patient_otp_challenges" DROP CONSTRAINT "patient_otp_challenges_referral_id_fkey";

-- DropTable
DROP TABLE "patient_otp_challenges";

