import { defineConfig, devices } from '@playwright/test';

// Two dev servers, because Vite bakes VITE_* env in at start: the playground runs without a Pimlico key (reuse a running
// server with PW_PORT=5173), the account suite with a dummy key and every Pimlico call mocked.
const port = Number(process.env.PW_PORT ?? 5174);
const keyedPort = Number(process.env.PW_KEYED_PORT ?? 5176);
const reuse = !process.env.CI;

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  projects: [
    { name: 'playground', testIgnore: /account\.spec/, use: { baseURL: `http://localhost:${port}`, ...devices['Desktop Chrome'] } },
    { name: 'account', testMatch: /account\.spec/, use: { baseURL: `http://localhost:${keyedPort}`, ...devices['Desktop Chrome'] } },
  ],
  webServer: [
    {
      command: `pnpm exec vite --port ${port} --strictPort --bypass-lock`,
      url: `http://localhost:${port}`,
      reuseExistingServer: reuse,
      timeout: 120_000,
      env: { VITE_PIMLICO_API_KEY: '' }, // beats a real key in .env.local: Vite ranks process env above .env files
    },
    {
      command: `pnpm exec vite --port ${keyedPort} --strictPort --bypass-lock`,
      url: `http://localhost:${keyedPort}`,
      reuseExistingServer: reuse,
      timeout: 120_000,
      env: { VITE_PIMLICO_API_KEY: 'e2e-test-key' },
    },
  ],
});
