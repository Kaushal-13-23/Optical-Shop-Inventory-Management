import { z } from 'zod';

/**
 * Server-only environment variable loader (C-02, NFR-SEC-05, SRS Section 8).
 * Never import this file from a Client Component.
 */

const baseSheetsSchema = z.object({
  GOOGLE_SERVICE_ACCOUNT_EMAIL: z.string().email(),
  GOOGLE_PRIVATE_KEY: z.string().min(1),
  GOOGLE_SHEET_ID: z.string().min(1),
});

const appEnvSchema = z.enum(['development', 'production']).default('development');

const serverEnvSchema = baseSheetsSchema.extend({
  APP_ENV: appEnvSchema,
  APP_TIMEZONE: z.string().default('Asia/Kolkata'),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  BLOB_READ_WRITE_TOKEN: z.string().min(1),
  SHOP_NAME: z.string().min(1),
  SHOP_ADDRESS: z.string().min(1),
  SHOP_PHONE: z.string().min(1),
  INVOICE_FOOTER_NOTE: z.string().default(''),
  INVOICE_PAPER_SIZE: z.enum(['A4', 'A5']).default('A4'),
  DEFAULT_COUNTRY_CODE: z
    .string()
    .regex(/^\d{1,4}$/)
    .default('91'),
});

export type AppEnv = z.infer<typeof appEnvSchema>;
export type SheetsEnv = z.infer<typeof baseSheetsSchema>;
export type ServerEnv = z.infer<typeof serverEnvSchema>;

export interface EnvVarDescriptor {
  name: keyof ServerEnv;
  required: boolean;
  defaultValue?: string;
}

/**
 * Single source of truth for Vercel runtime environment variables,
 * derived directly from serverEnvSchema (C-02, SRS Section 8).
 */
export const SERVER_ENV_MANIFEST: readonly EnvVarDescriptor[] = [
  { name: 'GOOGLE_SERVICE_ACCOUNT_EMAIL', required: true },
  { name: 'GOOGLE_PRIVATE_KEY', required: true },
  { name: 'GOOGLE_SHEET_ID', required: true },
  { name: 'SESSION_SECRET', required: true },
  { name: 'BLOB_READ_WRITE_TOKEN', required: true },
  { name: 'SHOP_NAME', required: true },
  { name: 'SHOP_ADDRESS', required: true },
  { name: 'SHOP_PHONE', required: true },
  { name: 'APP_ENV', required: false, defaultValue: 'development' },
  { name: 'APP_TIMEZONE', required: false, defaultValue: 'Asia/Kolkata' },
  { name: 'INVOICE_FOOTER_NOTE', required: false, defaultValue: '' },
  { name: 'INVOICE_PAPER_SIZE', required: false, defaultValue: 'A4' },
  { name: 'DEFAULT_COUNTRY_CODE', required: false, defaultValue: '91' },
];

/** Setup-only variables that MUST NOT be added to Vercel runtime environments. */
export const FORBIDDEN_VERCEL_RUNTIME_VARS = [
  'SEED_SUPER_ADMIN_USERNAME',
  'SEED_SUPER_ADMIN_PASSWORD',
  'SEED_ADMIN_USERNAME',
  'SEED_ADMIN_PASSWORD',
] as const;

/**
 * Loads APP_ENV (development or production, defaults to development).
 */
export function getAppEnv(): AppEnv {
  assertServerContext();
  const parsed = appEnvSchema.safeParse(process.env.APP_ENV);
  if (!parsed.success) {
    throw new Error('APP_ENV must be either "development" or "production"');
  }
  return parsed.data;
}

function assertServerContext(): void {
  if (typeof window !== 'undefined') {
    throw new Error('src/lib/env.ts must only be imported on the server');
  }
}

/**
 * Normalises escaped newlines (`\n`) from Vercel / .env strings into actual newlines.
 */
export function normalizePrivateKey(raw: string): string {
  return raw.replace(/\\n/g, '\n');
}

/**
 * Loads only Google Sheets credentials. Useful for scripts and lightweight checks
 * where SMTP/Blob/Session env vars are not required.
 */
export function getSheetsEnv(): SheetsEnv {
  assertServerContext();
  const parsed = baseSheetsSchema.safeParse(process.env);
  if (!parsed.success) {
    const missing = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid or missing Google Sheets environment variables: ${missing}`);
  }
  return {
    ...parsed.data,
    GOOGLE_PRIVATE_KEY: normalizePrivateKey(parsed.data.GOOGLE_PRIVATE_KEY),
  };
}

let cachedEnv: ServerEnv | null = null;

/**
 * Loads and validates all runtime server environment variables.
 */
export function getServerEnv(): ServerEnv {
  assertServerContext();
  if (cachedEnv) {
    return cachedEnv;
  }
  const parsed = serverEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const missing = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid or missing server environment variables: ${missing}`);
  }
  cachedEnv = {
    ...parsed.data,
    GOOGLE_PRIVATE_KEY: normalizePrivateKey(parsed.data.GOOGLE_PRIVATE_KEY),
  };
  return cachedEnv;
}

/**
 * Loads session secret without requiring unrelated third-party vars (e.g. middleware/auth).
 */
export function getSessionSecret(): string {
  assertServerContext();
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('SESSION_SECRET must be configured and at least 32 characters long');
  }
  return secret;
}

/**
 * Loads shop branding and invoice defaults for PDF / WhatsApp templates (A-05).
 */
export function getShopConfig(): {
  shopName: string;
  shopAddress: string;
  shopPhone: string;
  footerNote: string;
  paperSize: 'A4' | 'A5';
  defaultCountryCode: string;
} {
  assertServerContext();
  const schema = z.object({
    SHOP_NAME: z.string().min(1),
    SHOP_ADDRESS: z.string().min(1),
    SHOP_PHONE: z.string().min(1),
    INVOICE_FOOTER_NOTE: z.string().default(''),
    INVOICE_PAPER_SIZE: z.enum(['A4', 'A5']).default('A4'),
    DEFAULT_COUNTRY_CODE: z
      .string()
      .regex(/^\d{1,4}$/)
      .default('91'),
  });
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const missing = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid or missing shop configuration variables: ${missing}`);
  }
  return {
    shopName: parsed.data.SHOP_NAME,
    shopAddress: parsed.data.SHOP_ADDRESS,
    shopPhone: parsed.data.SHOP_PHONE,
    footerNote: parsed.data.INVOICE_FOOTER_NOTE,
    paperSize: parsed.data.INVOICE_PAPER_SIZE,
    defaultCountryCode: parsed.data.DEFAULT_COUNTRY_CODE,
  };
}
