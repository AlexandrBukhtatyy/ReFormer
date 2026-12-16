/**
 * Контейнер приложения — зависимости уровней и порядок сборки.
 *
 * Уровень находит другой уровень по ключу токена: `id` определения или абстрактного токена
 * (`provides`). Порядок сборки — по зависимостям, при равенстве — порядок объявления. Ошибки
 * конфигурации — с кодом и подсказкой, что исправить; собранное до ошибки снимается в обратном
 * порядке. В production сообщения короткие: код и ключи.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { computed, signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import { defineLevel } from '../../src/levels/define-level';
import type { LevelContext } from '../../src/levels/context';
import { defineToken, optional } from '../../src/levels/token';
import { createModel } from '../../src/model/create-model';
import { createScope } from '../../src/model/scope';

afterEach(() => {
  vi.restoreAllMocks();
});

/** Журнал сборки и снятия уровней. */
function journal() {
  const log: string[] = [];
  /** Уровень, который пишет в журнал сборку и снятие. */
  const traced = (id: string, deps: Record<string, never> = {}) =>
    defineLevel({
      id,
      deps,
      setup(ctx: LevelContext) {
        log.push(`setup ${ctx.key}`);
        ctx.onDispose(() => log.push(`dispose ${ctx.key}`));
        return { key: ctx.key, deps: ctx.deps };
      },
    });
  return { log, traced };
}

interface Locale {
  readonly code: string;
}
const LocaleToken = defineToken<Locale>('test/locale@1');

const localeLevel = defineLevel({
  id: 'test/locale-impl@1',
  provides: LocaleToken,
  setup: (_ctx, options: { code?: string }) => ({ code: options.code ?? 'ru' }),
});

const greetingLevel = defineLevel({
  id: 'test/greeting@1',
  deps: { locale: LocaleToken },
  setup: (ctx) => ({ text: `hello:${ctx.deps.locale.code}` }),
});

describe('createApp — лица уровней и зависимости', () => {
  it('лицо уровня — поле приложения; модель — из начального объекта', () => {
    const app = createApp({
      model: { lang: 'en' },
      levels: (model) => ({
        locale: localeLevel({ code: model.lang }),
        greeting: greetingLevel(),
      }),
    });
    expect(app.locale.code).toBe('en');
    expect(app.greeting.text).toBe('hello:en');
    expect(app.model.get()).toEqual({ lang: 'en' });
    expect(Object.isFrozen(app)).toBe(true);
    app.dispose();
  });

  it('готовую модель контейнер берёт как есть; без модели — пустая', () => {
    const model = createModel({ user: { name: 'Ann' } });
    const app = createApp({
      model,
      levels: (m) => ({ locale: localeLevel({ code: m.user.name }) }),
    });
    expect(app.model).toBe(model);
    expect(app.locale.code).toBe('Ann');
    expect(createApp().model.get()).toEqual({});
  });

  it('зависимость — по токену из provides и по определению; with — лица опций', () => {
    const counterLevel = defineLevel({
      id: 'test/counter@1',
      setup: () => ({ count: signal(2) }),
    });
    const reportLevel = defineLevel({
      id: 'test/report@1',
      deps: { counter: counterLevel },
      setup: (ctx, options: { title: () => string }) => ({
        title: computed(() => `${options.title()}:${ctx.deps.counter.count.value}`),
      }),
    });
    const app = createApp({
      levels: () => ({
        report: reportLevel.with({ locale: LocaleToken }, ({ locale }) => ({
          title: () => locale.code,
        })),
        counter: counterLevel(),
        locale: localeLevel({ code: 'de' }),
      }),
    });
    expect(app.report.title.value).toBe('de:2');
    app.counter.count.value = 3;
    expect(app.report.title.value).toBe('de:3');
  });

  it('токены сравниваются по ключу: копия определения из другого бандла — тот же токен', () => {
    // Вторая копия определения: тот же id, другой объект (определение попало в два бандла).
    const localeCopy = defineLevel({ id: localeLevel.id, setup: () => ({ code: 'copy' }) });
    const needsCopy = defineLevel({
      id: 'test/needs-copy@1',
      deps: { locale: localeCopy },
      setup: (ctx) => ({ code: ctx.deps.locale.code }),
    });
    const app = createApp({
      levels: () => ({ locale: localeLevel({ code: 'fi' }), needs: needsCopy() }),
    });
    expect(app.needs.code).toBe('fi');
  });

  it('необязательной зависимости нет — undefined; есть — лицо', () => {
    const optionalLevel = defineLevel({
      id: 'test/optional@1',
      deps: { locale: optional(LocaleToken) },
      setup: (ctx) => ({ code: ctx.deps.locale?.code ?? 'none' }),
    });
    expect(createApp({ levels: () => ({ o: optionalLevel() }) }).o.code).toBe('none');
    const app = createApp({
      levels: () => ({ o: optionalLevel(), locale: localeLevel({ code: 'it' }) }),
    });
    expect(app.o.code).toBe('it');
  });

  it('app.get — лицо по токену или определению; нет уровня — undefined', () => {
    const app = createApp({ levels: () => ({ locale: localeLevel({ code: 'pl' }) }) });
    expect(app.get(LocaleToken)).toBe(app.locale);
    expect(app.get(localeLevel)).toBe(app.locale);
    expect(app.get(greetingLevel)).toBeUndefined();
  });
});

describe('createApp — порядок сборки', () => {
  it('по зависимостям, при равенстве — порядок объявления; снятие — в обратном порядке', () => {
    const { log, traced } = journal();
    const c = traced('test/c@1');
    const a = traced('test/a@1', { c } as never);
    const b = traced('test/b@1');
    const d = traced('test/d@1', { a, b } as never);
    const app = createApp({ levels: () => ({ d: d(), a: a(), b: b(), c: c() }) });
    expect(log).toEqual(['setup b', 'setup c', 'setup a', 'setup d']);
    expect(app.inspect().levels.map((level) => level.key)).toEqual(['b', 'c', 'a', 'd']);
    expect(app.inspect().levels.find((level) => level.key === 'd')?.deps).toEqual({
      a: 'a',
      b: 'b',
    });
    log.length = 0;
    app.dispose();
    expect(log).toEqual(['dispose d', 'dispose a', 'dispose c', 'dispose b']);
  });

  it('два уровня одного определения — разные экземпляры', () => {
    const { traced } = journal();
    const table = traced('test/table@1');
    const app = createApp({ levels: () => ({ users: table(), orders: table() }) });
    expect(app.users.key).toBe('users');
    expect(app.orders.key).toBe('orders');
  });
});

describe('createApp — ошибки конфигурации', () => {
  it('MISSING_DEP — с подсказкой, что добавить', () => {
    expect(() => createApp({ levels: () => ({ greeting: greetingLevel() }) })).toThrow(
      expect.objectContaining({
        code: 'MISSING_DEP',
        message: expect.stringMatching(
          /MISSING_DEP: уровню «greeting» нужна зависимость «locale» \(test\/locale@1\)\. Добавьте в levels уровень test\/locale@1/
        ),
      })
    );
  });

  it('AMBIGUOUS_DEP — токен дают несколько уровней; без зависимости по нему — не ошибка', () => {
    const levels = () => ({ ru: localeLevel({ code: 'ru' }), en: localeLevel({ code: 'en' }) });
    const app = createApp({ levels });
    expect(app.ru.code).toBe('ru');
    expect(() => app.get(LocaleToken)).toThrow(expect.objectContaining({ code: 'AMBIGUOUS_DEP' }));
    expect(() => createApp({ levels: () => ({ ...levels(), greeting: greetingLevel() }) })).toThrow(
      expect.objectContaining({
        code: 'AMBIGUOUS_DEP',
        message: expect.stringContaining('дают несколько уровней приложения: ru, en'),
      })
    );
  });

  it('DUPLICATE_ID — два разных определения с одним id', () => {
    const other = defineLevel({ id: localeLevel.id, setup: () => ({ code: 'other' }) });
    expect(() => createApp({ levels: () => ({ locale: localeLevel(), other: other() }) })).toThrow(
      expect.objectContaining({
        code: 'DUPLICATE_ID',
        message: expect.stringContaining('«locale» и «other» — разные определения с одним id'),
      })
    );
  });

  it('CYCLE — путь круга по ключам уровней', () => {
    const AToken = defineToken<object>('test/cycle-a@1');
    const BToken = defineToken<object>('test/cycle-b@1');
    const CToken = defineToken<object>('test/cycle-c@1');
    const a = defineLevel({
      id: 'test/a@1',
      provides: AToken,
      deps: { b: BToken },
      setup: () => ({}),
    });
    const b = defineLevel({
      id: 'test/b@1',
      provides: BToken,
      deps: { c: CToken },
      setup: () => ({}),
    });
    const c = defineLevel({
      id: 'test/c@1',
      provides: CToken,
      deps: { b: BToken },
      setup: () => ({}),
    });
    const setup = vi.fn(() => ({}));
    const free = defineLevel({ id: 'test/free@1', setup });
    expect(() => createApp({ levels: () => ({ free: free(), a: a(), b: b(), c: c() }) })).toThrow(
      expect.objectContaining({
        code: 'CYCLE',
        message: expect.stringContaining('по кругу: b → c → b'),
      })
    );
    // Сборка не начиналась: круг найден до первого setup.
    expect(setup).not.toHaveBeenCalled();
  });

  it('CYCLE — уровень, зависящий от своего токена', () => {
    const SelfToken = defineToken<object>('test/self@1');
    const self = defineLevel({
      id: 'test/self-impl@1',
      provides: SelfToken,
      deps: { self: SelfToken },
      setup: () => ({}),
    });
    expect(() => createApp({ levels: () => ({ self: self() }) })).toThrow(
      expect.objectContaining({ code: 'CYCLE', message: expect.stringContaining('self → self') })
    );
  });

  it.each(['model', 'start', 'dispose', 'ready', 'app', 'constructor', 'toString'])(
    'RESERVED_KEY — ключ «%s»',
    (key) => {
      expect(() => createApp({ levels: () => ({ [key]: localeLevel() }) })).toThrow(
        expect.objectContaining({
          code: 'RESERVED_KEY',
          message: expect.stringContaining(`ключ уровня «${key}» занят приложением`),
        })
      );
    }
  );

  it('RESERVED_KEY — до сборки уровней: ни один setup не выполняется, и раньше по порядку тоже', () => {
    const { log, traced } = journal();
    const first = traced('test/first@1');
    const setup = vi.fn(() => ({}));
    const probe = defineLevel({ id: 'test/probe@1', setup });
    let message = '';
    try {
      createApp({ levels: () => ({ first: first(), locale: localeLevel(), get: probe() }) });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(setup).not.toHaveBeenCalled();
    expect(log).toEqual([]);
    expect(message).toContain(
      'занят приложением (model, ready, settled, snapshot, hydrate, start, create, prepare, get, ' +
        'inspect, dispose, app и поля Object)'
    );
  });

  it('ASYNC_SETUP — промис из setup; собранное снимается', () => {
    const { log, traced } = journal();
    const first = traced('test/first@1');
    const asyncLevel = defineLevel({ id: 'test/async@1', setup: (async () => ({})) as never });
    expect(() => createApp({ levels: () => ({ first: first(), late: asyncLevel() }) })).toThrow(
      expect.objectContaining({ code: 'ASYNC_SETUP' })
    );
    expect(log).toEqual(['setup first', 'dispose first']);
  });

  it('LEVEL_SETUP_FAILED — с cause; собранное снимается в обратном порядке', () => {
    const { log, traced } = journal();
    const failure = new RangeError('плохие опции');
    const broken = defineLevel({
      id: 'test/broken@1',
      setup(ctx) {
        ctx.onDispose(() => log.push('dispose broken'));
        throw failure;
      },
    });
    const a = traced('test/a@1');
    const b = traced('test/b@1');
    let caught: unknown;
    try {
      createApp({ levels: () => ({ a: a(), b: b(), broken: broken(), c: traced('test/c@1')() }) });
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      code: 'LEVEL_SETUP_FAILED',
      cause: failure,
      message: expect.stringContaining('setup уровня «broken» бросил: «плохие опции»'),
    });
    expect(log).toEqual(['setup a', 'setup b', 'dispose broken', 'dispose b', 'dispose a']);
  });

  it('LEVEL_SETUP_FAILED — исключение не-Error и бросившие правила', () => {
    const { log, traced } = journal();
    const a = traced('test/a@1');
    expect(() =>
      createApp({
        levels: () => ({ a: a() }),
        rules: () => {
          throw 'правила';
        },
      })
    ).toThrow(
      expect.objectContaining({
        code: 'LEVEL_SETUP_FAILED',
        cause: 'правила',
        message: expect.stringContaining('правила приложения (rules) бросили: «правила»'),
      })
    );
    expect(log).toEqual(['setup a', 'dispose a']);
  });

  it('ошибка очистки при откате не заслоняет ошибку сборки — уходит в reportError', () => {
    const reported = vi.fn();
    vi.stubGlobal('reportError', reported);
    const cleanupFailure = new Error('очистка');
    const leaky = defineLevel({
      id: 'test/leaky@1',
      setup(ctx) {
        ctx.onDispose(() => {
          throw cleanupFailure;
        });
        return {};
      },
    });
    const broken = defineLevel({
      id: 'test/broken@1',
      setup: () => {
        throw new Error('сборка');
      },
    });
    expect(() => createApp({ levels: () => ({ leaky: leaky(), broken: broken() }) })).toThrow(
      expect.objectContaining({ code: 'LEVEL_SETUP_FAILED' })
    );
    expect(reported).toHaveBeenCalledWith(cleanupFailure);
    vi.unstubAllGlobals();
  });

  it('приложение внутри области снимается вместе с ней', () => {
    const { log, traced } = journal();
    const scope = createScope();
    scope.run(() => createApp({ levels: () => ({ a: traced('test/a@1')() }) }));
    scope.dispose();
    expect(log).toEqual(['setup a', 'dispose a']);
  });
});

describe('createApp — сообщения в production', () => {
  it('короткие: код и ключи', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const message = (run: () => unknown): string => {
      try {
        run();
      } catch (error) {
        return (error as Error).message;
      }
      return '';
    };
    expect(message(() => createApp({ levels: () => ({ greeting: greetingLevel() }) }))).toBe(
      '[@reformer/core] MISSING_DEP: greeting ← locale'
    );
    expect(
      message(() =>
        createApp({
          levels: () => ({ ru: localeLevel(), en: localeLevel(), greeting: greetingLevel() }),
        })
      )
    ).toBe('[@reformer/core] AMBIGUOUS_DEP: greeting ← locale: ru, en');
    const other = defineLevel({ id: localeLevel.id, setup: () => ({ code: '' }) });
    expect(message(() => createApp({ levels: () => ({ x: localeLevel(), y: other() }) }))).toBe(
      `[@reformer/core] DUPLICATE_ID: x, y: ${localeLevel.id}`
    );
    expect(message(() => createApp({ levels: () => ({ get: localeLevel() }) }))).toBe(
      '[@reformer/core] RESERVED_KEY: get'
    );
    const SelfToken = defineToken<object>('test/self@1');
    const self = defineLevel({
      id: 'test/self-impl@1',
      provides: SelfToken,
      deps: { self: SelfToken },
      setup: () => ({}),
    });
    expect(message(() => createApp({ levels: () => ({ s: self() }) }))).toBe(
      '[@reformer/core] CYCLE: s → s'
    );
    const broken = defineLevel({
      id: 'test/broken@1',
      setup: () => {
        throw new Error('x');
      },
    });
    expect(message(() => createApp({ levels: () => ({ broken: broken() }) }))).toBe(
      '[@reformer/core] LEVEL_SETUP_FAILED: broken'
    );
  });
});
