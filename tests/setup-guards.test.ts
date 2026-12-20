import { describe, expect, it } from 'vitest';
import {
  assertForceAllowed,
  parseEnvFile,
  parseEnvFileArg,
  validateSeedUsers,
} from '@/lib/script-env';

describe('production setup env-file & safety guards (DEP-02)', () => {
  it('parses dotenv content including quoted values with escaped newlines', () => {
    const parsed = parseEnvFile(
      [
        '# comment',
        'APP_ENV=production',
        'GOOGLE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----\\n"',
        "SHOP_NAME='My Shop'",
        '',
      ].join('\n'),
    );
    expect(parsed.APP_ENV).toBe('production');
    expect(parsed.GOOGLE_PRIVATE_KEY).toContain('\\nABC\\n');
    expect(parsed.SHOP_NAME).toBe('My Shop');
  });

  it('extracts --env-file argument in both forms', () => {
    expect(parseEnvFileArg(['node', 'script.ts'])).toBeNull();
    expect(parseEnvFileArg(['node', 'script.ts', '--env-file', '.env.production.setup'])).toBe(
      '.env.production.setup',
    );
    expect(parseEnvFileArg(['node', 'script.ts', '--env-file=.env.production.setup'])).toBe(
      '.env.production.setup',
    );
    expect(() => parseEnvFileArg(['node', 'script.ts', '--env-file'])).toThrow(/Missing/i);
  });

  it('forbids --force when APP_ENV=production', () => {
    expect(() => assertForceAllowed('production', true)).toThrow(/forbidden/i);
    expect(() => assertForceAllowed('production', false)).not.toThrow();
    expect(() => assertForceAllowed('development', true)).not.toThrow();
  });

  it('enforces >= 12 char non-dev non-weak seed passwords in production without printing values', () => {
    const devPasswords = new Set(['UniqueDevPass123!']);

    const shortAndReused = validateSeedUsers(
      {
        SEED_SUPER_ADMIN_USERNAME: 'prod_owner',
        SEED_SUPER_ADMIN_PASSWORD: 'UniqueDevPass123!',
        SEED_ADMIN_USERNAME: 'prod_staff',
        SEED_ADMIN_PASSWORD: 'short',
      },
      'production',
      devPasswords,
    );
    expect(shortAndReused.users).toHaveLength(0);
    expect(shortAndReused.errors).toHaveLength(2);
    const joined = shortAndReused.errors.join('\n');
    expect(joined).toContain('SEED_SUPER_ADMIN_PASSWORD');
    expect(joined).toContain('SEED_ADMIN_PASSWORD');
    expect(joined).not.toContain('UniqueDevPass123!');
    expect(joined).not.toContain('short');

    const weakCheck = validateSeedUsers(
      {
        SEED_SUPER_ADMIN_USERNAME: 'prod_owner',
        SEED_SUPER_ADMIN_PASSWORD: 'superadmin1234',
        SEED_ADMIN_USERNAME: 'prod_staff',
        SEED_ADMIN_PASSWORD: 'FreshStrongProd#Password99',
      },
      'production',
      devPasswords,
    );
    expect(weakCheck.errors.some((e) => e.includes('weak'))).toBe(true);
    expect(weakCheck.errors.join('\n')).not.toContain('superadmin1234');

    const ok = validateSeedUsers(
      {
        SEED_SUPER_ADMIN_USERNAME: 'prod_owner',
        SEED_SUPER_ADMIN_PASSWORD: 'FreshOwnerProd#Password2026!',
        SEED_ADMIN_USERNAME: 'prod_staff',
        SEED_ADMIN_PASSWORD: 'FreshStaffProd#Password2026!',
      },
      'production',
      devPasswords,
    );
    expect(ok.errors).toHaveLength(0);
    expect(ok.users).toHaveLength(2);
  });
});
