/**
 * Контейнер приложения — снимок и гидратация.
 *
 * Снимок — значения модели, состояние уровней (`ctx.state`) и локальных уровней с ключом.
 * Состояние, привязанное к полю модели, в снимок уровня не попадает: его источник — модель.
 *
 * Гидратация при сборке (`initialState`): значения модели записываются копией до сборки уровней,
 * затем модель фиксирует точку отсчёта (`form.reset()` не стирает загруженное), затем уровни
 * читают своё состояние из снимка — до эффектов, и загрузка, ответ на которую уже в снимке, не
 * повторяется. Живая гидратация (`app.hydrate`) пишет снимок с флагом `ctx.replaying`, в одном
 * `batch`, а отложенные записи модели выполняет до возврата.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { effect, signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import type { AppSnapshot } from '../../src/app/types';
import { defineLevel } from '../../src/levels/define-level';
import { persistSignal } from '../../src/levels/persist-signal';
import type { StorageAdapter } from '../../src/levels/storage';
import { watchField } from '../../src/model/behaviors-value';
import { arrayOf, nullable, opaque } from '../../src/model/model-nodes';
import { runOutsideEffect } from '../../src/model/safe-effect';
import { createForm } from '../../src/form/form-bundle';
import { resourceLevel } from '../../src/resource/resource';
import { flushMicrotasks } from '../test-utils/async';

afterEach(() => {
  vi.restoreAllMocks();
});

/** Уровень с состоянием для снимка: своё, привязанное к модели и секрет. */
const sessionLevel = defineLevel({
  id: 'test/session@1',
  setup(ctx, options: { theme?: ReturnType<typeof signal<string>> }) {
    const theme = ctx.bind(options.theme, 'light');
    const user = ctx.owned<string | null>(null);
    const token = signal<string | null>(null);
    const visits = signal(new Set<string>());
    ctx.state('theme', theme.write);
    ctx.state('user', user.view);
    ctx.state('token', token, { ssr: false });
    ctx.state('visits', visits, {
      serialize: (value) => [...value],
      parse: (raw) => (Array.isArray(raw) ? new Set(raw as string[]) : undefined),
    });
    return {
      theme: theme.view,
      user: user.view,
      token,
      visits,
      login: ctx.command('login', (name: string) => {
        user.set(name);
        token.value = `secret-${name}`;
      }),
    };
  },
});

const emptyLevel = defineLevel({ id: 'test/empty@1', setup: () => ({}) });

describe('snapshot', () => {
  it('модель и состояние уровней; привязанное к модели — только в модели; секрет — не в SSR', () => {
    const app = createApp({
      model: { settings: { theme: 'dark' }, born: new Date(0) },
      levels: (model) => ({
        session: sessionLevel({ theme: model.$.settings.theme }),
        empty: emptyLevel(),
      }),
    });
    app.session.login('ann');
    app.session.visits.value = new Set(['/home']);
    const snapshot = app.snapshot();
    expect(snapshot).toEqual({
      v: 1,
      model: { settings: { theme: 'dark' }, born: new Date(0) },
      // Уровень без состояния в снимке не появляется.
      levels: { session: { user: 'ann', visits: ['/home'] } },
      local: {},
    });
    expect(app.snapshot({ for: 'devtools' }).levels).toEqual({
      session: { user: 'ann', token: 'secret-ann', visits: ['/home'] },
    });
    // Снимок — копия: его правка не трогает модель.
    (snapshot.model as { born: Date }).born.setFullYear(2000);
    expect(app.model.born.getFullYear()).toBe(1970);
  });

  it('состояние правил приложения — в разделе app', () => {
    const app = createApp({
      rules: (_faces, ctx) => {
        const flag = signal(true);
        ctx.state('flag', flag);
      },
    });
    expect(app.snapshot().levels).toEqual({ app: { flag: true } });
  });
});

describe('initialState — гидратация при сборке', () => {
  const snapshot: AppSnapshot = {
    v: 1,
    model: { user: { name: 'Ann', born: new Date(1000) } },
    levels: { session: { user: 'ann', visits: ['/a'], theme: 'ignored' }, app: { flag: false } },
  };

  it('модель — копией снимка до уровней, затем точка отсчёта; уровни — из снимка', () => {
    let seenUser: string | null = null;
    const app = createApp({
      model: { user: { name: '', born: new Date(0) }, theme: 'light' },
      levels: (model) => {
        // Уровни собираются над уже гидрированной моделью.
        expect(model.user.name).toBe('Ann');
        return {
          session: sessionLevel({ theme: model.$.theme }),
        };
      },
      rules: (faces, ctx) => {
        seenUser = faces.session.user.value;
        const flag = signal(true);
        ctx.state('flag', flag);
        expect(flag.value).toBe(false);
      },
      initialState: snapshot,
    });
    expect(seenUser).toBe('ann');
    expect(app.session.visits.value).toEqual(new Set(['/a']));
    // Привязанное к модели состояние берётся из модели, а не из раздела уровня.
    expect(app.session.theme.value).toBe('light');
    // Копия: два приложения из одного снимка не делят изменяемые значения.
    const born = app.model.user.born;
    expect(born).toEqual(new Date(1000));
    expect(born).not.toBe((snapshot.model as { user: { born: Date } }).user.born);
    // Точка отсчёта — гидрированные значения.
    expect(app.model.isDirty()).toBe(false);
    app.model.user.name = 'Bob';
    app.model.reset();
    expect(app.model.user.name).toBe('Ann');
  });

  it('form.reset() после гидратации не стирает загруженные данные', () => {
    const app = createApp({
      model: { user: { name: '', email: '' } },
      initialState: { v: 1, model: { user: { name: 'Ann', email: 'ann@x.io' } } },
    });
    const profile = createForm<{ name: string; email: string }>({ model: app.model.user });
    profile.form.name.setValue('Bob');
    profile.form.reset();
    expect(app.model.user.get()).toEqual({ name: 'Ann', email: 'ann@x.io' });
    profile.dispose();
  });

  it('правила модели в rules подключаются после гидратации и на неё не отвечают', async () => {
    const app = createApp({
      model: { country: 'ru', city: 'Moscow' },
      rules: (faces) => {
        watchField(faces.model.$.country, () => {
          faces.model.city = '';
        });
      },
      initialState: { v: 1, model: { country: 'fi', city: 'Helsinki' } },
    });
    await flushMicrotasks();
    // Город из снимка согласован со страной: правило его не стирает.
    expect(app.model.get()).toEqual({ country: 'fi', city: 'Helsinki' });
    app.model.country = 'se';
    await flushMicrotasks();
    expect(app.model.city).toBe('');
  });

  it('загрузка, ответ на которую уже в снимке, после гидратации не повторяется', async () => {
    const load = vi.fn(async (id: number) => ({ id, name: `user-${id}` }));
    const levels = (model: { $: { userId: ReturnType<typeof signal<number>> } }) => ({
      user: resourceLevel({ key: () => model.$.userId.value, load }),
    });
    const server = createApp({ model: { userId: 7 }, levels, env: { ssr: true } });
    await server.ready;
    expect(load).toHaveBeenCalledTimes(1);
    const state = server.snapshot();
    server.dispose();

    const client = createApp({ model: { userId: 0 }, levels, initialState: state });
    expect(client.model.userId).toBe(7);
    expect(client.user.data.value).toEqual({ id: 7, name: 'user-7' });
    client.start();
    await client.settled();
    expect(load).toHaveBeenCalledTimes(1);
    // Новый ключ — новая загрузка.
    client.model.userId = 8;
    await client.settled();
    expect(load).toHaveBeenCalledTimes(2);
    expect(client.user.data.value).toEqual({ id: 8, name: 'user-8' });
  });

  it('снимок другой версии — ошибка в разработке, в production не проверяется', () => {
    const wrong = { v: 2 } as unknown as AppSnapshot;
    expect(() => createApp({ initialState: wrong })).toThrow(
      /снимок приложения версии 2: поддерживается версия 1/
    );
    expect(() => createApp({ start: 'manual' }).hydrate(wrong)).toThrow(TypeError);
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => createApp({ initialState: wrong }).hydrate(wrong)).not.toThrow();
  });
});

describe('hydrate — живая гидратация', () => {
  /** Хранилище в памяти со счётчиком записей. */
  function memoryStorage(): StorageAdapter & { writes: unknown[] } {
    const data = new Map<string, unknown>();
    const storage = {
      writes: [] as unknown[],
      get: (key: string) => data.get(key),
      set(key: string, value: unknown) {
        storage.writes.push(value);
        data.set(key, value);
      },
    };
    return storage;
  }

  it('флаг replaying, один batch, отложенные записи — до возврата; точка отсчёта прежняя', async () => {
    const replays: boolean[] = [];
    const echoes: boolean[] = [];
    const notified: unknown[] = [];
    const watcher = defineLevel({
      id: 'test/watcher@1',
      setup(ctx, options: { name: ReturnType<typeof signal<string>> }) {
        const count = signal(0);
        const echo = signal(0);
        ctx.state('count', count);
        ctx.onStart(() => {
          ctx.scope.effect(() => {
            void count.value;
            void options.name.value;
            replays.push(ctx.replaying);
          });
          // Эхо счётчика — отложенной записью, как пишут правила модели.
          ctx.scope.effect(() => {
            const value = count.value;
            runOutsideEffect(() => {
              echo.value = value;
              echoes.push(ctx.replaying);
            });
          });
        });
        return { count, echo };
      },
    });
    const storage = memoryStorage();
    const app = createApp({
      model: { name: 'ann', city: 'Oslo' },
      levels: (model) => ({ watcher: watcher({ name: model.$.name }) }),
      rules: (faces, ctx) => {
        persistSignal(ctx, faces.model.$.city, 'city', (raw) =>
          typeof raw === 'string' ? raw : undefined
        );
      },
      env: { storage },
    });
    // Записи старта (эхо начального счётчика) — до гидратации, на своих микротасках.
    await flushMicrotasks();
    echoes.length = 0;
    const stop = effect(() => void notified.push(app.model.$.value));
    notified.length = 0;
    const writesBefore = storage.writes.length;
    app.hydrate({
      v: 1,
      model: { name: 'bob', city: 'Rome' },
      levels: { watcher: { count: 5 } },
    });
    // Правило уровня видело флаг; модель уведомила подписчика один раз.
    expect(replays).toEqual([false, true]);
    expect(notified).toHaveLength(1);
    expect(app.model.name).toBe('bob');
    expect(app.watcher.count.value).toBe(5);
    // Отложенная запись, поставленная гидратацией, выполнена до возврата и ещё под флагом.
    expect(app.watcher.echo.value).toBe(5);
    expect(echoes).toEqual([true]);
    // Хранилище не получило гидрированное значение.
    expect(storage.writes.length).toBe(writesBefore);
    // Флаг снят; точка отсчёта — прежняя (перемотка не делает модель «чистой»).
    app.model.city = 'Paris';
    expect(storage.writes.at(-1)).toBe('Paris');
    expect(app.model.isDirty()).toBe(true);
    stop();
  });

  it('без модели в снимке — только уровни; разделы чужих уровней пропускаются', () => {
    const app = createApp({
      model: { name: 'ann' },
      levels: () => ({ session: sessionLevel({}) }),
      rules: (_faces, ctx) => {
        const flag = signal(1);
        ctx.state('flag', flag);
      },
    });
    app.hydrate({ v: 1, levels: { session: { user: 'zoe' }, ghost: { x: 1 }, app: { flag: 2 } } });
    expect(app.model.name).toBe('ann');
    expect(app.session.user.value).toBe('zoe');
    expect(app.snapshot().levels?.app).toEqual({ flag: 2 });
    app.hydrate({ v: 1 });
    expect(app.session.user.value).toBe('zoe');
  });

  it('флаг снимается и после ошибки записи', () => {
    let context: { replaying: boolean } | undefined;
    const app = createApp({
      model: { items: [] as string[] },
      rules: (_faces, ctx) => {
        context = ctx;
      },
    });
    expect(() =>
      app.hydrate({ v: 1, model: { items: { 0: 'x' } }, levels: {} } as unknown as AppSnapshot)
    ).not.toThrow();
    const broken = { v: 1, levels: { app: {} } } as AppSnapshot;
    Object.defineProperty(broken, 'model', {
      get() {
        throw new Error('битый снимок');
      },
    });
    expect(() => app.hydrate(broken)).toThrow('битый снимок');
    expect(context?.replaying).toBe(false);
  });
});

describe('снимок модели с ключевым массивом и пометками', () => {
  interface Row {
    id: number;
    title: string;
  }
  /** Начальное значение модели: поле «группа или null», лист opaque, ключевой массив. */
  const initial = () => ({
    owner: nullable(() => ({ name: '' })),
    endpoint: opaque(new URL('https://api.example.com')),
    rows: arrayOf((): Row => ({ id: 0, title: '' }), [], { key: 'id' }),
  });

  it('snapshot → initialState: вид узлов прежний, точка отсчёта — снимок', () => {
    const server = createApp({ model: initial(), start: 'manual' });
    const backup = new URL('https://backup.example.com');
    server.model.owner = { name: 'Ann' };
    server.model.endpoint = backup;
    server.model.$.rows.value = [
      { id: 1, title: 'a' },
      { id: 2, title: 'b' },
    ];

    const client = createApp({
      model: initial(),
      initialState: server.snapshot(),
      start: 'manual',
    });
    const owner = client.model.$.owner as unknown as { name?: { value: string } };

    expect({
      value: client.model.get(),
      ownerField: owner.name?.value,
      endpoint: client.model.endpoint === backup,
      dirty: client.model.isDirty(),
    }).toEqual({
      value: {
        owner: { name: 'Ann' },
        endpoint: backup,
        rows: [
          { id: 1, title: 'a' },
          { id: 2, title: 'b' },
        ],
      },
      ownerField: 'Ann',
      endpoint: true,
      dirty: false,
    });
  });

  it('hydrate ключевого массива сохраняет строки по ключу; null в поле nullable снимает группу', () => {
    const app = createApp({ model: initial(), start: 'manual' });
    app.model.owner = { name: 'Ann' };
    app.model.$.rows.value = [
      { id: 1, title: 'a' },
      { id: 2, title: 'b' },
    ];
    const second = app.model.$.rows[1];

    app.hydrate({
      v: 1,
      model: {
        owner: null,
        rows: [
          { id: 2, title: 'b2' },
          { id: 1, title: 'a' },
        ],
      },
    });

    expect({
      kept: app.model.$.rows[0] === second,
      owner: app.model.owner,
      ownerFields: Object.keys(app.model.$.owner),
      rows: app.model.get().rows,
    }).toEqual({
      kept: true,
      owner: null,
      ownerFields: [],
      rows: [
        { id: 2, title: 'b2' },
        { id: 1, title: 'a' },
      ],
    });
  });
});
