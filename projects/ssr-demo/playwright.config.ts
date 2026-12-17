/**
 * Playwright демо SSR: один набор сценариев на React и Vue. Проект — фреймворк; его сервер
 * разработки (`server.ts`) поднимается на своём порту. Вне CI уже запущенный сервер переиспользуется.
 */
import { defineConfig } from '@playwright/test';

/** Порты — как у `server.ts` (`PORTS` в vite.config.ts). */
const SERVERS = [
  { name: 'react', port: 4491 },
  { name: 'vue', port: 4492 },
] as const;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  outputDir: 'test-results',
  use: {
    channel: 'chromium',
    headless: process.env.SSR_HEADED !== '1',
    viewport: { width: 1280, height: 900 },
    locale: 'ru-RU',
    timezoneId: 'UTC',
    colorScheme: 'light',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: SERVERS.map(({ name, port }) => ({
    name,
    timeout: 60_000,
    use: { baseURL: `http://localhost:${port}` },
  })),
  webServer: SERVERS.map(({ name, port }) => ({
    command: `node server.ts ${name}`,
    url: `http://localhost:${port}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  })),
});
