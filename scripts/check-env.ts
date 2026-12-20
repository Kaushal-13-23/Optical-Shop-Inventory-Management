/**
 * Phase-aware environment validation script.
 * Loads .env.local (if present), validates required variables for the chosen phase
 * against src/lib/env.ts and seed credential rules, and reports later-phase variables
 * as DEFERRED without causing a non-zero exit.
 *
 * NEVER prints any environment variable value, secret, or private key.
 *
 * Usage:
 *   npm run check:env
 *   npm run check:env -- --phase 5
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  getAppEnv,
  getServerEnv,
  getSessionSecret,
  getSheetsEnv,
  getShopConfig,
} from '../src/lib/env';

type RawState = 'FILLED' | 'PLACEHOLDER' | 'EMPTY';

interface EnvVarSpec {
  name: string;
  requiredFromPhase: number;
  /** Optional last phase in which this variable is required (e.g. seed vars in Phase 0). */
  requiredUntilPhase?: number;
  group: string;
  validator?: (value: string) => string | null;
}

const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
const MIN_PASSWORD_LENGTH = 10;

function validateSeedUsername(value: string): string | null {
  return USERNAME_RE.test(value.trim())
    ? null
    : 'must be 3 to 32 chars (lowercase letters, digits, dot, underscore, hyphen)';
}

function validateSeedPassword(value: string): string | null {
  return value.length >= MIN_PASSWORD_LENGTH
    ? null
    : `must be at least ${MIN_PASSWORD_LENGTH} characters`;
}

const ENV_VARS: readonly EnvVarSpec[] = [
  { name: 'APP_ENV', requiredFromPhase: 0, group: 'runtime' },
  { name: 'TZ', requiredFromPhase: 0, group: 'runtime' },
  { name: 'APP_TIMEZONE', requiredFromPhase: 0, group: 'runtime' },
  { name: 'SESSION_SECRET', requiredFromPhase: 0, group: 'auth' },
  { name: 'GOOGLE_SERVICE_ACCOUNT_EMAIL', requiredFromPhase: 0, group: 'sheets' },
  { name: 'GOOGLE_PRIVATE_KEY', requiredFromPhase: 0, group: 'sheets' },
  { name: 'GOOGLE_SHEET_ID', requiredFromPhase: 0, group: 'sheets' },
  { name: 'INVOICE_PAPER_SIZE', requiredFromPhase: 0, group: 'shop-defaults' },
  { name: 'DEFAULT_COUNTRY_CODE', requiredFromPhase: 0, group: 'shop-defaults' },
  {
    name: 'SEED_SUPER_ADMIN_USERNAME',
    requiredFromPhase: 0,
    requiredUntilPhase: 0,
    group: 'setup-seed',
    validator: validateSeedUsername,
  },
  {
    name: 'SEED_SUPER_ADMIN_PASSWORD',
    requiredFromPhase: 0,
    requiredUntilPhase: 0,
    group: 'setup-seed',
    validator: validateSeedPassword,
  },
  {
    name: 'SEED_ADMIN_USERNAME',
    requiredFromPhase: 0,
    requiredUntilPhase: 0,
    group: 'setup-seed',
    validator: validateSeedUsername,
  },
  {
    name: 'SEED_ADMIN_PASSWORD',
    requiredFromPhase: 0,
    requiredUntilPhase: 0,
    group: 'setup-seed',
    validator: validateSeedPassword,
  },
  { name: 'SHOP_NAME', requiredFromPhase: 5, group: 'phase-5-shop' },
  { name: 'SHOP_ADDRESS', requiredFromPhase: 5, group: 'phase-5-shop' },
  { name: 'SHOP_PHONE', requiredFromPhase: 5, group: 'phase-5-shop' },
  { name: 'INVOICE_FOOTER_NOTE', requiredFromPhase: 5, group: 'phase-5-shop' },
  { name: 'BLOB_READ_WRITE_TOKEN', requiredFromPhase: 5, group: 'phase-5-blob' },
  { name: 'SMTP_HOST', requiredFromPhase: 5, group: 'phase-5-email' },
  { name: 'SMTP_PORT', requiredFromPhase: 5, group: 'phase-5-email' },
  { name: 'SMTP_USER', requiredFromPhase: 5, group: 'phase-5-email' },
  { name: 'SMTP_PASS', requiredFromPhase: 5, group: 'phase-5-email' },
  { name: 'EMAIL_FROM', requiredFromPhase: 5, group: 'phase-5-email' },
];

function parsePhaseArg(): number {
  const idx = process.argv.indexOf('--phase');
  if (idx === -1) {
    return 0;
  }
  const raw = process.argv[idx + 1];
  const parsed = raw !== undefined ? Number.parseInt(raw, 10) : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 6) {
    console.error('Invalid --phase value. Expected an integer from 0 to 6.');
    process.exit(1);
  }
  return parsed;
}

function loadEnvLocalIfPresent(): boolean {
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) {
    return false;
  }
  const content = fs.readFileSync(envPath, 'utf8');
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
    if (!key || key in process.env) {
      continue;
    }
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
  return true;
}

function classify(name: string): RawState {
  const value = process.env[name];
  if (value === undefined || value.trim().length === 0) {
    return 'EMPTY';
  }
  if (value.includes('PASTE_') || value.includes('CHANGE_ME')) {
    return 'PLACEHOLDER';
  }
  return 'FILLED';
}

function isRequiredForPhase(spec: EnvVarSpec, phase: number): boolean {
  if (spec.requiredFromPhase > phase) {
    return false;
  }
  if (spec.requiredUntilPhase !== undefined && phase > spec.requiredUntilPhase) {
    return false;
  }
  return true;
}

function runCheck(label: string, fn: () => unknown): boolean {
  try {
    fn();
    console.log(`  [PASS] ${label}`);
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Validation failed';
    console.log(`  [FAIL] ${label}: ${msg}`);
    return false;
  }
}

function main(): void {
  const phase = parsePhaseArg();
  const loaded = loadEnvLocalIfPresent();
  console.log(
    loaded ? `Loaded .env.local (phase=${phase})` : `Checking process.env (phase=${phase})`,
  );

  console.log('\nVariable status (names only, no values printed):');
  let filledRequired = 0;
  let failingRequired = 0;
  let deferredCount = 0;
  const formatErrors: string[] = [];

  for (const spec of ENV_VARS) {
    const rawState = classify(spec.name);
    const required = isRequiredForPhase(spec, phase);

    if (!required) {
      deferredCount += 1;
      console.log(
        `  ${spec.name.padEnd(30)} ${'DEFERRED'.padEnd(11)} (currently ${rawState}; ${spec.group})`,
      );
      continue;
    }

    if (rawState === 'FILLED') {
      const value = process.env[spec.name] ?? '';
      const err = spec.validator ? spec.validator(value) : null;
      if (err) {
        failingRequired += 1;
        formatErrors.push(`${spec.name}: ${err}`);
        console.log(`  ${spec.name.padEnd(30)} ${'INVALID'.padEnd(11)} (${spec.group})`);
      } else {
        filledRequired += 1;
        console.log(`  ${spec.name.padEnd(30)} ${'FILLED'.padEnd(11)} (${spec.group})`);
      }
    } else {
      failingRequired += 1;
      console.log(`  ${spec.name.padEnd(30)} ${rawState.padEnd(11)} (${spec.group})`);
    }
  }

  if (formatErrors.length > 0) {
    console.log('\nFormat validation errors (values suppressed):');
    for (const err of formatErrors) {
      console.log(`  - ${err}`);
    }
  }

  console.log('\nsrc/lib/env.ts schema checks:');
  const appEnvOk = runCheck('getAppEnv()', getAppEnv);
  const sheetsOk = runCheck('getSheetsEnv()', getSheetsEnv);
  const sessionOk = runCheck('getSessionSecret()', getSessionSecret);
  const shopOk = runCheck('getShopConfig()', getShopConfig);
  const serverOk =
    phase >= 5
      ? runCheck('getServerEnv()', getServerEnv)
      : (() => {
          console.log('  [DEFERRED] getServerEnv() (requires Phase 5 Blob/SMTP/shop values)');
          return true;
        })();

  const allOk = failingRequired === 0 && appEnvOk && sheetsOk && sessionOk && shopOk && serverOk;

  console.log(
    `\nSummary (phase ${phase}): ${filledRequired} FILLED, ${failingRequired} REQUIRED_ISSUES, ${deferredCount} DEFERRED.`,
  );

  if (!allOk) {
    process.exit(1);
  }
}

main();
