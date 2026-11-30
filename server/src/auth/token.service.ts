import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { UserRole } from '@prisma/client';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { AuditAction, AuditService } from '../audit/audit.service';
import type { Env } from '../config/env';
import { PrismaService, PrismaTx } from '../prisma/prisma.service';
import type { AccessTokenClaims, IssuedTokens, RequestContext } from './auth.types';

export const JWT_ISSUER = 'meraapnadoc-api';
export const JWT_AUDIENCE = 'meraapnadoc';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

/** Checks that the subject of a session may still hold one (e.g. doctor not deleted). */
export type SubjectValidator = (role: UserRole, subjectId: string) => Promise<boolean>;

/**
 * Issues short-lived JWT access tokens and long-lived opaque refresh tokens.
 *
 * - Refresh tokens are stored only as SHA-256 hashes (a DB leak does not leak usable tokens).
 * - Every refresh rotates the token. Presenting an already-rotated token is treated as theft:
 *   the whole session family is revoked.
 * - The access token carries the session id, so revoking a session takes effect immediately.
 */
@Injectable()
export class TokenService {
  private readonly accessTtl: number;
  private readonly refreshTtlMs: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
    config: ConfigService<Env, true>,
  ) {
    this.accessTtl = config.get('JWT_ACCESS_TTL_SECONDS', { infer: true });
    this.refreshTtlMs = config.get('REFRESH_TOKEN_TTL_DAYS', { infer: true }) * 24 * 60 * 60 * 1000;
  }

  /** Start a new session (login / registration). */
  async createSession(role: UserRole, subjectId: string, ctx: RequestContext, tx?: PrismaTx): Promise<IssuedTokens> {
    const db = tx ?? this.prisma;
    const refreshToken = this.newRefreshToken();
    const session = await db.authSession.create({
      data: {
        role,
        subjectId,
        familyId: randomUUID(),
        refreshTokenHash: sha256(refreshToken),
        expiresAt: new Date(Date.now() + this.refreshTtlMs),
        userAgent: ctx.userAgent ?? null,
        ipAddress: ctx.ipAddress ?? null,
      },
    });
    return this.buildTokens(role, subjectId, session.id, refreshToken, session.expiresAt);
  }

  /** Exchange a refresh token for a new token pair (rotation with reuse detection). */
  async refresh(refreshToken: string, ctx: RequestContext, isSubjectValid: SubjectValidator): Promise<IssuedTokens> {
    const invalid = () => new UnauthorizedException('Invalid or expired refresh token');
    const session = await this.prisma.authSession.findUnique({ where: { refreshTokenHash: sha256(refreshToken) } });
    if (!session) throw invalid();

    if (session.revokedAt) {
      if (session.replacedById) await this.handleReuse(session.familyId, session.role, session.subjectId, ctx);
      throw invalid();
    }
    if (session.expiresAt <= new Date()) throw invalid();
    if (!(await isSubjectValid(session.role, session.subjectId))) {
      await this.revokeFamily(session.familyId);
      throw invalid();
    }

    const nextToken = this.newRefreshToken();
    const next = await this.prisma.$transaction(async (tx) => {
      const created = await tx.authSession.create({
        data: {
          role: session.role,
          subjectId: session.subjectId,
          familyId: session.familyId,
          refreshTokenHash: sha256(nextToken),
          // Sliding expiry: an active user stays signed in; an idle one is logged out after the TTL.
          expiresAt: new Date(Date.now() + this.refreshTtlMs),
          userAgent: ctx.userAgent ?? session.userAgent,
          ipAddress: ctx.ipAddress ?? session.ipAddress,
        },
      });
      // Conditional update: if two refreshes race with the same token, only one wins.
      const { count } = await tx.authSession.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: new Date(), replacedById: created.id },
      });
      if (count !== 1) throw invalid();
      return created;
    });

    return this.buildTokens(session.role, session.subjectId, next.id, nextToken, next.expiresAt);
  }

  /** Revoke the session behind the current access token (logout). Idempotent. */
  async revokeSession(sessionId: string): Promise<void> {
    await this.prisma.authSession.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Revoke every session of a subject (e.g. account deletion, password change). */
  async revokeAllForSubject(role: UserRole, subjectId: string, tx?: PrismaTx): Promise<void> {
    const db = tx ?? this.prisma;
    await db.authSession.updateMany({
      where: { role, subjectId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** True if the session exists, is not revoked and has not expired. Used on every authenticated request. */
  async isSessionActive(sessionId: string, role: UserRole, subjectId: string): Promise<boolean> {
    const session = await this.prisma.authSession.findUnique({
      where: { id: sessionId },
      select: { role: true, subjectId: true, revokedAt: true, expiresAt: true },
    });
    return (
      !!session &&
      !session.revokedAt &&
      session.expiresAt > new Date() &&
      session.role === role &&
      session.subjectId === subjectId
    );
  }

  async verifyAccessToken(token: string): Promise<AccessTokenClaims> {
    return this.jwt.verifyAsync<AccessTokenClaims>(token, {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
  }

  private async handleReuse(familyId: string, role: UserRole, subjectId: string, ctx: RequestContext) {
    await this.revokeFamily(familyId);
    await this.audit.recordSafely({
      action: AuditAction.REFRESH_TOKEN_REUSE_DETECTED,
      actorRole: role,
      actorId: subjectId,
      targetType: 'AuthSessionFamily',
      targetId: familyId,
      ipAddress: ctx.ipAddress,
    });
  }

  private async revokeFamily(familyId: string) {
    await this.prisma.authSession.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private newRefreshToken(): string {
    return randomBytes(48).toString('base64url');
  }

  private async buildTokens(
    role: UserRole,
    subjectId: string,
    sessionId: string,
    refreshToken: string,
    refreshExpiresAt: Date,
  ): Promise<IssuedTokens> {
    const claims: AccessTokenClaims = { sub: subjectId, role, sid: sessionId };
    const accessToken = await this.jwt.signAsync(claims, {
      algorithm: 'HS256',
      expiresIn: this.accessTtl,
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    return {
      tokenType: 'Bearer',
      accessToken,
      accessTokenExpiresIn: this.accessTtl,
      refreshToken,
      refreshTokenExpiresAt: refreshExpiresAt.toISOString(),
    };
  }
}
