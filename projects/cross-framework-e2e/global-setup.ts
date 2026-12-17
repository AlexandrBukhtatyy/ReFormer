/**
 * Прогрев страниц хостов до тестов.
 *
 * Хосты идут с dev-серверов. На холодном кеше dev-сервер дособирает зависимости при первом
 * открытии страницы и перезагружает её: тест, попавший на эту перезагрузку, падает не по вине
 * страницы. Прогрев открывает каждую страницу, пока она не дойдёт до готовности без перезагрузки:
 * форма — `window.__bench.ready`, демо приложения — `window.__app.settled()`.
 */
import { chromium, type Page } from '@playwright/test';
import { pageUrl, selectedStacks, stackPages, type PageId } from './stacks';

const ATTEMPTS = 5;

interface HarnessWindow {
  __bench?: { ready: Promise<number> };
  __app?: { settled(): Promise<unknown> };
}

/** Дождаться готовности открытой страницы: харнесса формы или покоя приложения. */
async function ready(page: Page, target: PageId): Promise<void> {
  if (target === 'app') {
    await page.waitForFunction(() => Boolean((window as HarnessWindow).__app), null, {
      timeout: 60_000,
    });
    await page.evaluate(() => (window as HarnessWindow).__app!.settled().then(() => undefined));
    return;
  }
  await page.waitForFunction(() => Boolean((window as HarnessWindow).__bench), null, {
    timeout: 60_000,
  });
  await page.evaluate(() => (window as HarnessWindow).__bench!.ready);
}

export default async function warmUp(): Promise<void> {
  const browser = await chromium.launch({ channel: 'chromium' });
  try {
    const page = await browser.newPage();
    for (const stack of selectedStacks()) {
      for (const target of stackPages(stack)) {
        const url = pageUrl(stack, target);
        let lastError: unknown;
        let done = false;
        for (let attempt = 0; attempt < ATTEMPTS && !done; attempt++) {
          try {
            await page.goto(url);
            await ready(page, target);
            done = true;
          } catch (error) {
            // Перезагрузка страницы сервером рвёт контекст исполнения — открываем заново.
            lastError = error;
          }
        }
        if (!done) {
          throw new Error(`Страница ${url} не дошла до готовности: ${String(lastError)}`);
        }
      }
    }
  } finally {
    await browser.close();
  }
}
