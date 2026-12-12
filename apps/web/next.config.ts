import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const origin = process.env.API_ORIGIN ?? 'http://localhost:4000';
const config: NextConfig = {
  distDir: process.env.NEXT_BUILD_DIR ?? '.next',
  devIndicators: false,
  env: { NEXT_PUBLIC_FEATURE_CREATOR_MARKET: process.env.FEATURE_CREATOR_MARKET === 'true' ? 'true' : 'false' },
  transpilePackages: ['@campaign/shared'],
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${origin}/api/:path*` }];
  },
};
export default createNextIntlPlugin('./src/i18n/request.ts')(config);
