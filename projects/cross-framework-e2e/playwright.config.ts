/**
 * Playwright для кросс-фреймворк проверки: одна форма ReFormer и одно приложение в React, Vue и
 * Angular.
 *
 * Проект — пара `<страница>:<стек>`: спек страницы один, стеки различаются адресом хоста. Сценарии
 * и POM форм — те же, что у conformance бенчмарка форм (../forms-benchmark-e2e/scenarios,
 * ../forms-benchmark-e2e/pom): они знают только DOM-контракт (./DOM-CONTRACT.md) и `window.__bench`.
 * Сценарии демо приложения (`app:<стек>`, ./tests/app.spec.ts) — так же: DOM-контракт и
 * `window.__app`.
 *
 * Хосты — dev-серверы playground'ов, каждый на своём порту (./stacks.ts); `CROSS_STACKS` оставляет
 * часть стеков, `CROSS_PORT` переносит серверы на другие порты. `CROSS_BASE` — prod-сборки
 * стеков с одного источника, те же страницы, что идут в замеры: сервер —
 * `forms-benchmark/scripts/serve.mjs`; демо приложения там нет. Настройки браузера — как у
 * conformance: тот же viewport, локаль и пояс.
 */
import { defineConfig } from '@playwright/test';
import { pageUrl, prodBase, selectedStacks, stackOrigin, stackPages } from './stacks';

const stacks = selectedStacks();
const base = prodBase();

export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.ts',
  fullyParallel: false,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  outputDir: 'test-results',
  use: {
    channel: 'chromium',
    headless: process.env.CROSS_HEADED !== '1',
    // Высокий viewport: форма целиком на экране, сценарии не скроллят.
    viewport: { width: 1280, height: 1600 },
    deviceScaleFactor: 1,
    // Локаль и пояс закреплены: результат не должен зависеть от машины.
    locale: 'en-US',
    timezoneId: 'UTC',
    trace: 'retain-on-failure',
    video: 'off',
    screenshot: 'only-on-failure',
  },
  projects: stacks.flatMap((stack) =>
    stackPages(stack).map((page) => ({
      name: `${page}:${stack.id}`,
      testMatch: `${page}.spec.ts`,
      timeout: 60_000,
      metadata: { stack: stack.id },
      use: { baseURL: stackOrigin(stack) },
    }))
  ),
  webServer: base
    ? [
        {
          command: 'npm run serve',
          cwd: '../forms-benchmark',
          url: `${base}/frameworks-info.json`,
          reuseExistingServer: !process.env.CI,
          timeout: 30_000,
          env: { PORT: new URL(base).port || '80' },
        },
      ]
    : stacks.map((stack) => ({
        command: stack.command,
        cwd: stack.host,
        url: pageUrl(stack, stackPages(stack)[0]),
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      })),
});
