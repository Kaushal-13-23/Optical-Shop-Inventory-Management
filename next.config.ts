import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  outputFileTracingIncludes: {
    '/api/invoices': ['./assets/fonts/**/*'],
  },
};

export default nextConfig;
