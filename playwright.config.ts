import { defineConfig, devices } from '@playwright/test'

// One Playwright process both starts the service and drives it. The port is kept off the dev default
// (3000) and the ad-hoc verification server (3100) so nothing collides.
const PORT = 3200
const TIMEOUT_PORT = 3201

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? 'line' : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'on-first-retry',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, testIgnore: /timeout\.spec\.ts/ },
    // The timeout warning runs against its own server with the limits cut to seconds, so the tests
    // watch the real thing (the server's cookie expiry and the page's countdown) without waiting 20 minutes.
    {
      name: 'timeout',
      use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${TIMEOUT_PORT}` },
      testMatch: /timeout\.spec\.ts/,
    },
  ],
  webServer: [
    {
      command: 'npm start',
      env: { PORT: String(PORT) },
      url: `http://localhost:${PORT}/`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      command: 'npm start',
      env: { PORT: String(TIMEOUT_PORT), SESSION_IDLE_SECONDS: '10', SESSION_WARNING_SECONDS: '6' },
      url: `http://localhost:${TIMEOUT_PORT}/`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
  ],
})
