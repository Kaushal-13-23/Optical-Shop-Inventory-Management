/**
 * Strictly READ-ONLY post-deployment smoke test (no login, no writes, no secrets printed).
 *
 * Checks:
 * 1. GET /login -> 200 with expected security headers
 * 2. GET /api/dashboard (no session) -> 401
 * 3. GET /api/users (no session) -> 401
 * 4. POST /api/invoices (no session) -> 401 or 403
 * 5. GET / (no session, redirect: manual) -> 3xx redirect to /login
 *
 * Usage:
 *   npm run smoke -- --url https://your-deployed-site.vercel.app
 */

export const REQUIRED_SECURITY_HEADERS = [
  'x-content-type-options',
  'x-frame-options',
  'referrer-policy',
  'permissions-policy',
  'content-security-policy',
] as const;

export interface SmokeCheckResult {
  name: string;
  passed: boolean;
  detail: string;
}

export function parseUrlArg(argv: ReadonlyArray<string>): string {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg) continue;
    if (arg === '--url' && argv[i + 1]) {
      return normalizeBaseUrl(argv[i + 1]!);
    }
    if (arg.startsWith('--url=')) {
      return normalizeBaseUrl(arg.slice('--url='.length));
    }
  }
  throw new Error('Missing required argument: --url https://<deployed-site>');
}

function normalizeBaseUrl(raw: string): string {
  const parsed = new URL(raw.trim());
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Smoke test URL must use https:// or http://');
  }
  return parsed.origin;
}

export async function runSmokeChecks(
  baseUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<SmokeCheckResult[]> {
  const results: SmokeCheckResult[] = [];

  // 1. GET /login -> 200 + security headers
  try {
    const res = await fetchFn(`${baseUrl}/login`, { redirect: 'manual' });
    const missingHeaders = REQUIRED_SECURITY_HEADERS.filter((h) => !res.headers.get(h));
    const passed = res.status === 200 && missingHeaders.length === 0;
    results.push({
      name: 'GET /login returns 200 with security headers',
      passed,
      detail:
        res.status !== 200
          ? `expected 200, got ${res.status}`
          : missingHeaders.length > 0
            ? `missing headers: ${missingHeaders.join(', ')}`
            : '200 OK, all 5 security headers present',
    });
  } catch (err) {
    results.push({
      name: 'GET /login returns 200 with security headers',
      passed: false,
      detail: err instanceof Error ? err.message : 'network error',
    });
  }

  // 2. GET /api/dashboard -> 401
  try {
    const res = await fetchFn(`${baseUrl}/api/dashboard`, { redirect: 'manual' });
    results.push({
      name: 'GET /api/dashboard without session returns 401',
      passed: res.status === 401,
      detail: `status=${res.status}`,
    });
  } catch (err) {
    results.push({
      name: 'GET /api/dashboard without session returns 401',
      passed: false,
      detail: err instanceof Error ? err.message : 'network error',
    });
  }

  // 3. GET /api/users -> 401
  try {
    const res = await fetchFn(`${baseUrl}/api/users`, { redirect: 'manual' });
    results.push({
      name: 'GET /api/users without session returns 401',
      passed: res.status === 401,
      detail: `status=${res.status}`,
    });
  } catch (err) {
    results.push({
      name: 'GET /api/users without session returns 401',
      passed: false,
      detail: err instanceof Error ? err.message : 'network error',
    });
  }

  // 4. POST /api/invoices -> 401 or 403
  try {
    const res = await fetchFn(`${baseUrl}/api/invoices`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    results.push({
      name: 'POST /api/invoices without session returns 401 or 403',
      passed: res.status === 401 || res.status === 403,
      detail: `status=${res.status}`,
    });
  } catch (err) {
    results.push({
      name: 'POST /api/invoices without session returns 401 or 403',
      passed: false,
      detail: err instanceof Error ? err.message : 'network error',
    });
  }

  // 5. GET / -> redirect to /login
  try {
    const res = await fetchFn(`${baseUrl}/`, { redirect: 'manual' });
    const location = res.headers.get('location') ?? '';
    const isRedirect = [301, 302, 303, 307, 308].includes(res.status);
    const pointsToLogin = location === '/login' || location.endsWith('/login');
    results.push({
      name: 'GET / without session redirects to /login',
      passed: isRedirect && pointsToLogin,
      detail: `status=${res.status} location=${location || '(none)'}`,
    });
  } catch (err) {
    results.push({
      name: 'GET / without session redirects to /login',
      passed: false,
      detail: err instanceof Error ? err.message : 'network error',
    });
  }

  return results;
}

async function main(): Promise<void> {
  const baseUrl = parseUrlArg(process.argv.slice(2));
  console.log(`Running read-only smoke test against: ${baseUrl}\n`);
  const results = await runSmokeChecks(baseUrl);
  let failures = 0;
  for (const r of results) {
    if (!r.passed) failures += 1;
    console.log(`  [${r.passed ? 'PASS' : 'FAIL'}] ${r.name} (${r.detail})`);
  }
  console.log(`\nSummary: ${results.length - failures}/${results.length} checks passed.`);
  if (failures > 0) {
    process.exit(1);
  }
}

// Run CLI only when executed directly (not when imported by Vitest).
const isDirectRun =
  typeof process.argv[1] === 'string' && process.argv[1].endsWith('smoke-test.ts');
if (isDirectRun) {
  main().catch((err) => {
    console.error('Smoke test failed:', err instanceof Error ? err.message : 'Unknown error');
    process.exit(1);
  });
}
