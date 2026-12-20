# Software Requirements Specification: Optical Shop Inventory Management & Non-GST POS Billing System

**Version 1.1.0** | Baseline Specification (Hardened Release) | Conforms to IEEE Std 830 and ISO/IEC/IEEE 29148 | Issued 20 December 2026

| Item | Detail |
| --- | --- |
| Document version | 1.1.0 |
| Status | Release Candidate (v1.0.0 scope verified) |
| Target platform | Web application on Vercel serverless (Node.js 20+) |
| Data persistence | Google Sheets API v4 via Service Account |
| Document dispatch | Hosted PDF link and wa.me deep link (Option A) |
| Stack | Next.js 16 (App Router, `proxy.ts`), TypeScript (strict), Tailwind CSS, Recharts, lucide-react, pdf-lib |

## Revision history

| Version | Date | Description |
| --- | --- | --- |
| 1.0.0 | 2026-12-20 | Baseline. Consolidates the product brief and adds identified gaps (see Section 10.3). |
| 1.1.0 | 2026-12-20 | Post-implementation alignment: removed email dispatch (`FR-DISP-05`, `AC-08`, `/api/invoices/email`, SMTP vars; `Invoices.customer_email` column retained empty), adopted Next.js 16 `proxy.ts` for `FR-AUTH-03`, introduced injectable `PdfPublisher` (`pdf-lib` + Noto Sans OFL TTF + `@vercel/blob@3`), added `APP_ENV` setup guard and security headers (`CSP`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`). Requirement IDs remain stable. |

## 1. Introduction

### 1.1 Purpose

This SRS defines the functional, data, interface, architectural and non-functional requirements for an Optical Shop Inventory Management and Non-GST Point-of-Sale (POS) Billing Web Application. It is the authoritative reference for frontend development, backend API implementation, Google Sheets configuration, testing and Vercel deployment.

### 1.2 Scope

The system replaces manual ledger tracking at a single-store optical retail counter with a centralised web application. In scope:

- Stock management for optical lenses, including standard and custom varieties added at runtime.
- Frame inventory with a split of responsibilities: catalog creation and pricing (Super Admin) versus stock quantity updates (Admin).
- An operational dashboard showing remaining lens and frame stock, low-stock alerts and sales revenue.
- A non-GST POS billing module with SKU auto-fetch, automatic calculation, inventory deduction and PDF invoice generation.
- Delivery of invoices by print, download, email, and one-click WhatsApp using a wa.me link containing the hosted PDF URL.
- Audit logging of every stock movement.

Out of scope for v1.0.0: GST/tax computation, returns and refunds, invoice voiding, supplier and purchase-order management, eye-prescription records, customer accounts and loyalty, payment gateway integration, multi-store operation, offline mode, and WhatsApp Business API (automated sending).

### 1.3 Definitions, Acronyms and Abbreviations

| Term | Definition |
| --- | --- |
| SKU | Stock Keeping Unit. A unique alphanumeric item code for every lens variant and frame (for example LNS-ARC-001, FRM-TIT-014). |
| RBAC | Role-Based Access Control between SUPER_ADMIN and ADMIN. |
| Non-GST invoice | A retail bill or cash memo with no GSTIN, CGST, SGST or IGST lines and no tax computation. |
| Service Account | A Google Cloud non-human identity used by server-side routes to call Google Sheets API v4 without exposing credentials to the browser. |
| wa.me deep link | WhatsApp click-to-chat URL: `https://wa.me/<country_code><phone>?text=<encoded_message>`. It opens the operator’s own WhatsApp Web or Desktop session on a chosen customer chat. The operator presses Send. |
| IST | Indian Standard Time (UTC+05:30). Business timezone for all date logic. |
| KPI | Key Performance Indicator. |

### 1.4 References

- IEEE Std 830-1998, Recommended Practice for Software Requirements Specifications.
- ISO/IEC/IEEE 29148:2018, Requirements engineering.
- Google Sheets API v4 reference and usage limits.
- Vercel Blob and Vercel Functions documentation.
- WhatsApp click-to-chat (wa.me) documentation.

### 1.5 Conventions

Requirement keywords follow RFC 2119: **shall** is mandatory, **should** is recommended, **may** is optional. Requirement IDs use the pattern `FR-<MODULE>-NN` (functional), `NFR-<AREA>-NN` (non-functional) and `AC-NN` (acceptance). Unless marked Should or May, a requirement is mandatory for release.

## 2. Overall Description

### 2.1 Product Perspective

The product is a standalone full-stack web application built on Next.js (App Router), TypeScript and Tailwind CSS, hosted on Vercel. All structured business records live in one Google Spreadsheet accessed exclusively from server-side Route Handlers. Generated invoice PDFs are stored in Vercel Blob (alternative: Google Drive API) to obtain non-guessable public URLs for sharing.

```text
Browser (POS terminal)
   |  HTTPS, session cookie
   v
Next.js on Vercel (pages + Route Handlers, middleware auth)
   |-- src/lib/sheets.ts --> Google Sheets API v4 (Service Account)
   |-- PDF renderer ------> Vercel Blob (public, tokenised URL)
   |-- Mailer ------------> Resend or SMTP

Browser --> wa.me link --> operator's WhatsApp Web / Desktop --> customer chat
```

### 2.2 User Classes and Role-Based Access Control

| Capability / module | Super Admin | Admin (Staff) |
| --- | --- | --- |
| Authenticate / manage own session | Yes | Yes |
| View analytics dashboard and sales metrics | Yes | Yes |
| Add / edit / archive lens varieties and SKUs | Yes | No |
| Update lens stock quantities | Yes | Yes |
| Add / edit / delete frame types | Yes | No |
| Add / edit frame SKUs and unit prices | Yes | No |
| Update frame stock quantities | Yes | Yes |
| Create non-GST bills, print PDF, send via WhatsApp / email | Yes | Yes |
| View invoice history and re-send hosted PDF | Yes | Yes |
| Create / deactivate Admin user accounts | Yes | No |

### 2.3 Operating Environment

- Client: current Chromium, Firefox and Safari on desktop, laptop and tablet. Primary target is a 1280px+ POS screen; responsive down to 768px.
- Application: Vercel Serverless Functions, Node.js 20+.
- Database: Google Sheets API v4 through the `googleapis` Node.js SDK.
- Storage and messaging: Vercel Blob (or Google Drive API) for PDFs; Resend or Nodemailer SMTP for email; WhatsApp Web or Desktop on the operator machine for wa.me dispatch.

### 2.4 Design and Implementation Constraints

- **C-01 Visual restraint.** The UI shall contain no emojis, AI badges, neon gradients, glassmorphism or decorative illustrations. Presentation follows a high-density, clean retail ERP style.
- **C-02 No client-side secrets.** Service Account keys, spreadsheet ID, SMTP/Resend keys, Blob token and JWT secret shall exist only in Vercel Environment Variables and never in client bundles.
- **C-03 Sheets quotas.** Google Sheets enforces per-minute read and write quotas (the brief assumes 60 requests per minute per user). Implementations shall use `spreadsheets.values.batchGet` and `batchUpdate`, and short-lived server-side caching where safe.
- **C-04 Single data-access module.** All sheet names, ranges and column indices shall be encapsulated in `src/lib/sheets.ts`.
- **C-05 Strict TypeScript** (`strict: true`) throughout.

### 2.5 Assumptions and Dependencies

- **A-01** The billing terminal has internet access and is logged into WhatsApp Web or Desktop with the shop’s number.
- **A-02** Customer mobile numbers are 10-digit Indian numbers by default; the prefix 91 is added unless a country code is explicitly entered.
- **A-03** Load is that of one counter: 1 to 3 simultaneous staff terminals.
- **A-04** The spreadsheet is shared with the Service Account email as Editor, and only trusted owners have direct spreadsheet access.
- **A-05** Shop identity (name, address, phone, footer note) is supplied by configuration (Section 8) rather than a seventh worksheet.
- **A-06** All amounts are in Indian Rupees (INR).

## 3. Data Model Specification (Google Sheets Schema)

One Google Spreadsheet contains six worksheets. Row 1 of each sheet holds the exact column headers below, in this order.

### 3.1 Users

| Column | Type | Constraints | Description |
| --- | --- | --- | --- |
| user_id | String | PK, unique | Format USR-001 |
| username | String | Unique, lowercase | Login identifier |
| password_hash | String | Required | bcrypt hash, cost factor >= 10 |
| role | Enum | SUPER_ADMIN or ADMIN | Determines RBAC permissions |
| status | Enum | ACTIVE or DISABLED | Account activation state |

### 3.2 Lens_Catalog

| Column | Type | Constraints | Description |
| --- | --- | --- | --- |
| sku_code | String | PK, unique | For example LNS-ARC-001 |
| variety | String | Required | ARC, Green-Tint, Blue-Cut, Photochromic, High-Index, Polycarbonate, Progressive, or custom |
| spec_index | String | Optional | Refractive index or sub-spec (1.56, 1.60, 1.67, 1.74, Standard) |
| unit_price | Number | >= 0 | Selling price in INR |
| stock_qty | Integer | >= 0 | Available units (pairs or pieces) |
| min_alert | Integer | >= 0 | Low-stock threshold |
| status | Enum | ACTIVE or ARCHIVED | Soft-delete flag |
| updated_at | ISO-8601 | Required | Last modification timestamp |

### 3.3 Frame_Types

| Column | Type | Constraints | Description |
| --- | --- | --- | --- |
| type_id | String | PK, unique | Format FTYPE-001 |
| type_name | String | Unique, required | For example Full-Rim Acetate, Rimless Titanium, Half-Rim Metal, Wayfarer |
| created_by | String | Required | Username of the Super Admin |
| created_at | ISO-8601 | Required | Creation timestamp |

### 3.4 Frame_Inventory

| Column | Type | Constraints | Description |
| --- | --- | --- | --- |
| sku_code | String | PK, unique | For example FRM-ACE-104 |
| type_id | String | FK | References Frame_Types.type_id |
| model_name | String | Required | Brand or model identifier |
| color_size | String | Optional | Finish and sizing, for example Matte Black / 52-18-140 |
| unit_price | Number | >= 0 | Selling price in INR |
| stock_qty | Integer | >= 0 | Available units |
| min_alert | Integer | >= 0 | Low-stock threshold |
| status | Enum | ACTIVE or ARCHIVED | Soft-delete flag |
| updated_at | ISO-8601 | Required | Last modification timestamp |

### 3.5 Invoices

| Column | Type | Constraints | Description |
| --- | --- | --- | --- |
| invoice_no | String | PK, unique | Format INV-YYYYMM-0001 (monthly sequence, IST) |
| date_time | ISO-8601 | Required | Bill generation timestamp |
| customer_name | String | Required | Full name |
| customer_phone | String | Required, 10 digits | Mobile for billing and WhatsApp |
| customer_email | String | Optional | For PDF dispatch |
| items_json | JSON string | Required | Array of {sku_code, name, category, qty, unit_price, line_total} |
| subtotal | Number | >= 0 | Sum of line totals |
| discount | Number | >= 0, <= subtotal | Flat discount in INR |
| grand_total | Number | >= 0 | subtotal - discount (no GST) |
| billed_by | String | Required | Username of operator |
| pdf_url | URL string | Required | Hosted URL of the invoice PDF |

### 3.6 Stock_Logs

| Column | Type | Constraints | Description |
| --- | --- | --- | --- |
| log_id | String | PK | UUID or sequential ID |
| timestamp | ISO-8601 | Required | Event timestamp |
| sku_code | String | Required | Affected lens or frame SKU |
| delta_qty | Integer | Non-zero | Positive for restock, negative for sale |
| reason | Enum | SALE, RESTOCK, ADJUSTMENT | Cause of change |
| reference_id | String | Optional | invoice_no when reason is SALE |
| performed_by | String | Required | Username |

### 3.7 Data Rules

- **DR-01** `sku_code` is globally unique across Lens_Catalog and Frame_Inventory, compared case-insensitively and stored in upper case.
- **DR-02** Archived items remain in the sheet for history, are excluded from billing lookup and low-stock counts, and cannot be sold.
- **DR-03** A Frame_Type referenced by any Frame_Inventory row shall not be deleted; the API returns 409 Conflict. Renaming is allowed.
- **DR-04** Timestamps are stored as ISO-8601 with the +05:30 offset; “today” and “current month” are evaluated in IST.
- **DR-05** Currency values are written with at most two decimals; calculations use integer paise internally.
- **DR-06** Stock_Logs is append-only. No API shall update or delete its rows.

## 4. Functional Requirements

### 4.1 Authentication and Authorization (FR-AUTH)

- **FR-AUTH-01** Users shall authenticate at `/login` with username and password.
- **FR-AUTH-02** On successful verification against Users (status ACTIVE), the server shall issue a signed JWT in an HttpOnly, Secure, SameSite=Lax cookie carrying `user_id`, `username` and `role`. Session lifetime shall be 8 hours with no silent extension beyond that.
- **FR-AUTH-03** Next.js middleware shall protect all dashboard routes and API endpoints, redirecting unauthenticated page requests to `/login` and returning 401 for API calls.
- **FR-AUTH-04** Super Admin-only API routes shall verify `role === 'SUPER_ADMIN'` server-side and return 403 to an ADMIN. UI hiding of controls is a convenience only and never the sole enforcement.
- **FR-AUTH-05** On each protected request the server shall confirm the user is still ACTIVE (cached for at most 60 seconds) so that a disabled account loses access promptly.
- **FR-AUTH-06** Should: after 5 consecutive failed logins for a username, further attempts shall be refused for 15 minutes. Login errors shall not reveal whether the username exists.
- **FR-AUTH-07** `/api/auth/logout` shall clear the session cookie.

### 4.2 User Administration (FR-USER)

Derived from the RBAC table, which grants Super Admin the ability to create and deactivate Admin accounts.

- **FR-USER-01** A Super Admin shall create Admin accounts (username, initial password); the server stores only a bcrypt hash.
- **FR-USER-02** A Super Admin shall set an Admin to DISABLED or ACTIVE and reset an Admin’s password.
- **FR-USER-03** The system shall prevent disabling the last ACTIVE Super Admin.
- **FR-USER-04** Any user shall be able to change their own password.

### 4.3 Lens Inventory Management (FR-LENS)

- **FR-LENS-01** The system shall support these standard varieties out of the box: ARC (Anti-Reflective Coating), Green-Tint, Blue-Cut, Photochromic, High-Index (1.60, 1.67, 1.74), Polycarbonate and Progressive.
- **FR-LENS-02** A Super Admin shall be able to add any custom variety and specification at runtime without code changes, and to edit or archive existing lens SKUs and prices.
- **FR-LENS-03** Every lens `sku_code` shall be verified unique across both Lens_Catalog and Frame_Inventory before saving.
- **FR-LENS-04** Super Admin and Admin shall update `stock_qty` either by adding stock (reason RESTOCK) or by setting a corrected count (reason ADJUSTMENT). Each change appends a Stock_Logs record. Resulting stock below zero shall be rejected.
- **FR-LENS-05** The lens table shall provide live search by `sku_code` or `variety` and filters by variety and stock status: In Stock (`stock_qty > min_alert`), Low Stock (`0 < stock_qty <= min_alert`), Out of Stock (`stock_qty = 0`).

### 4.4 Frame Inventory Management (FR-FRAME)

- **FR-FRAME-01** Only a Super Admin shall create, rename or remove Frame_Types and register or edit frame SKUs and unit prices in Frame_Inventory.
- **FR-FRAME-02** For an Admin session, controls for creating frame types, adding frame SKUs and editing prices shall be hidden in the UI and rejected at the API with 403.
- **FR-FRAME-03** An Admin shall search frames by `sku_code`, `type_name` or `model_name` and update `stock_qty` inline; each change is recorded in Stock_Logs.
- **FR-FRAME-04** Frame SKUs shall be archivable by a Super Admin; archived frames are hidden from billing and low-stock views.

### 4.5 Dynamic Analytics Dashboard (FR-DASH)

- **FR-DASH-01** The dashboard shall aggregate live data from Lens_Catalog, Frame_Inventory and Invoices and display five KPI cards:
  - Total Lens Units Remaining
  - Total Frame Units Remaining
  - Today’s Sales Revenue (INR)
  - Current Month Sales Revenue (INR)
  - Low-Stock Items Count (ACTIVE items with `stock_qty <= min_alert`)
- **FR-DASH-02** The dashboard shall render two Recharts visualisations: (a) a bar chart of remaining stock grouped by lens variety and by frame type; (b) an area or bar chart of daily revenue for the trailing 30 days, with days of zero sales shown as zero.
- **FR-DASH-03** A Low-Stock Action Table shall list every SKU at or below `min_alert` and let an authorised user enter a restock quantity inline (reason RESTOCK).
- **FR-DASH-04** Revenue figures are the sum of `Invoices.grand_total` by IST date.

### 4.6 Non-GST Billing and SKU Auto-Fetch (FR-BILL)

- **FR-BILL-01** The billing screen shall capture Customer Name (required), Mobile Number (required, exactly 10 digits, first digit 6 to 9 unless a country code is entered) and Email (optional, validated if present).
- **FR-BILL-02** Entering or scanning a `sku_code` in the lookup field and pressing Enter shall query the unified catalog (Lens_Catalog and Frame_Inventory, ACTIVE only) and populate Item Category, Item Description (`variety + spec_index`, or `type_name + model_name`), Unit Price and Available Stock. Adding the same SKU again increments the existing line.
- **FR-BILL-03** The system shall block any quantity above available stock and show an inline error for insufficient stock or an unknown or archived SKU. Quantities shall be positive integers.
- **FR-BILL-04** The calculator shall compute in real time Line Total = Qty x Unit Price, Subtotal = sum of Line Totals, and Grand Total = Subtotal - Discount. Discount is a flat INR amount that shall not exceed the subtotal. No GST or tax field shall appear on screen or in output.
- **FR-BILL-05** Generate Bill shall execute a server-side routine, specified in Section 7, that re-verifies stock, assigns the next `invoice_no`, generates and uploads the PDF, records the invoice, deducts stock and logs SALE movements, with no partial result on failure.
- **FR-BILL-06** Unit price shall be taken from the server-side catalog at finalisation, not from the client payload, to prevent price tampering. If a price changed since the item was added, the operator shall be shown the change and must confirm.
- **FR-BILL-07** After finalisation the screen shall show the invoice number and the dispatch actions (FR-DISP-03 to 05) and offer New Bill, which clears the form.

### 4.7 PDF Generation, Printing, Email and WhatsApp (FR-DISP)

- **FR-DISP-01 (Format).** The PDF shall suit A4 and A5 printing and contain: Shop Name, Address, Contact Number, Invoice Number, Date and Time, Customer Name and Mobile, an itemised table (SKU, Description, Qty, Rate, Amount), Subtotal, Discount, Grand Total in INR, and a footer note. It shall contain no GST numbers or tax breakdown. The embedded font shall include the rupee glyph.
- **FR-DISP-02 (Hosted link).** Each finalised PDF shall be uploaded to Vercel Blob with a random token suffix, for example `https://<store>.public.blob.vercel-storage.com/invoices/INV-202612-0042-<token>.pdf`, and the URL stored in `Invoices.pdf_url`.
- **FR-DISP-03 (Print and download).** Print Bill shall open the browser print dialog for the invoice; Download PDF shall download the stored file.
- **FR-DISP-04 (WhatsApp, Option A).** Send via WhatsApp shall sanitise the number (strip spaces, dashes and a leading +; prepend 91 when exactly 10 digits) and open a new tab to `https://wa.me/91<customer_phone>?text=<URL_ENCODED_MESSAGE>`. The message shall be plain text without emojis and contain: greeting with customer name, shop name and invoice number, Grand Total in INR, and the `pdf_url`. Example before encoding:

  ```text
  Dear <Customer Name>,
  Thank you for shopping at <Shop Name>.
  Invoice: INV-202612-0042
  Amount: INR 4,500.00
  Download your invoice: <pdf_url>
  ```

  The operator reviews and presses Send in their own WhatsApp session. The system does not send automatically.
- **FR-DISP-05 (Email).** If `customer_email` exists, Send via Email shall call `/api/invoices/email`, which sends the PDF as an attachment with the hosted link in the body through Resend or SMTP. The UI shall show success or a retryable failure state.
- **FR-DISP-06** Dispatch actions shall also be available from invoice history so past bills can be re-sent without regeneration.

### 4.8 Invoice History (FR-HIST)

- **FR-HIST-01** Both roles shall view a paginated invoice list (`invoice_no`, `date`, `customer`, `total`, `billed_by`) with search by invoice number, customer name or phone, and a date-range filter.
- **FR-HIST-02** Opening an invoice shall show its line items and provide Print, Download, WhatsApp and Email actions.
- **FR-HIST-03** Invoices are immutable. Editing or deleting invoices is out of scope for v1.0.0.

## 5. External Interface Requirements

### 5.1 User Interface and Visual Design

**Layout.** Fixed left sidebar (240px on desktop, collapsible drawer on tablet) and a top status bar showing the current user, role and a New Bill shortcut. Main screens: Login, Dashboard, Lenses, Frames, Frame Types, New Bill, Invoice History, Users (Super Admin only).

**Colour palette.**

| Role | Value |
| --- | --- |
| Application canvas | #F8F9FA |
| Card / table surface | #FFFFFF |
| Structural borders | #E2E8F0, 1px solid, no heavy shadows |
| Primary action / text | #0F172A |
| Active navigation / secondary accent | #0F766E |
| In Stock | #15803D |
| Low Stock | #B45309 |
| Out of Stock / error | #B91C1C |

**Typography.** Inter or IBM Plex Sans for UI text and headings. JetBrains Mono with `font-variant-numeric: tabular-nums` for SKUs, quantities, phone numbers, invoice IDs and currency. Numeric columns are right-aligned.

**Iconography.** Monochrome lucide-react icons at 1.5px stroke. No emojis anywhere in code, UI labels, PDFs or WhatsApp templates.

**Status never by colour alone.** Stock states shall also carry a text label.

**Keyboard.** The billing screen shall be fully operable by keyboard and by a USB barcode scanner that types the SKU followed by Enter. Focus returns to the SKU field after each line is added.

Light mode only.

### 5.2 API Interface Summary

All endpoints return JSON, validate input with Zod, and use standard codes: 400 validation, 401 unauthenticated, 403 forbidden, 404 not found, 409 conflict, 429 throttled, 500 server error.

| Endpoint | Method | Access | Function |
| --- | --- | --- | --- |
| /api/auth/login | POST | Public | Verify credentials, set JWT cookie |
| /api/auth/logout | POST | Authenticated | Clear session cookie |
| /api/dashboard | GET | Authenticated | Aggregated KPIs, chart series, low-stock items |
| /api/lenses | GET / POST | Auth / Super Admin | List lenses / create lens variety or SKU |
| /api/lenses/[sku] | PATCH | Super Admin | Edit or archive lens (added, FR-LENS-02) |
| /api/lenses/[sku]/stock | PATCH | Authenticated | Update lens quantity and log change |
| /api/frame-types | GET / POST | Auth / Super Admin | List / create frame type |
| /api/frame-types/[id] | PATCH / DELETE | Super Admin | Rename / delete frame type (added) |
| /api/frames | GET / POST | Auth / Super Admin | List frames / create frame SKU |
| /api/frames/[sku] | PATCH | Super Admin | Edit price, details or archive (added) |
| /api/frames/[sku]/stock | PATCH | Authenticated | Update frame quantity and log change |
| /api/catalog/lookup | GET | Authenticated | SKU lookup (`?sku=`) across lenses and frames |
| /api/invoices | GET / POST | Authenticated | List past bills / finalise bill, deduct stock, host PDF |
| /api/invoices/email | POST | Authenticated | Send invoice PDF to customer email |
| /api/users | GET / POST / PATCH | Super Admin | Manage Admin accounts (added, FR-USER) |

### 5.3 Third-Party Interfaces

- Google Sheets API v4: Service Account authentication; scope `https://www.googleapis.com/auth/spreadsheets`.
- Vercel Blob: server-side upload with `BLOB_READ_WRITE_TOKEN`; access public with random suffix.
- Resend or SMTP: outbound email with PDF attachment.
- WhatsApp: link-based only; no API credentials stored.

## 6. Non-Functional Requirements

### 6.1 Performance

- **NFR-PERF-01** SKU lookup on the billing screen shall respond within 300 ms by preloading ACTIVE catalog items into client memory when the billing page loads, with server-side re-validation on submit.
- **NFR-PERF-02** Dashboard initial data load shall complete within 2.0 s using a single `batchGet`.
- **NFR-PERF-03** PDF generation and upload shall complete within 3.0 s per invoice.
- **NFR-PERF-04** Server-side caching shall not exceed 30 seconds for dashboard data and shall never be used for the billing stock check.

### 6.2 Security

- **NFR-SEC-01** All traffic over HTTPS (Vercel TLS); cookies flagged Secure.
- **NFR-SEC-02** Passwords hashed with bcryptjs (cost >= 10); hashes never returned by any API.
- **NFR-SEC-03** All payloads validated with Zod to prevent malformed writes, negative stock and formula injection. Text written to Sheets shall have leading `=`, `+`, `-` and `@` neutralised.
- **NFR-SEC-04** Hosted PDF URLs shall contain a cryptographically random token so invoices cannot be enumerated. The URL is a bearer link: anyone holding it can read the invoice. This risk is accepted and noted in Section 10.2.
- **NFR-SEC-05** Secrets exist only in Vercel Environment Variables (C-02). Logs shall not contain passwords, tokens or private keys.
- **NFR-SEC-06** The spreadsheet shall not be publicly shared; only the Service Account and named owners have access.
- **NFR-SEC-07** Cookie-authenticated state-changing routes shall verify the Origin header (CSRF defence in depth on top of SameSite=Lax).

### 6.3 Reliability and Data Integrity

- **NFR-REL-01** If any step of bill creation fails, the API shall return an error, roll back completed steps (Section 7), and leave no orphan invoice row or uncorrected stock deduction.
- **NFR-REL-02** Currency arithmetic shall use integer paise or round to 2 decimals at each step.
- **NFR-REL-03** Google Sheets revision history is the point-in-time backup layer. A scheduled monthly export of the spreadsheet is recommended.
- **NFR-REL-04** Calls hitting Google quota errors (HTTP 429) shall retry with exponential backoff up to 3 times, then return a clear temporary-unavailable message.

### 6.4 Usability

- **NFR-USE-01** A trained operator shall complete a two-item bill in under 60 seconds.
- **NFR-USE-02** Errors shall be shown inline, next to the offending field, in plain language.

### 6.5 Maintainability and Quality

- **NFR-MNT-01** Strict TypeScript (C-05) and all sheet mappings in `src/lib/sheets.ts` (C-04).
- **NFR-MNT-02** Business logic (totals, SKU uniqueness, stock rules, phone sanitising, invoice numbering) shall be in pure, unit-tested functions. Target 80% coverage of that layer.
- **NFR-MNT-03** ESLint and Prettier checks, plus a CI pipeline running type-check, lint and tests before deployment.

### 6.6 Compatibility and Localisation

- **NFR-COM-01** Supported browsers: the latest two major versions of Chrome, Edge, Firefox and Safari.
- **NFR-COM-02** Dates display in IST as DD-MMM-YYYY HH:mm; currency as INR with Indian digit grouping (for example 1,25,000.00).

## 7. Billing Transaction Design

Google Sheets has no multi-sheet transactions, so FR-BILL-05 is implemented as an ordered routine with compensation. A single `values.batchUpdate` call is atomic for the ranges it contains and shall be used for the stock deduction.

| Step | Action | On failure |
| --- | --- | --- |
| 1 | Validate payload (Zod); read Lens_Catalog, Frame_Inventory and Invoices in one `batchGet`. | Return 400 or 500; nothing written. |
| 2 | Re-verify each SKU is ACTIVE with `stock_qty >= requested qty`; load server-side prices (FR-BILL-06). | Return 409 listing the failing SKUs; nothing written. |
| 3 | Compute totals; derive next `invoice_no` as (highest sequence for current IST month) + 1. | Return 500; nothing written. |
| 4 | Generate the PDF in memory and upload to Vercel Blob; obtain `pdf_url`. | Return 502; nothing written. |
| 5 | Deduct stock using one atomic `batchUpdate` for all affected rows (and set `updated_at`). | Delete uploaded blob; return 500. |
| 6 | Append the Invoices row; confirm `invoice_no` is still unique. If a duplicate is detected, assign the next number and retry up to 3 times. | Restore stock by reverse `batchUpdate`; delete blob; return 500. |
| 7 | Append SALE rows to Stock_Logs (one per line, `reference_id = invoice_no`). | Retry; if still failing, the invoice stands and the failure is recorded in server logs with the log payload for manual reconciliation. |
| 8 | Return `invoice_no`, `pdf_url` and totals to the client. | |

**Notes:**

- Because the stock deduction in step 5 can race with another terminal, step 5 shall re-read the affected stock cells immediately before writing and abort with 409 if they changed. The residual window is accepted for 1 to 3 terminals (risk R-01).
- The generated PDF content is identical for print, download, email and WhatsApp, because every path uses the stored file.

## 8. Configuration and Deployment

| Variable | Purpose |
| --- | --- |
| SESSION_SECRET | Signs JWT session cookies (32+ random bytes) |
| GOOGLE_SERVICE_ACCOUNT_EMAIL | Service Account identity |
| GOOGLE_PRIVATE_KEY | Service Account private key (newlines escaped) |
| GOOGLE_SHEET_ID | Spreadsheet identifier |
| BLOB_READ_WRITE_TOKEN | Vercel Blob access |
| RESEND_API_KEY or SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS | Email transport |
| EMAIL_FROM | Sender address |
| SHOP_NAME, SHOP_ADDRESS, SHOP_PHONE, INVOICE_FOOTER_NOTE | Invoice branding text |
| DEFAULT_COUNTRY_CODE | Defaults to 91 |
| TZ / APP_TIMEZONE | Asia/Kolkata for all date logic |

### Deployment requirements

- **DEP-01** Separate Vercel environments (Preview and Production), each with its own spreadsheet and Blob store. Preview never touches production data.
- **DEP-02** A setup script or documented procedure shall create the six worksheets with exact headers, apply data validation for enum columns, protect header rows, and seed the first Super Admin and the standard lens varieties.
- **DEP-03** Serverless function timeout for `/api/invoices` shall be configured to at least 15 seconds.

## 9. Acceptance Criteria

| ID | Criterion | Traces to |
| --- | --- | --- |
| AC-01 Lens extensibility | A Super Admin creates a custom variety (for example Anti-Fatigue 1.60) with SKU LNS-AF-160. It immediately appears in the lens table, dashboard metrics and billing SKU lookup. | FR-LENS-02, FR-DASH-01, FR-BILL-02 |
| AC-02 Frame role isolation | As ADMIN, incrementing or decrementing stock on an existing frame SKU succeeds; the UI offers no way to add a Frame_Type; a direct POST to /api/frame-types returns 403. | FR-FRAME-01 to 03, FR-AUTH-04 |
| AC-03 End-to-end billing | With customer name and a 10-digit mobile, one lens SKU (qty 1) and one frame SKU (qty 1) are billed. Each item’s `stock_qty` falls by 1 in Sheets, two SALE rows appear in Stock_Logs, Today’s Sales increases by the grand total, and no GST appears anywhere. | FR-BILL-01 to 05, FR-DASH-01 |
| AC-04 WhatsApp and PDF | Send via WhatsApp opens WhatsApp Web or Desktop on the customer’s exact number with an emoji-free message containing invoice number, total and a working https link that downloads the generated PDF. | FR-DISP-02, FR-DISP-04 |
| AC-05 Visual audit | Every page shows no emojis, tabular numeric alignment in tables, monochrome icons and the specified light-mode ERP layout. | Section 5.1, C-01 |
| AC-06 Oversell protection | Requesting more units than stock is blocked inline; if stock drops between adding the item and finalising, the bill is refused with 409 and nothing is written. | FR-BILL-03, Section 7 |
| AC-07 Failure rollback | Simulating a failure after the PDF upload leaves no Invoices row, unchanged stock and no orphan blob. | NFR-REL-01, Section 7 |
| AC-08 Email dispatch | With an email address present, Send via Email delivers the PDF attachment and hosted link. | FR-DISP-05 |
| AC-09 Injection safety | A customer name beginning with `=` is stored as inert text and negative quantities are rejected by the API. | NFR-SEC-03 |
| AC-10 Account control | A disabled Admin loses access within 60 seconds; the last Super Admin cannot be disabled. | FR-AUTH-05, FR-USER-03 |

## 10. Appendices

### 10.1 Requirement Coverage Summary

| Module | Requirements | Primary data |
| --- | --- | --- |
| Authentication | FR-AUTH-01 to 07 | Users |
| User administration | FR-USER-01 to 04 | Users |
| Lens inventory | FR-LENS-01 to 05 | Lens_Catalog, Stock_Logs |
| Frame inventory | FR-FRAME-01 to 04 | Frame_Types, Frame_Inventory, Stock_Logs |
| Dashboard | FR-DASH-01 to 04 | All sheets (read) |
| Billing | FR-BILL-01 to 07 | Invoices, catalogs, Stock_Logs |
| Dispatch | FR-DISP-01 to 06 | Invoices, Vercel Blob |
| Invoice history | FR-HIST-01 to 03 | Invoices |

### 10.2 Risks

| ID | Risk | Mitigation |
| --- | --- | --- |
| R-01 | Race condition between terminals, since Sheets lacks transactions. | Pre-write re-read, atomic `batchUpdate`, 409 on mismatch; load limited to 3 terminals. Move to a transactional database if the shop grows. |
| R-02 | Google Sheets quota limits cause throttling. | Batched reads, short caching, client-side catalog preload, backoff on 429. |
| R-03 | Public invoice links could be forwarded by customers. | Random tokens, invoices contain no tax or payment data; optional future expiry or signed URLs. |
| R-04 | Direct edits in the spreadsheet bypass validation. | Restrict sheet access, protect header rows and enum validation, rely on Stock_Logs for audit. |
| R-05 | Sheets performance degrades with years of invoices. | Archive previous financial years to a separate spreadsheet annually; dashboard reads only the required date range. |
| R-06 | wa.me requires operator action and a logged-in WhatsApp session. | Accepted by design (Option A); fall back to Download and Email. |

### 10.3 Additions and Clarifications to the Source Brief

This baseline preserves all items in the brief and makes these explicit changes for implementability:

- Added FR-USER and `/api/users`, since the RBAC matrix grants account management without defining it.
- Added edit and archive endpoints for lenses, frames and frame types, implied by FR-LENS-02 and FR-FRAME-01.
- Defined Frame_Type deletion rules (DR-03), stock status thresholds, and RESTOCK versus ADJUSTMENT semantics.
- Reordered the billing routine (Section 7) so the atomic stock deduction precedes the invoice append, with compensating rollback, because Google Sheets cannot execute multi-sheet transactions.
- Added server-side price authority (FR-BILL-06), discount cap, and IST date handling.
- Added rupee glyph font requirement for the PDF, login throttling, CSRF origin check and session lifetime.
- Documented shop identity as configuration rather than a seventh worksheet (A-05).
- Implemented "middleware" in FR-AUTH-03 as `proxy.ts` (Next.js 16 convention).
- Removed email dispatch (`FR-DISP-05`, `AC-08`, `/api/invoices/email`, and SMTP environment variables) from v1.0.0 at the owner's request; `Invoices.customer_email` column remains in the schema (written empty) for worksheet compatibility.
- Implemented PDF generation and Blob storage behind an injectable `PdfPublisher` interface (`src/lib/pdf-publisher.ts`) using `pdf-lib` + `@pdf-lib/fontkit` with bundled OFL Noto Sans TTF fonts (`₹` glyph) and `@vercel/blob@3`; test placeholder publisher is rejected with HTTP 503 when `APP_ENV=production`.
- Added HTTP security headers (`CSP`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`) in `next.config.ts` and `APP_ENV` / `--confirm-production` guards in `scripts/setup-sheets.ts`.

### 10.4 Open Issues for Stakeholder Confirmation

- Shop name, address, contact number and footer wording for the invoice.
- Whether the discount may also be entered as a percentage (currently flat INR only).
- Preferred invoice paper size default (A4 or A5) and whether a thermal receipt layout is needed.
- Whether returns or invoice cancellation are needed in a later release.
- Retention period for hosted PDFs in Vercel Blob.
