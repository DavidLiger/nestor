import { defineConfig } from '@playwright/test';

// Chromium de Playwright (installé par « npm run navigateurs »). PW_NAVIGATEUR : autre exécutable, si besoin.
export default defineConfig({
  testDir: 'tests/e2e',
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:4318', launchOptions: { executablePath: process.env.PW_NAVIGATEUR } },
  webServer: {
    command: 'node tests/e2e/serveur-e2e.mjs',
    url: 'http://127.0.0.1:4318/api/sante',
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
