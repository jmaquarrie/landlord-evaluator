// Browser tests: opens every screen with made-up data and checks what a person would notice (docs/OPERATIONS.md).
// npm run test:e2e builds the app, starts it on its own port with a database in memory, then runs e2e/*.e2e.js.
import { defineConfig, devices } from '@playwright/test';
import { PORT } from './e2e/port.mjs';

const desktop = { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } };
const phone = { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } };

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.js',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  timeout: 30000,
  reporter: 'list',
  use: { baseURL: `http://127.0.0.1:${PORT}`, locale: 'en-GB', timezoneId: 'Europe/London', bypassCSP: true, serviceWorkers: 'block' },
  projects: [
    { name: 'desktop light', use: { ...desktop, colorScheme: 'light' } },
    { name: 'desktop dark', testMatch: ['screens.e2e.js', 'popups.e2e.js', 'financeVisual.e2e.js'], use: { ...desktop, colorScheme: 'dark' } },
    { name: 'phone light', use: { ...phone, colorScheme: 'light' } },
    { name: 'phone dark', testMatch: ['screens.e2e.js', 'popups.e2e.js', 'financeVisual.e2e.js'], use: { ...phone, colorScheme: 'dark' } },
  ],
  webServer: {
    command: 'npm run build && node e2e/server.mjs',
    env: { VITE_API_URL: 'same-origin' },
    url: `http://127.0.0.1:${PORT}/ready`,
    timeout: 120000,
    reuseExistingServer: !process.env.CI, // node e2e/server.mjs in another window saves the build and the wait
  },
});
