/**
 * Общее для сценариев: открыть хост и дождаться ремоутов, войти, считать сетевые запросы.
 *
 * Готовность страницы — приложение хоста на `window.__app` и `await window.__app.settled()`, затем
 * оба ремоута смонтированы (`data-state="mounted"` их мест).
 */
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import type { HostApp } from '../contract';

/** Каталог собранного демо. */
export const DIST = fileURLToPath(new URL('../dist/', import.meta.url));

/** Что хост кладёт на `window` для e2e. */
export interface MfeWindow {
  __app?: HostApp;
  __mfe?: {
    checkRuntime(): {
      ok: boolean;
      duplicates: readonly { pkg: string; copies: number }[];
      observed: readonly { pkg: string; copies: number }[];
    };
  };
}

/** Дождаться приложения хоста и его покоя. */
export async function appSettled(page: Page): Promise<void> {
  await page.waitForFunction(() => Boolean((window as MfeWindow).__app));
  await page.evaluate(() => (window as MfeWindow).__app!.settled());
}

/**
 * Открыть хост по адресу и дождаться обоих ремоутов.
 *
 * @param page - Страница.
 * @param path - Адрес хоста.
 */
export async function openHost(page: Page, path = '/'): Promise<void> {
  await page.goto(path);
  await appSettled(page);
  await expect(page.getByTestId('remote-billing-slot')).toHaveAttribute('data-state', 'mounted');
  await expect(page.getByTestId('remote-reports-slot')).toHaveAttribute('data-state', 'mounted');
}

/**
 * Войти через страницу входа хоста: `nav-login` → форма → возврат туда, откуда ушли.
 *
 * @param page - Страница.
 * @param login - Учётная запись демо: `admin` или `viewer` (пароль совпадает с логином).
 */
export async function signIn(page: Page, login: 'admin' | 'viewer' = 'admin'): Promise<void> {
  // Со страницы входа (туда уводит защита раздела ремоута) вход возвращает на её next.
  const current = new URL(page.url());
  const back =
    current.pathname === '/login'
      ? new URL(current.searchParams.get('next') ?? '/users', current).pathname
      : current.pathname;
  await page.getByTestId('nav-login').click();
  await expect(page.getByTestId('login-form')).toBeVisible();
  await page.getByTestId('input-login').fill(login);
  await page.getByTestId('input-password').fill(login);
  await page.getByTestId('btn-login').click();
  await expect(page.getByTestId('user-name')).toBeVisible();
  await expect(page).toHaveURL((url) => url.pathname === back);
}

/**
 * Считать сетевые запросы страницы: путь → сколько раз.
 *
 * @param page - Страница: подписка — до `goto`.
 * @returns Счётчики, которые пополняются по ходу.
 */
export function countRequests(page: Page): Map<string, number> {
  const counts = new Map<string, number>();
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    counts.set(pathname, (counts.get(pathname) ?? 0) + 1);
  });
  return counts;
}

/**
 * Обзор приложения хоста: статус, число запусков и ключи локальных уровней.
 *
 * @param page - Страница.
 */
export function inspectHost(
  page: Page
): Promise<{ status: string; starts: number; locals: string[] }> {
  return page.evaluate(() => {
    const inspection = (window as MfeWindow).__app!.inspect();
    return {
      status: inspection.status,
      starts: inspection.starts,
      locals: inspection.levels.filter((level) => level.local).map((level) => level.key),
    };
  });
}
