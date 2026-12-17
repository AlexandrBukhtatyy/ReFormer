/**
 * Адаптеры истории маршрутизатора: история браузера, хеш и память.
 *
 * Адаптер не трогает платформу при создании: адрес читается вызовом `location()`, подписка — в
 * `listen` (маршрутизатор подписывается при старте). Поэтому адаптер браузера можно создать при
 * сборке приложения, а на сервере и в тестах история живёт в памяти — `memoryHistory(url)`.
 *
 * Голых глобалов `history`, `location` и `addEventListener` адаптер браузера не читает: окно он
 * берёт из опции `window` (маршрутизатор без своей истории передаёт окно документа окружения),
 * иначе — `globalThis.window` на момент вызова. Без окна вызов — ошибка с кодом `NO_WINDOW`, а не
 * `ReferenceError` посреди навигации.
 *
 * @module router/history
 */

import { canReadNodeEnvironment } from '../runtime-environment';
import { parsePath } from './routes';
import type { HistoryAdapter, RouterLocation } from './token';

/** Запись истории браузера: номер записи (сдвиг для «назад») и состояние навигации. */
interface Entry {
  readonly i: number;
  readonly s?: unknown;
}

/**
 * Окно страницы, если оно есть. Через `globalThis`: в воркере и на сервере окна нет, и чтение
 * голого `window` бросило бы `ReferenceError`.
 *
 * @internal
 */
export const pageWindow = (): Window | undefined => (globalThis as { window?: Window }).window;

/** Окна нет: в production — код, в разработке — подсказка. */
function noWindow(): never {
  let message = 'NO_WINDOW';
  if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
    message += ': нет окна (сервер, воркер, тест без DOM) — нужна memoryHistory(url)';
  }
  throw new Error(`[@reformer/core/router] ${message}`);
}

/**
 * История браузера: адрес страницы — строка `read(location)`, адрес записи — `href(path)`.
 *
 * Номер записи лежит в её состоянии: «назад» и «вперёд» знают сдвиг, и блокировка навигации может
 * вернуть запись. Своё состояние навигации (`navigate(to, { state })`) лежит рядом.
 */
function domHistory(
  view: Window | undefined,
  read: (location: Location) => string,
  href: (path: string) => string
): HistoryAdapter {
  // Окно — из опции, иначе окно страницы на момент вызова.
  const page = (): Window => view ?? pageWindow() ?? noWindow();
  /** Отметка адаптера в текущей записи; запись без отметки — `undefined`. */
  const stamp = (): Entry | undefined => {
    const state = page().history.state as Partial<Entry> | null;
    return typeof state?.i === 'number' ? (state as Entry) : undefined;
  };
  let index: number | undefined;
  const current = (): number => (index ??= stamp()?.i ?? 0);
  const write = (method: 'pushState' | 'replaceState', path: string, state: unknown, at: number) =>
    page().history[method]({ i: at, s: state } satisfies Entry, '', href(path));
  const adapter: HistoryAdapter = {
    location: () => ({ ...parsePath(read(page().location)), state: stamp()?.s }),
    push: (path, state) => write('pushState', path, state, (index = current() + 1)),
    replace: (path, state) => write('replaceState', path, state, current()),
    go: (delta) => page().history.go(delta),
    listen(listener) {
      const target = page();
      // Запись, с которой начато приложение, без отметки: «назад» на неё не узнал бы сдвиг.
      if (!stamp()) {
        target.history.replaceState({ i: current(), s: target.history.state } satisfies Entry, '');
      }
      const onPop = (): void => {
        const at = stamp()?.i;
        const delta = at === undefined ? 0 : at - current();
        if (at !== undefined) index = at;
        listener(adapter.location(), delta);
      };
      target.addEventListener('popstate', onPop);
      return () => target.removeEventListener('popstate', onPop);
    },
    createHref: href,
  };
  return adapter;
}

/**
 * История браузера (`history.pushState`): адрес приложения — путь страницы.
 *
 * @param options - `base` — путь, под которым приложение лежит на сайте (`/app`): адреса
 *   приложения — без него, ссылки (`href`) и записи истории — с ним. `window` — окно с историей
 *   (окно `iframe`, окно тестовой среды); по умолчанию — `globalThis.window` на момент вызова.
 * @returns Адаптер истории: при создании окна не трогает, вызов без окна — ошибка `NO_WINDOW`.
 *
 * @example
 * ```typescript
 * routerLevel({ routes, history: browserHistory({ base: '/app' }) });
 * ```
 *
 * @group Router
 */
export function browserHistory(
  options: { readonly base?: string; readonly window?: Window } = {}
): HistoryAdapter {
  const base = trimBase(options.base);
  return domHistory(
    options.window,
    ({ pathname, search, hash }) => underBase(base, pathname) + search + hash,
    (path) => base + path
  );
}

/** База без косой черты в конце: `/app/` и `/app` — одно. */
const trimBase = (base = ''): string => base.replace(/\/+$/, '');

/** Путь страницы → адрес приложения: база снимается; путь вне базы остаётся как есть. */
function underBase(base: string, pathname: string): string {
  const inside = pathname === base || pathname.startsWith(`${base}/`);
  return inside ? pathname.slice(base.length) || '/' : pathname;
}

/**
 * История в якоре адреса (`/#/users?page=2`): для хостинга без настройки сервера под адреса
 * приложения. Ссылки — `#/путь`.
 *
 * @param options - `window` — окно с историей; по умолчанию — `globalThis.window` на момент
 *   вызова.
 * @returns Адаптер истории: при создании окна не трогает, вызов без окна — ошибка `NO_WINDOW`.
 *
 * @example
 * ```typescript
 * routerLevel({ routes, history: hashHistory() });
 * ```
 *
 * @group Router
 */
export function hashHistory(options: { readonly window?: Window } = {}): HistoryAdapter {
  return domHistory(
    options.window,
    (location) => location.hash.slice(1) || '/',
    (path) => `#${path}`
  );
}

/**
 * История в памяти: сервер (адрес запроса) и тесты. `back()` и `go` идут по записям и сообщают
 * подписчикам, как «назад» браузера.
 *
 * @param url - Начальный адрес: путь (`/users?page=2`) или полный адрес запроса
 *   (`https://example.com/users`). По умолчанию `/`.
 * @param options - `base` — путь, под которым приложение лежит на сайте (`/app`), как у
 *   {@link browserHistory} на клиенте: из адреса запроса база снимается, ссылки (`href`) — с ней.
 *   Ответ сервера на защиту маршрута — `Location: router.href(router.redirect.value)`.
 * @returns Адаптер истории.
 *
 * @example
 * ```typescript
 * // Сервер: адрес запроса; приложение лежит под /app — как browserHistory({ base: '/app' }).
 * routerLevel({ routes, history: memoryHistory(request.url, { base: '/app' }) });
 * ```
 *
 * @group Router
 */
export function memoryHistory(url = '/', options: { readonly base?: string } = {}): HistoryAdapter {
  const base = trimBase(options.base);
  const { pathname, search, hash } = new URL(url, 'http://localhost');
  const entries: RouterLocation[] = [{ pathname: underBase(base, pathname), search, hash }];
  let index = 0;
  const listeners = new Set<(location: RouterLocation, delta: number) => void>();
  return {
    location: () => entries[index]!,
    push(path, state) {
      entries.splice(++index, entries.length, { ...parsePath(path), state });
    },
    replace(path, state) {
      entries[index] = { ...parsePath(path), state };
    },
    go(delta) {
      const next = Math.max(0, Math.min(entries.length - 1, index + delta));
      const moved = next - index;
      index = next;
      if (moved) for (const listener of [...listeners]) listener(entries[index]!, moved);
    },
    listen(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    createHref: (path) => base + path,
  };
}
