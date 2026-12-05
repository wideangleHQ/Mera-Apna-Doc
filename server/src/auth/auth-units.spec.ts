import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { FieldEncryptionService } from '../common/crypto/field-encryption.service';
import { normalizeIndianMobile } from '../common/mobile';
import { stripDoctorPrefix } from '../doctors/doctor.presenter';
import { RolesGuard } from './guards';

describe('normalizeIndianMobile', () => {
  it.each([
    ['9876543210', '+919876543210'],
    ['+91 98765 43210', '+919876543210'],
    ['+91-98765-43210', '+919876543210'],
    ['09876543210', '+919876543210'],
    ['919876543210', '+919876543210'],
    ['00919876543210', '+919876543210'],
  ])('%s → %s', (input, expected) => expect(normalizeIndianMobile(input)).toBe(expected));

  it.each(['12345', '5876543210', '98765432101', 'abcdefghij', '', null, 9876543210])('rejects %p', (input) => {
    expect(normalizeIndianMobile(input)).toBeNull();
  });
});

describe('stripDoctorPrefix', () => {
  it.each([
    ['Dr. Asha Verma', 'Asha Verma'],
    ['dr asha', 'asha'],
    ['DR.  Asha', 'Asha'],
    ['Asha Verma', 'Asha Verma'],
    ['Drishti Rao', 'Drishti Rao'], // a name starting with "Dr" is not a prefix
  ])('%s → %s', (input, expected) => expect(stripDoctorPrefix(input)).toBe(expected));
});

describe('FieldEncryptionService', () => {
  const service = new FieldEncryptionService({
    get: () => randomBytes(32).toString('base64'),
  } as unknown as ConfigService<never, true>);

  it('round-trips and never produces the same ciphertext twice', () => {
    const a = service.encrypt('123456789012');
    const b = service.encrypt('123456789012');
    expect(a).not.toBe(b);
    expect(a).not.toContain('123456789012');
    expect(service.decrypt(a)).toBe('123456789012');
  });

  it('detects tampering', () => {
    const [v, iv, tag, ct] = service.encrypt('secret').split(':');
    const flipped = Buffer.from(ct, 'base64');
    flipped[0] ^= 0xff;
    expect(() => service.decrypt([v, iv, tag, flipped.toString('base64')].join(':'))).toThrow();
  });
});

describe('RolesGuard', () => {
  const contextFor = (role: UserRole | undefined, required: UserRole[] | undefined) => {
    const reflector = { getAllAndOverride: () => required } as unknown as Reflector;
    const ctx = {
      getHandler: () => undefined,
      getClass: () => undefined,
      switchToHttp: () => ({ getRequest: () => ({ method: 'GET', path: '/x', user: role ? { id: 'x', role, sessionId: 's' } : undefined }) }),
    } as unknown as ExecutionContext;
    const audit = { recordSafely: jest.fn().mockResolvedValue(undefined) };
    return { guard: new RolesGuard(reflector, audit as never), ctx, audit };
  };

  it('allows routes without @Roles', () => {
    const { guard, ctx } = contextFor(UserRole.PATIENT, undefined);
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('allows a matching role', () => {
    const { guard, ctx } = contextFor(UserRole.DOCTOR, [UserRole.DOCTOR]);
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('blocks other roles', () => {
    const { guard, ctx } = contextFor(UserRole.PATIENT, [UserRole.DOCTOR]);
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('audits every refusal (outcome DENIED) and nothing when allowed', () => {
    const denied = contextFor(UserRole.PATIENT, [UserRole.OWNER]);
    expect(() => denied.guard.canActivate(denied.ctx)).toThrow(ForbiddenException);
    expect(denied.audit.recordSafely).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ACCESS_DENIED', actorRole: UserRole.PATIENT, actorId: 'x', metadata: { requiredRoles: [UserRole.OWNER] } }),
    );
    const allowed = contextFor(UserRole.OWNER, [UserRole.OWNER]);
    allowed.guard.canActivate(allowed.ctx);
    expect(allowed.audit.recordSafely).not.toHaveBeenCalled();
  });
});

describe('PasswordService (Argon2id)', () => {
  const { PasswordService } = require('./password.service') as typeof import('./password.service');
  const { hash, Algorithm } = require('@node-rs/argon2') as typeof import('@node-rs/argon2');
  const service = new PasswordService();

  it('uses 64 MiB / 4 iterations by default (≈ bcrypt cost 12 effort)', async () => {
    expect(service.cost).toEqual({ memoryCost: 65536, timeCost: 4, parallelism: 1 });
    expect(await service.hash('Str0ngPass1')).toMatch(/^\$argon2id\$v=19\$m=65536,t=4,p=1\$/);
  });

  it('salts every hash uniquely — same password, different hashes, both verify', async () => {
    const [a, b] = await Promise.all([service.hash('Str0ngPass1'), service.hash('Str0ngPass1')]);
    expect(a).not.toBe(b);
    expect(a.split('$')[4]).not.toBe(b.split('$')[4]); // the embedded salts differ
    expect(await service.verify(a, 'Str0ngPass1')).toBe(true);
    expect(await service.verify(b, 'Str0ngPass1')).toBe(true);
    expect(await service.verify(a, 'wrong')).toBe(false);
  });

  it('flags weaker or non-Argon2id hashes for upgrade', async () => {
    const weak = await hash('x', { algorithm: Algorithm.Argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
    expect(service.needsRehash(weak)).toBe(true);
    expect(service.needsRehash(await service.hash('x'))).toBe(false);
    expect(service.needsRehash('$2b$12$abcdefghijklmnopqrstuv')).toBe(true); // bcrypt
  });
});
