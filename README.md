# Optical Shop Inventory Management & Non-GST POS Billing System

Baseline web application built against [docs/SRS.md](docs/SRS.md) (v1.0.0) using Next.js (App Router), TypeScript (`strict: true`), Tailwind CSS, Recharts, `lucide-react`, Zod, `bcryptjs`, `jose`, `googleapis` (Sheets API v4 via Service Account), `@vercel/blob`, `pdf-lib` + `@pdf-lib/fontkit`, and `nodemailer` (SMTP).

Target deployment: Vercel serverless (Node.js 20+). No GST/tax fields, no returns/refunds, no invoice editing or voiding, and no automated WhatsApp Business API sending in v1.0.0.

## Prerequisites

- Node.js 20+ and npm
- A Google Cloud project with the **Google Sheets API** enabled
- Two separate Google Spreadsheets: one for **Development/Preview** and one for **Production** (DEP-01)
- A Vercel account with separate Blob stores for Preview and Production (DEP-01)
- SMTP credentials (for example an app password or transactional SMTP relay)

## 1. Google Cloud Service Account Setup

1. Open Google Cloud Console and select or create a project.
2. Enable **Google Sheets API** under **APIs & Services > Library**.
3. Go to **IAM & Admin > Service Accounts** and create a new service account.
4. Open the service account, go to **Keys > Add Key > Create new key > JSON**, and download the file locally.
5. **Never commit the JSON key file.** Copy:
   - `client_email` -> `GOOGLE_SERVICE_ACCOUNT_EMAIL`
   - `private_key` -> `GOOGLE_PRIVATE_KEY` (keep newlines escaped as `\n` inside quotes)
6. Delete the local JSON file after configuring your environment variables, or keep it outside the repository.

## 2. Share the Spreadsheet with the Service Account

1. Create a blank Google Spreadsheet for Development/Preview (and a separate one for Production).
2. Click **Share**, paste the Service Account email (`GOOGLE_SERVICE_ACCOUNT_EMAIL`), grant **Editor** access, and keep general access set to **Restricted** (NFR-SEC-06).
3. Copy the spreadsheet ID from the URL (`https://docs.google.com/spreadsheets/d/<ID>/edit`) into `GOOGLE_SHEET_ID`.

## 3. Environment Variables (SRS Section 8)

Copy `.env.example` to `.env.local` for local development and fill in your real values. Never commit `.env.local` or any `.env*` file other than `.env.example`.

| Variable                                                         | Purpose                                                                                                                                   |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_ENV`                                                        | `development` (default) or `production`. Enables production confirmation guard in `scripts/setup-sheets.ts`.                              |
| `TZ` / `APP_TIMEZONE`                                            | Set to `Asia/Kolkata` for all IST date and invoice numbering logic (DR-04).                                                               |
| `SESSION_SECRET`                                                 | Signs JWT session cookies (minimum 32 random bytes, e.g. `openssl rand -hex 32`).                                                         |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL`                                   | Google Service Account email identity.                                                                                                    |
| `GOOGLE_PRIVATE_KEY`                                             | Service Account private key with escaped `\n` newlines.                                                                                   |
| `GOOGLE_SHEET_ID`                                                | Spreadsheet ID (distinct per environment).                                                                                                |
| `BLOB_READ_WRITE_TOKEN`                                          | Vercel Blob read/write token (distinct per environment).                                                                                  |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`               | Outbound SMTP transport for Nodemailer (FR-DISP-05).                                                                                      |
| `EMAIL_FROM`                                                     | Verified sender email address.                                                                                                            |
| `SHOP_NAME`, `SHOP_ADDRESS`, `SHOP_PHONE`, `INVOICE_FOOTER_NOTE` | Shop branding printed on PDFs and WhatsApp messages (A-05).                                                                               |
| `INVOICE_PAPER_SIZE`                                             | `A4` (default) or `A5` invoice layout.                                                                                                    |
| `DEFAULT_COUNTRY_CODE`                                           | Defaults to `91` for 10-digit Indian mobile numbers (A-02).                                                                               |
| `SEED_SUPER_ADMIN_USERNAME`, `SEED_SUPER_ADMIN_PASSWORD`         | Used only by `scripts/setup-sheets.ts` to seed `SUPER_ADMIN` (`USR-001`). Username: 3-32 lowercase `[a-z0-9._-]`; password: min 10 chars. |
| `SEED_ADMIN_USERNAME`, `SEED_ADMIN_PASSWORD`                     | Used only by `scripts/setup-sheets.ts` to seed `ADMIN` (`USR-002`). Same format rules. Do not store seed vars in deployed runtime envs.   |

## 4. Run the Sheet Setup Script (DEP-02)

Validate environment variables for the current phase (default `--phase 0`; later-phase variables are reported as `DEFERRED`):

```bash
npm run check:env
npm run check:env -- --phase 5
```

Preview what the script will configure without touching Google Sheets:

```bash
npm run setup:sheets -- --dry-run
```

Apply the schema, enum validations, plain-text phone column formatting, header protections, and initial seed (`SUPER_ADMIN`, `ADMIN`, and 7 standard lens varieties) to your development spreadsheet:

```bash
npm run setup:sheets
```

The script automatically loads `.env.local` if present, safely renames or deletes an empty default `Sheet1` tab (leaving it untouched if it contains data), and enforces two safety guards:

- If `APP_ENV=production`, it refuses to run unless `--confirm-production` is passed and you type the exact spreadsheet title interactively.
- If any of the six target worksheets already contains data rows, it refuses to run unless you pass `--force` (development only):

```bash
npm run setup:sheets -- --force
```

With `--force`, the script remains idempotent: existing data is preserved, headers/validations/protections are re-verified without duplication, existing users are never overwritten, and standard lens rows are only inserted when `Lens_Catalog` is empty.

## 5. Local Development

```bash
npm install
cp .env.example .env.local
# Populate .env.local with dev credentials
npm run dev
```

Useful verification commands:

```bash
npm run typecheck
npm run lint
npm run format:check
npm run test
npm run build
```

## 6. Vercel Deployment (DEP-01, DEP-03)

1. Import the repository into Vercel with Node.js 20+ runtime.
2. Create **separate** Google Spreadsheets and Vercel Blob stores for **Preview** and **Production**. Preview must never point at production data.
3. Add all environment variables from SRS Section 8 in Vercel Project Settings, scoped separately to Preview and Production. Omit `SEED_SUPER_ADMIN_*` from Vercel runtime variables.
4. `vercel.json` configures `/api/invoices` with `maxDuration: 30` (exceeds the 15-second minimum in DEP-03).
5. Run `npm run setup:sheets` once against the Production spreadsheet (with production env vars locally) before opening the app to staff.

## Known Operational Limitations (v1.0.0)

- **Login throttling (FR-AUTH-06):** Failed-login lockouts are tracked in memory per warm serverless instance without an external store. Across cold starts or concurrent instances, throttling is best-effort; accepted for single-counter load (A-03).
- **Google Sheets concurrency (R-01):** Billing re-reads affected stock cells immediately before an atomic `values.batchUpdate` and aborts with `409 Conflict` on mismatch. A small residual race window remains, accepted for 1 to 3 simultaneous terminals (A-03).
- **Sheets API quotas (R-02):** All access is routed through `src/lib/sheets.ts` using `batchGet`/`batchUpdate` and retries HTTP 429/503 with exponential backoff up to 3 times.
- **PDF retention:** Hosted PDFs in Vercel Blob are retained indefinitely in v1.0.0 and use cryptographically random suffixes as bearer links (NFR-SEC-04, R-03).
