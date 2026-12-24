import { defineConfig, devices } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const database = process.env.TEST_DATABASE_URL;
if (!database || database === process.env.DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL phải trỏ tới database kiểm thử riêng.');
}

const webOrigin = 'http://localhost:3200';
const apiOrigin = 'http://localhost:4200';
const env = {
  DATABASE_URL: database,
  WEB_ORIGIN: webOrigin,
  API_ORIGIN: apiOrigin,
  API_PORT: '4200',
  WORKERS_ENABLED: 'true',
  OTP_MAX_REQUESTS: '100',
  RATE_LIMIT_ENABLED: 'false',
  NEXT_BUILD_DIR: '.next-e2e',
  STORAGE_LOCAL_DIR: join(tmpdir(), 'campaign-playwright-files'),
};

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 100_000,
  expect: { timeout: 12_000 },
  projects: [{ name: 'Chromium', use: { ...devices['Desktop Chrome'], baseURL: webOrigin, trace: 'retain-on-failure', actionTimeout: 15_000 } }],
  webServer: [
    { command: 'npm run build -w @campaign/shared && npm run build -w @campaign/api && node apps/api/dist/main.js',
      url: apiOrigin + '/health', timeout: 120_000, env },
    { command: 'npm exec -w @campaign/web -- next dev -p 3200', url: webOrigin, timeout: 120_000, env },
  ],
});
