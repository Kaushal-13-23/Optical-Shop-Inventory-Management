import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  isAllowedOrigin,
  shouldUseSecureCookie,
  signSessionToken,
  verifySessionToken,
} from '@/lib/auth';
import { assertSuperAdminRole, hasRole, isSuperAdmin } from '@/lib/rbac';
import { LOGIN_LOCKOUT_MS, LoginThrottler } from '@/lib/throttle';
import {
  changePasswordSchema,
  createUserSchema,
  loginSchema,
  updateUserSchema,
} from '@/lib/validators';
import {
  generateNextUserId,
  toSafeUser,
  wouldDisableLastActiveSuperAdmin,
} from '@/services/users.service';

const TEST_SECRET = 'test-secret-with-at-least-thirty-two-characters-123456';

describe('validators (FR-AUTH, FR-USER, NFR-SEC-03)', () => {
  it('validates login payloads', () => {
    expect(loginSchema.safeParse({ username: 'owner', password: 'secret' }).success).toBe(true);
    expect(loginSchema.safeParse({ username: '', password: 'secret' }).success).toBe(false);
    expect(loginSchema.safeParse({ username: 'owner', password: '' }).success).toBe(false);
  });

  it('enforces username rules and password length >= 10 for user creation', () => {
    expect(
      createUserSchema.safeParse({ username: 'staff_1.ok-2', password: 'strongpassword' }).success,
    ).toBe(true);
    // Transforms uppercase to lowercase and accepts valid result
    expect(
      createUserSchema.parse({ username: 'StaffUser', password: 'strongpassword' }).username,
    ).toBe('staffuser');
    expect(createUserSchema.safeParse({ username: 'ab', password: 'strongpassword' }).success).toBe(
      false,
    );
    expect(
      createUserSchema.safeParse({ username: 'bad user!', password: 'strongpassword' }).success,
    ).toBe(false);
    expect(createUserSchema.safeParse({ username: 'validuser', password: 'short' }).success).toBe(
      false,
    );
  });

  it('rejects unchanged password in changePasswordSchema', () => {
    expect(
      changePasswordSchema.safeParse({
        current_password: 'samepassword1',
        new_password: 'samepassword1',
      }).success,
    ).toBe(false);
    expect(
      changePasswordSchema.safeParse({
        current_password: 'oldpassword1',
        new_password: 'newpassword1',
      }).success,
    ).toBe(true);
  });

  it('requires status or new_password in updateUserSchema', () => {
    expect(updateUserSchema.safeParse({ user_id: 'USR-002' }).success).toBe(false);
    expect(updateUserSchema.safeParse({ user_id: 'USR-002', status: 'DISABLED' }).success).toBe(
      true,
    );
    expect(
      updateUserSchema.safeParse({ user_id: 'USR-002', new_password: 'resetpassword1' }).success,
    ).toBe(true);
  });
});

describe('LoginThrottler (FR-AUTH-06)', () => {
  it('locks username after 5 failures for 15 minutes and unlocks after expiry', () => {
    const throttler = new LoginThrottler();
    const t0 = 1_700_000_000_000;

    for (let i = 0; i < 4; i++) {
      expect(throttler.recordFailure('StaffOne', t0).allowed).toBe(true);
    }
    const fifth = throttler.recordFailure('staffone', t0);
    expect(fifth.allowed).toBe(false);
    expect(fifth.retryAfterSeconds).toBe(LOGIN_LOCKOUT_MS / 1000);

    expect(throttler.check('STAFFONE', t0 + 60_000).allowed).toBe(false);
    expect(throttler.check('staffone', t0 + LOGIN_LOCKOUT_MS).allowed).toBe(true);
  });

  it('clears failures on successful login', () => {
    const throttler = new LoginThrottler();
    throttler.recordFailure('alice');
    throttler.recordFailure('alice');
    throttler.recordSuccess('ALICE');
    expect(throttler.check('alice').allowed).toBe(true);
    expect(throttler.recordFailure('alice').allowed).toBe(true);
  });
});

describe('RBAC pure helpers (FR-AUTH-04)', () => {
  it('distinguishes SUPER_ADMIN from ADMIN', () => {
    expect(isSuperAdmin('SUPER_ADMIN')).toBe(true);
    expect(isSuperAdmin('ADMIN')).toBe(false);
    expect(hasRole('ADMIN', ['ADMIN', 'SUPER_ADMIN'])).toBe(true);
    expect(hasRole('ADMIN', ['SUPER_ADMIN'])).toBe(false);
    expect(() => assertSuperAdminRole('SUPER_ADMIN')).not.toThrow();
    expect(() => assertSuperAdminRole('ADMIN')).toThrow(/Super Admin/i);
  });
});

describe('JWT & Origin helpers (FR-AUTH-02, NFR-SEC-01, NFR-SEC-07)', () => {
  const prevSecret = process.env.SESSION_SECRET;
  const prevNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    process.env.SESSION_SECRET = TEST_SECRET;
  });

  afterEach(() => {
    process.env.SESSION_SECRET = prevSecret;
    (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
  });

  it('signs and verifies valid JWT, rejects forged and expired tokens', async () => {
    const now = Date.now();
    const token = await signSessionToken(
      { user_id: 'USR-001', username: 'owner', role: 'SUPER_ADMIN' },
      now,
    );

    const valid = await verifySessionToken(token, new Date(now + 60_000));
    expect(valid).toEqual({ user_id: 'USR-001', username: 'owner', role: 'SUPER_ADMIN' });

    // Forged signature
    const parts = token.split('.');
    const forged = `${parts[0]}.${parts[1]}.forgedsignature`;
    expect(await verifySessionToken(forged, new Date(now))).toBeNull();

    // Expired after 8 hours + 1 second
    expect(await verifySessionToken(token, new Date(now + 8 * 60 * 60 * 1000 + 1000))).toBeNull();
  });

  it('validates Origin header against expected host', () => {
    expect(isAllowedOrigin('https://shop.example.com', 'shop.example.com')).toBe(true);
    expect(isAllowedOrigin('http://localhost:3000', 'localhost:3000')).toBe(true);
    expect(isAllowedOrigin(null, 'shop.example.com')).toBe(false);
    expect(isAllowedOrigin('not-a-url', 'shop.example.com')).toBe(false);
    expect(isAllowedOrigin('https://evil.example.com', 'shop.example.com')).toBe(false);
  });

  it('uses Secure cookie except on localhost development', () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'development';
    expect(
      shouldUseSecureCookie({
        headers: new Headers({ host: 'localhost:3000' }),
        url: 'http://localhost:3000/api/auth/login',
      }),
    ).toBe(false);
    expect(
      shouldUseSecureCookie({
        headers: new Headers({ host: 'pos.example.com', 'x-forwarded-proto': 'https' }),
        url: 'https://pos.example.com/api/auth/login',
      }),
    ).toBe(true);

    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    expect(
      shouldUseSecureCookie({
        headers: new Headers({ host: 'localhost:3000' }),
        url: 'http://localhost:3000/api/auth/login',
      }),
    ).toBe(true);
  });
});

describe('User service pure helpers (FR-USER-03, NFR-SEC-02)', () => {
  it('strips password_hash in toSafeUser', () => {
    const safe = toSafeUser({
      user_id: 'USR-001',
      username: 'owner',
      password_hash: '$2b$12$secret',
      role: 'SUPER_ADMIN',
      status: 'ACTIVE',
    });
    expect('password_hash' in safe).toBe(false);
    expect(safe).toEqual({
      user_id: 'USR-001',
      username: 'owner',
      role: 'SUPER_ADMIN',
      status: 'ACTIVE',
    });
  });

  it('prevents disabling the last active Super Admin', () => {
    const single = [
      { user_id: 'USR-001', role: 'SUPER_ADMIN' as const, status: 'ACTIVE' as const },
      { user_id: 'USR-002', role: 'ADMIN' as const, status: 'ACTIVE' as const },
    ];
    expect(wouldDisableLastActiveSuperAdmin(single, 'USR-001', 'DISABLED')).toBe(true);
    expect(wouldDisableLastActiveSuperAdmin(single, 'USR-002', 'DISABLED')).toBe(false);

    const two = [
      ...single,
      { user_id: 'USR-003', role: 'SUPER_ADMIN' as const, status: 'ACTIVE' as const },
    ];
    expect(wouldDisableLastActiveSuperAdmin(two, 'USR-001', 'DISABLED')).toBe(false);
  });

  it('generates sequential USR-NNN identifiers', () => {
    expect(generateNextUserId([])).toBe('USR-001');
    expect(generateNextUserId(['USR-001', 'USR-002'])).toBe('USR-003');
  });
});
