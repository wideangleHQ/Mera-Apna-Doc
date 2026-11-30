-- CreateEnum
CREATE TYPE "StaffRole" AS ENUM ('VERIFIER', 'OWNER');

-- AlterTable
ALTER TABLE "doctors" ADD COLUMN     "deleted_mobile" TEXT,
ADD COLUMN     "nmc_reviewed_by_id" UUID,
ALTER COLUMN "mobile" DROP NOT NULL;

-- CreateTable
CREATE TABLE "staff_users" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "StaffRole" NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staff_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "recipient_role" "UserRole" NOT NULL,
    "recipient_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "data" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_at" TIMESTAMP(3),

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "staff_users_email_key" ON "staff_users"("email");

-- CreateIndex
CREATE INDEX "notifications_recipient_role_recipient_id_created_at_idx" ON "notifications"("recipient_role", "recipient_id", "created_at");

-- CreateIndex
CREATE INDEX "notifications_recipient_role_recipient_id_read_at_idx" ON "notifications"("recipient_role", "recipient_id", "read_at");

-- CreateIndex
CREATE INDEX "doctors_nmc_status_created_at_idx" ON "doctors"("nmc_status", "created_at");

-- CreateIndex
CREATE INDEX "doctors_deleted_mobile_idx" ON "doctors"("deleted_mobile");
