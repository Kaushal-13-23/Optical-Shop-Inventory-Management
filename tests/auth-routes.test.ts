import bcrypt from 'bcryptjs';
import { NextRequest } from 'next/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserRecord } from '@/types/domain';

const mockUsers: UserRecord[] = [];

vi.mock('@/lib/sheets', () => ({
  listUsers: vi.fn(async () => mockUsers.map((data, idx) => ({ rowNumber: idx + 2, data }))),
  appendUser: vi.fn(async (user: UserRecord) => {
    mockUsers.push({ ...user });
  }),
  updateUserRow: vi.fn(async (rowNumber: number, user: UserRecord) => {
    const idx = rowNumber - 2;
    if (idx >= 0 && idx < mockUsers.length) {
      mockUsers[idx] = { ...user };
    }
  }),
}));

import { POST as loginPost } from '@/app/api/auth/login/route';
import { POST as logoutPost } from '@/app/api/auth/logout/route';
import { POST as passwordPost } from '@/app/api/auth/password/route';
import { GET as usersGet, PATCH as usersPatch, POST as usersPost } from '@/app/api/users/route';
import { SESSION_COOKIE_NAME, invalidateActiveUserCache, signSessionToken } from '@/lib/auth';
import { loginThrottler } from '@/lib/throttle';

const ORIGIN = 'http://localhost:3000';
const SUPER_PASS = 'SuperPass1234!';
const ADMIN_PASS = 'AdminPass1234!';
let superHash = '';
let adminHash = '';

function makeRequest(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    cookieToken?: string;
    origin?: string | null;
  } = {},
): NextRequest {
  const headers = new Headers();
  headers.set('host', 'localhost:3000');
  if (options.origin !== null) {
    headers.set('origin', options.origin ?? ORIGIN);
  }
  if (options.body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  if (options.cookieToken) {
    headers.set('cookie', `${SESSION_COOKIE_NAME}=${options.cookieToken}`);
  }
  return new NextRequest(`${ORIGIN}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

describe('Auth & Users API routes (FR-AUTH, FR-USER, AC-02, AC-10)', () => {
  beforeAll(async () => {
    process.env.SESSION_SECRET = 'test-route-secret-with-at-least-thirty-two-bytes-xyz';
    superHash = await bcrypt.hash(SUPER_PASS, 4);
    adminHash = await bcrypt.hash(ADMIN_PASS, 4);
  });

  beforeEach(() => {
    mockUsers.length = 0;
    mockUsers.push(
      {
        user_id: 'USR-001',
        username: 'owner',
        password_hash: superHash,
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
      },
      {
        user_id: 'USR-002',
        username: 'staff',
        password_hash: adminHash,
        role: 'ADMIN',
        status: 'ACTIVE',
      },
    );
    loginThrottler.reset();
    invalidateActiveUserCache();
  });

  it('logs in valid user, sets HttpOnly SameSite=Lax cookie, and omits password_hash', async () => {
    const res = await loginPost(
      makeRequest('/api/auth/login', {
        method: 'POST',
        body: { username: 'owner', password: SUPER_PASS },
      }),
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { user: Record<string, unknown> };
    expect(json.user.username).toBe('owner');
    expect(json.user.role).toBe('SUPER_ADMIN');
    expect('password_hash' in json.user).toBe(false);

    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(setCookie.toLowerCase()).toContain('httponly');
    expect(setCookie.toLowerCase()).toContain('samesite=lax');
  });

  it('returns identical generic 401 message for wrong password, unknown user, and disabled user', async () => {
    mockUsers.push({
      user_id: 'USR-003',
      username: 'former',
      password_hash: adminHash,
      role: 'ADMIN',
      status: 'DISABLED',
    });

    const rWrong = await loginPost(
      makeRequest('/api/auth/login', {
        method: 'POST',
        body: { username: 'owner', password: 'wrongpassword' },
      }),
    );
    const rUnknown = await loginPost(
      makeRequest('/api/auth/login', {
        method: 'POST',
        body: { username: 'nobody', password: 'wrongpassword' },
      }),
    );
    const rDisabled = await loginPost(
      makeRequest('/api/auth/login', {
        method: 'POST',
        body: { username: 'former', password: ADMIN_PASS },
      }),
    );

    expect(rWrong.status).toBe(401);
    expect(rUnknown.status).toBe(401);
    expect(rDisabled.status).toBe(401);

    const mWrong = ((await rWrong.json()) as { error: { message: string } }).error.message;
    const mUnknown = ((await rUnknown.json()) as { error: { message: string } }).error.message;
    const mDisabled = ((await rDisabled.json()) as { error: { message: string } }).error.message;
    expect(mWrong).toBe(mUnknown);
    expect(mWrong).toBe(mDisabled);
  });

  it('throttles after 5 consecutive failed login attempts (429)', async () => {
    for (let i = 0; i < 4; i++) {
      const r = await loginPost(
        makeRequest('/api/auth/login', {
          method: 'POST',
          body: { username: 'staff', password: 'wrongpassword' },
        }),
      );
      expect(r.status).toBe(401);
    }
    const fifth = await loginPost(
      makeRequest('/api/auth/login', {
        method: 'POST',
        body: { username: 'staff', password: 'wrongpassword' },
      }),
    );
    expect(fifth.status).toBe(429);

    const sixth = await loginPost(
      makeRequest('/api/auth/login', {
        method: 'POST',
        body: { username: 'staff', password: ADMIN_PASS },
      }),
    );
    expect(sixth.status).toBe(429);
  });

  it('returns 403 to ADMIN on GET, POST, and PATCH /api/users', async () => {
    const adminToken = await signSessionToken({
      user_id: 'USR-002',
      username: 'staff',
      role: 'ADMIN',
    });

    const g = await usersGet(makeRequest('/api/users', { cookieToken: adminToken }));
    expect(g.status).toBe(403);

    const p = await usersPost(
      makeRequest('/api/users', {
        method: 'POST',
        cookieToken: adminToken,
        body: { username: 'newadmin', password: 'NewPassword123!' },
      }),
    );
    expect(p.status).toBe(403);

    const pat = await usersPatch(
      makeRequest('/api/users', {
        method: 'PATCH',
        cookieToken: adminToken,
        body: { user_id: 'USR-002', status: 'DISABLED' },
      }),
    );
    expect(pat.status).toBe(403);
  });

  it('lets SUPER_ADMIN create an Admin and strips password_hash', async () => {
    const superToken = await signSessionToken({
      user_id: 'USR-001',
      username: 'owner',
      role: 'SUPER_ADMIN',
    });

    const createRes = await usersPost(
      makeRequest('/api/users', {
        method: 'POST',
        cookieToken: superToken,
        body: { username: 'counter_two', password: 'NewPassword123!' },
      }),
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { user: Record<string, unknown> };
    expect(created.user.user_id).toBe('USR-003');
    expect(created.user.role).toBe('ADMIN');
    expect('password_hash' in created.user).toBe(false);

    const dupRes = await usersPost(
      makeRequest('/api/users', {
        method: 'POST',
        cookieToken: superToken,
        body: { username: 'counter_two', password: 'NewPassword123!' },
      }),
    );
    expect(dupRes.status).toBe(409);

    const listRes = await usersGet(makeRequest('/api/users', { cookieToken: superToken }));
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { users: Record<string, unknown>[] };
    expect(listJson.users.length).toBe(3);
    for (const u of listJson.users) {
      expect('password_hash' in u).toBe(false);
    }
  });

  it('revokes access promptly when an Admin is disabled (AC-10)', async () => {
    const superToken = await signSessionToken({
      user_id: 'USR-001',
      username: 'owner',
      role: 'SUPER_ADMIN',
    });
    const adminToken = await signSessionToken({
      user_id: 'USR-002',
      username: 'staff',
      role: 'ADMIN',
    });

    const disableRes = await usersPatch(
      makeRequest('/api/users', {
        method: 'PATCH',
        cookieToken: superToken,
        body: { user_id: 'USR-002', status: 'DISABLED' },
      }),
    );
    expect(disableRes.status).toBe(200);

    // Disabled user loses access immediately after cache invalidation
    const deniedRes = await passwordPost(
      makeRequest('/api/auth/password', {
        method: 'POST',
        cookieToken: adminToken,
        body: { current_password: ADMIN_PASS, new_password: 'AnotherPassword99!' },
      }),
    );
    expect(deniedRes.status).toBe(401);
  });

  it('prevents disabling the last active Super Admin (FR-USER-03, AC-10)', async () => {
    const superToken = await signSessionToken({
      user_id: 'USR-001',
      username: 'owner',
      role: 'SUPER_ADMIN',
    });

    const res = await usersPatch(
      makeRequest('/api/users', {
        method: 'PATCH',
        cookieToken: superToken,
        body: { user_id: 'USR-001', status: 'DISABLED' },
      }),
    );
    expect(res.status).toBe(409);
  });

  it('rejects forged and expired JWT cookies with 401', async () => {
    const forged = await usersGet(makeRequest('/api/users', { cookieToken: 'abc.def.invalid' }));
    expect(forged.status).toBe(401);

    const expiredToken = await signSessionToken(
      { user_id: 'USR-001', username: 'owner', role: 'SUPER_ADMIN' },
      Date.now() - 9 * 60 * 60 * 1000,
    );
    const expired = await usersGet(makeRequest('/api/users', { cookieToken: expiredToken }));
    expect(expired.status).toBe(401);
  });

  it('rejects missing or cross-origin Origin header with 403 (NFR-SEC-07)', async () => {
    const superToken = await signSessionToken({
      user_id: 'USR-001',
      username: 'owner',
      role: 'SUPER_ADMIN',
    });

    const noOriginLogout = await logoutPost(
      makeRequest('/api/auth/logout', { method: 'POST', origin: null }),
    );
    expect(noOriginLogout.status).toBe(403);

    const crossOriginCreate = await usersPost(
      makeRequest('/api/users', {
        method: 'POST',
        cookieToken: superToken,
        origin: 'https://attacker.example.com',
        body: { username: 'hacker', password: 'NewPassword123!' },
      }),
    );
    expect(crossOriginCreate.status).toBe(403);

    const missingOriginPwd = await passwordPost(
      makeRequest('/api/auth/password', {
        method: 'POST',
        cookieToken: superToken,
        origin: null,
        body: { current_password: SUPER_PASS, new_password: 'UpdatedPassword123!' },
      }),
    );
    expect(missingOriginPwd.status).toBe(403);
  });

  it('lets an authenticated user change their own password (FR-USER-04)', async () => {
    const adminToken = await signSessionToken({
      user_id: 'USR-002',
      username: 'staff',
      role: 'ADMIN',
    });

    const wrongCurrent = await passwordPost(
      makeRequest('/api/auth/password', {
        method: 'POST',
        cookieToken: adminToken,
        body: { current_password: 'wrong-password', new_password: 'UpdatedPassword123!' },
      }),
    );
    expect(wrongCurrent.status).toBe(401);

    const okRes = await passwordPost(
      makeRequest('/api/auth/password', {
        method: 'POST',
        cookieToken: adminToken,
        body: { current_password: ADMIN_PASS, new_password: 'UpdatedPassword123!' },
      }),
    );
    expect(okRes.status).toBe(200);

    const relogin = await loginPost(
      makeRequest('/api/auth/login', {
        method: 'POST',
        body: { username: 'staff', password: 'UpdatedPassword123!' },
      }),
    );
    expect(relogin.status).toBe(200);
  });
});
