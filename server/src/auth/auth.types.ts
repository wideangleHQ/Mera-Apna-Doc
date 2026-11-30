import type { UserRole } from '@prisma/client';

/** Claims carried in the access token. */
export interface AccessTokenClaims {
  sub: string; // subject id (doctor id, patient id, ...)
  role: UserRole;
  sid: string; // auth session id — lets logout/revocation take effect immediately
}

/** The authenticated principal attached to each request by JwtAuthGuard. */
export interface AuthUser {
  id: string;
  role: UserRole;
  sessionId: string;
}

export interface IssuedTokens {
  tokenType: 'Bearer';
  accessToken: string;
  accessTokenExpiresIn: number; // seconds
  refreshToken: string;
  refreshTokenExpiresAt: string; // ISO timestamp
}

export interface RequestContext {
  ipAddress?: string | null;
  userAgent?: string | null;
}
