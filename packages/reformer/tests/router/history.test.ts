/**
 * Адаптеры истории: память (сервер, тесты), история браузера и хеш — на подделке окна.
 *
 * Подделка окна держит записи истории со состоянием, как браузер: `pushState` и `replaceState`
 * меняют адрес без события, `go` двигает текущую запись и сообщает `popstate` на микротаске.
 * Среда теста — node без DOM: голых глобалов `history`, `location` и `addEventListener` здесь
 * нет, и адаптер браузера находит подделку только как `window` — глобальный или из опции. Те же
 * адаптеры в окне happy-dom без подделок — history.dom.test.ts.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserHistory, hashHistory, memoryHistory } from '../../src/router/history';
import type { RouterLocation } from '../../src/router/token';
import { flushMicrotasks } from '../test-utils/async';

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * Окно браузера: записи истории, адрес и `popstate`. `global` — сделать его окном страницы
 * (`globalThis.window`); иначе его передают адаптеру опцией `window`.
 */
function fakeWindow(start: string, global = true) {
  const entries: { url: URL; state: unknown }[] = [
    { url: new URL(start, 'https://site.test'), state: null },
  ];
  let index = 0;
  const listeners = new Set<() => void>();
  const at = () => entries[index]!;
  const location = {
    get pathname() {
      return at().url.pathname;
    },
    get search() {
      return at().url.search;
    },
    get hash() {
      return at().url.hash;
    },
  };
  const history = {
    get state() {
      return at().state;
    },
    pushState(state: unknown, _title: string, url?: string) {
      const next = new URL(url ?? at().url, at().url);
      entries.splice(++index, entries.length, { url: next, state });
    },
    replaceState(state: unknown, _title: string, url?: string) {
      entries[index] = { url: new URL(url ?? at().url, at().url), state };
    },
    go(delta: number) {
      index = Math.max(0, Math.min(entries.length - 1, index + delta));
      queueMicrotask(() => {
        for (const listener of [...listeners]) listener();
      });
    },
  };
  const view = {
    location,
    history,
    addEventListener(type: string, listener: () => void) {
      if (type === 'popstate') listeners.add(listener);
    },
    removeEventListener(type: string, listener: () => void) {
      if (type === 'popstate') listeners.delete(listener);
    },
  } as unknown as Window;
  if (global) vi.stubGlobal('window', view);
  return {
    view,
    history,
    get href() {
      const { url } = at();
      return url.pathname + url.search + url.hash;
    },
    get length() {
      return entries.length;
    },
    get listeners() {
      return listeners.size;
    },
    /** Ссылка на адрес без отметки адаптера: запись, открытая не через историю приложения. */
    open(url: string) {
      history.pushState(null, '', url);
    },
  };
}

describe('memoryHistory', () => {
  it('адрес из пути или полного адреса запроса', () => {
    expect(memoryHistory().location()).toEqual({ pathname: '/', search: '', hash: '' });
    expect(memoryHistory('https://example.com/users?page=2#top').location()).toEqual({
      pathname: '/users',
      search: '?page=2',
      hash: '#top',
    });
  });

  it('push и replace без события; go сообщает сдвиг и не выходит за края', () => {
    const history = memoryHistory('/a');
    const events: [RouterLocation, number][] = [];
    const stop = history.listen((location, delta) => events.push([location, delta]));
    history.push('/b?x=1', { from: 'a' });
    history.push('/c');
    history.replace('/d#h');
    expect(events).toEqual([]);
    expect(history.location()).toEqual({
      pathname: '/d',
      search: '',
      hash: '#h',
      state: undefined,
    });
    history.go(-1);
    expect(events).toEqual([
      [{ pathname: '/b', search: '?x=1', hash: '', state: { from: 'a' } }, -1],
    ]);
    history.go(-5);
    expect(history.location().pathname).toBe('/a');
    expect(events.at(-1)?.[1]).toBe(-1);
    history.go(-1);
    expect(events).toHaveLength(2);
    history.push('/e');
    history.go(1);
    expect(history.location().pathname).toBe('/e');
    stop();
    history.go(-1);
    expect(events).toHaveLength(2);
    expect(history.createHref('/x')).toBe('/x');
  });

  it('base: адрес запроса — без базы, ссылки — с ней, как у browserHistory', () => {
    const history = memoryHistory('https://example.com/app/users?page=2#top', { base: '/app/' });
    expect(history.location()).toEqual({ pathname: '/users', search: '?page=2', hash: '#top' });
    expect(history.createHref('/login?next=%2Fusers')).toBe('/app/login?next=%2Fusers');
    expect(memoryHistory('/app', { base: '/app' }).location().pathname).toBe('/');
    // Адрес вне базы и база-префикс другого сегмента (`/application`) остаются как есть.
    expect(memoryHistory('/other', { base: '/app' }).location().pathname).toBe('/other');
    expect(memoryHistory('/application', { base: '/app' }).location().pathname).toBe(
      '/application'
    );
  });
});

describe('browserHistory', () => {
  it('создание не трогает окно; адрес — без базы сайта, ссылки и записи — с ней', () => {
    const history = browserHistory({ base: '/app/' });
    const window = fakeWindow('/app/users?page=2#top');
    expect(history.location()).toEqual({
      pathname: '/users',
      search: '?page=2',
      hash: '#top',
      state: undefined,
    });
    expect(history.createHref('/users/7')).toBe('/app/users/7');
    history.push('/users/7', { tab: 1 });
    expect(window.href).toBe('/app/users/7');
    expect(history.location().state).toEqual({ tab: 1 });
    history.replace('/');
    expect(window.href).toBe('/app/');
    expect(history.location().pathname).toBe('/');
    expect(window.length).toBe(2);
  });

  it('адрес вне базы — как есть; без базы — путь страницы; сама база — корень', () => {
    fakeWindow('/other');
    expect(browserHistory({ base: '/app' }).location().pathname).toBe('/other');
    expect(browserHistory().location().pathname).toBe('/other');
    fakeWindow('/app');
    expect(browserHistory({ base: '/app' }).location().pathname).toBe('/');
  });

  it('запись с отметкой адаптера не перезаписывается при подписке', () => {
    fakeWindow('/a');
    const first = browserHistory();
    first.push('/b', { tab: 2 });
    const second = browserHistory();
    const replaceState = vi.spyOn(window.history, 'replaceState');
    second.listen(() => {});
    expect(replaceState).not.toHaveBeenCalled();
    expect(second.location().state).toEqual({ tab: 2 });
  });

  it('«назад» и «вперёд» сообщают сдвиг по номеру записи; отписка снимает слушатель', async () => {
    const window = fakeWindow('/a');
    const history = browserHistory();
    const events: [string, number][] = [];
    const stop = history.listen((location, delta) => events.push([location.pathname, delta]));
    expect(window.listeners).toBe(1);
    history.push('/b');
    history.push('/c');
    history.go(-2);
    await flushMicrotasks();
    expect(events).toEqual([['/a', -2]]);
    history.go(1);
    await flushMicrotasks();
    expect(events).toEqual([
      ['/a', -2],
      ['/b', 1],
    ]);
    stop();
    expect(window.listeners).toBe(0);
  });

  it('переход на запись без отметки адаптера и с неё — сдвиг неизвестен (0)', async () => {
    const window = fakeWindow('/a');
    const history = browserHistory();
    const events: [string, number][] = [];
    history.listen((location, delta) => events.push([location.pathname, delta]));
    window.open('/b');
    history.go(-1);
    await flushMicrotasks();
    history.go(1);
    await flushMicrotasks();
    expect(events).toEqual([
      ['/a', 0],
      ['/b', 0],
    ]);
  });

  it('отметка первой записи сохраняет её прежнее состояние', () => {
    const window = fakeWindow('/a');
    window.history.replaceState({ foreign: true }, '');
    const adapter = browserHistory();
    adapter.listen(() => {});
    expect(adapter.location().state).toEqual({ foreign: true });
    expect(window.href).toBe('/a');
  });
});

describe('окно истории', () => {
  it('адаптер при создании окна не трогает; вызов без окна — ошибка NO_WINDOW, а не ReferenceError', () => {
    const browser = browserHistory();
    const hash = hashHistory();
    expect(() => browser.location()).toThrow(
      /\[@reformer\/core\/router\] NO_WINDOW: .*memoryHistory/
    );
    expect(() => hash.push('/users')).toThrow(/NO_WINDOW/);
    expect(() => browser.listen(() => {})).toThrow(/NO_WINDOW/);
  });

  it('в production — только код', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => browserHistory().go(-1)).toThrow(/^\[@reformer\/core\/router\] NO_WINDOW$/);
  });

  it('окно из опции — без окна страницы; окно страницы берётся на момент вызова', async () => {
    const own = fakeWindow('/own/users', false);
    const browser = browserHistory({ base: '/own', window: own.view });
    const events: number[] = [];
    browser.listen((_location, delta) => events.push(delta));
    expect(own.listeners).toBe(1);
    expect(browser.location().pathname).toBe('/users');
    browser.push('/users/7');
    expect(own.href).toBe('/own/users/7');
    own.history.go(-1);
    await flushMicrotasks();
    expect(events).toEqual([-1]);
    const hash = hashHistory({ window: own.view });
    hash.replace('/tab');
    expect(own.href).toBe('/own/users#/tab');

    // Адаптер без опции, созданный до окна страницы, находит его при вызове.
    const late = browserHistory();
    const page = fakeWindow('/page');
    expect(late.location().pathname).toBe('/page');
    expect(page.length).toBe(1);
  });
});

describe('hashHistory', () => {
  it('адрес — в якоре, ссылки — #/путь; пустой якорь — корень', () => {
    const window = fakeWindow('/index.html');
    const history = hashHistory();
    expect(history.location().pathname).toBe('/');
    history.push('/users?page=2');
    expect(window.href).toBe('/index.html#/users?page=2');
    expect(history.location()).toEqual({
      pathname: '/users',
      search: '?page=2',
      hash: '',
      state: undefined,
    });
    expect(history.createHref('/users')).toBe('#/users');
  });
});
