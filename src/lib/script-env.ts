import fs from 'node:fs';
import path from 'node:path';
import type { UserRole } from '@/types/domain';

/**
 * Shared env-file loader and strict production seed validators for CLI scripts
 * (`scripts/setup-sheets.ts`, `scripts/verify-sheets.ts`).
 *
 * NEVER prints, logs, or returns credential values in error messages.
 */

const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
const KNOWN_WEAK_PASSWORDS = new Set([
  'password123',
  'password1234',
  'admin12345',
  'admin123456',
  'superadmin123',
  'superadmin1234',
  'changeme123',
  'changeme1234',
  '1234567890',
  '123456789012',
]);

export interface SeedUserSpec {
  role: UserRole;
  defaultUserId: string;
  usernameVar: 'SEED_SUPER_ADMIN_USERNAME' | 'SEED_ADMIN_USERNAME';
  passwordVar: 'SEED_SUPER_ADMIN_PASSWORD' | 'SEED_ADMIN_PASSWORD';
}

export const SEED_USER_SPECS: readonly SeedUserSpec[] = [
  {
    role: 'SUPER_ADMIN',
    defaultUserId: 'USR-001',
    usernameVar: 'SEED_SUPER_ADMIN_USERNAME',
    passwordVar: 'SEED_SUPER_ADMIN_PASSWORD',
  },
  {
    role: 'ADMIN',
    defaultUserId: 'USR-002',
    usernameVar: 'SEED_ADMIN_USERNAME',
    passwordVar: 'SEED_ADMIN_PASSWORD',
  },
];

export interface ValidatedSeedUser {
  role: UserRole;
  defaultUserId: string;
  username: string;
  password: string;
}

/** Parses key=value lines from a dotenv file without mutating process.env. */
export function parseEnvFile(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) {
      continue;
    }
    const key = line.slice(0, eqIdx).trim();
    if (!key) {
      continue;
    }
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

/** Extracts `--env-file <path>` or `--env-file=<path>` from argv. */
export function parseEnvFileArg(argv: ReadonlyArray<string>): string | null {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg) continue;
    if (arg === '--env-file') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('Missing file path after --env-file');
      }
      return next;
    }
    if (arg.startsWith('--env-file=')) {
      const val = arg.slice('--env-file='.length).trim();
      if (!val) {
        throw new Error('Missing file path in --env-file=<path>');
      }
      return val;
    }
  }
  return null;
}

/**
 * Loads env vars for CLI scripts:
 * - If `--env-file` is passed, loads ONLY that file and overrides any matching keys
 *   already set in process.env (including anything from dev), failing if missing.
 * - Otherwise loads `.env.local` if present without overriding existing process.env vars.
 *
 * Also returns a local Set of dev seed passwords from `.env.local` (kept strictly in memory,
 * never printed) so production setup can reject accidental dev password reuse.
 */
export function loadScriptEnv(
  argv: ReadonlyArray<string>,
  cwd: string = process.cwd(),
): {
  sourceLabel: string;
  explicitEnvFile: boolean;
  devSeedPasswords: Set<string>;
} {
  const devSeedPasswords = new Set<string>();
  const devPath = path.resolve(cwd, '.env.local');
  if (fs.existsSync(devPath)) {
    const devParsed = parseEnvFile(fs.readFileSync(devPath, 'utf8'));
    for (const key of ['SEED_SUPER_ADMIN_PASSWORD', 'SEED_ADMIN_PASSWORD']) {
      const val = devParsed[key];
      if (val && val.length > 0 && !val.includes('PASTE_') && !val.includes('CHANGE_ME')) {
        devSeedPasswords.add(val);
      }
    }
  }

  const envFileArg = parseEnvFileArg(argv);
  if (envFileArg) {
    const targetPath = path.resolve(cwd, envFileArg);
    if (!fs.existsSync(targetPath)) {
      throw new Error(`Specified env file not found: ${envFileArg}`);
    }
    const parsed = parseEnvFile(fs.readFileSync(targetPath, 'utf8'));
    for (const [key, value] of Object.entries(parsed)) {
      process.env[key] = value;
    }
    return {
      sourceLabel: envFileArg,
      explicitEnvFile: true,
      devSeedPasswords,
    };
  }

  if (fs.existsSync(devPath)) {
    const parsed = parseEnvFile(fs.readFileSync(devPath, 'utf8'));
    for (const [key, value] of Object.entries(parsed)) {
      if (!(key in process.env)) {
        process.env[key] = value;
      }
    }
    return {
      sourceLabel: '.env.local',
      explicitEnvFile: false,
      devSeedPasswords,
    };
  }

  return {
    sourceLabel: 'process.env',
    explicitEnvFile: false,
    devSeedPasswords,
  };
}

/**
 * Pure guard rejecting `--force` in production (never allowed even on dry-run).
 */
export function assertForceAllowed(appEnv: 'development' | 'production', isForce: boolean): void {
  if (appEnv === 'production' && isForce) {
    throw new Error('--force is forbidden when APP_ENV=production.');
  }
}

/**
 * Validates seed username/password variables strictly without ever printing values.
 * Production requires >= 12 chars and forbids reusing any known dev/weak password.
 */
export function validateSeedUsers(
  env: Readonly<Record<string, string | undefined>>,
  appEnv: 'development' | 'production',
  devSeedPasswords: ReadonlySet<string> = new Set(),
): { users: ValidatedSeedUser[]; errors: string[] } {
  const minPasswordLen = appEnv === 'production' ? 12 : 10;
  const users: ValidatedSeedUser[] = [];
  const errors: string[] = [];
  const seenUsernames = new Map<string, string>();

  for (const spec of SEED_USER_SPECS) {
    const rawUser = env[spec.usernameVar];
    const rawPass = env[spec.passwordVar];
    let specValid = true;

    if (!rawUser || rawUser.trim().length === 0) {
      errors.push(`${spec.usernameVar}: missing or empty`);
      specValid = false;
    } else if (
      rawUser.includes('PASTE_') ||
      rawUser.includes('CHANGE_ME') ||
      rawUser.includes('replace-with-')
    ) {
      errors.push(`${spec.usernameVar}: still contains placeholder`);
      specValid = false;
    } else if (!USERNAME_RE.test(rawUser.trim())) {
      errors.push(
        `${spec.usernameVar}: must be 3 to 32 characters (lowercase letters, digits, dot, underscore, hyphen)`,
      );
      specValid = false;
    }

    if (!rawPass || rawPass.length === 0) {
      errors.push(`${spec.passwordVar}: missing or empty`);
      specValid = false;
    } else if (
      rawPass.includes('PASTE_') ||
      rawPass.includes('CHANGE_ME') ||
      rawPass.includes('replace-with-')
    ) {
      errors.push(`${spec.passwordVar}: still contains placeholder`);
      specValid = false;
    } else if (rawPass.length < minPasswordLen) {
      errors.push(
        `${spec.passwordVar}: must be at least ${minPasswordLen} characters for APP_ENV=${appEnv}`,
      );
      specValid = false;
    } else if (appEnv === 'production') {
      if (devSeedPasswords.has(rawPass)) {
        errors.push(`${spec.passwordVar}: matches a development password from .env.local`);
        specValid = false;
      } else if (KNOWN_WEAK_PASSWORDS.has(rawPass.toLowerCase())) {
        errors.push(`${spec.passwordVar}: matches a known weak default password`);
        specValid = false;
      }
    }

    if (specValid && rawUser && rawPass) {
      const normalized = rawUser.trim();
      const priorVar = seenUsernames.get(normalized);
      if (priorVar) {
        errors.push(`${spec.usernameVar}: must be different from ${priorVar}`);
      } else {
        seenUsernames.set(normalized, spec.usernameVar);
        users.push({
          role: spec.role,
          defaultUserId: spec.defaultUserId,
          username: normalized,
          password: rawPass,
        });
      }
    }
  }

  return { users, errors };
}
