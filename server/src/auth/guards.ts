import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserRole } from '@prisma/client';
import type { Request } from 'express';
import { AuditAction, AuditService } from '../audit/audit.service';
import type { AuthUser } from './auth.types';
import { IS_PUBLIC_KEY, ROLES_KEY } from './decorators';
import { TokenService } from './token.service';

/**
 * Global guard: every route needs a valid Bearer access token unless marked @Public().
 * Also checks the session is still live, so logout and account deletion apply immediately.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const header = req.headers.authorization;
    const [scheme, token] = typeof header === 'string' ? header.split(' ') : [];
    if (scheme !== 'Bearer' || !token) throw new UnauthorizedException('Missing access token');

    let claims;
    try {
      claims = await this.tokens.verifyAccessToken(token);
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }
    if (!(await this.tokens.isSessionActive(claims.sid, claims.role, claims.sub))) {
      throw new UnauthorizedException('Session is no longer active');
    }

    req.user = { id: claims.sub, role: claims.role, sessionId: claims.sid };
    return true;
  }
}

/** Global guard: enforces @Roles(...) where present. Refusals are audited (outcome DENIED) — signs of probing. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!roles || roles.length === 0) return true;
    const req = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const user = req.user;
    if (!user || !roles.includes(user.role)) {
      // Fire-and-forget: the refusal itself must not wait on, or fail because of, the audit write.
      void this.audit.recordSafely({
        action: AuditAction.ACCESS_DENIED,
        actorRole: user?.role ?? null,
        actorId: user?.id ?? null,
        targetType: 'Route',
        targetId: `${req.method} ${(req.route as { path?: string } | undefined)?.path ?? req.path}`.slice(0, 128),
        metadata: { requiredRoles: roles },
      });
      throw new ForbiddenException('You do not have access to this resource');
    }
    return true;
  }
}
