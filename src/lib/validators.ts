import { z } from 'zod';

/**
 * Shared Zod validation schemas for Auth & User Administration (FR-AUTH, FR-USER, NFR-SEC-03).
 */

export const USERNAME_PATTERN = /^[a-z0-9._-]{3,32}$/;
export const MIN_PASSWORD_LENGTH = 10;

export const usernameSchema = z
  .string()
  .trim()
  .transform((v) => v.toLowerCase())
  .pipe(
    z
      .string()
      .regex(
        USERNAME_PATTERN,
        'Username must be 3 to 32 characters (lowercase letters, digits, dot, underscore, hyphen)',
      ),
  );

export const passwordSchema = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Password must be at least ${MIN_PASSWORD_LENGTH} characters`)
  .max(128, 'Password must be at most 128 characters');

export const loginSchema = z.object({
  username: z.string().trim().min(1, 'Username is required').max(64),
  password: z.string().min(1, 'Password is required').max(128),
});

export const changePasswordSchema = z
  .object({
    current_password: z.string().min(1, 'Current password is required').max(128),
    new_password: passwordSchema,
  })
  .refine((data) => data.current_password !== data.new_password, {
    message: 'New password must be different from the current password',
    path: ['new_password'],
  });

export const createUserSchema = z.object({
  username: usernameSchema,
  password: passwordSchema,
});

export const updateUserSchema = z
  .object({
    user_id: z.string().trim().min(1, 'user_id is required'),
    status: z.enum(['ACTIVE', 'DISABLED']).optional(),
    new_password: passwordSchema.optional(),
  })
  .refine((data) => data.status !== undefined || data.new_password !== undefined, {
    message: 'Provide status or new_password to update',
  });

export type LoginInput = z.infer<typeof loginSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

// ---------------------------------------------------------------------------
// Phase 2: Lens & Frame Inventory Schemas (FR-LENS, FR-FRAME, DR-01 to 03)
// ---------------------------------------------------------------------------

export const SKU_PATTERN = /^[A-Z0-9][A-Z0-9_-]{1,39}$/;

export const skuSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(
    z
      .string()
      .regex(
        SKU_PATTERN,
        'SKU must be 2 to 40 characters (letters, digits, hyphen, or underscore)',
      ),
  );

const nonNegativePriceSchema = z
  .number()
  .finite('Price must be a valid number')
  .min(0, 'Price cannot be negative')
  .max(10_000_000, 'Price exceeds maximum allowed value');

const nonNegativeIntSchema = z
  .number()
  .int('Must be a whole number')
  .min(0, 'Value cannot be negative')
  .max(1_000_000, 'Value exceeds maximum allowed value');

export const createLensSchema = z.object({
  sku_code: skuSchema,
  variety: z.string().trim().min(1, 'Variety is required').max(80),
  spec_index: z.string().trim().max(40).default(''),
  unit_price: nonNegativePriceSchema,
  stock_qty: nonNegativeIntSchema.default(0),
  min_alert: nonNegativeIntSchema.default(0),
});

export const updateLensSchema = z
  .object({
    variety: z.string().trim().min(1, 'Variety is required').max(80).optional(),
    spec_index: z.string().trim().max(40).optional(),
    unit_price: nonNegativePriceSchema.optional(),
    min_alert: nonNegativeIntSchema.optional(),
    status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
  })
  .refine(
    (d) =>
      d.variety !== undefined ||
      d.spec_index !== undefined ||
      d.unit_price !== undefined ||
      d.min_alert !== undefined ||
      d.status !== undefined,
    { message: 'Provide at least one field to update' },
  );

export const createFrameTypeSchema = z.object({
  type_name: z.string().trim().min(1, 'Frame type name is required').max(80),
});

export const updateFrameTypeSchema = z.object({
  type_name: z.string().trim().min(1, 'Frame type name is required').max(80),
});

export const createFrameSchema = z.object({
  sku_code: skuSchema,
  type_id: z.string().trim().min(1, 'Frame type is required'),
  model_name: z.string().trim().min(1, 'Model name is required').max(120),
  color_size: z.string().trim().max(80).default(''),
  unit_price: nonNegativePriceSchema,
  stock_qty: nonNegativeIntSchema.default(0),
  min_alert: nonNegativeIntSchema.default(0),
});

export const updateFrameSchema = z
  .object({
    type_id: z.string().trim().min(1, 'Frame type is required').optional(),
    model_name: z.string().trim().min(1, 'Model name is required').max(120).optional(),
    color_size: z.string().trim().max(80).optional(),
    unit_price: nonNegativePriceSchema.optional(),
    min_alert: nonNegativeIntSchema.optional(),
    status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
  })
  .refine(
    (d) =>
      d.type_id !== undefined ||
      d.model_name !== undefined ||
      d.color_size !== undefined ||
      d.unit_price !== undefined ||
      d.min_alert !== undefined ||
      d.status !== undefined,
    { message: 'Provide at least one field to update' },
  );

export const stockUpdateSchema = z
  .object({
    mode: z.enum(['RESTOCK', 'ADJUSTMENT']),
    qty: z
      .number()
      .int('Quantity must be a whole number')
      .max(1_000_000, 'Quantity exceeds maximum allowed value'),
  })
  .superRefine((data, ctx) => {
    if (data.mode === 'RESTOCK' && data.qty <= 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['qty'],
        message: 'Restock quantity must be a positive whole number',
      });
    }
    if (data.mode === 'ADJUSTMENT' && data.qty < 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['qty'],
        message: 'Adjusted stock count cannot be negative',
      });
    }
  });

export type CreateLensInput = z.infer<typeof createLensSchema>;
export type UpdateLensInput = z.infer<typeof updateLensSchema>;
export type CreateFrameTypeInput = z.infer<typeof createFrameTypeSchema>;
export type UpdateFrameTypeInput = z.infer<typeof updateFrameTypeSchema>;
export type CreateFrameInput = z.infer<typeof createFrameSchema>;
export type UpdateFrameInput = z.infer<typeof updateFrameSchema>;
export type StockUpdateInput = z.infer<typeof stockUpdateSchema>;

// ---------------------------------------------------------------------------
// Phase 4: Non-GST Billing Schemas (FR-BILL-01 to 06, NFR-SEC-03)
// ---------------------------------------------------------------------------

export const invoiceLineRequestSchema = z.object({
  sku_code: skuSchema,
  qty: z
    .number()
    .int('Quantity must be a whole number')
    .min(1, 'Quantity must be at least 1')
    .max(10_000, 'Quantity exceeds maximum allowed value'),
  /** Optional snapshot sent by client strictly for FR-BILL-06 price-change confirmation. */
  expected_unit_price: z.number().finite().min(0).optional(),
});

export const createInvoiceSchema = z.object({
  customer_name: z
    .string()
    .trim()
    .min(1, 'Customer name is required')
    .max(120, 'Customer name is too long'),
  customer_phone: z.string().trim().min(1, 'Customer mobile number is required').max(30),
  customer_email: z
    .string()
    .trim()
    .max(120)
    .refine(
      (v) => v === '' || z.string().email().safeParse(v).success,
      'Enter a valid email address',
    )
    .default(''),
  items: z
    .array(invoiceLineRequestSchema)
    .min(1, 'Add at least one item to generate a bill')
    .max(100, 'Too many line items in a single invoice'),
  discount: z
    .number()
    .finite('Discount must be a valid number')
    .min(0, 'Discount cannot be negative')
    .max(10_000_000, 'Discount exceeds maximum allowed value')
    .default(0),
});

export type InvoiceLineRequest = z.infer<typeof invoiceLineRequestSchema>;
export type CreateInvoiceInput = z.infer<typeof createInvoiceSchema>;
