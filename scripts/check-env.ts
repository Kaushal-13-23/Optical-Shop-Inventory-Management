/**
 * Local environment validation script.
 * Loads .env.local (if present), validates against src/lib/env.ts, and flags
 * empty or placeholder (PASTE_ / CHANGE_ME) values.
 *
 * NEVER prints any environment variable value, secret, or private key.
 *
 * Usage:
 *   npm run check:env
 */

import fs from 'node:fs';
import path from 'node:path';
import { getServerEnv, getSessionSecret, getSheetsEnv, getShopConfig } from '../src/lib/env';

type VarState = 'FILLED' | 'PLACEHOLDER' | 'EMPTY';

const ENV_VARS: ReadonlyArray<{ name: string; group: string }> = [
  { name: 'TZ', group: 'runtime' },
  { name: 'APP_TIMEZONE', group: 'runtime' },
  { name: 'SESSION_SECRET', group: 'auth' },
  { name: 'GOOGLE_SERVICE_ACCOUNT_EMAIL', group: 'sheets' },
  { name: 'GOOGLE_PRIVATE_KEY', group: 'sheets' },
  { name: 'GOOGLE_SHEET_ID', group: 'sheets' },
  { name: 'BLOB_READ_WRITE_TOKEN', group: 'phase-5-blob' },
  { name: 'SMTP_HOST', group: 'phase-5-email' },
  { name: 'SMTP_PORT', group: 'phase-5-email' },
  { name: 'SMTP_USER', group: 'phase-5-email' },
  { name: 'SMTP_PASS', group: 'phase-5-email' },
  { name: 'EMAIL_FROM', group: 'phase-5-email' },
  { name: 'SHOP_NAME', group: 'shop' },
  { name: 'SHOP_ADDRESS', group: 'shop' },
  { name: 'SHOP_PHONE', group: 'shop' },
  { name: 'INVOICE_FOOTER_NOTE', group: 'shop' },
  { name: 'INVOICE_PAPER_SIZE', group: 'shop' },
  { name: 'DEFAULT_COUNTRY_CODE', group: 'shop' },
  { name: 'SEED_SUPER_ADMIN_USERNAME', group: 'setup-seed' },
  { name: 'SEED_SUPER_ADMIN_PASSWORD', group: 'setup-seed' },
];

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

function classify(name: string): VarState {
  const value = process.env[name];
  if (value === undefined || value.trim().length === 0) {
    return 'EMPTY';
  }
  if (value.includes('PASTE_') || value.includes('CHANGE_ME')) {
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
    // Errors from src/lib/env.ts report only variable names, never values.
    console.log(`  [FAIL] ${label}: ${msg}`);
    return false;
  }
}

function main(): void {
  const loaded = loadEnvLocalIfPresent();
  console.log(loaded ? 'Loaded .env.local' : 'No .env.local found (checking process.env only)');

  console.log('\nVariable status (names only, no values printed):');
  let placeholderCount = 0;
  let emptyCount = 0;
  for (const entry of ENV_VARS) {
    const state = classify(entry.name);
    if (state === 'PLACEHOLDER') placeholderCount += 1;
    if (state === 'EMPTY') emptyCount += 1;
    console.log(`  ${entry.name.padEnd(30)} ${state.padEnd(11)} (${entry.group})`);
  }

  console.log('\nsrc/lib/env.ts schema checks:');
  const sheetsOk = runCheck('getSheetsEnv()', getSheetsEnv);
  const sessionOk = runCheck('getSessionSecret()', getSessionSecret);
  const shopOk = runCheck('getShopConfig()', getShopConfig);
  const serverOk = runCheck('getServerEnv()', getServerEnv);

  const allOk =
    sheetsOk && sessionOk && shopOk && serverOk && placeholderCount === 0 && emptyCount === 0;

  console.log(
    `\nSummary: ${ENV_VARS.length - placeholderCount - emptyCount} FILLED, ${placeholderCount} PLACEHOLDER, ${emptyCount} EMPTY.`,
  );

  if (!allOk) {
    process.exit(1);
  }
}

main();
