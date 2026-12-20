import { NextResponse } from 'next/server';
import { ZodError } from 'zod';

/**
 * Standard API error contract across all route handlers (SRS Section 5.2).
 */
export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'UPSTREAM_ERROR'
  | 'INTERNAL_ERROR';

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: Record<string, unknown>;
  };
}

export class AppError extends Error {
  public readonly status: number;
  public readonly code: ErrorCode;
  public readonly details?: Record<string, unknown>;

  constructor(status: number, code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function badRequest(message: string, details?: Record<string, unknown>): AppError {
  return new AppError(400, 'VALIDATION_ERROR', message, details);
}

export function unauthorized(message = 'Authentication required'): AppError {
  return new AppError(401, 'UNAUTHORIZED', message);
}

export function forbidden(message = 'You do not have permission to perform this action'): AppError {
  return new AppError(403, 'FORBIDDEN', message);
}

export function notFound(message: string): AppError {
  return new AppError(404, 'NOT_FOUND', message);
}

export function conflict(message: string, details?: Record<string, unknown>): AppError {
  return new AppError(409, 'CONFLICT', message, details);
}

export function rateLimited(
  message = 'Service temporarily throttled. Please try again shortly.',
): AppError {
  return new AppError(429, 'RATE_LIMITED', message);
}

export function upstreamError(message = 'An external service failed. Please try again.'): AppError {
  return new AppError(502, 'UPSTREAM_ERROR', message);
}

export function serviceUnavailable(
  message = 'Service temporarily unavailable. Please try again later.',
): AppError {
  return new AppError(503, 'UPSTREAM_ERROR', message);
}

/**
 * Converts any thrown error into a consistent JSON response without leaking secrets (NFR-SEC-05).
 */
export function toErrorResponse(err: unknown): NextResponse<ApiErrorBody> {
  if (err instanceof AppError) {
    return NextResponse.json(
      {
        error: {
          code: err.code,
          message: err.message,
          ...(err.details ? { details: err.details } : {}),
        },
      },
      { status: err.status },
    );
  }

  if (err instanceof ZodError) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of err.issues) {
      const key = issue.path.join('.') || 'body';
      if (!(key in fieldErrors)) {
        fieldErrors[key] = issue.message;
      }
    }
    return NextResponse.json(
      {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Validation failed',
          details: { fields: fieldErrors },
        },
      },
      { status: 400 },
    );
  }

  // Log only safe error metadata; never dump full request bodies or env values.
  console.error('Unhandled API error:', err instanceof Error ? err.message : 'Unknown error');

  return NextResponse.json(
    {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected server error occurred',
      },
    },
    { status: 500 },
  );
}
