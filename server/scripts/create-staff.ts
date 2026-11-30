/**
 * Create (or reset the password of) a backend staff account.
 *
 *   npm run staff:create -- --role OWNER --email owner@example.com --name "Deepak Rohella"
 *   npm run staff:create -- --role VERIFIER --email verifier@example.com --name "Verifier 1"
 *
 * Password: taken from the STAFF_PASSWORD env var, otherwise a strong one is generated and printed once.
 * Re-running for an existing email updates name/role/password and re-activates the account.
 */
import 'dotenv/config';
import { PrismaClient, StaffRole } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { PasswordService } from '../src/auth/password.service';

async function main() {
  const { values } = parseArgs({
    options: {
      role: { type: 'string' },
      email: { type: 'string' },
      name: { type: 'string' },
    },
  });
  const role = values.role?.toUpperCase();
  const email = values.email?.trim().toLowerCase();
  const name = values.name?.trim();

  if (!role || !(role in StaffRole) || !email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !name) {
    console.error('Usage: npm run staff:create -- --role VERIFIER|OWNER --email <email> --name "<full name>"');
    process.exit(1);
  }

  const generated = !process.env.STAFF_PASSWORD;
  const password = process.env.STAFF_PASSWORD ?? randomBytes(18).toString('base64url');
  if (password.length < 12) {
    console.error('STAFF_PASSWORD must be at least 12 characters.');
    process.exit(1);
  }

  const prisma = new PrismaClient();
  try {
    const passwordHash = await new PasswordService().hash(password);
    const staff = await prisma.staffUser.upsert({
      where: { email },
      create: { email, name, role: role as StaffRole, passwordHash },
      update: { name, role: role as StaffRole, passwordHash, active: true },
    });
    console.log(`Staff user ready: ${staff.name} <${staff.email}> role=${staff.role} id=${staff.id}`);
    if (generated) console.log(`Generated password (shown once — store it in a password manager): ${password}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
