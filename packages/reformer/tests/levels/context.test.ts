/**
 * Контекст `setup` уровня и строитель экземпляра: каждый хелпер набора и правила чистого `setup`.
 *
 * Уровень объявляет всё в `setup`, первую загрузку ведёт в `onLoad` (и на сервере, и на клиенте),
 * а платформу трогает только в `onStart`: на сервере `onStart` не вызывается, поэтому `setup`
 * обязан быть чистым — без записи в привязанные поля модели, без хранилища и адаптеров по
 * умолчанию. Строитель отдаёт контейнеру приложения то, на чём он строит снимок, гидратацию,
 * готовность и плагины: объявления `state`, первую загрузку, промисы `track`, хуки `settle` и
 * вызовы команд для трассировки.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { batch, computed, effect, signal, Signal } from '@preact/signals-core';
import { createModel, watchField } from '../../src/model/index';
import { buildLevel, type CommandCall, type LevelContext } from '../../src/levels/context';
import { createLevel, defineLevel } from '../../src/levels/define-level';
import { resolveEnv, type AppEnv } from '../../src/levels/env';
import { snapshotLevel, hydrateLevel, levelReady, settleLevel } from '../../src/levels/host';
import { persistSignal } from '../../src/levels/persist-signal';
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
    expect(snapshotLevel(level)).toEqual({ page: 2, at: '1970-01-01T00:00:00.000Z' });
    expect(snapshotLevel(level, 'devtools')).toEqual({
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
    hydrateLevel(level, { status: 'ready' });
    expect(level.face.status.value).toBe('ready');
    hydrateLevel(level, { status: 'garbage', other: 1 });
    expect(level.face.status.value).toBe('ready');
    hydrateLevel(level, {});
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
    expect(snapshotLevel(level)).toEqual({ size: 1 });
  });
});

describe('ctx.state — только записываемый источник', () => {
  it('источник только для чтения — TypeError при объявлении в режиме разработки', () => {
    expect(() =>
      build((ctx) => {
        ctx.state(
          'double',
          computed(() => 2)
        );
        return {};
      })
    ).toThrow("уровень «test/probe@1»: ctx.state('double') получил сигнал только для чтения");
    expect(() =>
      build((ctx) => {
        ctx.state('view', ctx.bind<number>(undefined, 1).view);
        return {};
      })
    ).toThrow(TypeError);
    // Не сигнал вовсе: значения `value` нет ни у объекта, ни в цепочке прототипов.
    expect(() =>
      build((ctx) => {
        ctx.state('plain', Object.create(null) as Signal<number>);
        return {};
      })
    ).toThrow(TypeError);
    // Записываемые: свой signal, write из bind, view из owned, сигнал-наследник.
    class Named extends Signal<number> {}
    const level = build((ctx) => {
      ctx.state('own', signal(1));
      ctx.state('write', ctx.bind<number>(undefined, 2).write);
      ctx.state('owned', ctx.owned(3).view);
      ctx.state('named', new Named(4));
      return {};
    });
    expect(snapshotLevel(level)).toEqual({ own: 1, write: 2, owned: 3, named: 4 });
  });

  it('в production источник не проверяется', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(() =>
      build((ctx) => {
        ctx.state(
          'double',
          computed(() => 2)
        );
        return {};
      })
    ).not.toThrow();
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

  it('с трассировкой хозяина вызов идёт через неё: уровень, имя, аргументы и результат', () => {
    const calls: CommandCall[] = [];
    const level = build(
      (ctx) => ({
        add: ctx.command('add', (a: number, b: number) => a + b),
        batched: ctx.command('batched', () => 'b', { batch: true }),
      }),
      {
        key: 'calc',
        trace: (call, run) => {
          calls.push(call);
          return run();
        },
      }
    );
    expect(level.face.add(2, 3)).toBe(5);
    expect(level.face.batched()).toBe('b');
    expect(calls).toEqual([
      { level: 'calc', name: 'add', args: [2, 3] },
      { level: 'calc', name: 'batched', args: [] },
    ]);
  });

  it('трассировка читается при каждом вызове: плагин подключается после сборки', () => {
    const host: { trace?: <R>(call: CommandCall, run: () => R) => R } = {};
    const level = buildLevel(probe((ctx) => ({ go: ctx.command('go', () => 1) }))(), {
      env: resolveEnv(),
      get trace() {
        return host.trace;
      },
    });
    expect(level.face.go()).toBe(1);
    const names: string[] = [];
    host.trace = (call, run) => {
      names.push(call.name);
      return run();
    };
    expect(level.face.go()).toBe(1);
    expect(names).toEqual(['go']);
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

  it('перезапуск: onStart внутри другого — раз на запуск, а не копится с каждым стартом', () => {
    const inner = vi.fn();
    const innerStopped = vi.fn();
    const late = vi.fn();
    let context!: LevelContext;
    const level = build((ctx) => {
      context = ctx;
      ctx.onStart(() => {
        ctx.onStart(() => {
          inner();
          return innerStopped;
        });
      });
      return {};
    });
    for (let run = 1; run <= 3; run++) {
      level.start()(); // старт и остановка, как в StrictMode
      expect(inner).toHaveBeenCalledTimes(run);
      expect(innerStopped).toHaveBeenCalledTimes(run);
    }
    // Объявленный после старта вне onStart — часть уровня: и сразу, и при каждом старте.
    const stop = level.start();
    context.onStart(late);
    expect(late).toHaveBeenCalledTimes(1);
    stop();
    level.start();
    expect(late).toHaveBeenCalledTimes(2);
    expect(inner).toHaveBeenCalledTimes(5);
    level.dispose();
  });

  it('перезапуск: onStart из onLoad — при каждом старте, хотя onLoad выполнен один раз', () => {
    const started = vi.fn();
    const level = build((ctx) => {
      ctx.onLoad(() => ctx.onStart(started));
      return {};
    });
    level.start()(); // первый старт: onLoad объявил onStart, и тот выполнен сразу
    expect(started).toHaveBeenCalledTimes(1);
    level.start()();
    level.start()();
    expect(started).toHaveBeenCalledTimes(3);
    level.dispose();
  });

  it('перезапуск: target и persistSignal, объявленные в onStart, не удваивают эффекты', () => {
    const color = signal<'red' | 'blue'>('red');
    const applied: string[] = [];
    const storage = memoryStorage({ color: 'blue' });
    const level = build(
      (ctx) => {
        ctx.onStart(() => {
          persistSignal(ctx, color, 'color', asColor);
          ctx.target({ apply: (value: string) => void applied.push(value) }, () => color.value);
        });
        return {};
      },
      { env: { storage } }
    );
    level.start()();
    level.start()();
    const stop = level.start();
    applied.length = 0;
    storage.writes.length = 0;
    color.value = 'red';
    expect(applied).toEqual(['red']); // одна цель, а не по одной на каждый прошлый старт
    expect(storage.writes).toEqual(['red']); // одна запись
    stop();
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

describe('ctx.onLoad — первая загрузка на сервере и на клиенте', () => {
  it('клиент: при первом старте, после onStart; один раз за жизнь — повторный старт не грузит', () => {
    const order: string[] = [];
    const level = build((ctx) => {
      ctx.onLoad(() => void order.push('load'));
      ctx.onStart(() => {
        order.push('start');
        return () => order.push('stop');
      });
      return {};
    });
    expect(order).toEqual([]); // setup ничего не запускает
    const stop = level.start();
    expect(order).toEqual(['start', 'load']);
    stop();
    level.start();
    expect(order).toEqual(['start', 'load', 'stop', 'start']);
    level.load();
    expect(order).toEqual(['start', 'load', 'stop', 'start']);
    level.dispose();
  });

  it('выбор, восстановленный в onStart, загрузка видит сразу', () => {
    const requested: string[] = [];
    const level = build((ctx) => {
      const lang = signal('en');
      ctx.onStart(() => void (lang.value = 'ru')); // как восстановление из хранилища
      ctx.onLoad(() => void requested.push(lang.peek()));
      return {};
    });
    level.start();
    expect(requested).toEqual(['ru']);
    level.dispose();
  });

  it('сервер: start ничего не делает, load хозяина запускает onLoad, onStart — никогда', async () => {
    const loaded = deferred<string>();
    const started = vi.fn();
    const level = build(
      (ctx) => {
        const user = ctx.owned<string | null>(null);
        ctx.state('user', user.view);
        ctx.onStart(started);
        ctx.onLoad(() => loaded.promise.then((name) => user.set(name)));
        return { user: user.view };
      },
      { env: { ssr: true } }
    );
    level.start();
    expect(snapshotLevel(level)).toEqual({ user: null });
    level.load();
    let ready = false;
    void levelReady(level).then(() => (ready = true));
    await settle();
    expect(ready).toBe(false); // готовность ждёт промис onLoad
    loaded.resolve('Анна');
    await settle();
    expect(ready).toBe(true);
    expect(snapshotLevel(level)).toEqual({ user: 'Анна' }); // загруженное — в снимке
    expect(started).not.toHaveBeenCalled();
    level.dispose();
  });

  it('после гидратации hydrated: true — уровень не повторяет готовую загрузку', () => {
    const fetchUser = vi.fn(() => Promise.resolve('Борис'));
    const seen: boolean[] = [];
    const setup = (ctx: LevelContext) => {
      const status = ctx.owned<'idle' | 'ready'>('idle');
      ctx.state('status', status.view);
      ctx.onLoad(({ hydrated }) => {
        seen.push(hydrated);
        if (hydrated && status.view.peek() === 'ready') return;
        return fetchUser().then(() => status.set('ready'));
      });
      return { status: status.view };
    };
    const hydrated = build(setup, { snapshot: { status: 'ready' } });
    hydrated.start();
    expect(fetchUser).not.toHaveBeenCalled();
    hydrated.dispose();

    const fresh = build(setup);
    fresh.start();
    expect(fetchUser).toHaveBeenCalledTimes(1);
    fresh.dispose();
    expect(seen).toEqual([true, false]);
  });

  it('сигнал отмены — один на загрузку уровня, отменяется при снятии', () => {
    const signals: AbortSignal[] = [];
    const level = build(
      (ctx) => {
        ctx.onLoad(({ signal }) => {
          signals.push(signal);
          ctx.onLoad((nested) => void signals.push(nested.signal));
        });
        return {};
      },
      { env: { ssr: true } }
    );
    level.load();
    expect(signals).toHaveLength(2);
    expect(signals[1]).toBe(signals[0]);
    expect(signals[0].aborted).toBe(false);
    level.dispose();
    expect(signals[0].aborted).toBe(true);
  });

  it('реакции onLoad живут до снятия уровня: остановка клиентской части их не снимает', () => {
    const key = signal(1);
    const requested: number[] = [];
    const level = build((ctx) => {
      ctx.onLoad(() => {
        watchField(key, (value) => requested.push(value), { immediate: true });
      });
      return {};
    });
    const stop = level.start();
    stop();
    key.value = 2;
    expect(requested).toEqual([1, 2]);
    level.dispose();
    key.value = 3;
    expect(requested).toEqual([1, 2]);
  });

  it('onLoad после загрузки выполняется сразу; после снятия load и onLoad ничего не делают', () => {
    const calls: string[] = [];
    let context!: LevelContext;
    const level = build(
      (ctx) => {
        context = ctx;
        ctx.onLoad(() => {
          calls.push('outer');
          ctx.onLoad(() => void calls.push('nested'));
        });
        return {};
      },
      { env: { ssr: true } }
    );
    level.load();
    expect(calls).toEqual(['outer', 'nested']);
    context.onLoad(() => void calls.push('late'));
    expect(calls).toEqual(['outer', 'nested', 'late']);
    level.dispose();
    context.onLoad(() => void calls.push('disposed'));
    expect(calls).toEqual(['outer', 'nested', 'late']);

    const never = build((ctx) => {
      ctx.onLoad(() => void calls.push('never'));
      return {};
    });
    never.dispose();
    never.load();
    expect(calls).not.toContain('never');
  });

  it('onLoad бросил — ошибка всплывает из start, запуск откатывается', () => {
    const cleaned = vi.fn();
    const level = build((ctx) => {
      ctx.onStart(() => cleaned);
      ctx.onLoad(() => {
        throw new Error('загрузка');
      });
      return {};
    });
    expect(() => level.start()).toThrow('загрузка');
    expect(cleaned).toHaveBeenCalledTimes(1);
    level.dispose();
  });

  it('onLoad бросил — загрузка откатывается, следующий start грузит заново', () => {
    let fail = true;
    const key = signal(1);
    const requested: number[] = [];
    const signals: AbortSignal[] = [];
    const loads = vi.fn();
    const level = build((ctx) => {
      ctx.onLoad(({ signal }) => {
        loads();
        signals.push(signal);
        watchField(key, (value) => requested.push(value), { immediate: true });
      });
      ctx.onLoad(() => {
        if (fail) throw new Error('загрузка');
      });
      return {};
    });
    expect(() => level.start()).toThrow('загрузка');
    expect(signals[0].aborted).toBe(true); // начатые запросы получили отмену
    key.value = 2;
    expect(requested).toEqual([1]); // реакции неудачной загрузки сняты
    fail = false;
    const stop = level.start();
    expect(loads).toHaveBeenCalledTimes(2);
    expect(signals[1].aborted).toBe(false);
    key.value = 3;
    expect(requested).toEqual([1, 2, 3]);
    stop();
    level.start()(); // загрузка удалась — новый старт её не повторяет
    expect(loads).toHaveBeenCalledTimes(2);
    level.dispose();
    expect(signals[1].aborted).toBe(true);
  });

  it('сервер: onLoad бросил — load хозяина можно вызвать снова', () => {
    let fail = true;
    const loads = vi.fn(() => {
      if (fail) throw new Error('загрузчик');
    });
    const level = build(
      (ctx) => {
        ctx.onLoad(loads);
        return {};
      },
      { env: { ssr: true } }
    );
    expect(() => level.load()).toThrow('загрузчик');
    fail = false;
    level.load();
    level.load();
    expect(loads).toHaveBeenCalledTimes(2);
    level.dispose();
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
    void levelReady(level).then(() => (ready = true));
    first.reject(new Error('сеть'));
    await settle();
    expect(ready).toBe(false);
    second.resolve();
    await settle();
    expect(ready).toBe(true);
  });

  it('ctx.ready: у хозяина — его готовность, без неё — загрузки самого уровня', async () => {
    const own = deferred<void>();
    let context!: LevelContext;
    const level = build((ctx) => {
      context = ctx;
      ctx.onLoad(() => own.promise);
      return {};
    });
    level.start();
    let ready = false;
    void context.ready.then(() => (ready = true));
    await settle();
    expect(ready).toBe(false);
    own.resolve();
    await settle();
    expect(ready).toBe(true);

    const host = vi.fn(() => Promise.resolve());
    let hosted!: LevelContext;
    build(
      (ctx) => {
        hosted = ctx;
        return {};
      },
      { ready: host }
    );
    await hosted.ready;
    expect(host).toHaveBeenCalledTimes(1);
  });

  it('settle — промисы хуков, undefined пропускается', () => {
    const busy = Promise.resolve();
    const level = build((ctx) => {
      ctx.settle(() => busy);
      ctx.settle(() => undefined);
      return {};
    });
    expect(settleLevel(level)).toEqual([busy]);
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
      persistSignal(ctx, color.write, 'color', asColor);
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
