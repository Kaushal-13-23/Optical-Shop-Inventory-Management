/**
 * Idempotent Google Sheets setup and seed script (DEP-02, FR-LENS-01).
 *
 * Actions:
 * 1. Loads .env.local (if present) without overriding already-set process env vars.
 * 2. Inspects existing worksheets and counts data rows (row 2+).
 * 3. Refuses to mutate if any of the 6 worksheets already has data rows, unless --force is passed.
 * 4. Safely renames or deletes the default empty Sheet1 tab (never deletes it if non-empty).
 * 5. Creates missing worksheets among the 6 required sheets.
 * 6. Writes exact Row 1 column headers per SRS Section 3.
 * 7. Applies enum data-validation dropdowns (rows 2..5000), plain-text phone format, and
 *    warning-only Row 1 header protections.
 * 8. Seeds the first SUPER_ADMIN (bcrypt cost 12) if Users is empty.
 * 9. Seeds the 7 standard lens varieties (FR-LENS-01) if Lens_Catalog is empty.
 *
 * Never prints secrets, passwords, or private keys.
 *
 * Usage:
 *   npm run setup:sheets -- --dry-run
 *   npm run setup:sheets
 *   npm run setup:sheets -- --force
 */

import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import type { sheets_v4 } from 'googleapis';
import { nowIstIso } from '../src/lib/dates';
import { normalizeUsername } from '../src/lib/sanitize';
import {
  DEFAULT_EMPTY_SHEET_TITLE,
  SHEET_ENUM_VALIDATIONS,
  SHEET_HEADERS,
  SHEET_NAMES,
  SHEET_TEXT_COLUMNS,
  appendLens,
  appendUser,
  countDataRowsBySheet,
  getSheetsClient,
  isSheetCompletelyEmpty,
  listLenses,
  listUsers,
  withSheetsRetry,
  writeAllSheetHeaders,
  type SheetName,
} from '../src/lib/sheets';
import { STANDARD_LENS_VARIETIES, type LensRecord } from '../src/types/domain';

const SEED_LENS_DEFS: ReadonlyArray<{
  sku_code: string;
  variety: (typeof STANDARD_LENS_VARIETIES)[number];
  spec_index: string;
  unit_price: number;
  stock_qty: number;
  min_alert: number;
}> = [
  {
    sku_code: 'LNS-ARC-001',
    variety: 'ARC',
    spec_index: '1.56',
    unit_price: 800,
    stock_qty: 0,
    min_alert: 5,
  },
  {
    sku_code: 'LNS-GRN-001',
    variety: 'Green-Tint',
    spec_index: 'Standard',
    unit_price: 900,
    stock_qty: 0,
    min_alert: 5,
  },
  {
    sku_code: 'LNS-BLC-001',
    variety: 'Blue-Cut',
    spec_index: '1.56',
    unit_price: 1200,
    stock_qty: 0,
    min_alert: 5,
  },
  {
    sku_code: 'LNS-PHO-001',
    variety: 'Photochromic',
    spec_index: '1.56',
    unit_price: 1800,
    stock_qty: 0,
    min_alert: 5,
  },
  {
    sku_code: 'LNS-HIX-160',
    variety: 'High-Index',
    spec_index: '1.60',
    unit_price: 2200,
    stock_qty: 0,
    min_alert: 4,
  },
  {
    sku_code: 'LNS-POL-001',
    variety: 'Polycarbonate',
    spec_index: 'Standard',
    unit_price: 1500,
    stock_qty: 0,
    min_alert: 4,
  },
  {
    sku_code: 'LNS-PRG-001',
    variety: 'Progressive',
    spec_index: '1.56',
    unit_price: 3500,
    stock_qty: 0,
    min_alert: 3,
  },
];

const ALL_SHEETS: readonly SheetName[] = [
  SHEET_NAMES.USERS,
  SHEET_NAMES.LENS_CATALOG,
  SHEET_NAMES.FRAME_TYPES,
  SHEET_NAMES.FRAME_INVENTORY,
  SHEET_NAMES.INVOICES,
  SHEET_NAMES.STOCK_LOGS,
];

/**
 * Minimal zero-dependency .env.local loader (Node 20+ compatible).
 * Existing process.env values always take precedence.
 */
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

function hasSheetsCredentials(): boolean {
  return Boolean(
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL &&
    process.env.GOOGLE_PRIVATE_KEY &&
    process.env.GOOGLE_SHEET_ID,
  );
}

function printOfflinePlan(): void {
  console.log('Worksheets to ensure:');
  for (const name of ALL_SHEETS) {
    console.log(`  - ${name}: [${SHEET_HEADERS[name].join(', ')}]`);
  }
  console.log('\nEnum data validations (rows 2..5000, strict ONE_OF_LIST):');
  for (const v of SHEET_ENUM_VALIDATIONS) {
    console.log(`  - ${v.sheet} col ${v.columnIndex}: [${v.values.join(', ')}]`);
  }
  console.log('\nPlain-text formatted columns (rows 2..5000, @):');
  for (const t of SHEET_TEXT_COLUMNS) {
    console.log(`  - ${t.sheet} col ${t.columnIndex}`);
  }
  console.log('\nDefault starter tab handling:');
  console.log(
    `  - If "${DEFAULT_EMPTY_SHEET_TITLE}" exists and is completely empty, rename it to the first missing worksheet or delete it after target sheets exist. If non-empty, leave untouched with a warning.`,
  );
  console.log('\nSeed policy (idempotent):');
  console.log(
    '  - Users: seed initial SUPER_ADMIN (bcrypt cost 12) only if Users is empty (uses SEED_SUPER_ADMIN_USERNAME / PASSWORD).',
  );
  console.log(
    '  - Lens_Catalog: seed 7 standard lens varieties (FR-LENS-01) only if Lens_Catalog is empty.',
  );
  for (const l of SEED_LENS_DEFS) {
    console.log(`    * ${l.sku_code} | ${l.variety} (${l.spec_index})`);
  }
}

async function run(): Promise<void> {
  const isDryRun = process.argv.includes('--dry-run');
  const isForce = process.argv.includes('--force');
  const envLocalLoaded = loadEnvLocalIfPresent();

  if (isDryRun) {
    console.log('DRY RUN: no changes will be written to Google Sheets.\n');
    if (!hasSheetsCredentials()) {
      console.log(
        envLocalLoaded
          ? 'Note: .env.local loaded, but Google Sheets credentials are incomplete; showing offline plan only.\n'
          : 'Note: .env.local not found and Google Sheets env vars are unset; showing offline plan only.\n',
      );
      printOfflinePlan();
      return;
    }

    const { client, spreadsheetId } = getSheetsClient();
    const meta = await withSheetsRetry(() =>
      client.spreadsheets.get({
        spreadsheetId,
        fields: 'properties.title,sheets(properties(sheetId,title),protectedRanges(description))',
      }),
    );

    const existingTitles = (meta.data.sheets ?? [])
      .map((s) => s.properties?.title)
      .filter((t): t is string => typeof t === 'string');

    console.log(`Connected to spreadsheet: "${meta.data.properties?.title ?? 'Untitled'}"`);
    console.log(`Existing tabs (${existingTitles.length}): [${existingTitles.join(', ')}]\n`);

    const existingTargets = ALL_SHEETS.filter((name) => existingTitles.includes(name));
    const missingTargets = ALL_SHEETS.filter((name) => !existingTitles.includes(name));
    const dataCounts = await countDataRowsBySheet(existingTargets);

    console.log(`Missing worksheets to create (${missingTargets.length}):`);
    for (const name of missingTargets) {
      console.log(`  - ${name}`);
    }

    console.log(`\nExisting target worksheets (${existingTargets.length}):`);
    const nonEmptyTargets: string[] = [];
    for (const name of existingTargets) {
      const count = dataCounts[name] ?? 0;
      if (count > 0) nonEmptyTargets.push(`${name} (${count} data row(s))`);
      console.log(`  - ${name}: ${count} data row(s)`);
    }

    if (existingTitles.includes(DEFAULT_EMPTY_SHEET_TITLE)) {
      const empty = await isSheetCompletelyEmpty(DEFAULT_EMPTY_SHEET_TITLE);
      console.log(
        empty
          ? `\nDefault tab "${DEFAULT_EMPTY_SHEET_TITLE}": completely empty (would be safely renamed or deleted).`
          : `\nDefault tab "${DEFAULT_EMPTY_SHEET_TITLE}": contains data (would be left untouched with a warning).`,
      );
    }

    if (nonEmptyTargets.length > 0 && !isForce) {
      console.log(
        `\nSafety guard: live run without --force would refuse because data exists in: ${nonEmptyTargets.join(', ')}.`,
      );
    }

    console.log('\nPlanned configuration:');
    printOfflinePlan();
    return;
  }

  // Live run
  const { client, spreadsheetId } = getSheetsClient();
  const meta = await withSheetsRetry(() =>
    client.spreadsheets.get({
      spreadsheetId,
      fields: 'sheets(properties(sheetId,title),protectedRanges(range,description))',
    }),
  );

  const existingByTitle = new Map<string, { sheetId: number; hasHeaderProtection: boolean }>();
  for (const s of meta.data.sheets ?? []) {
    const title = s.properties?.title;
    const sheetId = s.properties?.sheetId;
    if (typeof title === 'string' && typeof sheetId === 'number') {
      const hasHeaderProtection = (s.protectedRanges ?? []).some(
        (pr) => pr.description === `Header protection: ${title}`,
      );
      existingByTitle.set(title, { sheetId, hasHeaderProtection });
    }
  }

  // Safety guard: refuse to run if any target worksheet already has data rows, unless --force
  const existingTargets = ALL_SHEETS.filter((name) => existingByTitle.has(name));
  const dataCounts = await countDataRowsBySheet(existingTargets);
  const nonEmptyTargets = existingTargets.filter((name) => (dataCounts[name] ?? 0) > 0);

  if (nonEmptyTargets.length > 0 && !isForce) {
    const summary = nonEmptyTargets.map((n) => `${n} (${dataCounts[n]} row(s))`).join(', ');
    console.error(
      `Refusing to run: existing data rows detected in [${summary}]. Re-run with --force to update schema/protections idempotently without duplicating seed rows.`,
    );
    process.exit(1);
  }

  // Handle default empty Sheet1 safely: rename to first missing worksheet if empty,
  // or delete it after the 6 target sheets exist.
  let sheet1ToDeleteId: number | null = null;
  const sheet1Info = existingByTitle.get(DEFAULT_EMPTY_SHEET_TITLE);
  if (sheet1Info) {
    const empty = await isSheetCompletelyEmpty(DEFAULT_EMPTY_SHEET_TITLE);
    if (!empty) {
      console.warn(`Warning: "${DEFAULT_EMPTY_SHEET_TITLE}" is not empty; leaving it untouched.`);
    } else {
      const firstMissing = ALL_SHEETS.find((name) => !existingByTitle.has(name));
      if (firstMissing) {
        await withSheetsRetry(() =>
          client.spreadsheets.batchUpdate({
            spreadsheetId,
            requestBody: {
              requests: [
                {
                  updateSheetProperties: {
                    properties: {
                      sheetId: sheet1Info.sheetId,
                      title: firstMissing,
                      gridProperties: {
                        rowCount: 1000,
                        columnCount: Math.max(SHEET_HEADERS[firstMissing].length, 8),
                        frozenRowCount: 1,
                      },
                    },
                    fields: 'title,gridProperties(rowCount,columnCount,frozenRowCount)',
                  },
                },
              ],
            },
          }),
        );
        existingByTitle.delete(DEFAULT_EMPTY_SHEET_TITLE);
        existingByTitle.set(firstMissing, {
          sheetId: sheet1Info.sheetId,
          hasHeaderProtection: false,
        });
        console.log(`Renamed empty "${DEFAULT_EMPTY_SHEET_TITLE}" to "${firstMissing}".`);
      } else {
        sheet1ToDeleteId = sheet1Info.sheetId;
      }
    }
  }

  // 1. Create missing worksheets
  const addRequests: sheets_v4.Schema$Request[] = [];
  for (const title of ALL_SHEETS) {
    if (!existingByTitle.has(title)) {
      addRequests.push({
        addSheet: {
          properties: {
            title,
            gridProperties: {
              rowCount: 1000,
              columnCount: Math.max(SHEET_HEADERS[title].length, 8),
              frozenRowCount: 1,
            },
          },
        },
      });
    }
  }

  if (addRequests.length > 0) {
    const added = await withSheetsRetry(() =>
      client.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: { requests: addRequests },
      }),
    );
    for (const reply of added.data.replies ?? []) {
      const props = reply.addSheet?.properties;
      if (typeof props?.title === 'string' && typeof props?.sheetId === 'number') {
        existingByTitle.set(props.title, {
          sheetId: props.sheetId,
          hasHeaderProtection: false,
        });
        console.log(`Created worksheet: ${props.title}`);
      }
    }
  }

  // Delete empty Sheet1 now that all target sheets exist
  if (sheet1ToDeleteId !== null) {
    await withSheetsRetry(() =>
      client.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: {
          requests: [{ deleteSheet: { sheetId: sheet1ToDeleteId } }],
        },
      }),
    );
    console.log(`Deleted empty default worksheet "${DEFAULT_EMPTY_SHEET_TITLE}".`);
  }

  // 2. Write exact headers in Row 1 (via src/lib/sheets.ts)
  await writeAllSheetHeaders(ALL_SHEETS);
  console.log('Verified Row 1 headers across all 6 worksheets.');

  // 3. Apply frozen headers, header formatting, protections, enum validations, and text formats
  const formatRequests: sheets_v4.Schema$Request[] = [];

  for (const title of ALL_SHEETS) {
    const info = existingByTitle.get(title);
    if (!info) {
      continue;
    }
    const colCount = SHEET_HEADERS[title].length;

    formatRequests.push({
      updateSheetProperties: {
        properties: {
          sheetId: info.sheetId,
          gridProperties: { frozenRowCount: 1 },
        },
        fields: 'gridProperties.frozenRowCount',
      },
    });

    formatRequests.push({
      repeatCell: {
        range: {
          sheetId: info.sheetId,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: colCount,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.945, green: 0.961, blue: 0.976 },
            textFormat: { bold: true },
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat.bold)',
      },
    });

    if (!info.hasHeaderProtection) {
      formatRequests.push({
        addProtectedRange: {
          protectedRange: {
            range: {
              sheetId: info.sheetId,
              startRowIndex: 0,
              endRowIndex: 1,
              startColumnIndex: 0,
              endColumnIndex: colCount,
            },
            description: `Header protection: ${title}`,
            warningOnly: true,
          },
        },
      });
    }
  }

  for (const v of SHEET_ENUM_VALIDATIONS) {
    const info = existingByTitle.get(v.sheet);
    if (!info) {
      continue;
    }
    formatRequests.push({
      setDataValidation: {
        range: {
          sheetId: info.sheetId,
          startRowIndex: 1,
          endRowIndex: 5000,
          startColumnIndex: v.columnIndex,
          endColumnIndex: v.columnIndex + 1,
        },
        rule: {
          condition: {
            type: 'ONE_OF_LIST',
            values: v.values.map((value) => ({ userEnteredValue: value })),
          },
          showCustomUi: true,
          strict: true,
        },
      },
    });
  }

  for (const t of SHEET_TEXT_COLUMNS) {
    const info = existingByTitle.get(t.sheet);
    if (!info) {
      continue;
    }
    formatRequests.push({
      repeatCell: {
        range: {
          sheetId: info.sheetId,
          startRowIndex: 1,
          endRowIndex: 5000,
          startColumnIndex: t.columnIndex,
          endColumnIndex: t.columnIndex + 1,
        },
        cell: {
          userEnteredFormat: {
            numberFormat: { type: 'TEXT' },
          },
        },
        fields: 'userEnteredFormat.numberFormat',
      },
    });
  }

  if (formatRequests.length > 0) {
    await withSheetsRetry(() =>
      client.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: { requests: formatRequests },
      }),
    );
    console.log('Applied header formatting, protections, enum validations, and text formats.');
  }

  // 4. Seed initial SUPER_ADMIN if Users sheet is empty
  const existingUsers = await listUsers();
  if (existingUsers.length === 0) {
    const rawUsername = process.env.SEED_SUPER_ADMIN_USERNAME;
    const rawPassword = process.env.SEED_SUPER_ADMIN_PASSWORD;
    if (!rawUsername || !rawPassword || rawPassword.length < 8) {
      console.log(
        'Skipped Super Admin seed: set SEED_SUPER_ADMIN_USERNAME and SEED_SUPER_ADMIN_PASSWORD (min 8 chars) to seed.',
      );
    } else {
      const passwordHash = await bcrypt.hash(rawPassword, 12);
      await appendUser({
        user_id: 'USR-001',
        username: normalizeUsername(rawUsername),
        password_hash: passwordHash,
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
      });
      console.log(`Seeded initial SUPER_ADMIN user: ${normalizeUsername(rawUsername)}`);
    }
  } else {
    console.log(`Skipped Super Admin seed: Users already has ${existingUsers.length} row(s).`);
  }

  // 5. Seed standard lens varieties if Lens_Catalog is empty (FR-LENS-01)
  const existingLenses = await listLenses();
  if (existingLenses.length === 0) {
    const timestamp = nowIstIso();
    for (const def of SEED_LENS_DEFS) {
      const lens: LensRecord = {
        ...def,
        status: 'ACTIVE',
        updated_at: timestamp,
      };
      await appendLens(lens);
    }
    console.log(`Seeded ${SEED_LENS_DEFS.length} standard lens SKUs.`);
  } else {
    console.log(`Skipped lens seed: Lens_Catalog already has ${existingLenses.length} row(s).`);
  }

  console.log('Sheet setup complete.');
}

run().catch((err) => {
  console.error('Setup failed:', err instanceof Error ? err.message : 'Unknown error');
  process.exit(1);
});
