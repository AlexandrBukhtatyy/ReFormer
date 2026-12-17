/**
 * Демо микрофронтенда на собранных бандлах: хост на React владеет приложением, ремоуты счетов (Vue)
 * и отчётов (Angular) смонтированы рядом и берут у него вход, права, тему, язык, уведомления и вид
 * маршрутизатора. Рантайм ядра — общим модулем по import map.
 */
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DIST,
  appSettled,
  countRequests,
  inspectHost,
  openHost,
  signIn,
  type MfeWindow,
} from './support';

test('1. вход в хосте виден обоим ремоутам, выход снимает доступ в обоих', async ({ page }) => {
  await openHost(page);
  await expect(page.getByTestId('billing-locked')).toBeVisible();
  await expect(page.getByTestId('reports-locked')).toBeVisible();

  await signIn(page, 'admin');
  await expect(page.getByTestId('billing-user')).toHaveText('Счета для Ada');
  await expect(page.getByTestId('reports-user')).toHaveText('Отчёты для Ada');
  await expect(page.getByTestId('billing-list')).toBeVisible();
  await expect(page.getByTestId('reports-list')).toBeVisible();
  await expect(page.getByTestId('billing-locked')).toHaveCount(0);
  await expect(page.getByTestId('reports-locked')).toHaveCount(0);

  // Права — тоже хоста: администратору можно платить и собирать отчёты.
  await page.getByTestId('invoice-link-2').click();
  await expect(page.getByTestId('btn-pay')).toBeVisible();
  await page.getByTestId('report-link-2').click();
  await expect(page.getByTestId('btn-generate')).toBeVisible();

  // Выход на /reports/2: раздел закрыт маршрутом хоста — его защита уводит на вход с next.
  await page.getByTestId('btn-logout').click();
  await expect(page).toHaveURL('/login?next=%2Freports%2F2');
  await expect(page.getByTestId('billing-locked')).toBeVisible();
  await expect(page.getByTestId('reports-locked')).toBeVisible();
  await expect(page.getByTestId('billing-list')).toHaveCount(0);
  await expect(page.getByTestId('reports-report')).toHaveCount(0);

  // Наблюдатель видит счета и отчёты, но ни платить, ни собирать не может. Вход возвращает на
  // адрес, с которого на него ушли, — ремоут отчётов снова на отчёте №2.
  await signIn(page, 'viewer');
  await expect(page).toHaveURL('/reports/2');
  await expect(page.getByTestId('billing-user')).toHaveText('Счета для Victor');
  await expect(page.getByTestId('reports-report')).toHaveAttribute('data-id', '2');
  await expect(page.getByTestId('reports-readonly')).toBeVisible();
  await expect(page.getByTestId('btn-generate')).toHaveCount(0);
  await page.getByTestId('invoice-link-3').click();
  await expect(page.getByTestId('billing-readonly')).toBeVisible();
  await expect(page.getByTestId('btn-pay')).toHaveCount(0);
});

test('2. навигация в ремоуте меняет адрес хоста, «назад» возвращает ремоут на прежнюю страницу', async ({
  page,
}) => {
  await openHost(page);
  await signIn(page);

  await page.getByTestId('invoice-link-2').click();
  await expect(page).toHaveURL('/billing/2');
  await expect(page.getByTestId('billing-invoice')).toHaveAttribute('data-id', '2');
  await expect(page.getByTestId('nav-billing')).toHaveAttribute('aria-current', 'page');

  await page.getByTestId('report-link-3').click();
  await expect(page).toHaveURL('/reports/3');
  await expect(page.getByTestId('reports-report')).toHaveAttribute('data-id', '3');
  // Адрес вне раздела счетов — ремоут счетов на своём списке.
  await expect(page.getByTestId('billing-list')).toBeVisible();
  await expect(page.getByTestId('nav-reports')).toHaveAttribute('aria-current', 'page');

  await page.goBack();
  await expect(page).toHaveURL('/billing/2');
  await expect(page.getByTestId('billing-invoice')).toHaveAttribute('data-id', '2');
  await expect(page.getByTestId('reports-list')).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL('/');
  await expect(page.getByTestId('billing-list')).toBeVisible();

  await page.goForward();
  await expect(page).toHaveURL('/billing/2');
  await expect(page.getByTestId('billing-invoice')).toHaveAttribute('data-id', '2');

  // Ссылка ремоута «ко всем счетам» — тоже адрес хоста.
  await page.getByTestId('billing-back').click();
  await expect(page).toHaveURL('/billing');
  await expect(page.getByTestId('billing-list')).toBeVisible();

  // Адрес — источник страницы ремоута и после перезагрузки (вход восстанавливает сервер демо).
  await page.goto('/reports/1');
  await appSettled(page);
  await expect(page.getByTestId('reports-report')).toHaveAttribute('data-id', '1');
  await page.goto('/reports/9');
  await appSettled(page);
  await expect(page.getByTestId('reports-missing')).toBeVisible();
});

test('3. смена языка и темы в хосте сразу видна во Vue- и Angular-ремоуте', async ({ page }) => {
  await openHost(page);
  await signIn(page);
  const billing = page.getByTestId('billing-root');
  const reports = page.getByTestId('reports-root');
  await expect(page.getByTestId('billing-title')).toHaveText('Счета');
  await expect(page.getByTestId('reports-title')).toHaveText('Отчёты');
  await expect(billing).toHaveAttribute('data-lang', 'ru');
  await expect(reports).toHaveAttribute('data-lang', 'ru');

  await page.getByTestId('language-en').click();
  await expect(page.getByTestId('billing-title')).toHaveText('Invoices');
  await expect(page.getByTestId('reports-title')).toHaveText('Reports');
  await expect(billing).toHaveAttribute('data-lang', 'en');
  await expect(reports).toHaveAttribute('data-lang', 'en');
  // Формат суммы — языка хоста; строки списка отчётов — тоже.
  await expect(page.getByTestId('invoice-row-1')).toContainText('€1,200.50');
  await expect(page.getByTestId('report-link-1')).toContainText('Report #1 · Sales');

  await page.getByTestId('theme-dark').click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await expect(billing).toHaveAttribute('data-theme', 'dark');
  await expect(reports).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByTestId('billing-theme')).toHaveText('App theme: dark');
  await expect(page.getByTestId('reports-theme')).toHaveText('App theme: dark');

  await page.getByTestId('theme-light').click();
  await page.getByTestId('language-ru').click();
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  await expect(billing).toHaveAttribute('data-theme', 'light');
  await expect(reports).toHaveAttribute('data-theme', 'light');
  await expect(page.getByTestId('reports-theme')).toHaveText('Тема приложения: светлая');
});

test('4. уведомление из Angular-ремоута показывается в хосте и переводится при смене языка', async ({
  page,
}) => {
  await openHost(page);
  await signIn(page);
  await page.getByTestId('report-link-2').click();
  await page.getByTestId('btn-generate').click();

  const notice = page.getByTestId('notice').filter({ hasText: 'Отчёт №2 готов' });
  await expect(notice).toHaveCount(1);
  await expect(page.getByTestId('reports-ready')).toBeVisible();

  await page.getByTestId('language-en').click();
  await expect(page.getByTestId('notice').filter({ hasText: 'Report #2 is ready' })).toHaveCount(1);
  await expect(page.getByTestId('notice').filter({ hasText: 'Отчёт №2 готов' })).toHaveCount(0);

  // Уведомление ремоута счетов идёт тем же путём.
  await page.getByTestId('invoice-link-4').click();
  await page.getByTestId('btn-pay').click();
  await expect(
    page.getByTestId('notice').filter({ hasText: 'Invoice INV-2404 is paid' })
  ).toHaveCount(1);
  await expect(page.getByTestId('billing-invoice-status')).toHaveText('Paid');
});

test('5. размонтирование Angular-ремоута снимает только его уровни', async ({ page }) => {
  await openHost(page);
  await signIn(page);
  const before = await inspectHost(page);
  expect(before.status).toBe('running');
  expect(before.locals).toEqual(['billing', 'reports']);

  await page.getByTestId('btn-toggle-reports').click();
  await expect(page.getByTestId('remote-reports-off')).toBeVisible();
  await expect(page.getByTestId('reports-root')).toHaveCount(0);

  const after = await inspectHost(page);
  expect(after.status).toBe('running');
  expect(after.starts).toBe(before.starts - 1);
  expect(after.locals).toEqual(['billing']);
  // Словари ремоута ушли вместе с ним, словари счетов — на месте.
  const keys = await page.evaluate(() => {
    const { language } = (window as MfeWindow).__app!;
    return [language.t('reports.title'), language.t('billing.title')];
  });
  expect(keys).toEqual(['reports.title', 'Счета']);

  // Ремоут счетов работает: навигация и «назад» — подписка маршрутизатора хоста жива (onStart).
  await page.getByTestId('invoice-link-1').click();
  await expect(page).toHaveURL('/billing/1');
  await expect(page.getByTestId('billing-invoice')).toHaveAttribute('data-id', '1');
  await page.goBack();
  await expect(page).toHaveURL('/');
  await expect(page.getByTestId('billing-list')).toBeVisible();
  // Тема хоста по-прежнему применяется к документу — эффект старта уровня темы жив.
  await page.getByTestId('theme-dark').click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await expect(page.getByTestId('billing-root')).toHaveAttribute('data-theme', 'dark');
  await page.getByTestId('language-en').click();
  await expect(page.getByTestId('billing-title')).toHaveText('Invoices');

  // Подключить снова: тот же модуль, новый локальный уровень.
  await page.getByTestId('btn-toggle-reports').click();
  await expect(page.getByTestId('remote-reports-slot')).toHaveAttribute('data-state', 'mounted');
  await expect(page.getByTestId('reports-title')).toHaveText('Reports');
  await expect(page.getByTestId('reports-root')).toHaveAttribute('data-theme', 'dark');
  const again = await inspectHost(page);
  expect(again.starts).toBe(before.starts);
  expect(again.locals).toEqual(['billing', 'reports']);
});

test('6. одна копия рантайма ядра: checkRuntime().ok и каждый файл ядра загружен один раз', async ({
  page,
}) => {
  const requests = countRequests(page);
  await openHost(page);
  await signIn(page);

  const runtime = await page.evaluate(() => (window as MfeWindow).__mfe!.checkRuntime());
  expect(runtime.ok).toBe(true);
  expect(runtime.observed).toEqual([{ pkg: '@reformer/core', copies: 1 }]);

  const loaded = [...requests];
  const modelCore = loaded.filter(([path]) => path.includes('model-core-'));
  expect(modelCore.length).toBeGreaterThan(0);
  for (const [path, count] of modelCore) {
    expect(path, 'чанки ядра — только из общего каталога').toMatch(/^\/vendor\/reformer-core\//);
    expect(count, `${path} загружен один раз`).toBe(1);
  }
  for (const [path, count] of loaded.filter(([path]) => path.startsWith('/vendor/'))) {
    expect(count, `${path} загружен один раз`).toBe(1);
  }
  expect(requests.get('/vendor/signals-core.mjs')).toBe(1);

  // Бандлы хоста и ремоутов не несут своей копии рантайма: ни штампа ядра, ни кода сигналов.
  const bundles = loaded
    .map(([path]) => path)
    .filter((path) => path.endsWith('.js') && !path.startsWith('/vendor/'));
  expect(bundles).toEqual(
    expect.arrayContaining(['/remotes/billing/billing.js', '/remotes/reports/main.js'])
  );
  for (const bundle of bundles) {
    const source = readFileSync(join(DIST, bundle), 'utf8');
    expect(source, `${bundle}: штамп ядра`).not.toMatch(/runtime:\s*"reformer-core"/);
    expect(source, `${bundle}: код @preact/signals-core`).not.toContain('Cycle detected');
  }
});

test('6. контроль: вторая копия ядра на странице видна checkRuntime и границе FOREIGN_RUNTIME', async ({
  page,
}) => {
  // Те же файлы ядра по другому адресу — для браузера это другие модули, вторая копия рантайма.
  await page.route('**/copy/reformer-core/**', (route) =>
    route.fulfill({
      path: join(DIST, new URL(route.request().url()).pathname.replace('/copy/', 'vendor/')),
    })
  );
  await openHost(page);
  const result = await page.evaluate(async () => {
    // Адрес — переменной: это модуль страницы, а не файл проекта.
    const url = '/copy/reformer-core/app.js';
    const copy = (await import(url)) as {
      assertOwnRuntime(value: unknown, where: string): void;
    };
    let code: unknown;
    try {
      copy.assertOwnRuntime((window as MfeWindow).__app, 'control: mount');
    } catch (error) {
      code = (error as { code?: unknown }).code;
    }
    return { runtime: (window as MfeWindow).__mfe!.checkRuntime(), code };
  });
  expect(result.runtime.ok).toBe(false);
  expect(result.runtime.duplicates).toEqual([
    expect.objectContaining({ pkg: '@reformer/core', copies: 2 }),
  ]);
  expect(result.code).toBe('FOREIGN_RUNTIME');
});

test('7. в Angular-ремоуте нет zone.js', async ({ page }) => {
  const requests = countRequests(page);
  await openHost(page);
  await signIn(page);
  // Ремоут без зоны перерисовывается по сигналам: навигация и смена языка видны сразу.
  await page.getByTestId('report-link-1').click();
  await expect(page.getByTestId('reports-report')).toHaveAttribute('data-id', '1');

  const zone = await page.evaluate(() => ({
    zone: 'Zone' in window,
    symbols: Object.getOwnPropertyNames(window).filter((name) =>
      name.startsWith('__zone_symbol__')
    ),
    nativePromise: Promise.toString().includes('[native code]'),
    nativeTimeout: setTimeout.toString().includes('[native code]'),
  }));
  expect(zone).toEqual({ zone: false, symbols: [], nativePromise: true, nativeTimeout: true });
  expect([...requests.keys()].filter((path) => /zone/i.test(path))).toEqual([]);
});

test('8. раздел ремоута без входа: хост уводит на вход с next, после входа — обратно', async ({
  page,
}) => {
  // Защита — у маршрутизатора хоста (маршрут /billing/* с meta.auth), а не у ремоута.
  await openHost(page, '/billing/2');
  await expect(page).toHaveURL('/login?next=%2Fbilling%2F2');
  await expect(page.getByTestId('login-form')).toBeVisible();
  await page.getByTestId('input-login').fill('admin');
  await page.getByTestId('input-password').fill('admin');
  await page.getByTestId('btn-login').click();
  await expect(page).toHaveURL('/billing/2');
  await expect(page.getByTestId('billing-invoice')).toHaveAttribute('data-id', '2');
  const route = await page.evaluate(() => (window as MfeWindow).__app!.router.match.value?.name);
  expect(route).toBe('billing');
});
