import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StaffUser, UserRole } from '@prisma/client';
import { AuditAction, AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { createHash, randomBytes } from 'node:crypto';
import type { Env } from '../config/env';
import { EmailOutboxService } from '../notifications/email/email-outbox.service';
import type { RequestContext } from './auth.types';
import type { StaffAuthResponse, StaffProfileResponse } from './dto/staff-auth.dto';
import { PasswordService } from './password.service';
import { TokenService } from './token.service';

const INVALID_CREDENTIALS = 'Invalid email or password';
const RESET_TTL_MS = 30 * 60_000;
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

export const toStaffProfile = (s: StaffUser): StaffProfileResponse => ({
  id: s.id,
  name: s.name,
  email: s.email,
  role: s.role,
});

/** Backend Team sign-in. The single ADMIN account is created by `npm run admin:bootstrap`. */
@Injectable()
export class StaffAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    private readonly emails: EmailOutboxService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async login(email: string, password: string, ctx: RequestContext): Promise<StaffAuthResponse> {
    const staff = await this.prisma.staffUser.findUnique({ where: { email } });
    const ok = staff
      ? await this.passwords.verify(staff.passwordHash, password)
      : await this.passwords.verifyAgainstDummy(password);

    if (!staff || !ok || !staff.active) {
      await this.audit.recordSafely({
        action: AuditAction.STAFF_LOGIN_FAILED,
        actorRole: staff ? (staff.role as UserRole) : null,
        actorId: staff?.id ?? null,
        targetType: 'StaffUser',
        targetId: staff?.id,
        metadata: { reason: !staff ? 'unknown_email' : !ok ? 'wrong_password' : 'inactive' },
        ipAddress: ctx.ipAddress,
      });
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    // Password was correct: upgrade a hash made with weaker settings (best effort).
    if (this.passwords.needsRehash(staff.passwordHash)) {
      await this.passwords
        .hash(password)
        .then((passwordHash) => this.prisma.staffUser.update({ where: { id: staff.id }, data: { passwordHash } }))
        .catch(() => undefined);
    }

    const role = staff.role as UserRole; // StaffRole values are a subset of UserRole
    const tokens = await this.tokens.createSession(role, staff.id, ctx);
    await this.audit.recordSafely({
      action: AuditAction.STAFF_LOGIN_SUCCEEDED,
      actorRole: role,
      actorId: staff.id,
      targetType: 'StaffUser',
      targetId: staff.id,
      ipAddress: ctx.ipAddress,
    });
    return { staff: toStaffProfile(staff), tokens };
  }

  async me(id: string): Promise<StaffProfileResponse> {
    const staff = await this.prisma.staffUser.findFirst({ where: { id, active: true } });
    if (!staff) throw new NotFoundException('Staff user not found');
    return toStaffProfile(staff);
  }

  /** Used by refresh: deactivated staff, or a role mismatch, cannot renew a session. */
  async isActiveStaff(role: UserRole, id: string): Promise<boolean> {
    const staff = await this.prisma.staffUser.findUnique({ where: { id }, select: { active: true, role: true } });
    return !!staff && staff.active && (staff.role as UserRole) === role;
  }

  /** Always resolves the same way, so the response never reveals whether the email belongs to the account. */
  async requestReset(email: string, ctx: RequestContext): Promise<void> {
    const staff = await this.prisma.staffUser.findUnique({ where: { email } });
    if (!staff || !staff.active) return;
    const token = randomBytes(32).toString('base64url');
    await this.prisma.$transaction([
      this.prisma.staffPasswordReset.updateMany({ where: { staffId: staff.id, usedAt: null }, data: { usedAt: new Date() } }),
      this.prisma.staffPasswordReset.create({
        data: { staffId: staff.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + RESET_TTL_MS) },
      }),
    ]);
    const base = this.config.get('PATIENT_APP_URL', { infer: true }); // one web app serves every audience
    await this.emails.enqueue({
      to: staff.email,
      recipient: { role: UserRole.ADMIN, id: staff.id },
      template: 'STAFF_PASSWORD_RESET',
      subject: 'Reset your MeraApnaDoc Backend Team password',
      text: `Open this link within 30 minutes to choose a new password:\n${base}/backend-team/reset-password?token=${token}\n\nIf you did not ask for this, ignore this email; your password has not changed.`,
    });
    await this.audit.recordSafely({
      action: AuditAction.STAFF_PASSWORD_RESET_REQUESTED, actorRole: UserRole.ADMIN, actorId: staff.id,
      targetType: 'StaffUser', targetId: staff.id, ipAddress: ctx.ipAddress,
    });
  }

  /** The token works once and only before it expires. Every session is signed out afterwards. */
  async confirmReset(token: string, password: string, ctx: RequestContext): Promise<void> {
    const invalid = () => new UnauthorizedException('This reset link is invalid or has expired');
    const row = await this.prisma.staffPasswordReset.findUnique({ where: { tokenHash: sha256(token) }, include: { staff: true } });
    if (!row || row.usedAt || row.expiresAt <= new Date() || !row.staff.active) throw invalid();
    const passwordHash = await this.passwords.hash(password);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.staffPasswordReset.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
      if (count !== 1) throw invalid(); // a concurrent use of the same token
      await tx.staffUser.update({ where: { id: row.staffId }, data: { passwordHash } });
      await this.tokens.revokeAllForSubject(UserRole.ADMIN, row.staffId, tx);
    });
    await this.audit.recordSafely({
      action: AuditAction.STAFF_PASSWORD_RESET_COMPLETED, actorRole: UserRole.ADMIN, actorId: row.staffId,
      targetType: 'StaffUser', targetId: row.staffId, ipAddress: ctx.ipAddress,
    });
  }
}
