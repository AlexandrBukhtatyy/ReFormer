/**
 * Серверные входы React и Vue на настоящем `node:http`: приложение на запрос, 302 защиты
 * маршрута, 404, разметка в теме и на языке из cookie, снимок и скрипт темы с `nonce`, снятие
 * приложения после ответа.
 */
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeSnapshot, type AppSnapshot } from '@reformer/core/app';
import type { DemoApp } from 'app-demo';
import { handle as reactHandle } from '../src/react/entry-server';
import { contentSecurityPolicy, type PageHandler } from '../src/server/page';
import { handle as vueHandle } from '../src/vue/entry-server';

/** Приложения, собранные серверными входами: каждое должно быть снято после ответа. */
const apps = vi.hoisted(() => [] as DemoApp[]);

vi.mock('app-demo', async (importOriginal) => {
  const original = await importOriginal<typeof import('app-demo')>();
  return {
    ...original,
    createDemoApp: (...args: Parameters<typeof original.createDemoApp>) => {
      const app = original.createDemoApp(...args);
      apps.push(app);
      return app;
    },
  };
});

const NONCE = 'test-nonce';
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve)))
  );
  apps.splice(0);
});

/** Сервер с обработчиком входа: шаблон — index.html проекта без обработки Vite. */
async function serve(handle: PageHandler): Promise<string> {
  const template = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const server = createServer((request, response) => {
    handle(request, response, { template, nonce: NONCE, entry: '/entry.js' }).catch((error) => {
      response.statusCode = 500;
      response.end(String(error));
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Cookie запроса: ключи приложения и значения — как их пишет хранилище на cookie. */
const cookies = (values: Record<string, unknown>): string =>
  Object.entries(values)
    .map(
      ([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(JSON.stringify(value))}`
    )
    .join('; ');

/** Снимок из HTML ответа. */
function snapshotOf(html: string): AppSnapshot | undefined {
  const json =
    /<script type="application\/json" id="__REFORMER_STATE__"[^>]*>(.*?)<\/script>/s.exec(
      html
    )?.[1];
  return json === undefined ? undefined : decodeSnapshot(JSON.parse(json));
}

/** Все приложения запросов сняты. */
const allDisposed = (): boolean =>
  apps.length > 0 && apps.every((app) => app.inspect().status === 'disposed');

describe.each([
  ['React', reactHandle],
  ['Vue', vueHandle],
])('сервер %s', (_name, handle) => {
  it('главная без входа — 200: язык, скрипт темы, вход клиента и снимок с nonce', async () => {
    const origin = await serve(handle);
    const response = await fetch(`${origin}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-security-policy')).toBe(contentSecurityPolicy(NONCE));
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const html = await response.text();
    expect(html).toContain('<html lang="ru">');
    expect(html).toContain('<title>Демо приложения — SSR</title>');
    expect(html).toContain(`<script nonce="${NONCE}">(function(){var p="system";`);
    expect(html).toContain(`<script type="module" nonce="${NONCE}" src="/entry.js"></script>`);
    expect(html).toContain('data-testid="page-home"');
    expect(html).toContain('data-auth="anonymous"');
    expect(html).toContain(
      `<script type="application/json" id="__REFORMER_STATE__" nonce="${NONCE}">`
    );
    // Снимок — после разметки приложения.
    expect(html.indexOf('__REFORMER_STATE__')).toBeGreaterThan(
      html.indexOf('data-testid="app-root"')
    );
    expect(snapshotOf(html)?.model).toMatchObject({ profile: null, settings: { theme: 'system' } });
    expect(allDisposed()).toBe(true);
  });

  it('защищённый маршрут без входа — 302 на вход с next; приложение снято', async () => {
    const origin = await serve(handle);
    const response = await fetch(`${origin}/users?page=2`, { redirect: 'manual' });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/login?next=%2Fusers%3Fpage%3D2');
    expect(allDisposed()).toBe(true);
  });

  it('наблюдателю правка запрещена — 302 на список', async () => {
    const origin = await serve(handle);
    const response = await fetch(`${origin}/users/7`, {
      redirect: 'manual',
      headers: { cookie: cookies({ 'app-demo:session': { login: 'viewer' } }) },
    });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/users');
  });

  it('неизвестный адрес — 404 со страницей «не найдено»', async () => {
    const origin = await serve(handle);
    const response = await fetch(`${origin}/no/such/page`);
    expect(response.status).toBe(404);
    const html = await response.text();
    expect(html).toContain('data-testid="page-not-found"');
    expect(html).toContain('data-route="not-found"');
    expect(allDisposed()).toBe(true);
  });

  it('вход и настройки из cookie — разметка вошедшего, в теме и на языке пользователя', async () => {
    const origin = await serve(handle);
    const response = await fetch(`${origin}/users?page=2`, {
      headers: {
        cookie: cookies({
          'app-demo:session': { login: 'admin' },
          'app-demo:settings': { v: 0, data: { theme: 'dark', lang: 'en' } },
        }),
      },
    });
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<title>App demo — SSR</title>');
    // Скрипт темы несёт выбор пользователя: тёмный первый кадр до скриптов приложения.
    expect(html).toContain(`<script nonce="${NONCE}">(function(){var p="dark";`);
    expect(html).toContain('data-auth="authenticated"');
    expect(html).toContain('data-page="2"');
    expect(html).toContain('Ada (administrator)');
    // Токены в HTML не уходят: в снимке пользователь и признак входа.
    expect(html).not.toContain('demo-token');
    const snapshot = snapshotOf(html);
    expect(snapshot?.model).toMatchObject({
      profile: { login: 'admin' },
      filters: { page: 1 },
      settings: { theme: 'dark', lang: 'en' },
    });
    expect(allDisposed()).toBe(true);
  });
});
