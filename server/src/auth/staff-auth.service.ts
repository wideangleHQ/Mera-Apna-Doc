import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { StaffUser, UserRole } from '@prisma/client';
import { AuditAction, AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import type { RequestContext } from './auth.types';
import type { StaffAuthResponse, StaffProfileResponse } from './dto/staff-auth.dto';
import { PasswordService } from './password.service';
import { TokenService } from './token.service';

const INVALID_CREDENTIALS = 'Invalid email or password';

export const toStaffProfile = (s: StaffUser): StaffProfileResponse => ({
  id: s.id,
  name: s.name,
  email: s.email,
  role: s.role,
});

/** Backend verifier and platform owner sign-in. Accounts are created by scripts/create-staff.ts. */
@Injectable()
export class StaffAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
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
}
