# Changelog

All notable changes to the Optical Shop Inventory Management & Non-GST POS Billing System are documented in this file.

## [1.1.0] - 2026-12-21

Baseline release implementing the v1.1.0 specification ([docs/SRS.md](docs/SRS.md)) for single-store optical retail inventory and non-GST POS billing on Vercel serverless (Node.js 20+) with Google Sheets API v4 persistence and Vercel Blob PDF storage.

### Added

- **Project scaffold & data layer (Phase 0):** Next.js 16 (App Router), strict TypeScript (`strict: true`, `noUncheckedIndexedAccess`), Tailwind CSS 4 with SRS Section 5.1 light-mode ERP tokens, single Google Sheets v4 module (`src/lib/sheets.ts`) with `batchGet`/`batchUpdate` and HTTP 429/503 exponential backoff, IST date helpers, integer-paise currency helpers, formula-injection neutralisers, and idempotent `scripts/setup-sheets.ts`.
- **Authentication, RBAC & User Admin (Phase 1):** `/login`, HS256 8-hour `HttpOnly`/`SameSite=Lax`/`Secure` JWT cookie (`jose`), Next.js 16 `proxy.ts` route protection, 60-second active-user cache, server-side RBAC (`requireAuth`, `requireSuperAdmin`), Origin CSRF verification, per-instance login throttling (5 failures / 15 min), `/api/auth/{login,logout,password}`, `/api/users`, ERP shell, password modal, and `/users` page with last-active-Super-Admin guard.
- **Lens & Frame Inventory (Phase 2):** Runtime-extensible lens catalog (7 standard varieties + custom varieties), frame types with reference-delete guard (`409`), role-split frame inventory, global case-insensitive uppercase SKU uniqueness (`DR-01`), soft archiving (`DR-02`), inline `RESTOCK` / `ADJUSTMENT` stock updates with append-only `Stock_Logs` (`DR-06`), and dense ERP tables at `/lenses`, `/frames`, and `/frame-types`.
- **Analytics Dashboard (Phase 3):** Single-`batchGet` `GET /api/dashboard` with <=30s cache invalidated on mutations, 5 KPI cards (Indian INR digit grouping, IST dates), 2 Recharts bar charts with Chart/Table toggles, zero-filled trailing 30-day revenue, malformed row safety, and inline Low-Stock Action Table.
- **Non-GST POS Billing (Phase 4):** Preloaded client catalog lookup (`<300 ms`), keyboard/USB barcode scanner `/billing` screen, flat INR discount cap, integer-paise arithmetic, server-side price authority with `409` change confirmation, and SRS Section 7 compensating transaction (pre-write stock re-read, atomic `batchUpdate`, collision retry, rollback restoring stock & deleting blob, non-PII `Stock_Logs` reconciliation fallback).
- **PDF, Vercel Blob, WhatsApp & History (Phase 5):** Server-side `pdf-lib` + `@pdf-lib/fontkit` generator with bundled OFL Noto Sans TTF fonts (subsetted, ~19 KB A4 PDF, `U+20B9` rupee glyph verified via ToUnicode CMap), `@vercel/blob@3` storage with 128-bit random tokens, `wa.me` plain-text emoji-free click-to-chat deep link, immutable `/invoices` history drawer with search/date-range/pagination, and disabled placeholder-URL guard.
- **Hardening & Release Readiness (Phase 6+):** HTTP security headers (`CSP`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`), `vitest@5.1.2` (0 npm audit vulnerabilities), GitHub Actions CI (`.github/workflows/ci.yml`), `docs/OPERATIONS.md`, `--env-file` & strict production setup guards (`>=12` char non-dev passwords, `--force` rejected, `--confirm-production` + exact title check), read-only `scripts/verify-sheets.ts`, `SERVER_ENV_MANIFEST` + `npm run check:env -- --phase production`, and read-only `scripts/smoke-test.ts`.

### Changed

- **Email dispatch removed:** Dropped `FR-DISP-05`, `AC-08`, `/api/invoices/email`, `nodemailer`, `@types/nodemailer`, SMTP env vars, and billing email input at owner request. `Invoices.customer_email` column remains empty in Sheets for schema compatibility.
- **Middleware convention:** Implemented `FR-AUTH-03` using Next.js 16 `src/proxy.ts`.
- **PDF font embedding:** Switched to font subsetting (`subset: true`), reducing invoice PDF size from `606,345` bytes to `19,272` bytes (~96.8% reduction) while retaining the `₹` glyph.
- **Blob client upgraded:** Upgraded `@vercel/blob` from v1 to `3.0.0`, eliminating all production audit advisories.
