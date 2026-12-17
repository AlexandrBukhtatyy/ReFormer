/**
 * Контейнер приложения — SSR от начала до конца, в Node.
 *
 * Сервер: приложение на запрос (`env.ssr`), первые загрузки сразу после сборки, ожидание
 * `settled({ timeout })`, снимок `snapshot({ for: 'ssr' })` → `serializeSnapshot` в HTML, снятие
 * (`dispose`) отменяет идущие загрузки. Клиент: `readSnapshot` до рендера → приложение с
 * `initialState` → `start()` после монтирования.
 *
 * Что проверяется:
 *
 * - типы листьев (`Date`, `Map`) переживают круг снимок → HTML → клиент;
 * - `</script>` и U+2028 в данных не ломают HTML;
 * - секрет (`ssr: false`) в снимок не попадает;
 * - гидратация не повторяет загрузку, ответ на которую уже в снимке, не будит `watchField`, а
 *   `form.reset()` после неё не стирает данные;
 * - серверная таблица отдаёт загруженную страницу в снимке, клиент её не перезапрашивает;
 * - `settled({ timeout })` отпускает при висящей загрузке, недогруженное уходит в снимок как
 *   `loading` и догружается на клиенте, а `dispose()` отменяет запрос;
 * - два приложения разных запросов идут параллельно и не ждут друг друга;
 * - маршрутизатор: защищённый маршрут без входа — 302 на вход с `next`, адрес без маршрута — 404;
 *   клиент гидратируется с тем же адресом и страницей из него, ничего не записав в историю.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { effect, signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import { readSnapshot, serializeSnapshot } from '../../src/app/snapshot-codec';
import type { AppSnapshot } from '../../src/app/types';
import { authLevel } from '../../src/auth/create-auth';
import type { AuthTransport } from '../../src/auth/token';
import { defineLevel } from '../../src/levels/define-level';
import type { AppEnv, Clock } from '../../src/levels/env';
import { createForm } from '../../src/form/form-bundle';
import { watchField } from '../../src/model/behaviors-value';
import type { Model } from '../../src/model/types';
import { resourceLevel } from '../../src/resource/resource';
import { codecs } from '../../src/router/codecs';
import { routerLevel } from '../../src/router/create-router';
import { memoryHistory } from '../../src/router/history';
import { tableLevel } from '../../src/table/create-table';
import type { TablePage, TableQuery } from '../../src/table/types';
import { flushMicrotasks } from '../test-utils/async';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/**
 * Документ клиента из HTML ответа сервера: только то, что читает `readSnapshot`, — элемент
 * `<script>` по `id`. Граница элемента — первый `</script>`, как у HTML-парсера браузера.
 */
function documentOf(html: string): Pick<Document, 'getElementById'> {
  const removed = new Set<string>();
  return {
    getElementById(id: string) {
      const found = new RegExp(`<script[^>]* id="${id}"[^>]*>([\\s\\S]*?)</script>`).exec(html);
      if (!found || removed.has(id)) return null;
      return {
        localName: 'script',
        textContent: found[1],
        remove: () => void removed.add(id),
      } as unknown as HTMLElement;
    },
  };
}

/** Часы окружения под управлением теста: таймеры срабатывают по `fire()`. */
function manualClock(): Clock & { fire(): void; readonly pending: number } {
  const timers = new Set<() => void>();
  return {
    now: () => 0,
    setTimeout(callback) {
      timers.add(callback);
      return () => void timers.delete(callback);
    },
    fire() {
      const due = [...timers];
      timers.clear();
      for (const callback of due) callback();
    },
    get pending() {
      return timers.size;
    },
  };
}

interface User {
  readonly id: number;
  readonly name: string;
}

/** Уровень сессии: пользователь в снимке, токен — секрет, только на сервере и в devtools. */
const sessionLevel = defineLevel({
  id: 'test/session@1',
  setup(ctx, options: { user: string }) {
    const user = signal(options.user);
    const token = signal(`token-of-${options.user}`);
    ctx.state('user', user);
    ctx.state('token', token, { ssr: false });
    return { user, token };
  },
});

/** Модель демо: адрес с правилом «новая страна — пустой город», даты и словарь заметок. */
const demoModel = () => ({
  userId: 0,
  address: { country: 'ru', city: 'Moscow' },
  profile: { name: '', since: new Date(0) },
  notes: new Map<string, string>(),
});

/** Приложение демо — одно для сервера и клиента. */
function createDemoApp(
  env: Partial<AppEnv>,
  load: (id: number) => Promise<User>,
  initialState?: AppSnapshot
) {
  return createApp({
    model: demoModel(),
    levels: (model) => ({
      session: sessionLevel({ user: 'ann' }),
      user: resourceLevel({ key: () => model.$.userId.value, load }),
    }),
    rules: (app) => {
      watchField(app.model.$.address.country, () => {
        app.model.address.city = '';
      });
    },
    env,
    initialState,
  });
}

describe('SSR — полный цикл', () => {
  it('сервер → снимок в HTML → клиент: типы листьев, без повторной загрузки и реакций', async () => {
    const load = vi.fn(async (id: number): Promise<User> => ({ id, name: `user-${id}` }));
    // Сервер: приложение на запрос.
    const server = createDemoApp({ ssr: true }, load);
    server.model.userId = 7;
    server.model.address.country = 'fi';
    await server.settled({ timeout: 2000 });
    // Город согласован со страной: правило сработало на сервере, как у пользователя.
    expect(server.model.address.city).toBe('');
    server.model.address.city = 'Helsinki';
    server.model.profile.name = 'Ann';
    server.model.profile.since = new Date(Date.UTC(2020, 1, 2));
    server.model.notes = new Map([['greeting', 'Привет</script><script>alert(1)</script> ']]);
    await server.settled();
    expect(load).toHaveBeenCalledTimes(1);

    const snapshot = server.snapshot({ for: 'ssr' });
    expect(snapshot.levels?.session).toEqual({ user: 'ann' });
    const state = serializeSnapshot(snapshot, { nonce: 'n0nce' });
    server.dispose();
    const html = `<div id="root">…</div>${state}<script type="module" src="/client.js"></script>`;
    // Данные не закрыли элемент раньше времени и не несут сырого U+2028.
    expect(state.match(/<\/script>/g)).toHaveLength(1);
    expect(state).not.toContain(' ');
    expect(state).toContain('nonce="n0nce"');

    // Клиент: снимок читается при загрузке модуля, до рендера.
    vi.stubGlobal('document', documentOf(html));
    const initialState = readSnapshot();
    expect(readSnapshot()).toBeUndefined(); // элемент удалён: второе чтение — пусто
    vi.unstubAllGlobals();
    expect(initialState).toBeDefined();

    const client = createDemoApp({}, load, initialState);
    const value = client.model.get();
    expect(value.profile.since).toBeInstanceOf(Date);
    expect(value.profile.since.toISOString()).toBe('2020-02-02T00:00:00.000Z');
    expect(value.notes).toBeInstanceOf(Map);
    expect(value.notes.get('greeting')).toBe('Привет</script><script>alert(1)</script> ');
    expect(value.address).toEqual({ country: 'fi', city: 'Helsinki' });
    // Секрет — свой у клиента, не из снимка.
    expect(client.session.token.value).toBe('token-of-ann');
    expect(client.user.data.value).toEqual({ id: 7, name: 'user-7' });

    // Провайдер после монтирования: загрузка, ответ на которую в снимке, не повторяется.
    client.start();
    await client.settled();
    expect(load).toHaveBeenCalledTimes(1);
    // Гидратация не разбудила правило: город из снимка на месте.
    expect(client.model.address.city).toBe('Helsinki');
    // form.reset() после гидратации возвращает гидрированное, а не начальное.
    const profile = createForm<{ name: string; since: Date }>({ model: client.model.profile });
    profile.form.name.setValue('Bob');
    profile.form.reset();
    expect(client.model.profile.name).toBe('Ann');
    profile.dispose();
    // Правило живо: правка пользователя после гидратации будит его.
    client.model.address.country = 'se';
    await client.settled();
    expect(client.model.address.city).toBe('');
    client.dispose();
  });

  it('серверная таблица: страница в снимке, клиент её не перезапрашивает', async () => {
    const rows = [
      { id: 1, name: 'Ann' },
      { id: 2, name: 'Bob' },
    ];
    const queries: TableQuery[] = [];
    const dataProvider = async (query: TableQuery): Promise<TablePage<User>> => {
      queries.push(query);
      return { rows, total: 2 };
    };
    const tableApp = (initialState?: AppSnapshot) =>
      createApp({
        levels: () => ({
          users: tableLevel({
            dataProvider,
            columns: [{ id: 'name' }],
            getRowKey: (row: User) => row.id,
          }),
        }),
        env: initialState ? {} : { ssr: true },
        initialState,
      });
    const server = tableApp();
    await server.settled({ timeout: 2000 });
    const html = serializeSnapshot(server.snapshot());
    server.dispose();
    expect(queries).toHaveLength(1);

    vi.stubGlobal('document', documentOf(html));
    const client = tableApp(readSnapshot());
    vi.unstubAllGlobals();
    expect(client.users.rows.value.map((row) => row.key)).toEqual(['1', '2']);
    client.start();
    await client.settled();
    expect(queries).toHaveLength(1);
    client.dispose();
  });
});

describe('SSR — таймаут и отмена', () => {
  it('settled({ timeout }) отпускает при висящей загрузке; снимок — loading; dispose отменяет fetch', async () => {
    const clock = manualClock();
    const aborted: string[] = [];
    // Сеть запроса: ответа нет, пока запрос не отменят.
    const fetch = vi.fn(
      (url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            aborted.push(url);
            reject(init.signal!.reason);
          });
        })
    );
    const profileLevel = defineLevel({
      id: 'test/profile@1',
      setup(ctx) {
        return resourceLevel.setup(ctx, {
          load: (_key, { signal: abort }) =>
            ctx.env.fetch('/api/profile', { signal: abort }).then((response) => response.json()),
        });
      },
    });
    const server = createApp({
      levels: () => ({ profile: profileLevel() }),
      env: { ssr: true, clock, fetch: fetch as unknown as typeof globalThis.fetch },
    });
    let released = false;
    const waiting = server.settled({ timeout: 2000 }).then(() => void (released = true));
    await flushMicrotasks(10);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(released).toBe(false);
    clock.fire();
    await waiting;

    const snapshot = server.snapshot();
    expect(snapshot.levels?.profile).toMatchObject({
      state: { status: 'loading' },
      request: { answered: false },
    });
    server.dispose();
    expect(aborted).toEqual(['/api/profile']);

    // Клиент догружает недогруженное при старте.
    const load = vi.fn(async () => ({ name: 'Ann' }));
    const clientLevel = defineLevel({
      id: 'test/profile@1',
      setup: (ctx) => resourceLevel.setup(ctx, { load }),
    });
    const client = createApp({
      levels: () => ({ profile: clientLevel() }),
      initialState: snapshot,
    });
    expect(client.profile.status.value).toBe('loading');
    client.start();
    await client.settled();
    expect(load).toHaveBeenCalledTimes(1);
    expect(client.profile.data.value).toEqual({ name: 'Ann' });
    client.dispose();
  });

  it('работа затихла раньше таймаута — таймер снят; без таймаута — обычное ожидание', async () => {
    const clock = manualClock();
    const app = createApp({ env: { ssr: true, clock } });
    await app.settled({ timeout: 2000 });
    expect(clock.pending).toBe(0);
    await app.settled();
    app.dispose();
  });

  it('dispose отменяет первую загрузку уровня: сигнал onLoad', async () => {
    const signals: AbortSignal[] = [];
    const fetchingLevel = defineLevel({
      id: 'test/fetching@1',
      setup(ctx) {
        ctx.onLoad(({ signal: abort }) => {
          signals.push(abort);
          return ctx.env.fetch('/api/data', { signal: abort }).catch(() => undefined);
        });
        return {};
      },
    });
    const fetch = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) =>
          init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
        )
    );
    const app = createApp({
      levels: () => ({ data: fetchingLevel() }),
      env: { ssr: true, fetch: fetch as unknown as typeof globalThis.fetch },
    });
    expect(signals.map((abort) => abort.aborted)).toEqual([false]);
    app.dispose();
    expect(signals.map((abort) => abort.aborted)).toEqual([true]);
    await expect(fetch.mock.results[0]!.value).rejects.toBeDefined();
  });
});

describe('SSR — два запроса параллельно', () => {
  it('у каждого приложения свои сеть, данные и снимок; висящий запрос одного не держит другое', async () => {
    const fetchFor = (name: string | null) =>
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((resolve, reject) => {
            if (name === null) {
              init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
              return;
            }
            resolve({ json: async () => ({ name }) } as Response);
          })
      );
    const meLevel = defineLevel({
      id: 'test/me@1',
      setup: (ctx) =>
        resourceLevel.setup(ctx, {
          load: (_key, { signal: abort }) =>
            ctx.env.fetch('/api/me', { signal: abort }).then((response) => response.json()),
        }),
    });
    const request = (fetch: ReturnType<typeof fetchFor>) =>
      createApp({
        model: { path: '/' },
        levels: () => ({ me: meLevel() }),
        env: { ssr: true, fetch: fetch as unknown as typeof globalThis.fetch },
      });
    const hanging = request(fetchFor(null));
    const ann = request(fetchFor('ann'));
    const bob = request(fetchFor('bob'));
    await Promise.all([ann.settled(), bob.settled()]);
    expect(ann.snapshot().levels?.me).toMatchObject({ state: { data: { name: 'ann' } } });
    expect(bob.snapshot().levels?.me).toMatchObject({ state: { data: { name: 'bob' } } });
    expect(hanging.me.status.value).toBe('loading');
    for (const app of [hanging, ann, bob]) app.dispose();
  });

  it('модель приложения запроса — своя: правка одного не видна другому', () => {
    const snapshot: AppSnapshot = { v: 1, model: { user: { since: new Date(0) } } };
    const make = () =>
      createApp({ model: { user: { since: new Date(1) } }, initialState: snapshot }) as unknown as {
        model: Model<{ user: { since: Date } }>;
      };
    const first = make();
    const second = make();
    first.model.user.since.setFullYear(2000);
    expect(second.model.user.since.getFullYear()).toBe(1970);
  });
});

describe('SSR — маршрутизатор: 302 и 404', () => {
  const routes = [
    { name: 'home', path: '/' },
    { name: 'login', path: '/login' },
    { name: 'orders', path: '/orders', meta: { auth: true } },
  ] as const;

  /** Сеть запроса: сессия по cookie — пользователь или 401. */
  const fetchWith =
    (cookie: string | null): typeof fetch =>
    async () =>
      cookie
        ? new Response(JSON.stringify({ id: 1, name: cookie }), { status: 200 })
        : new Response(null, { status: 401 });

  const transport: AuthTransport<User> = {
    login: async () => ({ session: {} }),
    restore: async (call) => {
      const response = await call.fetch('/api/auth/session', { signal: call.signal });
      return response.ok ? { session: {}, user: (await response.json()) as User } : null;
    },
  };

  /** Приложение запроса и клиента: вход, маршрутизатор и страница списка в адресе. */
  const routedApp = (url: string, cookie: string | null, initialState?: AppSnapshot) =>
    createApp({
      model: { filters: { page: 0 } },
      levels: () => ({
        auth: authLevel({ transport, channel: null }),
        router: routerLevel({ routes, history: memoryHistory(url) }),
      }),
      rules: (app) => {
        app.router.bindQuery('page', app.model.$.filters.page, codecs.int, { default: 0 });
      },
      env: { ssr: !initialState, fetch: fetchWith(cookie) },
      initialState,
    });

  /** Ответ сервера: 302 на адрес защиты, 404 без маршрута, иначе 200 с HTML. */
  async function respond(url: string, cookie: string | null) {
    const app = routedApp(url, cookie);
    await app.ready;
    await app.settled({ timeout: 2000 });
    const location = app.router.redirect.value;
    const status = location ? 302 : app.router.notFound.value ? 404 : 200;
    const html = status === 200 ? serializeSnapshot(app.snapshot()) : '';
    app.dispose();
    return { status, location, html };
  }

  it('защищённый маршрут без входа — 302 на вход с next; адрес без маршрута — 404', async () => {
    expect(await respond('https://shop.test/orders?page=2', null)).toMatchObject({
      status: 302,
      location: '/login?next=%2Forders%3Fpage%3D2',
    });
    expect(await respond('/nope', 'ann')).toMatchObject({ status: 404, location: null });
    expect(await respond('/', null)).toMatchObject({ status: 200, location: null });
  });

  it('вошедший — 200 со страницей из адреса; клиент гидратируется без записи в адрес', async () => {
    const { status, html } = await respond('/orders?page=3', 'ann');
    expect(status).toBe(200);

    vi.stubGlobal('document', documentOf(html));
    const client = routedApp('/orders?page=3', 'ann', readSnapshot());
    vi.unstubAllGlobals();
    expect(client.model.filters.page).toBe(3);
    expect(client.auth.user.value).toEqual({ id: 1, name: 'ann' });
    const seen: string[] = [];
    const stop = effect(() => void seen.push(client.router.location.value.search));
    client.start();
    await client.settled();
    expect(seen).toEqual(['?page=3']);
    expect(client.router.pathname.value).toBe('/orders');
    expect(client.router.redirect.value).toBeNull();
    stop();
    client.dispose();
  });
});
