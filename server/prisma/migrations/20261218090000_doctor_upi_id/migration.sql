-- Optional UPI ID beside the bank account. Additive, nullable.
ALTER TABLE "doctor_bank_details" ADD COLUMN "upi_id" TEXT;
