/**
 * e2e демо микрофронтенда — только на собранных бандлах: в сервере разработки копия рантайма
 * всегда одна, и дубль ядра там не воспроизводится.
 *
 * Перед прогоном — `npm run build` (ядро собрано заранее: `npm run build -w @reformer/core`).
 * Сервер — статический `scripts/serve.mjs` на `MFE_PORT` (по умолчанию 4391).
 */
import { defineConfig } from '@playwright/test';

const port = Number(process.env.MFE_PORT ?? 4391);

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  // Сценарии делят один сервер и хранилище origin — по одному.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  outputDir: 'test-results',
  timeout: 60_000,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    browserName: 'chromium',
    viewport: { width: 1280, height: 900 },
    locale: 'en-US',
    timezoneId: 'UTC',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node scripts/serve.mjs',
    url: `http://127.0.0.1:${port}/`,
    env: { PORT: String(port) },
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
