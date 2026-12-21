# Optical Shop Inventory Management & Non-GST POS Billing System

Production-ready single-store retail ERP built against [docs/SRS.md](docs/SRS.md) (v1.1.0) using Next.js (App Router, Next.js 16 `proxy.ts`), TypeScript (`strict: true`), Tailwind CSS, Recharts, `lucide-react`, Zod, `bcryptjs`, `jose`, `googleapis` (Sheets API v4 via Service Account), `@vercel/blob` (v3), and `pdf-lib` + `@pdf-lib/fontkit` with bundled OFL Noto Sans TTF fonts (`assets/fonts/`, includes the Indian rupee glyph `₹`).

For day-to-day store staff workflows, see [docs/OPERATIONS.md](docs/OPERATIONS.md).

Out of scope in v1.1.0: GST/tax computation, returns/refunds, invoice editing/voiding, email dispatch (removed at owner request), multi-store operation, offline mode, and WhatsApp Business API automation.

## Prerequisites

- Node.js 20+ and npm
- Google Cloud project with **Google Sheets API** enabled
- Two **separate** Google Spreadsheets: **Development/Preview** and **Production** (DEP-01)
- Vercel account with **separate** Blob stores for Preview and Production (DEP-01)

## 1. Google Cloud Service Account Setup & Sheet Sharing

1. Open Google Cloud Console and select or create a project.
2. Enable **Google Sheets API** under **APIs & Services > Library**.
3. Go to **IAM & Admin > Service Accounts** and create a service account.
4. Open **Keys > Add Key > Create new key > JSON** and download the file locally. **Never commit it.**
5. Copy `client_email` -> `GOOGLE_SERVICE_ACCOUNT_EMAIL` and `private_key` -> `GOOGLE_PRIVATE_KEY` (preserving escaped `\n` inside quotes).
6. Delete the local JSON key once configured in `.env.local` and Vercel.
7. Share each Google Spreadsheet with `GOOGLE_SERVICE_ACCOUNT_EMAIL` as **Editor**, keeping general access **Restricted** (NFR-SEC-06).
8. Copy the spreadsheet ID from its URL into `GOOGLE_SHEET_ID`.

## 2. Environment Variables (SRS Section 8)

Copy `.env.example` to `.env.local` for local development. Never commit `.env*` files other than `.env.example`.

| Variable                                                         | Local / Dev      | Vercel Preview     | Vercel Production  | Purpose                                                            |
| ---------------------------------------------------------------- | ---------------- | ------------------ | ------------------ | ------------------------------------------------------------------ |
| `APP_ENV`                                                        | `development`    | `development`      | `production`       | Controls safety guards in `setup:sheets` & test placeholders.      |
| `TZ` / `APP_TIMEZONE`                                            | `Asia/Kolkata`   | `Asia/Kolkata`     | `Asia/Kolkata`     | IST timezone for dates & `INV-YYYYMM-NNNN` sequence (DR-04).       |
| `SESSION_SECRET`                                                 | Unique 32+ bytes | Unique 32+ bytes   | Unique 32+ bytes   | Signs 8h HS256 JWT cookies (`openssl rand -hex 32`).               |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL`                                   | Dev SA email     | Preview SA email   | Prod SA email      | Service Account identity.                                          |
| `GOOGLE_PRIVATE_KEY`                                             | Dev private key  | Preview key        | Prod key           | Escaped `\n` PEM private key.                                      |
| `GOOGLE_SHEET_ID`                                                | Dev sheet ID     | Preview sheet ID   | Prod sheet ID      | Target spreadsheet (never shared across envs).                     |
| `BLOB_READ_WRITE_TOKEN`                                          | Dev Blob token   | Preview Blob token | Prod Blob token    | Vercel Blob storage token for invoice PDFs.                        |
| `SHOP_NAME`, `SHOP_ADDRESS`, `SHOP_PHONE`, `INVOICE_FOOTER_NOTE` | Test or real     | Test values        | Real shop identity | Printed on invoice PDFs & WhatsApp messages (A-05).                |
| `INVOICE_PAPER_SIZE`                                             | `A4` or `A5`     | `A4` or `A5`       | `A4` or `A5`       | Default PDF page layout (`A4` default).                            |
| `DEFAULT_COUNTRY_CODE`                                           | `91`             | `91`               | `91`               | Prepended to 10-digit Indian mobile numbers (A-02).                |
| `SEED_SUPER_ADMIN_USERNAME` / `SEED_SUPER_ADMIN_PASSWORD`        | Setup only       | **Omit**           | **Omit**           | First-time seed for `USR-001` (`SUPER_ADMIN`). Remove after setup. |
| `SEED_ADMIN_USERNAME` / `SEED_ADMIN_PASSWORD`                    | Setup only       | **Omit**           | **Omit**           | First-time seed for `USR-002` (`ADMIN`). Remove after setup.       |

Validate your environment for the target phase (default `--phase 0`; use `--phase 5` for full runtime validation):

```bash
npm run check:env
npm run check:env -- --phase 5
```

## 3. Running the Sheet Setup Script Safely (DEP-02)

```bash
# 1. Read-only inspection (shows tabs, empty Sheet1 handling, seed validation)
npm run setup:sheets -- --dry-run

# 2. First live run on development (APP_ENV=development)
npm run setup:sheets

# 3. Verify safety guard refuses to overwrite existing data (expect exit code 1)
npm run setup:sheets

# 4. Development-only idempotency check (no duplicate users, lenses, or protections)
npm run setup:sheets -- --force
```

**Production one-off setup (strictly guarded):**

1. Copy `.env.production.setup.example` to `.env.production.setup` (git-ignored) and fill in NEW production values (seed passwords must be >= 12 characters and must not match any development password).
2. Run a read-only dry run first (`--env-file` loads only that file and overrides `.env.local` values for the run):

```powershell
npm run setup:sheets -- --env-file .env.production.setup --dry-run
```

3. Run the live setup once (when `APP_ENV=production`, `--force` is unconditionally rejected, `--confirm-production` is required, you must type the exact spreadsheet title interactively, and all six target worksheets must be empty):

```powershell
npm run setup:sheets -- --env-file .env.production.setup --confirm-production
```

4. Verify strictly read-only (prints headers, row counts, `Users` usernames & roles only, and lens variety counts — never hashes or secrets):

```powershell
npm run verify:sheets -- --env-file .env.production.setup
```

5. Securely delete `.env.production.setup` immediately afterwards (PowerShell):

```powershell
$p = (Resolve-Path .env.production.setup).Path
$len = (Get-Item $p).Length
[System.IO.File]::WriteAllBytes($p, (New-Object byte[] $len))
Remove-Item -Force $p
Test-Path .env.production.setup
```

> **SSD note:** Overwriting a file in place is best-effort on SSDs due to wear levelling. Store your production service account key and passwords in a password manager rather than on disk.

### Vercel Production Environment Variable Checklist (Derived from `src/lib/env.ts`)

Validate any local production env file before pasting into Vercel:

```bash
npm run check:env -- --phase production --env-file .env.production
```

**Required (no default):**

- `GOOGLE_SERVICE_ACCOUNT_EMAIL`
- `GOOGLE_PRIVATE_KEY` (keep escaped `\n` sequences)
- `GOOGLE_SHEET_ID`
- `SESSION_SECRET` (fresh 48+ byte value, unique to Production)
- `BLOB_READ_WRITE_TOKEN` (Production Blob store)
- `SHOP_NAME`
- `SHOP_ADDRESS`
- `SHOP_PHONE`

**Optional (with defaults in `src/lib/env.ts`):**

- `APP_ENV` (default: `development` — **explicitly set to `production` on Vercel Production**)
- `APP_TIMEZONE` (default: `Asia/Kolkata`)
- `INVOICE_FOOTER_NOTE` (default: `""`)
- `INVOICE_PAPER_SIZE` (default: `A4`; accepts `A4` or `A5`)
- `DEFAULT_COUNTRY_CODE` (default: `91`)

**Must NOT be added to Vercel runtime environments:**

- `SEED_SUPER_ADMIN_USERNAME`
- `SEED_SUPER_ADMIN_PASSWORD`
- `SEED_ADMIN_USERNAME`
- `SEED_ADMIN_PASSWORD`

### Post-Deployment Smoke Test (Read-Only)

```bash
npm run smoke -- --url https://<your-deployed-site>
```

## 4. Local Development & Quality Checks

```bash
npm install
cp .env.example .env.local
# Fill in dev credentials locally
npm run dev
```

Verification suite (also executed automatically on every PR by `.github/workflows/ci.yml`):

```bash
npm run typecheck
npm run lint
npm run test
npm run build
npm run format:check
```

## 5. Vercel Deployment Steps (DEP-01, DEP-03)

1. Connect this GitHub repository to Vercel (Node.js 20+ runtime).
2. Provision **separate** spreadsheets and Vercel Blob stores for **Preview** and **Production**. Preview must never touch production data.
3. Configure all environment variables from Section 2 in Vercel Project Settings, scoped separately to Preview and Production. **Do not add `SEED_*` variables to Vercel runtime environments.**
4. Run `npm run setup:sheets -- --confirm-production` **once** from a trusted local machine pointing at the Production spreadsheet (with `APP_ENV=production` and temporary `SEED_*` credentials), then remove the `SEED_*` credentials from your machine.
5. Deploy `main`. `vercel.json` sets `maxDuration: 30` for `/api/invoices` (exceeds DEP-03's 15s requirement), and `next.config.ts` traces `./assets/fonts/**/*` into the serverless bundle and sets strict security headers (`CSP`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`).

## 6. First Login & Password Change

1. Visit `/login` and sign in with the seeded `SUPER_ADMIN` (`USR-001`) and `ADMIN` (`USR-002`) accounts.
2. Immediately click **Password** in the top status bar for both accounts and replace the initial seed passwords (minimum 10 characters).
3. Use `/users` (as `SUPER_ADMIN`) to add individual staff accounts and disable shared logins.

## 7. Backup & Maintenance

- **Google Sheets Revision History:** Built-in point-in-time recovery.
- **Monthly Export (NFR-REL-03):** On the 1st of every month, download the Production spreadsheet (`File > Download > Microsoft Excel (.xlsx)`) and store it in an encrypted backup location outside the repo.
- **Annual Archiving (R-05):** Archive previous financial years' `Invoices` rows to a separate spreadsheet annually to keep Sheets read times fast.

## 8. Troubleshooting & Known Limitations

- **HTTP 429 / quota errors from Google Sheets (R-02):** `src/lib/sheets.ts` batches reads/writes and retries 429/503 with exponential backoff up to 3 times. Wait 15–30 seconds and retry if exhausted.
- **Per-instance login throttling (FR-AUTH-06):** Lockouts (5 failed attempts -> 15 min) are tracked in memory per warm serverless instance (no Redis/KV store). Accepted under single-counter load (A-03).
- **Concurrent billing race window (R-01):** Billing re-reads affected stock cells immediately before an atomic `values.batchUpdate` and returns `409 Conflict` on mismatch. Accepted for 1 to 3 simultaneous terminals (A-03).
- **Hosted PDF bearer links (NFR-SEC-04, R-03):** PDFs use 128-bit random hex tokens (`invoices/<invoice_no>-<token>.pdf`) and are retained indefinitely in v1.1.0.
- **`FONT ENOENT` in serverless PDF:** Verify `outputFileTracingIncludes` remains configured in `next.config.ts` and `assets/fonts/` is committed.
- **WhatsApp opens blank or wrong number:** Ensure customer mobile is a valid 10-digit Indian number (`6`–`9` prefix) or includes explicit `+country_code`.
- **Disabled user still briefly logged in:** Active-user status cache TTL is at most 60 seconds (FR-AUTH-05); access is revoked within 60 seconds across instances (and immediately on the instance handling the disable).
