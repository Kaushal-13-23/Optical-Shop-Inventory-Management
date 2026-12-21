/**
 * Strictly READ-ONLY Google Sheets verification script (DEP-02).
 * Performs NO writes, updates, appends, or deletes.
 * Never prints secrets, private keys, spreadsheet ID, or password hashes.
 *
 * Usage:
 *   npm run verify:sheets
 *   npm run verify:sheets -- --env-file .env.production.setup
 */

import { getAppEnv } from '../src/lib/env';
import { loadScriptEnv } from '../src/lib/script-env';
import {
  SHEET_HEADERS,
  SHEET_NAMES,
  countDataRowsBySheet,
  getSheetsClient,
  listLenses,
  listUsers,
  withSheetsRetry,
  type SheetName,
} from '../src/lib/sheets';

const ALL_SHEETS: readonly SheetName[] = [
  SHEET_NAMES.USERS,
  SHEET_NAMES.LENS_CATALOG,
  SHEET_NAMES.FRAME_TYPES,
  SHEET_NAMES.FRAME_INVENTORY,
  SHEET_NAMES.INVOICES,
  SHEET_NAMES.STOCK_LOGS,
];

async function run(): Promise<void> {
  const envInfo = loadScriptEnv(process.argv);
  const appEnv = getAppEnv();
  const { client, spreadsheetId } = getSheetsClient();

  const meta = await withSheetsRetry(() =>
    client.spreadsheets.get({
      spreadsheetId,
      fields: 'properties.title,sheets.properties.title',
    }),
  );

  const spreadsheetTitle = meta.data.properties?.title ?? 'Untitled';
  const existingTitles = (meta.data.sheets ?? [])
    .map((s) => s.properties?.title)
    .filter((t): t is string => typeof t === 'string');

  console.log(`READ-ONLY VERIFICATION (env source: ${envInfo.sourceLabel})`);
  console.log(`Environment: APP_ENV=${appEnv}`);
  console.log(`Spreadsheet title: "${spreadsheetTitle}"\n`);

  const existingTargets = ALL_SHEETS.filter((name) => existingTitles.includes(name));
  const dataCounts = await countDataRowsBySheet(existingTargets);

  // Read Row 1 headers in a single batchGet
  const headerMap = new Map<string, string[]>();
  if (existingTargets.length > 0) {
    const headerRes = await withSheetsRetry(() =>
      client.spreadsheets.values.batchGet({
        spreadsheetId,
        ranges: existingTargets.map((name) => `${name}!1:1`),
        valueRenderOption: 'UNFORMATTED_VALUE',
      }),
    );
    const vr = headerRes.data.valueRanges ?? [];
    for (let i = 0; i < existingTargets.length; i++) {
      const name = existingTargets[i]!;
      const row = (vr[i]?.values?.[0] ?? []).map((cell) => String(cell).trim());
      headerMap.set(name, row);
    }
  }

  let hasIssues = false;
  console.log('Worksheets:');
  for (const name of ALL_SHEETS) {
    const expected = [...SHEET_HEADERS[name]];
    if (!existingTitles.includes(name)) {
      hasIssues = true;
      console.log(`  - ${name}: MISSING`);
      continue;
    }
    const actual = headerMap.get(name) ?? [];
    const headerMatch =
      actual.length === expected.length && actual.every((v, idx) => v === expected[idx]);
    if (!headerMatch) {
      hasIssues = true;
    }
    const rowCount = dataCounts[name] ?? 0;
    console.log(
      `  - ${name}: ${rowCount} data row(s) | headers=${headerMatch ? 'EXACT_MATCH' : 'MISMATCH'}`,
    );
    console.log(`      [${actual.join(', ')}]`);
    if (!headerMatch) {
      console.log(`      expected: [${expected.join(', ')}]`);
    }
  }

  // Users (username and role ONLY - never print password_hash)
  console.log('\nUsers (username and role only):');
  if (existingTitles.includes(SHEET_NAMES.USERS)) {
    const users = await listUsers();
    if (users.length === 0) {
      console.log('  (none)');
    } else {
      for (const u of users) {
        console.log(`  - ${u.data.username} | ${u.data.role}`);
      }
    }
  } else {
    console.log('  (Users worksheet missing)');
  }

  // Lens varieties summary
  console.log('\nLens_Catalog summary:');
  if (existingTitles.includes(SHEET_NAMES.LENS_CATALOG)) {
    const lenses = await listLenses();
    const distinctVarieties = new Set(lenses.map((l) => l.data.variety.trim().toLowerCase()));
    console.log(`  - Total lens SKU rows: ${lenses.length}`);
    console.log(`  - Distinct varieties: ${distinctVarieties.size}`);
  } else {
    console.log('  (Lens_Catalog worksheet missing)');
  }

  console.log('\nVerification complete (no writes performed).');
  if (hasIssues) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('Verification failed:', err instanceof Error ? err.message : 'Unknown error');
  process.exit(1);
});
