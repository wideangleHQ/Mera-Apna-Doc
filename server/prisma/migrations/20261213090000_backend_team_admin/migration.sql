-- Backend Team: exactly one account, fixed role ADMIN.
-- Refuses to run if the existing data would violate that, rather than changing or deleting any account.
DO $$
BEGIN
  IF (SELECT count(*) FROM "staff_users") > 1 THEN
    RAISE EXCEPTION 'staff_users has more than one row; keep exactly one account before applying this migration';
  END IF;
  IF EXISTS (SELECT 1 FROM "staff_users" WHERE "role"::text NOT IN ('OWNER', 'ADMIN')) THEN
    RAISE EXCEPTION 'staff_users holds a non-owner account; remove it before applying this migration';
  END IF;
END $$;

ALTER TYPE "UserRole" RENAME VALUE 'OWNER' TO 'ADMIN';
ALTER TYPE "StaffRole" RENAME VALUE 'OWNER' TO 'ADMIN';

-- Database-level guarantees: only the ADMIN role, and never more than one row.
ALTER TABLE "staff_users" ADD CONSTRAINT "staff_users_role_admin_only" CHECK ("role"::text = 'ADMIN');
CREATE UNIQUE INDEX "staff_users_single_admin" ON "staff_users" ((true));

CREATE TABLE "staff_password_resets" (
    "id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "staff_password_resets_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "staff_password_resets_token_hash_key" ON "staff_password_resets"("token_hash");
CREATE INDEX "staff_password_resets_staff_id_idx" ON "staff_password_resets"("staff_id");
ALTER TABLE "staff_password_resets" ADD CONSTRAINT "staff_password_resets_staff_id_fkey"
  FOREIGN KEY ("staff_id") REFERENCES "staff_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
