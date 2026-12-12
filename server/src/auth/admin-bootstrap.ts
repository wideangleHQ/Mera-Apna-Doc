import type { PrismaClient } from '@prisma/client';
import { PasswordService } from './password.service';

export class AdminBootstrapError extends Error {}

/**
 * Creates the one Backend Team account (role ADMIN). Refuses if any staff account already exists, so it can
 * never add a second one or overwrite the first. The database enforces the same rule (single-row unique index
 * and CHECK role = 'ADMIN'), so a race or a manual insert cannot get around it either.
 */
export async function bootstrapAdmin(
  prisma: PrismaClient,
  input: { email: string; name: string; password: string },
  passwords = new PasswordService(),
): Promise<{ id: string; email: string }> {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new AdminBootstrapError('ADMIN_EMAIL is not a valid email address.');
  if (!name) throw new AdminBootstrapError('ADMIN_NAME is required.');
  if (input.password.length < 12 || input.password.length > 128) {
    throw new AdminBootstrapError('ADMIN_PASSWORD must be 12 to 128 characters.');
  }
  if ((await prisma.staffUser.count()) > 0) {
    throw new AdminBootstrapError('The Backend Team account already exists; nothing was changed.');
  }
  const passwordHash = await passwords.hash(input.password);
  try {
    const s = await prisma.staffUser.create({ data: { email, name, role: 'ADMIN', passwordHash } });
    return { id: s.id, email: s.email };
  } catch {
    throw new AdminBootstrapError('The Backend Team account already exists; nothing was changed.');
  }
}
