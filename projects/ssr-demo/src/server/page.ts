/**
 * Общая часть сервера для React и Vue: приложение на запрос, ответ защиты маршрута, части документа
 * вокруг разметки и заголовки ответа. Фреймворк только рисует дерево между частями.
 *
 * Цикл запроса:
 *
 * 1. Новое приложение `createDemoApp`: история в памяти по адресу запроса, хранилище на cookie,
 *    `env.ssr`, настройки из cookie — разметка сразу в теме и на языке пользователя.
 * 2. `await app.settled({ timeout })` — восстановление входа и словарь; висящая загрузка ответ не
 *    держит.
 * 3. `router.redirect` → 302 (защищённый маршрут без входа), `router.notFound` → 404.
 * 4. Рендер фреймворка, затем снимок `serializeSnapshot` с `nonce` — в конце документа.
 * 5. `app.dispose()` — после ответа: отмена загрузок, снятие уровней.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { serializeSnapshot } from '@reformer/core/app';
import { memoryHistory } from '@reformer/core/router';
import { createDemoApp, readStoredSettings, type DemoApp } from 'app-demo';
import { cookieStorage, requestCookies } from '../cookie-storage';

/** Страница для обработчика запроса: шаблон, `nonce` и клиентский вход. */
export interface PageOptions {
  /**
   * HTML страницы после `transformIndexHtml` Vite, с заглушками `<!--app-lang-->`,
   * `<!--app-title-->`, `<!--app-head-->`, `<!--app-html-->` и `<!--app-tail-->`.
   */
  readonly template: string;
  /** CSP-`nonce` ответа: им помечены встроенные скрипты страницы. */
  readonly nonce: string;
  /** Адрес клиентского входа фреймворка. */
  readonly entry: string;
  /** Предел ожидания загрузок уровней, мс. По умолчанию {@link SETTLE_TIMEOUT}. */
  readonly timeout?: number;
}

/** Обработчик запроса страницы — серверный вход фреймворка. */
export type PageHandler = (
  request: IncomingMessage,
  response: ServerResponse,
  page: PageOptions
) => Promise<void>;

/** Сколько сервер ждёт загрузок уровней, мс: висящая загрузка не вешает ответ. */
export const SETTLE_TIMEOUT = 2000;

/** Приложение запроса или ответ защиты маршрута. */
export type PreparedPage =
  | { readonly kind: 'redirect'; readonly location: string }
  | { readonly kind: 'page'; readonly app: DemoApp; readonly status: 200 | 404 };

/**
 * Собрать приложение запроса и дождаться первых загрузок. Переход защиты маршрута снимает
 * приложение сразу: рисовать нечего.
 *
 * @param request - Запрос: адрес и cookie.
 * @param response - Ответ: `Set-Cookie`, если уровень что-то запишет.
 * @param timeout - Предел ожидания загрузок, мс.
 * @returns Переход или приложение со статусом ответа. Приложение снимает вызвавший — после ответа.
 */
export async function preparePage(
  request: IncomingMessage,
  response: ServerResponse,
  timeout = SETTLE_TIMEOUT
): Promise<PreparedPage> {
  // Запись до заголовков ответа уходит в Set-Cookie; после них её уже некуда передать.
  const storage = cookieStorage(
    requestCookies(request.headers.cookie, (cookie) => {
      if (!response.headersSent) response.appendHeader('Set-Cookie', cookie);
    })
  );
  // Приложение — на запрос: синглтон модуля делил бы вход одного пользователя со всеми.
  const app = createDemoApp({
    history: memoryHistory(request.url ?? '/'),
    storage,
    env: { ssr: true },
    // persist на сервере хранилище не читает: настройки — из cookie до сборки.
    settings: readStoredSettings(storage),
    // Сессию «сервер» читает из cookie сразу: задержка сети здесь не нужна.
    latency: 0,
    authChannel: null,
  });
  // settled ждёт и ready (первые загрузки уровней) и не отклоняется: ошибки — в уровнях.
  await app.settled({ timeout });
  // Защита маршрута на сервере не переходит, а выставляет redirect: ответ — 302 на него. Адрес
  // ответа — ссылка истории (`href`): под memoryHistory(url, { base }) она идёт с базой сайта.
  const redirect = app.router.redirect.value;
  if (redirect !== null) {
    const location = app.router.href(redirect);
    app.dispose();
    return { kind: 'redirect', location };
  }
  return { kind: 'page', app, status: app.router.notFound.value ? 404 : 200 };
}

/**
 * Ответ защиты маршрута: 302 на вход с `next` или на страницу, куда защита увела.
 *
 * @param response - Ответ.
 * @param location - Адрес от корня сайта (`router.href(router.redirect.value)`).
 */
export function sendRedirect(response: ServerResponse, location: string): void {
  response.statusCode = 302;
  response.setHeader('Location', location);
  response.setHeader('Cache-Control', 'private, no-store');
  response.end();
}

/**
 * Политика CSP страницы: встроенные скрипты — только с `nonce` ответа (скрипт темы, снимок,
 * преамбула React Refresh), остальное — со своего источника.
 *
 * @param nonce - `nonce` ответа.
 * @returns Значение заголовка `Content-Security-Policy`.
 */
export function contentSecurityPolicy(nonce: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/**
 * Заголовки HTML-ответа: статус, CSP с `nonce`, без кэша общего пользования — страница несёт
 * пользователя.
 *
 * @param response - Ответ.
 * @param status - 200 или 404.
 * @param nonce - `nonce` ответа.
 */
export function writeHtmlHead(response: ServerResponse, status: number, nonce: string): void {
  response.statusCode = status;
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  response.setHeader('Content-Security-Policy', contentSecurityPolicy(nonce));
  response.setHeader('Cache-Control', 'private, no-store');
  response.setHeader('Vary', 'Cookie');
}

/** Текст для HTML: `&` и `<`. */
const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** Документ вокруг разметки приложения. */
export interface DocumentParts {
  /** Начало документа до разметки: `<html lang>`, скрипт темы, клиентский вход. */
  readonly head: string;
  /**
   * Конец документа после разметки: снимок приложения. Функция — снимок берётся, когда рендер
   * закончился: у потокового рендера — в конце потока.
   */
  tail(): string;
}

/**
 * Части документа вокруг разметки приложения.
 *
 * - `<html lang>` — язык приложения: на клиенте словарь этого языка грузится до гидратации.
 * - Скрипт против мигания темы (`theme.inlineScript()`) с `nonce`: до первой отрисовки ставит класс
 *   `dark` на `<html>`. Уровень темы помнит выбор в настройках модели, а их сервер прочёл из
 *   cookie, поэтому скрипт несёт выбор пользователя; «как в системе» он спрашивает у браузера.
 * - Снимок `serializeSnapshot(app.snapshot({ for: 'ssr' }), { nonce })` — в конце документа.
 *
 * @param app - Приложение запроса.
 * @param page - Шаблон, `nonce` и клиентский вход.
 * @returns Начало и конец документа.
 */
export function documentParts(app: DemoApp, page: PageOptions): DocumentParts {
  const { nonce } = page;
  const [before = '', after = ''] = page.template.split('<!--app-html-->');
  const head = before
    .replace('<!--app-lang-->', app.language.code.value)
    .replace('<!--app-title-->', escapeHtml(app.language.t('app.title')))
    .replace(
      '<!--app-head-->',
      `<script nonce="${nonce}">${app.theme.inlineScript()}</script>` +
        `<script type="module" nonce="${nonce}" src="${page.entry}"></script>`
    );
  return {
    head,
    tail: () =>
      after.replace('<!--app-tail-->', serializeSnapshot(app.snapshot({ for: 'ssr' }), { nonce })),
  };
}
