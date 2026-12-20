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
