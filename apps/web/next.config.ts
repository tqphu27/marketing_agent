import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const origin = process.env.API_ORIGIN ?? 'http://localhost:4000';
const config: NextConfig = {
  distDir: process.env.NEXT_BUILD_DIR ?? '.next',
  devIndicators: false,
  env: { NEXT_PUBLIC_FEATURE_CREATOR_MARKET: process.env.FEATURE_CREATOR_MARKET === 'true' ? 'true' : 'false' },
  poweredByHeader: false,
  // Headers that are the same everywhere. The content policy and HSTS depend on the request: see src/proxy.ts. The API sets its own.
  async headers() {
    return [{
      source: '/((?!api/|\\.well-known/).*)',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
      ],
    }];
  },
  transpilePackages: ['@campaign/shared'],
  // The consent page for outside apps first lived under /admin; apps that saved that address still land there.
  async redirects() {
    return [{ source: '/admin/mcp-authorize', destination: '/mcp-authorize', permanent: false }];
  },
  async rewrites() {
    return [
      { source: '/api/:path*', destination: `${origin}/api/:path*` },
      // OAuth discovery for outside apps over MCP (plan 9.9b) lives in the API.
      { source: '/.well-known/:path*', destination: `${origin}/api/v1/well-known/:path*` },
    ];
  },
};
export default createNextIntlPlugin('./src/i18n/request.ts')(config);
