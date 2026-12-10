import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.PW_PORT ?? 5174); // reuse a running dev server: PW_PORT=5175

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  use: { baseURL: `http://localhost:${port}`, ...devices['Desktop Chrome'] },
  webServer: { command: `pnpm exec vite --port ${port} --strictPort`, url: `http://localhost:${port}`, reuseExistingServer: !process.env.CI, timeout: 120_000 },
});
