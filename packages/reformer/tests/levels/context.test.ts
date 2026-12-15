/**
 * Контекст `setup` уровня и строитель экземпляра: каждый хелпер набора и правила чистого `setup`.
 *
 * Уровень объявляет всё в `setup`, а платформу трогает только в `onStart`: на сервере `onStart`
 * не вызывается, поэтому `setup` обязан быть чистым — без записи в привязанные поля модели, без
 * хранилища и адаптеров по умолчанию. Строитель отдаёт контейнеру приложения то, на чём он
 * строит снимок, гидратацию, готовность и плагины: объявления `state`, промисы `track`, хуки
 * `settle` и события команд.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { batch, computed, effect, signal, type Signal } from '@preact/signals-core';
import { createModel, watchField } from '../../src/model/index';
import { buildLevel, type CommandEvent, type LevelContext } from '../../src/levels/context';
import { createLevel, defineLevel } from '../../src/levels/define-level';
import { resolveEnv, type AppEnv } from '../../src/levels/env';
import type { StorageAdapter } from '../../src/levels/storage';
import { deferred, settle } from '../test-utils/async';

afterEach(() => {
  vi.restoreAllMocks();
});

/** Уровень, setup которого — функция теста; лицо — то, что она вернула. */
function probe<F extends object>(setup: (ctx: LevelContext) => F, id = 'test/probe@1') {
  // Обёртка над defineLevel с generic-лицом: лицо передаётся явно, setup приводится — проверка
  // «не промис» для отложенного generic-типа не вычисляется.
  return defineLevel<F>({ id, setup: setup as never });
}

/** Собрать уровень без старта, как это делает контейнер. */
function build<F extends object>(
  setup: (ctx: LevelContext) => F,
  host: { env?: Partial<AppEnv>; snapshot?: Record<string, unknown> } & Omit<
    Parameters<typeof buildLevel>[1],
    'env' | 'snapshot'
  > = {}
) {
  return buildLevel(probe(setup)(), { ...host, env: resolveEnv(host.env) });
}

/** Хранилище в памяти со счётчиком записей и «внешней» правкой. */
function memoryStorage(initial: Record<string, unknown> = {}) {
  const data = new Map(Object.entries(initial));
  const listeners = new Set<(key: string) => void>();
  const adapter: StorageAdapter & { writes: unknown[]; external(key: string, v: unknown): void } = {
    writes: [],
    get: (key) => data.get(key),
    set(key, value) {
      adapter.writes.push(value);
      data.set(key, value);
    },
    subscribe(key, onChange) {
      const listener = (changed: string) => changed === key && onChange();
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    external(key, value) {
      data.set(key, value);
      for (const listener of [...listeners]) listener(key);
    },
  };
  return adapter;
}

const asColor = (raw: unknown) => (raw === 'red' || raw === 'blue' ? raw : undefined);

describe('ctx.key, scope, deps, env, replaying', () => {
  it('ключ — из хозяина, по умолчанию id; replaying читается у хозяина при каждом обращении', () => {
    let replaying = false;
    let seen: LevelContext | undefined;
    const level = build(
      (ctx) => {
        seen = ctx;
        return {};
      },
      { key: 'theme', replaying: () => replaying, deps: { a: 1 } }
    );
    expect(level.key).toBe('theme');
    expect(seen!.key).toBe('theme');
    expect(seen!.deps).toEqual({ a: 1 });
    expect(seen!.scope).toBe(level.scope);
    expect(seen!.replaying).toBe(false);
    replaying = true;
    expect(seen!.replaying).toBe(true);

    const own = build((ctx) => ({ key: ctx.key, replaying: ctx.replaying }));
    expect(own.face).toEqual({ key: 'test/probe@1', replaying: false });
  });
});

describe('ctx.bind — поле модели или свой сигнал', () => {
  it('без привязки — свой сигнал с initial; view только читается', () => {
    const face = createLevel(probe((ctx) => ctx.bind<string>(undefined, 'light'))());
    expect(face.bound).toBe(false);
    expect(face.view.value).toBe('light');
    face.write.value = 'dark';
    expect(face.view.value).toBe('dark');
    expect(() => {
      (face.view as Signal<string>).value = 'x';
    }).toThrow();
  });

  it('с привязкой write — само поле; непонятное для parse значение — initial', () => {
    const model = createModel({ theme: 'dark' });
    const face = createLevel(
      probe((ctx) =>
        ctx.bind(model.$.theme, 'system', {
          parse: (raw) => (raw === 'light' || raw === 'dark' ? raw : undefined),
        })
      )()
    );
    expect(face.bound).toBe(true);
    expect(face.write).toBe(model.$.theme);
    expect(face.view.value).toBe('dark');
    model.theme = 'blue';
    expect(face.view.value).toBe('system');
  });

  it('setup не пишет в привязанное поле: запись — предупреждение в режиме разработки', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createModel({ lang: 'ru' });
    createLevel(
      probe((ctx) => {
        const lang = ctx.bind(model.$.lang, 'en');
        lang.write.value = 'en'; // нарушение: восстановление в setup
        return {};
      })()
    ).dispose();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('setup записал в привязанное поле'));
  });

  it('запись в привязанное поле в onStart — без предупреждения', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createModel({ lang: 'ru' });
    createLevel(
      probe((ctx) => {
        const lang = ctx.bind(model.$.lang, 'en');
        ctx.onStart(() => {
          lang.write.value = 'en';
        });
        return {};
      })()
    ).dispose();
    expect(model.lang).toBe('en');
    expect(warn).not.toHaveBeenCalled();
  });

  it('в production запись в setup не проверяется', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createModel({ lang: 'ru' });
    createLevel(
      probe((ctx) => {
        ctx.bind(model.$.lang, 'en').write.value = 'en';
        return {};
      })()
    ).dispose();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('ctx.owned', () => {
  it('view только читается, set — запись уровня', () => {
    const face = createLevel(probe((ctx) => ctx.owned(0))());
    face.set(2);
    expect(face.view.value).toBe(2);
    expect(() => {
      (face.view as Signal<number>).value = 3;
    }).toThrow(TypeError);
  });
});

describe('ctx.adapter — адаптер платформы', () => {
  it('заданный — он сам, null — выключен, не задан — фабрика', () => {
    const fallback = vi.fn(() => 'default');
    const resolved: unknown[] = [];
    createLevel(
      probe((ctx) => {
        ctx.onStart(() => {
          resolved.push(ctx.adapter('given', fallback));
          resolved.push(ctx.adapter(null, fallback));
          resolved.push(ctx.adapter(undefined, fallback));
        });
        return {};
      })()
    ).dispose();
    expect(resolved).toEqual(['given', null, 'default']);
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  it('на сервере фабрика не вызывается', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fallback = vi.fn(() => 'default');
    const level = build((ctx) => ({ value: ctx.adapter(undefined, fallback) }), {
      env: { ssr: true },
    });
    expect(level.face.value).toBeNull();
    expect(fallback).not.toHaveBeenCalled();
  });

  it('фабрика по умолчанию в setup — предупреждение в режиме разработки', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    build((ctx) => ({ value: ctx.adapter(undefined, () => 'default') }));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('берите его в onStart'));
    warn.mockClear();
    build((ctx) => ({ value: ctx.adapter('given', () => 'default') }));
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('ctx.state — снимок и гидратация', () => {
  it('снимок: ssr — без ssr: false, devtools — всё; serialize', () => {
    const level = build((ctx) => {
      ctx.state('page', signal(2));
      ctx.state('token', signal('secret'), { ssr: false });
      ctx.state('at', signal(new Date(0)), { serialize: (date) => date.toISOString() });
      return {};
    });
    expect(level.snapshot()).toEqual({ page: 2, at: '1970-01-01T00:00:00.000Z' });
    expect(level.snapshot('devtools')).toEqual({
      page: 2,
      token: 'secret',
      at: '1970-01-01T00:00:00.000Z',
    });
  });

  it('значение из снимка записывается при объявлении — до эффектов уровня', () => {
    const seen: number[] = [];
    build(
      (ctx) => {
        const page = signal(0);
        ctx.state('page', page);
        ctx.state('status', ctx.owned('idle').view);
        ctx.state('broken', signal(1), {
          parse: (raw) => (typeof raw === 'number' ? raw : undefined),
        });
        effect(() => void seen.push(page.value));
        return {};
      },
      { snapshot: { page: 5, broken: 'x' } }
    );
    expect(seen).toEqual([5]);
  });

  it('владельческий сигнал (owned) и parse при гидратации', () => {
    const level = build((ctx) => {
      const status = ctx.owned('idle');
      ctx.state('status', status.view, {
        parse: (raw) => (raw === 'ready' || raw === 'idle' ? raw : undefined),
      });
      return { status: status.view };
    });
    level.hydrate({ status: 'ready' });
    expect(level.face.status.value).toBe('ready');
    level.hydrate({ status: 'garbage', other: 1 });
    expect(level.face.status.value).toBe('ready');
    level.hydrate({});
    expect(level.face.status.value).toBe('ready');
  });

  it('привязанное к модели состояние в снимок уровня не попадает: его источник — модель', () => {
    const model = createModel({ page: 3 });
    const level = build((ctx) => {
      const page = ctx.bind(model.$.page, 0);
      ctx.state('page', page.write);
      const own = ctx.bind<number>(undefined, 1);
      ctx.state('size', own.write);
      return {};
    });
    expect(level.snapshot()).toEqual({ size: 1 });
  });
});

describe('ctx.persist — хранилище', () => {
  it('восстановление — в onStart, командой restore; изменения пишутся', () => {
    const storage = memoryStorage({ color: 'blue' });
    const events: CommandEvent[] = [];
    const level = build(
      (ctx) => {
        const color = signal('red');
        ctx.persist(color, 'color', asColor);
        return { color };
      },
      { env: { storage }, emit: (event) => events.push(event) }
    );
    expect(level.face.color.value).toBe('red'); // setup хранилище не трогает
    const stop = level.start();
    expect(level.face.color.value).toBe('blue');
    expect(events.map((e) => `${e.name}:${e.phase}`)).toEqual(['restore:start', 'restore:end']);
    level.face.color.value = 'red';
    expect(storage.writes).toEqual(['red']);
    stop();
    level.face.color.value = 'blue';
    expect(storage.writes).toEqual(['red']); // после остановки не пишет
    level.dispose();
  });

  it('на сервере не восстанавливает и не пишет', () => {
    const storage = memoryStorage({ color: 'blue' });
    const level = build(
      (ctx) => {
        const color = signal('red');
        ctx.persist(color, 'color', asColor);
        return { color };
      },
      { env: { ssr: true, storage } }
    );
    level.start();
    expect(level.face.color.value).toBe('red');
    level.face.color.value = 'blue';
    expect(storage.writes).toEqual([]);
  });

  it('опция storage главнее env.storage; null — не помнить; без хранилища — ничего', () => {
    const envStorage = memoryStorage({ a: 'blue' });
    const own = memoryStorage({ a: 'red' });
    const face = createLevel(
      probe((ctx) => {
        const fromOwn = signal('x');
        const off = signal('x');
        ctx.persist(fromOwn, 'a', asColor, { storage: own });
        ctx.persist(off, 'a', asColor, { storage: null });
        return { fromOwn, off };
      })(),
      { env: { storage: envStorage } }
    );
    expect(face.fromOwn.value).toBe('red');
    expect(face.off.value).toBe('x');
    face.dispose();

    const bare = createLevel(
      probe((ctx) => {
        const color = signal('x');
        ctx.persist(color, 'a', asColor);
        return { color };
      })()
    );
    expect(bare.color.value).toBe('x');
  });

  it('source: сохраняется источник, null — нечего; правка из другой вкладки — в сигнал', () => {
    const storage = memoryStorage();
    const face = createLevel(
      probe((ctx) => {
        const requested = signal('red');
        const loaded = signal<string | null>(null);
        ctx.persist(requested, 'color', asColor, { source: loaded });
        return { requested, loaded };
      })(),
      { env: { storage } }
    );
    face.requested.value = 'blue';
    expect(storage.writes).toEqual([]); // загрузившегося ещё нет
    face.loaded.value = 'blue';
    expect(storage.writes).toEqual(['blue']);
    storage.external('color', 'red');
    expect(face.requested.value).toBe('red');
    face.dispose();
  });

  it('асинхронное хранилище: восстановление — вклад в готовность', async () => {
    const answer = deferred<unknown>();
    const storage: StorageAdapter = { get: () => answer.promise, set: () => {} };
    const level = build(
      (ctx) => {
        const color = signal('red');
        ctx.persist(color, 'color', asColor);
        return { color };
      },
      { env: { storage } }
    );
    level.start();
    let ready = false;
    void level.ready().then(() => (ready = true));
    await settle();
    expect(ready).toBe(false);
    answer.resolve('blue');
    await settle();
    expect(ready).toBe(true);
    expect(level.face.color.value).toBe('blue');
    level.dispose();
  });

  it('во время гидратации запись в хранилище пропускается', () => {
    const storage = memoryStorage();
    let replaying = false;
    const level = build(
      (ctx) => {
        const color = signal('red');
        ctx.persist(color, 'color', asColor);
        return { color };
      },
      { env: { storage }, replaying: () => replaying }
    );
    level.start();
    replaying = true;
    level.face.color.value = 'blue';
    replaying = false;
    expect(storage.writes).toEqual([]);
    level.face.color.value = 'red';
    expect(storage.writes).toEqual(['red']);
    level.dispose();
  });
});

describe('ctx.command — трассировка', () => {
  it('без стока событий — просто вызов; батч — только по { batch: true }', () => {
    const face = createLevel(
      probe((ctx) => {
        const a = signal(0);
        const b = signal(0);
        const runs: number[] = [];
        effect(() => void runs.push(a.value + b.value));
        const plain = ctx.command('plain', () => {
          a.value++;
          b.value++;
          return 'done';
        });
        const batched = ctx.command(
          'batched',
          () => {
            a.value++;
            b.value++;
          },
          { batch: true }
        );
        return { plain, batched, runs };
      })()
    );
    expect(face.plain()).toBe('done');
    expect(face.runs).toEqual([0, 1, 2]); // без батча — два прогона эффекта
    face.batched();
    expect(face.runs).toEqual([0, 1, 2, 4]); // в батче — один
    face.dispose();
  });

  it('события start/end с id, level, name, args; вложенная команда знает родителя', () => {
    const events: CommandEvent[] = [];
    const level = build(
      (ctx) => {
        const inner = ctx.command('inner', (n: number) => n * 2);
        const outer = ctx.command('outer', (n: number) => inner(n) + 1);
        return { outer };
      },
      { key: 'calc', emit: (event) => events.push(event) }
    );
    expect(level.face.outer(2)).toBe(5);
    const [outerStart, innerStart, innerEnd, outerEnd] = events;
    expect(outerStart).toMatchObject({
      type: 'command',
      level: 'calc',
      name: 'outer',
      args: [2],
      phase: 'start',
      parent: undefined,
    });
    expect(innerStart).toMatchObject({ name: 'inner', parent: outerStart.id, phase: 'start' });
    expect(innerEnd).toMatchObject({ id: innerStart.id, phase: 'end' });
    expect(outerEnd).toMatchObject({ id: outerStart.id, phase: 'end' });
    expect(innerStart.id).toBeGreaterThan(outerStart.id);
  });

  it('ошибка команды — событие error и та же ошибка; следующая команда без родителя', () => {
    const events: CommandEvent[] = [];
    const failure = new Error('нельзя');
    const level = build(
      (ctx) => ({
        fail: ctx.command('fail', () => {
          throw failure;
        }),
        ok: ctx.command('ok', () => 1),
      }),
      { emit: (event) => events.push(event) }
    );
    expect(() => level.face.fail()).toThrow(failure);
    expect(events.at(-1)).toMatchObject({ name: 'fail', phase: 'error', error: failure });
    level.face.ok();
    expect(events.at(-1)).toMatchObject({ name: 'ok', parent: undefined });
  });

  it('сток читается при каждом вызове: плагин подключается после сборки', () => {
    const host: { emit?: (event: CommandEvent) => void } = {};
    const level = buildLevel(probe((ctx) => ({ go: ctx.command('go', () => {}) }))(), {
      env: resolveEnv(),
      get emit() {
        return host.emit;
      },
    });
    level.face.go();
    const events: CommandEvent[] = [];
    host.emit = (event) => events.push(event);
    level.face.go();
    expect(events.map((e) => e.phase)).toEqual(['start', 'end']);
  });
});

describe('ctx.target — применение к цели', () => {
  it('применяет в onStart и на каждое изменение; при остановке перестаёт', () => {
    const applied: string[] = [];
    const theme = signal('light');
    const level = build((ctx) => {
      ctx.target({ apply: (value: string) => applied.push(value) }, () => theme.value);
      return {};
    });
    expect(applied).toEqual([]); // setup DOM не трогает
    const stop = level.start();
    expect(applied).toEqual(['light']);
    theme.value = 'dark';
    expect(applied).toEqual(['light', 'dark']);
    stop();
    theme.value = 'light';
    expect(applied).toEqual(['light', 'dark']);
  });

  it('цель по умолчанию — фабрика в onStart; null — не применять; чтения цели не будят', () => {
    const applied: string[] = [];
    const noise = signal(0);
    const fallback = vi.fn(() => ({
      apply: (value: string) => {
        void noise.value; // цель сама читает сигнал — это не зависимость эффекта
        applied.push(value);
      },
    }));
    const theme = signal('light');
    const face = createLevel(
      probe((ctx) => {
        ctx.target(undefined, () => theme.value, fallback);
        ctx.target(null, () => theme.value, fallback);
        return {};
      })()
    );
    expect(fallback).toHaveBeenCalledTimes(1);
    noise.value++;
    expect(applied).toEqual(['light']);
    face.dispose();
  });
});

describe('ctx.onStart — клиентская часть', () => {
  it('счётчик запусков: onStart при первом, очистка при последней остановке', () => {
    const started = vi.fn();
    const stopped = vi.fn();
    const level = build((ctx) => {
      ctx.onStart(() => {
        started();
        return stopped;
      });
      return {};
    });
    const first = level.start();
    const second = level.start();
    expect(started).toHaveBeenCalledTimes(1);
    first();
    first(); // повторная остановка ничего не делает
    expect(stopped).not.toHaveBeenCalled();
    second();
    expect(stopped).toHaveBeenCalledTimes(1);
    level.start();
    expect(started).toHaveBeenCalledTimes(2);
    level.dispose();
    expect(stopped).toHaveBeenCalledTimes(2);
  });

  it('реакции, созданные в onStart, снимаются при остановке', () => {
    const source = signal(0);
    const seen: number[] = [];
    const level = build((ctx) => {
      ctx.onStart(() => {
        watchField(source, (value) => seen.push(value), { immediate: true });
      });
      return {};
    });
    const stop = level.start();
    source.value = 1;
    stop();
    source.value = 2;
    expect(seen).toEqual([0, 1]);
  });

  it('onStart, объявленный после старта или внутри другого, выполняется сразу и один раз', () => {
    const calls: string[] = [];
    let context!: LevelContext;
    const level = build((ctx) => {
      context = ctx;
      ctx.onStart(() => {
        calls.push('outer');
        ctx.onStart(() => void calls.push('nested'));
      });
      return {};
    });
    level.start();
    expect(calls).toEqual(['outer', 'nested']);
    context.onStart(() => void calls.push('late'));
    expect(calls).toEqual(['outer', 'nested', 'late']);
    level.dispose();
  });

  it('onStart бросил — запуск откатывается, следующий start пробует заново', () => {
    let fail = true;
    const cleaned = vi.fn();
    const level = build((ctx) => {
      ctx.onStart(() => cleaned);
      ctx.onStart(() => {
        if (fail) throw new Error('платформа');
      });
      return {};
    });
    expect(() => level.start()).toThrow('платформа');
    expect(cleaned).toHaveBeenCalledTimes(1);
    fail = false;
    level.start();
    level.dispose();
    expect(cleaned).toHaveBeenCalledTimes(2);
  });

  it('после снятия start ничего не запускает', () => {
    const started = vi.fn();
    const level = build((ctx) => {
      ctx.onStart(started);
      return {};
    });
    level.dispose();
    level.start()();
    expect(started).not.toHaveBeenCalled();
  });
});

describe('ctx.track, ctx.settle, ctx.onDispose', () => {
  it('ready — все промисы track, включая добавленные во время ожидания; не отклоняется', async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    const level = build((ctx) => {
      ctx.track(first.promise);
      ctx.onStart(() => {
        void first.promise.catch(() => ctx.track(second.promise));
      });
      return {};
    });
    level.start();
    let ready = false;
    void level.ready().then(() => (ready = true));
    first.reject(new Error('сеть'));
    await settle();
    expect(ready).toBe(false);
    second.resolve();
    await settle();
    expect(ready).toBe(true);
  });

  it('settle — промисы хуков, undefined пропускается', () => {
    const busy = Promise.resolve();
    const level = build((ctx) => {
      ctx.settle(() => busy);
      ctx.settle(() => undefined);
      return {};
    });
    expect(level.settle()).toEqual([busy]);
  });

  it('onDispose — при снятии уровня', () => {
    const disposed = vi.fn();
    const level = build((ctx) => {
      ctx.onDispose(disposed);
      return {};
    });
    level.dispose();
    level.dispose();
    expect(disposed).toHaveBeenCalledTimes(1);
  });
});

describe('чистый setup на сервере', () => {
  it('setup без onStart ничего не трогает: двойная сборка не оставляет подписок', () => {
    const storage = memoryStorage({ color: 'blue' });
    const subscribe = vi.spyOn(storage, 'subscribe');
    const model = createModel({ color: 'red' });
    const setup = (ctx: LevelContext) => {
      const color = ctx.bind(model.$.color, 'red');
      ctx.persist(color.write, 'color', asColor);
      ctx.target({ apply: () => {} }, () => color.view.value);
      return { color: color.view, doubled: computed(() => color.view.value + color.view.value) };
    };
    build(setup, { env: { storage } });
    build(setup, { env: { storage } });
    expect(model.color).toBe('red');
    expect(subscribe).not.toHaveBeenCalled();
    batch(() => (model.color = 'blue'));
    expect(storage.writes).toEqual([]);
  });
});
