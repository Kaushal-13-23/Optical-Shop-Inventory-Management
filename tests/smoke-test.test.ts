import { describe, expect, it } from 'vitest';
import { REQUIRED_SECURITY_HEADERS, parseUrlArg, runSmokeChecks } from '../scripts/smoke-test';

function makeSecurityHeaders(): Headers {
  const h = new Headers();
  h.set('x-content-type-options', 'nosniff');
  h.set('x-frame-options', 'DENY');
  h.set('referrer-policy', 'strict-origin-when-cross-origin');
  h.set('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  h.set('content-security-policy', "default-src 'self'");
  return h;
}

describe('smoke-test CLI (read-only post-deploy verification)', () => {
  it('parses --url argument in both forms', () => {
    expect(parseUrlArg(['--url', 'https://pos.example.com/login'])).toBe('https://pos.example.com');
    expect(parseUrlArg(['--url=https://pos.example.com'])).toBe('https://pos.example.com');
    expect(() => parseUrlArg([])).toThrow(/Missing/i);
  });

  it('passes when all 5 read-only checks match expected production responses', async () => {
    const mockFetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/login')) {
        return new Response('login', { status: 200, headers: makeSecurityHeaders() });
      }
      if (url.endsWith('/api/dashboard') || url.endsWith('/api/users')) {
        return new Response('{"error":"UNAUTHORIZED"}', { status: 401 });
      }
      if (url.endsWith('/api/invoices')) {
        return new Response('{"error":"UNAUTHORIZED"}', { status: 401 });
      }
      if (url.endsWith('/')) {
        return new Response(null, { status: 307, headers: { location: '/login' } });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const results = await runSmokeChecks('https://pos.example.com', mockFetch);
    expect(results).toHaveLength(5);
    expect(results.every((r) => r.passed)).toBe(true);
    expect(REQUIRED_SECURITY_HEADERS).toHaveLength(5);
  });

  it('fails cleanly when security headers are missing or auth is bypassed', async () => {
    const badFetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/login')) {
        return new Response('login', { status: 200 }); // missing all security headers
      }
      if (url.endsWith('/api/users')) {
        return new Response('leaked', { status: 200 }); // auth bypass
      }
      if (url.endsWith('/')) {
        return new Response('ok', { status: 200 }); // missing redirect
      }
      return new Response(null, { status: 403 });
    }) as typeof fetch;

    const results = await runSmokeChecks('https://pos.example.com', badFetch);
    expect(results.find((r) => r.name.includes('/login'))?.passed).toBe(false);
    expect(results.find((r) => r.name.includes('/api/users'))?.passed).toBe(false);
    expect(results.find((r) => r.name.includes('GET /'))?.passed).toBe(false);
    expect(results.find((r) => r.name.includes('POST /api/invoices'))?.passed).toBe(true);
  });
});
