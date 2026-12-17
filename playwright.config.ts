import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests against the production build (vite preview). The AI route /api/analyze is mocked
 * in each test (success, slow, broken, rate-limited, missing), so no API key is needed.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 40_000,
  fullyParallel: true,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    permissions: ['clipboard-read', 'clipboard-write'],
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run build && npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
