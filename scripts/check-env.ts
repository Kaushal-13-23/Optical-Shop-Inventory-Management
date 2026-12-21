/**
 * Phase-aware environment validation script.
 * Loads `--env-file <path>` (if passed) or `.env.local`, validates required variables
 * for the chosen phase against src/lib/env.ts, and never prints any value or secret.
 *
 * Usage:
 *   npm run check:env
 *   npm run check:env -- --phase 5
 *   npm run check:env -- --phase production --env-file .env.production
 */

import {
  FORBIDDEN_VERCEL_RUNTIME_VARS,
  SERVER_ENV_MANIFEST,
  getAppEnv,
  getServerEnv,
  getSessionSecret,
  getSheetsEnv,
  getShopConfig,
} from '../src/lib/env';
import { loadScriptEnv } from '../src/lib/script-env';

type RawState = 'FILLED' | 'PLACEHOLDER' | 'EMPTY';

interface EnvVarSpec {
  name: string;
  requiredFromPhase: number;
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
];

function parsePhaseArg(): number | 'production' {
  const idx = process.argv.indexOf('--phase');
  if (idx === -1) {
    return 0;
  }
  const raw = process.argv[idx + 1];
  if (raw === 'production') {
    return 'production';
  }
  const parsed = raw !== undefined ? Number.parseInt(raw, 10) : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 6) {
    console.error('Invalid --phase value. Expected 0..6 or "production".');
    process.exit(1);
  }
  return parsed;
}

function classify(name: string): RawState {
  const value = process.env[name];
  if (value === undefined || value.trim().length === 0) {
    return 'EMPTY';
  }
  if (value.includes('PASTE_') || value.includes('CHANGE_ME') || value.includes('replace-with-')) {
    return 'PLACEHOLDER';
  }
  return 'FILLED';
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

function checkProductionManifest(sourceLabel: string): void {
  console.log(
    `Validating Production runtime manifest from src/lib/env.ts (source: ${sourceLabel})\n`,
  );

  let issues = 0;
  console.log('Variable status (names only, no values printed):');
  for (const item of SERVER_ENV_MANIFEST) {
    const state = classify(item.name);
    if (item.required) {
      if (state !== 'FILLED') issues += 1;
      console.log(`  ${item.name.padEnd(30)} ${state.padEnd(11)} (REQUIRED)`);
    } else {
      if (state === 'PLACEHOLDER') issues += 1;
      console.log(
        `  ${item.name.padEnd(30)} ${state.padEnd(11)} (optional, default: ${JSON.stringify(item.defaultValue)})`,
      );
    }
  }

  console.log('\nSetup-only variables (must NOT be set in Vercel Production):');
  for (const name of FORBIDDEN_VERCEL_RUNTIME_VARS) {
    const state = classify(name);
    if (state !== 'EMPTY') {
      issues += 1;
      console.log(`  ${name.padEnd(30)} PRESENT     (REMOVE from Vercel Production!)`);
    } else {
      console.log(`  ${name.padEnd(30)} ABSENT      (OK)`);
    }
  }

  console.log('\nsrc/lib/env.ts schema checks:');
  const appEnvOk = runCheck('getAppEnv() === "production"', () => {
    const val = getAppEnv();
    if (val !== 'production') {
      throw new Error(`Expected APP_ENV=production, got "${val}"`);
    }
  });
  const serverOk = runCheck('getServerEnv()', getServerEnv);

  if (issues > 0 || !appEnvOk || !serverOk) {
    console.log(`\nProduction check FAILED (${issues} issue(s)).`);
    process.exit(1);
  }
  console.log(
    '\nProduction check PASSED (all required runtime variables valid, no SEED_* present).',
  );
}

function main(): void {
  const phase = parsePhaseArg();
  const envInfo = loadScriptEnv(process.argv);

  if (phase === 'production') {
    checkProductionManifest(envInfo.sourceLabel);
    return;
  }

  console.log(`Loaded ${envInfo.sourceLabel} (phase=${phase})`);
  console.log('\nVariable status (names only, no values printed):');
  let filledRequired = 0;
  let failingRequired = 0;
  let deferredCount = 0;
  const formatErrors: string[] = [];

  for (const spec of ENV_VARS) {
    const rawState = classify(spec.name);
    const required =
      spec.requiredFromPhase <= phase &&
      (spec.requiredUntilPhase === undefined || phase <= spec.requiredUntilPhase);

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
          console.log('  [DEFERRED] getServerEnv() (requires Phase 5 Blob/shop values)');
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
