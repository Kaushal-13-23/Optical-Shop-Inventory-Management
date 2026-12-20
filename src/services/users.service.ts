import bcrypt from 'bcryptjs';
import { invalidateActiveUserCache } from '@/lib/auth';
import { conflict, notFound, rateLimited, unauthorized } from '@/lib/errors';
import { normalizeUsername } from '@/lib/sanitize';
import { appendUser, listUsers, updateUserRow } from '@/lib/sheets';
import { loginThrottler, type LoginThrottler } from '@/lib/throttle';
import type { SafeUser, UserRecord, UserStatus } from '@/types/domain';

const BCRYPT_COST = 12;
const INVALID_CREDENTIALS_MESSAGE = 'Invalid username or password.';

// Pre-computed dummy bcrypt hash (cost 12) for constant-time comparison on unknown usernames.
let cachedDummyHash: string | null = null;
async function getDummyHash(): Promise<string> {
  if (!cachedDummyHash) {
    cachedDummyHash = await bcrypt.hash('timing-safe-dummy-password-never-matches', BCRYPT_COST);
  }
  return cachedDummyHash;
}

/** Strips password_hash before returning any user over an API (NFR-SEC-02). */
export function toSafeUser(user: UserRecord): SafeUser {
  return {
    user_id: user.user_id,
    username: user.username,
    role: user.role,
    status: user.status,
  };
}

/**
 * Pure check enforcing FR-USER-03: the last ACTIVE SUPER_ADMIN cannot be disabled.
 */
export function wouldDisableLastActiveSuperAdmin(
  allUsers: ReadonlyArray<Pick<UserRecord, 'user_id' | 'role' | 'status'>>,
  targetUserId: string,
  nextStatus: UserStatus,
): boolean {
  if (nextStatus !== 'DISABLED') {
    return false;
  }
  const target = allUsers.find((u) => u.user_id === targetUserId);
  if (!target || target.role !== 'SUPER_ADMIN' || target.status !== 'ACTIVE') {
    return false;
  }
  const activeSuperAdmins = allUsers.filter(
    (u) => u.role === 'SUPER_ADMIN' && u.status === 'ACTIVE',
  );
  return activeSuperAdmins.length <= 1;
}

/** Generates the next sequential USR-NNN identifier. */
export function generateNextUserId(existingIds: ReadonlyArray<string>): string {
  let maxNum = 0;
  for (const id of existingIds) {
    const match = /^USR-(\d+)$/.exec(id);
    if (match?.[1]) {
      maxNum = Math.max(maxNum, Number.parseInt(match[1], 10));
    }
  }
  return `USR-${String(maxNum + 1).padStart(3, '0')}`;
}

/**
 * Verifies username/password with throttling and timing-safe comparison (FR-AUTH-01, 06).
 * Always throws the same generic message on bad username, bad password, or disabled account.
 */
export async function authenticateUser(
  rawUsername: string,
  password: string,
  throttler: LoginThrottler = loginThrottler,
): Promise<SafeUser> {
  const username = normalizeUsername(rawUsername);
  const check = throttler.check(username);
  if (!check.allowed) {
    throw rateLimited(
      `Too many failed login attempts. Try again in ${Math.ceil(check.retryAfterSeconds / 60)} minute(s).`,
    );
  }

  const rows = await listUsers();
  const match = rows.find((r) => r.data.username === username);
  const hashToCompare = match ? match.data.password_hash : await getDummyHash();
  const passwordMatches = await bcrypt.compare(password, hashToCompare);

  if (!match || !passwordMatches || match.data.status !== 'ACTIVE') {
    const afterFailure = throttler.recordFailure(username);
    if (!afterFailure.allowed) {
      throw rateLimited(
        `Too many failed login attempts. Try again in ${Math.ceil(afterFailure.retryAfterSeconds / 60)} minute(s).`,
      );
    }
    throw unauthorized(INVALID_CREDENTIALS_MESSAGE);
  }

  throttler.recordSuccess(username);
  return toSafeUser(match.data);
}

export async function listAllSafeUsers(): Promise<SafeUser[]> {
  const rows = await listUsers();
  return rows.map((r) => toSafeUser(r.data));
}

/**
 * Creates a new ADMIN account with a bcrypt hash (FR-USER-01).
 */
export async function createAdminAccount(input: {
  username: string;
  password: string;
}): Promise<SafeUser> {
  const username = normalizeUsername(input.username);
  const rows = await listUsers();
  if (rows.some((r) => r.data.username === username)) {
    throw conflict('Username already exists');
  }

  const userId = generateNextUserId(rows.map((r) => r.data.user_id));
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);

  const newUser: UserRecord = {
    user_id: userId,
    username,
    password_hash: passwordHash,
    role: 'ADMIN',
    status: 'ACTIVE',
  };

  await appendUser(newUser);
  invalidateActiveUserCache(userId);
  return toSafeUser(newUser);
}

/**
 * Updates user ACTIVE/DISABLED status and/or resets password (FR-USER-02, FR-USER-03).
 */
export async function updateUserAccount(input: {
  user_id: string;
  status?: UserStatus;
  new_password?: string;
}): Promise<SafeUser> {
  const rows = await listUsers();
  const targetRow = rows.find((r) => r.data.user_id === input.user_id);
  if (!targetRow) {
    throw notFound('User not found');
  }

  const nextStatus = input.status ?? targetRow.data.status;
  if (
    wouldDisableLastActiveSuperAdmin(
      rows.map((r) => r.data),
      targetRow.data.user_id,
      nextStatus,
    )
  ) {
    throw conflict('Cannot disable the last active Super Admin');
  }

  const nextPasswordHash = input.new_password
    ? await bcrypt.hash(input.new_password, BCRYPT_COST)
    : targetRow.data.password_hash;

  const updated: UserRecord = {
    ...targetRow.data,
    status: nextStatus,
    password_hash: nextPasswordHash,
  };

  await updateUserRow(targetRow.rowNumber, updated);
  invalidateActiveUserCache(updated.user_id);
  return toSafeUser(updated);
}

/**
 * Allows any authenticated user to change their own password (FR-USER-04).
 */
export async function changeOwnPassword(input: {
  user_id: string;
  current_password: string;
  new_password: string;
}): Promise<void> {
  const rows = await listUsers();
  const targetRow = rows.find((r) => r.data.user_id === input.user_id);
  if (!targetRow || targetRow.data.status !== 'ACTIVE') {
    throw unauthorized('Account is disabled or no longer exists');
  }

  const valid = await bcrypt.compare(input.current_password, targetRow.data.password_hash);
  if (!valid) {
    throw unauthorized('Current password is incorrect');
  }

  const newHash = await bcrypt.hash(input.new_password, BCRYPT_COST);
  await updateUserRow(targetRow.rowNumber, {
    ...targetRow.data,
    password_hash: newHash,
  });
}
