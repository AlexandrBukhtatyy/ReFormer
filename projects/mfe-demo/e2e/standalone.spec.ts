/**
 * Ремоуты, запущенные отдельно: своё корневое приложение (тема, язык, вход, права, уведомления,
 * маршрутизатор) и та же точка монтирования, что вызывает хост. Рантайм ядра — по тому же import
 * map, что у хоста.
 */
import { expect, test } from '@playwright/test';
import { appSettled, type MfeWindow } from './support';

test('ремоут счетов отдельно: свой вход, язык и адрес под своей базой', async ({ page }) => {
  await page.goto('/standalone/billing/');
  await appSettled(page);
  await expect(page.getByTestId('standalone-remote')).toHaveAttribute('data-state', 'mounted');
  await expect(page.getByTestId('billing-locked')).toBeVisible();

  await page.getByTestId('standalone-signin').click();
  await expect(page.getByTestId('billing-user')).toHaveText('Счета для Dev');
  await page.getByTestId('invoice-link-2').click();
  await expect(page).toHaveURL('/standalone/billing/2');
  await expect(page.getByTestId('billing-invoice')).toHaveAttribute('data-id', '2');
  await page.getByTestId('btn-pay').click();
  await expect(page.getByTestId('standalone-notice-text')).toHaveText('Счёт INV-2402 оплачен');

  await page.getByTestId('standalone-language-en').click();
  await expect(page.getByTestId('billing-title')).toHaveText('Invoices');
  await expect(page.getByTestId('standalone-notice-text')).toHaveText('Invoice INV-2402 is paid');

  // Своё приложение — корень без родителя: уровни, которые встроенному даёт хост, — свои.
  const inspection = await page.evaluate(() => {
    const app = (window as MfeWindow).__app!.inspect();
    return app.levels.map((level) => `${level.key}${level.local ? ' (local)' : ''}`);
  });
  expect(inspection).toEqual([
    'theme',
    'language',
    'auth',
    'permissions',
    'notifications',
    'router',
    'billing (local)',
  ]);
});

test('ремоут отчётов отдельно: Angular без зоны на своём приложении', async ({ page }) => {
  await page.goto('/standalone/reports/3');
  await appSettled(page);
  await expect(page.getByTestId('standalone-remote')).toHaveAttribute('data-state', 'mounted');
  await expect(page.getByTestId('reports-locked')).toBeVisible();

  await page.getByTestId('standalone-signin-viewer').click();
  await expect(page.getByTestId('reports-report')).toHaveAttribute('data-id', '3');
  await expect(page.getByTestId('reports-readonly')).toBeVisible();
  await page.getByTestId('standalone-signout').click();
  await page.getByTestId('standalone-signin').click();
  await page.getByTestId('btn-generate').click();
  await expect(page.getByTestId('standalone-notice-text').last()).toHaveText('Отчёт №3 готов');

  // Тема системы в браузере теста — светлая: переключатель делает тему тёмной.
  await expect(page.getByTestId('reports-root')).toHaveAttribute('data-theme', 'light');
  await page.getByTestId('standalone-theme').click();
  await expect(page.getByTestId('reports-root')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  expect(await page.evaluate(() => 'Zone' in window)).toBe(false);
});
