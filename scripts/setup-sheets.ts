/**
 * Idempotent Google Sheets setup and seed script (DEP-02, FR-LENS-01).
 *
 * Actions:
 * 1. Creates missing worksheets among the 6 required sheets.
 * 2. Writes exact Row 1 column headers per SRS Section 3.
 * 3. Applies enum data-validation dropdowns (rows 2..5000).
 * 4. Formats phone column in Invoices as plain text (@).
 * 5. Protects header rows (warning-only so Service Account & owners stay editable).
 * 6. Seeds the first SUPER_ADMIN (from SEED_SUPER_ADMIN_USERNAME / PASSWORD) if Users is empty.
 * 7. Seeds the 7 standard lens varieties (FR-LENS-01) if Lens_Catalog is empty.
 *
 * Usage:
 *   npm run setup:sheets -- --dry-run
 *   npm run setup:sheets
 */

import bcrypt from 'bcryptjs';
import type { sheets_v4 } from 'googleapis';
import { nowIstIso } from '../src/lib/dates';
import { normalizeUsername } from '../src/lib/sanitize';
import {
  SHEET_ENUM_VALIDATIONS,
  SHEET_HEADERS,
  SHEET_NAMES,
  SHEET_TEXT_COLUMNS,
  appendLens,
  appendUser,
  getSheetsClient,
  listLenses,
  listUsers,
  withSheetsRetry,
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

function printDryRunPlan(): void {
  console.log('DRY RUN: no Google Sheets API calls will be made.\n');
  console.log('Worksheets to ensure:');
  for (const name of ALL_SHEETS) {
    console.log(`  - ${name}: [${SHEET_HEADERS[name].join(', ')}]`);
  }
  console.log('\nEnum data validations:');
  for (const v of SHEET_ENUM_VALIDATIONS) {
    console.log(`  - ${v.sheet} col ${v.columnIndex}: [${v.values.join(', ')}]`);
  }
  console.log('\nPlain-text formatted columns:');
  for (const t of SHEET_TEXT_COLUMNS) {
    console.log(`  - ${t.sheet} col ${t.columnIndex} (@)`);
  }
  console.log('\nSeed Super Admin:');
  console.log(
    '  - Created only if Users sheet is empty (uses SEED_SUPER_ADMIN_USERNAME / PASSWORD)',
  );
  console.log(
    '\nSeed standard lens varieties (FR-LENS-01, created only if Lens_Catalog is empty):',
  );
  for (const l of SEED_LENS_DEFS) {
    console.log(`  - ${l.sku_code} | ${l.variety} (${l.spec_index})`);
  }
}

async function run(): Promise<void> {
  if (process.argv.includes('--dry-run')) {
    printDryRunPlan();
    return;
  }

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

  // 2. Write exact headers in Row 1 and freeze Row 1
  const headerData = ALL_SHEETS.map((title) => ({
    range: `${title}!A1`,
    values: [[...SHEET_HEADERS[title]]],
  }));
  await withSheetsRetry(() =>
    client.spreadsheets.values.batchUpdate({
      spreadsheetId,
      requestBody: {
        valueInputOption: 'RAW',
        data: headerData,
      },
    }),
  );
  console.log('Verified Row 1 headers across all 6 worksheets.');

  // 3. Apply validations, text formats, frozen header, bold header, header protection
  const formatRequests: sheets_v4.Schema$Request[] = [];

  for (const title of ALL_SHEETS) {
    const info = existingByTitle.get(title);
    if (!info) {
      continue;
    }
    const colCount = SHEET_HEADERS[title].length;

    // Freeze row 1 and style header row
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
