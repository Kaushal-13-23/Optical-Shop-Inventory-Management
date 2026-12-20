/**
 * Idempotent Google Sheets setup and seed script (DEP-02, FR-LENS-01).
 *
 * Actions:
 * 1. Loads .env.local (if present) without overriding already-set process env vars.
 * 2. Validates APP_ENV (development | production, default development).
 *    In production, refuses to run unless --confirm-production is passed AND the operator
 *    interactively types the exact spreadsheet title.
 * 3. Validates seed user env vars (username: ^[a-z0-9._-]{3,32}$, password: min 10 chars),
 *    naming failing variables without ever printing their values.
 * 4. Inspects existing worksheets and counts data rows (row 2+).
 * 5. Refuses to mutate if any of the 6 worksheets already has data rows, unless --force is passed.
 * 6. Safely renames or deletes the default empty Sheet1 tab (never deletes it if non-empty).
 * 7. Creates missing worksheets among the 6 required sheets.
 * 8. Writes exact Row 1 column headers per SRS Section 3.
 * 9. Applies enum data-validation dropdowns (rows 2..5000), plain-text phone format, and
 *    warning-only Row 1 header protections.
 * 10. Idempotently seeds two accounts (never overwrites existing users, bcrypt cost 12):
 *     - SEED_SUPER_ADMIN_USERNAME / SEED_SUPER_ADMIN_PASSWORD (SUPER_ADMIN, USR-001)
 *     - SEED_ADMIN_USERNAME / SEED_ADMIN_PASSWORD (ADMIN, USR-002)
 * 11. Seeds the 7 standard lens varieties (FR-LENS-01) if Lens_Catalog is empty.
 *
 * Never prints secrets, passwords, private keys, or the spreadsheet ID.
 *
 * Usage:
 *   npm run setup:sheets -- --dry-run
 *   npm run setup:sheets
 *   npm run setup:sheets -- --force
 *   npm run setup:sheets -- --confirm-production
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import bcrypt from 'bcryptjs';
import type { sheets_v4 } from 'googleapis';
import { nowIstIso } from '../src/lib/dates';
import { getAppEnv } from '../src/lib/env';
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
import { STANDARD_LENS_VARIETIES, type LensRecord, type UserRole } from '../src/types/domain';

const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
const MIN_PASSWORD_LENGTH = 10;

interface SeedUserSpec {
  role: UserRole;
  defaultUserId: string;
  usernameVar: 'SEED_SUPER_ADMIN_USERNAME' | 'SEED_ADMIN_USERNAME';
  passwordVar: 'SEED_SUPER_ADMIN_PASSWORD' | 'SEED_ADMIN_PASSWORD';
}

const SEED_USER_SPECS: readonly SeedUserSpec[] = [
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

interface ValidatedSeedUser {
  role: UserRole;
  defaultUserId: string;
  username: string;
  password: string;
}

/**
 * Validates seed username/password env vars without ever printing values.
 * Returns validated credentials and any validation errors keyed by variable name only.
 */
function inspectSeedUsers(): { users: ValidatedSeedUser[]; errors: string[] } {
  const users: ValidatedSeedUser[] = [];
  const errors: string[] = [];
  const seenUsernames = new Map<string, string>();

  for (const spec of SEED_USER_SPECS) {
    const rawUser = process.env[spec.usernameVar];
    const rawPass = process.env[spec.passwordVar];
    let specValid = true;

    if (!rawUser || rawUser.trim().length === 0) {
      errors.push(`${spec.usernameVar}: missing or empty`);
      specValid = false;
    } else if (rawUser.includes('PASTE_') || rawUser.includes('CHANGE_ME')) {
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
    } else if (rawPass.includes('PASTE_') || rawPass.includes('CHANGE_ME')) {
      errors.push(`${spec.passwordVar}: still contains placeholder`);
      specValid = false;
    } else if (rawPass.length < MIN_PASSWORD_LENGTH) {
      errors.push(`${spec.passwordVar}: must be at least ${MIN_PASSWORD_LENGTH} characters`);
      specValid = false;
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

function nextUserId(existingIds: ReadonlySet<string>, preferredId: string): string {
  if (!existingIds.has(preferredId)) {
    return preferredId;
  }
  let maxNum = 0;
  for (const id of existingIds) {
    const match = /^USR-(\d+)$/.exec(id);
    if (match?.[1]) {
      maxNum = Math.max(maxNum, Number.parseInt(match[1], 10));
    }
  }
  return `USR-${String(maxNum + 1).padStart(3, '0')}`;
}

function printOfflinePlan(appEnv: string, seedErrors: readonly string[]): void {
  console.log(`Environment: APP_ENV=${appEnv}`);
  if (appEnv === 'production') {
    console.log(
      'Production guard: live run will refuse unless --confirm-production is passed and the exact spreadsheet title is typed interactively.',
    );
  } else {
    console.log(
      'Environment guard: development mode (live run still refuses if target worksheets contain data rows unless --force is passed).',
    );
  }

  console.log('\nWorksheets to ensure:');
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
  console.log(
    '\nSeed users (idempotent, bcrypt cost 12, status ACTIVE, never overwrites existing):',
  );
  for (const spec of SEED_USER_SPECS) {
    console.log(
      `  - ${spec.defaultUserId} | role=${spec.role} | from ${spec.usernameVar} / ${spec.passwordVar}`,
    );
  }
  if (seedErrors.length > 0) {
    console.log('\nSeed validation errors (values suppressed):');
    for (const e of seedErrors) {
      console.log(`  - ${e}`);
    }
  } else {
    console.log('\nSeed validation: OK (both user env pairs meet username/password rules).');
  }
  console.log(
    '\nSeed standard lens varieties (FR-LENS-01, created only if Lens_Catalog is empty):',
  );
  for (const l of SEED_LENS_DEFS) {
    console.log(`  - ${l.sku_code} | ${l.variety} (${l.spec_index})`);
  }
}

async function promptExactTitle(expectedTitle: string): Promise<boolean> {
  if (!input.isTTY) {
    console.error(
      'Production guard: interactive terminal required to confirm the exact spreadsheet title.',
    );
    return false;
  }
  const rl = readline.createInterface({ input, output });
  try {
    const answer = await rl.question(
      `Production safety check: type the exact spreadsheet title "${expectedTitle}" to continue: `,
    );
    return answer.trim() === expectedTitle;
  } finally {
    rl.close();
  }
}

async function run(): Promise<void> {
  const isDryRun = process.argv.includes('--dry-run');
  const isForce = process.argv.includes('--force');
  const hasConfirmProduction = process.argv.includes('--confirm-production');
  const envLocalLoaded = loadEnvLocalIfPresent();
  const appEnv = getAppEnv();
  const seedCheck = inspectSeedUsers();

  if (isDryRun) {
    console.log('DRY RUN: no changes will be written to Google Sheets.\n');
    if (!hasSheetsCredentials()) {
      console.log(
        envLocalLoaded
          ? 'Note: .env.local loaded, but Google Sheets credentials are incomplete; showing offline plan only.\n'
          : 'Note: .env.local not found and Google Sheets env vars are unset; showing offline plan only.\n',
      );
      printOfflinePlan(appEnv, seedCheck.errors);
      return;
    }

    const { client, spreadsheetId } = getSheetsClient();
    const meta = await withSheetsRetry(() =>
      client.spreadsheets.get({
        spreadsheetId,
        fields: 'properties.title,sheets(properties(sheetId,title),protectedRanges(description))',
      }),
    );

    const spreadsheetTitle = meta.data.properties?.title ?? 'Untitled';
    const existingTitles = (meta.data.sheets ?? [])
      .map((s) => s.properties?.title)
      .filter((t): t is string => typeof t === 'string');

    console.log(`Connected to spreadsheet: "${spreadsheetTitle}"`);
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
        `\nData safety guard: live run without --force would refuse because data exists in: ${nonEmptyTargets.join(', ')}.`,
      );
    }

    console.log('\nPlanned configuration:');
    printOfflinePlan(appEnv, seedCheck.errors);
    return;
  }

  // Live run: validate seed variables before touching Sheets (never print values)
  if (seedCheck.errors.length > 0) {
    console.error('Refusing to run: invalid seed environment variables:');
    for (const err of seedCheck.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  const { client, spreadsheetId } = getSheetsClient();
  const meta = await withSheetsRetry(() =>
    client.spreadsheets.get({
      spreadsheetId,
      fields:
        'properties.title,sheets(properties(sheetId,title),protectedRanges(range,description))',
    }),
  );

  const spreadsheetTitle = meta.data.properties?.title ?? 'Untitled';

  // Production environment guard
  if (appEnv === 'production') {
    if (!hasConfirmProduction) {
      console.error(
        `Refusing to run: APP_ENV=production targeting "${spreadsheetTitle}". Re-run with --confirm-production and type the exact spreadsheet title to proceed.`,
      );
      process.exit(1);
    }
    const confirmed = await promptExactTitle(spreadsheetTitle);
    if (!confirmed) {
      console.error('Refusing to run: spreadsheet title confirmation did not match.');
      process.exit(1);
    }
  }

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

  // Data safety guard: refuse if any target worksheet already has data rows, unless --force
  const existingTargets = ALL_SHEETS.filter((name) => existingByTitle.has(name));
  const dataCounts = await countDataRowsBySheet(existingTargets);
  const nonEmptyTargets = existingTargets.filter((name) => (dataCounts[name] ?? 0) > 0);

  if (nonEmptyTargets.length > 0 && !isForce) {
    const summary = nonEmptyTargets.map((n) => `${n} (${dataCounts[n]} row(s))`).join(', ');
    console.error(
      `Refusing to run: existing data rows detected in [${summary}]. Re-run with --force (development only) to update schema/protections idempotently without duplicating seed rows.`,
    );
    process.exit(1);
  }

  console.log(`Setting up spreadsheet: "${spreadsheetTitle}" (APP_ENV=${appEnv})`);

  // Safely rename or delete default empty Sheet1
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

  // 2. Write exact Row 1 headers via src/lib/sheets.ts
  await writeAllSheetHeaders(ALL_SHEETS);
  console.log('Verified Row 1 headers across all 6 worksheets.');

  // 3. Apply frozen headers, formatting, protections, enum validations, and text formats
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

  // 4. Idempotently seed SUPER_ADMIN (USR-001) and ADMIN (USR-002); never overwrite existing users
  const existingUsers = await listUsers();
  const existingUsernames = new Set(existingUsers.map((u) => u.data.username));
  const existingUserIds = new Set(existingUsers.map((u) => u.data.user_id));

  for (const userSpec of seedCheck.users) {
    if (existingUsernames.has(userSpec.username)) {
      console.log(`Skipped ${userSpec.role} seed: account already exists (not overwritten).`);
      continue;
    }
    const userId = nextUserId(existingUserIds, userSpec.defaultUserId);
    const passwordHash = await bcrypt.hash(userSpec.password, 12);
    await appendUser({
      user_id: userId,
      username: userSpec.username,
      password_hash: passwordHash,
      role: userSpec.role,
      status: 'ACTIVE',
    });
    existingUsernames.add(userSpec.username);
    existingUserIds.add(userId);
    console.log(`Seeded ${userSpec.role} account (${userId}).`);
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
