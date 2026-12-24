import { defineConfig, devices } from '@playwright/test';

const rawPort = process.env.SFX_TEST_PORT ?? process.env.PORT;
const port = rawPort !== undefined && /^\d+$/.test(rawPort) && Number(rawPort) > 0 ? Number(rawPort) : 3908;
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './test/browser',
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: { baseURL, trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: {
    command: 'node test/browser/server.ts',
    url: baseURL,
    reuseExistingServer: !process.env.CI && !process.env.SFX_TEST_PORT,
  },
});
