# Shop Operations Guide

Practical daily handbook for store staff (`ADMIN`) and the shop owner (`SUPER_ADMIN`) using the Optical Shop Inventory Management & Non-GST POS Billing System (v1.1.0).

## 1. Daily Counter Routine

1. **Open the terminal:** Sign in at `/login` using your assigned username and password. Keep the browser logged in to WhatsApp Web or WhatsApp Desktop with the shop's phone number (required for `wa.me` invoice dispatch).
2. **Check Dashboard (`/`):** Review the 5 KPI cards and the **Low-Stock Action Table**. Restock any critical lenses or frames before opening rush.
3. **Verify Barcode Scanner (if used):** Click `/billing` and scan a test SKU into the focused SKU field to confirm it submits `SKU + Enter`.

## 2. Adding and Updating Stock

- **Quick restock from Dashboard (`/`):** Enter a positive whole number in the **Quick Restock** box next to any low-stock SKU and click **Restock**. This adds to current stock and logs `RESTOCK` in `Stock_Logs`.
- **Lens Inventory (`/lenses`) & Frame Inventory (`/frames`):**
  - Use **Add** (`RESTOCK`) when new deliveries arrive.
  - Use **Set** (`ADJUSTMENT`) only after a physical shelf count to correct discrepancies. Entering the exact current count does nothing and leaves `Stock_Logs` clean.
  - Both `ADMIN` and `SUPER_ADMIN` can update stock quantities.
- **New SKUs, Custom Lens Varieties, Frame Types & Price Changes (`SUPER_ADMIN` only):**
  - Create frame categories on `/frame-types` before adding frame SKUs on `/frames`.
  - On `/lenses`, type any new variety name directly into the **Variety** field to add custom lenses at runtime.
  - Archive discontinued items instead of deleting them (preserves invoice history and blocks future sales).
  - A frame type linked to any frame (even an archived frame) cannot be deleted.

## 3. Billing a Customer (`/billing`)

1. Enter **Customer Name** (required) and **10-digit Mobile Number** (starts with `6`–`9`, or include country code with `+`).
2. Scan or type each SKU and press **Enter**. Scanning the same SKU again increments its quantity. Focus automatically returns to the SKU input after each item.
3. Adjust quantities or enter a **Flat Discount (INR)** if approved (cannot exceed subtotal). This is a **non-GST** bill; no tax lines are added.
4. Click **Generate Bill**, review the confirmation summary, and click **Confirm & Finalise**.
5. If a banner says catalog prices changed while billing, review the updated totals and click **Generate Bill** again to confirm.
6. After completion, use:
   - **Print Bill** to open the hosted PDF and print (Ctrl+P if the browser viewer doesn't trigger print automatically).
   - **Download PDF** to save a local copy.
   - **Send via WhatsApp** to open the customer's exact WhatsApp chat with a pre-filled plain-text message and PDF download link. **Always review and press Send manually.**
7. Click **New Bill** to clear the form for the next customer.

## 4. Re-Sending Past Invoices (`/invoices`)

1. Open `/invoices` and search by invoice number (`INV-YYYYMM-0001`), customer name, or mobile number, or filter by IST date range.
2. Click **Details** on the invoice row to open the drawer with full line items.
3. Click **Print Bill**, **Download PDF**, or **Send via WhatsApp**. Invoices are immutable and cannot be edited or deleted.
4. Older test bills displaying `Placeholder document, not available` were created before real PDF hosting was enabled and cannot be dispatched.

## 5. Managing Staff Users (`SUPER_ADMIN` only)

1. Open `/users` to view staff accounts (passwords are never visible).
2. Click **Add Admin Account** to create a new staff login (username: 3–32 lowercase letters, digits, `.`, `_`, `-`; password: min 10 characters).
3. Use **Reset Password** if staff forget credentials, or **Disable** immediately when staff leave (access is revoked within 60 seconds).
4. The system prevents disabling the last active `SUPER_ADMIN` account.
5. Any user can change their own password at any time via the **Password** button in the top bar.

## 6. Handling Outages & Incidents

- **Google Sheets temporarily unavailable or throttled (HTTP 429 / 503):** Wait 10–30 seconds and retry. The app retries quota errors automatically up to 3 times. During an extended Google outage, record counter sales temporarily on a numbered paper cash memo and enter them once service returns.
- **Stock mismatch or oversell error (`409 Conflict`):** Another terminal may have just sold the last unit. Refresh `/billing` or `/lenses` / `/frames` and verify physical shelf stock before retrying.
- **WhatsApp Web / Desktop unavailable:** Use **Download PDF** or **Print Bill** so the customer leaves with a copy immediately, then re-send via **Send via WhatsApp** from `/invoices` once WhatsApp is back online.
- **Reconciliation notice after a bill (`Stock_Logs` warning):** Keep the invoice number and contact the technical owner to verify `Stock_Logs` using the non-PII `STOCK_LOG_RECONCILIATION_REQUIRED` entry in Vercel server logs.
- **Never edit `Invoices` or `Stock_Logs` manually in Google Sheets.** Use the app for all daily operations.

## 7. Production Environment Variable Checklist (Owner Reference, Names Only)

Derived from `SERVER_ENV_MANIFEST` in `src/lib/env.ts`. Never paste values into chat or commit them to Git.

**Required (no default):**
- `GOOGLE_SERVICE_ACCOUNT_EMAIL`
- `GOOGLE_PRIVATE_KEY`
- `GOOGLE_SHEET_ID`
- `SESSION_SECRET`
- `BLOB_READ_WRITE_TOKEN`
- `SHOP_NAME`
- `SHOP_ADDRESS`
- `SHOP_PHONE`

**Optional (with defaults):**
- `APP_ENV` (default `development`; set to `production` on Vercel Production)
- `APP_TIMEZONE` (default `Asia/Kolkata`)
- `INVOICE_FOOTER_NOTE` (default `""`)
- `INVOICE_PAPER_SIZE` (default `A4`, or `A5`)
- `DEFAULT_COUNTRY_CODE` (default `91`)

**Must NOT be added to Vercel runtime environments:**
- `SEED_SUPER_ADMIN_USERNAME`
- `SEED_SUPER_ADMIN_PASSWORD`
- `SEED_ADMIN_USERNAME`
- `SEED_ADMIN_PASSWORD`

After deployment, run the read-only smoke test: `npm run smoke -- --url https://<your-deployed-site>`.
