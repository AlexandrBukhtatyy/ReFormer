/**
 * Контейнер приложения — жизненный цикл: старт со счётчиком, первая загрузка, готовность,
 * ожидание и снятие.
 *
 * На клиенте без снимка приложение стартует само; со снимком и на сервере — нет: клиентская часть
 * уровней (`onStart`) ждёт `app.start()` провайдера после монтирования. Счётчик запусков
 * переживает `StrictMode` и несколько провайдеров: первый запуск вызывает `onStart` и первую
 * загрузку, последняя остановка — очистку. На сервере первая загрузка идёт сразу после сборки.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { signal, type Signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import type { LevelContext } from '../../src/levels/context';
import { defineLevel } from '../../src/levels/define-level';
import { persistSignal } from '../../src/levels/persist-signal';
import type { StorageAdapter } from '../../src/levels/storage';
import { transformValue, watchField } from '../../src/model/behaviors-value';
import { runOutsideEffect } from '../../src/model/safe-effect';
import { deferred, flushMicrotasks } from '../test-utils/async';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Уровень, который пишет в журнал старт, остановку, загрузку и снятие. */
function lifecycleLevel(
  log: string[],
  options: { id?: string; load?: () => PromiseLike<unknown> } = {}
) {
  return defineLevel({
    id: options.id ?? 'test/lifecycle@1',
    setup(ctx: LevelContext) {
      ctx.onStart(() => {
        log.push(`start ${ctx.key}`);
        return () => log.push(`stop ${ctx.key}`);
      });
      ctx.onLoad((load) => {
        log.push(`load ${ctx.key}${load.hydrated ? ' hydrated' : ''}`);
        return options.load?.();
      });
      ctx.onDispose(() => log.push(`dispose ${ctx.key}`));
      return {};
    },
  });
}

describe('start — автоматический и ручной', () => {
  it('клиент без снимка стартует сразу: onStart, затем первая загрузка', () => {
    const log: string[] = [];
    const level = lifecycleLevel(log);
    const app = createApp({ levels: () => ({ a: level(), b: level() }) });
    expect(log).toEqual(['start a', 'load a', 'start b', 'load b']);
    expect(app.inspect()).toMatchObject({ status: 'running', starts: 1, ssr: false });
    app.dispose();
    expect(log.slice(4)).toEqual(['stop b', 'dispose b', 'stop a', 'dispose a']);
    expect(app.inspect()).toMatchObject({ status: 'disposed', starts: 0 });
  });

  it('start: manual — до app.start() клиентская часть и загрузка не идут', () => {
    const log: string[] = [];
    const app = createApp({ levels: () => ({ a: lifecycleLevel(log)() }), start: 'manual' });
    expect(log).toEqual([]);
    expect(app.inspect().status).toBe('idle');
    app.start();
    expect(log).toEqual(['start a', 'load a']);
  });

  it('со снимком не стартует само: загрузка — после start(), уже как гидратированная', () => {
    const log: string[] = [];
    const app = createApp({ levels: () => ({ a: lifecycleLevel(log)() }), initialState: { v: 1 } });
    expect(log).toEqual([]);
    expect(app.inspect()).toMatchObject({ status: 'idle', hydrated: true });
    app.start();
    expect(log).toEqual(['start a', 'load a hydrated']);
  });

  it('на сервере — первая загрузка сразу после сборки, onStart никогда', () => {
    const log: string[] = [];
    const app = createApp({
      levels: () => ({ a: lifecycleLevel(log)() }),
      rules: (_app, ctx) => ctx.onLoad(() => void log.push('load rules')),
      env: { ssr: true },
    });
    expect(log).toEqual(['load a', 'load rules']);
    const stop = app.start();
    expect(log).toEqual(['load a', 'load rules']);
    expect(app.inspect()).toMatchObject({ ssr: true, starts: 1 });
    stop();
    app.dispose();
    expect(log.slice(2)).toEqual(['dispose a']);
  });
});

describe('start — счётчик', () => {
  it('первый запуск — onStart, последняя остановка — очистка; загрузка одна за жизнь', () => {
    const log: string[] = [];
    const app = createApp({ levels: () => ({ a: lifecycleLevel(log)() }), start: 'manual' });
    const stopFirst = app.start();
    const stopSecond = app.start();
    expect(log).toEqual(['start a', 'load a']);
    expect(app.inspect().starts).toBe(2);
    stopFirst();
    stopFirst(); // повторная остановка ничего не делает
    expect(log).toEqual(['start a', 'load a']);
    stopSecond();
    expect(log).toEqual(['start a', 'load a', 'stop a']);
    expect(app.inspect().status).toBe('idle');
    // Перезапуск (StrictMode: монтирование → размонтирование → монтирование).
    app.start();
    expect(log).toEqual(['start a', 'load a', 'stop a', 'start a']);
  });

  it('после dispose start ничего не делает, остановка — тоже', () => {
    const log: string[] = [];
    const app = createApp({ levels: () => ({ a: lifecycleLevel(log)() }), start: 'manual' });
    const stop = app.start();
    app.dispose();
    stop();
    expect(app.inspect().starts).toBe(0);
    app.start()();
    expect(app.inspect()).toMatchObject({ status: 'disposed', starts: 0 });
    app.dispose(); // повторно — ничего
    expect(log).toEqual(['start a', 'load a', 'stop a', 'dispose a']);
  });

  it('onStart бросил — запущенные уровни остановлены, счётчик сброшен, следующий старт заново', () => {
    const log: string[] = [];
    let fail = true;
    const failing = defineLevel({
      id: 'test/failing@1',
      setup(ctx) {
        ctx.onStart(() => {
          if (fail) throw new Error('старт');
        });
        return {};
      },
    });
    const app = createApp({
      levels: () => ({ a: lifecycleLevel(log)(), b: failing() }),
      start: 'manual',
    });
    expect(() => app.start()).toThrow('старт');
    expect(log).toEqual(['start a', 'load a', 'stop a']);
    expect(app.inspect().starts).toBe(0);
    fail = false;
    app.start();
    expect(log).toEqual(['start a', 'load a', 'stop a', 'start a']);
  });

  it('ошибки очисток при остановке — после остановки всех уровней', () => {
    const log: string[] = [];
    const failing = defineLevel({
      id: 'test/failing-stop@1',
      setup(ctx) {
        ctx.onStart(() => () => {
          throw new Error('очистка');
        });
        return {};
      },
    });
    const app = createApp({
      levels: () => ({ a: lifecycleLevel(log)(), b: failing() }),
      start: 'manual',
    });
    const stop = app.start();
    expect(() => stop()).toThrow('очистка');
    expect(log).toEqual(['start a', 'load a', 'stop a']);
  });

  it('автостарт бросил — приложение снято, ошибка всплывает', () => {
    const log: string[] = [];
    const failing = defineLevel({
      id: 'test/failing@1',
      setup(ctx) {
        ctx.onStart(() => {
          throw new Error('автостарт');
        });
        return {};
      },
    });
    expect(() => createApp({ levels: () => ({ a: lifecycleLevel(log)(), b: failing() }) })).toThrow(
      'автостарт'
    );
    expect(log).toEqual(['start a', 'load a', 'stop a', 'dispose a']);
  });
});

describe('ready и settled', () => {
  it('ready — все загрузки, не отклоняется; на клиенте — после старта', async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    const log: string[] = [];
    const app = createApp({
      levels: () => ({
        a: lifecycleLevel(log, { id: 'test/first@1', load: () => first.promise })(),
        b: lifecycleLevel(log, { id: 'test/second@1', load: () => second.promise })(),
      }),
      start: 'manual',
    });
    // До старта ждать нечего.
    await app.ready;
    app.start();
    let ready = false;
    void app.ready.then(() => (ready = true));
    first.resolve();
    await flushMicrotasks(5);
    expect(ready).toBe(false);
    second.reject(new Error('сеть'));
    await app.ready;
    await flushMicrotasks();
    expect(ready).toBe(true);
  });

  it('ctx.ready уровня — готовность приложения: загрузки уровней, стартовавших после него', async () => {
    const rules = deferred<void>();
    const log: string[] = [];
    const waiter = defineLevel({
      id: 'test/waiter@1',
      setup(ctx) {
        ctx.onLoad(() => void ctx.ready.then(() => log.push('ready')));
        return {};
      },
    });
    const app = createApp({
      levels: () => ({
        waiter: waiter(),
        rules: lifecycleLevel(log, { id: 'test/rules@1', load: () => rules.promise })(),
      }),
    });
    await flushMicrotasks(5);
    expect(log).not.toContain('ready');
    rules.resolve();
    await app.ready;
    await flushMicrotasks();
    expect(log.at(-1)).toBe('ready');
    app.dispose();
  });

  it('на сервере ready ждёт первую загрузку, начатую при сборке', async () => {
    const data = signal<string | null>(null);
    const loader = defineLevel({
      id: 'test/loader@1',
      setup(ctx) {
        ctx.onLoad(() => Promise.resolve('ok').then((value) => void (data.value = value)));
        return { data };
      },
    });
    const app = createApp({ levels: () => ({ loader: loader() }), env: { ssr: true } });
    expect(app.loader.data.value).toBeNull();
    await app.ready;
    expect(app.loader.data.value).toBe('ok');
  });

  it('settled — отложенные записи модели и хуки settle, пока работа идёт', async () => {
    const work: Array<ReturnType<typeof deferred<void>>> = [deferred(), deferred()];
    let round = 0;
    const busy = defineLevel({
      id: 'test/busy@1',
      setup(ctx) {
        ctx.settle(() => work[round]?.promise);
        return {};
      },
    });
    const app = createApp({
      model: { country: 'ru', city: 'Moscow' },
      levels: () => ({ busy: busy() }),
      rules: (faces) => {
        watchField(faces.model.$.country, () => {
          faces.model.city = '';
        });
      },
    });
    app.model.country = 'fi';
    let done = false;
    const settled = app.settled().then(() => (done = true));
    await flushMicrotasks(5);
    expect(app.model.city).toBe('');
    expect(done).toBe(false);
    round = 1;
    work[0]!.resolve();
    await flushMicrotasks(5);
    expect(done).toBe(false);
    round = 2;
    work[1]!.reject(new Error('отказ'));
    await settled;
    expect(done).toBe(true);
  });

  it('settled — дожидается отложенных записей правил модели', async () => {
    const app = createApp({
      model: { name: '' },
      rules: (faces) => {
        transformValue(faces.model.$.name, (value) => value.trim());
      },
    });
    app.model.name = '  ann  ';
    expect(app.model.name).toBe('  ann  ');
    await app.settled();
    expect(app.model.name).toBe('ann');
  });

  it('settled — дожидается и длинной цепочки отложенных записей', async () => {
    const app = createApp();
    let hops = 0;
    // Каждая запись ставит следующую: цепочка длиннее ожидания готовности.
    const hop = (): void => {
      if (++hops < 50) runOutsideEffect(hop);
    };
    runOutsideEffect(hop);
    await app.settled();
    expect(hops).toBe(50);
  });

  it('settled — не больше 10 раундов, даже если работа не кончается', async () => {
    const hook = vi.fn(() => Promise.resolve());
    const endless = defineLevel({
      id: 'test/endless@1',
      setup(ctx) {
        ctx.settle(hook);
        return {};
      },
    });
    const app = createApp({ levels: () => ({ endless: endless() }) });
    await app.settled();
    expect(hook).toHaveBeenCalledTimes(10);
  });
});

describe('правила приложения', () => {
  it('после уровней, с контекстом app: onStart на старте, команды трассируются', () => {
    const log: string[] = [];
    const counter = defineLevel({
      id: 'test/counter@1',
      setup: (ctx) => {
        log.push('setup counter');
        const count = ctx.owned(0);
        return { count: count.view, add: () => count.set(count.view.peek() + 1) };
      },
    });
    let context: LevelContext | undefined;
    const app = createApp({
      levels: () => ({ counter: counter() }),
      rules: (faces, ctx) => {
        context = ctx;
        log.push(`rules ${faces.counter.count.value}`);
        ctx.onStart(() => void log.push('rules start'));
      },
      start: 'manual',
    });
    expect(log).toEqual(['setup counter', 'rules 0']);
    expect(context).toMatchObject({ key: 'app', replaying: false });
    app.start();
    expect(log).toEqual(['setup counter', 'rules 0', 'rules start']);
  });

  it('предупреждение в разработке: setup уровня записал в привязанное поле модели', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const writes = defineLevel({
      id: 'test/writes@1',
      setup(ctx, options: { theme: Signal<string> }) {
        const theme = ctx.bind(options.theme, 'light');
        theme.write.value = 'dark';
        return { theme: theme.view };
      },
    });
    const app = createApp({
      model: { theme: 'light' },
      levels: (model) => ({ writes: writes({ theme: model.$.theme }) }),
    });
    expect(app.model.theme).toBe('dark');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('setup записал в привязанное поле'));
  });
});

describe('storageKey — префикс ключей хранилища окружения', () => {
  /** Хранилище в памяти; без subscribe — если так задано. */
  function memoryStorage(withSubscribe: boolean) {
    const data = new Map<string, unknown>([['shop:density', 'compact']]);
    const subscribed: string[] = [];
    const adapter: StorageAdapter = {
      get: (key) => data.get(key),
      set: (key, value) => void data.set(key, value),
      ...(withSubscribe
        ? {
            subscribe: (key: string) => {
              subscribed.push(key);
              return () => {};
            },
          }
        : {}),
    };
    return { adapter, data, subscribed };
  }
  const densityLevel = defineLevel({
    id: 'test/density@1',
    setup(ctx) {
      const density = signal('comfortable');
      persistSignal(ctx, density, 'density', (raw) => (typeof raw === 'string' ? raw : undefined));
      return { density, set: (value: string) => (density.value = value) };
    },
  });

  it('уровни читают, пишут и слушают ключи с префиксом приложения', () => {
    const storage = memoryStorage(true);
    const app = createApp({
      levels: () => ({ density: densityLevel() }),
      env: { storage: storage.adapter },
      storageKey: 'shop',
    });
    expect(app.density.density.value).toBe('compact');
    expect(storage.subscribed).toEqual(['shop:density']);
    app.density.set('cozy');
    expect(storage.data.get('shop:density')).toBe('cozy');
    expect(storage.data.has('density')).toBe(false);
  });

  it('хранилище без subscribe — и с префиксом без подписки; без storageKey — ключи как есть', () => {
    const storage = memoryStorage(false);
    const app = createApp({
      levels: () => ({ density: densityLevel() }),
      env: { storage: storage.adapter },
      storageKey: 'shop',
    });
    expect(app.density.density.value).toBe('compact');
    const plain = memoryStorage(true);
    const other = createApp({
      levels: () => ({ density: densityLevel() }),
      env: { storage: plain.adapter },
    });
    other.density.set('cozy');
    expect(plain.data.get('density')).toBe('cozy');
    expect(plain.subscribed).toEqual(['density']);
  });
});
