/**
 * Адаптеры истории маршрутизатора: история браузера, хеш и память.
 *
 * Адаптер не трогает платформу при создании: адрес читается вызовом `location()`, подписка — в
 * `listen` (маршрутизатор подписывается при старте). Поэтому адаптер браузера можно создать при
 * сборке приложения, а на сервере и в тестах история живёт в памяти — `memoryHistory(url)`.
 *
 * @module router/history
 */

import { parsePath } from './routes';
import type { HistoryAdapter, RouterLocation } from './token';

/** Запись истории браузера: номер записи (сдвиг для «назад») и состояние навигации. */
interface Entry {
  readonly i: number;
  readonly s?: unknown;
}

/** Отметка адаптера в записи истории браузера; запись без отметки — `undefined`. */
const stamp = (): Entry | undefined => {
  const state = history.state as Partial<Entry> | null;
  return typeof state?.i === 'number' ? (state as Entry) : undefined;
};

/**
 * История браузера: адрес страницы — строка `read()`, адрес записи — `href(path)`.
 *
 * Номер записи лежит в её состоянии: «назад» и «вперёд» знают сдвиг, и блокировка навигации может
 * вернуть запись. Своё состояние навигации (`navigate(to, { state })`) лежит рядом.
 */
function domHistory(read: () => string, href: (path: string) => string): HistoryAdapter {
  let index: number | undefined;
  const current = (): number => (index ??= stamp()?.i ?? 0);
  const write = (method: 'pushState' | 'replaceState', path: string, state: unknown, at: number) =>
    history[method]({ i: at, s: state } satisfies Entry, '', href(path));
  const adapter: HistoryAdapter = {
    location: () => ({ ...parsePath(read()), state: stamp()?.s }),
    push: (path, state) => write('pushState', path, state, (index = current() + 1)),
    replace: (path, state) => write('replaceState', path, state, current()),
    go: (delta) => history.go(delta),
    listen(listener) {
      // Запись, с которой начато приложение, без отметки: «назад» на неё не узнал бы сдвиг.
      if (!stamp()) history.replaceState({ i: current(), s: history.state } satisfies Entry, '');
      const onPop = (): void => {
        const at = stamp()?.i;
        const delta = at === undefined ? 0 : at - current();
        if (at !== undefined) index = at;
        listener(adapter.location(), delta);
      };
      addEventListener('popstate', onPop);
      return () => removeEventListener('popstate', onPop);
    },
    createHref: href,
  };
  return adapter;
}

/**
 * История браузера (`history.pushState`): адрес приложения — путь страницы.
 *
 * @param options - `base` — путь, под которым приложение лежит на сайте (`/app`): адреса
 *   приложения — без него, ссылки (`href`) и записи истории — с ним.
 * @returns Адаптер истории.
 *
 * @example
 * ```typescript
 * routerLevel({ routes, history: browserHistory({ base: '/app' }) });
 * ```
 *
 * @group Router
 */
export function browserHistory(options: { readonly base?: string } = {}): HistoryAdapter {
  const base = (options.base ?? '').replace(/\/+$/, '');
  return domHistory(
    () => {
      const { pathname, search, hash } = location;
      const inside = pathname === base || pathname.startsWith(`${base}/`);
      return (inside ? pathname.slice(base.length) || '/' : pathname) + search + hash;
    },
    (path) => base + path
  );
}

/**
 * История в якоре адреса (`/#/users?page=2`): для хостинга без настройки сервера под адреса
 * приложения. Ссылки — `#/путь`.
 *
 * @returns Адаптер истории.
 *
 * @example
 * ```typescript
 * routerLevel({ routes, history: hashHistory() });
 * ```
 *
 * @group Router
 */
export function hashHistory(): HistoryAdapter {
  return domHistory(
    () => location.hash.slice(1) || '/',
    (path) => `#${path}`
  );
}

/**
 * История в памяти: сервер (адрес запроса) и тесты. `back()` и `go` идут по записям и сообщают
 * подписчикам, как «назад» браузера.
 *
 * @param url - Начальный адрес: путь (`/users?page=2`) или полный адрес запроса
 *   (`https://example.com/users`). По умолчанию `/`.
 * @returns Адаптер истории.
 *
 * @example
 * ```typescript
 * // Сервер: адрес запроса.
 * routerLevel({ routes, history: memoryHistory(request.url) });
 * ```
 *
 * @group Router
 */
export function memoryHistory(url = '/'): HistoryAdapter {
  const { pathname, search, hash } = new URL(url, 'http://localhost');
  const entries: RouterLocation[] = [{ pathname, search, hash }];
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
    createHref: (path) => path,
  };
}
