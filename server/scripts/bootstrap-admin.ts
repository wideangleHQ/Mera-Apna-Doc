/**
 * One-time creation of the single Backend Team account (role ADMIN).
 *
 *   ADMIN_EMAIL=... ADMIN_NAME="..." ADMIN_PASSWORD=... npm run admin:bootstrap
 *
 * The values come from the environment (or .env) only; the password is never printed.
 * Remove ADMIN_PASSWORD from the environment afterwards. Running it again changes nothing.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { AdminBootstrapError, bootstrapAdmin } from '../src/auth/admin-bootstrap';

async function main() {
  const { ADMIN_EMAIL, ADMIN_NAME, ADMIN_PASSWORD } = process.env;
  if (!ADMIN_EMAIL || !ADMIN_NAME || !ADMIN_PASSWORD) {
    console.error('Set ADMIN_EMAIL, ADMIN_NAME and ADMIN_PASSWORD in the environment.');
    process.exit(1);
  }
  const prisma = new PrismaClient();
  try {
    const admin = await bootstrapAdmin(prisma, { email: ADMIN_EMAIL, name: ADMIN_NAME, password: ADMIN_PASSWORD });
    console.log(`Backend Team account created: ${admin.email} (id ${admin.id}). Remove ADMIN_PASSWORD from the environment now.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof AdminBootstrapError ? err.message : 'Bootstrap failed.');
  process.exit(1);
});
